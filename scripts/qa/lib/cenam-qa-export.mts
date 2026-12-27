import * as XLSX from 'xlsx';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReportFilterParams } from '../../../src/modules/reporting/domain/types/report.types';

export type CenamQaExportResult = {
  buffer: Buffer;
  rowCount: number;
  totalXlsxRows: number;
  sheets: { name: string; dataRows: number }[];
  filename: string;
};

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

export async function exportCenamQaXlsx(
  supabase: SupabaseClient,
  filters: ReportFilterParams,
): Promise<CenamQaExportResult> {
  const year = Number(filters.year ?? new Date().getFullYear());
  const month = Number(filters.month);
  const country = (filters.country ?? 'GT').trim().toUpperCase();
  if (!Number.isFinite(month) || month < 1 || month > 12) {
    throw new Error('CENAM: filters.month requerido (1-12)');
  }

  const { fetchCenamReportFromEtl } = await import(
    '../../../src/modules/reporting/infrastructure/providers/cenam-report-etl'
  );
  const { XlsxReportExporter } = await import(
    '../../../src/modules/reporting/infrastructure/exporters/xlsx-report.exporter'
  );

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

  const exporter = new XlsxReportExporter();
  const exported = await exporter.export(data.rows, 'CENAM Refurbished', {
    xlsxLayout: data.xlsxLayout,
    detailSheets: data.detailSheets,
  });
  const buffer = Buffer.from(exported.buffer);
  const sheets = sheetStats(buffer);
  const totalXlsxRows = sheets.reduce((s, sh) => s + sh.dataRows, 0);
  const rowCount = data.rows?.length ?? 0;
  const filename = `CENAM_REFURBISHED_${year}-${String(month).padStart(2, '0')}.xlsx`;

  return { buffer, rowCount, totalXlsxRows, sheets, filename };
}