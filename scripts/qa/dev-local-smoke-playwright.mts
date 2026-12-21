/**
 * Smoke DEV local :3000 — sesión SSR (sign-in local) + navegación (npm run dev en marcha).
 */
import { chromium, type BrowserContext } from 'playwright';
import type { Session } from '@supabase/supabase-js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { devStartAllowed, parseEnvFile, resolveDevSupabaseUrl } from '../../src/lib/dev-env/resolveDevSupabaseEnv.ts';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace.ts';

const BASE = (process.env.DEV_LOCAL_E2E_BASE_URL ?? 'http://localhost:3000').replace(/127\.0\.0\.1/, 'localhost');
const OUT = join(process.cwd(), 'artifacts', 'dev-local-smoke-playwright.json');
const credPath = join(process.cwd(), '.local', 'dev-login.credentials');

type Step = { id: string; pass: boolean; detail: string };
const steps: Step[] = [];

function record(id: string, pass: boolean, detail: string) {
  steps.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
}

function supabaseCookieNames(supabaseUrl: string): string[] {
  const host = new URL(supabaseUrl).hostname.replace(/\./g, '-');
  return [
    resolveSupabaseAuthCookieBaseName(supabaseUrl),
    `${resolveSupabaseAuthCookieBaseName(supabaseUrl)}.0`,
    `sb-${host}-auth-token`,
    'sb-localhost-auth-token',
  ];
}

function cookieDomainForBase(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  return host === '127.0.0.1' ? '127.0.0.1' : host;
}

async function injectSupabaseSession(context: BrowserContext, session: Session, supaUrl: string) {
  const payload = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: session.user,
  });
  const encoded = `base64-${stringToBase64URL(payload)}`;
  await context.addCookies(
    supabaseCookieNames(supaUrl).map((name) => ({
      name,
      value: encoded,
      domain: cookieDomainForBase(BASE),
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    })),
  );
}

function loadCreds() {
  if (!existsSync(credPath)) throw new Error('Falta .local/dev-login.credentials — npm run dev:setup');
  const raw = readFileSync(credPath, 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(raw)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(raw)?.[1]?.trim();
  if (!email || !password) throw new Error('credenciales incompletas');
  return { email, password };
}

async function main() {
  const cwd = process.cwd();
  const env = resolveDevSupabaseUrl(cwd);
  if (!devStartAllowed(env.effectiveTarget)) {
    throw new Error(`Guard: effective env no es local (${env.effectiveTarget})`);
  }
  if (env.effectiveUrl.includes('gpvocfpt') || env.effectiveUrl.includes('.supabase.co')) {
    throw new Error('Refusing: URL productiva');
  }

  const devEnv = parseEnvFile(join(cwd, '.env.development.local'));
  const anon = devEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const supaUrl = devEnv.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!anon || !supaUrl || !supaUrl.includes(':54321')) {
    throw new Error('Falta .env.development.local válido — npm run dev:setup');
  }

  const { email, password } = loadCreds();
  mkdirSync(join(cwd, 'artifacts'), { recursive: true });

  const auth = createClient(supaUrl, anon, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    record('P0-SIGN-IN-API', false, error?.message ?? 'no session');
    process.exit(1);
  }
  record('P0-SIGN-IN-API', true, 'signInWithPassword local OK');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await injectSupabaseSession(context, data.session, supaUrl);
  const page = await context.newPage();

  try {
    await page.goto(`${BASE}/produccion/taller`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    const url = page.url();
    const onLogin = await page.getByText('Bienvenido de nuevo').isVisible().catch(() => false);
    record('P1-SSR-SESSION', !onLogin && !url.includes('error='), url);

    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const dashLogin = await page.getByText('Bienvenido de nuevo').isVisible().catch(() => false);
    record('P2-DASHBOARD', !dashLogin && !page.url().includes('error='), page.url());

    await page.waitForTimeout(1500);
    const navCount = await page.locator('nav a, aside a, header a').count();
    record('P3-NAV-LINKS', navCount >= 1, `links=${navCount}`);
  } finally {
    await context.close();
    await browser.close();
  }

  const failed = steps.some((s) => !s.pass);
  writeFileSync(
    OUT,
    JSON.stringify({ verdict: failed ? 'FAIL' : 'PASS', base: BASE, steps, ts: new Date().toISOString() }, null, 2),
  );
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});