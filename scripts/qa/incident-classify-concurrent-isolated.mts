/**
 * QA — dos POST concurrentes idénticos a classify-equipment-batch (misma correlation).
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

async function login() {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-concurrent-${Date.now()}@isolated.test`;
  const password = 'Qa-Concurrent-9!';
  const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(`INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`, [
    u.user.id,
    'QA Concurrent',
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

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(
    `DELETE FROM public.domain_events WHERE correlation_id LIKE 'qa-concurrent-%' OR correlation_id LIKE 'qa-next-api-%'`,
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
  const { modelId, brandId } = await ensureMinimalCatalog(pg);
  const serial = `QA-CC-${Date.now().toString().slice(-6)}`;
  const correlationId = `qa-concurrent-${Date.now()}`;
  const token = await login();
  const payload = {
    receptionId: QA_RECEPTION_ID,
    sapTransferId: QA_SAP_TRANSFER_ID,
    registeredBy: 'qa-concurrent',
    correlationId,
    units: [{ main_serial: serial, model_id: modelId, brand_id: brandId, all_series: [serial] }],
  };

  const [a, b] = await Promise.all([post(token, payload), post(token, payload)]);

  const osCnt = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serial],
  );
  const evCnt = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.domain_events WHERE correlation_id LIKE ($1 || '%')`,
    [correlationId],
  );

  const report = {
    serial,
    correlationId,
    httpA: a.status,
    httpB: b.status,
    osCount: Number(osCnt.rows[0]?.c ?? 0),
    eventCount: Number(evCnt.rows[0]?.c ?? 0),
    pass: Number(osCnt.rows[0]?.c ?? 0) === 1 && Number(evCnt.rows[0]?.c ?? 0) <= 5,
  };
  console.log(JSON.stringify(report, null, 2));
  await pg.end();
  if (!report.pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});