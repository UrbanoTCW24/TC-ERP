/**
 * Verifica que :3002 sirve el worktree DSP-PALLET con Supabase aislado 54331 (sin repetir gates G2).
 */
import { config } from 'dotenv';
config({ path: '.env.isolated.qa' });
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { execSync } from 'node:child_process';

const worktree = process.cwd();
const buildBase = (process.env.DSP_PALLET_PERF_BASE_URL ?? 'http://127.0.0.1:3002').replace(
  'localhost',
  '127.0.0.1',
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const CREDS = join(worktree, 'artifacts', 'dsp-pallet-isolated-credentials.json');
const OUT = join(worktree, 'artifacts', 'tc-erp-dsp-pallet-001-build-listener-verify.json');

function git(cmd: string) {
  return execSync(cmd, { cwd: worktree, encoding: 'utf8' }).trim();
}

async function main() {
  const creds = JSON.parse(readFileSync(CREDS, 'utf8')) as { email: string; password: string };
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({
    email: creds.email,
    password: creds.password,
  });
  if (error || !data.session) throw error ?? new Error('signIn');

  const dash = await fetch(`${buildBase}/api/v1/despacho/pallets/dashboard`, {
    headers: { Authorization: `Bearer ${data.session.access_token}` },
  });
  const body = await dash.text();
  let json: unknown = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = body.slice(0, 200);
  }

  const buildId = readFileSync(join(worktree, '.next-isolated-prod', 'BUILD_ID'), 'utf8').trim();
  const head = git('git rev-parse HEAD');
  const listenerPid = process.env.LISTENER_PID ?? null;

  const ok =
    dash.status === 200 &&
    typeof json === 'object' &&
    json !== null &&
    'openCount' in (json as Record<string, unknown>) &&
    creds.email.length > 0 &&
    apiUrl.includes('54331');

  const report = {
    at: new Date().toISOString(),
    dictamen: ok ? 'BUILD_LISTENER_OK' : 'BUILD_LISTENER_FAIL',
    worktree,
    gitHead: head,
    nextDist: '.next-isolated-prod',
    buildId,
    buildBase,
    isolatedSupabaseApi: apiUrl,
    dashboardHttpStatus: dash.status,
    dashboardSample: json,
    listenerPid,
  };

  mkdirSync(join(worktree, 'artifacts'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});