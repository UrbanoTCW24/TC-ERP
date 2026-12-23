import { isPrediagnosticoBackfillNotes } from './prediagnosticoBackfillMarkers';

export type PrediagWarehouseRow = {
  dictamen?: string | null;
  clase_carcasa?: string | null;
  observaciones?: string | null;
};

/** Pre-diagnóstico operador (CAC / OS), no filas sintéticas CHG-015. */
export function isOperatorPrediagnosticoComplete(row: PrediagWarehouseRow | null | undefined): boolean {
  if (!row) return false;
  if (isPrediagnosticoBackfillNotes(row.observaciones)) return false;
  const dictamen = String(row.dictamen ?? '').trim();
  const clase = String(row.clase_carcasa ?? '').trim();
  return dictamen.length > 0 && clase.length > 0;
}

/** Una serie bloqueada en ingreso físico a bodega (CAC). */
export function formatCacSeriesPrediagBlock(serial: string): string {
  const sn = serial.trim() || '—';
  return `Serie ${sn}: complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.`;
}

export function formatCacWarehousePrediagError(blockedSerials: string[]): string {
  const unique = [...new Set(blockedSerials.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  if (unique.length === 0) {
    return formatCacSeriesPrediagBlock('—');
  }
  const lines = unique.slice(0, 5).map(formatCacSeriesPrediagBlock);
  const tail =
    unique.length > 5 ? ` (+${unique.length - 5} serie(s) más con el mismo requisito).` : '';
  return lines.join(' ') + tail;
}

/** Bloqueo al finalizar cajas PX hacia bodega. */
export const PX_FINALIZE_PREDIAG_MESSAGE = 'Complete el prediagnóstico en Recepción PX';

export function formatPxPrediagFinalizeBlock(missingCount: number, sampleSerials: string[]): string {
  const sample =
    sampleSerials.length > 0
      ? sampleSerials
          .slice(0, 5)
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ')
      : '';
  const pending = sample ? ` Series pendientes: ${sample}.` : '';
  return `${PX_FINALIZE_PREDIAG_MESSAGE}. Faltan ${missingCount} equipo(s).${pending}`;
}

/** @deprecated Use formatCacWarehousePrediagError */
export const CAC_WAREHOUSE_PREDIAG_MESSAGE =
  'Complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.';

/** @deprecated Use PX_FINALIZE_PREDIAG_MESSAGE */
export const PX_FINALIZE_PREDIAG_MESSAGE_PREFIX = PX_FINALIZE_PREDIAG_MESSAGE;