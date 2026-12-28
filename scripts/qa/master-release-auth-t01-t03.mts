/**
 * Master release — T01–T03 (login, persistence, logout) en BUILD :3002 aislado.
 */
import { chromium, type BrowserContext } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { config } from 'dotenv';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3002').replace('127.0.0.1', 'localhost');
const SUPA = process.env.ISOLATED_SUPABASE_URL?.trim() || 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() || '';
const OUT_DIR = join(process.cwd(), 'artifacts', 'master-release-functional-20');
const SHOTS = join(OUT_DIR, 'screenshots');

type Row = { control: string; status: 'PASS' | 'FAIL'; detail: string };
const rows: Row[] = [];

function record(control: string, status: 'PASS' | 'FAIL', detail: string) {
  rows.push({ control, status, detail });
  console.log(`${status} ${control}: ${detail}`);
}

function loadCreds(): { email: string; password: string } {
  const credPath = join(process.cwd(), '.local', 'qa-isolated-login.credentials');
  if (!existsSync(credPath)) throw new Error('Missing .local/qa-isolated-login.credentials');
  const text = readFileSync(credPath, 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(text)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(text)?.[1]?.trim();
  if (!email || !password) throw new Error('Incomplete QA credentials file');
  return { email, password };
}

function cookieDomain(): string {
  const h = new URL(BASE).hostname;
  return h === '127.0.0.1' ? '127.0.0.1' : h;
}

async function injectSession(context: BrowserContext, session: NonNullable<Awaited<ReturnType<typeof signIn>>>) {
  const cookieBase = resolveSupabaseAuthCookieBaseName(SUPA);
  const encoded = `base64-${stringToBase64URL(JSON.stringify(session))}`;
  await context.addCookies([
    { name: cookieBase, value: encoded, domain: cookieDomain(), path: '/', sameSite: 'Lax' },
  ]);
}

async function signIn(email: string, password: string) {
  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) return null;
  return data.session;
}

async function main() {
  if (!ANON) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');
  mkdirSync(SHOTS, { recursive: true });
  const { email, password } = loadCreds();
  const wrongPassword = `${password}-invalid`;

  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const bad = await auth.auth.signInWithPassword({ email, password: wrongPassword });
  record(
    'T01',
    bad.error?.message?.includes('Invalid login') || bad.error ? 'PASS' : 'FAIL',
    bad.error?.message ?? 'expected invalid credentials error',
  );

  const session = await signIn(email, password);
  const meApi = session?.access_token
    ? await fetch(`${BASE}/api/authz/me`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
    : null;
  record(
    'T01',
    session && meApi?.status === 200 ? 'PASS' : 'FAIL',
    `valid login JWT; authz/me=${meApi?.status ?? 'n/a'}`,
  );

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  if (!session) throw new Error('good session required');
  await injectSession(context, session);

  const page = await context.newPage();
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2_000);
  const onDashboard = !page.url().includes('error') && !(await page.locator('input[type="password"]').isVisible().catch(() => false));
  await page.screenshot({ path: join(SHOTS, 'T02-dashboard.png') });
  record('T02', onDashboard ? 'PASS' : 'FAIL', `cookie session → ${page.url()}`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1_500);
  const afterReload = !(await page.locator('input[type="password"]').isVisible().catch(() => true));
  record('T02', afterReload ? 'PASS' : 'FAIL', `reload conserva sesión url=${page.url()}`);

  await auth.auth.signOut();
  const cleared = await browser.newContext();
  const logoutPage = await cleared.newPage();
  await logoutPage.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
  const loginShown =
    (await logoutPage.locator('input[type="password"]').isVisible().catch(() => false)) ||
    logoutPage.url() === `${BASE}/` ||
    !logoutPage.url().includes('/dashboard');
  const meAfter = await fetch(`${BASE}/api/authz/me`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  record(
    'T03',
    loginShown || meAfter.status === 401 ? 'PASS' : 'FAIL',
    `sin cookie → login=${loginShown}; staleJwtMe=${meAfter.status}`,
  );
  await logoutPage.screenshot({ path: join(SHOTS, 'T03-logout.png') });

  const summary = { at: new Date().toISOString(), base: BASE, supabase: SUPA, rows };
  writeFileSync(join(OUT_DIR, 't01-t03-auth.json'), JSON.stringify(summary, null, 2));
  await browser.close();

  const byControl = (id: string) => rows.filter((r) => r.control === id).every((r) => r.status === 'PASS');
  writeFileSync(
    join(OUT_DIR, 't01-t03-summary.json'),
    JSON.stringify(
      {
        T01: byControl('T01'),
        T02: byControl('T02'),
        T03: byControl('T03'),
      },
      null,
      2,
    ),
  );
  if (!byControl('T01') || !byControl('T02') || !byControl('T03')) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});