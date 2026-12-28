/**
 * Compara count_workshop_os_all_tabs (257 vs 321) en Postgres aislado.
 * Requiere: DATABASE_URL o SUPABASE_DB_URL (sin escribir credenciales en logs).
 *
 * Uso:
 *   $env:DATABASE_URL="postgresql://..."
 *   npx --yes tsx scripts/qa/workshop-migration-321-equivalence.mts
 */
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!dbUrl) {
  console.error('DATABASE_URL o SUPABASE_DB_URL requerido');
  process.exit(2);
}

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
const body321 = readFileSync(
  join(migrationsDir, '321_count_workshop_os_all_tabs_single_scan.sql'),
  'utf8',
);
const rollback257 = readFileSync(
  join(process.cwd(), 'supabase', 'rollbacks', '321_count_workshop_os_all_tabs_rollback.sql'),
  'utf8',
);

const TABS = [
  'diagnostico',
  'reparacion',
  'esperando_partes',
  'qc',
  'reacondicionado',
  'l3',
  'scraps',
  'listo',
] as const;

async function main() {
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const before = (
      await client.query<{ count_workshop_os_all_tabs: Record<string, number> }>(
        'SELECT public.count_workshop_os_all_tabs() AS count_workshop_os_all_tabs',
      )
    ).rows[0]!.count_workshop_os_all_tabs;

  await client.query(rollback257);
  const legacy = (
    await client.query<{ count_workshop_os_all_tabs: Record<string, number> }>(
      'SELECT public.count_workshop_os_all_tabs() AS count_workshop_os_all_tabs',
    )
  ).rows[0]!.count_workshop_os_all_tabs;

  await client.query(body321);
  const after = (
    await client.query<{ count_workshop_os_all_tabs: Record<string, number> }>(
      'SELECT public.count_workshop_os_all_tabs() AS count_workshop_os_all_tabs',
    )
  ).rows[0]!.count_workshop_os_all_tabs;

  const listoByStatus = (
    await client.query<{ c: number }>(
      "SELECT public.count_workshop_os_by_status('in_central_warehouse')::int AS c",
    )
  ).rows[0]!.c;

    let ok = true;
    for (const tab of TABS) {
      const a = Number(legacy[tab] ?? 0);
      const b = Number(after[tab] ?? 0);
      if (a !== b) {
        ok = false;
        console.log(JSON.stringify({ tab, legacy: a, migration321: b, match: false }));
      }
    }

  console.log(
    JSON.stringify({
      equivalence: ok ? 'PASS' : 'FAIL',
      listo_all_tabs: after.listo,
      listo_by_status_raw: listoByStatus,
      note: 'listo en all_tabs usa auditoría; count_workshop_os_by_status no es equivalente funcional',
    }),
  );

  const explain = await client.query(
    "EXPLAIN (ANALYZE, BUFFERS) SELECT public.count_workshop_os_all_tabs()",
  );
  console.log('# EXPLAIN ANALYZE (321 activo):');
  for (const row of explain.rows) {
    console.log(row['QUERY PLAN']);
  }

    process.exit(ok ? 0 : 1);
  } finally {
    await client.end();
  }
}

void main();