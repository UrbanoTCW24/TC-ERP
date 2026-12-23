/**
 * MVP-HARDENING-002 — 3× import ~150k + opcional ~50 MiB.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import * as XLSX from 'xlsx';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

import { createClient } from '@supabase/supabase-js';
import {
  storageObjectByteSize,
  tusCreateAndUpload,
} from './sap-g985-storage-qa.ts';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001').replace(
  '127.0.0.1',
  'localhost'
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const RUNS = Number(process.env.HARDENING_BENCHMARK_RUNS ?? '3');
const ROW_COUNT = Number(process.env.HARDENING_BENCHMARK_ROWS ?? '149159');
const STRESS_50 = process.env.HARDENING_STRESS_50MB === '1';
const TUS_CHUNK = 6 * 1024 * 1024;

function serialAt(i: number): string {
  return String(13_000_000_000 + i);
}

function buildRow(i: number, pad: number) {
  return {
    Material: '1005749',
    'Texto breve de material': 'BENCH '.padEnd(pad, 'X'),
    'Número de serie': serialAt(i),
    Centro: 'G985',
    Almacén: 'G000',
    Lote: 'VALORADO',
    'Status del sistema': 'ALMA',
    'Modificado el': '2026-12-07',
    'Modificado por': 'QA',
    'Creado el': '2026-12-01',
    Autor: 'QA',
    'Lote de stock': 'VALORADO',
  };
}

function writeXlsx(path: string, rows: number, pad: number): number {
  const data = Array.from({ length: rows }, (_, i) => buildRow(i, pad));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path, { bookType: 'xlsx', compression: true });
  return statSync(path).size;
}

function growToMin(path: string, minBytes: number): { rows: number; bytes: number } {
  let rows = ROW_COUNT;
  let pad = 20;
  let bytes = writeXlsx(path, rows, pad);
  while (bytes < minBytes && pad < 200) {
    pad += 10;
    bytes = writeXlsx(path, rows, pad);
  }
  return { rows, bytes };
}

async function supervisor(): Promise<string> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-bench-${Date.now()}@isolated.test`;
  const password = 'Qa-Bench-9!';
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

type RunStats = {
  run: number;
  rowCount: number;
  fileBytes: number;
  transferMs: number;
  confirmMs: number;
  processMs: number;
  totalMs: number;
  heapUsedMaxMb: number;
  validados: number;
  matched: number;
  totalRows: number;
  lockWaits?: number;
};

async function oneRun(token: string, runIndex: number, rowCount: number, pad: number): Promise<RunStats> {
  let heapMax = 0;
  const bumpHeap = () => {
    const h = process.memoryUsage().heapUsed;
    if (h > heapMax) heapMax = h;
  };
  bumpHeap();
  const dir = join(tmpdir(), 'sap-bench');
  mkdirSync(dir, { recursive: true });
  const xlsxPath = join(dir, `bench-${runIndex}-${rowCount}.xlsx`);
  const gen0 = Date.now();
  const fileBytes = writeXlsx(xlsxPath, rowCount, pad);
  bumpHeap();
  const bytes = readFileSync(xlsxPath);
  const prepRes = await fetch(`${BASE}/api/sap/import-jobs/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: `bench-${runIndex}.xlsx`, fileSize: bytes.length }),
  });
  const prepJson = (await prepRes.json()) as Record<string, unknown>;
  const jobId = (prepJson.job as { id: string }).id;
  const upload = prepJson.upload as { bucket: string; path: string; token: string };
  const t0 = Date.now();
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
  const transferMs = Date.now() - t0;
  bumpHeap();
  const c0 = Date.now();
  await fetch(`${BASE}/api/sap/import-jobs/${jobId}/confirm-upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const confirmMs = Date.now() - c0;
  const p0 = Date.now();
  const processRes = await fetch(`${BASE}/api/sap/import-jobs/${jobId}/process`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const processText = await processRes.text();
  const processJson = processText
    ? (JSON.parse(processText) as Record<string, unknown>)
    : { success: false, error: 'empty body' };
  const processMs = Date.now() - p0;
  bumpHeap();
  const job = processJson.job as Record<string, unknown> | undefined;
  if (!processRes.ok || processJson.success !== true) {
    throw new Error(
      `process run ${runIndex} HTTP ${processRes.status}: ${String(processJson.error ?? processText.slice(0, 200))}`
    );
  }
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const locks = await pg.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM pg_locks WHERE granted = false`
  );
  await pg.end();
  return {
    run: runIndex,
    rowCount,
    fileBytes,
    transferMs,
    confirmMs,
    processMs,
    totalMs: Date.now() - gen0,
    heapUsedMaxMb: Math.round((heapMax / 1024 / 1024) * 100) / 100,
    validados: Number(job?.validados_count ?? 0),
    matched: Number(job?.matched_series_count ?? 0),
    totalRows: Number(job?.total_rows ?? 0),
    lockWaits: Number(locks.rows[0]?.n ?? 0),
  };
}

function agg(runs: RunStats[], key: keyof RunStats) {
  const nums = runs.map((r) => Number(r[key])).filter((n) => Number.isFinite(n));
  if (!nums.length) return { min: 0, max: 0, avg: 0 };
  return {
    min: Math.min(...nums),
    max: Math.max(...nums),
    avg: Math.round(nums.reduce((a, b) => a + b, 0) / nums.length),
  };
}

async function main() {
  const token = await supervisor();
  const runs: RunStats[] = [];
  for (let i = 1; i <= RUNS; i++) {
    runs.push(await oneRun(token, i, ROW_COUNT, 12));
  }
  let stress: RunStats | null = null;
  if (STRESS_50) {
    const path = join(tmpdir(), 'sap-bench-stress.xlsx');
    const { rows, bytes } = growToMin(path, 50 * 1024 * 1024 - 100_000);
    stress = await oneRun(token, 99, rows, 80);
    stress.fileBytes = bytes;
  }
  const evidence = {
    at: new Date().toISOString(),
    runs,
    aggregate: {
      transferMs: agg(runs, 'transferMs'),
      confirmMs: agg(runs, 'confirmMs'),
      processMs: agg(runs, 'processMs'),
      totalMs: agg(runs, 'totalMs'),
      heapUsedMaxMb: agg(runs, 'heapUsedMaxMb'),
    },
    stress50MiB: stress,
    note: 'heap = script Node; RSS Next no instrumentado en esta corrida',
  };
  const out = join(process.cwd(), 'artifacts', 'sap-g985-mvp-hardening-002-benchmark.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}

void main();