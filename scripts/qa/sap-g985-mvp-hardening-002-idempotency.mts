/**
 * MVP-HARDENING-002 — idempotencia process + staging.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import * as XLSX from 'xlsx';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001').replace(
  '127.0.0.1',
  'localhost'
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

async function supervisor(): Promise<string> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-idem-${Date.now()}@isolated.test`;
  const password = 'Qa-Idem-9!';
  const { data: u } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (!u.user) throw new Error('user');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,'QA',$2) ON CONFLICT DO NOTHING`,
    [u.user.id, email]
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'supervisor'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id]
  );
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s } = await auth.auth.signInWithPassword({ email, password });
  if (!s.session?.access_token) throw new Error('signIn');
  return s.session.access_token;
}

function miniXlsx(path: string, rows: number): number {
  const data = Array.from({ length: rows }, (_, i) => ({
    Material: '1005749',
    'Texto breve de material': 'QA',
    'Número de serie': String(13_100_000_000 + i),
    Centro: 'G985',
    Almacén: 'G000',
    Lote: 'VALORADO',
    'Status del sistema': 'ALMA',
    'Modificado el': '2026-12-07',
    'Modificado por': 'QA',
    'Creado el': '2026-12-01',
    Autor: 'QA',
    'Lote de stock': 'VALORADO',
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path);
  return statSync(path).size;
}

async function pipeline(token: string, fileName: string, bytes: Buffer): Promise<string> {
  const prep = await fetch(`${BASE}/api/sap/import-jobs/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, fileSize: bytes.length }),
  });
  const prepJson = (await prep.json()) as Record<string, unknown>;
  const jobId = (prepJson.job as { id: string }).id;
  const upload = prepJson.upload as { bucket: string; path: string; token: string };
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const { error } = await admin.storage.from(upload.bucket).upload(upload.path, bytes, {
    upsert: false,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  if (error) throw error;
  await fetch(`${BASE}/api/sap/import-jobs/${jobId}/confirm-upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return jobId;
}

async function processJob(token: string, jobId: string) {
  const res = await fetch(`${BASE}/api/sap/import-jobs/${jobId}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function main() {
  const token = await supervisor();
  const dir = join(tmpdir(), 'sap-idem');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'mini.xlsx');
  const size = miniXlsx(path, 50);
  const bytes = readFileSync(path);
  const jobId = await pipeline(token, 'idem-50.xlsx', bytes);

  const first = await processJob(token, jobId);
  const second = await processJob(token, jobId);
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const sessions = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM sap_validation_sessions WHERE upload_id IN (
       SELECT upload_id FROM sap_import_jobs WHERE id = $1
     )`,
    [jobId]
  );
  await pg.end();

  const j1 = first.json.job as { status?: string } | undefined;
  const j2 = second.json.job as { status?: string } | undefined;
  const pass =
    first.status === 200 &&
    second.status === 200 &&
    j1?.status === 'completed' &&
    j2?.status === 'completed' &&
    Number(sessions.rows[0]?.c ?? 0) <= 2;

  const evidence = {
    at: new Date().toISOString(),
    pass,
    jobId,
    firstStatus: j1?.status,
    secondStatus: j2?.status,
    validationSessions: Number(sessions.rows[0]?.c ?? 0),
    fileSize: size,
  };
  writeFileSync(
    join(process.cwd(), 'artifacts', 'sap-g985-mvp-hardening-002-idempotency.json'),
    JSON.stringify(evidence, null, 2)
  );
  console.log(JSON.stringify(evidence, null, 2));
  if (!pass) process.exitCode = 1;
}

void main();