/**
 * QA incidente 1-dic-2026 — clasificación + domain_events en stack aislado (sin prod).
 * Uso: variables ISOLATED_* + CLASSIFY_FULL_DATABASE_URL (ver .env.isolated.qa).
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import {
  cleanupClassifyDataFullStack,
  RECEPTION_ID,
  SAP_TRANSFER_ID,
  seedContextFullStack,
  snapshot,
  type UnitPayload,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

if (!anonKey) {
  console.error('ISOLATED_SUPABASE_ANON_KEY requerida');
  process.exit(2);
}

const unit: UnitPayload = { main_serial: 'QA-INC-001', all_series: ['QA-INC-001', 'QA-INC-001-S'] };
const correlationId = `qa-incident-${Date.now()}`;

async function countEvents(pg: Client, corr: string): Promise<number> {
  const r = await pg.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM public.domain_events
     WHERE correlation_id = $1 AND event_type IN ('equipment.classified', 'equipment.batch_classified')`,
    [corr],
  );
  return Number(r.rows[0]?.cnt ?? 0);
}

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();

  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg);

  const osBefore = (await snapshot(pg)).os.length;
  const eventsBefore = await countEvents(pg, correlationId);

  const email = `qa-incident-cac-${Date.now()}@isolated.test`;
  const password = 'Qa-Incident-9!';
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: signUp, error: signErr } = await auth.auth.signUp({ email, password });
  if (signErr || !signUp.session?.access_token || !signUp.user?.id) {
    throw new Error(`signUp: ${signErr?.message ?? 'no session'}`);
  }

  const userId = signUp.user.id;
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name`,
    [userId, 'QA Incident CAC', email],
  );

  const userClient = createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${signUp.session.access_token}` } },
  });

  const rpc1 = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [unit],
    p_registered_by: 'qa-incident-script',
    p_correlation_id: correlationId,
  });

  const osAfter1 = (await snapshot(pg)).os.length;
  const eventsAfter1 = await countEvents(pg, correlationId);

  const rpc2 = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [unit],
    p_registered_by: 'qa-incident-script-retry',
    p_correlation_id: correlationId,
  });

  const osAfter2 = (await snapshot(pg)).os.length;
  const eventsAfter2 = await countEvents(pg, correlationId);

  const classifiedRows = await pg.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [unit.main_serial],
  );
  const osCount = Number(classifiedRows.rows[0]?.cnt ?? 0);

  const report = {
    correlationId,
    rpc1: { error: rpc1.error?.message ?? null, hasData: Boolean(rpc1.data) },
    rpc2: { error: rpc2.error?.message ?? null, hasData: Boolean(rpc2.data) },
    osBefore,
    osAfterFirst: osAfter1,
    osAfterRetry: osAfter2,
    osCountMainSerial: osCount,
    domainEventsBefore: eventsBefore,
    domainEventsAfterFirst: eventsAfter1,
    domainEventsAfterRetry: eventsAfter2,
  };

  console.log(JSON.stringify(report, null, 2));
  await pg.end();

  if (rpc1.error) process.exit(1);
  if (eventsAfter1 < 1) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});