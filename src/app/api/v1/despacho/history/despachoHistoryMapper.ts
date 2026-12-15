/** @deprecated Listado paginado server-side (DSP-PERF-001). */
export const DESPACHO_HISTORY_DEFAULT_LIMIT = 200;
/** @deprecated */
export const DESPACHO_HISTORY_MAX_LIMIT = 400;
/** Solo rutas legacy / detalle; el listado ya no incluye series. */
export const DESPACHO_HISTORY_MAX_SERIES_PER_DISPATCH = 48;

export const DESPACHO_HISTORY_DEFAULT_PAGE_SIZE = 25;
export const DESPACHO_HISTORY_MAX_PAGE_SIZE = 100;
export const DESPACHO_HISTORY_ALLOWED_PAGE_SIZES = [25, 50, 100] as const;

export type DispatchItemRow = {
  series_id?: string;
  series?: { service_order_id?: string | null; serial_number?: string | null } | null;
};

export function countEquiposByOs(items: DispatchItemRow[] | null | undefined): number {
  if (!items?.length) return 0;
  const keys = new Set<string>();
  for (const it of items) {
    const os = it.series?.service_order_id;
    if (os) keys.add(`os:${os}`);
    else if (it.series_id) keys.add(`s:${it.series_id}`);
  }
  return keys.size;
}

export function seriesNumbersFromItems(
  items: DispatchItemRow[] | null | undefined,
  max = DESPACHO_HISTORY_MAX_SERIES_PER_DISPATCH,
): string[] {
  if (!items?.length) return [];
  const set = new Set<string>();
  for (const it of items) {
    const sn = String(it.series?.serial_number || '').trim().toUpperCase();
    if (sn) set.add(sn);
    if (set.size >= max) break;
  }
  return [...set];
}

export function parseDespachoHistoryLimit(raw: string | null): number {
  if (!raw) return DESPACHO_HISTORY_DEFAULT_LIMIT;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return DESPACHO_HISTORY_DEFAULT_LIMIT;
  return Math.min(n, DESPACHO_HISTORY_MAX_LIMIT);
}

export function parseDespachoHistoryPageSize(
  raw: string | null,
  fallback: number = DESPACHO_HISTORY_DEFAULT_PAGE_SIZE,
): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  if ((DESPACHO_HISTORY_ALLOWED_PAGE_SIZES as readonly number[]).includes(n)) {
    return n;
  }
  return Math.min(n, DESPACHO_HISTORY_MAX_PAGE_SIZE);
}