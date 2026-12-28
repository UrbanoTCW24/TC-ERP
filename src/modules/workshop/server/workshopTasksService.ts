import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CAT_DIAGNOSTIC_REPAIR_SELECT,
  CAT_DIAGNOSTIC_TECHNOLOGY_SELECT,
  CAT_DIAGNOSTIC_SELECT,
} from '@/shared/constants/dbProjections';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import {
  parseWorkshopSearchTokens,
  sanitizeWorkshopSearchToken,
} from '@/modules/workshop/shared/workshopSearch';
import { resolveEntrySource } from '@/modules/workshop/shared/entrySource';
import {
  collectWorkshopCatalogIds,
  parseWorkshopEvaluationNotes,
} from '@/modules/workshop/shared/workshopHistoryDisplay';
import { formatWorkshopScrapOriginStage } from '@/modules/workshop/shared/workshopTaskLabels';
import {
  finalizeWorkshopGroupSeriesOrder,
  hasNonEmptyCatalogIdList,
  indexSeriesSapBySn,
  resolveWorkshopHistorialFlags,
  seriesSlotsFromRow,
} from '@/modules/workshop/shared/workshopSeriesDisplay';
import {
  buildCatalogNameLookup,
  dedupeCatalogByName,
} from '@/shared/catalogs/catalogNameDedup';
import {
  formatListoOsCursor,
  parseListoOsCursor,
  sliceListoOsPage,
} from '@/modules/workshop/server/listoOsPageCursor';
import { loadWorkshopTreatmentEvidence } from '@/modules/workshop/server/workshopTreatmentEvidence';
import type { WorkshopQueueExcelFilters, WorkshopQueueFilterCol } from '@/modules/workshop/shared/workshopQueueColumnFilters';
import {
  buildFilteredWorkshopTaskPage,
  fetchAllWorkshopQueueFilterValues,
  fetchWorkshopQueueColumnValues,
  fetchWorkshopQueueTechModelFacets,
  filterQueueOsIdsByTechnologyModel,
  hasWorkshopServerFilters,
  type WorkshopTasksServerFilterOpts,
} from '@/modules/workshop/server/workshopQueueServerPipeline';
import {
  sortWorkshopGroups,
  workshopGroupMatchesServerFilters,
} from '@/modules/workshop/server/workshopQueueFilterHelpers';
import { listDispatchedSkusByServiceOrders } from '@/modules/parts/server/partsService';

/** Equipo Listo: conteo con auditoría (count_workshop_os_all_tabs.listo), no el status crudo. */
export function listoCountFromAllTabs(totals: unknown): number | null {
  if (!totals || typeof totals !== 'object' || !('listo' in totals)) return null;
  const n = Number((totals as { listo: unknown }).listo);
  return Number.isFinite(n) ? n : null;
}

export type WorkshopTabId =
  | 'diagnostico'
  | 'reparacion'
  | 'esperando_partes'
  | 'reacondicionado'
  | 'qc'
  | 'l3'
  | 'scraps'
  | 'listo';

const TAB_TO_STATUS: Record<Exclude<WorkshopTabId, 'listo'>, string> = {
  diagnostico: 'in_workshop',
  reparacion: 'in_qc',
  esperando_partes: 'waiting_parts',
  reacondicionado: 'ready_to_dispatch',
  qc: 'in_validation',
  l3: 'in_control_warehouse',
  scraps: 'irreparable',
};

const STATUS_TO_TAB: Record<string, WorkshopTabId> = {
  in_workshop: 'diagnostico',
  in_qc: 'reparacion',
  waiting_parts: 'esperando_partes',
  ready_to_dispatch: 'reacondicionado',
  in_validation: 'qc',
  in_control_warehouse: 'l3',
  irreparable: 'scraps',
  scrap: 'scraps',
  in_central_warehouse: 'listo',
};

export const WORKSHOP_TAB_LABELS: Record<WorkshopTabId, string> = {
  diagnostico: 'Diagnóstico',
  reparacion: 'Reparación',
  esperando_partes: 'Esperando Partes',
  reacondicionado: 'Reacondicionado',
  qc: 'Control de Calidad',
  l3: 'L3 (Avanzado)',
  scraps: 'SCRAPS',
  listo: 'Equipo Listo',
};

const WORKSHOP_QUEUE_STATUSES = Object.values(TAB_TO_STATUS);

const TALLER_WORKSHOP_AUDIT_ACTIONS = new Set([
  'INGRESO A TALLER',
  'DIAGNÓSTICO INICIAL COMPLETADO',
  'REPARACIÓN COMPLETADA',
  'REPARACIÓN L3 COMPLETADA',
  'CONTROL DE CALIDAD COMPLETADO',
  'REACONDICIONADO COMPLETADO',
  'TRASLADO MASIVO A TALLER',
]);

const WORKSHOP_AUDIT_ACTIONS_LIST = [...TALLER_WORKSHOP_AUDIT_ACTIONS];

const WORKSHOP_SERIES_SELECT = `
  id,
  serial_number,
  s2,
  s3,
  s4,
  service_order_id,
  current_status,
  current_box_id,
  updated_at,
  brand_id,
  model_id,
  material,
  valuation,
  entry_source,
  models (
    id,
    name,
    technology_id,
    technologies ( id, name )
  ),
  brands ( id, name ),
  service_orders (
    id,
    os_label,
    main_serial,
    reception_guide_id,
    sap_transfer_id,
    reception_guides ( guide_number, agency )
  ),
  receptions:current_reception_id (
    guide_number,
    notes,
    carrier,
    source,
    reception_guides ( guide_number, agency )
  ),
  boxes ( box_code, rack_location ),
  ingress_count,
  current_diagnostics,
  sap_status
`;

export type WorkshopLocateResult = {
  found: boolean;
  tab: WorkshopTabId | null;
  tabLabel: string | null;
  status: string | null;
  osLabel: string | null;
  serial: string | null;
  serviceOrderId: string | null;
  /**
   * Stock en Bodega Central / recepción sin ingreso a Taller.
   * No mapear a pestaña Equipo Listo (esa cola exige auditoría QC/taller).
   */
  outsideWorkshop?: boolean;
  locationLabel?: string | null;
  message?: string | null;
  boxCode?: string | null;
  rack?: string | null;
};

function sanitizeWorkshopSearch(raw: string): string {
  return sanitizeWorkshopSearchToken(raw);
}

function postgrestInList(tokens: string[]): string {
  return tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(',');
}

/** Busca serie/OS dentro de una pestaña — 1 token (OS/serie) o hasta 25 series pegadas. */
async function searchWorkshopSeriesInTab(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  rawQuery: string
): Promise<any[]> {
  const { tokens } = parseWorkshopSearchTokens(rawQuery);
  if (tokens.length === 0) return [];

  if (tokens.length === 1) {
    return searchWorkshopSeriesSingleInTab(supabase, tab, tokens[0]);
  }

  return searchWorkshopSeriesMultiInTab(supabase, tab, tokens);
}

async function searchWorkshopSeriesSingleInTab(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  query: string
): Promise<any[]> {
  // Búsqueda acotada a la pestaña (serial / s2–s4). Evita que locate() elija otra
  // fila del mismo SN en Reparación/Despacho y deje vacía la cola SCRAPS.
  const scoped = await searchWorkshopSeriesMultiInTab(supabase, tab, [query]);
  if (scoped.length > 0) return scoped;

  // Fallback: etiqueta OS u otros estados vía locate (solo si coincide el status de la pestaña)
  const located = await locateWorkshopEquipment(supabase, query);
  if (!located.found || !located.status || !located.serviceOrderId) return [];

  const expectedStatus =
    tab === 'listo' ? 'in_central_warehouse' : TAB_TO_STATUS[tab as Exclude<WorkshopTabId, 'listo'>];
  if (located.status !== expectedStatus) return [];

  // Irreparable ya en caja → no pertenece a la cola SCRAPS del Taller
  if (expectedStatus === 'irreparable' && located.boxCode) {
    return [];
  }

  let rows = await fetchWorkshopSeriesForOsIds(
    supabase,
    [located.serviceOrderId],
    located.status
  );
  if (tab === 'listo') {
    rows = await attachWorkshopAuditFlags(supabase, rows, 'listo');
  }
  rows = await enrichWorkshopRowsBeforeGroup(supabase, rows, tab);
  return finalizeWorkshopTaskGroups(supabase, groupWorkshopSeriesRows(rows));
}

