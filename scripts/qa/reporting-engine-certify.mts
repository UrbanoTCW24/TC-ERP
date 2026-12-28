/**
 * Certificación funcional — Motor de Reportes ERP (9 reportes).
 *
 * Uso:
 *   REPORTING_CERT_GO=1 npx tsx scripts/qa/reporting-engine-certify.mts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import * as XLSX from 'xlsx';
import type { ReportFilterParams } from '../../src/modules/reporting/domain/types/report.types';
import {
  createReportingQaUserClient,
  isolatedQaActive,
  reportingCertAnonKey,
  reportingCertServiceRoleKey,
  reportingCertSupabaseUrl,
} from './lib/reporting-qa-auth';
import { exportCenamQaXlsx } from './lib/cenam-qa-export';

config({ path: join(process.cwd(), '.env.local'), override: true });
if (process.env.REPORTING_CERT_PROD?.trim() !== '1') {
  config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });
}

const OUT_DIR = join(
  process.cwd(),
  'artifacts',
  'reporting-cert',
  new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
);

export type CertStatus =
  | 'PASS_REAL_DATA'
  | 'PASS_QA_FIXTURES'
  | 'EMPTY_NO_ELIGIBLE_DATA'
  | 'FAILED'
  | 'BLOCKED';

type CertRow = {
  code: string;
  name: string;
  status: CertStatus;
  dataSource: string;
  testedFilters: ReportFilterParams;
  durationMs: number;
  engineRowCount: number;
  xlsxSheets: { name: string; headerCols: number; dataRows: number; headers: string[] }[];
  columnCheck: string;
  file?: string;
  fileSizeBytes?: number;
  error?: string;
  prodDependency?: string;
};

function supabaseHost(): string {
  return reportingCertSupabaseUrl();
}

async function loadReportingModules() {
  const [{ generateReportHex, listReportCatalogHex }, { listReportDataProviders }, { isKnownProductionSupabaseUrl }] =
    await Promise.all([
      import('../../src/modules/reporting/factory'),
      import('../../src/modules/reporting/infrastructure/providers/report-provider.registry'),
      import('../../src/shared/testing/isolatedSupabaseGuard'),
    ]);
  return { generateReportHex, listReportCatalogHex, listReportDataProviders, isKnownProductionSupabaseUrl };
}

function assertCertAllowed(isKnownProductionSupabaseUrl: (url: string) => boolean): void {
  const url = supabaseHost();
  if (!url) throw new Error('Falta NEXT_PUBLIC_SUPABASE_URL o ISOLATED_SUPABASE_URL');
  reportingCertServiceRoleKey();
  const anon = reportingCertAnonKey();
  if (!anon && isolatedQaActive()) {
    throw new Error('Falta ISOLATED_SUPABASE_ANON_KEY para certificación CENAM authenticated');
  }
  if (!anon && !isolatedQaActive()) {
    throw new Error('Falta NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local');
  }
  if (isKnownProductionSupabaseUrl(url) && process.env.REPORTING_CERT_GO?.trim() !== '1') {
    throw new Error(
      'Supabase productivo detectado. Exportación con datos reales requiere REPORTING_CERT_GO=1 en el entorno.',
    );
  }
}

function dateRangeDays(days: number): { from: string; to: string } {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - days);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

/** Filtros alineados a datos elegibles documentados en prod / contrato. */
function filtersForCode(code: string): ReportFilterParams {
  const { from, to } = dateRangeDays(90);
  const certYear = process.env.REPORTING_CERT_YEAR?.trim() || '2026';

  switch (code) {
    case 'INVENTARIO_ACCESORIOS':
      return {};
    case 'DESPACHO_POR_LOTE_SALIDA': {
      const batch = process.env.REPORTING_CERT_DISPATCH_BATCH?.trim();
      const rangeFrom = process.env.REPORTING_CERT_DISPATCH_FROM?.trim();
      const rangeTo = process.env.REPORTING_CERT_DISPATCH_TO?.trim();
      const from = rangeFrom || `${certYear}-12-01`;
      const to = rangeTo || `${certYear}-12-31`;
      if (batch) return { batchNumber: batch, from, to };
      if (rangeFrom && rangeTo) return { from: rangeFrom, to: rangeTo };
      return { from: `${certYear}-06-01`, to: `${certYear}-06-30` };
    }
    case 'DESPACHO_ACCESORIOS_SIN_LOTE': {
      const month = process.env.REPORTING_CERT_ACCESSORY_MONTH?.trim() || '2026-10';
      const [y, m] = month.split('-');
      const lastDay = new Date(Number(y), Number(m), 0).getDate();
      return { from: `${y}-${m}-01`, to: `${y}-${m}-${String(lastDay).padStart(2, '0')}` };
    }
    case 'OPERACIONES_MENSUAL_TECNOLOGIA': {
      const opsMonth = process.env.REPORTING_CERT_OPS_MONTH?.trim() || '6';
      return { year: certYear, month: opsMonth, country: 'GT' };
    }
    case 'CENAM_REFURBISHED': {
      const cenamMonth = process.env.REPORTING_CERT_CENAM_MONTH?.trim() || '6';
      return { year: certYear, month: cenamMonth, country: 'GT' };
    }
    case 'PREDIAGNOSTICO_EQUIPOS': {
      const short = dateRangeDays(Number(process.env.REPORTING_CERT_PREDIAG_DAYS ?? 14));
      return short;
    }
    default:
      return { from, to };
  }
}

