/**
 * G2 performance gate — 3×100 pistoleos válidos (series únicas), servidor build :3002.
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.ts';
import { assertNotProd } from './workshop-idempotency-fixtures.ts';
import {
  clearAuthSessionForQaPrep,
  setAuthSession,
} from '../../src/modules/despacho/pallet/dispatchPalletEphemeralHarness.ts';

const BASE = (process.env.DSP_PALLET_PERF_BASE_URL ?? 'http://localhost:3002').replace('127.0.0.1', 'localhost');
const DEV_BASE = (process.env.DSP_PALLET_DEV_BASE_URL ?? 'http://localhost:3001').replace('127.0.0.1', 'localhost');
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const dbUrl =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const CREDS_FILE = join(process.cwd(), 'artifacts', 'dsp-pallet-isolated-credentials.json');
const REPORT = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g2-perf.json');

const CLIENT_ID = 'c1000000-0000-4000-8000-00000000d501';
const WARMUP_N = 5;
const SCAN_N = 100;
const ROUNDS = 3;
const RPC_DIAG_N = 10;

type Stats = {
  n: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
  errors: number;
  totalMs: number;
};

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, i))];
}

function stats(samples: number[], errors: number): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: pct(sorted, 50),
    p90: pct(sorted, 90),
    p95: pct(sorted, 95),
    p99: pct(sorted, 99),
    max: sorted[sorted.length - 1] ?? 0,
    errors,
    totalMs: sorted.reduce((a, b) => a + b, 0),
  };
}

async function fetchRetry(url: string, init: RequestInit, attempts = 4): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

async function signIn(email: string, password: string) {
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');
  return data.session;
}

async function seedSeriesBatch(pg: Client, round: number, count: number, offset: number): Promise<string[]> {
  await clearAuthSessionForQaPrep(pg);
  const tokens: string[] = [];
  const base = Date.now() + round * 1_000_000 + offset * 10_000;
  for (let i = 0; i < count; i++) {
    const serial = `SNP${base}${String(i).padStart(4, '0')}`;
    const receptionId = randomUUID();
    const serviceOrderId = randomUUID();
    const seriesId = randomUUID();
    await pg.query(
      `INSERT INTO public.receptions (id, guide_number, status, source, version)
       VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
      [receptionId, `QA-PERF-${round}-${base}-${i}-${randomUUID().slice(0, 8)}`],
    );
    await pg.query(
      `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id, sap_integration_status)
       VALUES ($1, $2, $3, 'INGRESADO', $4, $5, 'Validado SAP')`,
      [serviceOrderId, receptionId, serial, QA_MODEL_ID, QA_BRAND_ID],
    );
    await pg.query(
      `INSERT INTO public.series (
        id, serial_number, service_order_id, current_status, brand_id, model_id, material, valuation, sap_status, current_diagnostics, current_repairs
      ) VALUES ($1,$2,$3,'in_central_warehouse',$4,$5,'MATQA','Valorado SAP','Validado','{}'::uuid[],'{}'::uuid[])`,
      [seriesId, serial, serviceOrderId, QA_BRAND_ID, QA_MODEL_ID],
    );
    await pg.query(
      `INSERT INTO public.erp_audit_logs (record_id, action, module, table_name, user_role, severity)
       VALUES ($1,'CONTROL DE CALIDAD COMPLETADO','workshop','series','qc','INFO'::public.audit_severity)`,
      [seriesId],
    );
    tokens.push(serial);
  }
  return tokens;
}

async function scanApi(bearer: string, palletId: string, token: string) {
  const t0 = performance.now();
  const res = await fetchRetry(`${BASE}/api/v1/despacho/pallets/${palletId}/scan`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, idempotencyKey: randomUUID() }),
  });
  const body = await res.text();
  const rpcHdr = res.headers.get('x-pallet-scan-rpc-ms');
  const rpcParsed = rpcHdr ? Number(rpcHdr) : NaN;
  return {
    status: res.status,
    apiMs: Math.round(performance.now() - t0),
    rpcMs: Number.isFinite(rpcParsed) ? rpcParsed : null,
    body,
  };
}

async function openAndConfirm(bearer: string) {
  const openRes = await fetchRetry(`${BASE}/api/v1/despacho/pallets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: CLIENT_ID,
      destination: `Perf ${Date.now()}`,
      capacity: 500,
      idempotencyKey: randomUUID(),
    }),
  });
  const openJson = JSON.parse(await openRes.text()) as { pallet_id?: string };
  if (openRes.status !== 201 || !openJson.pallet_id) throw new Error(`open ${openRes.status}`);
  const palletId = openJson.pallet_id;
  const conf = await fetchRetry(`${BASE}/api/v1/despacho/pallets/${palletId}/confirm-criteria`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      materialSap: 'MATQA',
      valuationBucket: 'VALORADO',
      brandId: QA_BRAND_ID,
      modelId: QA_MODEL_ID,
      idempotencyKey: randomUUID(),
    }),
  });
  if (conf.status !== 200) throw new Error(`confirm ${conf.status}`);
  return palletId;
}

async function rpcDiagMs(
  pg: Client,
  operatorId: string,
  palletId: string,
  tokens: string[],
): Promise<Stats> {
  await setAuthSession(pg, operatorId);
  const samples: number[] = [];
  let errors = 0;
  for (const t of tokens) {
    const t0 = performance.now();
    try {
      await pg.query(`SELECT public.dispatch_pallet_scan_add_tx($1::uuid, $2, $3::uuid)`, [
        palletId,
        t,
        operatorId,
      ]);
      samples.push(Math.round(performance.now() - t0));
    } catch {
      errors++;
    }
  }
  await clearAuthSessionForQaPrep(pg);
  return stats(samples, errors);
}

async function runRound(round: number, bearer: string, operatorId: string, pg: Client) {
  const allTokens = await seedSeriesBatch(pg, round, WARMUP_N + SCAN_N + RPC_DIAG_N, 0);
  const warmupTokens = allTokens.slice(0, WARMUP_N);
  const measureTokens = allTokens.slice(WARMUP_N, WARMUP_N + SCAN_N);
  const rpcTokens = allTokens.slice(WARMUP_N + SCAN_N, WARMUP_N + SCAN_N + RPC_DIAG_N);

  const palletId = await openAndConfirm(bearer);

  const warmupApi: number[] = [];
  let warmupErrors = 0;
  for (const t of warmupTokens) {
    const r = await scanApi(bearer, palletId, t);
    warmupApi.push(r.apiMs);
    if (r.status !== 200) warmupErrors++;
  }

  const apiSamples: number[] = [];
  const rpcSamples: number[] = [];
  const operatorSamples: number[] = [];
  let errors = 0;
  for (const t of measureTokens) {
    const op0 = performance.now();
    const r = await scanApi(bearer, palletId, t);
    operatorSamples.push(Math.round(performance.now() - op0));
    apiSamples.push(r.apiMs);
    if (r.rpcMs != null) rpcSamples.push(r.rpcMs);
    if (r.status !== 200) {
      errors++;
      if (errors === 1) console.error('[perf-gate] first scan error', r.status, r.body.slice(0, 500));
    }
  }

  const rpcPalletId = await openAndConfirm(bearer);
  const rpcStats = await rpcDiagMs(pg, operatorId, rpcPalletId, rpcTokens);

  const items = (
    await pg.query(`SELECT count(*)::int AS c FROM dispatch_pallet_items WHERE pallet_id = $1`, [palletId])
  ).rows[0].c as number;
  const reservations = (
    await pg.query(
      `SELECT count(DISTINCT series_id)::int AS c FROM dispatch_logistics_reservations
       WHERE reservation_ref_id = $1 AND released_at IS NULL`,
      [palletId],
    )
  ).rows[0].c as number;
  const expected = WARMUP_N + SCAN_N;
  const measuredApi = stats(apiSamples, errors);
  const pass = measuredApi.p95 < 1000 && errors === 0 && items === expected && reservations === expected;

  return {
    round,
    warmup: { api: stats(warmupApi, warmupErrors) },
    measured: {
      api: measuredApi,
      rpcFromHeader: stats(rpcSamples, rpcSamples.length ? 0 : errors),
      operator: stats(operatorSamples, errors),
      rpcDiagnostic: rpcStats,
    },
    pass,
    persistence: { items, reservations, expected },
  };
}

async function main() {
  assertNotProd(apiUrl, dbUrl);
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const creds = JSON.parse(readFileSync(CREDS_FILE, 'utf8')) as { email: string; password: string };
  const session = await signIn(creds.email, creds.password);

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await ensureMinimalCatalog(pg);
  await pg.query(
    `INSERT INTO public.clients (id, code, name) VALUES ($1,'QA-CL','Cliente QA Tarima') ON CONFLICT (id) DO NOTHING`,
    [CLIENT_ID],
  );

  const rounds = [];
  for (let r = 1; r <= ROUNDS; r++) {
    rounds.push(await runRound(r, session.access_token, session.user.id, pg));
  }
  await pg.end();

  const healthDev: number[] = [];
  const healthBuild: number[] = [];
  try {
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      await fetch(`${DEV_BASE}/api/health`);
      healthDev.push(Math.round(performance.now() - t0));
    }
  } catch {
    /* dev optional */
  }
  for (let i = 0; i < 30; i++) {
    const t0 = performance.now();
    await fetch(`${BASE}/api/health`);
    healthBuild.push(Math.round(performance.now() - t0));
  }

  const allPass = rounds.every((x) => x.pass);
  const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  const report = {
    at: new Date().toISOString(),
    commit,
    buildBase: BASE,
    devBase: DEV_BASE,
    dictamen: allPass ? 'G2_PASS' : 'G2_BLOCKED',
    rounds,
    devVsBuild: {
      devHealth: stats(healthDev, 0),
      buildHealth: stats(healthBuild, 0),
      buildScan: rounds.map((r) => ({
        round: r.round,
        p50: r.measured.api.p50,
        p95: r.measured.api.p95,
        p99: r.measured.api.p99,
      })),
    },
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});