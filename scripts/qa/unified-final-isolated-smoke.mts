/**
 * FINAL STABILIZATION — smoke Playwright QA aislado (:3001).
 * Requiere: npm run supabase:isolated:reset + npm run dev:isolated
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';
import { qaLoginCredentials } from './lib/reporting-qa-auth';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3001').replace(/localhost/, '127.0.0.1');
const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const OUT = join(process.cwd(), 'artifacts', 'unified-final-isolated-smoke.json');

type Step = { route: string; pass: boolean; detail: string };
const steps: Step[] = [];

const ROUTES = [
  '/recepcion/px',
  '/bodega/inventario',
  '/despacho',
  '/despacho/tarimas',
  '/integracion-sap',
  '/produccion/taller',
  '/reportes',
  '/series',
];

async function injectCookies(context: import('playwright').BrowserContext, session: import('@supabase/supabase-js').Session) {
  const base = resolveSupabaseAuthCookieBaseName(SUPA);
  const payload = stringToBase64URL(JSON.stringify(session));
  await context.addCookies([
    {
      name: `${base}-auth-token`,
      value: payload,
      domain: '127.0.0.1',
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
    },
  ]);
}

async function main() {
  if (!ANON) throw new Error('Falta ISOLATED_SUPABASE_ANON_KEY (.env.isolated.qa)');
  const { email, password } = qaLoginCredentials();
  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Login QA aislado: ${error?.message ?? 'no session'}`);

  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await injectCookies(context, data.session);
  const page = await context.newPage();

  try {
    for (const route of ROUTES) {
      await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      const login = await page.getByText('Bienvenido de nuevo').isVisible().catch(() => false);
      const ok = !login && !page.url().includes('error=');
      steps.push({ route, pass: ok, detail: page.url() });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${route} — ${page.url()}`);
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const pass = steps.every((s) => s.pass);
  writeFileSync(OUT, JSON.stringify({ verdict: pass ? 'PASS' : 'FAIL', base: BASE, steps, ts: new Date().toISOString() }, null, 2));
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});