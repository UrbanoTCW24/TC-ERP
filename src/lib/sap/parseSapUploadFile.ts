import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { normalizeSerial } from '@/lib/sap/normalizeSerial';

/** Series SAP más largas que este umbral se auditan como LONGITUD_INVALIDA y no entran a staging. */
export const SAP_SERIAL_MAX_LENGTH = 80;

export const SAP_REQUIRED_COLUMNS = [
  'Material',
  'Texto breve de material',
  'Número de serie',
  'Centro',
  'Almacén',
  'Lote',
  'Status del sistema',
  'Lote de stock',
] as const;

export type SapUploadRow = Record<string, string>;

const HEADER_ALIASES: Record<string, (typeof SAP_REQUIRED_COLUMNS)[number]> = {
  almacén: 'Almacén',
  almacé: 'Almacén',
  almacen: 'Almacén',
  'número de serie': 'Número de serie',
  'numero de serie': 'Número de serie',
  'nº de serie': 'Número de serie',
  'n° de serie': 'Número de serie',
  material: 'Material',
  'texto breve de material': 'Texto breve de material',
  'texto breve material': 'Texto breve de material',
  centro: 'Centro',
  lote: 'Lote',
  'status del sistema': 'Status del sistema',
  'estatus del sistema': 'Status del sistema',
  'lote de stock': 'Lote de stock',
};

/**
 * Layout real G985 (export SAP):
 * - Material          → código (ej. 1005749)
 * - Texto breve…      → descripción
 * - Número de serie   → serie a cruzar
 * - Lote / Lote stock → VALORADO | NOVALORAD  ← esto es la "Valoración" en TC
 * - Status del sistema→ ALMA (estado almacén, NO es valoración)
 */
export function extractSapValuation(row: SapUploadRow): string {
  const lote = String(row['Lote'] || '').trim();
  const loteStock = String(row['Lote de stock'] || '').trim();
  const status = String(row['Status del sistema'] || '').trim();

  const candidates = [lote, loteStock, status];
  const valued = candidates.find((c) => /valorad|novalorad/i.test(c));
  if (valued) return valued.slice(0, 120);

  // Fallback: primer campo no vacío entre lote / lote stock
  const fallback = lote || loteStock;
  return fallback ? fallback.slice(0, 120) : '';
}

export function extractSapMaterial(row: SapUploadRow): string {
  return String(row['Material'] || '').trim().slice(0, 120);
}

export function normalizeSapHeader(header: string): string {
  const trimmed = header.replace(/\uFEFF/g, '').trim();
  if (!trimmed) return trimmed;
  const alias = HEADER_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  const exact = SAP_REQUIRED_COLUMNS.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  return exact || trimmed;
}

function normalizeSapRow(raw: Record<string, unknown>): SapUploadRow {
  const out: SapUploadRow = {};
  for (const [key, val] of Object.entries(raw)) {
    const nk = normalizeSapHeader(key);
    if (!nk || val === null || val === undefined || val === '') continue;
    if (nk === 'Número de serie') {
      const serial = normalizeSerial(val);
      if (!serial) continue;
      out[nk] = serial;
    } else {
      out[nk] = String(val).trim();
    }
  }
  return out;
}

export function validateSapHeaders(headers: string[]): string[] {
  const normalized = new Set(headers.map(normalizeSapHeader));
  return SAP_REQUIRED_COLUMNS.filter((c) => !normalized.has(c));
}

function filterDataRows(rows: SapUploadRow[]): SapUploadRow[] {
  return rows.filter((row) => Boolean(row['Número de serie']?.trim()));
}

async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const buffer = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseCsvText(text: string): SapUploadRow[] {
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors[0]?.message || 'Error al leer CSV');
  }
  return filterDataRows((parsed.data || []).map(normalizeSapRow));
}

function parseXlsxBuffer(buffer: ArrayBuffer): { rows: SapUploadRow[]; headers: string[] } {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false, cellText: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('El archivo Excel no contiene hojas.');
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, defval: '' });
  const headerRow = (matrix[0] || []).map((cell) => normalizeSapHeader(String(cell)));
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });
  if (rawRows.length === 0 && headerRow.every((h) => !h)) {
    throw new Error('El archivo Excel está vacío.');
  }
  return {
    headers: headerRow.filter(Boolean),
    rows: filterDataRows(rawRows.map(normalizeSapRow)),
  };
}

export function isExcelSapFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.xlsx') || name.endsWith('.xls');
}

export type ParsedSapUpload = {
  rows: SapUploadRow[];
  hash: string;
  format: 'csv' | 'xlsx';
};

/** Índice compacto para cruce (evita reenviar filas completas al cliente). */
export type SapUploadSerialIndex = {
  serials: string[];
  materials: Record<string, string>;
  valuations: Record<string, string>;
  rowCount: number;
  /** Series normalizadas con material/valoración contradictoria (excluidas del índice). */
  conflictSerials: string[];
  equivalentDuplicateRows: number;
  conflictCount: number;
  /** Variantes originales por serie en conflicto (para persistencia / reporte). */
  conflictVariants: SapSerialConflictVariant[];
  equivalentDuplicateVariants: SapSerialConflictVariant[];
  invalidLengthVariants: SapSerialConflictVariant[];
};

