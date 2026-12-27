/**
 * CENAM ETL en Postgres efímero (BioTime) — sin Docker/PostgREST.
 * Aplica migraciones del repo hasta 244, ejecuta refresh + valida snapshot JSON.
 *
 * RUN: CENAM_EPHEMERAL_CERT=1 npx tsx scripts/qa/cenam-reporting-qa-certify.mts
 */
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { startEphemeralPostgres } from '../../src/modules/recepcion/server/classifyEphemeralPostgres';

const OP_USER = 'a0000000-0000-4000-8000-000000000001';
const REPO = process.cwd();

async function applyMigrations(client: Client, throughPrefix = '244_') {
  const dir = join(REPO, 'supabase', 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files) {
    const sql = readFileSync(join(dir, f), 'utf8');
    await client.query(sql);
    if (f.startsWith(throughPrefix)) break;
  }
}

async function setupAuthStub(client: Client) {
  await client.query(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
    $$;
  `);
}

export async function runCenamEphemeralCert(outDir: string) {
  const pg = await startEphemeralPostgres('C:\\tmp\\tc-erp-cenam-etl-');
  const client = pg.client;
  const year = 2026;
  const month = 6;
  const country = 'GT';

  try {
    await setupAuthStub(client);
    await applyMigrations(client, '244_');
    await client.query(`SELECT set_config('app.user_id', $1, false)`, [OP_USER]);

    const refresh1 = await client.query(`SELECT public.refresh_cenam_report_snapshot($1,$2,$3) AS j`, [
      year,
      country,
      month,
    ]);
    const refresh2 = await client.query(`SELECT public.refresh_cenam_report_snapshot($1,$2,$3) AS j`, [
      year,
      country,
      month,
    ]);

    const snap = await client.query(
      `SELECT ingresos, entregado, irreparables, matrix, refresh_ms FROM public.cenam_report_snapshot
       WHERE report_year=$1 AND report_country=$2 AND report_month=$3`,
      [year, country, month],
    );
    if (!snap.rows.length) throw new Error('Snapshot no persistido tras refresh');

    const matrix = snap.rows[0].matrix as unknown[];
    const ingresos = snap.rows[0].ingresos as unknown[];
    const matrixLen = Array.isArray(matrix) ? matrix.length : 0;
    const ingresosLen = Array.isArray(ingresos) ? ingresos.length : 0;

    mkdirSync(outDir, { recursive: true });
    const summary = {
      status: matrixLen > 0 || ingresosLen > 0 ? 'PASS_QA_FIXTURES' : 'EMPTY_NO_ELIGIBLE_DATA',
      mode: 'ephemeral-postgres',
      matrixRows: matrixLen,
      ingresosRows: ingresosLen,
      refresh_ms: snap.rows[0].refresh_ms,
      idempotentRefresh: JSON.stringify(refresh1.rows[0]?.j) === JSON.stringify(refresh2.rows[0]?.j),
      note: 'ETL SQL validado; export XLSX requiere PostgREST o isolated con login.',
    };
    writeFileSync(join(outDir, 'cenam-ephemeral-etl.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary));
    if (summary.status === 'EMPTY_NO_ELIGIBLE_DATA') process.exit(1);
  } finally {
    pg.stop();
  }
}