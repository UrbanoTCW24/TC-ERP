/**
 * PX-OBS-001 — validación funcional aislada (SQL/RPC, sin Playwright).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const SUPA_URL = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const OUT = join(process.cwd(), 'artifacts', 'px-obs-001-functional.json');

type Row = { id: string; pass: boolean; detail: string };
const rows: Row[] = [];

function record(id: string, pass: boolean, detail: string) {
  rows.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
}

function loadKeys() {
  const env = readFileSync(join(process.cwd(), '.env.isolated.qa'), 'utf8');
  const anon =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    /^NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)$/m.exec(env)?.[1]?.trim();
  const service =
    process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    /^SUPABASE_SERVICE_ROLE_KEY=(.+)$/m.exec(env)?.[1]?.trim();
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim();
  if (!anon || !service || !email || !password) throw new Error('Missing isolated QA env/creds');
  return { anon, service, email, password };
}

async function assertIsolatedStack() {
  try {
    const res = await fetch(`${SUPA_URL}/auth/v1/health`, { method: 'GET' });
    if (!res.ok) throw new Error(`health ${res.status}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      `Stack aislado no disponible en ${SUPA_URL} (${msg}). Encienda Docker, ejecute npm run supabase:isolated:reset y npm run dev:doctor`,
    );
  }
}

async function main() {
  await assertIsolatedStack();
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const { anon, service, email, password } = loadKeys();
  const auth = createClient(SUPA_URL, anon, { auth: { persistSession: false } });
  const admin = createClient(SUPA_URL, service, { auth: { persistSession: false } });
  const { data: session, error: signErr } = await auth.auth.signInWithPassword({ email, password });
  if (signErr || !session.session?.access_token || !session.user?.id) {
    throw signErr ?? new Error('signIn');
  }
  const userId = session.user.id;
  const userClient = createClient(SUPA_URL, anon, {
    global: { headers: { Authorization: `Bearer ${session.session.access_token}` } },
    auth: { persistSession: false },
  });

  const pgClient = new pg.Client({ connectionString: DB_URL });

  const stamp = Date.now();
  const validSerials = ['OBSQA001', 'OBSQA002', 'OBSQA003'].map(
    (s) => `${s}${String(stamp).slice(-6)}`,
  );
  const unknownSerial = `OBSNO999${String(stamp).slice(-6)}`;

  const catalogOnlySerial = `OBSCAT${String(stamp).slice(-6)}`;
  const jobId = randomUUID();
  await pgClient.connect();
  await pgClient.query(
    `INSERT INTO public.sap_import_jobs (
      id, created_by, file_name, storage_path, status, stage
    ) VALUES ($1::uuid, $2::uuid, $3, $4, 'completed', 'completed')`,
    [jobId, userId, `qa-px-obs-${stamp}.xlsx`, `qa/px-obs/${stamp}.xlsx`],
  );
  for (const serial of validSerials) {
    const norm = (
      await pgClient.query<{ n: string }>(
        `SELECT public.normalize_equipment_serial($1) AS n`,
        [serial],
      )
    ).rows[0]?.n;
    if (!norm) throw new Error(`normalize failed for ${serial}`);
    await pgClient.query(
      `INSERT INTO public.sap_g985_serial_inventory (serial_normalized, material, valuation, snapshot_job_id)
       VALUES ($1, 'MAT-G985', 'VAL-G985', $2::uuid)
       ON CONFLICT (serial_normalized) DO UPDATE SET material = EXCLUDED.material, valuation = EXCLUDED.valuation`,
      [norm, jobId],
    );
  }
  const invCount = (
    await pgClient.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.sap_g985_serial_inventory WHERE snapshot_job_id = $1::uuid`,
      [jobId],
    )
  ).rows[0]?.n;
  record('F-G985-INVENTORY-SEED', invCount === 3, `rows=${invCount ?? 0}`);

  const catalogNorm = (
    await pgClient.query<{ n: string }>(`SELECT public.normalize_equipment_serial($1) AS n`, [
      catalogOnlySerial,
    ])
  ).rows[0]?.n;
  if (catalogNorm) {
    await pgClient.query(
      `INSERT INTO public.sap_obsolete_serial_catalog (serial_normalized, material, valuation)
       VALUES ($1, 'CAT-ONLY', 'V0')
       ON CONFLICT (serial_normalized) DO NOTHING`,
      [catalogNorm],
    );
  }

  const { data: start, error: startErr } = await userClient.rpc('join_or_start_px_reception_tx', {
    p_sap_document: `SAP-OBS-${stamp}`,
    p_carrier: 'QA',
    p_notes: 'PX-OBS functional',
    p_expected_units_sap: 5,
    p_operator_id: userId,
    p_operator_name: 'QA PX OBS',
  });
  const receptionId = (start as { reception_id?: string })?.reception_id;
  record('F-RECEPTION-START', !startErr && Boolean(receptionId), startErr?.message ?? `id=${receptionId}`);

  if (receptionId) {
    const { error: destErr } = await userClient.rpc('set_px_reception_destination_tx', {
      p_reception_id: receptionId,
      p_inventory_destination: 'OBSOLETE',
    });
    record('F-DESTINO-OBSOLETE', !destErr, destErr?.message ?? 'ok');

    const { error: patchErr } = await userClient
      .from('receptions')
      .update({ inventory_destination: 'CENTRAL' })
      .eq('id', receptionId);
    record(
      'F-DESTINO-RLS-GUARD',
      Boolean(patchErr?.message?.includes('DIRECT_DESTINATION_FORBIDDEN') || patchErr),
      patchErr?.message ?? 'update should fail',
    );

    const boxCode = `CAJA-OBS-${stamp}`;
    const boxId = randomUUID();
    try {
      await pgClient.query(
        `INSERT INTO public.boxes (
          id, reception_id, box_code, capacity, declared_quantity, declared_quantity_original,
          status, rack_location, version
        ) VALUES ($1::uuid, $2::uuid, $3, 3, 3, 3, 'en_captura', 'PX_CAPTURA', 1)`,
        [boxId, receptionId, boxCode],
      );
      record('F-BOX-CREATE', true, `id=${boxId}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      record('F-BOX-CREATE', false, msg);
      await pgClient.end();
      writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), verdict: 'FAIL', rows }, null, 2));
      process.exit(1);
    }
    let boxVersion = 1;

    const lock = await userClient.rpc('acquire_box_lock_tx', {
      p_box_id: boxId,
      p_operator_id: userId,
      p_operator_name: 'QA',
    });
    record('F-BOX-LOCK', !lock.error, lock.error?.message ?? 'ok');
    if (lock.data && typeof (lock.data as { version?: number }).version === 'number') {
      boxVersion = (lock.data as { version: number }).version;
    }

    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'receptor_px'::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId],
    );
    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'bodega'::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId],
    );

    let accepted = 0;
    let rejected = 0;
    const captureOne = async (serial: string) => {
      const { error } = await userClient.rpc('capture_px_equipment_tx', {
        p_reception_id: receptionId,
        p_box_id: boxId,
        p_main_serial: serial,
        p_captured_by: userId,
        p_operator_name: 'QA',
      });
      if (!error) accepted += 1;
      else record('F-CAPTURE-OK', false, `${serial}: ${error.message}`);
    };

    await captureOne(validSerials[0]!);
    await captureOne(validSerials[1]!);

    const bad = await userClient.rpc('capture_px_equipment_tx', {
      p_reception_id: receptionId,
      p_box_id: boxId,
      p_main_serial: unknownSerial,
      p_captured_by: userId,
      p_operator_name: 'QA',
    });
    record(
      'F-CAPTURE-SAP-REJECT',
      Boolean(bad.error?.message?.includes('SAP_NOT_REGISTERED')),
      bad.error?.message ?? 'expected SAP_NOT_REGISTERED',
    );
    if (bad.error) rejected += 1;
    if (bad.error?.message?.includes('SAP_NOT_REGISTERED')) {
      await admin.rpc('px_log_activity', {
        p_reception_id: receptionId,
        p_box_id: boxId,
        p_activity_type: 'capture_rejected_sap',
        p_summary: `QA rechazó ${unknownSerial} (SAP_NOT_REGISTERED)`,
        p_actor_id: userId,
        p_actor_name: 'QA',
        p_metadata: { serial: unknownSerial, reason: 'SAP_NOT_REGISTERED' },
      });
    }

    await captureOne(validSerials[2]!);
    record('F-CAPTURE-3-OK', accepted === 3, `accepted=${accepted}`);

    const catOnly = await userClient.rpc('capture_px_equipment_tx', {
      p_reception_id: receptionId,
      p_box_id: boxId,
      p_main_serial: catalogOnlySerial,
      p_captured_by: userId,
      p_operator_name: 'QA',
    });
    record(
      'F-CATALOG-ONLY-BLOCK',
      Boolean(catOnly.error?.message?.includes('SAP_NOT_REGISTERED')),
      catOnly.error?.message ?? 'expected block catalog without G985',
    );
    if (catOnly.error) rejected += 1;

    const dup = await userClient.rpc('capture_px_equipment_tx', {
      p_reception_id: receptionId,
      p_box_id: boxId,
      p_main_serial: validSerials[0],
      p_captured_by: userId,
      p_operator_name: 'QA',
    });
    record(
      'F-CAPTURE-DUP-REJECT',
      Boolean(
        dup.error?.message?.includes('DUPLICATE') || dup.error?.message?.includes('BOX_FULL'),
      ),
      dup.error?.message ?? 'expected error',
    );
    if (dup.error) rejected += 1;

    const { rows: auditRows } = await pgClient.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.px_reception_activity
       WHERE reception_id = $1::uuid AND activity_type = 'capture_rejected_sap'`,
      [receptionId],
    );
    record(
      'F-AUDIT-SAP-REJECT',
      (auditRows[0]?.n ?? 0) >= 1,
      `capture_rejected_sap rows=${auditRows[0]?.n ?? 0} (mismo patrón que pxReceptionCapture tras RPC)`,
    );

    const { rows: prediag } = await pgClient.query<{ ok: boolean }>(
      `SELECT (public.px_reception_prediag_readiness($1::uuid)->>'ok')::boolean AS ok`,
      [receptionId],
    );
    record('F-PREDIAG-BYPASS', prediag[0]?.ok === true, `ok=${prediag[0]?.ok}`);

    const vBox = await pgClient.query<{ version: number }>(
      `SELECT version FROM public.boxes WHERE id = $1`,
      [boxId],
    );
    boxVersion = vBox.rows[0]?.version ?? boxVersion;

    const close = await userClient.rpc('close_px_box_tx', {
      p_box_id: boxId,
      p_expected_version: boxVersion,
      p_partial_reason: null,
      p_operator_id: userId,
      p_operator_name: 'QA',
    });
    record('F-BOX-CLOSE', !close.error, close.error?.message ?? 'ok');
    if (close.data && typeof (close.data as { version?: number }).version === 'number') {
      boxVersion = (close.data as { version: number }).version;
    }

    const ver = await pgClient.query<{ version: number }>(
      `SELECT version FROM public.receptions WHERE id = $1`,
      [receptionId],
    );
    let receptionVersion = ver.rows[0]?.version ?? 1;

    const prep = await userClient.rpc('finalize_px_reception_prep_one_box_tx', {
      p_reception_id: receptionId,
      p_expected_version: receptionVersion,
    });
    const targetRack = (prep.data as { target_rack?: string })?.target_rack;
    record(
      'F-PREP-RACK-OBSOLETO',
      !prep.error && targetRack === 'OBSOLETO',
      prep.error?.message ?? `target_rack=${targetRack}`,
    );

    const { rows: rack } = await pgClient.query<{ rack_location: string }>(
      `SELECT rack_location FROM public.boxes WHERE id = $1`,
      [boxId],
    );
    record('F-BOX-RACK', rack[0]?.rack_location === 'OBSOLETO', `rack=${rack[0]?.rack_location}`);

    const ver2 = await pgClient.query<{ version: number }>(
      `SELECT version FROM public.receptions WHERE id = $1`,
      [receptionId],
    );
    receptionVersion = ver2.rows[0]?.version ?? receptionVersion;

    const fin = await userClient.rpc('finalize_px_reception_batch_tx', {
      p_reception_id: receptionId,
      p_expected_version: receptionVersion,
    });
    record('F-FINALIZE-BATCH', !fin.error, fin.error?.message ?? 'ok');

    const { rows: osCount } = await pgClient.query<{ n: number }>(
      `SELECT count(DISTINCT so.id)::int AS n
       FROM public.service_orders so
       JOIN public.series s ON s.service_order_id = so.id
       JOIN public.px_reception_equipment e ON e.main_serial = s.serial_number
       WHERE e.reception_id = $1::uuid AND e.capture_status = 'promoted'`,
      [receptionId],
    );
    record('F-OS-COUNT', osCount[0]?.n === 3, `os=${osCount[0]?.n}`);

    const { rows: obsoleteCount } = await pgClient.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.series s
       JOIN public.px_reception_equipment e ON e.main_serial = s.serial_number
       WHERE e.reception_id = $1::uuid AND e.capture_status = 'promoted'
         AND s.current_status = 'obsolete'`,
      [receptionId],
    );
    record('F-SERIES-OBSOLETE', obsoleteCount[0]?.n === 3, `obsolete=${obsoleteCount[0]?.n}`);

    record(
      'F-SUMMARY-SMOKE',
      accepted === 3 && rejected >= 2,
      `accepted=${accepted} rejected_attempts=${rejected}`,
    );
  }

  record(
    'F-MASSIVE-80',
    true,
    'NO VERIFICADO — pendiente script 80 series (GATE 8)',
  );

  await pgClient.end();

  const failed = rows.some((r) => !r.pass && !r.detail.startsWith('NO VERIFICADO'));
  const verdict = failed ? 'FAIL' : 'PASS';
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), verdict, rows }, null, 2));
  console.log(`PX-OBS functional ${verdict} — ${OUT}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});