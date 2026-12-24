/**
 * MVP-ETL-001 — E2E aislado: transfer + confirm + process (sin series al cliente).
 * Requiere QA 54331/54332, Next :3001, SAP_G985_IMPORT_V1=1.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadDotenv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import * as XLSX from 'xlsx';
import { ensureMinimalCatalog } from './incident-qa-catalog.js';
import {
  assertPreviewSupabaseUrl,
  isIsolatedLocalSupabase,
  SUPABASE_PROD_PROJECT_REF,
} from './sap-g985-preview-env-guard.js';
import { RemotePgClient } from './sap-g985-preview-db-remote.js';

const USE_REMOTE_CLI_DB =
  process.env.SAP_G985_PREVIEW_CERT === '1' && process.env.QA_DB_VIA_SUPABASE_CLI !== '0';

function createPgClient(): Client | RemotePgClient {
  if (USE_REMOTE_CLI_DB) return new RemotePgClient();
  return new Client({ connectionString: dbUrl });
}

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (process.env.SAP_G985_PREVIEW_CERT !== '1' && existsSync(isolatedEnv)) {
  loadDotenv({ path: isolatedEnv, override: true });
}

const PREVIEW_CERT = process.env.SAP_G985_PREVIEW_CERT === '1';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001').replace(
  '127.0.0.1',
  'localhost'
);
const apiUrl = (
  process.env.QA_SUPABASE_URL ??
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  process.env.ISOLATED_SUPABASE_URL ??
  'http://127.0.0.1:54331'
).replace(/\/+$/, '');
const anonKey =
  process.env.QA_SUPABASE_ANON_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  process.env.ISOLATED_SUPABASE_ANON_KEY ??
  '';
const serviceKey =
  process.env.QA_SUPABASE_SERVICE_ROLE_KEY ??
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ??
  '';
const dbUrl =
  process.env.QA_DATABASE_URL?.trim() ??
  process.env.DATABASE_URL?.trim() ??
  'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const ROW_COUNT = Number(process.env.MVP_ETL_ROW_COUNT ?? '149159');
const MATCH_SEED = Number(process.env.MVP_ETL_MATCH_SEED ?? '400');
const TUS_CHUNK = 6 * 1024 * 1024;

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

function serialAt(i: number): string {
  return String(13_000_000_000 + i);
}

function buildRow(i: number) {
  return {
    Material: '1005749',
    'Texto breve de material': 'MVP ETL SYN',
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

function writeRepXlsx(path: string): number {
  const rows = Array.from({ length: ROW_COUNT }, (_, i) => buildRow(i));
  const ws = XLSX.utils.json_to_sheet(rows, { header: [...G985_HEADERS] });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path, { bookType: 'xlsx', compression: true });
  return statSync(path).size;
}

async function createSupervisor(pgConn: Client | RemotePgClient): Promise<{ token: string; userId: string }> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-mvp-etl-${Date.now()}@isolated.test`;
  const password = 'Qa-Mvp-Etl-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = pgConn;
  await pg.connect();
  for (let i = 0; i < 20; i++) {
    const found = await pg.query('SELECT 1 FROM auth.users WHERE id = $1', [u.user.id]);
    if (found.rowCount) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [u.user.id, 'QA MVP ETL', email]
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'supervisor'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id]
  );
  if (!(pg instanceof RemotePgClient)) await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s } = await auth.auth.signInWithPassword({ email, password });
  if (!s.session?.access_token) throw new Error('signIn');
  return { token: s.session.access_token, userId: u.user.id };
}

async function seedMatchSeries(pg: Client | RemotePgClient, count: number) {
  const { modelId, brandId } = await ensureMinimalCatalog(pg as Client);
  const n = Math.min(count, ROW_COUNT);
  if (pg instanceof RemotePgClient && n > 0) {
    await pg.query(`
      WITH s AS (SELECT i FROM generate_series(0, ${n - 1}) AS i),
      ins_r AS (
        INSERT INTO public.receptions (id, guide_number, status, source, version)
        SELECT gen_random_uuid(), 'QA-SEED-' || lpad(s.i::text, 6, '0'), 'CLASIFICADA', 'cac', 1 FROM s
        RETURNING id, guide_number
      ),
      ins_r_i AS (
        SELECT r.id AS reception_id, (substring(r.guide_number from 'QA-SEED-([0-9]+)'))::int AS i
        FROM ins_r r
      ),
      ins_so AS (
        INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
        SELECT gen_random_uuid(), ri.reception_id, (13000000000 + ri.i)::text, 'INGRESADO',
          '${modelId}'::uuid, '${brandId}'::uuid
        FROM ins_r_i ri
        RETURNING id, main_serial
      )
      INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id, sap_status)
      SELECT gen_random_uuid(), main_serial, id, 'in_workshop', '${brandId}'::uuid, '${modelId}'::uuid, 'Pendiente Validación'
      FROM ins_so;
    `);
    return;
  }
  for (let i = 0; i < n; i++) {
    const sn = serialAt(i);
    const receptionId = randomUUID();
    const soId = randomUUID();
    const seriesId = randomUUID();
    await pg.query(
      `INSERT INTO public.receptions (id, guide_number, status, source, version)
       VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
      [receptionId, `QA-SAP-G985-${i}-${Date.now()}`]
    );
    await pg.query(
      `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
       VALUES ($1,$2,$3,'INGRESADO',$4,$5)`,
      [soId, receptionId, sn, modelId, brandId]
    );
    await pg.query(
      `INSERT INTO public.series (
         id, serial_number, service_order_id, current_status, brand_id, model_id, sap_status
       ) VALUES ($1,$2,$3,'in_workshop',$4,$5,'Pendiente Validación')`,
      [seriesId, sn, soId, brandId, modelId]
    );
  }
}

function withVercelProtectionBypass(init: RequestInit = {}): RequestInit {
  const bypass = process.env.VERCEL_PROTECTION_BYPASS?.trim();
  if (!bypass) return init;
  const headers = new Headers(init.headers ?? {});
  headers.set('x-vercel-protection-bypass', bypass);
  return { ...init, headers };
}

function tusMeta(bucket: string, objectName: string) {
  const enc = (v: string) => Buffer.from(v, 'utf8').toString('base64');
  return `bucketName ${enc(bucket)},objectName ${enc(objectName)},contentType ${enc(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )},cacheControl ${enc('3600')}`;
}

async function tusUpload(
  token: string,
  signedToken: string,
  bucket: string,
  path: string,
  bytes: Buffer
) {
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/storage/v1/upload/resumable`;
  const headers = {
    authorization: `Bearer ${token}`,
    apikey: anonKey,
    'x-signature': signedToken,
    'x-upsert': 'false',
    'Tus-Resumable': '1.0.0',
  };
  const createRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...headers,
      'Upload-Length': String(bytes.length),
      'Upload-Metadata': tusMeta(bucket, path),
    },
  });
  if (!createRes.ok) throw new Error(`TUS create ${createRes.status}`);
  const loc = createRes.headers.get('Location')!;
  const uploadUrl = loc.startsWith('http') ? loc : new URL(loc, endpoint).toString();
  let offset = 0;
  let chunks = 0;
  while (offset < bytes.length) {
    chunks += 1;
    const end = Math.min(offset + TUS_CHUNK, bytes.length);
    const patchRes = await fetch(uploadUrl, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      },
      body: bytes.subarray(offset, end),
    });
    if (!patchRes.ok) throw new Error(`TUS PATCH ${patchRes.status}`);
    offset = Number.parseInt(patchRes.headers.get('Upload-Offset') || String(end), 10);
  }
  return { chunks, bytes: bytes.length };
}

function assertPreviewVercelBase(): void {
  const host = new URL(BASE).hostname.toLowerCase();
  const requiredProject = process.env.VERCEL_QA_PROJECT_SLUG?.trim() || 'tc-erp-qa';
  if (PREVIEW_CERT) {
    if (host.includes('tc-erp.vercel.app') && !host.includes('tc-erp-qa')) {
      throw new Error('BLOQUEO_PROD: LAB_GATE_E2E_BASE_URL parece Vercel productivo tc-erp');
    }
    if (!host.includes(requiredProject) && !host.includes('synergycores.vercel.app')) {
      throw new Error(
        `Preview base debe ser proyecto ${requiredProject} (hostname actual: ${host})`
      );
    }
  }
}

async function main() {
  const cloudSupabase = !isIsolatedLocalSupabase(apiUrl);
  if (cloudSupabase) {
    assertPreviewSupabaseUrl(apiUrl, 'QA_SUPABASE_URL');
    if (!PREVIEW_CERT) {
      throw new Error('Supabase cloud requiere SAP_G985_PREVIEW_CERT=1');
    }
    if (
      !USE_REMOTE_CLI_DB &&
      !process.env.QA_DATABASE_URL?.trim() &&
      !process.env.DATABASE_URL?.trim()
    ) {
      throw new Error('QA_DATABASE_URL (pooler) o QA_DB_VIA_SUPABASE_CLI requerido para Preview');
    }
    assertPreviewVercelBase();
  } else if (!apiUrl.includes('127.0.0.1') && !apiUrl.includes('localhost')) {
    throw new Error('Solo QA aislado');
  }
  const t0 = Date.now();
  const pg = createPgClient();
  await pg.connect();
  if (pg instanceof RemotePgClient) {
    await pg.query(`DELETE FROM public.series WHERE serial_number ~ '^13000'`);
    await pg.query(`DELETE FROM public.service_orders WHERE main_serial ~ '^13000'`);
    await pg.query(`DELETE FROM public.receptions WHERE guide_number LIKE 'QA-SEED-%' OR guide_number LIKE 'QA-SAP-G985-%'`);
  } else {
    await pg.query(`DELETE FROM public.series WHERE serial_number ~ '^13000'`);
    await pg.query(`DELETE FROM public.service_orders WHERE main_serial ~ '^13000'`);
    await pg.query(
      `DELETE FROM public.receptions r
       WHERE NOT EXISTS (SELECT 1 FROM public.service_orders so WHERE so.reception_id = r.id)`
    );
  }
  await seedMatchSeries(pg, MATCH_SEED);

  const { token, userId } = await createSupervisor(pg);
  const outDir = join(tmpdir(), 'sap-mvp-etl');
  mkdirSync(outDir, { recursive: true });
  const xlsxPath = join(outDir, `g985-${ROW_COUNT}.xlsx`);
  const genStarted = Date.now();
  const fileBytes = writeRepXlsx(xlsxPath);
  const generateMs = Date.now() - genStarted;
  const bytes = readFileSync(xlsxPath);

  const prepStarted = Date.now();
  const prepRes = await fetch(
    `${BASE}/api/sap/import-jobs/prepare`,
    withVercelProtectionBypass({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fileName: `g985-mvp-${ROW_COUNT}.xlsx`, fileSize: bytes.length }),
    })
  );
  const prepJson = (await prepRes.json()) as Record<string, unknown>;
  if (!prepRes.ok || prepJson.success !== true) {
    throw new Error(`prepare failed ${prepRes.status} ${JSON.stringify(prepJson)}`);
  }
  const prepareMs = Date.now() - prepStarted;
  const jobId = (prepJson.job as { id: string }).id;
  const upload = prepJson.upload as { bucket: string; path: string; token: string };

  const transferStarted = Date.now();
  const tus = await tusUpload(token, upload.token, upload.bucket, upload.path, bytes);
  const transferMs = Date.now() - transferStarted;

  const confirmStarted = Date.now();
  const confirmRes = await fetch(
    `${BASE}/api/sap/import-jobs/${jobId}/confirm-upload`,
    withVercelProtectionBypass({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
    })
  );
  const confirmJson = (await confirmRes.json()) as Record<string, unknown>;
  const confirmMs = Date.now() - confirmStarted;
  if (!confirmRes.ok || confirmJson.success !== true) {
    throw new Error(`confirm failed ${confirmRes.status}`);
  }

  const processStarted = Date.now();
  const processRes = await fetch(
    `${BASE}/api/sap/import-jobs/${jobId}/process`,
    withVercelProtectionBypass({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
    })
  );
  const processText = await processRes.text();
  const processJson = processText ? (JSON.parse(processText) as Record<string, unknown>) : {};
  const processMs = Date.now() - processStarted;
  const job = processJson.job as Record<string, unknown> | undefined;

  const rpcCount = await pg.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM public.sap_import_staging WHERE job_id = $1`,
    [jobId]
  );
  const validatedSeries = await pg.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM public.series WHERE sap_status = 'Validado' AND serial_number = ANY($1::text[])`,
    [Array.from({ length: MATCH_SEED }, (_, i) => serialAt(i))]
  );

  const mig319 = await pg.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM supabase_migrations.schema_migrations
       WHERE version ILIKE '%319%'
     ) AS exists`
  );

  if (!(pg instanceof RemotePgClient)) await pg.end();

  const totalMs = Date.now() - t0;
  const validadosFromJob = Number(job?.validados_count ?? 0);
  const validadosFromDb = Number(validatedSeries.rows[0]?.n ?? 0);
  const pass =
    processRes.ok &&
    processJson.success === true &&
    job?.status === 'completed' &&
    processJson.serials === undefined &&
    Number(job?.total_rows ?? 0) === ROW_COUNT &&
    (PREVIEW_CERT ? validadosFromJob > 0 : validadosFromDb > 0);

  const evidence = {
    at: new Date().toISOString(),
    previewCert: PREVIEW_CERT,
    baseUrl: BASE,
    supabaseHost: new URL(apiUrl).hostname,
    prodRefBlocked: SUPABASE_PROD_PROJECT_REF,
    dictamen: pass
      ? 'FUNCTIONAL_PASS'
      : processRes.ok && job?.status === 'completed' && validadosFromJob === 0 && validadosFromDb === 0
        ? 'FUNCTIONAL_BLOCKED'
        : 'FAIL',
    processHttpStatus: processRes.status,
    processError: processJson.error ?? null,
    jobSummary: job
      ? {
          id: job.id,
          status: job.status,
          total_rows: job.total_rows,
          unique_serials: job.unique_serials,
          staged_serials: job.staged_serials,
          matched_series_count: job.matched_series_count,
          validados_count: job.validados_count,
          unmatched_series_count: job.unmatched_series_count,
          error_message: job.error_message,
        }
      : null,
    rowCount: ROW_COUNT,
    matchSeed: MATCH_SEED,
    fileBytes,
    timingsMs: {
      generateXlsx: generateMs,
      prepare: prepareMs,
      transfer: transferMs,
      confirm: confirmMs,
      process: processMs,
      total: totalMs,
    },
    tusChunks: tus.chunks,
    job,
    stagingRows: Number(rpcCount.rows[0]?.n ?? 0),
    seededMatchesValidated: validadosFromDb,
    jobValidadosCount: validadosFromJob,
    schema: {
      isolatedHasMigration319: mig319.rows[0]?.exists ?? false,
      noteProdEquivalent: '290+307 sin 319 en prod; 319 solo timeout finalize',
    },
    processResponseHasSerials: processJson.serials !== undefined,
  };

  const outName =
    process.env.SAP_G985_E2E_ARTIFACT?.trim() || 'sap-g985-mvp-etl-001-e2e.json';
  const outPath = join(process.cwd(), 'artifacts', outName);
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (!pass) process.exitCode = 1;
}

void main();