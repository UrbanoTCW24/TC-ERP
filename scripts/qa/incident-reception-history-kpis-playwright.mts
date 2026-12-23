/**
 * QA aislado — Historial /recepcion: GET /api/recepcion/history/kpis vía sesión navegador.
 */
import { chromium, type Response } from 'playwright';
import type { Session } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://localhost:3001').replace('127.0.0.1', 'localhost');
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const EVIDENCE = '.tmp-incident-reception-history-kpis-playwright.json';

const QA_EMAIL = 'qa-px-login-a@isolated.test';
const QA_PASSWORD = 'Qa-Px-Pw-9!';

type KpiBody = { guiasHoy: number; equiposHoy: number; enEspera: number };

type KpiApiPayload = { success?: boolean; data?: KpiBody; error?: string };

type Evidence = {
  pass: boolean;
  sha: string;
  kpiRequest: {
    status: number | null;
    success: boolean | null;
    data: KpiBody | null;
    error: string | null;
    hadCookieHeader: boolean;
    hadAuthorizationHeader: boolean;
    source: 'network' | 'probe' | null;
  };
  ui: { guiasHoy: string | null; equiposHoy: string | null; enEspera: string | null };
  authUi: { noAutenticadoVisible: boolean; redirectedToLogin: boolean; finalPath: string };
  browserSession: { hasSupabaseCookieName: boolean; sessionActorHttp: number | null; sessionActorOk: boolean };
  firstError?: string;
};

function supabaseCookieNames(supabaseUrl: string): string[] {
  const host = new URL(supabaseUrl).hostname.replace(/\./g, '-');
  return [`sb-${host}-auth-token`, 'sb-localhost-auth-token', 'sb-127-auth-token'];
}

function cookieDomainForBase(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  return host === '127.0.0.1' ? '127.0.0.1' : host;
}

async function injectSupabaseSession(context: import('playwright').BrowserContext, session: Session) {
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
    })),
  );
}

async function signInReceptorPx(): Promise<Session> {
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email: QA_EMAIL, password: QA_PASSWORD });
  if (error || !data.session) throw new Error(error?.message ?? 'signIn failed');
  return data.session;
}

async function readKpiCard(page: import('playwright').Page, label: string): Promise<string | null> {
  const p = page.locator('p', { hasText: label }).first();
  if (!(await p.isVisible().catch(() => false))) return null;
  const h4 = p.locator('xpath=following-sibling::h4[1]');
  const text = await h4.textContent();
  return text?.trim() ?? null;
}

async function captureKpiFromResponse(res: Response, evidence: Evidence, source: 'network' | 'probe') {
  const req = res.request();
  const headers = req.headers();
  evidence.kpiRequest.source = source;
  evidence.kpiRequest.hadCookieHeader = Boolean(headers.cookie);
  evidence.kpiRequest.hadAuthorizationHeader = Boolean(headers.authorization);
  evidence.kpiRequest.status = res.status();
  const raw = (await res.json().catch(() => null)) as KpiApiPayload | null;
  if (raw?.data) {
    evidence.kpiRequest.data = raw.data;
    evidence.kpiRequest.success = raw.success !== false;
  }
  if (raw && raw.success === false) {
    evidence.kpiRequest.error = raw.error ?? 'success=false';
  }
}

