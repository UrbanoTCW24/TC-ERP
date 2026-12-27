/**
 * Login SSR (cookies Supabase) + capturas Gestión de Tarimas.
 */
import { chromium, type BrowserContext } from 'playwright';
import type { Session } from '@supabase/supabase-js';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace.ts';

process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE ??= 'isolated-qa';

const BASE = (process.env.DSP_PALLET_E2E_BASE_URL ?? 'http://localhost:3001').replace('127.0.0.1', 'localhost');
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey =
  process.env.ISOLATED_SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const OUT = join(process.cwd(), 'artifacts', 'dsp-pallet-g2-screenshots');
const CREDS = join(process.cwd(), 'artifacts', 'dsp-pallet-isolated-credentials.json');
const REPORT = join(process.cwd(), 'artifacts', 'dsp-pallet-g2-activation-report.json');

function supabaseCookieNames(supabaseUrl: string): string[] {
  const base = resolveSupabaseAuthCookieBaseName(supabaseUrl);
  return [base, `${base}.0`, `${base}.1`];
}

function cookieDomainForBase(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  return host === '127.0.0.1' ? '127.0.0.1' : host;
}

async function injectSupabaseSession(context: BrowserContext, session: Session) {
  const payload = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: session.user,
  });
  const encoded = `base64-${stringToBase64URL(payload)}`;
  const cookieDomain = cookieDomainForBase(BASE);
  await context.addCookies(
    supabaseCookieNames(apiUrl).map((name) => ({
      name,
      value: encoded,
      domain: cookieDomain,
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    }))
  );
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const creds = JSON.parse(readFileSync(CREDS, 'utf8')) as { email: string; password: string };

  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error } = await auth.auth.signInWithPassword({
    email: creds.email,
    password: creds.password,
  });
  if (error || !s.session) throw error ?? new Error('signIn');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await injectSupabaseSession(context, s.session);
  const page = await context.newPage();

  await page.goto(`${BASE}/despacho?tab=gestion_tarimas`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await page.getByTestId('gestion-tarimas-panel').waitFor({ state: 'visible', timeout: 90_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const tabVisible = await page.getByTestId('despacho-nav-tarimas').isVisible().catch(() => false);
  const panelVisible = await page.getByTestId('gestion-tarimas-panel').isVisible().catch(() => false);
  await page.screenshot({ path: join(OUT, '01-despacho-tab-tarimas.png'), fullPage: true });

  await page.goto(`${BASE}/despacho/tarimas`, { waitUntil: 'load', timeout: 120_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(OUT, '02-tarimas-route.png'), fullPage: true });

  await browser.close();

  const report = {
    at: new Date().toISOString(),
    worktree: 'TC-ERP-DSP-PALLET',
    commit: execSync('git rev-parse --short HEAD', { cwd: process.cwd(), encoding: 'utf8' }).trim(),
    nextUrl: BASE,
    despachoTabUrl: `${BASE}/despacho?tab=gestion_tarimas`,
    tarimasUrl: `${BASE}/despacho/tarimas`,
    supabase: { api: apiUrl, db: '127.0.0.1:54332', project: 'tc-erp-isolated-verify', notProduction: true },
    flags: { DSP_PALLET_UNIT_BOX_V1: '1', NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1: '1' },
    tabVisible,
    panelVisible,
    login: creds.email,
    screenshots: [join(OUT, '01-despacho-tab-tarimas.png'), join(OUT, '02-tarimas-route.png')],
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!tabVisible || !panelVisible) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});