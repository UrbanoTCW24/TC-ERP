/**
 * Autorización /api/v1/audit/series-history — independiente de AUTHZ_ENFORCE.
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseSsrCookieOptions } from '../../src/lib/supabase/ssrCookieOptions';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3002').replace(/\/$/, '');
const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const OUT = join(process.cwd(), 'artifacts', 'security-hotfix', 'series-history-auth-gate.json');

type Row = { id: string; ok: boolean; status: number; detail: string };

async function signIn(email: string, password: string) {
  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token) throw error ?? new Error('signIn');
  return data.session.access_token;
}

async function cookieHeader(email: string, password: string): Promise<string> {
  const store: { name: string; value: string }[] = [];
  const client = createServerClient(SUPA, ANON, {
    cookieOptions: getSupabaseSsrCookieOptions(),
    cookies: {
      getAll() {
        return store;
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          const i = store.findIndex((c) => c.name === name);
          if (i >= 0) store[i] = { name, value };
          else store.push({ name, value });
        }
      },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return store.map((c) => `${c.name}=${c.value}`).join('; ');
}

async function main() {
  const rows: Row[] = [];
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim();
  if (!email || !password || !ANON) throw new Error('QA creds missing');

  const token = await signIn(email, password);
  const headers = { Authorization: `Bearer ${token}` };

  const lookup = await fetch(`${BASE}/api/recepcion/series/lookup?serial=OBSQA003771860`, { headers });
  const lb = (await lookup.json().catch(() => ({}))) as { data?: { id?: string } };
  const seriesId = lb.data?.id ?? 'a06a8e12-de7d-4887-9546-4c02ef3676a3';

  const noAuth = await fetch(`${BASE}/api/v1/audit/series-history?ids=${seriesId}`);
  rows.push({
    id: 'no-auth',
    ok: noAuth.status === 401,
    status: noAuth.status,
    detail: 'sin autenticación',
  });

  const badJwt = await fetch(`${BASE}/api/v1/audit/series-history?ids=${seriesId}`, {
    headers: { Authorization: 'Bearer not.a.jwt' },
  });
  rows.push({
    id: 'jwt-invalid',
    ok: badJwt.status === 401,
    status: badJwt.status,
    detail: 'JWT inválido',
  });

  const bearerOk = await fetch(`${BASE}/api/v1/audit/series-history?ids=${seriesId}`, { headers });
  rows.push({
    id: 'bearer-authorized',
    ok: bearerOk.status === 200,
    status: bearerOk.status,
    detail: 'Bearer QA admin',
  });

  const badIds = await fetch(`${BASE}/api/v1/audit/series-history?ids=not-a-uuid`, { headers });
  rows.push({
    id: 'invalid-ids',
    ok: badIds.status === 400,
    status: badIds.status,
    detail: 'UUID inválido',
  });

  const cookieRes = await fetch(`${BASE}/api/v1/audit/series-history?ids=${seriesId}`, {
    headers: { Cookie: await cookieHeader(email, password) },
  });
  rows.push({
    id: 'cookie-authorized',
    ok: cookieRes.status === 200,
    status: cookieRes.status,
    detail: 'cookie SSR QA',
  });

  const pass = rows.every((r) => r.ok);
  mkdirSync(join(OUT, '..'), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), base: BASE, rows, pass }, null, 2));
  console.log(JSON.stringify({ pass, rows }));
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});