async function searchWorkshopSeriesMultiInTab(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  tokens: string[]
): Promise<any[]> {
  const status =
    tab === 'listo' ? 'in_central_warehouse' : TAB_TO_STATUS[tab as Exclude<WorkshopTabId, 'listo'>];
  const inList = postgrestInList(tokens);

  let searchQ = supabase
    .from('series')
    .select('id, service_order_id, serial_number, current_status')
    .eq('current_status', status)
    .or(
      `serial_number.in.(${inList}),s2.in.(${inList}),s3.in.(${inList}),s4.in.(${inList})`
    )
    .limit(BATCH_LIMITS.WORKSHOP_SEARCH_MAX_SERIALS * 4);
  if (status === 'irreparable') {
    searchQ = searchQ.is('current_box_id', null);
  }
  const { data, error } = await searchQ;

  if (error) {
    console.error('[workshop/server] multi-serial search:', error.message);
    throw error;
  }

  const osIds = [
    ...new Set(
      (data || [])
        .map((r) => r.service_order_id as string | null)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  // Unidad completa: cargar TODAS las series de cada OS en esta etapa
  let rows = await fetchWorkshopSeriesForOsIds(supabase, osIds, status);

  // Series huérfanas (sin OS) que matchearon el token
  const orphanIds = (data || [])
    .filter((r) => !r.service_order_id)
    .map((r) => String(r.id));
  if (orphanIds.length > 0) {
    let orphanQ = supabase
      .from('series')
      .select(WORKSHOP_SERIES_SELECT)
      .in('id', orphanIds)
      .eq('current_status', status);
    if (status === 'irreparable') {
      orphanQ = orphanQ.is('current_box_id', null);
    }
    const { data: orphans } = await orphanQ;
    if (orphans?.length) {
      rows = [
        ...rows,
        ...(status === 'irreparable'
          ? orphans.filter((row) => !isSeriesAlreadyInScrapBox(row))
          : orphans),
      ];
    }
  }

  if (tab === 'listo') {
    rows = await attachWorkshopAuditFlags(supabase, rows, 'listo');
  }
  rows = await enrichWorkshopRowsBeforeGroup(supabase, rows, tab);
  return finalizeWorkshopTaskGroups(supabase, groupWorkshopSeriesRows(rows));
}

const EMPTY_LOCATE: WorkshopLocateResult = {
  found: false,
  tab: null,
  tabLabel: null,
  status: null,
  osLabel: null,
  serial: null,
  serviceOrderId: null,
  outsideWorkshop: false,
  locationLabel: null,
  message: null,
  boxCode: null,
  rack: null,
};

/** Ubica un equipo en cualquier etapa de Taller por serie u OS. */
export async function locateWorkshopEquipment(
  supabase: SupabaseClient,
  rawQuery: string
): Promise<WorkshopLocateResult> {
  const query = sanitizeWorkshopSearch(rawQuery);
  if (!query) return { ...EMPTY_LOCATE };

  const seriesSelect =
    'id, serial_number, s2, s3, s4, current_status, current_box_id, service_order_id, ingress_count, boxes(box_code, rack_location), service_orders(os_label)';

  // Igualdad primero (índice en serial) antes de ILIKE con comodines en toda la tabla.
  const { data: exactSerial } = await supabase
    .from('series')
    .select(seriesSelect)
    .or(
      `serial_number.eq.${query},s2.eq.${query},s3.eq.${query},s4.eq.${query}`
    )
    .limit(10);

  const { data: bySerial } = exactSerial?.length
    ? { data: exactSerial }
    : await supabase
        .from('series')
        .select(seriesSelect)
        .or(
          `serial_number.ilike.%${query}%,s2.ilike.%${query}%,s3.ilike.%${query}%,s4.ilike.%${query}%`
        )
        .order('updated_at', { ascending: false })
        .limit(25);

  const qUpper = query.toUpperCase();
  const rankHit = (row: {
    serial_number?: string | null;
    s2?: string | null;
    s3?: string | null;
    s4?: string | null;
    current_status?: string | null;
    current_box_id?: string | null;
  }): number => {
    const fields = [row.serial_number, row.s2, row.s3, row.s4].map((s) =>
      String(s || '').toUpperCase()
    );
    const exact = fields.some((f) => f === qUpper) ? 100 : fields.some((f) => f.includes(qUpper)) ? 10 : 0;
    const status = String(row.current_status || '');
    const unboxedScrap = status === 'irreparable' && !row.current_box_id ? 50 : 0;
    // Ya en Bodega SCRAPS: no priorizar para cola Taller.
    const boxedScrap = 0;
    return exact + unboxedScrap + boxedScrap;
  };

  const ranked = [...(bySerial || [])].sort((a, b) => rankHit(b) - rankHit(a));
  let hit = ranked[0] ?? null;

  if (!hit) {
    const { data: osRows } = await supabase
      .from('service_orders')
      .select('id, os_label')
      .ilike('os_label', `%${query}%`)
      .limit(5);
    const osId = osRows?.[0]?.id;
    if (osId) {
      const { data: byOs } = await supabase
        .from('series')
        .select(seriesSelect)
        .eq('service_order_id', osId)
        .order('updated_at', { ascending: false })
        .limit(25);
      const osRanked = [...(byOs || [])].sort((a, b) => rankHit(b) - rankHit(a));
      hit = osRanked[0] ?? null;
    }
  }

  if (!hit) return { ...EMPTY_LOCATE };

  const status = String(hit.current_status || '');
  const osLabel = (hit.service_orders as { os_label?: string } | null)?.os_label || null;
  const box = hit.boxes as { box_code?: string | null; rack_location?: string | null } | null;
  const boxCode = box?.box_code ? String(box.box_code) : null;
  const rack = box?.rack_location ? String(box.rack_location) : null;

  // Bodega central ≠ Equipo Listo: solo con auditoría de Taller/QC entra a esa cola.
  if (status === 'in_central_warehouse') {
    const auditIds = await loadWorkshopAuditIds(supabase, [String(hit.id)]);
    const hasWorkshopAudit = auditIds.has(String(hit.id));
    const warehouseOnly = isWarehouseStockOnlyInCentral({
      current_status: status,
      ingress_count: hit.ingress_count as number | null,
      boxes: box,
      has_workshop_audit: hasWorkshopAudit,
    });

    if (!hasWorkshopAudit || warehouseOnly) {
      const where =
        rack || boxCode
          ? `Bodega Central${boxCode ? ` · ${boxCode}` : ''}${rack ? ` · ${rack}` : ''}`
          : 'Bodega Central';
      return {
        found: true,
        tab: null,
        tabLabel: null,
        status,
        osLabel,
        serial: hit.serial_number as string,
        serviceOrderId: (hit.service_order_id as string) || null,
        outsideWorkshop: true,
        locationLabel: where,
        message:
          'Está en Bodega Central; no ha sido despachado a Taller. No aparece en Diagnóstico ni en Equipo Listo.',
        boxCode,
        rack,
      };
    }

    return {
      found: true,
      tab: 'listo',
      tabLabel: WORKSHOP_TAB_LABELS.listo,
      status,
      osLabel,
      serial: hit.serial_number as string,
      serviceOrderId: (hit.service_order_id as string) || null,
      outsideWorkshop: false,
      locationLabel: WORKSHOP_TAB_LABELS.listo,
      message: null,
      boxCode,
      rack,
    };
  }

  // Irreparable ya en caja SCRAP → Bodega SCRAPS (no cola Taller).
  const rackUpper = (rack || '').toUpperCase();
  const codeUpper = String(boxCode || '').toUpperCase();
  const inScrapBodega =
    status === 'irreparable' &&
    Boolean(hit.current_box_id || boxCode) &&
    (rackUpper === 'SCRAP' ||
      rackUpper === 'SCRAPS' ||
      rackUpper.startsWith('SCRAP') ||
      codeUpper.startsWith('BOX-BAD') ||
      Boolean(hit.current_box_id));
  if (inScrapBodega) {
    return {
      found: true,
      tab: null,
      tabLabel: null,
      status,
      osLabel,
      serial: hit.serial_number as string,
      serviceOrderId: (hit.service_order_id as string) || null,
      outsideWorkshop: true,
      locationLabel: `Bodega SCRAPS${boxCode ? ` · ${boxCode}` : ''}`,
      message: 'Ya está en una caja de Bodega SCRAPS; no figura en la cola SCRAP del Taller.',
      boxCode,
      rack,
    };
  }

  const tab = STATUS_TO_TAB[status] ?? null;
  if (!tab) {
    return {
      found: true,
      tab: null,
      tabLabel: null,
      status,
      osLabel,
      serial: hit.serial_number as string,
      serviceOrderId: (hit.service_order_id as string) || null,
      outsideWorkshop: true,
      locationLabel: status || 'Fuera de Taller',
      message: `No está en la cola de Taller (estado: ${status || 'desconocido'}).`,
      boxCode,
      rack,
    };
  }

  return {
    found: true,
    tab,
    tabLabel: WORKSHOP_TAB_LABELS[tab],
    status,
    osLabel,
    serial: hit.serial_number as string,
    serviceOrderId: (hit.service_order_id as string) || null,
    outsideWorkshop: false,
    locationLabel: WORKSHOP_TAB_LABELS[tab],
    message: null,
    boxCode,
    rack,
  };
}

const PAGE_SIZE = 1000;
const MAX_ROWS = 20_000;
const QUEUE_PAGE_SIZE = 50;
const MAX_QUEUE_OS = 5_000;

function isRpcMissing(error: { code?: string } | null): boolean {
  return error?.code === '42883' || error?.code === 'PGRST202';
}

function workshopGroupKey(row: {
  id?: string;
  service_order_id?: string | null;
  service_orders?: { os_label?: string | null } | null;
}): string {
  if (row.service_order_id) return `so:${row.service_order_id}`;
  if (row.service_orders?.os_label) return `os:${row.service_orders.os_label}`;
  return `series:${row.id}`;
}

function serialFingerprint(sns: string[]): string {
  return [...sns].map((s) => s.toUpperCase()).sort().join('|');
}

function resolveSeriesEntrySource(row: {
  entry_source?: string | null;
  receptions?: { source?: string | null; guide_number?: string | null } | null;
  series_entry_map?: Record<string, string> | null;
  serial_number?: string | null;
}): 'cac' | 'px' | null {
  return resolveEntrySource({
    entry_source: row.entry_source,
    receptions: row.receptions,
    series_entry_map: row.series_entry_map,
    serial: row.serial_number,
    guide: row.receptions?.guide_number,
  });
}

function mergeWorkshopGroup(target: any, source: any) {
  for (const id of source.all_dbIds || [source.id]) {
    if (id && !target.all_dbIds.includes(id)) target.all_dbIds.push(id);
  }
  for (const sn of seriesSlotsFromRow(source)) {
    if (sn && !target.all_sns.includes(sn)) target.all_sns.push(sn);
  }
  indexSeriesSapBySn(target, source);
  if (!target.sn_to_series_id) target.sn_to_series_id = {};
  const srcMap = source.sn_to_series_id || {};
  for (const [sn, id] of Object.entries(srcMap)) {
    if (sn && id && !target.sn_to_series_id[sn]) target.sn_to_series_id[sn] = id;
  }
  if (!target.series_entry_map) target.series_entry_map = {};
  const srcEntryMap = source.series_entry_map || {};
  for (const [sn, src] of Object.entries(srcEntryMap)) {
    if (sn && src && !target.series_entry_map[sn]) target.series_entry_map[sn] = src;
  }
  if (!target.entry_source && source.entry_source) {
    target.entry_source = source.entry_source;
  }
  if (!target.source_box_code && source.source_box_code) {
    target.source_box_code = source.source_box_code;
  }
  if (!target.service_orders?.os_label && source.service_orders?.os_label) {
    target.service_orders = source.service_orders;
  }
  if (!target.service_order_id && source.service_order_id) {
    target.service_order_id = source.service_order_id;
  }
  // Material/Valoración SAP: tomar el primero no vacío entre series hermanas (S1–S4).
  if (!String(target.material || '').trim() && String(source.material || '').trim()) {
    target.material = source.material;
  }
  if (!String(target.valuation || '').trim() && String(source.valuation || '').trim()) {
    target.valuation = source.valuation;
  }
  // Fecha de ingreso a la etapa: preferir la más reciente entre series hermanas.
  target.stage_entered_at = maxIsoTimestamp(target.stage_entered_at, source.stage_entered_at);
  const srcDiags = Array.isArray(source.current_diagnostics) ? source.current_diagnostics : [];
  const tgtDiags = Array.isArray(target.current_diagnostics) ? target.current_diagnostics : [];
  if (tgtDiags.length === 0 && srcDiags.length > 0) {
    target.current_diagnostics = srcDiags;
  }
  mergeWorkshopCatalogIdField(target, source, 'current_repairs');
  mergeWorkshopCatalogIdField(target, source, 'current_reacondicionado');
  if (!target.l3_reason_text && source.l3_reason_text) {
    target.l3_reason_text = source.l3_reason_text;
  }
  if (!target.scrap_origin_stage && source.scrap_origin_stage) {
    target.scrap_origin_stage = source.scrap_origin_stage;
  }
  if (!target.scrap_reason_text && source.scrap_reason_text) {
    target.scrap_reason_text = source.scrap_reason_text;
  }
  if (!target.scrap_marked_by_name && source.scrap_marked_by_name) {
    target.scrap_marked_by_name = source.scrap_marked_by_name;
    target.scrap_marked_at = source.scrap_marked_at ?? target.scrap_marked_at;
  }
  if (!target.diagnostic_detail_text && source.diagnostic_detail_text) {
    target.diagnostic_detail_text = source.diagnostic_detail_text;
  }
  if (new Date(String(source.updated_at)) > new Date(String(target.updated_at))) {
    target.updated_at = source.updated_at;
  }
}

/** Colapsa grupos duplicados (misma OS o mismo set de series S1–S4). */
function dedupeWorkshopGroups(groups: any[]): any[] {
  const out: any[] = [];
  const byOs = new Map<string, number>();
  const byLabel = new Map<string, number>();
  const byFp = new Map<string, number>();

  for (const g of groups) {
    g.all_dbIds = g.all_dbIds || [g.id];
    g.all_sns = g.all_sns?.length ? g.all_sns : seriesSlotsFromRow(g);
    const osKey = g.service_order_id ? String(g.service_order_id) : '';
    const labelKey = g.service_orders?.os_label
      ? String(g.service_orders.os_label).toUpperCase()
      : '';
    const fp = serialFingerprint(g.all_sns);

    const existingIdx = (() => {
      if (osKey && byOs.has(osKey)) return byOs.get(osKey);
      if (labelKey && byLabel.has(labelKey)) return byLabel.get(labelKey);
      if (fp && byFp.has(fp)) return byFp.get(fp);
      return undefined;
    })();

    if (existingIdx != null) {
      mergeWorkshopGroup(out[existingIdx], g);
      continue;
    }

    const idx = out.length;
    out.push(g);
    if (osKey) byOs.set(osKey, idx);
    if (labelKey) byLabel.set(labelKey, idx);
    if (fp) byFp.set(fp, idx);
  }

  for (const g of out) {
    finalizeWorkshopGroupSeriesOrder(g);
  }

  return out;
}

function seriesSnMapForRow(row: {
  id?: string;
  serial_number?: string | null;
  s2?: string | null;
  s3?: string | null;
  s4?: string | null;
}): Record<string, string> {
  const id = row.id ? String(row.id) : '';
  if (!id) return {};
  const map: Record<string, string> = {};
  for (const raw of [row.serial_number, row.s2, row.s3, row.s4]) {
    const sn = String(raw || '').trim().toUpperCase();
    if (sn) map[sn] = id;
  }
  return map;
}

function groupWorkshopSeriesRows(rows: any[]) {
  const groupedMap = new Map<string, any>();

  for (const row of rows) {
    const groupKey = workshopGroupKey(row);

    const entrySource = resolveSeriesEntrySource(row);
    const sn = row.serial_number ? String(row.serial_number) : '';
    const seriesEntryMap = sn && entrySource ? { [sn]: entrySource } : {};
    const snToSeriesId = seriesSnMapForRow(row);

    if (!groupedMap.has(groupKey)) {
      groupedMap.set(groupKey, {
        ...row,
        // No pisar entry_source de la fila con null
        entry_source: entrySource ?? row.entry_source ?? null,
        series_entry_map: seriesEntryMap,
        sn_to_series_id: snToSeriesId,
        all_dbIds: [row.id],
        all_sns: seriesSlotsFromRow(row),
        source_box_code: row.source_box_code ?? null,
      });
      indexSeriesSapBySn(groupedMap.get(groupKey)!, row);
      continue;
    }

    const existing = groupedMap.get(groupKey)!;
    mergeWorkshopGroup(existing, {
      ...row,
      entry_source: entrySource ?? row.entry_source ?? null,
      series_entry_map: seriesEntryMap,
      sn_to_series_id: snToSeriesId,
      all_dbIds: [row.id],
      all_sns: seriesSlotsFromRow(row),
    });
    indexSeriesSapBySn(existing, row);
  }

  const groups = dedupeWorkshopGroups([...groupedMap.values()]);
  for (const g of groups) {
    if (!g.entry_source) {
      g.entry_source = resolveEntrySource({
        entry_source: g.entry_source,
        receptions: g.receptions,
        series_entry_map: g.series_entry_map,
        guide: g.receptions?.guide_number,
      });
    }
  }
  return groups;
}

function isWorkshopReadyInCentral(series: {
  current_status?: string | null;
  has_workshop_audit?: boolean;
}): boolean {
  return series.current_status === 'in_central_warehouse' && Boolean(series.has_workshop_audit);
}

function isWarehouseStockOnlyInCentral(series: {
  current_status?: string | null;
  ingress_count?: number | null;
  boxes?: { rack_location?: string | null } | null;
  has_workshop_audit?: boolean;
}): boolean {
  if (series.current_status !== 'in_central_warehouse') return false;
  if (series.has_workshop_audit) return false;

  const rack = String(series.boxes?.rack_location || '').toUpperCase();
  if (!rack || rack.startsWith('TALLER')) return false;
  if (rack === 'DESPACHO' || rack === 'ELIMINADO') return false;

  const isPhysicalBodegaRack =
    rack.startsWith('BODEGA') || rack.startsWith('P-') || rack.startsWith('RACK-');
  return isPhysicalBodegaRack;
}

async function collectQueueOsIds(
  supabase: SupabaseClient,
  status: string
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < 100 && ids.length < MAX_QUEUE_OS; page++) {
    const rpcResult = (await supabase.rpc('workshop_list_os_queue_page', {
      p_status: status,
      p_cursor: cursor,
      p_limit: QUEUE_PAGE_SIZE + 1,
    })) as {
      data: { service_order_id?: string }[] | null;
      error: { message?: string } | null;
    };
    const data = rpcResult.data;
    const error = rpcResult.error;

    if (error) throw error;
    if (!data?.length) break;

    const hasMore = data.length > QUEUE_PAGE_SIZE;
    const slice = hasMore ? data.slice(0, QUEUE_PAGE_SIZE) : data;
    for (const row of slice) {
      ids.push(String(row.service_order_id));
    }
    if (!hasMore) break;
    cursor = String(slice[slice.length - 1].service_order_id);
  }

  return ids;
}

type ScrapBoxFields = { box_code?: string | null; rack_location?: string | null };

function scrapBoxFields(boxes: unknown): ScrapBoxFields | null {
  if (!boxes) return null;
  const row = Array.isArray(boxes) ? boxes[0] : boxes;
  if (!row || typeof row !== 'object') return null;
  const box = row as ScrapBoxFields;
  return { box_code: box.box_code ?? null, rack_location: box.rack_location ?? null };
}

/** Ya en Bodega SCRAPS (BOX-BAD / rack SCRAP) → fuera de cola Taller SCRAPS. */
function isSeriesAlreadyInScrapBox(row: {
  current_box_id?: string | null;
  boxes?: unknown;
}): boolean {
  if (row.current_box_id) return true;
  const box = scrapBoxFields(row.boxes);
  const rack = String(box?.rack_location || '').toUpperCase();
  if (rack === 'SCRAP' || rack === 'SCRAPS' || rack.startsWith('SCRAP')) return true;
  const code = String(box?.box_code || '').toUpperCase();
  return code.startsWith('BOX-BAD');
}

/**
 * OS con ≥1 serie ya en caja Bodega SCRAPS → salen de la cola Taller
 * (aunque queden hermanos irreparable sin caja).
 */
async function filterOsIdsStillOnScrapFloor(
  supabase: SupabaseClient,
  osIds: string[]
): Promise<string[]> {
  if (osIds.length === 0) return [];
  const excluded = new Set<string>();
  const chunkSize = 80;
  for (let i = 0; i < osIds.length; i += chunkSize) {
    const chunk = osIds.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('series')
      .select('service_order_id, current_box_id, boxes(box_code, rack_location)')
      .in('service_order_id', chunk)
      .not('current_box_id', 'is', null);
    if (error) {
      console.warn('[workshop/server] scrap-floor OS filter:', error.message);
      continue;
    }
    for (const row of data || []) {
      const osId = String(row.service_order_id || '');
      if (!osId) continue;
      const boxes = row.boxes as
        | { box_code?: string | null; rack_location?: string | null }
        | { box_code?: string | null; rack_location?: string | null }[]
        | null;
      const box = Array.isArray(boxes) ? boxes[0] : boxes;
      if (
        isSeriesAlreadyInScrapBox({
          current_box_id: row.current_box_id,
          boxes: box ?? null,
        })
      ) {
        excluded.add(osId);
      }
    }
  }
  return osIds.filter((id) => !excluded.has(id));
}

async function fetchWorkshopSeriesForOsIds(
  supabase: SupabaseClient,
  osIds: string[],
  status: string
): Promise<any[]> {
  if (osIds.length === 0) return [];

  /** Cola SCRAPS = irreparable sin caja; OS con alguna serie en Bodega SCRAPS fuera. */
  const scrapsUnboxedOnly = status === 'irreparable';
  const eligibleOsIds = scrapsUnboxedOnly
    ? await filterOsIdsStillOnScrapFloor(supabase, osIds)
    : osIds;
  if (eligibleOsIds.length === 0) return [];

  const rows: any[] = [];
  const chunkSize = 80;

  for (let i = 0; i < eligibleOsIds.length; i += chunkSize) {
    const chunk = eligibleOsIds.slice(i, i + chunkSize);
    let q = supabase
      .from('series')
      .select(WORKSHOP_SERIES_SELECT)
      .in('service_order_id', chunk)
      .eq('current_status', status)
      .order('updated_at', { ascending: false });
    if (scrapsUnboxedOnly) {
      q = q.is('current_box_id', null);
    }
    const { data, error } = await q;

    if (error) {
      console.error('[workshop/server] series for OS chunk:', error.message);
      continue;
    }
    if (data?.length) {
      rows.push(
        ...(scrapsUnboxedOnly ? data.filter((row) => !isSeriesAlreadyInScrapBox(row)) : data)
      );
    }
  }

  return rows;
}

async function fetchWorkshopSeriesPaginated(
  supabase: SupabaseClient,
  statuses: string[]
) {
  const rows: any[] = [];
  const scrapsOnly =
    statuses.length === 1 && statuses[0] === 'irreparable';

  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    let q = supabase
      .from('series')
      .select(WORKSHOP_SERIES_SELECT)
      .in('current_status', statuses)
      .order('updated_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (scrapsOnly) {
      q = q.is('current_box_id', null);
    }
    const { data, error } = await q;

    if (error) {
      console.error('[workshop/server] tasks page:', error.message);
      break;
    }
    if (!data?.length) break;
    rows.push(...(scrapsOnly ? data.filter((row) => !isSeriesAlreadyInScrapBox(row)) : data));
    if (data.length < PAGE_SIZE) break;
  }

  if (!scrapsOnly || rows.length === 0) return rows;

  const osIds = [
    ...new Set(
      rows
        .map((r) => r.service_order_id as string | null)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const floorOs = new Set(await filterOsIdsStillOnScrapFloor(supabase, osIds));
  return rows.filter((r) => {
    const osId = r.service_order_id as string | null;
    if (!osId) return !isSeriesAlreadyInScrapBox(r);
    return floorOs.has(String(osId));
  });
}

async function loadWorkshopAuditIds(
  supabase: SupabaseClient,
  seriesIds: string[]
): Promise<Set<string>> {
  const workshopAuditIds = new Set<string>();
  if (seriesIds.length === 0) return workshopAuditIds;

  const chunkSize = 200;
  for (let i = 0; i < seriesIds.length; i += chunkSize) {
    const chunk = seriesIds.slice(i, i + chunkSize);
    const { data: auditRows } = await supabase
      .from('erp_audit_logs')
      .select('record_id')
      .in('record_id', chunk)
      .in('action', WORKSHOP_AUDIT_ACTIONS_LIST);
    for (const log of auditRows || []) {
      workshopAuditIds.add(String(log.record_id));
    }
  }
  return workshopAuditIds;
}

/**
 * Fallback sin RPC 113: escanea bodega reciente (thin) + auditoría filtrada.
 * No carga el SELECT completo de taller hasta tener OS candidatas.
 */
async function fetchListoOsIdsFallback(
  supabase: SupabaseClient,
  limit: number
): Promise<string[]> {
  const osIds: string[] = [];
  const seen = new Set<string>();
  const CHUNK = 300;
  const MAX_SCAN = 6_000;
  let offset = 0;

  while (seen.size < limit && offset < MAX_SCAN) {
    const { data: seriesChunk, error } = await supabase
      .from('series')
      .select('id, service_order_id')
      .eq('current_status', 'in_central_warehouse')
      .not('service_order_id', 'is', null)
      .order('updated_at', { ascending: false })
      .range(offset, offset + CHUNK - 1);

    if (error) {
      console.error('[workshop/server] listo fallback scan:', error.message);
      break;
    }
    if (!seriesChunk?.length) break;

    const ids = seriesChunk.map((r) => String(r.id));
    const audited = await loadWorkshopAuditIds(supabase, ids);

    for (const row of seriesChunk) {
      if (!audited.has(String(row.id))) continue;
      const osId = String(row.service_order_id);
      if (seen.has(osId)) continue;
      seen.add(osId);
      osIds.push(osId);
      if (seen.size >= limit) break;
    }

    offset += CHUNK;
    if (seriesChunk.length < CHUNK) break;
  }

  return osIds;
}

/** Todas las OS visibles en Equipo Listo (RPC keyset). */
async function collectListoQueueOsIds(supabase: SupabaseClient): Promise<string[]> {
  const ids: string[] = [];
  const seen = new Set<string>();
  let cursorTs: string | null = null;
  let cursorId: string | null = null;

  for (let page = 0; page < 80 && ids.length < MAX_QUEUE_OS; page++) {
    const { data, error } = await supabase.rpc('workshop_list_listo_os_page', {
      p_cursor: cursorTs,
      p_limit: QUEUE_PAGE_SIZE + 1,
      p_cursor_id: cursorId,
    });
    if (error) {
      if (isRpcMissing(error)) {
        return fetchListoOsIdsFallback(supabase, MAX_QUEUE_OS);
      }
      throw error;
    }

    const rows = (Array.isArray(data) ? data : []) as Array<{
      service_order_id?: string;
      sort_ts?: string;
    }>;
    if (rows.length === 0) break;

    const hasMore = rows.length > QUEUE_PAGE_SIZE;
    const slice = hasMore ? rows.slice(0, QUEUE_PAGE_SIZE) : rows;
    for (const row of slice) {
      const id = String(row.service_order_id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }

    const last = slice[slice.length - 1];
    if (!hasMore || !last?.sort_ts || !last.service_order_id) break;
    cursorTs = String(last.sort_ts);
    cursorId = String(last.service_order_id);
  }

  return ids;
}

async function enrichWorkshopTabGroupsForOsIds(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  osIds: string[],
  status: string,
): Promise<any[]> {
  if (osIds.length === 0) return [];
  let seriesRows = await fetchWorkshopSeriesForOsIds(supabase, osIds, status);
  if (tab === 'listo') {
    seriesRows = await attachWorkshopAuditFlags(supabase, seriesRows, 'listo');
  }
  seriesRows = await enrichWorkshopRowsBeforeGroup(supabase, seriesRows, tab);
  return finalizeWorkshopTaskGroups(supabase, groupWorkshopSeriesRows(seriesRows));
}

async function getWorkshopQueuePipelineDeps(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
) {
  const catalog = await fetchWorkshopOperationCatalogs(supabase);
  const labelSources = {
    diagnostics: catalog.diagnostics,
    repairs: catalog.repairs,
    reacondicionadoTests: catalog.reacondicionadoTests,
    catalogNamesById: catalog.catalogNamesById,
  };

  if (tab === 'listo') {
    return {
      tab,
      status: 'in_central_warehouse',
      catalog: labelSources,
      collectOsIds: () => collectListoQueueOsIds(supabase),
      enrichAndGroup: (osIds: string[]) =>
        enrichWorkshopTabGroupsForOsIds(supabase, tab, osIds, 'in_central_warehouse'),
    };
  }

  const status = TAB_TO_STATUS[tab];
  return {
    tab,
    status,
    catalog: labelSources,
    collectOsIds: () => collectQueueOsIds(supabase, status),
    enrichAndGroup: (osIds: string[]) =>
      enrichWorkshopTabGroupsForOsIds(supabase, tab, osIds, status),
  };
}

async function paginateSearchResultsWithServerFilters(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  groups: any[],
  opts: WorkshopTasksPageQueryOpts,
  limit: number,
): Promise<WorkshopTasksPageResult> {
  const catalogPack = await fetchWorkshopOperationCatalogs(supabase);
  const catalog = {
    diagnostics: catalogPack.diagnostics,
    repairs: catalogPack.repairs,
    reacondicionadoTests: catalogPack.reacondicionadoTests,
    catalogNamesById: catalogPack.catalogNamesById,
  };

  const status = tab === 'listo' ? 'in_central_warehouse' : TAB_TO_STATUS[tab as Exclude<WorkshopTabId, 'listo'>];
  let filtered = groups;
  if (opts.technologyId || opts.modelId) {
    const osIds = groups.map((g) => String(g.service_order_id || g.id || '')).filter(Boolean);
    const allowed = new Set(
      await filterQueueOsIdsByTechnologyModel(
        supabase,
        osIds,
        status,
        opts.technologyId,
        opts.modelId,
      ),
    );
    filtered = groups.filter((g) => allowed.has(String(g.service_order_id || g.id || '')));
  }

  const osForSku = filtered.map((g) => String(g.service_order_id || g.id || '')).filter(Boolean);
  const skuRows = await listDispatchedSkusByServiceOrders(osForSku);
  const skuByOs: Record<string, string> = {};
  for (const row of skuRows) skuByOs[row.serviceOrderId] = row.label;

  filtered = filtered.filter((g) =>
    workshopGroupMatchesServerFilters(g, catalog, skuByOs, opts.excelFilters),
  );
  filtered = sortWorkshopGroups(filtered, opts.sortCol, opts.sortDir, catalog, skuByOs);

  const pageNum = Math.max(1, opts.page ?? 1);
  const start = (pageNum - 1) * limit;
  const items = filtered.slice(start, start + limit);

  let totalOs = filtered.length;
  if (tab === 'listo' && !hasWorkshopServerFilters({
    technologyId: opts.technologyId,
    modelId: opts.modelId,
    sortCol: opts.sortCol,
    sortDir: opts.sortDir,
    excelFilters: opts.excelFilters,
    limit,
  })) {
    const { data: totals } = await supabase.rpc('count_workshop_os_all_tabs');
    const listoTotal = listoCountFromAllTabs(totals);
    if (listoTotal != null) totalOs = listoTotal;
  }

  return { items, nextCursor: null, totalOs, page: pageNum };
}

async function queryListoTasksPage(
  supabase: SupabaseClient,
  opts: { cursor?: string | null; limit: number }
): Promise<WorkshopTasksPageResult> {
  const limit = opts.limit;
  let osIds: string[] = [];
  let nextCursor: string | null = null;
  let usedRpc = false;

  // cursor = sort_ts|service_order_id (el id desempata OS con el mismo updated_at)
  const cursor = parseListoOsCursor(opts.cursor);
  const pageLimit = limit + 1;

  let rpcRows: Array<{ service_order_id?: string; sort_ts?: string }> | null = null;
  let rpcError: { code?: string; message?: string } | null = null;

  const keyset = await supabase.rpc('workshop_list_listo_os_page', {
    p_cursor: cursor.ts,
    p_limit: pageLimit,
    p_cursor_id: cursor.id,
  });
  if (!keyset.error && Array.isArray(keyset.data)) {
    rpcRows = keyset.data;
  } else if (keyset.error && isRpcMissing(keyset.error)) {
    const legacy = await supabase.rpc('workshop_list_listo_os_page', {
      p_cursor: cursor.ts,
      p_limit: pageLimit,
    });
    rpcRows = Array.isArray(legacy.data) ? legacy.data : null;
    rpcError = legacy.error;
  } else {
    rpcError = keyset.error;
  }

  if (!rpcError && Array.isArray(rpcRows)) {
    usedRpc = true;
    const { page, hasMore } = sliceListoOsPage(rpcRows, limit);
    osIds = page.map((r) => String(r.service_order_id));
    const last = page[page.length - 1];
    nextCursor =
      hasMore && last?.sort_ts && last.service_order_id
        ? formatListoOsCursor(String(last.sort_ts), String(last.service_order_id))
        : null;
  } else if (rpcError && !isRpcMissing(rpcError)) {
    console.warn('[workshop/server] listo RPC failed, fallback:', rpcError.message);
  }

  if (!usedRpc) {
    osIds = await fetchListoOsIdsFallback(supabase, limit);
    nextCursor = null;
  }

  let seriesRows = await fetchWorkshopSeriesForOsIds(
    supabase,
    osIds,
    'in_central_warehouse'
  );
  // Defensa: RPC/fallback pueden incluir OS con series hermanas sin auditoría visible (RLS).
  seriesRows = await attachWorkshopAuditFlags(supabase, seriesRows, 'listo');
  seriesRows = await enrichWorkshopRowsBeforeGroup(supabase, seriesRows, 'listo');
  const items = await finalizeWorkshopTaskGroups(
    supabase,
    groupWorkshopSeriesRows(seriesRows),
  );

  const { data: totalOs } = await supabase.rpc('count_workshop_os_all_tabs');
  const listoTotal = listoCountFromAllTabs(totalOs) ?? items.length;

  return {
    items,
    nextCursor,
    totalOs: Number.isFinite(listoTotal) ? listoTotal : items.length,
  };
}

/** Bajo el tope SQL de 200: se pide 200 y, si llegan 200, hay otra página. */
const EQUIPO_LISTO_EXPORT_PAGE = 199;

/**
 * Toda la cola Equipo Listo. La página de 200 corta el Excel: el SQL
 * histórico devolvía como máximo 200 filas y el cliente no pedía la siguiente.
 */
export async function queryAllEquipoListo(
  supabase: SupabaseClient,
): Promise<{ items: any[]; totalOs: number }> {
  const osIds: string[] = [];
  const seen = new Set<string>();
  let cursorTs: string | null = null;
  let cursorId: string | null = null;

  for (let page = 0; page < 40; page++) {
    const { data, error } = await supabase.rpc('workshop_list_listo_os_page', {
      p_cursor: cursorTs,
      p_limit: EQUIPO_LISTO_EXPORT_PAGE + 1,
      p_cursor_id: cursorId,
    });
    if (error) throw error;

    const rows = (Array.isArray(data) ? data : []) as Array<{
      service_order_id?: string;
      sort_ts?: string;
    }>;
    if (rows.length === 0) break;

    const hasMore = rows.length > EQUIPO_LISTO_EXPORT_PAGE;
    const slice = hasMore ? rows.slice(0, EQUIPO_LISTO_EXPORT_PAGE) : rows;
    for (const row of slice) {
      const id = String(row.service_order_id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      osIds.push(id);
    }

    if (!hasMore) break;
    const last = slice[slice.length - 1];
    const nextTs = last?.sort_ts ? String(last.sort_ts) : null;
    const nextId = last?.service_order_id ? String(last.service_order_id) : null;
    if (!nextTs || !nextId || (nextTs === cursorTs && nextId === cursorId)) break;
    cursorTs = nextTs;
    cursorId = nextId;
  }

  let seriesRows = await fetchWorkshopSeriesForOsIds(
    supabase,
    osIds,
    'in_central_warehouse',
  );
  seriesRows = await attachWorkshopAuditFlags(supabase, seriesRows, 'listo');
  seriesRows = await enrichWorkshopRowsBeforeGroup(supabase, seriesRows, 'listo');
  const items = await finalizeWorkshopTaskGroups(
    supabase,
    groupWorkshopSeriesRows(seriesRows),
  );

  return { items, totalOs: osIds.length };
}

async function attachWorkshopAuditFlags(
  supabase: SupabaseClient,
  rows: any[],
  mode: 'listo' | 'exclude_warehouse_stock' = 'exclude_warehouse_stock'
) {
  const centralWarehouseIds = rows
    .filter((row) => row.current_status === 'in_central_warehouse')
    .map((row) => row.id as string);

  const workshopAuditIds = await loadWorkshopAuditIds(supabase, centralWarehouseIds);

  return rows.filter((row) => {
    if (row.current_status !== 'in_central_warehouse') return true;

    const hasWorkshopAudit = workshopAuditIds.has(row.id as string);

    if (mode === 'listo') {
      return isWorkshopReadyInCentral({
        current_status: row.current_status,
        has_workshop_audit: hasWorkshopAudit,
      });
    }

    return !isWarehouseStockOnlyInCentral({
      current_status: row.current_status,
      ingress_count: row.ingress_count,
      boxes: row.boxes as { rack_location?: string | null } | null,
      has_workshop_audit: hasWorkshopAudit,
    });
  });
}

async function enrichWorkshopServiceOrders(supabase: SupabaseClient, rows: any[]) {
  const missingIds = [
    ...new Set(
      rows
        .filter((row) => row.service_order_id && !row.service_orders?.os_label)
        .map((row) => row.service_order_id as string)
    ),
  ];
  if (missingIds.length === 0) return rows;

  const labelById = new Map<string, { id: string; os_label: string }>();
  for (let i = 0; i < missingIds.length; i += 80) {
    const chunk = missingIds.slice(i, i + 80);
    const { data } = await supabase.from('service_orders').select('id, os_label').in('id', chunk);
    for (const row of data || []) {
      labelById.set(row.id as string, row as { id: string; os_label: string });
    }
  }

  return rows.map((row) => {
    if (row.service_orders?.os_label || !row.service_order_id) return row;
    const order = labelById.get(row.service_order_id as string);
    return order ? { ...row, service_orders: order } : row;
  });
}

/** Acciones de auditoría que marcan ingreso a Diagnóstico (in_workshop). */
const DIAGNOSTICO_ENTRY_AUDIT_ACTIONS = [
  'INGRESO A TALLER',
  'TRASLADO MASIVO A TALLER',
  'TRASLADO A DIAGNÓSTICO',
] as const;

function maxIsoTimestamp(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

/**
 * Caja de origen + fecha de envío a Diagnóstico.
 * Preferir movimiento DISPERSION_CAJA / auditoría de ingreso; no usar updated_at
 * (el sync SAP lo pisaba vía trg_series_updated_at).
 */
async function enrichWorkshopSourceBoxCodes(
  supabase: SupabaseClient,
  rows: any[]
): Promise<any[]> {
  const seriesIds = rows.map((r) => r.id as string).filter(Boolean);
  if (seriesIds.length === 0) return rows;

  const boxBySeries = new Map<string, string>();
  const enteredBySeries = new Map<string, string>();

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data } = await supabase
      .from('warehouse_movements')
      .select('box_code, series_ids, created_at')
      .eq('movement_type', 'DISPERSION_CAJA')
      .overlaps('series_ids', chunk)
      .order('created_at', { ascending: false })
      .limit(300);

    for (const mov of data || []) {
      const code = String(mov.box_code || '').trim();
      const at = mov.created_at ? String(mov.created_at) : null;
      for (const sid of (mov.series_ids as string[]) || []) {
        if (code && !boxBySeries.has(sid)) boxBySeries.set(sid, code);
        // Primera aparición = dispersión más reciente (order desc).
        if (at && !enteredBySeries.has(sid)) enteredBySeries.set(sid, at);
      }
    }
  }

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data: auditRows } = await supabase
      .from('erp_audit_logs')
      .select('record_id, created_at, action')
      .in('record_id', chunk)
      .in('action', [...DIAGNOSTICO_ENTRY_AUDIT_ACTIONS])
      .order('created_at', { ascending: false })
      .limit(800);

    for (const log of auditRows || []) {
      const sid = String(log.record_id || '');
      const at = log.created_at ? String(log.created_at) : null;
      if (!sid || !at) continue;
      // Máximo entre dispersión y último retorno/traslado a diagnóstico.
      enteredBySeries.set(sid, maxIsoTimestamp(enteredBySeries.get(sid), at) ?? at);
    }
  }

  return rows.map((row) => {
    const sid = row.id as string;
    return {
      ...row,
      source_box_code:
        boxBySeries.get(sid) ||
        (row.boxes as { box_code?: string } | null)?.box_code ||
        null,
      stage_entered_at: enteredBySeries.get(sid) ?? row.stage_entered_at ?? null,
    };
  });
}

/**
 * Recupera IDs de diagnóstico (o Motivo L3) desde auditoría cuando la serie no los tiene en BD.
 */
async function enrichWorkshopDiagnosticsFromAudit(
  supabase: SupabaseClient,
  rows: any[]
): Promise<any[]> {
  const missing = rows.filter((r) => {
    const diags = Array.isArray(r.current_diagnostics) ? r.current_diagnostics : [];
    return diags.length === 0 && r.id;
  });
  if (missing.length === 0) return rows;

  const seriesIds = missing.map((r) => String(r.id));
  const diagBySeries = new Map<string, string[]>();
  const reasonBySeries = new Map<string, string>();

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data: auditRows } = await supabase
      .from('erp_audit_logs')
      .select('record_id, action, new_values, created_at')
      .in('record_id', chunk)
      .in('action', [
        'DIAGNÓSTICO INICIAL COMPLETADO',
        'REPARACIÓN COMPLETADA',
        'REACONDICIONADO COMPLETADO',
        'OPERACIÓN COMPLETADA',
      ])
      .order('created_at', { ascending: false })
      .limit(1000);

    for (const log of auditRows || []) {
      const sid = String(log.record_id || '');
      if (!sid) continue;
      const payload = (log.new_values || {}) as {
        result?: string;
        diagnostics?: string[];
        items?: string[];
        notes?: string;
      };
      const notes = String(payload.notes || '');
      const motivoMatch = notes.match(/Motivo L3:\s*([^\n]+)/i);
      if (motivoMatch?.[1] && !reasonBySeries.has(sid)) {
        reasonBySeries.set(sid, motivoMatch[1].trim());
      }
      if (payload.result === 'l3' && notes && !reasonBySeries.has(sid)) {
        const extra = notes.match(/Notas adicionales:\s*([^\n]+)/i);
        if (extra?.[1] && !/^sin notas/i.test(extra[1].trim())) {
          reasonBySeries.set(sid, extra[1].trim());
        }
      }
      if (diagBySeries.has(sid)) continue;
      const fromDiag =
        Array.isArray(payload.diagnostics) && payload.diagnostics.length > 0
          ? payload.diagnostics.map(String)
          : Array.isArray(payload.items) &&
              log.action === 'DIAGNÓSTICO INICIAL COMPLETADO' &&
              payload.items.length > 0
            ? payload.items.map(String)
            : [];
      if (fromDiag.length > 0) diagBySeries.set(sid, fromDiag);
    }
  }

  return rows.map((row) => {
    const sid = String(row.id);
    const existing = Array.isArray(row.current_diagnostics) ? row.current_diagnostics : [];
    if (existing.length > 0) {
      return {
        ...row,
        l3_reason_text: reasonBySeries.get(sid) ?? row.l3_reason_text ?? null,
      };
    }
    return {
      ...row,
      current_diagnostics: diagBySeries.get(sid) ?? existing,
      l3_reason_text: reasonBySeries.get(sid) ?? row.l3_reason_text ?? null,
    };
  });
}

