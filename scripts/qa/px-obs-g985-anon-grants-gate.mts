/**
 * Verifica que anon no puede ejecutar RPC PX G985 (migración 348).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const OUT = join(process.cwd(), 'artifacts', 'px-obs-g985', 'anon-grants-gate.json');
const SUPA_URL = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';

function loadAnon() {
  const fromEnv =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.SUPABASE_QA_ANON_KEY?.trim();
  if (fromEnv) return fromEnv;
  const env = readFileSync(join(process.cwd(), '.env.isolated.qa'), 'utf8');
  const anon = /^NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)$/m.exec(env)?.[1]?.trim();
  if (!anon) throw new Error('anon key missing — set ISOLATED_SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY');
  return anon;
}

async function main() {
  mkdirSync(join(OUT, '..'), { recursive: true });
  const anonClient = createClient(SUPA_URL, loadAnon(), { auth: { persistSession: false } });
  const fns = [
    'sap_g985_lookup_serial_for_px_obsolete',
    'sap_g985_published_inventory_is_ready',
    'sap_g985_px_obsolete_scan_preflight',
  ] as const;
  const rows: { fn: string; blocked: boolean; detail: string }[] = [];
  for (const fn of fns) {
    const args =
      fn === 'sap_g985_published_inventory_is_ready'
        ? {}
        : fn === 'sap_g985_lookup_serial_for_px_obsolete'
          ? { p_serial_normalized: 'TESTSERIAL0001' }
          : { p_serial: 'TESTSERIAL0001' };
    const { error } = await anonClient.rpc(fn, args as never);
    const msg = error?.message ?? '';
    const blocked =
      Boolean(error) &&
      !/invalid api key/i.test(msg) &&
      !/jwt/i.test(msg);
    rows.push({ fn, blocked, detail: msg || 'unexpected success' });
    console.log(`${blocked ? 'PASS' : 'FAIL'} anon blocked ${fn} — ${error?.message ?? 'ok'}`);
  }
  const pass = rows.every((r) => r.blocked);
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), pass, rows }, null, 2));
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});