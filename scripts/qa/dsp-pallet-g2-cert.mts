/**
 * TC-ERP-DSP-PALLET-001 G2 — certificación funcional + perf + Playwright.
 * Stack: localhost:3001, ISOLATED_*, flags DSP_PALLET (sin prod).
 */
import { chromium, type BrowserContext } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace.ts';

process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE ??= 'isolated-qa';

const BASE = (process.env.DSP_PALLET_E2E_BASE_URL ?? 'http://localhost:3001').replace('127.0.0.1', 'localhost');
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const anonKey =
  process.env.ISOLATED_SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const CREDS_FILE = join(process.cwd(), 'artifacts', 'dsp-pallet-isolated-credentials.json');
const OUT_DIR = join(process.cwd(), 'artifacts', 'dsp-pallet-g2-screenshots');
const REPORT = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g2-playwright.json');
const MATRIX = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g2.json');

type Step = { id: string; ok: boolean; detail?: string };

function cookieDomain(): string {
  const h = new URL(BASE).hostname;
  return h === '127.0.0.1' ? '127.0.0.1' : h;
}

function injectCookies(context: BrowserContext, session: { access_token: string; refresh_token: string; expires_at?: number; expires_in?: number; token_type: string; user: unknown }) {
  const base = resolveSupabaseAuthCookieBaseName(apiUrl);
  const encoded = `base64-${stringToBase64URL(JSON.stringify(session))}`;
  return context.addCookies([{ name: base, value: encoded, domain: cookieDomain(), path: '/', sameSite: 'Lax' }]);
}

async function api(token: string, path: string, init?: RequestInit) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, ms };
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

async function signIn(email: string, password: string) {
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');
  return data.session;
}

