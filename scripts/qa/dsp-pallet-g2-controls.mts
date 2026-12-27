/**
 * G2 controles progresivos — seed, smoke BUILD, 10 scans, opcional perf (CONTROL 4).
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.ts';
import { assertNotProd } from './workshop-idempotency-fixtures.ts';
import { clearAuthSessionForQaPrep } from '../../src/modules/despacho/pallet/dispatchPalletEphemeralHarness.ts';

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const dbUrl =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const BUILD = (process.env.DSP_PALLET_PERF_BASE_URL ?? 'http://127.0.0.1:3002').replace(
  'localhost',
  '127.0.0.1',
);
const CREDS = join(process.cwd(), 'artifacts', 'dsp-pallet-isolated-credentials.json');
const CLIENT_ID = 'c1000000-0000-4000-8000-00000000d501';
const OUT = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g2-controls.json');

async function signIn(email: string, password: string) {
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');
  return data.session;
}

async function seedOneSeries(pg: Client, serial: string) {
  await clearAuthSessionForQaPrep(pg);
  const receptionId = randomUUID();
  const serviceOrderId = randomUUID();
  const seriesId = randomUUID();
  await pg.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [receptionId, `QA-CTL-${Date.now()}-${randomUUID().slice(0, 6)}`],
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
  return serial;
}

async function openConfirm(bearer: string) {
  const openRes = await fetch(`${BUILD}/api/v1/despacho/pallets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: CLIENT_ID,
      destination: `CTL ${Date.now()}`,
      capacity: 50,
      idempotencyKey: randomUUID(),
    }),
  });
  const openJson = JSON.parse(await openRes.text()) as { pallet_id?: string };
  if (openRes.status !== 201 || !openJson.pallet_id) {
    throw new Error(`open ${openRes.status} ${await openRes.text()}`);
  }
  const palletId = openJson.pallet_id;
  const conf = await fetch(`${BUILD}/api/v1/despacho/pallets/${palletId}/confirm-criteria`, {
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

async function scan(bearer: string, palletId: string, token: string) {
  const res = await fetch(`${BUILD}/api/v1/despacho/pallets/${palletId}/scan`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, idempotencyKey: randomUUID() }),
  });
  const body = await res.text();
  return { status: res.status, body };
}

async function main() {
  assertNotProd(apiUrl, dbUrl);
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });

  const report: Record<string, unknown> = { at: new Date().toISOString() };

  report.control1_seed = { ok: false };
  execSync('npx --yes tsx scripts/qa/dsp-pallet-isolated-seed.mts', {
    stdio: 'inherit',
    cwd: process.cwd(),
    env: process.env as NodeJS.ProcessEnv,
  });
  execSync('npx --yes tsx scripts/qa/dsp-pallet-isolated-seed.mts', {
    stdio: 'inherit',
    cwd: process.cwd(),
    env: process.env as NodeJS.ProcessEnv,
  });
  report.control1_seed = { ok: true, detail: 'isolated-seed x2' };

  const creds = JSON.parse(readFileSync(CREDS, 'utf8')) as { email: string; password: string };
  const session = await signIn(creds.email, creds.password);
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await ensureMinimalCatalog(pg);
  await pg.query(
    `INSERT INTO public.clients (id, code, name) VALUES ($1,'QA-CL','Cliente QA Tarima') ON CONFLICT (id) DO NOTHING`,
    [CLIENT_ID],
  );

  const serial1 = await seedOneSeries(pg, `SNCTL1${Date.now()}`);
  const palletId = await openConfirm(session.access_token);
  const smoke = await scan(session.access_token, palletId, serial1);
  const items1 = (
    await pg.query(`SELECT count(*)::int AS c FROM dispatch_pallet_items WHERE pallet_id = $1`, [
      palletId,
    ])
  ).rows[0].c;
  const res1 = (
    await pg.query(
      `SELECT count(*)::int AS c FROM dispatch_logistics_reservations
       WHERE reservation_ref_id = $1 AND released_at IS NULL`,
      [palletId],
    )
  ).rows[0].c;
  report.control2_smoke_build = {
    ok: smoke.status === 200 && items1 === 1 && res1 === 1,
    scanStatus: smoke.status,
    items: items1,
    reservations: res1,
  };

  const pallet10 = await openConfirm(session.access_token);
  const scans10: number[] = [];
  let err10 = 0;
  for (let i = 0; i < 10; i++) {
    const s = await seedOneSeries(pg, `SNCTL10-${Date.now()}-${i}`);
    const r = await scan(session.access_token, pallet10, s);
    scans10.push(r.status);
    if (r.status !== 200) err10++;
  }
  const items10 = (
    await pg.query(`SELECT count(*)::int AS c FROM dispatch_pallet_items WHERE pallet_id = $1`, [
      pallet10,
    ])
  ).rows[0].c;
  const dup = (
    await pg.query(
      `SELECT count(*)::int AS c FROM (
         SELECT series_id FROM dispatch_logistics_reservations
         WHERE reservation_ref_id = $1 AND released_at IS NULL
         GROUP BY series_id HAVING count(*) > 1
       ) d`,
      [pallet10],
    )
  ).rows[0].c;
  report.control3_stability = {
    ok: err10 === 0 && items10 === 10 && dup === 0,
    errors: err10,
    items: items10,
    duplicateSeries: dup,
    statuses: scans10,
  };

  await pg.end();

  const allOk =
    (report.control1_seed as { ok: boolean }).ok &&
    (report.control2_smoke_build as { ok: boolean }).ok &&
    (report.control3_stability as { ok: boolean }).ok;
  report.control4_perf = { skipped: true, reason: allOk ? 'run npm run test:perf:dispatch-pallet-g2' : 'blocked' };
  report.pass = allOk;

  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(allOk ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});