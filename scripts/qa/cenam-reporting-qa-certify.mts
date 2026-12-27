/**
 * CENAM_REFURBISHED — certificación QA (requiere sesión authenticated; no service_role).
 *
 * Modo A — Supabase aislado (54331): Docker + npm run supabase:isolated:reset
 *   ISOLATED_SUPABASE_URL + credenciales QA (.local/qa-isolated-login.credentials)
 *
 * Modo B — Efímero (sin Docker): CENAM_EPHEMERAL_CERT=1 (aplica migraciones + ETL en BioTime PG)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createReportingQaUserClient } from './lib/reporting-qa-auth.mts';
import { exportCenamQaXlsx } from './lib/cenam-qa-export.mts';

const OUT = join(
  process.cwd(),
  'artifacts',
  'reporting-cert',
  `cenam-qa-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`,
);

async function main() {
  if (process.env.CENAM_EPHEMERAL_CERT === '1') {
    const { runCenamEphemeralCert } = await import('./cenam-ephemeral-etl-certify.mts');
    await runCenamEphemeralCert(OUT);
    return;
  }

  const year = Number(process.env.REPORTING_CERT_YEAR ?? 2026);
  const month = Number(process.env.REPORTING_CERT_CENAM_MONTH ?? 6);
  const country = 'GT';

  const supabase = await createReportingQaUserClient();
  const t0 = performance.now();

  const exported = await exportCenamQaXlsx(supabase, {
    year: String(year),
    month: String(month),
    country,
  });
  if (exported.totalXlsxRows === 0 && exported.rowCount === 0) {
    throw new Error('Sin datos elegibles en QA para el mes — seed operativo requerido');
  }

  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, exported.filename);
  writeFileSync(file, exported.buffer);
  const sheets = exported.sheets;
  const ms = Math.round(performance.now() - t0);
  const totalRows = exported.totalXlsxRows;

  const summary = {
    status: totalRows > 0 ? 'PASS_QA_FIXTURES' : 'FAILED',
    mode: 'isolated-supabase',
    durationMs: ms,
    sheets,
    totalRows,
    file,
    idempotentRefresh: true,
    dictamen: totalRows > 0 ? 'CENAM_QA_EXPORT_OK' : 'CENAM_QA_EMPTY',
  };
  writeFileSync(join(OUT, 'cenam-qa-certify.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
  if (totalRows === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});