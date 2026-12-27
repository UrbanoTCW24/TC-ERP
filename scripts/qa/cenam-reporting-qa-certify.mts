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
import { config } from 'dotenv';
import * as XLSX from 'xlsx';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

config({ path: join(process.cwd(), '.env.local'), override: true });
config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const OUT = join(
  process.cwd(),
  'artifacts',
  'reporting-cert',
  `cenam-qa-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`,
);

async function resolveQaSupabase(): Promise<SupabaseClient> {
  const url =
    process.env.ISOLATED_SUPABASE_URL?.trim() ||
    (process.env.CENAM_EPHEMERAL_CERT === '1' ? process.env.CENAM_EPHEMERAL_URL : '') ||
    '';
  const anon =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
  if (!url || !anon) {
    throw new Error('Falta ISOLATED_SUPABASE_URL / ANON_KEY o CENAM_EPHEMERAL_URL');
  }

  const email = process.env.TC_ERP_QA_LOGIN_EMAIL?.trim() || process.env.TC_ERP_AUTH02_EMAIL?.trim();
  const password =
    process.env.TC_ERP_QA_LOGIN_PASSWORD?.trim() || process.env.TC_ERP_AUTH02_PASSWORD?.trim();
  if (!email || !password) {
    throw new Error('Falta TC_ERP_QA_LOGIN_EMAIL/PASSWORD (usuario authenticated para RPC CENAM)');
  }

  const sb = createClient(url, anon, { auth: { persistSession: false } });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Login QA: ${error.message}`);
  return sb;
}

function sheetStats(buffer: Buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  return wb.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1 }) as unknown[][];
    let dataRows = 0;
    for (let i = 1; i < rows.length; i++) {
      if ((rows[i] ?? []).some((c) => String(c ?? '').trim() !== '')) dataRows++;
    }
    return { name, dataRows };
  });
}

async function main() {
  if (process.env.CENAM_EPHEMERAL_CERT === '1') {
    const { runCenamEphemeralCert } = await import('./cenam-ephemeral-etl-certify.mts');
    await runCenamEphemeralCert(OUT);
    return;
  }

  const { fetchCenamReportFromEtl } = await import(
    '../../src/modules/reporting/infrastructure/providers/cenam-report-etl'
  );
  const { XlsxReportExporter } = await import(
    '../../src/modules/reporting/infrastructure/exporters/xlsx-report.exporter'
  );

  const year = Number(process.env.REPORTING_CERT_YEAR ?? 2026);
  const month = Number(process.env.REPORTING_CERT_CENAM_MONTH ?? 6);
  const country = 'GT';

  const supabase = await resolveQaSupabase();
  const t0 = performance.now();

  const { error: rpcProbe } = await supabase.rpc('get_cenam_report_snapshot', {
    p_year: year,
    p_country: country,
    p_month: month,
    p_max_age_minutes: 120,
  });
  if (rpcProbe && /does not exist|Could not find/i.test(rpcProbe.message)) {
    throw new Error('Migraciones 243/244 no aplicadas en este host QA');
  }

  const refresh1 = await supabase.rpc('refresh_cenam_report_snapshot', {
    p_year: year,
    p_country: country,
    p_month: month,
  });
  if (refresh1.error) throw new Error(`refresh #1: ${refresh1.error.message}`);

  const refresh2 = await supabase.rpc('refresh_cenam_report_snapshot', {
    p_year: year,
    p_country: country,
    p_month: month,
  });
  if (refresh2.error) throw new Error(`refresh #2 (idempotencia): ${refresh2.error.message}`);

  const data = await fetchCenamReportFromEtl(supabase, {
    year: String(year),
    month: String(month),
    country,
  });
  if (!data) throw new Error('ETL CENAM no disponible');
  if (!data.rows?.length && !data.detailSheets?.length) {
    throw new Error('Sin datos elegibles en QA para el mes — seed operativo requerido');
  }

  const exporter = new XlsxReportExporter();
  const exported = await exporter.export(data.rows, 'CENAM Refurbished', {
    xlsxLayout: data.xlsxLayout,
    detailSheets: data.detailSheets,
  });
  const buffer = exported.buffer;

  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `CENAM_REFURBISHED_${year}-${String(month).padStart(2, '0')}.xlsx`);
  writeFileSync(file, buffer);
  const sheets = sheetStats(Buffer.from(buffer));
  const ms = Math.round(performance.now() - t0);
  const totalRows = sheets.reduce((s, sh) => s + sh.dataRows, 0);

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