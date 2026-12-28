import type { SupabaseClient } from '@supabase/supabase-js';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import type { WorkshopQueueExcelFilters, WorkshopQueueFilterCol, WorkshopQueueTabId } from '@/modules/workshop/shared/workshopQueueColumnFilters';
import {
  hasActiveWorkshopQueueExcelFilters,
  workshopQueueFilterColumnsForTab,
} from '@/modules/workshop/shared/workshopQueueColumnFilters';
import {
  sortWorkshopGroups,
  workshopGroupMatchesServerFilters,
  workshopQueueUniqueValuesFromGroups,
} from '@/modules/workshop/server/workshopQueueFilterHelpers';
import { listDispatchedSkusByServiceOrders } from '@/modules/parts/server/partsService';
import type { WorkshopTaskLabelSources } from '@/modules/workshop/shared/workshopTaskLabels';

export type WorkshopTasksServerFilterOpts = {
  technologyId?: string | null;
  modelId?: string | null;
  sortCol?: WorkshopQueueFilterCol | null;
  sortDir?: 'asc' | 'desc' | null;
  excelFilters?: WorkshopQueueExcelFilters | null;
  /** 1-based cuando hay filtros u orden. */
  page?: number;
  limit: number;
};

export function hasWorkshopServerFilters(opts: WorkshopTasksServerFilterOpts): boolean {
  return Boolean(
    opts.technologyId ||
      opts.modelId ||
      opts.sortCol ||
      (opts.excelFilters && hasActiveWorkshopQueueExcelFilters(opts.excelFilters)),
  );
}

const OS_ID_CHUNK = 80;
const ENRICH_BATCH_OS = 35;

export async function filterQueueOsIdsByTechnologyModel(
  supabase: SupabaseClient,
  osIds: string[],
  status: string,
  technologyId?: string | null,
  modelId?: string | null,
): Promise<string[]> {
  if ((!technologyId && !modelId) || osIds.length === 0) return osIds;
  const matched = new Set<string>();

  for (let i = 0; i < osIds.length; i += OS_ID_CHUNK) {
    const chunk = osIds.slice(i, i + OS_ID_CHUNK);
    let q = supabase
      .from('series')
      .select('service_order_id, model_id, models!inner(id, technology_id)')
      .in('service_order_id', chunk)
      .eq('current_status', status);

    if (modelId) q = q.eq('model_id', modelId);
    if (technologyId) q = q.eq('models.technology_id', technologyId);

    const { data, error } = await q;
    if (error) throw error;
    for (const row of data ?? []) {
      if (row.service_order_id) matched.add(String(row.service_order_id));
    }
  }

  return osIds.filter((id) => matched.has(id));
}

async function loadSkuMapForOsIds(serviceOrderIds: string[]): Promise<Record<string, string>> {
  if (serviceOrderIds.length === 0) return {};
  const rows = await listDispatchedSkusByServiceOrders(serviceOrderIds);
  const map: Record<string, string> = {};
  for (const row of rows) map[row.serviceOrderId] = row.label;
  return map;
}

export type WorkshopQueueFacetTech = { id: string; name: string; os_count: number };
export type WorkshopQueueFacetModel = {
  id: string;
  name: string;
  technology_id: string | null;
  os_count: number;
};

