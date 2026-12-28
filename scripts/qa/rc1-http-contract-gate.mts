/**
 * G3/G4 — Contrato HTTP PostgREST + humanización (stack aislado 54331).
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import {
  cleanupClassifyDataFullStack,
  establishClassifyAuthSession,
  RECEPTION_ID,
  SAP_TRANSFER_ID,
  seedContextFullStack,
  snapshot,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures';
import { mapClassifyRpcPayload } from '../../src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner';
import { humanizeClassifySkipError } from '../../src/modules/sap-transfer/client/classifySkipErrorPresentation';
import { QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog';

const apiUrl =
  process.env.CAC_ISOLATED_SUPABASE_URL ??
  process.env.ISOLATED_SUPABASE_URL ??
  'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const dbUrl =
  process.env.CLASSIFY_FULL_DATABASE_URL ??
  process.env.ISOLATED_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

type CaseResult = { id: string; pass: boolean; detail: unknown };

const results: CaseResult[] = [];

function record(id: string, pass: boolean, detail: unknown) {
  results.push({ id, pass, detail });
}

async function main() {
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg);

  const email = `rc1-gate-${Date.now()}@isolated.test`;
  const password = 'Rc1-Gate-9!';
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: signUp, error: signErr } = await auth.auth.signUp({ email, password });
  if (signErr || !signUp.session?.access_token || !signUp.user?.id) {
    throw new Error(`signUp failed: ${signErr?.message}`);
  }

  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
    [signUp.user.id, 'RC1 Gate', email],
  );

  const userClient = createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${signUp.session.access_token}` } },
  });

  // 1 — complete classify
  const ok = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [{ main_serial: 'RC1-OK', all_series: ['RC1-OK', 'RC1-OK-S2'] }],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:complete',
  });
  record('G3-1-complete', !ok.error && Boolean((ok.data as { service_orders?: unknown[] })?.service_orders?.length), {
    error: ok.error?.message,
    units: (ok.data as { units_processed?: number })?.units_processed,
  });

  // 2 — total reject structured
  const beforeReject = await snapshot(pg);
  const reject = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [{ main_serial: '', all_series: [''] }],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:reject-all',
  });
  const rejectPayload = reject.data as {
    rejected_all?: boolean;
    errors?: unknown[];
    units_processed?: number;
    service_orders?: unknown[];
  };
  const afterReject = await snapshot(pg);
  const mappedReject = await mapClassifyRpcPayload(
    {
      receptionId: RECEPTION_ID,
      sapTransferId: SAP_TRANSFER_ID,
      units: [
        {
          main_serial: '',
          all_series: [''],
          brand_id: QA_BRAND_ID,
          model_id: QA_MODEL_ID,
        },
      ],
      registeredBy: 'rc1-gate',
      correlationId: 'rc1:reject-all',
    },
    reject.data,
    'rc1:reject-all',
  );
  record('G3-2-total-reject', rejectPayload.rejected_all === true && !reject.error, rejectPayload);
  record('G4-http-200-not-success', mappedReject.rejectedAll === true && !mappedReject.data && Boolean(mappedReject.error), {
    rejectedAll: mappedReject.rejectedAll,
    unitsProcessed: mappedReject.unitsProcessed,
    errorTitle: mappedReject.errorTitle,
  });
  record('G4-zero-mutations', JSON.stringify(beforeReject) === JSON.stringify(afterReject), {
    osBefore: beforeReject.os.length,
    osAfter: afterReject.os.length,
  });

  // 3 — partial in-batch
  const partial = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [
      { main_serial: 'RC1-P-A', all_series: ['RC1-P-A', 'RC1-SHARED'] },
      { main_serial: 'RC1-P-B', all_series: ['RC1-P-B', 'RC1-SHARED'] },
    ],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:partial',
  });
  const partialData = (partial.data ?? {}) as {
    units_processed?: number;
    units_skipped?: number;
    errors?: Array<{ code?: string }>;
    service_orders?: unknown[];
  };
  record(
    'G3-3-partial',
    !partial.error &&
      partialData.units_processed === 1 &&
      partialData.units_skipped === 1 &&
      (partialData.errors?.length ?? 0) > 0,
    { error: partial.error?.message, partialData },
  );

  // 4 — duplicate in batch
  const dup = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [
      { main_serial: 'RC1-DUP', all_series: ['RC1-DUP'] },
      { main_serial: 'RC1-DUP', all_series: ['RC1-DUP'] },
    ],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:dup',
  });
  const dupData = (dup.data ?? {}) as { errors?: Array<{ code?: string }> };
  record(
    'G3-4-batch-duplicate',
    !dup.error && dupData.errors?.some((e) => e.code?.startsWith('BATCH_DUPLICATE')) === true,
    { error: dup.error?.message, errors: dupData.errors },
  );

  // 5 — replay idempotent
  const unit = { main_serial: 'RC1-REPLAY', all_series: ['RC1-REPLAY'] };
  await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [unit],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:replay-1',
  });
  const replay = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [unit],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:replay-2',
  });
  const osCount = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = 'RC1-REPLAY'`,
  );
  record('G3-11-replay', Number(osCount.rows[0]?.c) === 1 && !replay.error, { osCount: osCount.rows[0]?.c });

  // 9 — anon denied
  const anonClient = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const anonRes = await anonClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [unit],
    p_registered_by: 'anon',
    p_correlation_id: 'rc1:anon',
  });
  record('G3-9-unauthorized', Boolean(anonRes.error), { message: anonRes.error?.message });

  // 6 — PARTIAL_SERIAL_MATCH (total reject)
  await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [{ main_serial: 'RC1-RACE', all_series: ['RC1-RACE', 'RC1-RACE-S2'] }],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:race-seed',
  });
  const partialMatch = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [{ main_serial: 'RC1-OTHER', all_series: ['RC1-OTHER', 'RC1-RACE-S2'] }],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:partial-match',
  });
  const pm = partialMatch.data as { rejected_all?: boolean; errors?: Array<{ code?: string; active_os?: string }> };
  record(
    'G3-6-PARTIAL_SERIAL_MATCH',
    pm.rejected_all === true && pm.errors?.[0]?.code === 'PARTIAL_SERIAL_MATCH',
    pm,
  );

  // 7 — EQUIPMENT_IDENTITY_MISMATCH
  const idMismatch = await userClient.rpc('classify_equipment_batch_tx', {
    p_reception_id: RECEPTION_ID,
    p_sap_transfer_id: SAP_TRANSFER_ID,
    p_units: [{ main_serial: 'RC1-RACE', all_series: ['RC1-RACE', 'RC1-RACE-S2', 'RC1-EXTRA'] }],
    p_registered_by: 'rc1-gate',
    p_correlation_id: 'rc1:identity-mismatch',
  });
  const im = idMismatch.data as { rejected_all?: boolean; errors?: Array<{ code?: string }> };
  record(
    'G3-7-EQUIPMENT_IDENTITY_MISMATCH',
    im.rejected_all === true && im.errors?.[0]?.code === 'EQUIPMENT_IDENTITY_MISMATCH',
    im,
  );

  // G5 presentation sample on partial error
  const skip = partialData.errors?.[0];
  if (skip && typeof skip === 'object') {
    const presented = humanizeClassifySkipError(skip as Parameters<typeof humanizeClassifySkipError>[0], {
      correlationId: 'rc1:partial',
    });
    record('G5-toast-partial', presented.description.includes('Ref. soporte') && Boolean(presented.diagnostic?.code), {
      title: presented.title,
      description: presented.description.slice(0, 240),
    });
  }

  await establishClassifyAuthSession(pg);
  await pg.end();

  const failed = results.filter((r) => !r.pass);
  console.log(JSON.stringify({ pass: failed.length === 0, results }, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});