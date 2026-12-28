/**
 * T17 — acceso UI motor de reportes (BUILD + sesión QA).
 */
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { config } from 'dotenv';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3002').replace('127.0.0.1', 'localhost');
const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const OUT = join(process.cwd(), 'artifacts', 'master-release-functional-20', 't17-reporting-ui.json');
const SHOT = join(process.cwd(), 'artifacts', 'master-release-functional-20', 'screenshots', 'T17-reportes.png');

async function main() {
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim();
  if (!email || !password || !ANON) throw new Error('missing QA env');

  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const encoded = `base64-${stringToBase64URL(JSON.stringify(data.session))}`;
  await context.addCookies([
    {
      name: resolveSupabaseAuthCookieBaseName(SUPA),
      value: encoded,
      domain: 'localhost',
      path: '/',
      sameSite: 'Lax',
    },
  ]);

  const page = await context.newPage();
  await page.goto(`${BASE}/reportes`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2_000);
  const catalogRes = await page.request.get(`${BASE}/api/reports/catalog`);
  const catalogOk = catalogRes.ok();
  const heading = await page.getByRole('heading', { name: /reporte/i }).first().isVisible().catch(() => false);
  const notLogin = !(await page.locator('input[type="password"]').isVisible().catch(() => false));
  mkdirSync(join(OUT, '..', 'screenshots'), { recursive: true });
  await page.screenshot({ path: SHOT });
  const pass = catalogOk && notLogin && (heading || page.url().includes('/reportes'));
  writeFileSync(
    OUT,
    JSON.stringify({ pass, url: page.url(), catalogStatus: catalogRes.status(), heading }, null, 2),
  );
  await browser.close();
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});