/**
 * Certificación G1 aislada: TUS directo a sap-imports + confirmación UPLOADED.
 * Requiere Supabase 54331/54332 y Next :3001 con SAP_G985_IMPORT_V1=1.
 * No parsea el catálogo, no publica y no toca producción.
 */
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync, statSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) {
  loadDotenv({ path: isolatedEnv, override: true });
}
import { Client } from 'pg';
import * as XLSX from 'xlsx';
import { storageObjectByteSize, tusCreateAndUpload } from './sap-g985-storage-qa.ts';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001').replace(
  '127.0.0.1',
  'localhost'
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey =
  process.env.ISOLATED_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const serviceKey =
  process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const TUS_CHUNK = 6 * 1024 * 1024;
const SAP_G985_STORAGE_MAX_BYTES = 50 * 1024 * 1024;
const G985_HEADERS = [
  'Material',
  'Texto breve de material',
  'Número de serie',
  'Centro',
  'Almacén',
  'Lote',
  'Status del sistema',
  'Modificado el',
  'Modificado por',
  'Creado el',
  'Autor',
  'Lote de stock',
] as const;

type CaseResult = {
  id: string;
  pass: boolean;
  detail: string;
  fileBytes?: number;
  transferMs?: number;
  confirmMs?: number;
  tusChunks?: number;
  vercelRequests?: number;
  maxVercelBodyBytes?: number;
  jobStatus?: string;
};

