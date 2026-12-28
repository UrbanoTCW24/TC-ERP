/**
 * T16 — SAP G985 v1 end-to-end (aislado): prepare → upload → confirm → process → inventario.
 *
 * Env:
 *   G985_CERT_ROWS (default 150000)
 *   LAB_GATE_E2E_BASE_URL (default http://127.0.0.1:3002)
 */
import ExcelJS from 'exceljs';
import { config } from 'dotenv';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { withQaPg } from './lib/qa-pg';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3002').replace(/\/$/, '');
const ROWS = Number(process.env.G985_CERT_ROWS ?? '150000');
const OUT_DIR = join(process.cwd(), 'artifacts', 'master-release-functional-20');
const OUT = join(OUT_DIR, 't16-g985-v1.json');
const XLSX_PATH = join(OUT_DIR, `g985-cert-${ROWS}.xlsx`);

const HEADERS = [
  'Material',
  'Texto breve de material',
  'Número de serie',
  'Centro',
  'Almacén',
  'Lote',
  'Status del sistema',
  'Lote de stock',
] as const;

async function signIn(): Promise<string> {
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim();
  const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
  const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
  if (!email || !password || !ANON) throw new Error('QA creds missing');
  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token) throw error ?? new Error('signIn');
  return data.session.access_token;
}

async function ensureWorkbook(rowCount: number): Promise<{ path: string; bytes: number }> {
  mkdirSync(OUT_DIR, { recursive: true });
  try {
    const st = statSync(XLSX_PATH);
    if (st.size > 0) return { path: XLSX_PATH, bytes: st.size };
  } catch {
    /* generate */
  }

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: XLSX_PATH,
    useStyles: false,
    useSharedStrings: false,
  });
  const sheet = workbook.addWorksheet('G985');
  sheet.addRow(HEADERS).commit();

  for (let i = 0; i < rowCount; i++) {
    const serial = `G985MR${String(i).padStart(12, '0')}`;
    sheet
      .addRow([
        '1005749',
        'SMART CARD CERT QA',
        serial,
        'G985',
        'G000',
        'VALORADO',
        'ALMA',
        'VALORADO',
      ])
      .commit();
    if (i > 0 && i % 25_000 === 0) console.log(`[t16] filas escritas ${i}/${rowCount}`);
  }
  await workbook.commit();
  const bytes = statSync(XLSX_PATH).size;
  console.log(`[t16] xlsx listo ${bytes} bytes (${rowCount} filas)`);
  return { path: XLSX_PATH, bytes };
}

async function uploadSignedUrl(signedUrl: string, filePath: string, contentType: string): Promise<void> {
  const buf = readFileSync(filePath);
  const res = await fetch(signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
    body: buf,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`upload PUT ${res.status}: ${text.slice(0, 200)}`);
  }
}

async function main() {
  const t0 = Date.now();
  if (!Number.isFinite(ROWS) || ROWS < 1000) throw new Error('G985_CERT_ROWS inválido (mín 1000)');

  const token = await signIn();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const { path: filePath, bytes } = await ensureWorkbook(ROWS);
  const fileName = `G985-cert-${ROWS}.xlsx`;

  const prepareRes = await fetch(`${BASE}/api/sap/import-jobs/prepare`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ fileName, fileSize: bytes }),
  });
  const prepareJson = (await prepareRes.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    job?: { id: string };
    upload?: { signedUrl: string; path: string; token: string; bucket?: string };
  };
  if (!prepareRes.ok || !prepareJson.success || !prepareJson.job?.id || !prepareJson.upload?.signedUrl) {
    throw new Error(prepareJson.error ?? `prepare HTTP ${prepareRes.status}`);
  }
  const jobId = prepareJson.job.id;

  if (bytes > 6 * 1024 * 1024) {
    const SR = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
    const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
    const admin = createClient(SUPA, SR, { auth: { persistSession: false } });
    const bucket = prepareJson.upload.bucket ?? 'sap-imports';
    const fileBuf = readFileSync(filePath);
    const { error: upErr } = await admin.storage.from(bucket).upload(prepareJson.upload.path, fileBuf, {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      upsert: false,
    });
    if (upErr) throw new Error(`storage upload: ${upErr.message}`);
  } else {
    await uploadSignedUrl(
      prepareJson.upload.signedUrl,
      filePath,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }

  const confirmRes = await fetch(`${BASE}/api/sap/import-jobs/${jobId}/confirm-upload`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  const confirmJson = (await confirmRes.json().catch(() => ({}))) as { success?: boolean; error?: string };
  if (!confirmRes.ok || !confirmJson.success) {
    throw new Error(confirmJson.error ?? `confirm HTTP ${confirmRes.status}`);
  }

  const inventoryBefore = await withQaPg(async (c) => {
    const { rows } = await c.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.sap_g985_serial_inventory`,
    );
    return Number(rows[0]?.n ?? 0);
  });

  const processRes = await fetch(`${BASE}/api/sap/import-jobs/${jobId}/process`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  const processJson = (await processRes.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    job?: { status: string; total_rows?: number; unique_serials?: number };
  };
  if (!processRes.ok || !processJson.success) {
    throw new Error(processJson.error ?? `process HTTP ${processRes.status}`);
  }

  const inventoryAfter = await withQaPg(async (c) => {
    const { rows } = await c.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.sap_g985_serial_inventory`,
    );
    return Number(rows[0]?.n ?? 0);
  });

  const jobStatus = processJson.job?.status ?? '';
  const totalRows = processJson.job?.total_rows ?? 0;
  const pass =
    jobStatus === 'completed' &&
    totalRows >= ROWS &&
    inventoryAfter >= ROWS &&
    inventoryAfter >= inventoryBefore;

  const summary = {
    at: new Date().toISOString(),
    rows: ROWS,
    bytes,
    jobId,
    jobStatus,
    totalRows,
    inventoryBefore,
    inventoryAfter,
    ms: Date.now() - t0,
    pass,
  };
  writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});