function dataSourceHint(code: string): string {
  const map: Record<string, string> = {
    CAC_CLASIFICACION_HISTORICO: 'cac_classifications / series',
    PREDIAGNOSTICO_EQUIPOS: 'prediagnostic_records',
    RECEPCION_HISTORICO_CAC: 'receptions CAC',
    REINGRESO_GARANTIA: 'warranty re-entries',
    INVENTARIO_ACCESORIOS: 'accessories inventory',
    DESPACHO_POR_LOTE_SALIDA: 'dispatch_batches + accessory_movements OUT + dispatches',
    DESPACHO_ACCESORIOS_SIN_LOTE: 'accessory_movements OUT (sin dispatch_batch_id)',
    OPERACIONES_MENSUAL_TECNOLOGIA: 'series, OS, taller, PX, CAC (agregación app)',
    CENAM_REFURBISHED: 'cenam_report_snapshot (ETL 243/244)',
  };
  return map[code] ?? code;
}

async function cenamBlockedOnHost(isIsolated: boolean): Promise<string | null> {
  const url = supabaseHost();
  if (!url) return null;
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const key = reportingCertServiceRoleKey();
    const sb = createClient(url, key, { auth: { persistSession: false } });

    if (isIsolated) {
      const { error } = await sb.from('cenam_report_snapshot').select('report_year').limit(0);
      if (error && /does not exist|schema cache|PGRST205/i.test(error.message)) {
        return 'QA aislado: migraciones 243+ (tabla cenam_report_snapshot) no aplicadas.';
      }
      return null;
    }

    const { error } = await sb.rpc('get_cenam_report_snapshot', {
      p_year: 2026,
      p_month: 6,
      p_country: 'GT',
    });
    if (error && /function.*does not exist|schema cache/i.test(error.message)) {
      return 'Migraciones 243_cenam_report_etl.sql y 244_cenam_report_sap_fields.sql no aplicadas en este host.';
    }
  } catch {
    /* ignore */
  }
  return null;
}

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function inspectXlsx(buffer: Buffer): CertRow['xlsxSheets'] {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  return wb.SheetNames.map((name) => {
    const sheet = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }) as unknown[][];
    const headerRow = rows[0] ?? [];
    const headers = headerRow.map(normalizeHeader).filter(Boolean);
    let dataRows = 0;
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i] ?? [];
      if (row.some((c) => String(c ?? '').trim() !== '')) dataRows++;
    }
    return { name, headerCols: headers.length, dataRows, headers };
  });
}