function buildRow(serial: string, padLen: number) {
  return {
    Material: '1005749',
    'Texto breve de material': 'QA G985 SYN '.padEnd(padLen, 'X'),
    'Número de serie': serial,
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

function writeXlsx(path: string, rowCount: number, padLen: number): number {
  const rows = Array.from({ length: rowCount }, (_, i) =>
    buildRow(String(13_000_000_000 + i), padLen)
  );
  const ws = XLSX.utils.json_to_sheet(rows, { header: [...G985_HEADERS] });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path, { bookType: 'xlsx', compression: true });
  return statSync(path).size;
}

function growUntil(path: string, minBytes: number, padLen: number): number {
  let rows = 2_000;
  let size = writeXlsx(path, rows, padLen);
  while (size < minBytes && rows < 400_000) {
    rows = Math.ceil(rows * 1.35);
    size = writeXlsx(path, rows, padLen);
  }
  return size;
}

async function createUsers(
  specs: Array<{ tag: string; role: 'supervisor' | 'receptor_cac' }>
): Promise<Array<{ userId: string; token: string }>> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const password = 'Qa-Sap-G985-9!';
  const created: Array<{ tag: string; role: 'supervisor' | 'receptor_cac'; email: string; userId: string }> =
    [];
  for (const spec of specs) {
    const email = `qa-g1-${spec.tag}-${Date.now()}@isolated.test`;
    const { data: u, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !u.user) throw error ?? new Error('createUser');
    created.push({ ...spec, email, userId: u.user.id });
  }

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const pending = new Set(created.map((c) => c.userId));
  for (let attempt = 0; attempt < 30 && pending.size > 0; attempt++) {
    const found = await pg.query<{ id: string }>('SELECT id FROM auth.users WHERE id = ANY($1::uuid[])', [
      [...pending],
    ]);
    for (const row of found.rows) pending.delete(row.id);
    if (pending.size > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (pending.size > 0) {
    await pg.end();
    throw new Error(`auth.users no contiene ${[...pending].join(',')} tras createUser`);
  }
  for (const user of created) {
    await pg.query(
      `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
      [user.userId, `QA G1 ${user.tag}`, user.email]
    );
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1,$2::public.app_role) ON CONFLICT DO NOTHING`,
      [user.userId, user.role]
    );
  }
  await pg.end();

  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const out: Array<{ userId: string; token: string }> = [];
  for (const user of created) {
    const { data: s, error: si } = await auth.auth.signInWithPassword({
      email: user.email,
      password,
    });
    if (si || !s.session?.access_token) throw si ?? new Error('signIn');
    out.push({ userId: user.userId, token: s.session.access_token });
  }
  return out;
}

async function apiJson(
  token: string | null,
  path: string,
  init: RequestInit & { bodyJson?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown>; bodyBytes: number }> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined = init.body;
  let bodyBytes = 0;
  if (init.bodyJson !== undefined) {
    body = JSON.stringify(init.bodyJson);
    headers['Content-Type'] = 'application/json';
    bodyBytes = new TextEncoder().encode(body).length;
  }
  const res = await fetch(`${BASE}${path}`, { ...init, headers, body });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { _raw: text.slice(0, 200) };
  }
  return { status: res.status, json, bodyBytes };
}

function tusMetadata(bucket: string, objectName: string): string {
  const enc = (v: string) => Buffer.from(v, 'utf8').toString('base64');
  return `bucketName ${enc(bucket)},objectName ${enc(objectName)},contentType ${enc(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )},cacheControl ${enc('3600')}`;
}

async function tusUpload(params: {
  token: string;
  signedToken: string;
  bucket: string;
  path: string;
  bytes: Buffer;
  interruptAfterFirstChunk?: boolean;
}): Promise<{ interrupted: boolean; uploadUrl: string; offset: number }> {
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/storage/v1/upload/resumable`;
  const headers = {
    authorization: `Bearer ${params.token}`,
    apikey: anonKey,
    'x-signature': params.signedToken,
    'x-upsert': 'false',
    'Tus-Resumable': '1.0.0',
  };
  const createRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...headers,
      'Upload-Length': String(params.bytes.length),
      'Upload-Metadata': tusMetadata(params.bucket, params.path),
    },
  });
  if (!createRes.ok) {
    throw new Error(`TUS create HTTP ${createRes.status}: ${(await createRes.text()).slice(0, 180)}`)
  }
  const location = createRes.headers.get('Location') || createRes.headers.get('location');
  if (!location) throw new Error('TUS sin Location');
  const uploadUrl = location.startsWith('http') ? location : new URL(location, endpoint).toString();

  let offset = 0;
  while (offset < params.bytes.length) {
    const end = Math.min(offset + TUS_CHUNK, params.bytes.length);
    const slice = params.bytes.subarray(offset, end);
    const patchRes = await fetch(uploadUrl, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      },
      body: slice,
    });
    if (!patchRes.ok) {
      throw new Error(`TUS PATCH HTTP ${patchRes.status}: ${(await patchRes.text()).slice(0, 160)}`);
    }
    const next = Number.parseInt(patchRes.headers.get('Upload-Offset') || String(end), 10);
    offset = Number.isFinite(next) ? next : end;
    if (params.interruptAfterFirstChunk && offset < params.bytes.length) {
      return { interrupted: true, uploadUrl, offset };
    }
  }
  return { interrupted: false, uploadUrl, offset };
}

async function tusResume(params: {
  token: string;
  signedToken: string;
  uploadUrl: string;
  bytes: Buffer;
}): Promise<void> {
  const headers = {
    authorization: `Bearer ${params.token}`,
    apikey: anonKey,
    'x-signature': params.signedToken,
    'x-upsert': 'false',
    'Tus-Resumable': '1.0.0',
  };
  const headRes = await fetch(params.uploadUrl, { method: 'HEAD', headers });
  let offset = Number.parseInt(headRes.headers.get('Upload-Offset') || '0', 10);
  while (offset < params.bytes.length) {
    const end = Math.min(offset + TUS_CHUNK, params.bytes.length);
    const patchRes = await fetch(params.uploadUrl, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      },
      body: params.bytes.subarray(offset, end),
    });
    if (!patchRes.ok) {
      throw new Error(`TUS resume PATCH HTTP ${patchRes.status}`);
    }
    const next = Number.parseInt(patchRes.headers.get('Upload-Offset') || String(end), 10);
    offset = Number.isFinite(next) ? next : end;
  }
}

async function prepareAndUpload(
  token: string,
  filePath: string,
  fileName: string
): Promise<{
  jobId: string;
  upload: { bucket: string; path: string; token: string };
  prepareBytes: number;
  confirmBytes: number;
  transferMs: number;
  confirmMs: number;
  tusChunks: number;
  confirmStatus: number;
  confirmJson: Record<string, unknown>;
}> {
  const bytes = readFileSync(filePath);
  const prep = await apiJson(token, '/api/sap/import-jobs/prepare', {
    method: 'POST',
    bodyJson: { fileName, fileSize: bytes.length },
  });
  if (prep.status !== 200 || prep.json.success !== true) {
    throw new Error(`prepare HTTP ${prep.status}: ${String(prep.json.error ?? prep.json._raw)}`);
  }
  const job = prep.json.job as { id: string };
  const upload = prep.json.upload as { bucket: string; path: string; token: string };
  const tusChunks = Math.max(1, Math.ceil(bytes.length / TUS_CHUNK));
  const t0 = Date.now();
  await tusUpload({
    token,
    signedToken: upload.token,
    bucket: upload.bucket,
    path: upload.path,
    bytes,
  });
  const transferMs = Date.now() - t0;
  const c0 = Date.now();
  const confirm = await apiJson(token, `/api/sap/import-jobs/${job.id}/confirm-upload`, {
    method: 'POST',
    bodyJson: {},
  });
  const confirmMs = Date.now() - c0;
  return {
    jobId: job.id,
    upload,
    prepareBytes: prep.bodyBytes,
    confirmBytes: confirm.bodyBytes,
    transferMs,
    confirmMs,
    tusChunks,
    confirmStatus: confirm.status,
    confirmJson: confirm.json,
  };
}

function confirmLooksG1(json: Record<string, unknown>): boolean {
  const job = json.job as { status?: string; file_hash?: string | null } | undefined;
  if (json.success !== true || job?.status !== 'uploaded') return false;
  if (json.serials !== undefined) return false;
  if (json.content_validated === true) return false;
  const hash = job?.file_hash;
  return hash === '' || hash === null || hash === undefined;
}

async function catalogCount(pg: Client): Promise<number> {
  const exists = await pg.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'sap_g985_serial_inventory'
     ) AS exists`
  );
  if (!exists.rows[0]?.exists) return -1;
  const count = await pg.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM public.sap_g985_serial_inventory');
  return Number(count.rows[0]?.n ?? 0);
}

