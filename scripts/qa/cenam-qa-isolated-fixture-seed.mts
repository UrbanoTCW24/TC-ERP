/**
 * QA aislado — fixtures CENAM usando relaciones ERP reales (CAC tray + ventana PX).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withQaPg } from './lib/qa-pg.mts';

const YEAR = Number(process.env.REPORTING_CERT_YEAR ?? 2026);
const MONTH = Number(process.env.REPORTING_CERT_CENAM_MONTH ?? 12);
const LIMIT = Number(process.env.CENAM_QA_SEED_OS_LIMIT ?? 80);

async function main() {
  const classifiedAt = `${YEAR}-${String(MONTH).padStart(2, '0')}-20T12:00:00Z`;

  const summary = await withQaPg(async (client) => {
    const email = process.env.TC_ERP_QA_LOGIN_EMAIL?.trim() || 'lab-gate-visual-admin@isolated.test';
    const gg = await client.query<{ id: string }>(
      `SELECT id FROM public.hr_positions WHERE name = 'GERENTE GENERAL' LIMIT 1`,
    );
    const ggId = gg.rows[0]?.id;
    if (ggId) {
      await client.query(
        `UPDATE public.user_roles ur
         SET role_id = $2
         FROM auth.users u
         WHERE u.id = ur.user_id AND u.email = $1`,
        [email, ggId],
      );
    }

    const cacOs = await client.query<{ id: string }>(
      `SELECT so.id
       FROM public.service_orders so
       INNER JOIN public.receptions r ON r.id = so.reception_id
       WHERE r.source = 'cac'::public.reception_source
         AND so.os_label LIKE 'TC-%'
         AND EXISTS (
           SELECT 1 FROM public.series s
           WHERE s.service_order_id = so.id AND s.brand_id IS NOT NULL
         )
       ORDER BY so.created_at DESC
       LIMIT $1`,
      [LIMIT],
    );

    let upserted = 0;
    for (const row of cacOs.rows) {
      await client.query(`SELECT public.upsert_cac_tray_unit_from_os($1::uuid, NULL)`, [row.id]);
      upserted++;
    }

    const cacIds = cacOs.rows.map((r) => r.id);
    if (cacIds.length) {
      await client.query(
        `UPDATE public.cac_tray_units
         SET classified_at = $1::timestamptz, is_active = true
         WHERE service_order_id = ANY($2::uuid[])`,
        [classifiedAt, cacIds],
      );
    }

    const pxOs = await client.query<{ id: string }>(
      `SELECT so.id
       FROM public.service_orders so
       INNER JOIN public.receptions r ON r.id = so.reception_id
       WHERE r.source = 'px'::public.reception_source
         AND EXISTS (SELECT 1 FROM public.series s WHERE s.service_order_id = so.id)
       ORDER BY so.created_at DESC
       LIMIT $1`,
      [Math.min(40, LIMIT)],
    );
    const pxIds = pxOs.rows.map((r) => r.id);
    if (pxIds.length) {
      await client.query(
        `UPDATE public.service_orders
         SET created_at = $1::timestamptz
         WHERE id = ANY($2::uuid[])`,
        [classifiedAt, pxIds],
      );
    }

    const cnt = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.cac_tray_units
       WHERE is_active AND classified_at >= make_date($1::int, $2::int, 1)
         AND classified_at < (make_date($1::int, $2::int, 1) + interval '1 month')`,
      [YEAR, MONTH],
    );

    const pxInMonth = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n
       FROM public.service_orders so
       JOIN public.receptions r ON r.id = so.reception_id
       WHERE r.source = 'px'::public.reception_source
         AND so.created_at >= make_date($1::int, $2::int, 1)
         AND so.created_at < (make_date($1::int, $2::int, 1) + interval '1 month')`,
      [YEAR, MONTH],
    );

    const eligible = Number(cnt.rows[0]?.n ?? 0) + Number(pxInMonth.rows[0]?.n ?? 0);

    return {
      year: YEAR,
      month: MONTH,
      classifiedAt,
      cacUpsertAttempts: upserted,
      cacTrayInMonth: Number(cnt.rows[0]?.n ?? 0),
      pxOrdersInMonth: Number(pxInMonth.rows[0]?.n ?? 0),
      eligibleOsApprox: eligible,
      qaUserRoleId: ggId ?? null,
    };
  });

  const outRoot = process.env.CENAM_RECOVERY_OUT?.trim();
  if (outRoot) {
    mkdirSync(outRoot, { recursive: true });
    writeFileSync(join(outRoot, 'cenam-fixture-seed.json'), JSON.stringify(summary, null, 2));
  }
  console.log(JSON.stringify(summary));
  if (summary.eligibleOsApprox === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});