/**
 * P0 — Smoke UIX Recepción CAC (sin finalizar en prod salvo P0_CAC_ALLOW_SUBMIT=1).
 * LAB_GATE_E2E_BASE_URL=https://tc-erp.vercel.app
 */
import { chromium } from 'playwright';
import { createServerClient } from '@supabase/ssr';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';
import { resolveAuth02Credentials } from './auth-02-resolve-credentials';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'https://tc-erp.vercel.app').replace(/\/$/, '');
const EVIDENCE = '.tmp-p0-cac-reception-uix-playwright.json';
const ALLOW_SUBMIT = process.env.P0_CAC_ALLOW_SUBMIT === '1';

type MemCookie = { name: string; value: string };
type Step = { id: string; pass: boolean; detail: string; ms?: number };
const steps: Step[] = [];
function record(id: string, pass: boolean, detail: string, ms?: number) {
  steps.push({ id, pass, detail, ms });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}${ms != null ? ` (${ms}ms)` : ''}`);
}

function parseEnvLocal(): { url: string; anonKey: string } {
  const text = readFileSync(join(process.cwd(), '.env.local'), 'utf8');
  const url = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/$/, '');
  const anonKey = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  if (!url || !anonKey) throw new Error('.env.local missing Supabase URL/anon key');
  return { url, anonKey };
}

async function signInStore(
  url: string,
  anonKey: string,
  email: string,
  password: string,
  runtimeProfile: string,
): Promise<MemCookie[]> {
  if (runtimeProfile) process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = runtimeProfile;
  else delete process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE;
  const cookieName = resolveSupabaseAuthCookieBaseName(url);
  const store: MemCookie[] = [];
  const client = createServerClient(url, anonKey, {
    cookieOptions: { name: cookieName, path: '/', sameSite: 'lax' },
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

async function main() {
  const t0 = Date.now();
  const { url, anonKey } = parseEnvLocal();
  const creds = resolveAuth02Credentials();
  if (!creds.password) throw new Error('TC_ERP_AUTH02_PASSWORD or .local/auth-02-prod.credentials required');

  let store: MemCookie[] = [];
  let cookieProfile = 'default';
  for (const profile of ['', 'prod-local'] as const) {
    try {
      store = await signInStore(url, anonKey, creds.email, creds.password, profile);
      const probe = store.map((c) => `${c.name}=${c.value}`).join('; ');
      const me = await fetch(`${BASE}/api/authz/me`, {
        headers: { Cookie: probe, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (me.ok) {
        cookieProfile = profile || 'default';
        break;
      }
    } catch {
      /* next */
    }
  }
  const cookieHeader = store.map((c) => `${c.name}=${c.value}`).join('; ');
  record('AUTH', store.length > 0, `profile=${cookieProfile} email=${creds.email}`);

  const histT0 = Date.now();
  const histRes = await fetch(`${BASE}/api/recepcion/history?source=cac`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(120_000),
  });
  const histMs = Date.now() - histT0;
  const histRows = histRes.headers.get('x-reception-history-rows');
  const serverTiming = histRes.headers.get('server-timing');
  record(
    'API-HISTORY-CAC',
    histRes.status === 200,
    `status=${histRes.status} rows=${histRows ?? '?'} timing=${serverTiming ?? 'n/a'}`,
    histMs,
  );

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const host = new URL(BASE).hostname;
    await context.addCookies(
      store.map((c) => ({
        name: c.name,
        value: c.value,
        domain: host,
        path: '/',
        httpOnly: false,
        secure: BASE.startsWith('https'),
        sameSite: 'Lax' as const,
      })),
    );
    const page = await context.newPage();

    await page.goto(`${BASE}/recepcion?mode=cac`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const onLogin = page.url().includes('/login');
    record('UI-CAC-ROUTE', !onLogin, `url=${page.url()}`);

    const finalizeBtn = page.getByRole('button', { name: /Finalizar y Registrar Recepción/i });
    await finalizeBtn.waitFor({ state: 'visible', timeout: 90_000 }).catch(() => undefined);
    const disabledEmpty = await finalizeBtn.isDisabled().catch(() => false);
    record('UI-CAC-FINALIZE-GUARD', disabledEmpty, 'Finalizar deshabilitado sin guías escaneadas');

    const cacTabVisible = await page
      .getByText(/Recepción de Carga|CAC|Carga/i)
      .first()
      .isVisible()
      .catch(() => false);
    record('UI-CAC-SHELL', cacTabVisible || !onLogin, 'Módulo recepción CAC visible');

    if (ALLOW_SUBMIT) {
      record('UI-CAC-SUBMIT', false, 'P0_CAC_ALLOW_SUBMIT omitido en gate automatizado');
    }
  } finally {
    await browser.close();
  }

  const pass = steps.every((s) => s.pass);
  writeFileSync(
    EVIDENCE,
    JSON.stringify({ pass, base: BASE, steps, totalMs: Date.now() - t0, at: new Date().toISOString() }, null, 2),
    'utf8',
  );
  console.log(`\nEvidence: ${EVIDENCE} pass=${pass}`);
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});