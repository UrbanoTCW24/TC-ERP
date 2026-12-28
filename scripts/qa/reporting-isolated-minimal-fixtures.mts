/**
 * Fixtures mínimos QA aislado para reportes bodega/despacho (sin tocar providers).
 */
import { withQaPg } from './lib/qa-pg';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog';

const FIXTURE_RECEPTION_ID = 'a1000000-0000-4000-8000-000000009001';
const FIXTURE_OS_ID = 'a1000000-0000-4000-8000-000000009002';
const FIXTURE_SERIES_ID = 'a1000000-0000-4000-8000-000000009003';
const QA_REPORT_CLASSIFIED_AT = '2026-12-15T10:00:00Z';
const QA_REPORT_RECEPTION_AT = '2026-12-10T12:00:00Z';
const QA_REPORT_SERIAL = 'QA-RPT-CAC-001';

async function seedCacPrediagReportingChain(client: import('pg').Client) {
  await ensureMinimalCatalog(client);

  await client.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version, created_at)
     VALUES ($1, 'QA-GUIA-REPORT-CAC', 'CLASIFICADA', 'cac', 1, $2::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       source = 'cac',
       status = 'CLASIFICADA',
       created_at = EXCLUDED.created_at`,
    [FIXTURE_RECEPTION_ID, QA_REPORT_RECEPTION_AT],
  );

  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id, created_at)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5, $6::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       model_id = EXCLUDED.model_id,
       brand_id = EXCLUDED.brand_id`,
    [FIXTURE_OS_ID, FIXTURE_RECEPTION_ID, QA_REPORT_SERIAL, QA_MODEL_ID, QA_BRAND_ID, QA_REPORT_RECEPTION_AT],
  );

  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, $3, 'RECEPCIONADO_BODEGA_GENERAL', $4, $5)
     ON CONFLICT (id) DO UPDATE SET
       brand_id = EXCLUDED.brand_id,
       model_id = EXCLUDED.model_id,
       service_order_id = EXCLUDED.service_order_id,
       current_status = EXCLUDED.current_status`,
    [FIXTURE_SERIES_ID, QA_REPORT_SERIAL, FIXTURE_OS_ID, QA_BRAND_ID, QA_MODEL_ID],
  );

  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'A', '{}'::jsonb, '{}'::jsonb, 'reparado', 'QA reporting fixture prediag')
     ON CONFLICT (service_order_id) DO UPDATE SET
       dictamen = EXCLUDED.dictamen,
       observaciones = EXCLUDED.observaciones`,
    [FIXTURE_OS_ID],
  );

  await client.query(`SELECT public.upsert_cac_tray_unit_from_os($1::uuid, 'qa-reporting-fixture')`, [
    FIXTURE_OS_ID,
  ]);

  await client.query(
    `UPDATE public.cac_tray_units
     SET classified_at = $2::timestamptz,
         unit_status = 'en_clasificacion',
         unit_status_label = 'Clasificado QA',
         is_active = true
     WHERE service_order_id = $1`,
    [FIXTURE_OS_ID, QA_REPORT_CLASSIFIED_AT],
  );

  return { receptionId: FIXTURE_RECEPTION_ID, serviceOrderId: FIXTURE_OS_ID };
}

async function main() {
  const summary = await withQaPg(async (client) => {
    const cacChain = await seedCacPrediagReportingChain(client);
    await client.query(
      `UPDATE public.cac_tray_units
       SET unit_status = 'en_clasificacion',
           unit_status_label = 'Clasificado QA',
           is_active = true
       WHERE classified_at >= '2026-12-01'::timestamptz`,
    );

    const acc = await client.query<{ id: string }>(
      `INSERT INTO public.accessories (name, sku, qty_new, qty_recovered)
       VALUES ('Fixture QA Cable HDMI', 'QA-HDMI-01', 5, 2)
       ON CONFLICT DO NOTHING
       RETURNING id`,
    );
    let accId = acc.rows[0]?.id;
    if (!accId) {
      const ex = await client.query<{ id: string }>(
        `SELECT id FROM public.accessories WHERE sku = 'QA-HDMI-01' LIMIT 1`,
      );
      accId = ex.rows[0]?.id;
    }

    if (accId) {
      await client.query(
        `INSERT INTO public.accessory_movements (accessory_id, movement_type, condition, quantity, notes, created_at)
         VALUES ($1, 'OUT', 'NEW', 1, 'QA reporting fixture', '2026-12-15T10:00:00Z')
         ON CONFLICT DO NOTHING`,
        [accId],
      );
    }

    const batch = await client.query<{ id: string; batch_number: string }>(
      `INSERT INTO public.dispatch_batches (batch_number, status, created_at)
       VALUES ('QA-LOT-2026-12', 'CERRADO', '2026-12-18T12:00:00Z')
       ON CONFLICT (batch_number) DO UPDATE SET status = EXCLUDED.status
       RETURNING id, batch_number`,
    );

    await client.query(
      `UPDATE public.service_orders so
       SET ingress_kind = 'garantia',
           warranty_profile = 'bueno',
           warranty_basis_dispatch_at = '2026-11-10T00:00:00Z',
           reentry_count = GREATEST(reentry_count, 2),
           created_at = '2026-12-10T12:00:00Z'
       WHERE so.id = (
         SELECT id FROM public.service_orders
         WHERE os_label LIKE 'TC-%'
         ORDER BY created_at DESC LIMIT 1
       )`,
    );

    return {
      ...cacChain,
      cacTrayStatusPatched: true,
      accessoryId: accId ?? null,
      dispatchBatch: batch.rows[0]?.batch_number ?? 'QA-LOT-2026-12',
      warrantyReentryPatched: true,
    };
  });
  console.log(JSON.stringify(summary));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});