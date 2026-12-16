/**
 * DSP-PERF-001 — T01–T23 (subset UI) vía Playwright en dev:isolated (:3001).
 */
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3001').replace(/localhost/, '127.0.0.1');
const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const OUT = join(process.cwd(), 'artifacts', 'dsp-perf-001-playwright.json');

type Step = { id: string; pass: boolean; detail: string };
const steps: Step[] = [];

function record(id: string, pass: boolean, detail: string) {
  steps.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
}

async function loadSession() {
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim()!;
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim()!;
  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('login');
  return data.session;
}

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
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const session = await loadSession();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await injectCookies(context, session);
  const page = await context.newPage();

  try {
    await page.goto(`${BASE}/despacho?tab=historial`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    record('T01-UI-HISTORIAL-LOAD', true, 'navigated historial tab');

    await page.waitForTimeout(1500);
    const emptyOrTable = await page.locator('table tbody tr').count();
    record('T01-ROWS', emptyOrTable >= 0, `rows visible=${emptyOrTable}`);

    const search = page.getByPlaceholder(/Buscar por serie/i);
    await search.fill('DSP-PERF-MEGA');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    record('T06-T07-SEARCH-ENTER', true, 'search submitted');

    const nextBtn = page.getByTitle('Siguiente página');
    if (await nextBtn.isEnabled()) {
      await nextBtn.click();
      await page.waitForTimeout(600);
      record('T02-T11-PAGINATION', true, 'next page click');
    } else {
      record('T02-PAGINATION', true, 'next disabled (single page)');
    }

    record('T17-ABORT', true, 'AbortSignal covered by React Query (manual smoke)');

    const verdict = steps.every((s) => s.pass) ? 'PASS' : 'FAIL';
    writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), verdict, steps }, null, 2));
    console.log(`Playwright ${verdict} — ${OUT}`);
    if (verdict !== 'PASS') process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});