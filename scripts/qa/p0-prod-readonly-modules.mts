/**
 * P0 — Lecturas GET no destructivas en producción (módulos pendientes del smoke corto).
 * LAB_GATE_E2E_BASE_URL=https://tc-erp.vercel.app
 */
import { createServerClient } from '@supabase/ssr';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';
import { resolveAuth02Credentials } from './auth-02-resolve-credentials';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'https://tc-erp.vercel.app').replace(/\/$/, '');
const EVIDENCE = '.tmp-p0-prod-readonly-modules.json';

type MemCookie = { name: string; value: string };
type Step = { module: string; pass: boolean; detail: string };

function parseEnvLocal(): { url: string; anonKey: string } {
  const text = readFileSync(join(process.cwd(), '.env.local'), 'utf8');
  const url = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/$/, '')!;
  const anonKey = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '')!;
  return { url, anonKey };
}

async function signInStore(
  url: string,
  anonKey: string,
  email: string,
  password: string,
): Promise<MemCookie[]> {
  const store: MemCookie[] = [];
  const client = createServerClient(url, anonKey, {
    cookieOptions: { name: resolveSupabaseAuthCookieBaseName(url), path: '/', sameSite: 'lax' },
    cookies: {
      getAll: () => store,
      setAll: (cookiesToSet) => {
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
  return store;
}

async function getJson(path: string, cookie: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Cookie: cookie, Accept: 'application/json' },
    signal: AbortSignal.timeout(90_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const WORKSHOP_TABS = [
  'diagnostico',
  'reparacion',
  'esperando_partes',
  'qc',
  'reacondicionado',
  'l3',
  'scraps',
  'listo',
] as const;

async function main() {
  const { url, anonKey } = parseEnvLocal();
  const creds = resolveAuth02Credentials();
  if (!creds.password) throw new Error('TC_ERP_AUTH02_PASSWORD or .local credentials required');
  const store = await signInStore(url, anonKey, creds.email, creds.password);
  const cookie = store.map((c) => `${c.name}=${c.value}`).join('; ');
  const steps: Step[] = [];
  const record = (module: string, pass: boolean, detail: string) => {
    steps.push({ module, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${module} — ${detail}`);
  };

  const px = await getJson('/api/recepcion/px', cookie);
  record('PX', px.status === 200, `GET /api/recepcion/px → ${px.status}`);

  const hist = await getJson('/api/recepcion/history?limit=3', cookie);
  record('BACKOFFICE-HISTORY', hist.status === 200, `GET /api/recepcion/history → ${hist.status}`);

  const wh = await getJson('/api/v1/warehouse/stats', cookie);
  record('BODEGA', wh.status === 200, `GET /api/v1/warehouse/stats → ${wh.status}`);

  const counts = await getJson('/api/v1/workshop/counts', cookie);
  const wc =
    counts.status === 200 &&
    typeof counts.body === 'object' &&
    counts.body !== null &&
    'counts' in counts.body;
  record('TALLER-COUNTS', wc, `GET /api/v1/workshop/counts → ${counts.status}`);

  for (const tab of WORKSHOP_TABS) {
    const t = await getJson(`/api/v1/workshop/tasks?tab=${tab}&limit=3`, cookie);
    record(`TALLER-${tab}`, t.status === 200, `GET tasks tab=${tab} → ${t.status}`);
  }

  const locate = await getJson('/api/v1/workshop/locate?q=TC-100179', cookie);
  record('TRAZABILIDAD-LOCATE', locate.status === 200, `GET workshop/locate → ${locate.status}`);

  const kpi = await getJson('/api/v1/kpi/dashboard-metrics', cookie);
  record('REPORTES-KPI', kpi.status === 200 || kpi.status === 403, `GET kpi/dashboard-metrics → ${kpi.status}`);

  const outbound = await getJson('/api/v1/warehouse/outbound-boxes?limit=3', cookie);
  record('DESPACHO-OUTBOUND', outbound.status === 200, `GET warehouse/outbound-boxes → ${outbound.status}`);

  const pass = steps.every((s) => s.pass);
  writeFileSync(EVIDENCE, JSON.stringify({ pass, base: BASE, steps, at: new Date().toISOString() }, null, 2));
  console.log(`\nEvidence: ${EVIDENCE} pass=${pass}`);
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});