export type SapInconsistencyType =
  | 'CONFLICTO_MATERIAL'
  | 'CONFLICTO_VALORACION'
  | 'CONFLICTO_MATERIAL_VALORACION'
  | 'DUPLICADO_EQUIVALENTE'
  | 'LONGITUD_INVALIDA';

export type SapSerialConflictVariant = {
  serialNormalized: string;
  serialRaw: string;
  excelRowNumber: number;
  material: string;
  materialText: string;
  centro: string;
  almacen: string;
  lote: string;
  loteStock: string;
  valuation: string;
  statusSap: string;
  inconsistencyType: SapInconsistencyType;
};

export type SapSerialConflictReport = {
  duplicateExactRows: number;
  conflictCount: number;
  conflictSerials: string[];
  conflictVariants: SapSerialConflictVariant[];
  equivalentDuplicateVariants: SapSerialConflictVariant[];
  invalidLengthVariants: SapSerialConflictVariant[];
};

function classifyConflictType(
  materials: Set<string>,
  valuations: Set<string>
): Exclude<SapInconsistencyType, 'DUPLICADO_EQUIVALENTE' | 'LONGITUD_INVALIDA'> {
  const matConflict = materials.size > 1;
  const valConflict = valuations.size > 1;
  if (matConflict && valConflict) return 'CONFLICTO_MATERIAL_VALORACION';
  if (matConflict) return 'CONFLICTO_MATERIAL';
  return 'CONFLICTO_VALORACION';
}

/**
 * Analiza duplicados equivalentes e inconsistencias SAP sin lanzar.
 * Las series en conflicto quedan identificadas para exclusión de staging/inventario.
 */
export function analyzeSapSerialConsistency(rows: SapUploadRow[]): SapSerialConflictReport {
  type Seen = {
    material: string;
    valuation: string;
    displaySerial: string;
    materials: Set<string>;
    valuations: Set<string>;
    variants: Array<{
      serialRaw: string;
      excelRowNumber: number;
      material: string;
      materialText: string;
      centro: string;
      almacen: string;
      lote: string;
      loteStock: string;
      valuation: string;
      statusSap: string;
    }>;
  };

  const byNorm = new Map<string, Seen>();
  const invalidLengthVariants: SapSerialConflictVariant[] = [];
  let duplicateExactRows = 0;

  rows.forEach((row, idx) => {
    const sn = String(row['Número de serie'] || '').trim();
    if (!sn) return;
    const material = extractSapMaterial(row);
    const valuation = extractSapValuation(row);
    const variant = {
      serialRaw: sn,
      excelRowNumber: idx + 2, // 1-based Excel data row (header = 1)
      material,
      materialText: String(row['Texto breve de material'] || '').trim(),
      centro: String(row['Centro'] || '').trim(),
      almacen: String(row['Almacén'] || '').trim(),
      lote: String(row['Lote'] || '').trim(),
      loteStock: String(row['Lote de stock'] || '').trim(),
      valuation,
      statusSap: String(row['Status del sistema'] || '').trim(),
    };
    if (sn.length > SAP_SERIAL_MAX_LENGTH) {
      invalidLengthVariants.push({
        serialNormalized: normalizeSerial(sn) || sn,
        serialRaw: sn,
        excelRowNumber: variant.excelRowNumber,
        material: variant.material,
        materialText: variant.materialText,
        centro: variant.centro,
        almacen: variant.almacen,
        lote: variant.lote,
        loteStock: variant.loteStock,
        valuation: variant.valuation,
        statusSap: variant.statusSap,
        inconsistencyType: 'LONGITUD_INVALIDA',
      });
      return;
    }
    const norm = normalizeSerial(sn);
    if (!norm) return;
    const prev = byNorm.get(norm);
    if (!prev) {
      byNorm.set(norm, {
        material,
        valuation,
        displaySerial: sn,
        materials: new Set(material ? [material] : []),
        valuations: new Set(valuation ? [valuation] : []),
        variants: [variant],
      });
      return;
    }
    prev.variants.push(variant);
    if (material) prev.materials.add(material);
    if (valuation) prev.valuations.add(valuation);
    if (prev.material === material && prev.valuation === valuation) {
      duplicateExactRows += 1;
      return;
    }
  });

  const conflictSerials: string[] = [];
  const conflictVariants: SapSerialConflictVariant[] = [];
  const equivalentDuplicateVariants: SapSerialConflictVariant[] = [];

  for (const [norm, seen] of byNorm) {
    const matConflict = seen.materials.size > 1;
    const valConflict = seen.valuations.size > 1;
    const pushVariant = (
      v: Seen['variants'][number],
      inconsistencyType: SapInconsistencyType
    ): SapSerialConflictVariant => ({
      serialNormalized: norm,
      serialRaw: v.serialRaw,
      excelRowNumber: v.excelRowNumber,
      material: v.material,
      materialText: v.materialText,
      centro: v.centro,
      almacen: v.almacen,
      lote: v.lote,
      loteStock: v.loteStock,
      valuation: v.valuation,
      statusSap: v.statusSap,
      inconsistencyType,
    });
    if (!matConflict && !valConflict) {
      if (seen.variants.length > 1) {
        for (const v of seen.variants) {
          equivalentDuplicateVariants.push(pushVariant(v, 'DUPLICADO_EQUIVALENTE'));
        }
      }
      continue;
    }
    conflictSerials.push(norm);
    const inconsistencyType = classifyConflictType(seen.materials, seen.valuations);
    for (const v of seen.variants) {
      conflictVariants.push(pushVariant(v, inconsistencyType));
    }
  }

  return {
    duplicateExactRows,
    conflictCount: conflictSerials.length,
    conflictSerials,
    conflictVariants,
    equivalentDuplicateVariants,
    invalidLengthVariants,
  };
}

