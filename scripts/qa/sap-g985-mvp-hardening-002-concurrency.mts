/**
 * MVP-HARDENING-002 — concurrencia: dos jobs en paralelo + doble process.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import * as XLSX from 'xlsx';
import { tusCreateAndUpload } from './sap-g985-storage-qa.ts';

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
const TUS_CHUNK = 6 * 1024 * 1024;

async function supervisor(): Promise<string> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-conc-${Date.now()}@isolated.test`;
  const password = 'Qa-Conc-9!';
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

function miniXlsx(tag: string, baseSerial: number): Buffer {
  const path = join(tmpdir(), `conc-${tag}.xlsx`);
  const rows = Array.from({ length: 30 }, (_, i) => ({
    Material: '1005749',
    'Texto breve de material': tag,
    'Número de serie': String(baseSerial + i),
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
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path);
  return readFileSync(path);
}

async function uploadAndProcess(token: string, name: string, bytes: Buffer): Promise<string> {
  const prepRes = await fetch(`${BASE}/api/sap/import-jobs/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: name, fileSize: bytes.length }),
  });
  const prepJson = (await prepRes.json()) as Record<string, unknown>;
  const jobId = (prepJson.job as { id: string }).id;
  const upload = prepJson.upload as { bucket: string; path: string; token: string };
  await tusCreateAndUpload({
    apiUrl,
    anonKey,
    token,
    signedToken: upload.token,
    bucket: upload.bucket,
    path: upload.path,
    bytes,
    chunkBytes: TUS_CHUNK,
  });
  await fetch(`${BASE}/api/sap/import-jobs/${jobId}/confirm-upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const proc = await fetch(`${BASE}/api/sap/import-jobs/${jobId}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const json = (await proc.json()) as Record<string, unknown>;
  if (!proc.ok) throw new Error(String(json.error));
  return jobId;
}

async function main() {
  const token = await supervisor();
  const a = miniXlsx('A', 13_200_000_000);
  const b = miniXlsx('B', 13_300_000_000);
  const [jobA, jobB] = await Promise.all([
    uploadAndProcess(token, 'conc-a.xlsx', a),
    uploadAndProcess(token, 'conc-b.xlsx', b),
  ]);
  const p1 = await fetch(`${BASE}/api/sap/import-jobs/${jobA}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const p2 = await fetch(`${BASE}/api/sap/import-jobs/${jobA}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const j1 = (await p1.json()) as Record<string, unknown>;
  const j2 = (await p2.json()) as Record<string, unknown>;
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const jobs = await pg.query(
    `SELECT id, status, total_rows, validados_count FROM sap_import_jobs WHERE id = ANY($1::uuid[])`,
    [[jobA, jobB]]
  );
  await pg.end();
  const pass =
    jobA !== jobB &&
    (j1.job as { status?: string })?.status === 'completed' &&
    (j2.job as { status?: string })?.status === 'completed' &&
    jobs.rows.length === 2 &&
    jobs.rows.every((r) => r.status === 'completed' && Number(r.total_rows) === 30);
  const evidence = { at: new Date().toISOString(), pass, jobA, jobB, jobs: jobs.rows };
  const out = join(process.cwd(), 'artifacts', 'sap-g985-mvp-hardening-002-concurrency.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (!pass) process.exitCode = 1;
}

void main();