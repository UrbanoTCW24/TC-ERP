import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { normalizeSerial } from '@/lib/sap/normalizeSerial';
import { extractSapMaterial, extractSapValuation, normalizeSapHeader, type SapUploadRow } from '@/lib/sap/parseSapUploadFile';
import { SAP_OBSOLETE_CATALOG_MAX_SERIALS } from '@/lib/sap/sapObsoletoCatalogLimits';

const SERIAL_HEADER_ALIASES = new Set([
  'número de serie',
  'numero de serie',
  'nº de serie',
  'n° de serie',
  'serie',
  'serial',
  'sn',
  's/n',
  'numero serie',
]);

function isSerialHeader(header: string): boolean {
  const h = header.replace(/\uFEFF/g, '').trim().toLowerCase();
  return SERIAL_HEADER_ALIASES.has(h) || h.includes('serie');
}

function pickSerialFromRow(raw: Record<string, unknown>): string {
  for (const [key, val] of Object.entries(raw)) {
    const nk = normalizeSapHeader(key);
    if (isSerialHeader(nk) || isSerialHeader(key)) {
      const sn = normalizeSerial(val);
      if (sn) return sn;
    }
  }
  const values = Object.values(raw);
  if (values.length === 1) {
    return normalizeSerial(values[0]);
  }
  return '';
}

export type SapObsoletoCatalogItem = {
  serial: string;
  material?: string;
  valuation?: string;
};

export function buildObsoletoCatalogItems(rows: SapUploadRow[]): SapObsoletoCatalogItem[] {
  const bySerial = new Map<string, SapObsoletoCatalogItem>();
  for (const row of rows) {
    const sn = String(row['Número de serie'] || '').trim() || pickSerialFromRow(row as Record<string, unknown>);
    if (!sn || sn.length > 120) continue;
    const material = extractSapMaterial(row) || undefined;
    const valuation = extractSapValuation(row) || undefined;
    if (!bySerial.has(sn)) {
      bySerial.set(sn, { serial: sn, material, valuation });
    }
  }
  const items = Array.from(bySerial.values());
  if (items.length === 0) {
    throw new Error(
      'No se encontraron series. Use una columna "Número de serie" / "Serie" (export G985 reducido o CSV de una columna).',
    );
  }
  if (items.length > SAP_OBSOLETE_CATALOG_MAX_SERIALS) {
    throw new Error(`Demasiadas series (${items.length}). Máximo ${SAP_OBSOLETE_CATALOG_MAX_SERIALS}.`);
  }
  return items;
}

function parseFlexibleRows(buffer: ArrayBuffer, fileName: string): SapUploadRow[] {
  const lower = fileName.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');

  if (isExcel) {
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: false, cellText: true });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error('El archivo Excel no contiene hojas.');
    const sheet = workbook.Sheets[sheetName];
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false });
    return rawRows.map((raw) => {
      const row: SapUploadRow = {};
      for (const [key, val] of Object.entries(raw)) {
        const nk = normalizeSapHeader(key);
        if (nk === 'Número de serie') row[nk] = normalizeSerial(val);
        else if (val !== null && val !== undefined && String(val).trim() !== '') row[nk] = String(val).trim();
      }
      const sn = pickSerialFromRow(raw);
      if (sn && !row['Número de serie']) row['Número de serie'] = sn;
      return row;
    });
  }

  const text = new TextDecoder('utf-8').decode(buffer);
  const parsed = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true });
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors[0]?.message || 'Error al leer CSV');
  }
  return (parsed.data || []).map((raw) => {
    const row: SapUploadRow = {};
    for (const [key, val] of Object.entries(raw)) {
      const nk = normalizeSapHeader(key);
      if (isSerialHeader(nk) || nk === 'Número de serie') {
        row['Número de serie'] = normalizeSerial(val);
      } else if (val !== null && val !== undefined && String(val).trim() !== '') {
        row[nk] = String(val).trim();
      }
    }
    const sn = pickSerialFromRow(raw);
    if (sn && !row['Número de serie']) row['Número de serie'] = sn;
    return row;
  });
}

export async function parseSapObsoletoCatalogBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<{ items: SapObsoletoCatalogItem[]; rowCount: number }> {
  const rows = parseFlexibleRows(buffer, fileName);
  const items = buildObsoletoCatalogItems(rows);
  return { items, rowCount: rows.length };
}