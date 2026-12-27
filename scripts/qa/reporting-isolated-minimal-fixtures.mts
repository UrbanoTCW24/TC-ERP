/**
 * Fixtures mínimos QA aislado para reportes bodega/despacho (sin tocar providers).
 */
import { withQaPg } from './lib/qa-pg.mts';

async function main() {
  const summary = await withQaPg(async (client) => {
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