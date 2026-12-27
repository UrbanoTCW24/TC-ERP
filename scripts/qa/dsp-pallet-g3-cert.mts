/**
 * TC-ERP-DSP-PALLET-001 G3 — Outbound link + despacho final (API BUILD).
 */
import { config } from 'dotenv';
config({ path: '.env.isolated.qa' });
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { clearAuthSessionForQaPrep } from '../../src/modules/despacho/pallet/dispatchPalletEphemeralHarness.ts';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.ts';

const BUILD = (process.env.DSP_PALLET_PERF_BASE_URL ?? 'http://127.0.0.1:3002').replace(
  'localhost',
  '127.0.0.1',
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const dbUrl =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const CREDS = join(process.cwd(), 'artifacts', 'dsp-pallet-isolated-credentials.json');
const OUT = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g3.json');
const CLIENT_ID = 'c1000000-0000-4000-8000-00000000d501';

type Step = { id: string; ok: boolean; detail?: string };

async function signIn(email: string, password: string) {
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');
  return data.session.access_token;
}

async function api(token: string, path: string, init?: RequestInit) {
  const res = await fetch(`${BUILD}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

async function ensureManualDespachoReception(pg: Client): Promise<string> {
  const existing = await pg.query<{ id: string }>(
    `SELECT id FROM public.receptions WHERE guide_number = 'MANUAL_BOXES_DESPACHO' LIMIT 1`,
  );
  if (existing.rows[0]?.id) return existing.rows[0].id;
  const id = randomUUID();
  await pg.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, 'MANUAL_BOXES_DESPACHO', 'CLASIFICADA', 'cac', 1)`,
    [id],
  );
  return id;
}

async function seedOutboundBox(pg: Client, brandId: string, modelId: string, material: string): Promise<string> {
  const receptionId = await ensureManualDespachoReception(pg);
  const boxId = randomUUID();
  const boxCode = `OB-G3-${Date.now().toString().slice(-8)}`;
  await pg.query(
    `INSERT INTO public.boxes (
      id, reception_id, box_code, brand_id, model_id, capacity, material, valuation, status, rack_location
    ) VALUES ($1,$2,$3,$4,$5,20,$6,'Valorado SAP','open','OUTBOUND')`,
    [boxId, receptionId, boxCode, brandId, modelId, material],
  );
  return boxId;
}

async function seedSeries(pg: Client, serial: string) {
  await clearAuthSessionForQaPrep(pg);
  const receptionId = randomUUID();
  const serviceOrderId = randomUUID();
  const seriesId = randomUUID();
  await pg.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [receptionId, `QA-G3-${Date.now()}`],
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
  await pg.query(`DELETE FROM public.prediagnosticos WHERE service_order_id = $1`, [serviceOrderId]);
  await pg.query(
    `INSERT INTO public.prediagnosticos (
      service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones
    ) VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'G3 cert QA')`,
    [serviceOrderId],
  );
  return { serial, seriesId };
}

async function flowPallet(token: string, serial: string, materialSap: string, brandId: string, modelId: string) {
  const open = await api(token, '/api/v1/despacho/pallets', {
    method: 'POST',
    body: JSON.stringify({
      clientId: CLIENT_ID,
      destination: `G3 ${Date.now()}`,
      idempotencyKey: randomUUID(),
    }),
  });
  const palletId = (open.json as { pallet_id?: string })?.pallet_id;
  if (open.status !== 201 || !palletId) throw new Error(`open ${open.status}`);

  const conf = await api(token, `/api/v1/despacho/pallets/${palletId}/confirm-criteria`, {
    method: 'POST',
    body: JSON.stringify({
      materialSap,
      valuationBucket: 'VALORADO',
      brandId,
      modelId,
      idempotencyKey: randomUUID(),
    }),
  });
  if (conf.status !== 200) throw new Error(`criteria ${conf.status}`);

  const scan = await api(token, `/api/v1/despacho/pallets/${palletId}/scan`, {
    method: 'POST',
    body: JSON.stringify({ token: serial, idempotencyKey: randomUUID() }),
  });
  if (scan.status !== 200) throw new Error(`scan ${scan.status}`);

  const close = await api(token, `/api/v1/despacho/pallets/${palletId}/close`, {
    method: 'POST',
    body: JSON.stringify({ idempotencyKey: randomUUID() }),
  });
  if (close.status !== 200) throw new Error(`close ${close.status}`);

  return palletId;
}

async function main() {
  const steps: Step[] = [];
  const creds = JSON.parse(readFileSync(CREDS, 'utf8')) as {
    email: string;
    password: string;
    materialSap: string;
    brandId: string;
    modelId: string;
  };
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');

  const token = await signIn(creds.email, creds.password);
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await ensureMinimalCatalog(pg);

  const serialLinked = `SNG3L${String(Date.now()).slice(-9)}`;
  const { seriesId: linkedSeriesId } = await seedSeries(pg, serialLinked);
  let palletLinked = '';
  try {
    palletLinked = await flowPallet(token, serialLinked, creds.materialSap, creds.brandId, creds.modelId);

    const boxId = await seedOutboundBox(pg, creds.brandId, creds.modelId, creds.materialSap);
    steps.push({ id: 'g3-seed-ob-box', ok: Boolean(boxId), detail: boxId });

    const link = await api(token, `/api/v1/despacho/pallets/${palletLinked}/link-outbound`, {
      method: 'POST',
      body: JSON.stringify({ boxId, idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'g3-link-outbound',
      ok: link.status === 200 && (link.json as { status?: string })?.status === 'VINCULADA_OUTBOUND',
    });

    const disp = await api(token, `/api/v1/despacho/pallets/${palletLinked}/dispatch`, {
      method: 'POST',
      body: JSON.stringify({
        guideNumber: `GUIA-G3-${Date.now()}`,
        idempotencyKey: randomUUID(),
      }),
    });
    steps.push({
      id: 'g3-dispatch-linked',
      ok: disp.status === 200 && Boolean((disp.json as { dispatch_id?: string })?.dispatch_id),
    });

    const st = await pg.query<{ status: string }>(
      `SELECT status FROM public.dispatch_pallets WHERE id = $1`,
      [palletLinked],
    );
    const ser = await pg.query<{ current_status: string }>(
      `SELECT current_status FROM public.series WHERE id = $1`,
      [linkedSeriesId],
    );
    const dtype = await pg.query<{ dispatch_type: string }>(
      `SELECT dispatch_type::text AS dispatch_type FROM public.dispatches WHERE id = (
        SELECT dispatch_id FROM public.dispatch_pallets WHERE id = $1
      )`,
      [palletLinked],
    );
    steps.push({
      id: 'g3-persist-despachada',
      ok: st.rows[0]?.status === 'DESPACHADA' && ser.rows[0]?.current_status === 'dispatched',
    });
    steps.push({ id: 'g3-unit-pallet-type', ok: dtype.rows[0]?.dispatch_type === 'unit_pallet' });
  } catch (e) {
    steps.push({ id: 'g3-flow-linked', ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  const serialDirect = `SNG3D${String(Date.now()).slice(-9)}`;
  await seedSeries(pg, serialDirect);
  try {
    const palletDirect = await flowPallet(
      token,
      serialDirect,
      creds.materialSap,
      creds.brandId,
      creds.modelId,
    );
    const disp2 = await api(token, `/api/v1/despacho/pallets/${palletDirect}/dispatch`, {
      method: 'POST',
      body: JSON.stringify({ guideNumber: `GUIA-DIR-${Date.now()}`, idempotencyKey: randomUUID() }),
    });
    steps.push({
      id: 'g3-dispatch-cerrada-sin-ob',
      ok: disp2.status === 200 && Boolean((disp2.json as { dispatch_id?: string })?.dispatch_id),
    });
  } catch (e) {
    steps.push({
      id: 'g3-dispatch-cerrada-sin-ob',
      ok: false,
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  const sessionStorageOk = readFileSync(
    join(process.cwd(), 'src', 'app', '(erp)', 'despacho', 'page.tsx'),
    'utf8',
  ).includes('tc-erp.despacho.outbound-tarimas.v1');
  steps.push({ id: 'g3-outbound-sessionstorage-intact', ok: sessionStorageOk });

  await pg.end();

  const fail = steps.filter((s) => !s.ok);
  const report = {
    at: new Date().toISOString(),
    gate: 'G3',
    dictamen: fail.length === 0 ? 'G3_PASS' : 'G3_FAIL',
    buildBase: BUILD,
    commit: execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(),
    steps,
  };
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (fail.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});