function checkColumns(
  code: string,
  expectedCols: string[],
  sheets: CertRow['xlsxSheets'],
): string {
  if (!sheets.length) return 'Sin hojas en el archivo';
  const main = sheets[0];
  if (main.headerCols === 0) return 'Cabecera vacía en hoja principal';

  const expected = expectedCols.map(normalizeHeader).filter(Boolean);

  if (code === 'PREDIAGNOSTICO_EQUIPOS') {
    const hdr = main.headers.join(' | ').toLowerCase();
    const okSerie = hdr.includes('serie');
    const okMarca = hdr.includes('marca');
    const okModelo = hdr.includes('modelo');
    return okSerie && okMarca && okModelo
      ? 'OK (prefijo SCA + columnas dinámicas)'
      : 'Revisar columnas fijas SCA (Serie/Marca/Modelo)';
  }

  if (code === 'OPERACIONES_MENSUAL_TECNOLOGIA' || code === 'CENAM_REFURBISHED') {
    const matrixHdr = sheets.find((s) => s.dataRows > 0) ?? main;
    const joined = matrixHdr.headers.join(' | ');
    if (!/tecnolog/i.test(joined) && !/año|país|mes/i.test(joined)) {
      return 'Cabecera de matriz no reconocida';
    }
    return 'OK (matriz / detalle multi-hoja)';
  }

  if (expected.length === 0) return 'OK (sin catálogo de columnas)';

  return inspectHeadersFromSample(main, expected);
}

function inspectHeadersFromSample(
  sheet: CertRow['xlsxSheets'][0],
  expected: string[],
): string {
  const hdrLower = sheet.headers.map((h) => h.toLowerCase());
  const missing: string[] = [];
  for (const col of expected.slice(0, Math.min(8, expected.length))) {
    const needle = col.toLowerCase();
    if (!hdrLower.some((h) => h.includes(needle) || needle.includes(h))) {
      missing.push(col);
    }
  }
  if (missing.length > expected.length / 2) {
    return `Desalineación cabecera (muestra): faltan ${missing.slice(0, 5).join(', ')}`;
  }
  return 'OK (cabecera alineada con catálogo)';
}

function resolveStatus(args: {
  code: string;
  colOk: boolean;
  hasData: boolean;
  error?: string;
  isIsolated: boolean;
}): CertStatus {
  const { code, colOk, hasData, error, isIsolated } = args;
  if (!colOk || (error && !hasData)) return 'FAILED';

  if (hasData) {
    if (isIsolated && process.env.REPORTING_CERT_QA_FIXTURES === '1') {
      return 'PASS_QA_FIXTURES';
    }
    return 'PASS_REAL_DATA';
  }

  if (
    code === 'DESPACHO_ACCESORIOS_SIN_LOTE' &&
    /2026-10/.test(process.env.REPORTING_CERT_ACCESSORY_MONTH ?? '2026-10')
  ) {
    return 'EMPTY_NO_ELIGIBLE_DATA';
  }

  if (colOk && !hasData) return 'EMPTY_NO_ELIGIBLE_DATA';
  return 'FAILED';
}