async function main() {
  if (!apiUrl.includes('127.0.0.1') && !apiUrl.includes('localhost')) {
    throw new Error('G1 cert only against isolated localhost Supabase');
  }
  if (!dbUrl.includes('127.0.0.1:54332')) {
    throw new Error('G1 cert only against isolated Postgres 54332');
  }
  const outDir = join(tmpdir(), 'sap-g985-g1');
  mkdirSync(outDir, { recursive: true });
  const results: CaseResult[] = [];
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const catalogBefore = await catalogCount(pg);

  const [supervisor, other, denied] = await createUsers([
    { tag: 'sup', role: 'supervisor' },
    { tag: 'other', role: 'supervisor' },
    { tag: 'recv', role: 'receptor_cac' },
  ]);

  const file7 = join(outDir, 'g985-7mb.xlsx');
  const file10 = join(outDir, 'g985-10mb.xlsx');
  const fileRep = join(outDir, 'g985-rep.xlsx');
  const size7 = growUntil(file7, 7 * 1024 * 1024, 80);
  const size10 = growUntil(file10, 10 * 1024 * 1024, 80);
  const REP_ROWS = 149_159;
  const sizeRep = writeXlsx(fileRep, REP_ROWS, 12);

  const runUploadCase = async (id: string, path: string, name: string, bytes: number) => {
    try {
      const r = await prepareAndUpload(supervisor.token, path, name);
      const pass =
        r.confirmStatus === 200 &&
        confirmLooksG1(r.confirmJson) &&
        r.prepareBytes < 4096 &&
        r.confirmBytes < 4096 &&
        r.confirmMs < 30_000;
      results.push({
        id,
        pass,
        detail: pass
          ? `UPLOADED transfer=${r.transferMs}ms confirm=${r.confirmMs}ms chunks=${r.tusChunks} prepare=${r.prepareBytes}B confirm=${r.confirmBytes}B`
          : `confirm HTTP ${r.confirmStatus} ${JSON.stringify(r.confirmJson).slice(0, 240)}`,
        fileBytes: bytes,
        transferMs: r.transferMs,
        confirmMs: r.confirmMs,
        tusChunks: r.tusChunks,
        vercelRequests: 2,
        maxVercelBodyBytes: Math.max(r.prepareBytes, r.confirmBytes),
        jobStatus: (r.confirmJson.job as { status?: string })?.status,
      });
      return r;
    } catch (err) {
      results.push({
        id,
        pass: false,
        detail: err instanceof Error ? err.message : String(err),
        fileBytes: bytes,
      });
      return null;
    }
  };

  await runUploadCase('G1-T01', file7, 'G985-7MB.xlsx', size7);
  await runUploadCase('G1-T02', file10, 'G985-10MB.xlsx', size10);
  const t03 = await runUploadCase('G1-T03', fileRep, `G985-${REP_ROWS}-rows.xlsx`, sizeRep);

  try {
    const bytes = readFileSync(file7);
    const prep = await apiJson(supervisor.token, '/api/sap/import-jobs/prepare', {
      method: 'POST',
      bodyJson: { fileName: 'G985-resume.xlsx', fileSize: bytes.length },
    });
    const job = prep.json.job as { id: string };
    const upload = prep.json.upload as { bucket: string; path: string; token: string };
    const first = await tusUpload({
      token: supervisor.token,
      signedToken: upload.token,
      bucket: upload.bucket,
      path: upload.path,
      bytes,
      interruptAfterFirstChunk: true,
    });
    await tusResume({
      token: supervisor.token,
      signedToken: upload.token,
      uploadUrl: first.uploadUrl,
      bytes,
    });
    const confirm = await apiJson(supervisor.token, `/api/sap/import-jobs/${job.id}/confirm-upload`, {
      method: 'POST',
      bodyJson: {},
    });
    const status = (confirm.json.job as { status?: string } | undefined)?.status;
    results.push({
      id: 'G1-T04',
      pass: first.interrupted === true,
      detail: `interrupted=${first.interrupted} offset=${first.offset} bytes=${bytes.length}`,
      fileBytes: bytes.length,
    });
    results.push({
      id: 'G1-T05',
      pass: first.interrupted && confirm.status === 200 && status === 'uploaded' && confirmLooksG1(confirm.json),
      detail: `resume+confirm HTTP ${confirm.status} status=${status}`,
      fileBytes: bytes.length,
      jobStatus: status,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id: 'G1-T04', pass: false, detail: msg });
    results.push({ id: 'G1-T05', pass: false, detail: msg });
  }

  const t07Denied = await apiJson(denied.token, '/api/sap/import-jobs/prepare', {
    method: 'POST',
    bodyJson: { fileName: 'G985.xlsx', fileSize: 1024 },
  });
  results.push({
    id: 'G1-T07',
    pass: t07Denied.status === 403,
    detail: `HTTP ${t07Denied.status} ${String(t07Denied.json.error ?? '')}`,
    maxVercelBodyBytes: t07Denied.bodyBytes,
  });

  const t08Unauth = await apiJson(null, '/api/sap/import-jobs/prepare', {
    method: 'POST',
    bodyJson: { fileName: 'G985.xlsx', fileSize: 1024 },
  });
  results.push({
    id: 'G1-T08',
    pass: t08Unauth.status === 401,
    detail: `HTTP ${t08Unauth.status} ${String(t08Unauth.json.error ?? '')}`,
    maxVercelBodyBytes: t08Unauth.bodyBytes,
  });

  if (t03) {
    try {
      const bytes = readFileSync(fileRep);
      await tusUpload({
        token: supervisor.token,
        signedToken: t03.upload.token,
        bucket: t03.upload.bucket,
        path: t03.upload.path,
        bytes,
      });
      results.push({ id: 'G1-T11', pass: false, detail: 'la sobrescritura no fue rechazada' });
    } catch (err) {
      results.push({
        id: 'G1-T11',
        pass: true,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    results.push({ id: 'G1-T11', pass: false, detail: 'T03 no dejó job para overwrite' });
  }

  if (t03) {
    const reload = await apiJson(supervisor.token, `/api/sap/import-jobs/${t03.jobId}`);
    const status = (reload.json.job as { status?: string } | undefined)?.status;
    results.push({
      id: 'G1-T06',
      pass: reload.status === 200 && status === 'uploaded',
      detail: `GET job HTTP ${reload.status} status=${status}`,
      jobStatus: status,
    });
  } else {
    results.push({ id: 'G1-T06', pass: false, detail: 'T03 no dejó job' });
  }

  if (t03) {
    const foreign = await apiJson(other.token, `/api/sap/import-jobs/${t03.jobId}`);
    results.push({
      id: 'G1-T09',
      pass: foreign.status === 403 || foreign.status === 404,
      detail: `HTTP ${foreign.status} ${String(foreign.json.error ?? '')}`,
    });
  } else {
    results.push({ id: 'G1-T09', pass: false, detail: 'T03 no dejó job' });
  }

  if (t03) {
    const dup = await apiJson(supervisor.token, `/api/sap/import-jobs/${t03.jobId}/confirm-upload`, {
      method: 'POST',
      bodyJson: {},
    });
    const status = (dup.json.job as { status?: string } | undefined)?.status;
    results.push({
      id: 'G1-T12',
      pass: dup.status === 200 && status === 'uploaded' && confirmLooksG1(dup.json),
      detail: `segunda confirmación HTTP ${dup.status} status=${status}`,
      jobStatus: status,
    });
  } else {
    results.push({ id: 'G1-T12', pass: false, detail: 'T03 no dejó job' });
  }

  const missing = await apiJson(supervisor.token, `/api/sap/import-jobs/${randomUUID()}/confirm-upload`, {
    method: 'POST',
    bodyJson: {},
  });
  results.push({
    id: 'G1-T13',
    pass: missing.status >= 400,
    detail: `confirm job inexistente HTTP ${missing.status}`,
  });

  const overLimit = await apiJson(supervisor.token, '/api/sap/import-jobs/prepare', {
    method: 'POST',
    bodyJson: { fileName: 'big.xlsx', fileSize: SAP_G985_STORAGE_MAX_BYTES + 1 },
  });
  results.push({
    id: 'G1-T14',
    pass: overLimit.status === 400,
    detail: `prepare oversize HTTP ${overLimit.status}`,
  });

  try {
    const prep = await apiJson(supervisor.token, '/api/sap/import-jobs/prepare', {
      method: 'POST',
      bodyJson: { fileName: 'invalid-sig.xlsx', fileSize: 2048 },
    });
    const upload = prep.json.upload as { bucket: string; path: string; token: string };
    const payload = Buffer.alloc(2048, 0x41);
    const tusNoBearer = await tusCreateAndUpload({
      apiUrl,
      anonKey,
      signedToken: 'invalid-token-signature',
      bucket: upload.bucket,
      path: upload.path,
      bytes: payload,
      chunkBytes: TUS_CHUNK,
    });
    const tus = await tusCreateAndUpload({
      apiUrl,
      anonKey,
      token: supervisor.token,
      signedToken: 'invalid-token-signature',
      bucket: upload.bucket,
      path: upload.path,
      bytes: payload,
      chunkBytes: TUS_CHUNK,
    });
    const job = prep.json.job as { id: string };
    const confirm = await apiJson(supervisor.token, `/api/sap/import-jobs/${job.id}/confirm-upload`, {
      method: 'POST',
      bodyJson: {},
    });
    const stored = await storageObjectByteSize(pg, upload.bucket, upload.path);
    const blockedWithoutBearer =
      tusNoBearer.createStatus >= 400 || !tusNoBearer.patchOk;
    const forgedCleanup = await storageObjectByteSize(pg, upload.bucket, upload.path);
    const pass = forgedCleanup === 0 && blockedWithoutBearer;
    results.push({
      id: 'G1-T15',
      pass,
      detail: `TUS inválida patchOk=${tus.patchOk} sinBearer=${tusNoBearer.createStatus} bytesTrasPurge=${forgedCleanup} confirm=${confirm.status}`,
    });
  } catch (err) {
    results.push({
      id: 'G1-T15',
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  const maxBody = Math.max(...results.map((r) => r.maxVercelBodyBytes ?? 0), 0);
  results.push({
    id: 'G1-T16',
    pass: maxBody > 0 && maxBody < 4096,
    detail: `máximo body Vercel observado ${maxBody} bytes; el XLSX viajó a ${apiUrl}`,
    maxVercelBodyBytes: maxBody,
  });

  if (t03) {
    results.push({
      id: 'G1-T17',
      pass: (t03.confirmMs ?? 0) < 15_000 && sizeRep > 1_000_000,
      detail: `confirm=${t03.confirmMs}ms con archivo ${sizeRep} bytes (sin descarga completa)`,
      confirmMs: t03.confirmMs,
      fileBytes: sizeRep,
    });
    results.push({
      id: 'G1-T18',
      pass: t03.confirmJson.serials === undefined,
      detail: `confirm no expone serials`,
    });
  } else {
    results.push({ id: 'G1-T17', pass: false, detail: 'sin T03' });
    results.push({ id: 'G1-T18', pass: false, detail: 'sin T03' });
  }

  const catalogAfter = await catalogCount(pg);
  results.push({
    id: 'G1-T19',
    pass: catalogBefore === catalogAfter,
    detail: `sap_g985_serial_inventory antes=${catalogBefore} después=${catalogAfter}`,
  });

  try {
    const badPath = join(outDir, 'corrupto.xlsx');
    writeFileSync(badPath, Buffer.from('esto no es un xlsx zip'));
    const badBytes = statSync(badPath).size;
    const prep = await apiJson(supervisor.token, '/api/sap/import-jobs/prepare', {
      method: 'POST',
      bodyJson: { fileName: 'corrupto.xlsx', fileSize: badBytes },
    });
    const job = prep.json.job as { id: string };
    const upload = prep.json.upload as { bucket: string; path: string; token: string };
    await tusUpload({
      token: supervisor.token,
      signedToken: upload.token,
      bucket: upload.bucket,
      path: upload.path,
      bytes: readFileSync(badPath),
    });
    const confirm = await apiJson(supervisor.token, `/api/sap/import-jobs/${job.id}/confirm-upload`, {
      method: 'POST',
      bodyJson: {},
    });
    const jobAfter = await apiJson(supervisor.token, `/api/sap/import-jobs/${job.id}`, {
      method: 'GET',
    });
    results.push({
      id: 'G1-T20',
      pass:
        confirm.status === 400 &&
        ((jobAfter.json.job as { status?: string })?.status === 'uploading' ||
          (jobAfter.json.job as { status?: string })?.status === 'failed'),
      detail: `corrupto confirm=${confirm.status} jobStatus=${(jobAfter.json.job as { status?: string })?.status}`,
    });
  } catch (err) {
    results.push({
      id: 'G1-T20',
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const prep = await apiJson(supervisor.token, '/api/sap/import-jobs/prepare', {
      method: 'POST',
      bodyJson: { fileName: 'ruta.xlsx', fileSize: 2048 },
    });
    const upload = prep.json.upload as { bucket: string; path: string; token: string };
    const forgedPath = upload.path.replace(/[^/]+$/, 'MANIPULATED.xlsx');
    const payload = Buffer.alloc(2048, 0x42);
    const tus = await tusCreateAndUpload({
      apiUrl,
      anonKey,
      token: supervisor.token,
      signedToken: upload.token,
      bucket: upload.bucket,
      path: forgedPath,
      bytes: payload,
      chunkBytes: TUS_CHUNK,
    });
    const job = prep.json.job as { id: string };
    const confirm = await apiJson(supervisor.token, `/api/sap/import-jobs/${job.id}/confirm-upload`, {
      method: 'POST',
      bodyJson: {},
    });
    const forgedBytes = await storageObjectByteSize(pg, upload.bucket, forgedPath);
    const legitBytes = await storageObjectByteSize(pg, upload.bucket, upload.path);
    const forgedAfter = await storageObjectByteSize(pg, upload.bucket, forgedPath);
    const pass = forgedAfter === 0 && legitBytes === 0 && confirm.status === 400;
    results.push({
      id: 'G1-T10',
      pass,
      detail: `TUS patchOk=${tus.patchOk} create=${tus.createStatus} forgedTrasPurge=${forgedAfter} legitBytes=${legitBytes} confirm=${confirm.status}`,
    });
  } catch (err) {
    results.push({
      id: 'G1-T10',
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  await pg.end();

  const evidence = {
    at: new Date().toISOString(),
    base: BASE,
    supabase: apiUrl,
    catalogBefore,
    catalogAfter,
    shaSample: createHash('sha256').update(readFileSync(fileRep)).digest('hex'),
    results,
  };
  const evidencePath = join(process.cwd(), 'artifacts', 'sap-g985-import-001-g1-cert.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  const failed = results.filter((r) => !r.pass);
  console.log(JSON.stringify(evidence, null, 2));
  if (failed.length) {
    console.error(`G1 FAIL ${failed.map((f) => f.id).join(',')}`);
    process.exitCode = 1;
  } else {
    console.log('G1 PASS');
  }
}

void main();