/** Tecnologías y modelos presentes en la cola (SQL, sin descargar filas al cliente). */
export async function fetchWorkshopQueueTechModelFacets(
  supabase: SupabaseClient,
  tab: WorkshopQueueTabId,
  status: string,
  scrapsEligible: boolean,
): Promise<{ technologies: WorkshopQueueFacetTech[]; models: WorkshopQueueFacetModel[] }> {
  let q = supabase
    .from('series')
    .select(
      'service_order_id, model_id, models!inner(id, name, technology_id, technologies!inner(id, name))',
    )
    .eq('current_status', status)
    .not('service_order_id', 'is', null);

  if (scrapsEligible) {
    q = q.is('current_box_id', null);
  }

  const { data, error } = await q;
  if (error) throw error;

  const techMap = new Map<string, { id: string; name: string; os: Set<string> }>();
  const modelMap = new Map<
    string,
    { id: string; name: string; technology_id: string | null; os: Set<string> }
  >();

  for (const row of data ?? []) {
    const osId = String(row.service_order_id);
    const model = row.models as {
      id?: string;
      name?: string;
      technology_id?: string | null;
      technologies?: { id?: string; name?: string } | null;
    } | null;
    if (!model?.id) continue;

    const techId = model.technologies?.id ? String(model.technologies.id) : null;
    const techName = String(model.technologies?.name || 'SIN TECNOLOGÍA').trim() || 'SIN TECNOLOGÍA';
    if (techId) {
      const prev = techMap.get(techId) ?? { id: techId, name: techName, os: new Set<string>() };
      prev.os.add(osId);
      techMap.set(techId, prev);
    }

    const mid = String(model.id);
    const mprev = modelMap.get(mid) ?? {
      id: mid,
      name: String(model.name || 'S/N'),
      technology_id: techId,
      os: new Set<string>(),
    };
    mprev.os.add(osId);
    modelMap.set(mid, mprev);
  }

  const technologies = [...techMap.values()]
    .map((t) => ({ id: t.id, name: t.name, os_count: t.os.size }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  const models = [...modelMap.values()]
    .map((m) => ({
      id: m.id,
      name: m.name,
      technology_id: m.technology_id,
      os_count: m.os.size,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return { technologies, models };
}

type BuildFilteredPageDeps = {
  collectOsIds: () => Promise<string[]>;
  status: string;
  tab: WorkshopQueueTabId;
  scrapsPostFilter?: (groups: any[]) => any[];
  enrichAndGroup: (osIds: string[]) => Promise<any[]>;
  catalog: WorkshopTaskLabelSources;
};

/** Evalúa filtros/orden en servidor; devuelve solo la página pedida. */
export async function buildFilteredWorkshopTaskPage(
  supabase: SupabaseClient,
  deps: BuildFilteredPageDeps,
  opts: WorkshopTasksServerFilterOpts,
): Promise<{ items: any[]; totalOs: number }> {
  let osIds = await deps.collectOsIds();

  if (deps.tab === 'scraps' && deps.scrapsPostFilter) {
    // scraps: excluir OS ya en caja vía RPC al listar; facets ya filtran current_box_id null.
  }

  osIds = await filterQueueOsIdsByTechnologyModel(
    supabase,
    osIds,
    deps.status,
    opts.technologyId,
    opts.modelId,
  );

  const needsSku =
    deps.tab === 'reparacion' ||
    deps.tab === 'l3' ||
    Boolean(opts.excelFilters?.sku && opts.excelFilters.sku.size > 0) ||
    opts.sortCol === 'sku';

  const matchedGroups: any[] = [];

  for (let i = 0; i < osIds.length; i += ENRICH_BATCH_OS) {
    const batchIds = osIds.slice(i, i + ENRICH_BATCH_OS);
    let groups = await deps.enrichAndGroup(batchIds);
    if (deps.scrapsPostFilter) {
      groups = deps.scrapsPostFilter(groups);
    }

    let skuByOs: Record<string, string> = {};
    if (needsSku && batchIds.length > 0) {
      skuByOs = await loadSkuMapForOsIds(batchIds);
    }

    for (const group of groups) {
      if (
        !workshopGroupMatchesServerFilters(group, deps.catalog, skuByOs, opts.excelFilters)
      ) {
        continue;
      }
      matchedGroups.push(group);
    }
  }

  let skuAll: Record<string, string> = {};
  if (needsSku && matchedGroups.length > 0) {
    const allOs = matchedGroups.map((g) => String(g.service_order_id || g.id || '')).filter(Boolean);
    skuAll = await loadSkuMapForOsIds(allOs);
  }

  const sorted = sortWorkshopGroups(
    matchedGroups,
    opts.sortCol,
    opts.sortDir,
    deps.catalog,
    skuAll,
  );

  const page = Math.max(1, opts.page ?? 1);
  const limit = Math.min(Math.max(opts.limit, 1), BATCH_LIMITS.API_PAGE_MAX);
  const start = (page - 1) * limit;
  const items = sorted.slice(start, start + limit);

  return { items, totalOs: sorted.length };
}

export async function fetchWorkshopQueueColumnValues(
  deps: BuildFilteredPageDeps,
  supabase: SupabaseClient,
  opts: WorkshopTasksServerFilterOpts,
  column: WorkshopQueueFilterCol,
  exceptColumn?: WorkshopQueueFilterCol,
): Promise<string[]> {
  const filters = { ...opts.excelFilters } as WorkshopQueueExcelFilters | null;
  if (filters && exceptColumn && filters[exceptColumn]) {
    filters[exceptColumn] = null;
  }

  let osIds = await deps.collectOsIds();
  osIds = await filterQueueOsIdsByTechnologyModel(
    supabase,
    osIds,
    deps.status,
    opts.technologyId,
    opts.modelId,
  );

  const allGroups: any[] = [];
  const scanCap = Math.min(osIds.length, MAX_FACET_SCAN_OS);
  for (let i = 0; i < scanCap; i += ENRICH_BATCH_OS) {
    const batchIds = osIds.slice(i, i + ENRICH_BATCH_OS);
    let groups = await deps.enrichAndGroup(batchIds);
    if (deps.scrapsPostFilter) groups = deps.scrapsPostFilter(groups);
    const skuByOs = await loadSkuMapForOsIds(batchIds);
    for (const group of groups) {
      if (!workshopGroupMatchesServerFilters(group, deps.catalog, skuByOs, filters)) continue;
      allGroups.push(group);
      if (allGroups.length >= MAX_FACET_SCAN_GROUPS) break;
    }
    if (allGroups.length >= MAX_FACET_SCAN_GROUPS) break;
  }

  const skuAll = await loadSkuMapForOsIds(
    allGroups.map((g) => String(g.service_order_id || g.id || '')).filter(Boolean),
  );

  return workshopQueueUniqueValuesFromGroups(allGroups, column, deps.catalog, skuAll).slice(
    0,
  500,
  );
}

export async function fetchAllWorkshopQueueFilterValues(
  deps: BuildFilteredPageDeps,
  supabase: SupabaseClient,
  opts: WorkshopTasksServerFilterOpts,
): Promise<Record<WorkshopQueueFilterCol, string[]>> {
  const cols = workshopQueueFilterColumnsForTab(deps.tab);
  const empty = {} as Record<WorkshopQueueFilterCol, string[]>;
  for (const col of cols) empty[col] = [];

  let osIds = await deps.collectOsIds();
  osIds = await filterQueueOsIdsByTechnologyModel(
    supabase,
    osIds,
    deps.status,
    opts.technologyId,
    opts.modelId,
  );

  const allGroups: any[] = [];
  const scanCap = Math.min(osIds.length, MAX_FACET_SCAN_OS);
  for (let i = 0; i < scanCap; i += ENRICH_BATCH_OS) {
    const batchIds = osIds.slice(i, i + ENRICH_BATCH_OS);
    let groups = await deps.enrichAndGroup(batchIds);
    if (deps.scrapsPostFilter) groups = deps.scrapsPostFilter(groups);
    const skuByOs = await loadSkuMapForOsIds(batchIds);
    for (const group of groups) {
      if (!workshopGroupMatchesServerFilters(group, deps.catalog, skuByOs, opts.excelFilters)) {
        continue;
      }
      allGroups.push(group);
      if (allGroups.length >= MAX_FACET_SCAN_GROUPS) break;
    }
    if (allGroups.length >= MAX_FACET_SCAN_GROUPS) break;
  }

  const skuAll = await loadSkuMapForOsIds(
    allGroups.map((g) => String(g.service_order_id || g.id || '')).filter(Boolean),
  );

  for (const col of cols) {
    empty[col] = workshopQueueUniqueValuesFromGroups(allGroups, col, deps.catalog, skuAll).slice(
      0,
      500,
    );
  }
  return empty;
}

const MAX_FACET_SCAN_OS = 2_500;
const MAX_FACET_SCAN_GROUPS = 2_500;