/**
 * @deprecated Prefer analyzeSapSerialConsistency (soft-fail). Kept for callers that
 * only need duplicateExactRows / conflictCount; no longer throws on conflicts.
 */
export function assertSapSerialIndexConsistency(rows: SapUploadRow[]): SapSerialConflictReport {
  return analyzeSapSerialConsistency(rows);
}

export function buildSapSerialIndex(rows: SapUploadRow[]): SapUploadSerialIndex {
  const report = analyzeSapSerialConsistency(rows);
  const conflictNorm = new Set(report.conflictSerials);
  const serialSet = new Set<string>();
  const materials: Record<string, string> = {};
  const valuations: Record<string, string> = {};
  for (const row of rows) {
    const sn = String(row['Número de serie'] || '').trim();
    if (!sn || sn.length > SAP_SERIAL_MAX_LENGTH) continue;
    const norm = normalizeSerial(sn);
    if (!norm || conflictNorm.has(norm)) continue;
    serialSet.add(sn);
    const mat = extractSapMaterial(row);
    if (mat && !materials[sn]) materials[sn] = mat;
    const valoracion = extractSapValuation(row);
    if (valoracion && !valuations[sn]) valuations[sn] = valoracion;
  }
  const serials = Array.from(serialSet);
  if (serials.length === 0 && report.conflictCount === 0) {
    throw new Error('No se encontraron números de serie válidos en el archivo.');
  }
  if (serials.length === 0 && report.conflictCount > 0) {
    throw new Error(
      `Todas las series del archivo tienen inconsistencias SAP (${report.conflictCount}). No hay series válidas para publicar.`
    );
  }
  return {
    serials,
    materials,
    valuations,
    rowCount: rows.length,
    conflictSerials: report.conflictSerials,
    equivalentDuplicateRows: report.duplicateExactRows,
    conflictCount: report.conflictCount,
    conflictVariants: report.conflictVariants,
    equivalentDuplicateVariants: report.equivalentDuplicateVariants,
    invalidLengthVariants: report.invalidLengthVariants,
  };
}

function isExcelFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.xlsx') || lower.endsWith('.xls');
}

/** Parseo en servidor o tests a partir de buffer + nombre de archivo. */
export async function parseSapUploadBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedSapUpload & SapUploadSerialIndex> {
  const isExcel = isExcelFileName(fileName);

  if (isExcel) {
    const hash = await sha256Hex(buffer);
    const { rows, headers } = parseXlsxBuffer(buffer);
    const missing = validateSapHeaders(headers);
    if (missing.length > 0) {
      throw new Error(`Estructura inválida. Faltan las columnas: ${missing.join(', ')}`);
    }
    if (rows.length === 0) {
      throw new Error('No hay filas con Número de serie en el archivo Excel.');
    }
    const index = buildSapSerialIndex(rows);
    return { rows, hash, format: 'xlsx', ...index };
  }

  const text = new TextDecoder('utf-8').decode(buffer);
  const hash = await sha256Hex(text);
  const rows = parseCsvText(text);
  const parsed = Papa.parse(text, { header: true, skipEmptyLines: true });
  const headers = (parsed.meta.fields || []).map(normalizeSapHeader);
  const missing = validateSapHeaders(headers);
  if (missing.length > 0) {
    throw new Error(`Estructura inválida. Faltan las columnas: ${missing.join(', ')}`);
  }
  const index = buildSapSerialIndex(rows);
  return { rows, hash, format: 'csv', ...index };
}

/** Lee CSV o Excel SAP exportado y valida columnas obligatorias. */
export async function parseSapUploadFile(file: File): Promise<ParsedSapUpload> {
  const buffer = await file.arrayBuffer();
  const parsed = await parseSapUploadBuffer(buffer, file.name);
  return { rows: parsed.rows, hash: parsed.hash, format: parsed.format };
}