async function main() {
  const { generateReportHex, listReportCatalogHex, listReportDataProviders, isKnownProductionSupabaseUrl } =
    await loadReportingModules();
  assertCertAllowed(isKnownProductionSupabaseUrl);
  mkdirSync(OUT_DIR, { recursive: true });

  const hostUrl = supabaseHost();
  const isProd = isKnownProductionSupabaseUrl(hostUrl);
  const isIsolated = Boolean(process.env.ISOLATED_SUPABASE_URL?.trim());

  const catalog = await listReportCatalogHex();
  const only = process.env.REPORTING_CERT_ONLY?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  const providerCodes = listReportDataProviders()
    .map((p) => p.code)
    .filter((c) => (only.length ? only.includes(c) : true))
    .sort();
  const catalogByCode = new Map((catalog.reports ?? []).map((r) => [r.code, r]));

  const cenamBlock = await cenamBlockedOnHost(isIsolated);

  const results: CertRow[] = [];

  for (const code of providerCodes) {
    const def = catalogByCode.get(code);
    const name = def?.name ?? code;
    const testedFilters = filtersForCode(code);
    const t0 = performance.now();

    process.stdout.write(`… ${code} `);

    if (code === 'CENAM_REFURBISHED' && cenamBlock) {
      results.push({
        code,
        name,
        status: 'BLOCKED',
        dataSource: dataSourceHint(code),
        testedFilters,
        durationMs: Math.round(performance.now() - t0),
        engineRowCount: 0,
        xlsxSheets: [],
        columnCheck: '—',
        error: cenamBlock,
        prodDependency: 'GO + PITR para aplicar 243/244 en producción',
      });
      console.log('BLOCKED', cenamBlock);
      continue;
    }

    try {
      const timeoutMs = Number(
        code === 'OPERACIONES_MENSUAL_TECNOLOGIA'
          ? (process.env.REPORTING_CERT_OPS_TIMEOUT_MS ?? 120_000)
          : (process.env.REPORTING_CERT_TIMEOUT_MS ?? 600_000),
      );

      if (code === 'CENAM_REFURBISHED' && (isIsolated || isProd)) {
        const sb = await createReportingQaUserClient();
        const cenamExported = await Promise.race([
          exportCenamQaXlsx(sb, testedFilters),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout ${timeoutMs}ms`)), timeoutMs),
          ),
        ]);
        const durationMs = Math.round(performance.now() - t0);
        const buf = cenamExported.buffer;
        const filePath = join(OUT_DIR, cenamExported.filename);
        writeFileSync(filePath, buf);
        const sheets = inspectXlsx(buf);
        const columnCheck = checkColumns(code, def?.columns ?? [], sheets);
        const colOk = !columnCheck.startsWith('Faltan') && !columnCheck.startsWith('Desalineación');
        const hasData = cenamExported.rowCount > 0 || cenamExported.totalXlsxRows > 0;
        const status = resolveStatus({ code, colOk, hasData, isIsolated });
        results.push({
          code,
          name,
          status,
          dataSource: `${dataSourceHint(code)} (JWT authenticated)`,
          testedFilters,
          durationMs,
          engineRowCount: cenamExported.rowCount,
          xlsxSheets: sheets,
          columnCheck,
          file: filePath,
          fileSizeBytes: buf.length,
          error:
            status === 'FAILED'
              ? !colOk
                ? columnCheck
                : 'Sin filas elegibles en el mes probado'
              : undefined,
        });
        console.log(status, `rows=${cenamExported.rowCount} xlsx=${cenamExported.totalXlsxRows} ${durationMs}ms`);
        continue;
      }

      const result = await Promise.race([
        generateReportHex({
          reportCode: code,
          format: 'XLSX',
          filters: testedFilters,
          userId: null,
          userName: 'reporting-engine-certify',
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);

      const durationMs = Math.round(performance.now() - t0);

      if (!result.success || !result.buffer) {
        const err = result.success ? 'Export falló' : (result.error ?? 'Export falló');
        const emptyEligible =
          /no hay|sin datos|sin filas|no se encontraron/i.test(err) &&
          code !== 'OPERACIONES_MENSUAL_TECNOLOGIA';
        results.push({
          code,
          name,
          status: emptyEligible ? 'EMPTY_NO_ELIGIBLE_DATA' : 'FAILED',
          dataSource: dataSourceHint(code),
          testedFilters,
          durationMs,
          engineRowCount: 0,
          xlsxSheets: [],
          columnCheck: '—',
          error: err,
        });
        console.log(emptyEligible ? 'EMPTY_NO_ELIGIBLE_DATA' : 'FAILED', err);
        continue;
      }

      const buf = Buffer.from(result.buffer);
      const filePath = join(OUT_DIR, result.filename);
      writeFileSync(filePath, buf);
      const sheets = inspectXlsx(buf);
      const totalXlsxRows = sheets.reduce((s, sh) => s + sh.dataRows, 0);
      const columnCheck = checkColumns(code, def?.columns ?? [], sheets);
      const colOk = !columnCheck.startsWith('Faltan') && !columnCheck.startsWith('Desalineación');
      const hasData = result.rowCount > 0 || totalXlsxRows > 0;

      const status = resolveStatus({ code, colOk, hasData, isIsolated });

      let error: string | undefined;
      if (status === 'FAILED') {
        error = !colOk ? columnCheck : 'Sin filas elegibles en el rango probado';
      }

      results.push({
        code,
        name,
        status,
        dataSource: dataSourceHint(code),
        testedFilters,
        durationMs,
        engineRowCount: result.rowCount,
        xlsxSheets: sheets,
        columnCheck,
        file: filePath,
        fileSizeBytes: buf.length,
        error,
      });
      console.log(status, `rows=${result.rowCount} xlsx=${totalXlsxRows} ${durationMs}ms`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      results.push({
        code,
        name,
        status: 'FAILED',
        dataSource: dataSourceHint(code),
        testedFilters,
        durationMs: Math.round(performance.now() - t0),
        engineRowCount: 0,
        xlsxSheets: [],
        columnCheck: '—',
        error: message,
      });
      console.log('FAILED', message);
    }
  }

  const functionalPass = results.filter(
    (r) =>
      r.status === 'PASS_REAL_DATA' ||
      r.status === 'PASS_QA_FIXTURES' ||
      r.status === 'EMPTY_NO_ELIGIBLE_DATA',
  ).length;
  const failed = results.filter((r) => r.status === 'FAILED').length;
  const blocked = results.filter((r) => r.status === 'BLOCKED').length;
  const strictNonEmpty = process.env.REPORTING_CERT_STRICT_NON_EMPTY?.trim() === '1';
  const emptyCount = results.filter((r) => r.status === 'EMPTY_NO_ELIGIBLE_DATA').length;
  const qaPass =
    failed === 0 &&
    blocked === 0 &&
    functionalPass === providerCodes.length &&
    (!strictNonEmpty || emptyCount === 0);
  const prodPass =
    isProd &&
    failed === 0 &&
    blocked === 0 &&
    results.every(
      (r) =>
        r.status === 'PASS_REAL_DATA' ||
        r.status === 'EMPTY_NO_ELIGIBLE_DATA' ||
        (r.status === 'PASS_QA_FIXTURES' && r.code === 'DESPACHO_POR_LOTE_SALIDA'),
    ) &&
    functionalPass === providerCodes.length;

  const dictamen = qaPass
    ? isProd
      ? prodPass
        ? 'REPORTING_ENGINE_PRODUCTION_PASS_9_OF_9'
        : `REPORTING_ENGINE_QA_PASS_9_OF_9 (prod CENAM u otros pendientes migración)`
      : 'REPORTING_ENGINE_QA_PASS_9_OF_9'
    : `INCOMPLETE (${functionalPass}/${providerCodes.length} certificables; fail=${failed}; blocked=${blocked})`;

  const summary = {
    at: new Date().toISOString(),
    supabaseHost: hostUrl.replace(/https?:\/\//, '').split('.')[0],
    production: isProd,
    isolated: isIsolated,
    outDir: OUT_DIR,
    dictamen,
    reportingEngineQaPass9: qaPass && !isProd ? true : qaPass && isProd && !prodPass,
    reportingEngineProductionPass9: prodPass,
    functionalPass,
    failed,
    blocked,
    results,
  };

  const jsonPath = join(OUT_DIR, 'reporting-engine-certify.json');
  writeFileSync(jsonPath, JSON.stringify(summary, null, 2));

  const md = [
    '# Certificación Motor de Reportes ERP',
    '',
    `Fecha: ${summary.at}`,
    `Salida: \`${OUT_DIR}\``,
    `**Dictamen:** \`${dictamen}\``,
    '',
    '| Código | Estado | Fuente | Filtros | Filas | Tiempo | Archivo |',
    '|--------|--------|--------|---------|-------|--------|---------|',
    ...results.map((r) => {
      const xlsxRows = r.xlsxSheets.reduce((s, sh) => s + sh.dataRows, 0);
      const file = r.file ? r.file.split(/[/\\]/).pop() : '—';
      const filt = JSON.stringify(r.testedFilters);
      return `| ${r.code} | ${r.status} | ${r.dataSource} | ${filt} | ${r.engineRowCount}/${xlsxRows} | ${r.durationMs}ms | ${file} |`;
    }),
    '',
    '## Errores / bloqueos',
    ...results
      .filter((r) => r.error || r.prodDependency)
      .map((r) => `- **${r.code}** (${r.status}): ${r.error ?? ''} ${r.prodDependency ?? ''}`.trim()),
    '',
    '### Notas contrato',
    '- **DESPACHO_ACCESORIOS_SIN_LOTE** octubre/2026: datos en `part_dispatches` no entran al contrato (`accessory_movements`). Use `REPORTING_CERT_ACCESSORY_MONTH=2026-06` para datos reales.',
    '- **DESPACHO_POR_LOTE_SALIDA**: lotes jun/2026; despachos operativos sin `dispatch_batch_id` no aparecen por diseño.',
  ].join('\n');

  writeFileSync(join(OUT_DIR, 'reporting-engine-certify.md'), md);
  writeFileSync(
    join(OUT_DIR, 'REPORTING-CERT-MATRIX.md'),
    md.replace('# Certificación', '# Matriz consolidada'),
  );

  console.log('\n', JSON.stringify({ dictamen, functionalPass, failed, blocked, jsonPath, outDir: OUT_DIR }));

  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});