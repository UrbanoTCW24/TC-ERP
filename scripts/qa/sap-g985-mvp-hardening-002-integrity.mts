/**
 * MVP-HARDENING-002 — casos integridad (conflictos material/valoración).
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import * as XLSX from 'xlsx';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001').replace(
  '127.0.0.1',
  'localhost'
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';

async function supervisor(): Promise<string> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-int-${Date.now()}@isolated.test`;
  const password = 'Qa-Int-9!';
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

function writeConflictXlsx(path: string) {
  const rows = [
    {
      Material: '1005749',
      'Texto breve de material': 'A',
      'Número de serie': 'CONFLICTQA001',
      Centro: 'G985',
      Almacén: 'G000',
      Lote: 'VALORADO',
      'Status del sistema': 'ALMA',
      'Modificado el': '2026-12-07',
      'Modificado por': 'QA',
      'Creado el': '2026-12-01',
      Autor: 'QA',
      'Lote de stock': 'VALORADO',
    },
    {
      Material: '1005749',
      'Texto breve de material': 'B',
      'Número de serie': 'CONFLICTQA001',
      Centro: 'G985',
      Almacén: 'G000',
      Lote: 'NOVALORAD',
      'Status del sistema': 'ALMA',
      'Modificado el': '2026-12-07',
      'Modificado por': 'QA',
      'Creado el': '2026-12-01',
      Autor: 'QA',
      'Lote de stock': 'NOVALORAD',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path);
}

async function main() {
  const token = await supervisor();
  const dir = join(tmpdir(), 'sap-int');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'conflict.xlsx');
  writeConflictXlsx(path);
  const bytes = readFileSync(path);
  const prep = await fetch(`${BASE}/api/sap/import-jobs/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: 'conflict.xlsx', fileSize: bytes.length }),
  });
  const prepJson = (await prep.json()) as Record<string, unknown>;
  const jobId = (prepJson.job as { id: string }).id;
  const upload = prepJson.upload as { bucket: string; path: string };
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  await admin.storage.from(upload.bucket).upload(upload.path, bytes, {
    upsert: false,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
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
  const pass = !proc.ok && /conflict|contradict|material|valoraci/i.test(String(json.error ?? ''));
  const evidence = {
    at: new Date().toISOString(),
    pass,
    httpStatus: proc.status,
    error: json.error,
    fileBytes: statSync(path).size,
  };
  writeFileSync(
    join(process.cwd(), 'artifacts', 'sap-g985-mvp-hardening-002-integrity.json'),
    JSON.stringify(evidence, null, 2)
  );
  console.log(JSON.stringify(evidence, null, 2));
  if (!pass) process.exitCode = 1;
}

void main();