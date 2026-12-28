/**
 * PX-OBS-001 GATE 8 — 70 válidas + 10 rechazadas SAP, varias cajas (aislado, RPC).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const SUPA_URL = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const OUT = join(process.cwd(), 'artifacts', 'px-obs-001-massive.json');

const VALID = 70;
const INVALID = 10;
const BOXES = 4;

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
      `Stack aislado no disponible en ${SUPA_URL} (${msg}). Docker + npm run supabase:isolated:reset`,
    );
  }
}

async function main() {
  await assertIsolatedStack();
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const stamp = Date.now();
  const { anon, service, email, password } = loadKeys();
  const auth = createClient(SUPA_URL, anon, { auth: { persistSession: false } });
  const admin = createClient(SUPA_URL, service, { auth: { persistSession: false } });
  const { data: session, error: signErr } = await auth.auth.signInWithPassword({ email, password });
  if (signErr || !session.session?.access_token || !session.user?.id) throw signErr ?? new Error('signIn');
  const userId = session.user.id;
  const userClient = createClient(SUPA_URL, anon, {
    global: { headers: { Authorization: `Bearer ${session.session.access_token}` } },
    auth: { persistSession: false },
  });
  const pgClient = new pg.Client({ connectionString: DB_URL });
  await pgClient.connect();

  const validSerials = Array.from({ length: VALID }, (_, i) =>
    `OBSM${String(i + 1).padStart(4, '0')}${String(stamp).slice(-5)}`,
  );
  const invalidSerials = Array.from({ length: INVALID }, (_, i) =>
    `OBSX${String(i + 1).padStart(4, '0')}${String(stamp).slice(-5)}`,
  );

  const jobId = randomUUID();
  await pgClient.query(
    `INSERT INTO public.sap_import_jobs (
      id, created_by, file_name, storage_path, status, stage
    ) VALUES ($1::uuid, $2::uuid, $3, $4, 'completed', 'completed')`,
    [jobId, userId, `qa-px-obs-massive-${stamp}.xlsx`, `qa/px-obs/massive-${stamp}.xlsx`],
  );
  for (const serial of validSerials) {
    const norm = (
      await pgClient.query<{ n: string }>(`SELECT public.normalize_equipment_serial($1) AS n`, [serial])
    ).rows[0]?.n;
    if (!norm) throw new Error(`normalize ${serial}`);
    await pgClient.query(
      `INSERT INTO public.sap_g985_serial_inventory (serial_normalized, material, valuation, snapshot_job_id)
       VALUES ($1, 'MAT-G985', 'VAL-G985', $2::uuid)
       ON CONFLICT (serial_normalized) DO UPDATE SET snapshot_job_id = EXCLUDED.snapshot_job_id`,
      [norm, jobId],
    );
  }
  record('M-G985-INVENTORY', true, `${VALID} series en inventario publicado`);

  const { data: start, error: startErr } = await userClient.rpc('join_or_start_px_reception_tx', {
    p_sap_document: `SAP-OBS-M${stamp}`,
    p_carrier: 'QA',
    p_notes: 'PX-OBS massive',
    p_expected_units_sap: VALID + INVALID,
    p_operator_id: userId,
    p_operator_name: 'QA',
  });
  const receptionId = (start as { reception_id?: string })?.reception_id;
  record('M-RECEPTION', !startErr && Boolean(receptionId), startErr?.message ?? String(receptionId));

  if (!receptionId) {
    await pgClient.end();
    process.exit(1);
  }

  await userClient.rpc('set_px_reception_destination_tx', {
    p_reception_id: receptionId,
    p_inventory_destination: 'OBSOLETE',
  });

  await pgClient.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'receptor_px'::public.app_role)
     ON CONFLICT (user_id, role) DO NOTHING`,
    [userId],
  );

  const perBox = Math.ceil(VALID / BOXES);
  const boxIds: string[] = [];
  for (let b = 0; b < BOXES; b += 1) {
    const boxId = randomUUID();
    const code = `CAJA-M${stamp}-${b + 1}`;
    const cap = Math.min(perBox, VALID - b * perBox);
    if (cap <= 0) break;
    await pgClient.query(
      `INSERT INTO public.boxes (
        id, reception_id, box_code, capacity, declared_quantity, declared_quantity_original,
        status, rack_location, version
      ) VALUES ($1::uuid, $2::uuid, $3, $4, $4, $4, 'en_captura', 'PX_CAPTURA', 1)`,
      [boxId, receptionId, code, cap],
    );
    boxIds.push(boxId);
    const lock = await userClient.rpc('acquire_box_lock_tx', {
      p_box_id: boxId,
      p_operator_id: userId,
      p_operator_name: 'QA',
    });
    if (lock.error) {
      record('M-BOX-LOCK', false, lock.error.message);
      process.exit(1);
    }
    if (b === 0) {
      let rejected = 0;
      for (const serial of invalidSerials) {
        const bad = await userClient.rpc('capture_px_equipment_tx', {
          p_reception_id: receptionId,
          p_box_id: boxId,
          p_main_serial: serial,
          p_captured_by: userId,
          p_operator_name: 'QA',
        });
        if (bad.error?.message?.includes('SAP_NOT_REGISTERED')) rejected += 1;
      }
      record('M-SAP-REJECT-10', rejected === INVALID, `rejected=${rejected}`);
    }
    const slice = validSerials.slice(b * perBox, b * perBox + cap);
    for (const serial of slice) {
      const { error } = await userClient.rpc('capture_px_equipment_tx', {
        p_reception_id: receptionId,
        p_box_id: boxId,
        p_main_serial: serial,
        p_captured_by: userId,
        p_operator_name: 'QA',
      });
      if (error) record('M-CAPTURE', false, `${serial}: ${error.message}`);
    }
    const ver = await pgClient.query<{ version: number }>(`SELECT version FROM public.boxes WHERE id = $1`, [
      boxId,
    ]);
    await userClient.rpc('close_px_box_tx', {
      p_box_id: boxId,
      p_expected_version: ver.rows[0]?.version ?? 1,
      p_operator_id: userId,
      p_operator_name: 'QA',
    });
  }

  let receptionVersion = (
    await pgClient.query<{ version: number }>(`SELECT version FROM public.receptions WHERE id = $1`, [
      receptionId,
    ])
  ).rows[0]?.version ?? 1;

  for (let step = 0; step < BOXES + 2; step += 1) {
    const prep = await userClient.rpc('finalize_px_reception_prep_one_box_tx', {
      p_reception_id: receptionId,
      p_expected_version: receptionVersion,
    });
    if (prep.error && !prep.error.message.includes('prepared')) {
      record('M-PREP', false, prep.error.message);
      break;
    }
    receptionVersion = (
      await pgClient.query<{ version: number }>(`SELECT version FROM public.receptions WHERE id = $1`, [
        receptionId,
      ])
    ).rows[0]?.version ?? receptionVersion;
    if ((prep.data as { phase?: string })?.phase === 'prepared') break;
  }

  let phase = 'promoting';
  for (let i = 0; i < 20 && phase !== 'done'; i += 1) {
    receptionVersion = (
      await pgClient.query<{ version: number }>(`SELECT version FROM public.receptions WHERE id = $1`, [
        receptionId,
      ])
    ).rows[0]?.version ?? receptionVersion;
    const fin = await userClient.rpc('finalize_px_reception_batch_tx', {
      p_reception_id: receptionId,
      p_expected_version: receptionVersion,
    });
    if (fin.error) {
      record('M-FINALIZE', false, fin.error.message);
      break;
    }
    phase = String((fin.data as { phase?: string })?.phase ?? 'done');
  }
  record('M-FINALIZE-DONE', phase === 'done', `phase=${phase}`);

  const { rows: counts } = await pgClient.query<{
    os: number;
    obsolete: number;
    prediag: number;
    central: number;
    workshop: number;
  }>(
    `SELECT
      (SELECT count(DISTINCT so.id)::int FROM public.service_orders so
       JOIN public.px_reception_equipment e ON e.promoted_service_order_id = so.id
       WHERE e.reception_id = $1::uuid AND e.capture_status = 'promoted') AS os,
      (SELECT count(*)::int FROM public.series s
       JOIN public.px_reception_equipment e ON e.main_serial = s.serial_number
       WHERE e.reception_id = $1::uuid AND e.capture_status = 'promoted' AND s.current_status = 'obsolete') AS obsolete,
      (SELECT count(*)::int FROM public.px_equipment_prediagnosticos p
       JOIN public.px_reception_equipment e ON e.id = p.equipment_id
       WHERE e.reception_id = $1::uuid) AS prediag,
      (SELECT count(*)::int FROM public.series s
       JOIN public.px_reception_equipment e ON e.main_serial = s.serial_number
       WHERE e.reception_id = $1::uuid AND s.current_status = 'in_central_warehouse') AS central,
      (SELECT count(*)::int FROM public.series s
       JOIN public.px_reception_equipment e ON e.main_serial = s.serial_number
       WHERE e.reception_id = $1::uuid AND s.current_status IN ('in_workshop','in_qc','in_validation')) AS workshop`,
    [receptionId],
  );
  const c = counts[0];
  record('M-OS-70', c?.os === VALID, `os=${c?.os}`);
  record('M-OBSOLETE-70', c?.obsolete === VALID, `obsolete=${c?.obsolete}`);
  record('M-NO-PREDIAG', c?.prediag === 0, `prediag=${c?.prediag}`);
  record('M-NO-CENTRAL', c?.central === 0, `central=${c?.central}`);
  record('M-NO-WORKSHOP', c?.workshop === 0, `workshop_series=${c?.workshop}`);

  await pgClient.end();
  const failed = rows.some((r) => !r.pass);
  writeFileSync(
    OUT,
    JSON.stringify({ at: new Date().toISOString(), receptionId, verdict: failed ? 'FAIL' : 'PASS', rows }, null, 2),
  );
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});