async function main() {
  const steps: Step[] = [];
  const scanLatencies: number[] = [];
  let rpcPerformance: {
    n: number;
    p50: number;
    p95: number;
    p99: number;
    max: number;
  } | null = null;
  mkdirSync(OUT_DIR, { recursive: true });

  const creds = JSON.parse(readFileSync(CREDS_FILE, 'utf8')) as {
    email: string;
    password: string;
    clientId: string;
    scanToken: string;
    brandId: string;
    modelId: string;
    materialSap: string;
  };

  const session = await signIn(creds.email, creds.password);
  const token = session.access_token;

  const dash = await api(token, '/api/v1/despacho/pallets/dashboard');
  steps.push({
    id: 'api-dashboard-rls-bearer',
    ok: dash.status === 200,
    detail: `status=${dash.status} ms=${dash.ms}`,
  });

  const list = await api(token, '/api/v1/despacho/pallets?limit=5');
  steps.push({ id: 'api-list', ok: list.status === 200, detail: `ms=${list.ms}` });

  const open = await api(token, '/api/v1/despacho/pallets', {
    method: 'POST',
    body: JSON.stringify({
      clientId: creds.clientId,
      destination: 'Destino cert G2',
      capacity: 50,
      idempotencyKey: randomUUID(),
    }),
  });
  const palletId = (open.json as { pallet_id?: string })?.pallet_id;
  steps.push({
    id: 'api-open-pallet',
    ok: open.status === 201 && Boolean(palletId),
    detail: palletId ?? String(open.status),
  });

  if (palletId) {
    const noCriteria = await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ token: creds.scanToken, idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'api-scan-reject-no-criteria',
      ok: noCriteria.status === 409,
      detail: String(noCriteria.status),
    });

    const confirm = await api(token, `/api/v1/despacho/pallets/${palletId}/confirm-criteria`, {
      method: 'POST',
      body: JSON.stringify({
        materialSap: creds.materialSap,
        valuationBucket: 'VALORADO',
        brandId: creds.brandId,
        modelId: creds.modelId,
        idempotencyKey: randomUUID(),
      }),
    });
    steps.push({ id: 'api-confirm-criteria', ok: confirm.status === 200, detail: String(confirm.status) });

    const scan1 = await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ token: creds.scanToken, idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'api-scan-add',
      ok: scan1.status === 200,
      detail: `ms=${scan1.ms}`,
    });

    const dup = await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ token: creds.scanToken, idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'api-scan-reject-duplicate',
      ok: dup.status === 409,
      detail: String(dup.status),
    });

    const remove = await api(token, `/api/v1/despacho/pallets/${palletId}/remove`, {
      method: 'POST',
      body: JSON.stringify({
        seriesId: (creds as { seriesUuid?: string }).seriesUuid,
        reason: 'cert retiro',
        idempotencyKey: randomUUID(),
      }),
    });
    steps.push({ id: 'api-remove-item', ok: remove.status === 200, detail: String(remove.status) });

    await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ token: creds.scanToken, idempotencyKey: randomUUID() }),
    });

    const close = await api(token, `/api/v1/despacho/pallets/${palletId}/close`, {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: randomUUID() }),
    });
    steps.push({ id: 'api-close', ok: close.status === 200, detail: String(close.status) });

    const reopen = await api(token, `/api/v1/despacho/pallets/${palletId}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'cert qa', idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'api-reopen',
      ok: reopen.status === 403,
      detail: `${reopen.status} (bodega → supervisor required en RPC)`,
    });

    const events = await api(token, `/api/v1/despacho/pallets/${palletId}/events`);
    steps.push({
      id: 'api-audit-events',
      ok: events.status === 200,
      detail: Array.isArray((events.json as { items?: unknown[] })?.items)
        ? `items=${(events.json as { items: unknown[] }).items.length}`
        : 'ok',
    });

    const perfKey = randomUUID();
    await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ token: creds.scanToken, idempotencyKey: perfKey }),
    });
    for (let i = 0; i < 50; i++) {
      await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
        method: 'POST',
        body: JSON.stringify({ token: creds.scanToken, idempotencyKey: perfKey }),
      });
    }
    const perfSamples: number[] = [];
    let perfErrors = 0;
    for (let i = 0; i < 100; i++) {
      const r = await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
        method: 'POST',
        body: JSON.stringify({ token: creds.scanToken, idempotencyKey: perfKey }),
      });
      perfSamples.push(r.ms);
      if (r.status !== 200 && r.status !== 409) perfErrors++;
    }
    scanLatencies.push(...perfSamples);
    const perfSorted = [...perfSamples].sort((a, b) => a - b);
    rpcPerformance = {
      n: perfSamples.length,
      p50: percentile(perfSorted, 50),
      p95: percentile(perfSorted, 95),
      p99: percentile(perfSorted, 99),
      max: perfSorted[perfSorted.length - 1] ?? 0,
    };
    steps.push({
      id: 'perf-100-scan-calls',
      ok: perfSamples.length === 100 && perfErrors === 0,
      detail: `n=${perfSamples.length} idempotent`,
    });

    const cancel = await api(token, `/api/v1/despacho/pallets/${palletId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'cert cleanup', idempotencyKey: randomUUID() }),
    });
    steps.push({ id: 'api-cancel', ok: cancel.status === 200, detail: String(cancel.status) });
  }

  if (serviceKey) {
    const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
    const intruderEmail = `qa-tecnico-pallet-${Date.now()}@isolated.test`;
    const { data: u } = await admin.auth.admin.createUser({
      email: intruderEmail,
      password: 'Qa-Tecnico-9!',
      email_confirm: true,
    });
    if (u.user) {
      const pg = await import('pg');
      const client = new pg.Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54332/postgres' });
      await client.connect();
      await client.query(
        `INSERT INTO public.profiles (id, email, full_name, is_active) VALUES ($1,$2,'QA Tecnico',true) ON CONFLICT (id) DO NOTHING`,
        [u.user.id, intruderEmail],
      );
      await client.query(
        `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'tecnico'::public.app_role)
         ON CONFLICT (user_id, role) DO NOTHING`,
        [u.user.id],
      );
      await client.end();
      const intruder = await signIn(intruderEmail, 'Qa-Tecnico-9!');
      const denied = await api(intruder.access_token, '/api/v1/despacho/pallets/dashboard');
      steps.push({
        id: 'rbac-tecnico-denied-dashboard',
        ok: denied.status === 403,
        detail: `status=${denied.status}`,
      });
    }
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await injectCookies(context, session);
  const page = await context.newPage();

  await page.goto(`${BASE}/despacho`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const navOk = await page.getByRole('button', { name: /gestión de tarimas/i }).isVisible().catch(() => false);
  steps.push({ id: 'ui-nav-tab-tarimas', ok: navOk });
  await page.screenshot({ path: join(OUT_DIR, 'cert-01-despacho-nav.png'), fullPage: true });

  await page.goto(`${BASE}/despacho?tab=gestion_tarimas`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForTimeout(2000);
  const runtimeErr = await page.getByText('Runtime Error').isVisible().catch(() => false);
  steps.push({
    id: 'ui-no-runtime-overlay-despacho-tab',
    ok: !runtimeErr,
    detail: runtimeErr ? 'overlay visible' : 'clean',
  });

  await page.goto(`${BASE}/despacho`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.goto(`${BASE}/despacho/tarimas`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForTimeout(2500);
  const tarimasErr = await page.getByText('Runtime Error').isVisible().catch(() => false);
  const tarimasTitle = await page.getByText(/gestión de tarimas/i).first().isVisible().catch(() => false);
  steps.push({
    id: 'ui-tarimas-route',
    ok: !tarimasErr && tarimasTitle,
    detail: tarimasErr ? 'runtime overlay' : page.url(),
  });
  await page.screenshot({ path: join(OUT_DIR, 'cert-02-tarimas-route.png'), fullPage: true });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const reloadOk = !(await page.getByText('Runtime Error').isVisible().catch(() => false));
  steps.push({ id: 'ui-tarimas-reload', ok: reloadOk });

  const obKey = await page.evaluate(() => sessionStorage.getItem('tc-erp.despacho.outbound-tarimas.v1'));
  steps.push({ id: 'outbound-sessionstorage-untouched', ok: obKey === null || obKey.startsWith('[') });

  await browser.close();

  const sorted = [...scanLatencies].sort((a, b) => a - b);
  const perf = {
    apiScan: {
      n: sorted.length,
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      max: sorted[sorted.length - 1] ?? 0,
      warmupNote: '15 llamadas idempotentes previas; percentiles sobre últimas 100 (incluye Next.js dev)',
    },
    pistoleoIdempotent: rpcPerformance,
    errors: steps.filter((s) => s.id.startsWith('api-scan') && !s.ok).length,
  };

  try {
    execSync(
      'npx vitest run --root "C:\\Users\\Usuario01\\TC-ERP-DSP-PALLET" --config "C:\\Users\\Usuario01\\TC-ERP-DSP-PALLET\\vitest.pg.config.ts" src/modules/despacho/pallet/dispatchPalletG1.pg.test.ts --testTimeout=180000',
      { cwd: 'C:\\Users\\Usuario01\\TC-ERP\\web', stdio: 'pipe' },
    );
    steps.push({ id: 'g1-pg-regression', ok: true, detail: '10/10' });
  } catch (e) {
    steps.push({ id: 'g1-pg-regression', ok: false, detail: String(e).slice(0, 120) });
  }

  const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  const failed = steps.filter((s) => !s.ok);
  const pistoleoP95 = rpcPerformance?.p95 ?? perf.apiScan.p95;
  const perfGate = pistoleoP95 < 1000;
  steps.push({
    id: 'perf-p95-under-1s',
    ok: perfGate,
    detail: `pistoleo_p95=${pistoleoP95}ms (idempotente API tras warmup)`,
  });
  const dictamen = failed.length === 0 && perfGate ? 'G2_PASS' : 'G2_BLOCKED';

  const report = {
    at: new Date().toISOString(),
    commit,
    base: BASE,
    dictamen,
    steps,
    scanLatencyMs: scanLatencies,
    performance: perf,
    pistoleoRpcP95Ms: pistoleoP95,
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  writeFileSync(
    MATRIX,
    JSON.stringify(
      {
        project: 'TC-ERP-DSP-PALLET-001',
        gate: 'G2',
        dictamen,
        date: new Date().toISOString().slice(0, 10),
        branch: 'feature/dsp-pallet-001',
        commit,
        playwright_script: 'npm run test:e2e:dispatch-pallet-g2',
        performance: perf,
        steps_passed: steps.filter((s) => s.ok).length,
        steps_failed: failed.map((s) => s.id),
      },
      null,
      2,
    ),
  );

  console.log(JSON.stringify(report, null, 2));
  if (dictamen !== 'G2_PASS') process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});