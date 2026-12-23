/**
 * Prueba sintética: evento de lote NO debe ocultar serie sin cac.series.classified
 */
import { Client } from 'pg';

const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const GAP_SQL = `
WITH classified AS (
  SELECT s.id AS series_id, s.serial_number, so.id AS os_id, so.reception_id, so.created_at
  FROM public.service_orders so
  JOIN public.series s ON s.service_order_id = so.id
    AND upper(trim(s.serial_number)) = upper(trim(so.main_serial))
  WHERE so.id = $1::uuid
),
os_event AS (
  SELECT aggregate_id::uuid AS os_id
  FROM public.domain_events
  WHERE event_type = 'equipment.classified' AND aggregate_type = 'service_order'
),
series_event AS (
  SELECT aggregate_id::uuid AS series_id
  FROM public.domain_events
  WHERE event_type = 'cac.series.classified' AND aggregate_type = 'series'
),
gaps AS (
  SELECT c.*, (oe.os_id IS NULL) AS missing_os_event, (se.series_id IS NULL) AS missing_series_event
  FROM classified c
  LEFT JOIN os_event oe ON oe.os_id = c.os_id
  LEFT JOIN series_event se ON se.series_id = c.series_id
  WHERE oe.os_id IS NULL OR se.series_id IS NULL
)
SELECT count(*)::text AS gap_rows,
       bool_or(missing_series_event) AS still_missing_series
FROM gaps;
`;

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();

  const os = await pg.query<{ id: string; main_serial: string; reception_id: string }>(
    `SELECT id, main_serial, reception_id FROM public.service_orders
     WHERE reception_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
  );
  if (!os.rows[0]) {
    console.log(JSON.stringify({ skip: true, reason: 'sin OS en aislado' }));
    await pg.end();
    return;
  }

  const { id: osId, main_serial: mainSerial, reception_id: receptionId } = os.rows[0];
  const ser = await pg.query<{ id: string }>(
    `SELECT id FROM public.series
     WHERE service_order_id = $1 AND upper(trim(serial_number)) = upper(trim($2)) LIMIT 1`,
    [osId, mainSerial],
  );
  const seriesId = ser.rows[0]?.id;
  if (!seriesId) {
    console.log(JSON.stringify({ skip: true, reason: 'sin serie principal para OS' }));
    await pg.end();
    return;
  }

  await pg.query(`DELETE FROM public.domain_events WHERE aggregate_id IN ($1, $2, $3::text)`, [
    seriesId,
    osId,
    receptionId,
  ]);

  await pg.query(
    `SELECT public.emit_domain_event(
      'equipment.classified', 'service_order', $1::text, '{}'::jsonb, 'qa-recon-synth', 'cac', 'qa'
    )`,
    [osId],
  );
  await pg.query(
    `SELECT public.emit_domain_event(
      'equipment.batch_classified', 'reception', $1::text, '{}'::jsonb, 'qa-recon-synth', 'cac', 'qa'
    )`,
    [receptionId],
  );
  await pg.query(
    `SELECT public.emit_domain_event(
      'cac.classify.batch_completed', 'reception', $1::text, '{}'::jsonb, 'qa-recon-synth', 'cac', 'qa'
    )`,
    [receptionId],
  );

  const check = await pg.query<{ gap_rows: string; still_missing_series: boolean }>(GAP_SQL, [osId]);

  console.log(
    JSON.stringify({
      osId,
      seriesId,
      receptionId,
      insertedBatchOnly: ['equipment.batch_classified', 'cac.classify.batch_completed'],
      gapRows: Number(check.rows[0]?.gap_rows ?? 0),
      stillFlagsMissingSeries: check.rows[0]?.still_missing_series === true,
      pass: Number(check.rows[0]?.gap_rows ?? 0) >= 1 && check.rows[0]?.still_missing_series === true,
    }),
  );

  await pg.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});