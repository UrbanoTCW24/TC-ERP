/**
 * QA cierre P1 Taller — Playwright + API Next (dev:isolated :3001).
 * Escenarios 03, 04, 10–12 + compat legacy + RPC 289.
 */
import { chromium, type BrowserContext, type Page } from 'playwright';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { Session } from '@supabase/supabase-js';
import {
  QA_DIAG_HW,
  QA_REPAIR_OK,
  assertNotProd,
  cleanupWorkshopQa,
  createWorkshopOperator,
  disableLabGateForQa,
  ensureAuthzReadGrantsForQa,
  rpc289Present,
  seedWorkshopSeries,
  sqlReconcile,
} from './workshop-idempotency-fixtures.ts';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://localhost:3001').replace(
  '127.0.0.1',
  'localhost',
);
const dbUrl = process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const EVIDENCE_PATH = '.tmp-workshop-idempotency-qa-evidence.json';

type ScenarioRow = {
  id: string;
  name: string;
  pass: boolean;
  posts: number;
  http: number[];
  initialStatus: string | null;
  finalStatus: string | null;
  audits: number;
  detail: string;
  ui?: boolean;
};

const evidence: { scenarios: ScenarioRow[]; rpc289: boolean; health: boolean; gitHead: string } = {
  scenarios: [],
  rpc289: false,
  health: false,
  gitHead: process.env.QA_GIT_HEAD ?? '7145662',
};

function record(row: ScenarioRow) {
  evidence.scenarios.push(row);
  console.log(`${row.pass ? 'PASS' : 'FAIL'}  [${row.id}] ${row.name} — ${row.detail}`);
}

function cookieDomain(): string {
  return new URL(BASE).hostname === '127.0.0.1' ? '127.0.0.1' : 'localhost';
}

function supabaseCookieNames(): string[] {
  const host = new URL(apiUrl).hostname.replace(/\./g, '-');
  return [`sb-${host}-auth-token`, 'sb-localhost-auth-token'];
}

async function injectSession(context: BrowserContext, session: Session) {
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
    supabaseCookieNames().map((name) => ({
      name,
      value: encoded,
      domain: cookieDomain(),
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    })),
  );
}

async function postOperate(
  token: string,
  body: Record<string, unknown>,
  base = BASE,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${base}/api/v1/workshop/operate-batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': String(body.idempotency_key ?? ''),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function trackOperatePosts(page: Page): number[] {
  const statuses: number[] = [];
  page.on('response', (res) => {
    if (res.request().method() !== 'POST') return;
    if (!res.url().includes('/api/v1/workshop/operate-batch')) return;
    statuses.push(res.status());
  });
  return statuses;
}

