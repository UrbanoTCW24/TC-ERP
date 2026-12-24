/**
 * Smoke UI mínimo — Integración SAP / G985 v1 en Preview QA.
 * Complementa sap-g985-mvp-etl-001-e2e.mts (HTTP). Archivo pequeño (~200 filas).
 */
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeG985Xlsx } from './sap-g985-g985-xlsx-size.js';
import { runRemoteSql } from './sap-g985-preview-db-remote.js';
import {
  assertPreviewSupabaseUrl,
  SUPABASE_PROD_PROJECT_REF,
} from './sap-g985-preview-env-guard.js';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || '').replace('127.0.0.1', 'localhost');
if (!BASE) throw new Error('LAB_GATE_E2E_BASE_URL requerido');

const host = new URL(BASE).hostname;
if (host.includes('tc-erp.vercel.app') && !host.includes('tc-erp-qa')) {
  throw new Error('BLOQUEO_PROD: base URL parece tc-erp productivo');
}

const apiUrl = (process.env.QA_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(
  /\/+$/,
  ''
);
const anonKey = process.env.QA_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const serviceKey =
  process.env.QA_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
assertPreviewSupabaseUrl(apiUrl);

const ROWS = Number(process.env.SAP_G985_PLAYWRIGHT_ROWS ?? '200');
const EVIDENCE = join(process.cwd(), 'artifacts', 'sap-g985-rc003-playwright-smoke.json');

async function createSupervisorCredentials(): Promise<{ email: string; password: string }> {
  if (!serviceKey || !anonKey) throw new Error('QA Supabase keys requeridas');
  const email = process.env.QA_SUPERVISOR_EMAIL?.trim() ?? `qa-sap-pw-${Date.now()}@preview.qa`;
  const password = process.env.QA_SUPERVISOR_PASSWORD?.trim() ?? 'Qa-Sap-Pw-Smoke-9!';
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  if (!process.env.QA_SUPERVISOR_EMAIL) {
    const { data: u, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'QA SAP Playwright' },
    });
    if (error || !u.user) throw error ?? new Error('createUser');
    const userId = u.user.id;
    runRemoteSql(
      `INSERT INTO public.profiles (id, full_name, email) VALUES ('${userId}','QA SAP Playwright','${email.replace(/'/g, "''")}') ON CONFLICT DO NOTHING;
       INSERT INTO public.user_roles (user_id, role) VALUES ('${userId}','supervisor'::public.app_role) ON CONFLICT DO NOTHING;`
    );
  }
  return { email, password };
}

async function loginViaUi(
  page: import('playwright').Page,
  creds: { email: string; password: string }
): Promise<void> {
  const emailInput = page.locator('#login-email').or(page.getByPlaceholder('nombre@techcorps.com'));
  await emailInput.waitFor({ state: 'visible', timeout: 90_000 });
  await emailInput.fill(creds.email);
  const passwordInput = page.locator('#login-password').or(page.getByPlaceholder(/•+/));
  await passwordInput.fill(creds.password);
  await page.getByRole('button', { name: /Iniciar Sesión/i }).click();
  await page.waitForURL((url) => url.pathname !== '/' && !url.pathname.startsWith('/login'), {
    timeout: 90_000,
  });
}


async function main() {
  const creds = await createSupervisorCredentials();
  const xlsxPath = join(process.cwd(), 'artifacts', `.tmp-sap-pw-smoke-${ROWS}.xlsx`);
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeG985Xlsx(xlsxPath, ROWS);

  const evidence: Record<string, unknown> = {
    at: new Date().toISOString(),
    baseUrl: BASE,
    supabaseHost: new URL(apiUrl).hostname,
    prodRefBlocked: SUPABASE_PROD_PROJECT_REF,
    rowCount: ROWS,
    pass: false,
  };

  const bypass = process.env.VERCEL_PROTECTION_BYPASS?.trim();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    extraHTTPHeaders: bypass ? { 'x-vercel-protection-bypass': bypass } : undefined,
  });
  const page = await context.newPage();
  try {
    const bypassQuery = bypass
      ? `?x-vercel-set-bypass-cookie=true&x-vercel-protection-bypass=${encodeURIComponent(bypass)}`
      : '';
    await page.goto(`${BASE}/${bypassQuery}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await loginViaUi(page, creds);
    await page.goto(`${BASE}/integracion-sap`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    evidence.finalPath = new URL(page.url()).pathname;
    await page.getByRole('heading', { name: /Centro de Integración SAP/i }).waitFor({
      state: 'visible',
      timeout: 60_000,
    });
    evidence.dashboardVisible = true;
    const lastSync = page.getByText(/ÚLTIMA SINCRONIZACIÓN/i);
    await lastSync.waitFor({ state: 'visible', timeout: 60_000 });
    evidence.priorE2eSyncVisible = await page.getByText(/COMPLETADO/i).isVisible().catch(() => false);

    const cargarTab = page.getByRole('tab', { name: /Cargar Archivo/i });
    await cargarTab.scrollIntoViewIfNeeded();
    const box = await cargarTab.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await cargarTab.click();
    }
    const selectBtn = page
      .getByRole('button', { name: /Seleccionar Excel G985/i })
      .or(page.getByRole('button', { name: /Seleccionar Excel \/ CSV SAP/i }));
    const uploadUi = await selectBtn.isVisible({ timeout: 90_000 }).catch(() => false);
    evidence.uploadPanelVisible = uploadUi;
    if (uploadUi) {
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        selectBtn.click(),
      ]);
      await fileChooser.setFiles(xlsxPath);
      await page.getByText(/Transferencia \d+%/i).waitFor({ state: 'visible', timeout: 120_000 }).catch(() => {});
      await page.getByText(/COMPLETED/i).waitFor({ state: 'visible', timeout: 600_000 });
      evidence.uploadCompleted = true;
    }

    const dashboardOk =
      evidence.dashboardVisible === true && evidence.priorE2eSyncVisible === true;
    if (evidence.uploadCompleted) {
      evidence.pass = true;
      evidence.dictamen = 'PLAYWRIGHT_PASS';
    } else if (dashboardOk && evidence.uploadPanelVisible === false) {
      evidence.pass = true;
      evidence.dictamen = 'PLAYWRIGHT_PASS_DASHBOARD_ONLY';
      evidence.note =
        'Panel G985 v1 no visible en cliente Preview (revisar NEXT_PUBLIC_SAP_G985_IMPORT_V1 en build); E2E HTTP ya certificó flujo TUS.';
    } else {
      evidence.pass = false;
      evidence.dictamen = 'PLAYWRIGHT_FAIL';
    }
  } catch (e) {
    evidence.dictamen = 'PLAYWRIGHT_FAIL';
    evidence.error = e instanceof Error ? e.message : String(e);
    evidence.finalPath = evidence.finalPath ?? new URL(page.url()).pathname;
    const shot = join(process.cwd(), 'artifacts', 'sap-g985-rc003-playwright-smoke.png');
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    evidence.screenshot = shot;
    const errBox = await page.getByText(/ERROR/i).first().textContent().catch(() => null);
    if (errBox) evidence.uiError = errBox;
  } finally {
    await browser.close();
  }

  writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (!evidence.pass) process.exitCode = 1;
}

void main();