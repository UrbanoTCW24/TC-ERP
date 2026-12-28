import type { ExcelFilterSelection } from '@/components/molecules/ExcelColumnFilter';
import {
  createEmptyWorkshopQueueExcelFilters,
  hasActiveWorkshopQueueExcelFilters,
  type WorkshopQueueExcelFilters,
  type WorkshopQueueFilterCol,
  type WorkshopQueueTabId,
} from '@/modules/workshop/shared/workshopQueueColumnFilters';

/** JSON-safe excel filters para query string. */
export type WorkshopQueueExcelFiltersWire = Partial<
  Record<WorkshopQueueFilterCol, string[] | null>
>;

export function serializeWorkshopExcelFilters(
  filters: WorkshopQueueExcelFilters,
): WorkshopQueueExcelFiltersWire | null {
  if (!hasActiveWorkshopQueueExcelFilters(filters)) return null;
  const wire: WorkshopQueueExcelFiltersWire = {};
  for (const col of Object.keys(filters) as WorkshopQueueFilterCol[]) {
    const sel = filters[col];
    if (sel == null || sel.size === 0) continue;
    wire[col] = [...sel];
  }
  return Object.keys(wire).length > 0 ? wire : null;
}

export function parseWorkshopExcelFiltersWire(
  tab: WorkshopQueueTabId,
  wire: WorkshopQueueExcelFiltersWire | null | undefined,
): WorkshopQueueExcelFilters {
  const filters = createEmptyWorkshopQueueExcelFilters(tab);
  if (!wire) return filters;
  for (const col of Object.keys(wire) as WorkshopQueueFilterCol[]) {
    const values = wire[col];
    if (!values?.length) continue;
    filters[col] = new Set(values) as ExcelFilterSelection;
  }
  return filters;
}

export function parseWorkshopExcelFiltersParam(
  tab: WorkshopQueueTabId,
  raw: string | null | undefined,
): WorkshopQueueExcelFilters {
  if (!raw?.trim()) return createEmptyWorkshopQueueExcelFilters(tab);
  try {
    const parsed = JSON.parse(raw) as WorkshopQueueExcelFiltersWire;
    return parseWorkshopExcelFiltersWire(tab, parsed);
  } catch {
    return createEmptyWorkshopQueueExcelFilters(tab);
  }
}