const WORKSHOP_SCRAP_AUDIT_ACTIONS = [
  'DIAGNÓSTICO INICIAL COMPLETADO',
  'REPARACIÓN COMPLETADA',
  'REACONDICIONADO COMPLETADO',
  'REPARACIÓN L3 COMPLETADA',
  'CONTROL DE CALIDAD COMPLETADO',
  'OPERACIÓN COMPLETADA',
] as const;

function extractWorkshopDiagnosticDetailFromNotes(notes: string): string {
  const parsed = parseWorkshopEvaluationNotes(notes);
  const parts: string[] = [];
  for (const line of parsed.bodyLines) {
    const trimmed = line.replace(/^-\s*/, '').trim();
    if (trimmed) parts.push(trimmed);
  }
  const additional = String(parsed.additionalNotes || '').trim();
  if (additional && !/^sin notas/i.test(additional)) {
    parts.push(additional);
  }
  return parts.join(' · ').trim();
}

/** Recupera notas del diagnóstico inicial desde auditoría (SCRAPS). */
async function enrichWorkshopDiagnosticDetailFromAudit(
  supabase: SupabaseClient,
  rows: any[],
): Promise<any[]> {
  const seriesIds = rows.map((row) => String(row.id)).filter(Boolean);
  if (seriesIds.length === 0) return rows;

  const detailBySeries = new Map<string, string>();

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data: auditRows } = await supabase
      .from('erp_audit_logs')
      .select('record_id, action, new_values, created_at')
      .in('record_id', chunk)
      .eq('action', 'DIAGNÓSTICO INICIAL COMPLETADO')
      .order('created_at', { ascending: false })
      .limit(1000);

    for (const log of auditRows || []) {
      const sid = String(log.record_id || '');
      if (!sid || detailBySeries.has(sid)) continue;
      const payload = (log.new_values || {}) as { notes?: string };
      const detail = extractWorkshopDiagnosticDetailFromNotes(String(payload.notes || ''));
      if (detail) detailBySeries.set(sid, detail);
    }
  }

  return rows.map((row) => {
    const sid = String(row.id);
    const hit = detailBySeries.get(sid);
    if (!hit) return row;
    return { ...row, diagnostic_detail_text: hit };
  });
}

