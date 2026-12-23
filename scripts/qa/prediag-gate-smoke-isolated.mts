/**
 * Smoke PX + CAC prediag gates — solo DB aislada 54332.
 */
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.js';

const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

type StepResult = { name: string; pass: boolean; detail: string };

async function expectFailure(client: Client, sql: string, params: unknown[]): Promise<{ pass: boolean; msg: string }> {
  try {
    await client.query(sql, params);
    return { pass: false, msg: 'No bloqueó' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { pass: /PREDIAG_REQUIRED(_CAC)?/i.test(msg), msg };
  }
}

async function main() {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  const results: StepResult[] = [];

  const receptionId = randomUUID();
  const boxId = randomUUID();
  const eq1 = randomUUID();
  const eq2 = randomUUID();
  await ensureMinimalCatalog(client);
  const brandId = QA_BRAND_ID;
  const modelId = QA_MODEL_ID;

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO public.receptions (id, guide_number, status, source, version)
       VALUES ($1, $2, 'EN_PROCESO', 'px', 1)`,
      [receptionId, `QA-PREDIAG-${Date.now()}`],
    );
    await client.query(
      `INSERT INTO public.boxes (id, reception_id, box_code, status, rack_location, declared_quantity, capacity)
       VALUES ($1, $2, $3, 'closed', 'PX_CAPTURA', 2, 2)`,
      [boxId, receptionId, `QA-BOX-${Date.now()}`],
    );
    await client.query(
      `INSERT INTO public.px_reception_equipment
         (id, reception_id, box_id, main_serial, capture_status, brand_id, model_id)
       VALUES
         ($1, $3, $4, 'QA-PX-S1', 'active', $5, $6),
         ($2, $3, $4, 'QA-PX-S2', 'active', $5, $6)`,
      [eq1, eq2, receptionId, boxId, brandId, modelId],
    );
    await client.query(
      `INSERT INTO public.px_equipment_prediagnosticos
         (equipment_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
       VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'smoke px eq1')`,
      [eq1],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }

  const pxBlocked = await expectFailure(
    client,
    `UPDATE public.boxes SET rack_location = 'BODEGA_CENTRAL' WHERE id = $1`,
    [boxId],
  );
  results.push({
    name: 'PX prep BODEGA sin prediag eq2',
    pass: pxBlocked.pass,
    detail: pxBlocked.pass ? 'Trigger PREDIAG_REQUIRED' : pxBlocked.msg,
  });

  const rackBefore = await client.query<{ rack: string }>(
    `SELECT rack_location AS rack FROM public.boxes WHERE id = $1`,
    [boxId],
  );
  results.push({
    name: 'PX caja sin cambio de estado tras bloqueo',
    pass: rackBefore.rows[0]?.rack !== 'BODEGA_CENTRAL',
    detail: `rack=${rackBefore.rows[0]?.rack ?? '?'}`,
  });

  await client.query(
    `INSERT INTO public.px_equipment_prediagnosticos
       (equipment_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'A', '{}'::jsonb, '{}'::jsonb, 'reparado', 'smoke px eq2')`,
    [eq2],
  );

  let pxAllowed = false;
  try {
    await client.query(`UPDATE public.boxes SET rack_location = 'BODEGA_CENTRAL' WHERE id = $1`, [boxId]);
    const { rows } = await client.query<{ rack: string }>(
      `SELECT rack_location AS rack FROM public.boxes WHERE id = $1`,
      [boxId],
    );
    pxAllowed = rows[0]?.rack === 'BODEGA_CENTRAL';
  } catch {
    pxAllowed = false;
  }
  results.push({
    name: 'PX prep BODEGA con ambos prediag',
    pass: pxAllowed,
    detail: pxAllowed ? 'rack_location=BODEGA_CENTRAL' : 'Update falló',
  });

  const cacReceptionId = randomUUID();
  const osId = randomUUID();
  const osIdStale = randomUUID();
  const seriesId = randomUUID();
  const seriesSn = `QA-CAC-${Date.now()}`;
  await client.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [cacReceptionId, `QA-CAC-GATE-${Date.now()}`],
  );
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [osId, cacReceptionId, seriesSn, modelId, brandId],
  );
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [osIdStale, cacReceptionId, `STALE-${Date.now()}`, modelId, brandId],
  );
  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, $3, 'RECEPCIONADO_BODEGA_GENERAL', $4, $5)`,
    [seriesId, seriesSn, osId, brandId, modelId],
  );

  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', '[BACKFILL] no cuenta como operador')`,
    [osId],
  );
  const cacIncomplete = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse', current_box_id = NULL WHERE id = $1`,
    [seriesId],
  );
  results.push({
    name: 'CAC ingreso Central prediag backfill (no operador)',
    pass: cacIncomplete.pass,
    detail: cacIncomplete.msg.slice(0, 120),
  });

  await client.query(`DELETE FROM public.prediagnosticos WHERE service_order_id = $1`, [osId]);
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'prediag OS anterior (no aplica)')`,
    [osIdStale],
  );

  const boxIdCac = randomUUID();
  await client.query(
    `INSERT INTO public.boxes (id, reception_id, box_code, status, rack_location, declared_quantity, capacity)
     VALUES ($1, $2, $3, 'closed', 'CAC_QA', 1, 1)`,
    [boxIdCac, cacReceptionId, `QA-CAC-BOX-${Date.now()}`],
  );
  await client.query(`UPDATE public.series SET current_box_id = $1 WHERE id = $2`, [boxIdCac, seriesId]);
  const beforeGeneral = await client.query<{ st: string; box: string | null }>(
    `SELECT current_status::text AS st, current_box_id::text AS box FROM public.series WHERE id = $1`,
    [seriesId],
  );
  const cacBlockedCentral = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse', current_box_id = NULL WHERE id = $1`,
    [seriesId],
  );
  const afterGeneral = await client.query<{ st: string; box: string | null }>(
    `SELECT current_status::text AS st, current_box_id::text AS box FROM public.series WHERE id = $1`,
    [seriesId],
  );
  results.push({
    name: 'CAC ingreso Central (desde General) sin prediag OS vigente',
    pass: cacBlockedCentral.pass,
    detail: cacBlockedCentral.pass ? 'Trigger PREDIAG_REQUIRED_CAC' : cacBlockedCentral.msg,
  });
  results.push({
    name: 'CAC bloqueo desde General conserva estado y ubicación',
    pass:
      afterGeneral.rows[0]?.st === beforeGeneral.rows[0]?.st &&
      afterGeneral.rows[0]?.box === beforeGeneral.rows[0]?.box,
    detail: `antes=${beforeGeneral.rows[0]?.st}/${beforeGeneral.rows[0]?.box} después=${afterGeneral.rows[0]?.st}/${afterGeneral.rows[0]?.box}`,
  });

  const seriesPendiente = randomUUID();
  const snPendiente = `QA-PEND-${Date.now()}`;
  const osPendiente = randomUUID();
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [osPendiente, cacReceptionId, snPendiente, modelId, brandId],
  );
  const boxPendiente = randomUUID();
  await client.query(
    `INSERT INTO public.boxes (id, reception_id, box_code, status, rack_location, declared_quantity, capacity)
     VALUES ($1, $2, $3, 'closed', 'CAC_PEND', 1, 1)`,
    [boxPendiente, cacReceptionId, `QA-PEND-BOX-${Date.now()}`],
  );
  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, current_box_id, brand_id, model_id)
     VALUES ($1, $2, $3, 'RECEPCIONADO_BODEGA_GENERAL', $4, $5, $6)`,
    [seriesPendiente, snPendiente, osPendiente, boxPendiente, brandId, modelId],
  );
  const beforePendiente = await client.query<{ st: string; box: string | null }>(
    `SELECT current_status::text AS st, current_box_id::text AS box FROM public.series WHERE id = $1`,
    [seriesPendiente],
  );
  const cacBlockedPendiente = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`,
    [seriesPendiente],
  );
  const afterPendiente = await client.query<{ st: string; box: string | null }>(
    `SELECT current_status::text AS st, current_box_id::text AS box FROM public.series WHERE id = $1`,
    [seriesPendiente],
  );
  results.push({
    name: 'CAC ingreso Central (desde RECEPCIONADO_BODEGA_GENERAL) sin prediag',
    pass: cacBlockedPendiente.pass,
    detail: cacBlockedPendiente.msg.slice(0, 120),
  });
  results.push({
    name: 'CAC bloqueo desde recepción CAC conserva estado y ubicación',
    pass:
      afterPendiente.rows[0]?.st === beforePendiente.rows[0]?.st &&
      afterPendiente.rows[0]?.box === beforePendiente.rows[0]?.box,
    detail: `antes=${beforePendiente.rows[0]?.st} después=${afterPendiente.rows[0]?.st}`,
  });

  const seriesIdValidation = randomUUID();
  const seriesSnValidation = `QA-VAL-${Date.now()}`;
  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, $3, 'in_validation', $4, $5)`,
    [seriesIdValidation, seriesSnValidation, osId, brandId, modelId],
  );
  let qcListoWithoutPrediag = false;
  try {
    await client.query(`UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`, [
      seriesIdValidation,
    ]);
    const { rows: valRows } = await client.query<{ st: string }>(
      `SELECT current_status::text AS st FROM public.series WHERE id = $1`,
      [seriesIdValidation],
    );
    qcListoWithoutPrediag = valRows[0]?.st === 'in_central_warehouse';
  } catch {
    qcListoWithoutPrediag = false;
  }
  results.push({
    name: 'QC listo (in_validation → central) sin prediag permitido',
    pass: qcListoWithoutPrediag,
    detail: qcListoWithoutPrediag
      ? 'Sin PREDIAG_REQUIRED_CAC (306)'
      : 'Debe permitir salida QC sin prediag operador',
  });

  let qcThenPhysicalBlocked = false;
  try {
    await client.query(
      `UPDATE public.series SET current_status = 'RECEPCIONADO_BODEGA_GENERAL' WHERE id = $1`,
      [seriesIdValidation],
    );
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`,
      [seriesIdValidation],
    );
  } catch (e) {
    qcThenPhysicalBlocked = /PREDIAG_REQUIRED_CAC/i.test(e instanceof Error ? e.message : String(e));
  }
  const afterQcRoute = await client.query<{ st: string }>(
    `SELECT current_status::text AS st FROM public.series WHERE id = $1`,
    [seriesIdValidation],
  );
  results.push({
    name: 'Tras QC listo, reingreso pendiente→Central exige prediag (no bypass por estado compartido)',
    pass: qcThenPhysicalBlocked && afterQcRoute.rows[0]?.st === 'RECEPCIONADO_BODEGA_GENERAL',
    detail: qcThenPhysicalBlocked
      ? 'Bloqueado en ingreso físico'
      : `estado=${afterQcRoute.rows[0]?.st ?? '?'}`,
  });

  await client.query(`DELETE FROM public.prediagnosticos WHERE service_order_id = $1`, [osIdStale]);
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'smoke cac operador vigente')`,
    [osId],
  );

  let cacAllowed = false;
  try {
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`,
      [seriesId],
    );
    const { rows } = await client.query<{ st: string }>(
      `SELECT current_status::text AS st FROM public.series WHERE id = $1`,
      [seriesId],
    );
    cacAllowed = rows[0]?.st === 'in_central_warehouse';
  } catch {
    cacAllowed = false;
  }
  results.push({
    name: 'CAC ingreso Central con prediag OS vigente',
    pass: cacAllowed,
    detail: cacAllowed ? 'in_central_warehouse' : 'Update falló',
  });

  const readiness = await client.query<{ missing: number }>(
    `SELECT (public.px_reception_prediag_readiness($1)->>'missing_count')::int AS missing`,
    [receptionId],
  );
  results.push({
    name: 'RPC px_reception_prediag_readiness tras completar',
    pass: readiness.rows[0]?.missing === 0,
    detail: `missing_count=${readiness.rows[0]?.missing ?? '?'}`,
  });

  const seriesMixA = `QA-MIX-A-${Date.now()}`;
  const seriesMixB = `QA-MIX-B-${Date.now()}`;
  const osOk = randomUUID();
  const osBad = randomUUID();
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5), ($6, $2, $7, 'INGRESADO', $4, $5)`,
    [osOk, cacReceptionId, seriesMixA, modelId, brandId, osBad, seriesMixB],
  );
  await client.query(
    `INSERT INTO public.series (serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, 'RECEPCIONADO_BODEGA_GENERAL', $3, $4),
            ($5, $6, 'RECEPCIONADO_BODEGA_GENERAL', $3, $4)`,
    [seriesMixA, osOk, brandId, modelId, seriesMixB, osBad],
  );
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'A', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'mix ok')`,
    [osOk],
  );

  let mixBlocked = false;
  let mixMsg = '';
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE serial_number = $1`,
      [seriesMixA],
    );
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE serial_number = $1`,
      [seriesMixB],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    mixMsg = e instanceof Error ? e.message : String(e);
    mixBlocked = /PREDIAG_REQUIRED_CAC/i.test(mixMsg);
  }
  const stA = await client.query<{ st: string }>(
    `SELECT current_status::text AS st FROM public.series WHERE serial_number = $1`,
    [seriesMixA],
  );
  const stB = await client.query<{ st: string }>(
    `SELECT current_status::text AS st FROM public.series WHERE serial_number = $1`,
    [seriesMixB],
  );
  results.push({
    name: 'CAC lote mixto: segunda serie sin prediag revierte TX',
    pass: mixBlocked && stA.rows[0]?.st !== 'in_central_warehouse' && stB.rows[0]?.st !== 'in_central_warehouse',
    detail: mixBlocked ? mixMsg.slice(0, 100) : 'No bloqueó mixto',
  });

  const triggerDef = await client.query<{ def: string }>(
    `SELECT pg_get_functiondef(p.oid) AS def
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'trg_series_cac_ingreso_requires_prediag'`,
  );
  const triggerBody = triggerDef.rows[0]?.def ?? '';
  results.push({
    name: 'Trigger 306 activo (sin in_validation en guard CAC)',
    pass: !triggerBody.includes('in_validation'),
    detail: triggerBody.includes('in_validation') ? 'Aún incluye in_validation' : 'OK — solo recepción CAC',
  });

  await client.end();

  const allPass = results.every((r) => r.pass);
  let sha = process.env.QA_CANDIDATE_SHA;
  if (!sha) {
    try {
      sha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
    } catch {
      sha = 'local';
    }
  }
  const out = { pass: allPass, sha, results, dbUrl };
  console.log(JSON.stringify(out, null, 2));
  if (!allPass) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});