/**
 * QA CAC — POST Next /api/v1/backoffice/classify-equipment-batch (+ reintento).
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import {
  cleanupClassifyDataFullStack,
  seedContextFullStack,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';

/** UUIDs válidos para Zod (.uuid()) en la ruta Next */
const QA_RECEPTION_ID = '10000000-0000-4000-8000-000000000001';
const QA_SAP_TRANSFER_ID = '30000000-0000-4000-8000-000000000001';
import { ensureMinimalCatalog } from './incident-qa-catalog.ts';

const BASE = process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001';
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

async function loginReceptorCac() {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-next-classify-${Date.now()}@isolated.test`;
  const password = 'Qa-Classify-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
    [u.user.id, 'QA Classify API', email],
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_cac'::public.app_role)
     ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  return s.session.access_token;
}

async function catalogIds(pg: Client) {
  return ensureMinimalCatalog(pg);
}

async function countOs(pg: Client, serial: string) {
  const r = await pg.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM public.service_orders
     WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serial],
  );
  return Number(r.rows[0]?.cnt ?? 0);
}

async function listEventsForOs(pg: Client, osIds: string[], correlationId: string) {
  return pg.query<{
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    correlation_id: string | null;
    occurred_at: string;
  }>(
    `SELECT event_type, aggregate_type, aggregate_id, correlation_id, occurred_at::text
     FROM public.domain_events
     WHERE correlation_id LIKE ($1 || '%')
        OR aggregate_id = ANY($2::text[])
     ORDER BY occurred_at, event_type, aggregate_id`,
    [correlationId, osIds],
  );
}

async function postClassify(token: string, body: object) {
  const res = await fetch(`${BASE}/api/v1/backoffice/classify-equipment-batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();

  await pg.query(
    `DELETE FROM public.domain_events WHERE correlation_id LIKE 'qa-next-api-%' OR correlation_id LIKE 'qa-recon-%'`,
  );
  await pg.query(
    `DELETE FROM public.service_order_serial_cycles
     WHERE service_order_id IN (SELECT id FROM public.service_orders WHERE reception_id = $1::uuid)`,
    [QA_RECEPTION_ID],
  );
  await pg.query(`DELETE FROM public.series WHERE service_order_id IN (
      SELECT id FROM public.service_orders WHERE reception_id = $1::uuid)`,
    [QA_RECEPTION_ID],
  );
  await pg.query(`DELETE FROM public.service_orders WHERE reception_id = $1::uuid`, [QA_RECEPTION_ID]);
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, {
    receptionId: QA_RECEPTION_ID,
    sapId: QA_SAP_TRANSFER_ID,
  });
  const { modelId, brandId } = await catalogIds(pg);

  const serial = `QA-NEXT-${Date.now().toString().slice(-6)}`;
  const correlationId = `qa-next-api-${Date.now()}`;
  const token = await loginReceptorCac();

  const payload = {
    receptionId: QA_RECEPTION_ID,
    sapTransferId: QA_SAP_TRANSFER_ID,
    registeredBy: 'qa-next-api',
    correlationId,
    units: [
      {
        main_serial: serial,
        model_id: modelId,
        brand_id: brandId,
        all_series: [serial, `${serial}-S2`],
      },
    ],
  };

  const osBefore = await countOs(pg, serial);
  const evBefore = await listEventsForOs(pg, [], correlationId);

  const first = await postClassify(token, payload);
  const osAfter1 = await countOs(pg, serial);
  const osRow = await pg.query<{ id: string }>(
    `SELECT id FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1)) LIMIT 1`,
    [serial],
  );
  const osId = osRow.rows[0]?.id ?? '';
  const evAfter1 = await listEventsForOs(pg, osId ? [osId] : [], correlationId);

  const retry = await postClassify(token, payload);
  const osAfter2 = await countOs(pg, serial);
  const evAfter2 = await listEventsForOs(pg, osId ? [osId] : [], correlationId);

  const newOnRetry = evAfter2.rows.filter(
    (e) =>
      !evAfter1.rows.some(
        (x) =>
          x.event_type === e.event_type &&
          x.aggregate_type === e.aggregate_type &&
          x.aggregate_id === e.aggregate_id &&
          x.occurred_at === e.occurred_at,
      ),
  );

  const report = {
    correlationId,
    serial,
    http1: { status: first.status, body: first.body },
    http2: { status: retry.status, body: retry.body },
    osIdempotency: {
      before: osBefore,
      afterFirst: osAfter1,
      afterRetry: osAfter2,
      stable: osAfter1 === osAfter2 && osAfter1 >= 1,
    },
    events: {
      beforeCount: evBefore.rowCount,
      afterFirstCount: evAfter1.rowCount,
      afterRetryCount: evAfter2.rowCount,
      afterFirst: evAfter1.rows,
      additionalOnRetry: newOnRetry,
      eventIdempotency: newOnRetry.length === 0,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  await pg.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});