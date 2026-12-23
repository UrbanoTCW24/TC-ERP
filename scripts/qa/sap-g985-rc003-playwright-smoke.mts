/**
 * Smoke UI mínimo — Integración SAP / G985 v1 en Preview QA.
 * Complementa sap-g985-mvp-etl-001-e2e.mts (HTTP). Archivo pequeño (~200 filas).
 */
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { Client } from 'pg';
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

function supabaseCookieNames(supabaseUrl: string): string[] {
  const h = new URL(supabaseUrl).hostname.replace(/\./g, '-');
  return [`sb-${h}-auth-token`];
}

async function createSupervisorSession() {
  if (!serviceKey || !anonKey) throw new Error('QA Supabase keys requeridas');
  const dbUrl = process.env.QA_DATABASE_URL?.trim() ?? process.env.DATABASE_URL?.trim();
  const email = process.env.QA_SUPERVISOR_EMAIL?.trim() ?? `qa-sap-pw-${Date.now()}@preview.qa`;
  const password = process.env.QA_SUPERVISOR_PASSWORD?.trim() ?? 'Qa-Sap-Pw-Smoke-9!';
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  let userId: string | undefined;
  if (!process.env.QA_SUPERVISOR_EMAIL) {
    const { data: u, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'QA SAP Playwright' },
    });
    if (error || !u.user) throw error ?? new Error('createUser');
    userId = u.user.id;
    if (!dbUrl) throw new Error('QA_DATABASE_URL requerido para rol supervisor en usuario nuevo');
    const pg = new Client({ connectionString: dbUrl });
    await pg.connect();
    await pg.query(
      `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [userId, 'QA SAP Playwright', email]
    );
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'supervisor'::public.app_role) ON CONFLICT DO NOTHING`,
      [userId]
    );
    await pg.end();
  }
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error: signErr } = await auth.auth.signInWithPassword({ email, password });
  if (signErr || !data.session) throw signErr ?? new Error('signIn');
  return data.session;
}

function writeSmallXlsx(path: string): void {
  const headers = ['Material', 'Texto breve de material', 'Número de serie', 'Centro', 'Almacén', 'Lote'];
  const rows = Array.from({ length: ROWS }, (_, i) => ({
    Material: '1005749',
    'Texto breve de material': 'PW SYN',
    'Número de serie': String(19_000_000_000 + i),
    Centro: 'G985',
    Almacén: 'G000',
    Lote: 'VALORADO',
  }));
  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path, { bookType: 'xlsx', compression: true });
}

async function main() {
  const session = await createSupervisorSession();
  const xlsxPath = join(process.cwd(), 'artifacts', `.tmp-sap-pw-smoke-${ROWS}.xlsx`);
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeSmallXlsx(xlsxPath);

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
    extraHTTPHeaders: bypass ? { 'x-vercel-protection-bypass': bypass } : undefined,
  });
  const payload = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: session.user,
  });
  await context.addCookies(
    supabaseCookieNames(apiUrl).map((name) => ({
      name,
      value: `base64-${stringToBase64URL(payload)}`,
      domain: host,
      path: '/',
      httpOnly: false,
      secure: BASE.startsWith('https'),
      sameSite: 'Lax',
    }))
  );

  const page = await context.newPage();
  try {
    await page.goto(`${BASE}/integracion-sap`, { waitUntil: 'networkidle', timeout: 120_000 });
    const selectBtn = page.getByRole('button', { name: /Seleccionar Excel G985/i });
    await selectBtn.waitFor({ state: 'visible', timeout: 60_000 });
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      selectBtn.click(),
    ]);
    await fileChooser.setFiles(xlsxPath);
    await page.getByText(/Transferencia \d+%/i).waitFor({ state: 'visible', timeout: 120_000 }).catch(() => {});
    await page.getByText(/COMPLETED/i).waitFor({ state: 'visible', timeout: 600_000 });
    evidence.pass = true;
    evidence.dictamen = 'PLAYWRIGHT_PASS';
  } catch (e) {
    evidence.dictamen = 'PLAYWRIGHT_FAIL';
    evidence.error = e instanceof Error ? e.message : String(e);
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