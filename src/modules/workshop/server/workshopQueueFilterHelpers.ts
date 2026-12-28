import {
  formatWorkshopStageHistoryLabel,
  seriesSlotsFromRow,
} from '@/modules/workshop/shared/workshopSeriesDisplay';
import {
  enrichWorkshopTaskDisplayLabels,
  type WorkshopTaskLabelSources,
} from '@/modules/workshop/shared/workshopTaskLabels';
import {
  matchesWorkshopQueueExcelFilters,
  workshopQueueCellValue,
  workshopQueueUniqueValues,
  type WorkshopQueueExcelFilters,
  type WorkshopQueueFilterCol,
  type WorkshopQueueRow,
} from '@/modules/workshop/shared/workshopQueueColumnFilters';
import { normalizeCatalogLabel } from '@/shared/catalogs/normalizeCatalogName';

export const workshopQueueIngressLabel = (count: number): string => {
  const n = Number(count) || 1;
  if (n <= 1) return '1.er ingreso';
  return `${n}.º ingreso`;
};

export const workshopQueueSeriesAt = (row: WorkshopQueueRow, index: number): string | null => {
  const slots = row.all_sns?.length
    ? row.all_sns
    : seriesSlotsFromRow(row as { serial_number?: string; s2?: string; s3?: string; s4?: string });
  const v = slots[index];
  return v ? String(v) : null;
};

export function workshopQueueFilterHelpers() {
  return {
    seriesAt: workshopQueueSeriesAt,
    ingressLabel: workshopQueueIngressLabel,
  };
}

export function workshopGroupToQueueRow(
  group: Record<string, unknown>,
  catalog: WorkshopTaskLabelSources,
  skuLabel?: string,
): WorkshopQueueRow {
  const displayAt = group.stage_entered_at || group.updated_at;
  const catalogLabels = enrichWorkshopTaskDisplayLabels(group, catalog);
  const displayAtDate = displayAt ? new Date(String(displayAt)) : null;

  return {
    id: String((group.service_orders as { os_label?: string } | null)?.os_label || group.id || '—'),
    dbId: String(group.service_order_id || group.id || ''),
    groupId: String(group.service_order_id || group.id || ''),
    sn: String(
      (group.all_sns as string[] | undefined)?.[0] || group.serial_number || 'S/N',
    ),
    all_sns:
      (group.all_sns as string[] | undefined)?.length
        ? (group.all_sns as string[])
        : [String(group.serial_number || '')].filter(Boolean),
    tecnologia: normalizeCatalogLabel(
      (group.models as { technologies?: { name?: string } } | null)?.technologies?.name ||
        'EQUIPO',
    ),
    marca: normalizeCatalogLabel((group.brands as { name?: string } | null)?.name || 'Desconocida'),
    modelo: normalizeCatalogLabel((group.models as { name?: string } | null)?.name || 'S/N'),
    boxCode: String(group.source_box_code || (group.boxes as { box_code?: string } | null)?.box_code || '—'),
    dispatchedSkuLabel: skuLabel || '',
    ingress_count: Number(group.ingress_count) || 1,
    fecha: displayAtDate
      ? displayAtDate.toLocaleDateString('es-GT', {
          day: 'numeric',
          month: 'numeric',
          year: 'numeric',
        })
      : '—',
    hora: displayAtDate
      ? displayAtDate.toLocaleTimeString('es-GT', { hour: 'numeric', minute: '2-digit' })
      : '',
    passed_repair: Boolean(group.passed_repair),
    passed_reacond: Boolean(group.passed_reacond),
    current_status: String(group.current_status || ''),
    ...catalogLabels,
    scrapResponsableLabel: String(group.scrap_marked_by_name || '').trim() || '—',
    series_sap_by_sn:
      (group.series_sap_by_sn as Record<string, string | null> | undefined) ?? {},
  };
}

export function workshopGroupMatchesServerFilters(
  group: Record<string, unknown>,
  catalog: WorkshopTaskLabelSources,
  skuByOs: Record<string, string>,
  excelFilters: WorkshopQueueExcelFilters | null | undefined,
): boolean {
  if (!excelFilters) return true;
  const helpers = workshopQueueFilterHelpers();
  const row = workshopGroupToQueueRow(
    group,
    catalog,
    skuByOs[String(group.service_order_id || group.id || '')],
  );
  return matchesWorkshopQueueExcelFilters(row, excelFilters, helpers);
}

export function sortWorkshopGroups<T extends Record<string, unknown>>(
  groups: T[],
  sortCol: WorkshopQueueFilterCol | null | undefined,
  sortDir: 'asc' | 'desc' | null | undefined,
  catalog: WorkshopTaskLabelSources,
  skuByOs: Record<string, string>,
): T[] {
  if (!sortCol || !sortDir) return groups;
  const helpers = workshopQueueFilterHelpers();
  return [...groups].sort((a, b) => {
    const ar = workshopGroupToQueueRow(a, catalog, skuByOs[String(a.service_order_id || a.id || '')]);
    const br = workshopGroupToQueueRow(b, catalog, skuByOs[String(b.service_order_id || b.id || '')]);
    const av = workshopQueueCellValue(ar, sortCol, helpers);
    const bv = workshopQueueCellValue(br, sortCol, helpers);
    const cmp = av.localeCompare(bv, 'es', { sensitivity: 'base', numeric: true });
    return sortDir === 'asc' ? cmp : -cmp;
  });
}

export function workshopQueueUniqueValuesFromGroups(
  groups: Record<string, unknown>[],
  col: WorkshopQueueFilterCol,
  catalog: WorkshopTaskLabelSources,
  skuByOs: Record<string, string>,
): string[] {
  const helpers = workshopQueueFilterHelpers();
  const rows = groups.map((g) =>
    workshopGroupToQueueRow(g, catalog, skuByOs[String(g.service_order_id || g.id || '')]),
  );
  return workshopQueueUniqueValues(rows, col, helpers);
}