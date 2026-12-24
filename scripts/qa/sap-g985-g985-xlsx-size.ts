/**
 * Generación XLSX G985 con filas válidas y tamaño objetivo (bytes en disco, comprimido).
 */
import { statSync } from 'node:fs';
import * as XLSX from 'xlsx';

export const G985_HEADERS = [
  'Material',
  'Texto breve de material',
  'Número de serie',
  'Centro',
  'Almacén',
  'Lote',
  'Status del sistema',
  'Modificado el',
  'Modificado por',
  'Creado el',
  'Autor',
  'Lote de stock',
] as const;

export function serialAt(i: number): string {
  return String(13_000_000_000 + i);
}

function buildRow(i: number) {
  return {
    Material: '1005749',
    'Texto breve de material': 'BENCH G985',
    'Número de serie': serialAt(i),
    Centro: 'G985',
    Almacén: 'G000',
    Lote: 'VALORADO',
    'Status del sistema': 'ALMA',
    'Modificado el': '2026-12-07',
    'Modificado por': 'QA',
    'Creado el': '2026-12-01',
    Autor: 'QA',
    'Lote de stock': 'VALORADO',
  };
}

export function writeG985Xlsx(path: string, rows: number): number {
  const data = Array.from({ length: rows }, (_, i) => buildRow(i));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'G985');
  XLSX.writeFile(wb, path, { bookType: 'xlsx', compression: true });
  return statSync(path).size;
}

/** Aproximación tamaño descomprimido (sheet XML dentro del zip). */
export function estimateXlsxUncompressedBytes(rowCount: number): number {
  return rowCount * 180;
}

/**
 * Más filas G985 válidas hasta acercarse a targetBytes sin padding artificial.
 * Límite superior por defecto: ~520k filas (~50 MiB típico en bench local).
 */
export function growG985XlsxToTargetBytes(
  path: string,
  targetBytes: number,
  opts?: { minRows?: number; maxRows?: number }
): { rows: number; fileBytes: number; estimatedUncompressedBytes: number } {
  const minRows = opts?.minRows ?? 1_000;
  const maxRows = opts?.maxRows ?? 520_000;
  const probeRows = 8_000;
  const probeBytes = writeG985Xlsx(path, probeRows);
  const bytesPerRow = probeBytes / probeRows;
  const estimate = Math.floor(targetBytes / bytesPerRow);
  let lo = Math.max(minRows, Math.floor(estimate * 0.92));
  let hi = Math.min(maxRows, Math.ceil(estimate * 1.08));
  let bestRows = probeRows;
  let bestBytes = probeBytes;
  if (bestBytes > targetBytes) {
    bestRows = minRows;
    bestBytes = writeG985Xlsx(path, minRows);
  }
  if (bestBytes >= targetBytes) {
    return {
      rows: bestRows,
      fileBytes: bestBytes,
      estimatedUncompressedBytes: estimateXlsxUncompressedBytes(bestRows),
    };
  }
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const bytes = writeG985Xlsx(path, mid);
    if (bytes <= targetBytes) {
      bestRows = mid;
      bestBytes = bytes;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return {
    rows: bestRows,
    fileBytes: bestBytes,
    estimatedUncompressedBytes: estimateXlsxUncompressedBytes(bestRows),
  };
}