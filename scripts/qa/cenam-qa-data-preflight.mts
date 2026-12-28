/**
 * Detecta meses con actividad CENAM (cac_tray_units) en QA aislado.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withQaPg } from './lib/qa-pg';

async function main() {
  const year = Number(process.env.REPORTING_CERT_YEAR ?? 2026);

  const data = await withQaPg(async (client) => {
    const res = await client.query<{ classified_at: string | Date }>(
      `SELECT classified_at FROM public.cac_tray_units
       WHERE is_active = true AND service_order_id IS NOT NULL
         AND classified_at >= make_date($1::int, 1, 1)
         AND classified_at < make_date($1::int + 1, 1, 1)
       LIMIT 5000`,
      [year],
    );
    return res.rows;
  });

  const byMonth = new Map<number, number>();
  for (const row of data ?? []) {
    const at =
      row.classified_at instanceof Date
        ? row.classified_at.toISOString()
        : String(row.classified_at ?? '');
    const m = Number(at.slice(5, 7));
    if (m >= 1 && m <= 12) byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
  }

  const ranked = [...byMonth.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([month, units]) => ({ month, cacUnits: units }));

  const recommended = ranked[0]?.month ?? Number(process.env.REPORTING_CERT_CENAM_MONTH ?? 6);

  const summary = {
    year,
    totalRowsSampled: data.length,
    months: ranked,
    recommendedCenamMonth: recommended,
    hint: ranked.length
      ? `Usar REPORTING_CERT_CENAM_MONTH=${recommended}`
      : 'Sin cac_tray_units en el año; requiere seed operativo o mes distinto',
  };

  const outRoot = process.env.CENAM_RECOVERY_OUT?.trim();
  if (outRoot) {
    mkdirSync(outRoot, { recursive: true });
    writeFileSync(join(outRoot, 'cenam-data-preflight.json'), JSON.stringify(summary, null, 2));
  }

  console.log(JSON.stringify(summary));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});