function extractWorkshopScrapReasonFromNotes(notes: string): string {
  const parsed = parseWorkshopEvaluationNotes(notes);
  const additional = String(parsed.additionalNotes || '').trim();
  if (additional && !/^sin notas/i.test(additional)) {
    return additional;
  }
  const body = parsed.bodyLines
    .map((line) => line.replace(/^-\s*/, '').trim())
    .filter((line) => line && !/^(por:|clasificación|controles de calidad|pruebas de reacondicionado)/i.test(line));
  return body.join(' · ').trim();
}

/** Recupera etapa y motivo del envío a SCRAPS desde auditoría. */
async function enrichWorkshopScrapReasonFromAudit(
  supabase: SupabaseClient,
  rows: any[],
): Promise<any[]> {
  const scrapRows = rows.filter(
    (row) =>
      row.current_status === 'irreparable' ||
      row.current_status === 'scrapped' ||
      row.scrap_origin_stage ||
      row.scrap_reason_text,
  );
  if (scrapRows.length === 0) return rows;

  const seriesIds = scrapRows.map((row) => String(row.id)).filter(Boolean);
  const scrapBySeries = new Map<
    string,
    { stage: string; reason: string; userId: string | null; markedAt: string | null; userRole: string | null }
  >();

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data: auditRows } = await supabase
      .from('erp_audit_logs')
      .select('record_id, action, new_values, created_at, user_id, user_role')
      .in('record_id', chunk)
      .in('action', [...WORKSHOP_SCRAP_AUDIT_ACTIONS])
      .order('created_at', { ascending: false })
      .limit(1000);

    for (const log of auditRows || []) {
      const sid = String(log.record_id || '');
      if (!sid || scrapBySeries.has(sid)) continue;
      const payload = (log.new_values || {}) as { result?: string; notes?: string };
      if (payload.result !== 'scraps') continue;
      scrapBySeries.set(sid, {
        stage: formatWorkshopScrapOriginStage(String(log.action || '')),
        reason: extractWorkshopScrapReasonFromNotes(String(payload.notes || '')),
        userId: log.user_id ? String(log.user_id) : null,
        markedAt: log.created_at ? String(log.created_at) : null,
        userRole: log.user_role ? String(log.user_role) : null,
      });
    }
  }

  const userIds = [
    ...new Set(
      [...scrapBySeries.values()]
        .map((v) => v.userId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const nameByUserId = new Map<string, string>();
  for (let i = 0; i < userIds.length; i += 80) {
    const chunk = userIds.slice(i, i + 80);
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', chunk);
    for (const p of profiles || []) {
      const name = String(p.full_name || '').trim();
      if (name) nameByUserId.set(String(p.id), name);
    }
  }

  return rows.map((row) => {
    const sid = String(row.id);
    const hit = scrapBySeries.get(sid);
    if (!hit) return row;
    const markedByName =
      (hit.userId ? nameByUserId.get(hit.userId) : null) ||
      hit.userRole ||
      null;
    return {
      ...row,
      scrap_origin_stage: hit.stage,
      scrap_reason_text: hit.reason || row.scrap_reason_text || null,
      scrap_marked_by_user_id: hit.userId,
      scrap_marked_by_name: markedByName,
      scrap_marked_at: hit.markedAt,
    };
  });
}

const WORKSHOP_REPAIR_AUDIT_ACTIONS = [
  'REPARACIÓN CORREGIDA EN QC',
  'REPARACIÓN COMPLETADA',
  'REPARACIÓN L3 COMPLETADA',
  'CONTROL DE CALIDAD COMPLETADO',
] as const;

const WORKSHOP_REPAIR_AUDIT_PRIORITY: Record<string, number> = {
  'REPARACIÓN CORREGIDA EN QC': 0,
  'CONTROL DE CALIDAD COMPLETADO': 1,
  'REPARACIÓN COMPLETADA': 2,
  'REPARACIÓN L3 COMPLETADA': 3,
};

const WORKSHOP_REACOND_AUDIT_ACTION = 'REACONDICIONADO COMPLETADO';

function mergeWorkshopCatalogIdField(target: any, source: any, key: string) {
  const merged = new Set<string>();
  for (const id of [...(Array.isArray(target[key]) ? target[key] : []), ...(Array.isArray(source[key]) ? source[key] : [])]) {
    const normalized = String(id || '').trim();
    if (normalized) merged.add(normalized);
  }
  if (merged.size > 0) target[key] = [...merged];
}

function extractWorkshopRepairIds(payload: Record<string, unknown>): string[] {
  const repairs = payload.repairs;
  if (Array.isArray(repairs) && repairs.length > 0) {
    return [...new Set(repairs.map(String).filter(Boolean))];
  }
  const items = payload.items;
  if (Array.isArray(items) && items.length > 0) {
    return [...new Set(items.map(String).filter(Boolean))];
  }
  return collectWorkshopCatalogIds(payload);
}

function extractWorkshopReacondIds(payload: Record<string, unknown>): string[] {
  const items = payload.items;
  if (Array.isArray(items) && items.length > 0) {
    return [...new Set(items.map(String).filter(Boolean))];
  }
  return [];
}

/** Recupera reparaciones y pruebas de reacondicionado desde auditoría por serie. */
async function enrichWorkshopRepairAndReacondCatalogs(
  supabase: SupabaseClient,
  rows: any[],
): Promise<any[]> {
  if (rows.length === 0) return rows;

  const seriesIds = rows.map((row) => String(row.id)).filter(Boolean);
  const repairBySeries = new Map<string, string[]>();
  const reacondBySeries = new Map<string, string[]>();
  const repairCandidates = new Map<
    string,
    { ids: string[]; at: number; priority: number }
  >();

  for (let i = 0; i < seriesIds.length; i += 80) {
    const chunk = seriesIds.slice(i, i + 80);
    const { data, error } = await supabase
      .from('erp_audit_logs')
      .select('record_id, action, new_values, created_at')
      .in('record_id', chunk)
      .in('action', [...WORKSHOP_REPAIR_AUDIT_ACTIONS, WORKSHOP_REACOND_AUDIT_ACTION])
      .order('created_at', { ascending: false })
      .limit(2500);

    if (error) {
      console.warn('[workshop/server] repair/reacond catalog enrich:', error.message);
      break;
    }

    for (const log of data || []) {
      const sid = String(log.record_id || '');
      if (!sid) continue;
      const payload = (log.new_values || {}) as Record<string, unknown>;
      const action = String(log.action || '');

      if ((WORKSHOP_REPAIR_AUDIT_ACTIONS as readonly string[]).includes(action)) {
        const ids = extractWorkshopRepairIds(payload);
        if (ids.length === 0) continue;
        const at = log.created_at ? new Date(String(log.created_at)).getTime() : 0;
        const priority = WORKSHOP_REPAIR_AUDIT_PRIORITY[action] ?? 99;
        const prev = repairCandidates.get(sid);
        if (!prev || at > prev.at || (at === prev.at && priority < prev.priority)) {
          repairCandidates.set(sid, { ids, at, priority });
        }
      }

      if (action === WORKSHOP_REACOND_AUDIT_ACTION && !reacondBySeries.has(sid)) {
        const ids = extractWorkshopReacondIds(payload);
        if (ids.length > 0) reacondBySeries.set(sid, ids);
      }
    }
  }

  for (const [sid, candidate] of repairCandidates) {
    repairBySeries.set(sid, candidate.ids);
  }

  return rows.map((row) => {
    const sid = String(row.id);
    return {
      ...row,
      current_repairs: repairBySeries.get(sid) ?? row.current_repairs ?? [],
      current_reacondicionado:
        reacondBySeries.get(sid) ?? row.current_reacondicionado ?? [],
    };
  });
}

async function enrichWorkshopRowsBeforeGroup(
  supabase: SupabaseClient,
  rows: any[],
  tab: WorkshopTabId,
): Promise<any[]> {
  rows = await enrichWorkshopServiceOrders(supabase, rows);
  if (tab === 'diagnostico') {
    rows = await enrichWorkshopSourceBoxCodes(supabase, rows);
  }
  rows = await enrichWorkshopDiagnosticsFromAudit(supabase, rows);
  if (tab === 'scraps') {
    rows = await enrichWorkshopDiagnosticDetailFromAudit(supabase, rows);
    rows = await enrichWorkshopScrapReasonFromAudit(supabase, rows);
  }
  return enrichWorkshopRepairAndReacondCatalogs(supabase, rows);
}

/**
 * Marca RP/RC para la columna Historial.
 * RP = reparación agregada (catálogo o audit con IDs); visita al área no basta.
 * RC = paso por Reacondicionado sin reparación agregada.
 */
async function enrichWorkshopStageHistoryFlags(
  supabase: SupabaseClient,
  groups: any[],
): Promise<any[]> {
  if (groups.length === 0) return groups;

  const seriesIds = [
    ...new Set(groups.flatMap((g) => (g.all_dbIds as string[] | undefined) || []).filter(Boolean)),
  ];
  if (seriesIds.length === 0) {
    return groups.map((g) => {
      const hasAddedRepair = hasNonEmptyCatalogIdList(g.current_repairs);
      const passedReacond =
        hasNonEmptyCatalogIdList(g.current_reacondicionado) || Boolean(g.passed_reacond);
      const flags = resolveWorkshopHistorialFlags({
        hasAddedRepair,
        passedReacondicionado: passedReacond,
      });
      return { ...g, ...flags };
    });
  }

  const evidenceBySeries = await loadWorkshopTreatmentEvidence(supabase, seriesIds);

  return groups.map((g) => {
    const ids = (g.all_dbIds as string[] | undefined) || [];
    const hasAddedRepair =
      hasNonEmptyCatalogIdList(g.current_repairs) ||
      ids.some((id) => evidenceBySeries.get(String(id))?.hasAddedRepair === true);
    const passedReacond =
      hasNonEmptyCatalogIdList(g.current_reacondicionado) ||
      ids.some((id) => evidenceBySeries.get(String(id))?.passedReacondicionado === true);
    const flags = resolveWorkshopHistorialFlags({
      hasAddedRepair,
      passedReacondicionado: passedReacond,
    });
    return { ...g, ...flags };
  });
}

async function finalizeWorkshopTaskGroups(
  supabase: SupabaseClient,
  groups: any[],
): Promise<any[]> {
  return enrichWorkshopStageHistoryFlags(supabase, groups);
}

async function fetchWorkshopTasksViaOsQueue(
  supabase: SupabaseClient,
  tab: Exclude<WorkshopTabId, 'listo'>,
  status: string
): Promise<any[] | null> {
  try {
    const osIds = await collectQueueOsIds(supabase, status);
    return fetchWorkshopSeriesForOsIds(supabase, osIds, status);
  } catch (error: any) {
    if (isRpcMissing(error)) return null;
    console.warn('[workshop/server] OS queue path failed:', error?.message || error);
    return null;
  }
}

/** Tareas agrupadas por OS para una pestaña de Taller (servidor / API v1). */
export async function queryWorkshopTasks(
  supabase: SupabaseClient,
  tab: WorkshopTabId
): Promise<any[]> {
  const page = await queryWorkshopTasksPage(supabase, tab, {});
  return page.items;
}

export type WorkshopTasksPageQueryOpts = {
  cursor?: string | null;
  limit?: number;
  search?: string;
  /** Página 1-based cuando hay filtros u orden en servidor. */
  page?: number;
  technologyId?: string | null;
  modelId?: string | null;
  sortCol?: WorkshopQueueFilterCol | null;
  sortDir?: 'asc' | 'desc' | null;
  excelFilters?: WorkshopQueueExcelFilters | null;
};

export type WorkshopTasksPageResult = {
  items: any[];
  nextCursor: string | null;
  totalOs: number | null;
  /** Presente en modo página con filtros (sin cursor). */
  page?: number;
};

export {
  fetchWorkshopQueueTechModelFacets,
  fetchWorkshopQueueColumnValues,
  hasWorkshopServerFilters,
};

export type EquipoListoTechStat = {
  technology_id: string | null;
  tech_name: string;
  total_os: number;
};

/** Conteo de OS Equipo Listo por tecnología (RPC 230). */
export async function fetchEquipoListoByTechnology(
  supabase: SupabaseClient
): Promise<EquipoListoTechStat[]> {
  const { data, error } = await supabase.rpc('count_equipo_listo_by_technology');
  if (error) {
    if (!isRpcMissing(error)) {
      console.warn('[workshop/server] count_equipo_listo_by_technology:', error.message);
    }
    return [];
  }
  if (!Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>)
    .map((row) => ({
      technology_id: row.technology_id ? String(row.technology_id) : null,
      tech_name: String(row.tech_name || 'SIN TECNOLOGÍA').trim() || 'SIN TECNOLOGÍA',
      total_os: Number(row.total_os) || 0,
    }))
    .filter((row) => row.total_os >= 0);
}

export async function queryWorkshopQueueFacets(supabase: SupabaseClient, tab: WorkshopTabId) {
  const deps = await getWorkshopQueuePipelineDeps(supabase, tab);
  return fetchWorkshopQueueTechModelFacets(
    supabase,
    deps.tab,
    deps.status,
    tab === 'scraps',
  );
}

export async function queryWorkshopQueueAllFilterValues(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  opts: WorkshopTasksPageQueryOpts,
) {
  const deps = await getWorkshopQueuePipelineDeps(supabase, tab);
  const limit = Math.min(
    Math.max(opts.limit ?? BATCH_LIMITS.WORKSHOP_QUEUE_PAGE_OS, 1),
    BATCH_LIMITS.API_PAGE_MAX,
  );
  const filterOpts: WorkshopTasksServerFilterOpts = {
    technologyId: opts.technologyId,
    modelId: opts.modelId,
    sortCol: opts.sortCol,
    sortDir: opts.sortDir,
    excelFilters: opts.excelFilters,
    page: opts.page,
    limit,
  };
  return fetchAllWorkshopQueueFilterValues(deps, supabase, filterOpts);
}

export async function queryWorkshopQueueColumnFilterValues(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  column: WorkshopQueueFilterCol,
  opts: WorkshopTasksPageQueryOpts,
  exceptColumn?: WorkshopQueueFilterCol,
) {
  const deps = await getWorkshopQueuePipelineDeps(supabase, tab);
  const limit = Math.min(
    Math.max(opts.limit ?? BATCH_LIMITS.WORKSHOP_QUEUE_PAGE_OS, 1),
    BATCH_LIMITS.API_PAGE_MAX,
  );
  const filterOpts: WorkshopTasksServerFilterOpts = {
    technologyId: opts.technologyId,
    modelId: opts.modelId,
    sortCol: opts.sortCol,
    sortDir: opts.sortDir,
    excelFilters: opts.excelFilters,
    page: opts.page,
    limit,
  };
  return fetchWorkshopQueueColumnValues(deps, supabase, filterOpts, column, exceptColumn);
}

/** Cola paginada por OS — evita cargar 400+ OS de una sola vez. */
export async function queryWorkshopTasksPage(
  supabase: SupabaseClient,
  tab: WorkshopTabId,
  opts: WorkshopTasksPageQueryOpts = {}
): Promise<WorkshopTasksPageResult> {
  const limit = Math.min(
    Math.max(opts.limit ?? BATCH_LIMITS.WORKSHOP_QUEUE_PAGE_OS, 1),
    BATCH_LIMITS.API_PAGE_MAX
  );

  const filterOpts: WorkshopTasksServerFilterOpts = {
    technologyId: opts.technologyId,
    modelId: opts.modelId,
    sortCol: opts.sortCol,
    sortDir: opts.sortDir,
    excelFilters: opts.excelFilters,
    page: opts.page,
    limit,
  };

  const search = opts.search?.trim();
  if (search) {
    const groups = await finalizeWorkshopTaskGroups(
      supabase,
      await searchWorkshopSeriesInTab(supabase, tab, search),
    );
    if (hasWorkshopServerFilters(filterOpts)) {
      return paginateSearchResultsWithServerFilters(supabase, tab, groups, opts, limit);
    }
    const pageNum = Math.max(1, opts.page ?? 1);
    const start = (pageNum - 1) * limit;
    const items = groups.slice(start, start + limit);
    return {
      items,
      nextCursor: null,
      totalOs: groups.length,
      page: pageNum,
    };
  }

  if (hasWorkshopServerFilters(filterOpts)) {
    const deps = await getWorkshopQueuePipelineDeps(supabase, tab);
    const { items, totalOs } = await buildFilteredWorkshopTaskPage(
      supabase,
      deps,
      filterOpts,
    );
    return {
      items,
      nextCursor: null,
      totalOs,
      page: Math.max(1, opts.page ?? 1),
    };
  }

  if (tab === 'listo') {
    return queryListoTasksPage(supabase, {
      cursor: opts.cursor ?? null,
      limit,
    });
  }

  const status = TAB_TO_STATUS[tab];

  // Pestaña SCRAPS: rellenar página saltando OS que ya solo tienen series en Bodega SCRAPS.
  if (tab === 'scraps') {
    const items: any[] = [];
    let cursor = opts.cursor ?? null;
    let guard = 0;
    let lastRpcLimit = 0;
    let lastRpcRowCount = 0;

    while (items.length < limit && guard < 50) {
      guard += 1;
      const remaining = limit - items.length;
      lastRpcLimit = Math.min(Math.max(remaining + 1, 20), 80);
      const { data: queueRows, error: queueError } = await supabase.rpc(
        'workshop_list_os_queue_page',
        {
          p_status: status,
          p_cursor: cursor,
          p_limit: lastRpcLimit,
        }
      );

      if (queueError) {
        if (isRpcMissing(queueError)) {
          const legacy = await queryWorkshopTasksLegacyAll(supabase, tab);
          return { items: legacy, nextCursor: null, totalOs: legacy.length };
        }
        throw queueError;
      }

      const rows = queueRows ?? [];
      lastRpcRowCount = rows.length;
      if (rows.length === 0) break;

      const hasMoreRpcRows = rows.length > remaining;
      const pageRows = hasMoreRpcRows ? rows.slice(0, remaining) : rows;
      const osIds = pageRows.map((r: { service_order_id: string }) =>
        String(r.service_order_id)
      );

      let seriesRows = await fetchWorkshopSeriesForOsIds(supabase, osIds, status);
      seriesRows = await enrichWorkshopRowsBeforeGroup(supabase, seriesRows, tab);
      const groups = await finalizeWorkshopTaskGroups(
        supabase,
        groupWorkshopSeriesRows(seriesRows),
      );

      for (const group of groups) {
        if (items.length >= limit) break;
        items.push(group);
      }

      cursor = String(pageRows[pageRows.length - 1]?.service_order_id || '');
      if (!cursor) break;

      // Cola RPC agotada (menos filas que el lote pedido).
      if (rows.length < lastRpcLimit) break;
    }

    const trimmed = items.slice(0, limit);
    const { data: totalOs, error: countError } = await supabase.rpc(
      'count_workshop_os_by_status',
      { p_status: status }
    );
    if (countError && !isRpcMissing(countError)) {
      console.warn('[workshop/server] count RPC failed:', countError.message);
    }

    const queueHasMore = lastRpcRowCount >= lastRpcLimit && lastRpcLimit > 0;

    return {
      items: trimmed,
      nextCursor: trimmed.length > 0 && queueHasMore ? cursor : null,
      totalOs: typeof totalOs === 'number' ? totalOs : null,
    };
  }

  const [{ data: queueRows, error: queueError }, { data: totalOs, error: countError }] =
    await Promise.all([
      supabase.rpc('workshop_list_os_queue_page', {
        p_status: status,
        p_cursor: opts.cursor ?? null,
        p_limit: limit + 1,
      }),
      supabase.rpc('count_workshop_os_by_status', { p_status: status }),
    ]);

  if (queueError) {
    if (isRpcMissing(queueError)) {
      const items = await queryWorkshopTasksLegacyAll(supabase, tab);
      return { items, nextCursor: null, totalOs: items.length };
    }
    throw queueError;
  }

  if (countError && !isRpcMissing(countError)) {
    console.warn('[workshop/server] count RPC failed:', countError.message);
  }

  const rows = queueRows ?? [];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const osIds = pageRows.map((r: { service_order_id: string }) => String(r.service_order_id));

  let seriesRows = await fetchWorkshopSeriesForOsIds(supabase, osIds, status);
  seriesRows = await enrichWorkshopRowsBeforeGroup(supabase, seriesRows, tab);
  const items = await finalizeWorkshopTaskGroups(
    supabase,
    groupWorkshopSeriesRows(seriesRows),
  );

  return {
    items,
    nextCursor: hasMore ? String(pageRows[pageRows.length - 1].service_order_id) : null,
    totalOs: typeof totalOs === 'number' ? totalOs : null,
  };
}

async function queryWorkshopTasksLegacyAll(
  supabase: SupabaseClient,
  tab: WorkshopTabId
): Promise<any[]> {
  const status = TAB_TO_STATUS[tab as Exclude<WorkshopTabId, 'listo'>];
  let rows = await fetchWorkshopSeriesPaginated(supabase, [status]);
  if (status === 'in_central_warehouse') {
    rows = await attachWorkshopAuditFlags(supabase, rows, 'exclude_warehouse_stock');
  }
  rows = await enrichWorkshopRowsBeforeGroup(supabase, rows, tab);
  return finalizeWorkshopTaskGroups(supabase, groupWorkshopSeriesRows(rows));
}

/** Catálogos operativos de Taller con relaciones diagnóstico→reparación. */
export async function fetchWorkshopOperationCatalogs(supabase: SupabaseClient) {
  const [diagnosticsRes, repairsRes, reacondRes, relRes, techRelRes] = await Promise.all([
    supabase.from('cat_diagnostics').select(CAT_DIAGNOSTIC_SELECT).order('name'),
    supabase.from('cat_repairs').select('id, name').order('name'),
    supabase.from('cat_reacondicionado_tests').select('id, name, technology_ids, model_ids').order('name'),
    supabase.from('cat_diagnostic_repairs').select(CAT_DIAGNOSTIC_REPAIR_SELECT),
    supabase.from('cat_diagnostic_technologies').select(CAT_DIAGNOSTIC_TECHNOLOGY_SELECT),
  ]);

  if (diagnosticsRes.error) throw diagnosticsRes.error;
  if (repairsRes.error) throw repairsRes.error;
  if (reacondRes.error) throw reacondRes.error;

  const relData = relRes.data ?? [];
  const techRelData = techRelRes.data ?? [];
  const diagnosticsAll = (diagnosticsRes.data ?? []).map((d) => {
    const rels = relData.filter((r: { diagnostic_id: string }) => r.diagnostic_id === d.id);
    const techRels = techRelData.filter(
      (r: { diagnostic_id: string }) => r.diagnostic_id === d.id,
    );
    const rawOutcomes = Array.isArray((d as { allowed_outcomes?: unknown }).allowed_outcomes)
      ? ((d as { allowed_outcomes: unknown[] }).allowed_outcomes as string[])
      : [];
    return {
      id: d.id,
      nombre: d.name,
      reparacionesIds: rels.map((r: { repair_id: string }) => r.repair_id),
      technologyIds: techRels.map((r: { technology_id: string }) => r.technology_id),
      allowedOutcomes: rawOutcomes,
    };
  });
  const repairsAll = (repairsRes.data ?? []).map((r) => ({ id: r.id, nombre: r.name }));

  return {
    diagnostics: dedupeCatalogByName(diagnosticsAll),
    repairs: dedupeCatalogByName(repairsAll),
    catalogNamesById: Object.fromEntries(
      buildCatalogNameLookup([...diagnosticsAll, ...repairsAll]),
    ),
    reacondicionadoTests: reacondRes.data ?? [],
  };
}

export { WORKSHOP_AUDIT_ACTIONS_LIST };
