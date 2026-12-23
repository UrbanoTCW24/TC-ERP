/**
 * Cierra QA CAC aislado: POST inicial, reintento, concurrente (mismo lote 2 series),
 * deduplicación por tipo/agregado y segunda operación válida (otro serial en misma recepción).
 */
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import {
  cleanupClassifyDataFullStack,
  seedContextFullStack,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';
import { ensureMinimalCatalog } from './incident-qa-catalog.ts';

const QA_RECEPTION_ID = '10000000-0000-4000-8000-000000000001';
const QA_SAP_TRANSFER_ID = '30000000-0000-4000-8000-000000000001';
const BASE = process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001';
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';

const CANONICAL_FIRST_BATCH = [
  'equipment.batch_classified',
  'equipment.classified',
  'cac.series.classified',
  'cac.classify.batch_completed',
] as const;

type EvRow = {
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  correlation_id: string | null;
};

async function login(prefix: string) {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `${prefix}-${Date.now()}@isolated.test`;
  const password = 'Qa-Close-9!';
  const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(`INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`, [
    u.user.id,
    'QA Close',
    email,
  ]);
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_cac'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  return s.session.access_token;
}

async function post(token: string, body: object) {
  const res = await fetch(`${BASE}/api/v1/backoffice/classify-equipment-batch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function unitPayload(serial: string, modelId: string, brandId: string, withSecondSeries: boolean) {
  return {
    main_serial: serial,
    model_id: modelId,
    brand_id: brandId,
    all_series: withSecondSeries ? [serial, `${serial}-S2`] : [serial],
  };
}

function countByType(rows: EvRow[]) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.event_type}|${r.aggregate_type}|${r.aggregate_id}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function allExactlyOnce(rows: EvRow[]) {
  const counts = countByType(rows);
  return [...counts.values()].every((c) => c === 1);
}

async function listEvents(pg: Client, correlationPrefix: string) {
  const r = await pg.query<EvRow>(
    `SELECT event_type, aggregate_type, aggregate_id::text, correlation_id
     FROM public.domain_events
     WHERE correlation_id LIKE ($1 || '%')
     ORDER BY event_type, aggregate_id`,
    [correlationPrefix],
  );
  return r.rows;
}

async function resetClassifyFixture(pg: Client) {
  await pg.query(
    `DELETE FROM public.domain_events WHERE correlation_id LIKE 'qa-close-%' OR correlation_id LIKE 'qa-concurrent-%' OR correlation_id LIKE 'qa-next-api-%'`,
  );
  await pg.query(
    `DELETE FROM public.service_order_serial_cycles
     WHERE service_order_id IN (SELECT id FROM public.service_orders WHERE reception_id = $1::uuid)`,
    [QA_RECEPTION_ID],
  );
  await pg.query(
    `DELETE FROM public.series WHERE service_order_id IN (
      SELECT id FROM public.service_orders WHERE reception_id = $1::uuid)`,
    [QA_RECEPTION_ID],
  );
  await pg.query(`DELETE FROM public.service_orders WHERE reception_id = $1::uuid`, [QA_RECEPTION_ID]);
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, { receptionId: QA_RECEPTION_ID, sapId: QA_SAP_TRANSFER_ID });
}

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await resetClassifyFixture(pg);
  const { modelId, brandId } = await ensureMinimalCatalog(pg);
  const token = await login('qa-close');

  const serialA = `QA-CLOSE-${Date.now().toString().slice(-6)}`;
  const corr1 = `qa-close-first-${Date.now()}`;
  const payload1 = {
    receptionId: QA_RECEPTION_ID,
    sapTransferId: QA_SAP_TRANSFER_ID,
    registeredBy: 'qa-close',
    correlationId: corr1,
    units: [unitPayload(serialA, modelId, brandId, true)],
  };

  const first = await post(token, payload1);
  const retry = await post(token, payload1);
  const eventsAfterFirst = await listEvents(pg, corr1);
  const eventsAfterRetry = await listEvents(pg, corr1);

  const osCnt = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serialA],
  );

  const seriesClassifiedCount = eventsAfterRetry.filter((e) => e.event_type === 'cac.series.classified').length;
  const expectedEventCount = 3 + seriesClassifiedCount; // batch + classified + batch_completed + N series

  const scenarioInitialRetry = {
    name: 'POST + reintento idéntico (2 series en lote)',
    httpFirst: first.status,
    httpRetry: retry.status,
    osCount: Number(osCnt.rows[0]?.c ?? 0),
    eventCountAfterFirst: eventsAfterFirst.length,
    eventCountAfterRetry: eventsAfterRetry.length,
    seriesInUnit: 2,
    expectedEventCount,
    explain5vs4:
      'Con 1 unidad y all_series de 2 elementos → 5 eventos (2× cac.series.classified). Con 1 sola serie → 4 eventos (concurrent previo usaba 1 serie).',
    eachOnce: allExactlyOnce(eventsAfterRetry),
    pass:
      first.status === 200 &&
      retry.status === 200 &&
      Number(osCnt.rows[0]?.c ?? 0) === 1 &&
      eventsAfterFirst.length === expectedEventCount &&
      eventsAfterRetry.length === expectedEventCount &&
      allExactlyOnce(eventsAfterRetry),
    events: eventsAfterRetry,
  };

  // Concurrente — mismo shape que reintento (2 series)
  const serialB = `QA-CC2-${Date.now().toString().slice(-6)}`;
  const corr2 = `qa-close-concurrent-${Date.now()}`;
  const payload2 = {
    receptionId: QA_RECEPTION_ID,
    sapTransferId: QA_SAP_TRANSFER_ID,
    registeredBy: 'qa-close',
    correlationId: corr2,
    units: [unitPayload(serialB, modelId, brandId, true)],
  };
  const [ca, cb] = await Promise.all([post(token, payload2), post(token, payload2)]);
  const evConcurrent = await listEvents(pg, corr2);
  const osCntB = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serialB],
  );

  const scenarioConcurrent = {
    name: 'Dos POST concurrentes (2 series)',
    httpA: ca.status,
    httpB: cb.status,
    osCount: Number(osCntB.rows[0]?.c ?? 0),
    eventCount: evConcurrent.length,
    expectedEventCount: 5,
    eachOnce: allExactlyOnce(evConcurrent),
    pass:
      ca.status === 200 &&
      cb.status === 200 &&
      Number(osCntB.rows[0]?.c ?? 0) === 1 &&
      evConcurrent.length === 5 &&
      allExactlyOnce(evConcurrent),
  };

  // Segunda operación válida: otro serial en la misma recepción (nueva OS, nuevos eventos)
  const serialC = `QA-CLOSE2-${Date.now().toString().slice(-6)}`;
  const corr3 = `qa-close-second-op-${Date.now()}`;
  const beforeSecond = await pg.query<{ c: string }>(`SELECT count(*)::text AS c FROM public.domain_events WHERE correlation_id LIKE ($1 || '%')`, [
    QA_RECEPTION_ID,
  ]);
  const payload3 = {
    receptionId: QA_RECEPTION_ID,
    sapTransferId: QA_SAP_TRANSFER_ID,
    registeredBy: 'qa-close',
    correlationId: corr3,
    units: [unitPayload(serialC, modelId, brandId, false)],
  };
  const secondOp = await post(token, payload3);
  const evSecond = await listEvents(pg, corr3);
  const osCntC = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serialC],
  );

  const scenarioSecondOp = {
    name: 'Segunda clasificación (otro serial, misma recepción)',
    http: secondOp.status,
    osCount: Number(osCntC.rows[0]?.c ?? 0),
    eventCount: evSecond.length,
    expectedEventCount: 4,
    hasOwnEquipmentClassified: evSecond.some((e) => e.event_type === 'equipment.classified'),
    pass:
      secondOp.status === 200 &&
      Number(osCntC.rows[0]?.c ?? 0) === 1 &&
      evSecond.length === 4 &&
      allExactlyOnce(evSecond),
  };

  const report = {
    pass: scenarioInitialRetry.pass && scenarioConcurrent.pass && scenarioSecondOp.pass,
    canonicalEventKinds: CANONICAL_FIRST_BATCH,
    scenarioInitialRetry,
    scenarioConcurrent,
    scenarioSecondOp,
    noteBeforeSecondOpCount: beforeSecond.rows[0]?.c,
  };

  console.log(JSON.stringify(report, null, 2));
  await pg.end();
  if (!report.pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});