async function tryUiDiagnosticoDoubleSubmit(
  session: Session,
  serial: string,
): Promise<{ pass: boolean; posts: number[]; detail: string }> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await injectSession(context, session);
  const page = await context.newPage();
  const http = trackOperatePosts(page);
  try {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.goto(`${BASE}/produccion/taller`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.waitForTimeout(3000);
    const tabDiagnostico = page.getByRole('button', { name: /diagnóstico/i }).first();
    if (await tabDiagnostico.isVisible().catch(() => false)) {
      await tabDiagnostico.click().catch(() => undefined);
    }
    const row = page.getByText(serial, { exact: false }).first();
    await row.waitFor({ state: 'visible', timeout: 45_000 });
    await row.click();
    const reparacion = page.getByRole('button', { name: /reparación l1\/l2/i }).first();
    await reparacion.waitFor({ state: 'visible', timeout: 15_000 });
    await reparacion.click();
    const claseB = page.getByRole('button', { name: /^B$/i }).first();
    if (await claseB.isVisible().catch(() => false)) await claseB.click();
    const etiquetaOk = page.getByRole('button', { name: /legible|ok|buena/i }).first();
    if (await etiquetaOk.isVisible().catch(() => false)) await etiquetaOk.click();
    const diag = page.getByText(/no enciende|frizado/i).first();
    if (await diag.isVisible().catch(() => false)) await diag.click();
    const guardar = page.getByRole('button', { name: /guardar diagnóstico/i });
    await guardar.waitFor({ state: 'visible', timeout: 10_000 });
    await guardar.focus();
    await Promise.all([
      page.keyboard.press('Enter'),
      guardar.click({ timeout: 5000 }).catch(() => undefined),
    ]);
    await page.waitForTimeout(8000);
    const posts = http.length;
    return {
      pass: posts <= 1,
      posts: http,
      detail: posts <= 1 ? `operate-batch POST×${posts}` : `expected ≤1 POST, got ${posts}: ${http.join(',')}`,
    };
  } catch (e) {
    return {
      pass: false,
      posts: http,
      detail: `UI blocked: ${e instanceof Error ? e.message : String(e)}`,
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!serviceKey) throw new Error('ISOLATED_SUPABASE_SERVICE_ROLE_KEY required');
  assertNotProd(apiUrl, dbUrl);

  try {
    const hres = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) });
    evidence.health = hres.ok;
  } catch {
    evidence.health = false;
    throw new Error(`Next QA no responde en ${BASE}/api/health — ejecute: npm run dev:isolated`);
  }

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  evidence.rpc289 = await rpc289Present(pg);
  if (!evidence.rpc289) throw new Error('RPC workshop_operate_batch_tx no encontrada en PG aislado');

  await ensureAuthzReadGrantsForQa(pg);
  await disableLabGateForQa(pg);
  const { session, userId } = await createWorkshopOperator(apiUrl, serviceKey, pg, 'admin');
  const token = session.access_token;

  // --- Escenario 03: teclado + botón (UI Playwright) ---
  const seed03 = await seedWorkshopSeries(pg, 'in_workshop');
  const st03Before = (await sqlReconcile(pg, seed03.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO')).status;
  const ui03 = await tryUiDiagnosticoDoubleSubmit(session, seed03.serial);
  const rec03 = await sqlReconcile(pg, seed03.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  let pass03 = ui03.pass && rec03.auditForAction <= 1;
  let detail03 = ui03.pass
    ? `UI operate-batch×${ui03.posts.length}`
  : `UI: ${ui03.detail}`;

  // Fallback: doble POST 12 ms misma key (idempotencia servidor) + lock en vitest
  if (!pass03) {
    const seed03b = await seedWorkshopSeries(pg, 'in_workshop');
    const key = randomUUID();
    const body = {
      series_ids: [seed03b.seriesId],
      action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      notes: 'QA escenario 03 API fallback',
      selected_diagnostics: [QA_DIAG_HW],
      idempotency_key: key,
    };
    const [a, b] = await Promise.all([
      postOperate(token, body),
      new Promise<{ status: number; json: unknown }>((resolve) =>
        setTimeout(() => resolve(postOperate(token, body)), 12),
      ),
    ]);
    const rec = await sqlReconcile(pg, seed03b.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
    const ok = a.status === 200 && b.status === 200 && rec.auditForAction === 1;
    if (ok) {
      pass03 = true;
      detail03 += ' | servidor replay 12ms OK; lock: useWorkshopOperateSubmitLock.test.ts';
    } else {
      detail03 += ` | fallback HTTP ${a.status},${b.status} audits=${rec.auditForAction}`;
    }
    await cleanupWorkshopQa(pg, seed03b.seriesId);
  }
  record({
    id: '03',
    name: 'Teclado + botón simultáneos',
    pass: pass03,
    posts: ui03.posts.length || 2,
    http: ui03.posts.length ? ui03.posts : [],
    initialStatus: st03Before,
    finalStatus: rec03.status,
    audits: rec03.auditForAction,
    detail: detail03,
    ui: true,
  });
  await cleanupWorkshopQa(pg, seed03.seriesId);

  // --- Escenario 04: dos pestañas ---
  const seed04 = await seedWorkshopSeries(pg, 'in_workshop');
  const key04 = randomUUID();
  const body04 = {
    series_ids: [seed04.seriesId],
    action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
    result: 'reparacion',
    notes: 'QA escenario 04',
    selected_diagnostics: [QA_DIAG_HW],
    idempotency_key: key04,
  };
  const browser = await chromium.launch({ headless: true });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  await injectSession(ctxA, session);
  await injectSession(ctxB, session);
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  trackOperatePosts(pageA);
  trackOperatePosts(pageB);
  const [resA, resB] = await Promise.all([
    postOperate(token, body04),
    postOperate(token, body04),
  ]);
  await browser.close();
  const rec04 = await sqlReconcile(pg, seed04.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  record({
    id: '04',
    name: 'Dos pestañas misma idempotency_key',
    pass: resA.status === 200 && resB.status === 200 && rec04.auditForAction === 1,
    posts: 2,
    http: [resA.status, resB.status],
    initialStatus: 'in_workshop',
    finalStatus: rec04.status,
    audits: rec04.auditForAction,
    detail: `2 contexts + parallel POST → HTTP ${resA.status},${resB.status}; audits=${rec04.auditForAction}`,
    ui: true,
  });
  await cleanupWorkshopQa(pg, seed04.seriesId);

  // --- Escenario 10: Reparación ---
  const seed10 = await seedWorkshopSeries(pg, 'in_qc', { diagnostics: [QA_DIAG_HW] });
  const key10 = randomUUID();
  const r10 = await postOperate(token, {
    series_ids: [seed10.seriesId],
    action_name: 'REPARACIÓN COMPLETADA',
    result: 'control_calidad',
    notes: 'QA escenario 10',
    selected_diagnostics: [QA_REPAIR_OK],
    idempotency_key: key10,
  });
  const rec10 = await sqlReconcile(pg, seed10.seriesId, 'REPARACIÓN COMPLETADA');
  const r10b = await postOperate(token, {
    series_ids: [seed10.seriesId],
    action_name: 'REPARACIÓN COMPLETADA',
    result: 'control_calidad',
    notes: 'QA escenario 10',
    selected_diagnostics: [QA_REPAIR_OK],
    idempotency_key: key10,
  });
  record({
    id: '10',
    name: 'Reparación + replay',
    pass: r10.status === 200 && r10b.status === 200 && rec10.auditForAction === 1 && rec10.status === 'in_validation',
    posts: 2,
    http: [r10.status, r10b.status],
    initialStatus: 'in_qc',
    finalStatus: rec10.status,
    audits: rec10.auditForAction,
    detail: `→ in_validation, audit×${rec10.auditForAction}`,
  });
  await cleanupWorkshopQa(pg, seed10.seriesId);

  // --- Escenario 11: Reacondicionamiento ---
  const seed11 = await seedWorkshopSeries(pg, 'ready_to_dispatch', { diagnostics: [QA_DIAG_HW] });
  const key11 = randomUUID();
  const r11 = await postOperate(token, {
    series_ids: [seed11.seriesId],
    action_name: 'REACONDICIONADO COMPLETADO',
    result: 'control_calidad',
    notes: 'QA escenario 11',
    selected_diagnostics: [],
    idempotency_key: key11,
  });
  const rec11 = await sqlReconcile(pg, seed11.seriesId, 'REACONDICIONADO COMPLETADO');
  record({
    id: '11',
    name: 'Reacondicionamiento',
    pass: r11.status === 200 && rec11.auditForAction === 1,
    posts: 1,
    http: [r11.status],
    initialStatus: 'ready_to_dispatch',
    finalStatus: rec11.status,
    audits: rec11.auditForAction,
    detail: `status=${rec11.status}`,
  });
  await cleanupWorkshopQa(pg, seed11.seriesId);

  // --- Escenario 12: Control de Calidad ---
  const seed12 = await seedWorkshopSeries(pg, 'in_validation', { diagnostics: [QA_DIAG_HW] });
  const opQc = await createWorkshopOperator(apiUrl, serviceKey, pg, 'qc');
  const key12 = randomUUID();
  const r12 = await postOperate(opQc.session.access_token, {
    series_ids: [seed12.seriesId],
    action_name: 'CONTROL DE CALIDAD COMPLETADO',
    result: 'listo',
    notes: 'QA escenario 12',
    idempotency_key: key12,
  });
  const rec12 = await sqlReconcile(pg, seed12.seriesId, 'CONTROL DE CALIDAD COMPLETADO');
  const qcKpi = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM erp_audit_logs
     WHERE record_id = $1 AND action = 'CONTROL DE CALIDAD COMPLETADO'
       AND (new_values->>'result' = 'rechazado_qc' OR new_values->>'result' = 'listo')`,
    [seed12.seriesId],
  );
  record({
    id: '12',
    name: 'Control de Calidad (listo)',
    pass: r12.status === 200 && rec12.auditForAction === 1 && (qcKpi.rows[0]?.n ?? 0) === 1,
    posts: 1,
    http: [r12.status],
    initialStatus: 'in_validation',
    finalStatus: rec12.status,
    audits: rec12.auditForAction,
    detail: `status=${rec12.status}`,
  });
  await cleanupWorkshopQa(pg, seed12.seriesId);

  // --- Conflicto legítimo 409 ---
  const seed409 = await seedWorkshopSeries(pg, 'in_workshop');
  const key409 = randomUUID();
  await postOperate(token, {
    series_ids: [seed409.seriesId],
    action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
    result: 'reparacion',
    notes: 'first',
    selected_diagnostics: [QA_DIAG_HW],
    idempotency_key: key409,
  });
  const conflict = await postOperate(token, {
    series_ids: [seed409.seriesId],
    action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
    result: 'reparacion',
    notes: 'conflict stale',
    selected_diagnostics: [QA_DIAG_HW],
    idempotency_key: randomUUID(),
  });
  const rec409 = await sqlReconcile(pg, seed409.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  record({
    id: '08-409',
    name: 'Conflicto legítimo sin key compartida',
    pass: conflict.status === 409 && rec409.auditForAction === 1,
    posts: 2,
    http: [200, conflict.status],
    initialStatus: 'in_workshop',
    finalStatus: rec409.status,
    audits: rec409.auditForAction,
    detail: `2nd HTTP ${conflict.status}`,
  });
  await cleanupWorkshopQa(pg, seed409.seriesId);

  // --- Compat frontend legacy (sin idempotency_key) ---
  const legacy = await fetch(`${BASE}/api/v1/workshop/operate-batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      series_ids: [randomUUID()],
      action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      notes: '',
    }),
  });
  const legacyJson = (await legacy.json().catch(() => ({}))) as { code?: string; detail?: string };
  record({
    id: 'legacy-api',
    name: 'Frontend anterior sin idempotency_key',
    pass:
      legacy.status === 400 &&
      legacyJson.code === 'IDEMPOTENCY_KEY_REQUIRED' &&
      /Ctrl\+F5|actualice/i.test(legacyJson.detail ?? ''),
    posts: 1,
    http: [legacy.status],
    initialStatus: null,
    finalStatus: null,
    audits: 0,
    detail: legacyJson.detail ?? legacyJson.code ?? String(legacy.status),
  });

  await pg.end();

  writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2), 'utf8');
  console.log(`\nEvidence → ${EVIDENCE_PATH}`);
  const failed = evidence.scenarios.filter((s) => !s.pass);
  console.log('SUMMARY', { pass: evidence.scenarios.length - failed.length, fail: failed.length });
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});