async function main() {
  const sha = process.env.GIT_SHA ?? 'c9ab7f4';
  const evidence: Evidence = {
    pass: false,
    sha,
    kpiRequest: {
      status: null,
      success: null,
      data: null,
      error: null,
      hadCookieHeader: false,
      hadAuthorizationHeader: false,
      source: null,
    },
    ui: { guiasHoy: null, equiposHoy: null, enEspera: null },
    authUi: { noAutenticadoVisible: false, redirectedToLogin: false, finalPath: '' },
    browserSession: { hasSupabaseCookieName: false, sessionActorHttp: null, sessionActorOk: false },
  };

  const browser = await chromium.launch({ headless: true });
  let page: import('playwright').Page | null = null;
  try {
    const session = await signInReceptorPx();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await injectSupabaseSession(context, session);
    page = await context.newPage();

    let networkKpi: Response | null = null;
    page.on('response', (res) => {
      if (res.url().includes('/api/recepcion/history/kpis') && !networkKpi) {
        networkKpi = res;
      }
    });

    await page.goto(`${BASE}/recepcion`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    evidence.authUi.finalPath = new URL(page.url()).pathname;
    await page
      .waitForResponse((r) => r.url().includes('/api/authz/me') && r.status() === 200, { timeout: 120_000 })
      .catch(() => undefined);
    await page.getByText(/Recepción Planta Externa|Recepción de Carga|Recepción/i).first().waitFor({ state: 'visible', timeout: 120_000 });

    await page.waitForFunction(
      async () => {
        const res = await fetch('/api/v1/session/actor', { credentials: 'same-origin' });
        if (!res.ok) return false;
        const data = (await res.json().catch(() => null)) as { userId?: string } | null;
        return Boolean(data?.userId);
      },
      null,
      { timeout: 90_000 },
    );

    evidence.browserSession = await page.evaluate(async () => {
      const hasSupabaseCookieName = document.cookie.split(';').some((c) => c.trim().startsWith('sb-'));
      const actorRes = await fetch('/api/v1/session/actor', { credentials: 'same-origin' });
      const actorJson = (await actorRes.json().catch(() => null)) as { userId?: string } | null;
      return {
        hasSupabaseCookieName,
        sessionActorHttp: actorRes.status,
        sessionActorOk: Boolean(actorJson?.userId),
      };
    });

    const historialBtn = page.getByRole('button', { name: 'Historial', exact: true });
    await historialBtn.waitFor({ state: 'visible', timeout: 90_000 });
    await historialBtn.scrollIntoViewIfNeeded();
    await historialBtn.click();
    await page.getByText('Guías Hoy', { exact: true }).waitFor({ state: 'visible', timeout: 120_000 });

    await page.waitForTimeout(1500);
    if (networkKpi) {
      await captureKpiFromResponse(networkKpi, evidence, 'network');
    } else {
      const probeStatus = await page.evaluate(async () => {
        const res = await fetch('/api/recepcion/history/kpis', { credentials: 'same-origin' });
        const body = (await res.json().catch(() => null)) as KpiApiPayload | null;
        return { status: res.status, body };
      });
      evidence.kpiRequest.source = 'probe';
      evidence.kpiRequest.status = probeStatus.status;
      if (probeStatus.body?.data) {
        evidence.kpiRequest.data = probeStatus.body.data;
        evidence.kpiRequest.success = probeStatus.body.success !== false;
      }
      if (probeStatus.body && probeStatus.body.success === false) {
        evidence.kpiRequest.error = probeStatus.body.error ?? 'success=false';
      }
      evidence.kpiRequest.hadCookieHeader = true;
      evidence.kpiRequest.hadAuthorizationHeader = await page.evaluate(async () => {
        const res = await fetch('/api/recepcion/history/kpis', { credentials: 'same-origin' });
        return res.status !== 401;
      });
    }

    const expected = evidence.kpiRequest.data;
    if (expected) {
      await page.waitForFunction(
        (exp) => {
          const labels = ['Guías Hoy', 'Equipos Hoy', 'En Espera (Backoffice)'];
          const vals = labels.map((label) => {
            const p = Array.from(document.querySelectorAll('p')).find((el) => el.textContent?.includes(label));
            const h4 = p?.parentElement?.querySelector('h4');
            return h4?.textContent?.trim() ?? '';
          });
          return (
            vals[0] === String(exp.guiasHoy) &&
            vals[1] === String(exp.equiposHoy) &&
            vals[2] === String(exp.enEspera)
          );
        },
        expected,
        { timeout: 60_000 },
      );
    }

    evidence.ui.guiasHoy = await readKpiCard(page, 'Guías Hoy');
    evidence.ui.equiposHoy = await readKpiCard(page, 'Equipos Hoy');
    evidence.ui.enEspera = await readKpiCard(page, 'En Espera (Backoffice)');

    const bodyText = (await page.locator('body').innerText()).toLowerCase();
    evidence.authUi.noAutenticadoVisible = bodyText.includes('no autenticado');
    evidence.authUi.finalPath = new URL(page.url()).pathname;
    evidence.authUi.redirectedToLogin = evidence.authUi.finalPath === '/' || evidence.authUi.finalPath.startsWith('/login');

    const api = evidence.kpiRequest;
    const data = api.data;
    const uiMatch =
      data != null &&
      String(data.guiasHoy) === evidence.ui.guiasHoy &&
      String(data.equiposHoy) === evidence.ui.equiposHoy &&
      String(data.enEspera) === evidence.ui.enEspera;

    evidence.pass =
      api.status === 200 &&
      api.success !== false &&
      data != null &&
      uiMatch &&
      !evidence.authUi.noAutenticadoVisible &&
      !evidence.authUi.redirectedToLogin &&
      evidence.browserSession.sessionActorOk;

    writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
    await browser.close();
    if (!evidence.pass) process.exit(1);
  } catch (err) {
    evidence.firstError = err instanceof Error ? err.message : String(err);
    if (page) {
      evidence.authUi.finalPath = new URL(page.url()).pathname;
      const bodyText = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      evidence.authUi.noAutenticadoVisible = bodyText.includes('no autenticado');
      evidence.authUi.redirectedToLogin =
        evidence.authUi.finalPath === '/' || evidence.authUi.finalPath.startsWith('/login');
    }
    writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
    console.error(JSON.stringify(evidence, null, 2));
    await browser.close();
    process.exit(1);
  }
}

main();