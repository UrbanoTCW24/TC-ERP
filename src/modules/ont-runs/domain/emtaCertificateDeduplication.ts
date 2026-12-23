import type { CertSheetParamRow } from './certificateSheetRows';

const CERTIFIER_SECTIONS = new Set([
  'RF / CABLEMODEM',
  'QOS / TRÁFICO',
  'SISTEMA',
  'TRAZABILIDAD',
  'WI-FI',
  'WLAN',
]);

/** Secciones que el ERP agrega cuando el certificador no envió sheet; duplican TRAZABILIDAD / RF / QOS. */
const ENRICH_FALLBACK_SECTIONS = new Set(['IDENTIFICACIÓN', 'DOCSIS', 'RENDIMIENTO', 'WLAN']);

function normalizeNameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function rowQualityScore(row: CertSheetParamRow): number {
  let score = 0;
  if (CERTIFIER_SECTIONS.has(row.section)) score += 100;
  if (row.expected && row.expected !== '—') score += 50;
  const state = row.state.toLowerCase();
  if (state !== 'lectura' && state !== '—' && state !== '') score += 25;
  return score;
}

export function hasCertifierEmtaSheet(rows: CertSheetParamRow[]): boolean {
  return rows.some((r) => CERTIFIER_SECTIONS.has(r.section));
}

/** Elimina bloques IDENTIFICACIÓN/DOCSIS/RENDIMIENTO del enrich si el certificador ya envió su sheet. */
export function filterEmtaEnrichDuplicateSections(rows: CertSheetParamRow[]): CertSheetParamRow[] {
  if (!hasCertifierEmtaSheet(rows)) return rows;
  return rows.filter((r) => !ENRICH_FALLBACK_SECTIONS.has(r.section));
}

/** Una fila por nombre lógico (p. ej. SN en TRAZABILIDAD vs IDENTIFICACIÓN); gana la del certificador. */
export function dedupeEmtaParamRowsByName(rows: CertSheetParamRow[]): CertSheetParamRow[] {
  const bestByKey = new Map<string, CertSheetParamRow>();
  for (const row of rows) {
    const key = normalizeNameKey(row.name);
    const prev = bestByKey.get(key);
    if (!prev || rowQualityScore(row) > rowQualityScore(prev)) {
      bestByKey.set(key, row);
    }
  }
  const seen = new Set<string>();
  const out: CertSheetParamRow[] = [];
  for (const row of rows) {
    const key = normalizeNameKey(row.name);
    const chosen = bestByKey.get(key);
    if (chosen === row && !seen.has(key)) {
      seen.add(key);
      out.push(row);
    }
  }
  return out;
}

function reportHasEthernetPorts(report: Record<string, unknown>): boolean {
  return Array.isArray(report.ports) && report.ports.length > 0;
}

function sheetHasRfAnexo(sheet: Record<string, unknown>): boolean {
  const ds = sheet.ds_rows;
  const us = sheet.us_rows;
  return (Array.isArray(ds) && ds.length > 0) || (Array.isArray(us) && us.length > 0);
}

/**
 * Hoja 1 EMTA: sin secciones enrich duplicadas, sin conteos DS/US si el anexo lista canales,
 * sin LAN en QOS si ya hay physical_rows / ports en hoja 2.
 */
export function filterEmtaPage1Params(
  rows: CertSheetParamRow[],
  report: Record<string, unknown>,
  sheet: Record<string, unknown>
): CertSheetParamRow[] {
  let out = filterEmtaEnrichDuplicateSections(rows);
  out = dedupeEmtaParamRowsByName(out);

  if (sheetHasRfAnexo(sheet)) {
    out = out.filter((r) => !/^canales\s+(ds|us)$/i.test(r.name.trim()));
  }

  if (reportHasEthernetPorts(report)) {
    out = out.filter((r) => {
      const section = r.section.toUpperCase();
      if (section !== 'QOS / TRÁFICO' && section !== 'QOS' && section !== 'RENDIMIENTO') return true;
      return !/^lan\s*\d/i.test(r.name);
    });
  }

  return out;
}