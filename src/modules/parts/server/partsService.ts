import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';
import { resolveProfileDisplayNames } from '@/shared/infrastructure/profiles/resolveProfileDisplayNames';
import { expandOperationalRoles } from '@/shared/authz/roleGuard';
import { buildPartCompatibilityWrite, normalizePartCompatibility } from './partsCompatibility';

export type PartCatalogInput = {
  sku: string;
  name: string;
  description?: string | null;
  category?: string | null;
  brand_id?: string | null;
  model_id?: string | null;
  brand_ids?: string[];
  model_ids?: string[];
  manufacturer?: string | null;
  part_number?: string | null;
  uom?: string;
  standard_cost?: number;
  internal_price?: number;
  stock_min?: number;
  stock_max?: number;
  reorder_point?: number;
  lead_time_days?: number;
  requires_return?: boolean;
  primary_supplier?: string | null;
  active?: boolean;
};

export type CreatePartRequestInput = {
  serviceOrderId: string;
  seriesId?: string | null;
  seriesIds?: string[];
  serialNumber?: string | null;
  serialNumbers?: string[];
  brandId?: string | null;
  modelId?: string | null;
  technicianId?: string | null;
  technicianName?: string | null;
  priority?: 'NORMAL' | 'URGENTE';
  reason?: string | null;
  notes?: string | null;
  catalogId: string;
  qty: number;
};

export type StockSourceType = 'NEW' | 'RECOVERED';

export type CreatePartRequestBatchInput = {
  catalogId: string;
  qtyPerOrder: number;
  priority?: 'NORMAL' | 'URGENTE';
  reason?: string | null;
  notes?: string | null;
  technicianId?: string | null;
  technicianName?: string | null;
  orders: Array<{
    serviceOrderId: string;
    seriesId?: string | null;
    seriesIds?: string[];
    serialNumber?: string | null;
    serialNumbers?: string[];
    brandId?: string | null;
    modelId?: string | null;
  }>;
};

function adminClient(db?: SupabaseClient): SupabaseClient {
  return db ?? getSupabaseServerClient();
}

function availableQty(onHand: number, reserved: number): number {
  return Math.max(0, onHand - reserved);
}

/** Etapas Taller desde las que se puede solicitar pieza. */
const PART_REQUEST_SOURCE_STATUSES = ['in_qc', 'in_control_warehouse'] as const;
type PartRequestResumeStatus = (typeof PART_REQUEST_SOURCE_STATUSES)[number];

function resolvePartRequestResumeStatus(
  statuses: Array<string | null | undefined>,
): PartRequestResumeStatus {
  if (statuses.some((s) => String(s) === 'in_control_warehouse')) {
    return 'in_control_warehouse';
  }
  return 'in_qc';
}

function parseStoredResumeStatus(value: unknown): PartRequestResumeStatus {
  return String(value) === 'in_control_warehouse' ? 'in_control_warehouse' : 'in_qc';
}

/**
 * `part_reservations` es la fuente de verdad de lo reservado: los contadores de
 * `parts_inventory` son un cache que puede quedar desfasado si una escritura
 * falla a medias. Recalcularlos desde el libro evita reservados negativos.
 */
async function syncReservedCounters(admin: SupabaseClient, inventoryId: string, catalogId: string) {
  const { data: active, error } = await admin
    .from('part_reservations')
    .select('qty, source_type')
    .eq('catalog_id', catalogId)
    .eq('status', 'ACTIVE');
  if (error) throw new BusinessException(error.message);

  let reservedNew = 0;
  let reservedRecovered = 0;
  for (const row of active || []) {
    if (row.source_type === 'RECOVERED') reservedRecovered += Number(row.qty || 0);
    else reservedNew += Number(row.qty || 0);
  }

  const { error: updateError } = await admin
    .from('parts_inventory')
    .update({
      qty_reserved: reservedNew + reservedRecovered,
      qty_new_reserved: reservedNew,
      qty_recovered_reserved: reservedRecovered,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inventoryId);
  if (updateError) throw new BusinessException(updateError.message);

  return { reservedNew, reservedRecovered };
}

async function ensureInventoryRow(admin: SupabaseClient, catalogId: string) {
  const { data } = await admin
    .from('parts_inventory')
    .select(
      'id, catalog_id, qty_on_hand, qty_reserved, qty_new_on_hand, qty_recovered_on_hand, qty_new_reserved, qty_recovered_reserved, location'
    )
    .eq('catalog_id', catalogId)
    .maybeSingle();
  if (data) return data;
  const { data: created, error } = await admin
    .from('parts_inventory')
    .insert({
      catalog_id: catalogId,
      qty_on_hand: 0,
      qty_reserved: 0,
      qty_new_on_hand: 0,
      qty_recovered_on_hand: 0,
      qty_new_reserved: 0,
      qty_recovered_reserved: 0,
    })
    .select(
      'id, catalog_id, qty_on_hand, qty_reserved, qty_new_on_hand, qty_recovered_on_hand, qty_new_reserved, qty_recovered_reserved, location'
    )
    .single();
  if (error || !created) throw new BusinessException(error?.message || 'No se pudo crear inventario');
  return created;
}

async function writeMovement(
  admin: SupabaseClient,
  row: {
    catalog_id: string;
    movement_type: string;
    qty: number;
    source_type?: StockSourceType;
    unit_cost?: number;
    service_order_id?: string | null;
    series_id?: string | null;
    ref_type?: string | null;
    ref_id?: string | null;
    notes?: string | null;
    created_by?: string | null;
  }
) {
  const { error } = await admin.from('part_movements').insert({
    catalog_id: row.catalog_id,
    movement_type: row.movement_type,
    qty: row.qty,
    source_type: row.source_type ?? 'NEW',
    unit_cost: row.unit_cost ?? 0,
    service_order_id: row.service_order_id ?? null,
    series_id: row.series_id ?? null,
    ref_type: row.ref_type ?? null,
    ref_id: row.ref_id ?? null,
    notes: row.notes ?? null,
    created_by: row.created_by ?? null,
  });
  if (error) throw new BusinessException(error.message);
}

export async function listPartsCatalog(db?: SupabaseClient, opts?: { activeOnly?: boolean; modelId?: string; brandId?: string; q?: string }) {
  const admin = adminClient(db);
  let query = admin
    .from('parts_catalog')
    .select(
      '*, brands:brand_id(id, name), models:model_id(id, name), compatible_models:part_catalog_models(model_id, models:model_id(id, name, brand_id, brands:brand_id(id, name))), inventory:parts_inventory(qty_on_hand, qty_reserved, qty_new_on_hand, qty_recovered_on_hand, qty_new_reserved, qty_recovered_reserved, location)'
    )
    .order('sku');
  if (opts?.activeOnly !== false) query = query.eq('active', true);
  if (opts?.q?.trim()) {
    const q = opts.q.trim();
    query = query.or(`sku.ilike.%${q}%,name.ilike.%${q}%,description.ilike.%${q}%`);
  }
  const { data, error } = await query;
  if (error) throw new BusinessException(error.message);
  const mapped = (data ?? []).map((row: any) => {
    const inv = Array.isArray(row.inventory) ? row.inventory[0] : row.inventory;
    const onHand = Number(inv?.qty_on_hand ?? 0);
    const reserved = Number(inv?.qty_reserved ?? 0);
    const onHandNew = Number(inv?.qty_new_on_hand ?? onHand);
    const onHandRecovered = Number(inv?.qty_recovered_on_hand ?? 0);
    const reservedNew = Number(inv?.qty_new_reserved ?? reserved);
    const reservedRecovered = Number(inv?.qty_recovered_reserved ?? 0);
    const compatibility = normalizePartCompatibility(row);
    const compatibleModels = (row.compatible_models ?? []).map((relation: any) => {
      const model = Array.isArray(relation.models) ? relation.models[0] : relation.models;
      const brand = Array.isArray(model?.brands) ? model.brands[0] : model?.brands;
      return { id: relation.model_id, name: model?.name, brand_id: model?.brand_id, brand_name: brand?.name };
    });
    return {
      ...row,
      ...compatibility,
      compatible_models: compatibleModels,
      qty_on_hand: onHand,
      qty_reserved: reserved,
      qty_available: availableQty(onHand, reserved),
      qty_new_on_hand: onHandNew,
      qty_recovered_on_hand: onHandRecovered,
      qty_new_reserved: reservedNew,
      qty_recovered_reserved: reservedRecovered,
      qty_new_available: availableQty(onHandNew, reservedNew),
      qty_recovered_available: availableQty(onHandRecovered, reservedRecovered),
      brand_name: row.brands?.name ?? null,
      model_name: row.models?.name ?? null,
      location: inv?.location ?? null,
      inventory_id: inv?.id ?? null,
    };
  });
  return mapped.filter((row) => {
    if (opts?.brandId && !row.brand_ids.includes(opts.brandId)) return false;
    if (opts?.modelId && !row.model_ids.includes(opts.modelId)) return false;
    return true;
  });
}

export async function upsertPartsCatalog(input: PartCatalogInput, db?: SupabaseClient) {
  const admin = adminClient(db);
  const sku = String(input.sku || '').trim().toUpperCase();
  if (!sku || !input.name?.trim()) {
    throw new ValidationException('SKU y nombre son obligatorios');
  }
  const requestedBrandIds = input.brand_ids ?? (input.brand_id ? [input.brand_id] : []);
  const requestedModelIds = input.model_ids ?? (input.model_id ? [input.model_id] : []);
  let modelRows: Array<{ id: string; brand_id: string | null }> = [];
  if (requestedModelIds.length > 0) {
    const { data: foundModels, error: modelsError } = await admin
      .from('models')
      .select('id, brand_id')
      .in('id', [...new Set(requestedModelIds)]);
    if (modelsError) throw new BusinessException(modelsError.message);
    modelRows = foundModels ?? [];
  }
  const compatibility = buildPartCompatibilityWrite(requestedBrandIds, requestedModelIds, modelRows);
  if (new Set(requestedModelIds).size !== compatibility.modelIds.length) {
    throw new ValidationException('Uno o más modelos no pertenecen a las marcas seleccionadas');
  }
  const payload = {
    sku,
    name: input.name.trim(),
    description: input.description ?? null,
    category: input.category ?? null,
    brand_id: compatibility.primaryBrandId,
    model_id: compatibility.primaryModelId,
    manufacturer: input.manufacturer ?? null,
    part_number: input.part_number ?? null,
    uom: input.uom || 'UN',
    standard_cost: Number(input.standard_cost ?? 0),
    internal_price: Number(input.internal_price ?? 0),
    stock_min: Number(input.stock_min ?? 0),
    stock_max: Number(input.stock_max ?? 0),
    reorder_point: Number(input.reorder_point ?? 0),
    lead_time_days: Number(input.lead_time_days ?? 0),
    requires_return: input.requires_return !== false,
    primary_supplier: input.primary_supplier ?? null,
    active: input.active !== false,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin
    .from('parts_catalog')
    .upsert(payload, { onConflict: 'sku' })
    .select('*')
    .single();
  if (error || !data) throw new BusinessException(error?.message || 'No se pudo guardar catálogo');
  const { error: deleteCompatibilityError } = await admin
    .from('part_catalog_models')
    .delete()
    .eq('catalog_id', data.id);
  if (deleteCompatibilityError) throw new BusinessException(deleteCompatibilityError.message);
  if (compatibility.modelIds.length > 0) {
    const { error: compatibilityError } = await admin.from('part_catalog_models').insert(
      compatibility.modelIds.map((modelId) => ({ catalog_id: data.id, model_id: modelId })),
    );
    if (compatibilityError) throw new BusinessException(compatibilityError.message);
  }
  await ensureInventoryRow(admin, String(data.id));
  return { ...data, brand_ids: compatibility.brandIds, model_ids: compatibility.modelIds };
}

export async function listPartsInventory(db?: SupabaseClient) {
  const rows = await listPartsCatalog(db, { activeOnly: true });
  return rows;
}

export async function adjustPartsInventory(opts: {
  catalogId: string;
  qtyDelta: number;
  sourceType?: StockSourceType;
  notes?: string;
  userId?: string | null;
  movementType?: 'IN_ADJUST' | 'OUT_ADJUST' | 'IN_PURCHASE' | 'IN_HARVEST';
  unitCost?: number;
  serviceOrderId?: string | null;
  seriesId?: string | null;
  refType?: string | null;
  refId?: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  if (!opts.catalogId || !Number.isFinite(opts.qtyDelta) || opts.qtyDelta === 0) {
    throw new ValidationException('catalogId y qtyDelta distintos de 0 son requeridos');
  }
  const inv = await ensureInventoryRow(admin, opts.catalogId);
  const source: StockSourceType = opts.sourceType === 'RECOVERED' ? 'RECOVERED' : 'NEW';
  const currNewOnHand = Number(inv.qty_new_on_hand ?? inv.qty_on_hand ?? 0);
  const currRecOnHand = Number(inv.qty_recovered_on_hand ?? 0);
  const currNewReserved = Number(inv.qty_new_reserved ?? inv.qty_reserved ?? 0);
  const currRecReserved = Number(inv.qty_recovered_reserved ?? 0);

  let nextNewOnHand = currNewOnHand;
  let nextRecOnHand = currRecOnHand;
  if (source === 'NEW') nextNewOnHand += opts.qtyDelta;
  else nextRecOnHand += opts.qtyDelta;

  if (nextNewOnHand < currNewReserved) {
    throw new BusinessException('El ajuste dejaría stock NUEVO físico menor que el reservado');
  }
  if (nextRecOnHand < currRecReserved) {
    throw new BusinessException('El ajuste dejaría stock RECUPERADO físico menor que el reservado');
  }
  if (nextNewOnHand < 0 || nextRecOnHand < 0) {
    throw new BusinessException('Stock insuficiente para el ajuste en el tipo seleccionado');
  }

  const next = nextNewOnHand + nextRecOnHand;
  const nextReserved = currNewReserved + currRecReserved;
  if (next < nextReserved) {
    throw new BusinessException('El ajuste dejaría stock físico menor que el reservado');
  }
  const { error } = await admin
    .from('parts_inventory')
    .update({
      qty_on_hand: next,
      qty_reserved: nextReserved,
      qty_new_on_hand: nextNewOnHand,
      qty_recovered_on_hand: nextRecOnHand,
      qty_new_reserved: currNewReserved,
      qty_recovered_reserved: currRecReserved,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inv.id);
  if (error) throw new BusinessException(error.message);
  const type =
    opts.movementType ||
    (opts.qtyDelta > 0 ? 'IN_ADJUST' : 'OUT_ADJUST');
  await writeMovement(admin, {
    catalog_id: opts.catalogId,
    movement_type: type,
    qty: Math.abs(opts.qtyDelta),
    source_type: source,
    unit_cost: opts.unitCost ?? 0,
    notes: opts.notes,
    created_by: opts.userId,
    service_order_id: opts.serviceOrderId ?? null,
    series_id: opts.seriesId ?? null,
    ref_type: opts.refType ?? 'manual_adjust',
    ref_id: opts.refId ?? null,
  });
  return { catalog_id: opts.catalogId, qty_on_hand: next, qty_reserved: nextReserved };
}

/** Solicitud desde Reparación o L3: crea request + mueve series de la OS a waiting_parts. */
export async function createPartRequest(input: CreatePartRequestInput, db?: SupabaseClient) {
  const admin = adminClient(db);
  if (!input.serviceOrderId || !input.catalogId || !(input.qty > 0)) {
    throw new ValidationException('OS, pieza y cantidad son obligatorios');
  }
  const { data: catalog } = await admin
    .from('parts_catalog')
    .select('id, active, requires_return, standard_cost, name, sku')
    .eq('id', input.catalogId)
    .maybeSingle();
  if (!catalog?.active) throw new BusinessException('La pieza no está activa en el catálogo');

  const { data: sourceSeries, error: sourceErr } = await admin
    .from('series')
    .select('id, current_status')
    .eq('service_order_id', input.serviceOrderId)
    .in('current_status', [...PART_REQUEST_SOURCE_STATUSES]);
  if (sourceErr) throw new BusinessException(sourceErr.message);
  if (!sourceSeries?.length) {
    throw new BusinessException(
      'La OS debe estar en Reparación o L3 para solicitar pieza.',
    );
  }
  const resumeStatus = resolvePartRequestResumeStatus(
    sourceSeries.map((row) => row.current_status),
  );

  const { data: reqNum } = await admin.rpc('next_part_request_number');
  const { data: request, error: reqErr } = await admin
    .from('part_requests')
    .insert({
      request_number: reqNum || null,
      service_order_id: input.serviceOrderId,
      series_id: input.seriesId || null,
      series_ids: input.seriesIds?.length
        ? [...new Set(input.seriesIds.filter(Boolean))]
        : input.seriesId
          ? [input.seriesId]
          : [],
      serial_number: input.serialNumber || null,
      serial_numbers: input.serialNumbers?.length
        ? [...new Set(input.serialNumbers.filter(Boolean))]
        : input.serialNumber
          ? [input.serialNumber]
          : [],
      brand_id: input.brandId || null,
      model_id: input.modelId || null,
      technician_id: input.technicianId || null,
      technician_name: input.technicianName || null,
      priority: input.priority || 'NORMAL',
      reason: input.reason || null,
      notes: input.notes || null,
      resume_status: resumeStatus,
      status: 'PENDING',
    })
    .select('*')
    .single();
  if (reqErr || !request) throw new BusinessException(reqErr?.message || 'No se pudo crear solicitud');

  const { data: item, error: itemErr } = await admin
    .from('part_request_items')
    .insert({
      request_id: request.id,
      catalog_id: input.catalogId,
      qty_requested: input.qty,
      status: 'PENDING',
    })
    .select('*')
    .single();
  if (itemErr || !item) throw new BusinessException(itemErr?.message || 'No se pudo crear ítem');

  // Mover series elegibles (Reparación o L3) a waiting_parts
  const { error: stErr } = await admin
    .from('series')
    .update({ current_status: 'waiting_parts', updated_at: new Date().toISOString() })
    .eq('service_order_id', input.serviceOrderId)
    .in('current_status', [...PART_REQUEST_SOURCE_STATUSES]);
  if (stErr) throw new BusinessException(stErr.message);

  return { request, item, catalog };
}

/** Crea una solicitud independiente por OS y las agrupa bajo un lote auditable. */
export async function createPartRequestBatch(
  input: CreatePartRequestBatchInput,
  db?: SupabaseClient
) {
  const admin = adminClient(db);
  const orders = [
    ...new Map(
      input.orders
        .filter((order) => order.serviceOrderId)
        .map((order) => [order.serviceOrderId, order])
    ).values(),
  ];
  if (!input.catalogId || !Number.isInteger(input.qtyPerOrder) || input.qtyPerOrder <= 0) {
    throw new ValidationException('Pieza y cantidad por OS son obligatorias');
  }
  if (orders.length < 2) {
    throw new ValidationException('El lote requiere al menos dos órdenes de servicio');
  }

  const now = new Date();
  const batchNumber = `PL-${now
    .toISOString()
    .replace(/\D/g, '')
    .slice(0, 14)}-${Math.floor(100 + Math.random() * 900)}`;
  const { data: batch, error: batchError } = await admin
    .from('part_request_batches')
    .insert({
      batch_number: batchNumber,
      catalog_id: input.catalogId,
      qty_per_order: input.qtyPerOrder,
      total_orders: orders.length,
      priority: input.priority || 'NORMAL',
      reason: input.reason || null,
      notes: input.notes || null,
      status: 'OPEN',
      requested_by: input.technicianId || null,
      requested_by_name: input.technicianName || null,
    })
    .select('*')
    .single();
  if (batchError || !batch) {
    throw new BusinessException(batchError?.message || 'No se pudo crear lote de solicitudes');
  }

  const created: Array<{ requestId: string; serviceOrderId: string }> = [];
  const errors: Array<{ serviceOrderId: string; message: string }> = [];
  for (const order of orders) {
    try {
      const result = await createPartRequest(
        {
          serviceOrderId: order.serviceOrderId,
          seriesId: order.seriesId || null,
          seriesIds: order.seriesIds || [],
          serialNumber: order.serialNumber || null,
          serialNumbers: order.serialNumbers || [],
          brandId: order.brandId || null,
          modelId: order.modelId || null,
          technicianId: input.technicianId || null,
          technicianName: input.technicianName || null,
          priority: input.priority || 'NORMAL',
          reason: input.reason || null,
          notes: input.notes || null,
          catalogId: input.catalogId,
          qty: input.qtyPerOrder,
        },
        admin
      );
      const { error } = await admin
        .from('part_requests')
        .update({ batch_id: batch.id })
        .eq('id', result.request.id);
      if (error) throw new BusinessException(error.message);
      created.push({
        requestId: String(result.request.id),
        serviceOrderId: order.serviceOrderId,
      });
    } catch (error) {
      errors.push({
        serviceOrderId: order.serviceOrderId,
        message: error instanceof Error ? error.message : 'Error desconocido',
      });
    }
  }

  await admin
    .from('part_request_batches')
    .update({
      status: errors.length > 0 ? (created.length > 0 ? 'PARTIAL' : 'CANCELLED') : 'OPEN',
      updated_at: new Date().toISOString(),
    })
    .eq('id', batch.id);

  if (created.length === 0) {
    throw new BusinessException(
      `No se pudo crear ninguna solicitud del lote: ${errors[0]?.message || 'error desconocido'}`
    );
  }
  return { batch, created, errors };
}

export async function listPartRequests(db?: SupabaseClient, opts?: { status?: string }) {
  const admin = adminClient(db);
  let q = admin
    .from('part_requests')
    .select(
      `*,
      service_orders:service_order_id(id, os_label),
      batch:batch_id(id, batch_number, total_orders, status),
      brands:brand_id(id, name),
      models:model_id(id, name),
      items:part_request_items(
        *,
        catalog:catalog_id(id, sku, name, requires_return, standard_cost, stock_min, lead_time_days)
      )`
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (opts?.status) q = q.eq('status', opts.status);
  const { data, error } = await q;
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function reservePartRequestItem(opts: {
  requestItemId: string;
  qty?: number;
  sourceType?: StockSourceType;
  userId?: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: item } = await admin
    .from('part_request_items')
    .select('*, request:request_id(id, service_order_id, status)')
    .eq('id', opts.requestItemId)
    .maybeSingle();
  if (!item) throw new BusinessException('Ítem de solicitud no encontrado');
  if (['DISPATCHED', 'REJECTED', 'CANCELLED'].includes(String(item.status))) {
    throw new BusinessException(`No se puede reservar: estado ${item.status}`);
  }
  const remaining =
    Number(item.qty_requested) - Number(item.qty_reserved) - Number(item.qty_dispatched);
  const qty = Math.min(opts.qty ?? remaining, remaining);
  if (qty <= 0) throw new BusinessException('No hay cantidad pendiente por reservar');

  const inv = await ensureInventoryRow(admin, String(item.catalog_id));
  const source: StockSourceType = opts.sourceType === 'RECOVERED' ? 'RECOVERED' : 'NEW';
  const avail =
    source === 'RECOVERED'
      ? availableQty(Number(inv.qty_recovered_on_hand ?? 0), Number(inv.qty_recovered_reserved ?? 0))
      : availableQty(
          Number(inv.qty_new_on_hand ?? inv.qty_on_hand ?? 0),
          Number(inv.qty_new_reserved ?? inv.qty_reserved ?? 0)
        );
  if (avail < qty) {
    throw new BusinessException(
      `Stock ${source === 'NEW' ? 'NUEVO' : 'RECUPERADO'} insuficiente (${avail}) para reservar ${qty}.`
    );
  }

  const { data: reservation, error: rErr } = await admin
    .from('part_reservations')
    .insert({
      request_item_id: item.id,
      catalog_id: item.catalog_id,
      qty,
      source_type: source,
      status: 'ACTIVE',
      created_by: opts.userId || null,
    })
    .select('*')
    .single();
  if (rErr || !reservation) throw new BusinessException(rErr?.message || 'No se pudo reservar');

  try {
    await syncReservedCounters(admin, String(inv.id), String(item.catalog_id));
  } catch (counterError) {
    // Sin contadores actualizados la reserva quedaría huérfana y bloquearía el despacho.
    await admin.from('part_reservations').delete().eq('id', reservation.id);
    throw counterError;
  }

  await admin
    .from('part_request_items')
    .update({
      qty_reserved: Number(item.qty_reserved) + qty,
      status: 'RESERVED',
    })
    .eq('id', item.id);

  await writeMovement(admin, {
    catalog_id: String(item.catalog_id),
    movement_type: 'RESERVE',
    qty,
    source_type: source,
    service_order_id: (item as any).request?.service_order_id,
    ref_type: 'part_reservation',
    ref_id: reservation.id,
    created_by: opts.userId,
  });

  return reservation;
}

export async function rejectPartRequest(opts: {
  requestId: string;
  reason?: string;
  userId?: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: request } = await admin
    .from('part_requests')
    .select('*, items:part_request_items(*)')
    .eq('id', opts.requestId)
    .maybeSingle();
  if (!request) throw new BusinessException('Solicitud no encontrada');

  // Liberar reservas activas
  for (const item of request.items || []) {
    const { data: reservations } = await admin
      .from('part_reservations')
      .select('*')
      .eq('request_item_id', item.id)
      .eq('status', 'ACTIVE');
    for (const res of reservations || []) {
      const inv = await ensureInventoryRow(admin, String(res.catalog_id));
      const source: StockSourceType = res.source_type === 'RECOVERED' ? 'RECOVERED' : 'NEW';
      const { error: releaseError } = await admin
        .from('part_reservations')
        .update({ status: 'RELEASED', released_at: new Date().toISOString() })
        .eq('id', res.id);
      if (releaseError) throw new BusinessException(releaseError.message);
      await syncReservedCounters(admin, String(inv.id), String(res.catalog_id));
      await writeMovement(admin, {
        catalog_id: String(res.catalog_id),
        movement_type: 'UNRESERVE',
        qty: Number(res.qty),
        source_type: source,
        service_order_id: request.service_order_id,
        ref_type: 'part_reservation',
        ref_id: res.id,
        created_by: opts.userId,
      });
    }
    await admin
      .from('part_request_items')
      .update({ status: 'REJECTED', qty_reserved: 0 })
      .eq('id', item.id);
  }

  await admin
    .from('part_requests')
    .update({
      status: 'REJECTED',
      rejected_reason: opts.reason || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', request.id);

  // Devolver OS a la etapa de origen (Reparación o L3)
  const resumeStatus = parseStoredResumeStatus(
    (request as { resume_status?: string | null }).resume_status,
  );
  await admin
    .from('series')
    .update({ current_status: resumeStatus, updated_at: new Date().toISOString() })
    .eq('service_order_id', request.service_order_id)
    .eq('current_status', 'waiting_parts');

  return { ok: true };
}

/** Despacha ítems reservados (o reserva+despacha qty pendiente). Vuelve OS a etapa de origen. */
export async function dispatchPartRequest(opts: {
  requestId: string;
  userId?: string | null;
  userName?: string | null;
  notes?: string | null;
  sourceType?: StockSourceType;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: request } = await admin
    .from('part_requests')
    .select(
      `*,
      items:part_request_items(*, catalog:catalog_id(id, sku, name, requires_return, standard_cost))`
    )
    .eq('id', opts.requestId)
    .maybeSingle();
  if (!request) throw new BusinessException('Solicitud no encontrada');
  if (['FULFILLED', 'REJECTED', 'CANCELLED'].includes(String(request.status))) {
    throw new BusinessException(`Solicitud en estado ${request.status}`);
  }

  // Reservar todo antes de crear el encabezado evita despachos vacíos si falta stock.
  for (const item of request.items || []) {
    const need = Number(item.qty_requested) - Number(item.qty_dispatched);
    if (need <= 0) continue;
    const reservedQty = Number(item.qty_reserved);
    if (reservedQty < need) {
      await reservePartRequestItem(
        {
          requestItemId: item.id,
          qty: need - reservedQty,
          userId: opts.userId,
          sourceType: opts.sourceType || 'NEW',
        },
        admin
      );
    }
  }

  const { data: dispNum } = await admin.rpc('next_part_dispatch_number');
  const { data: dispatch, error: dErr } = await admin
    .from('part_dispatches')
    .insert({
      dispatch_number: dispNum || null,
      request_id: request.id,
      batch_id: request.batch_id || null,
      service_order_id: request.service_order_id,
      series_id: request.series_id,
      dispatched_by: opts.userId || null,
      dispatched_by_name: opts.userName || null,
      notes: opts.notes || null,
    })
    .select('*')
    .single();
  if (dErr || !dispatch) throw new BusinessException(dErr?.message || 'No se pudo crear despacho');

  for (const item of request.items || []) {
    const need = Number(item.qty_requested) - Number(item.qty_dispatched);
    if (need <= 0) continue;

    const { data: reservations } = await admin
      .from('part_reservations')
      .select('*')
      .eq('request_item_id', item.id)
      .eq('status', 'ACTIVE')
      .order('created_at', { ascending: true });

    let toDispatch = need;
    for (const res of reservations || []) {
      if (toDispatch <= 0) break;
      const take = Math.min(Number(res.qty), toDispatch);
      const inv = await ensureInventoryRow(admin, String(item.catalog_id));
      const source: StockSourceType = res.source_type === 'RECOVERED' ? 'RECOVERED' : 'NEW';
      const currentNewOnHand = Number(inv.qty_new_on_hand ?? inv.qty_on_hand ?? 0);
      const currentRecOnHand = Number(inv.qty_recovered_on_hand ?? 0);
      const nextNewOnHand = source === 'NEW' ? currentNewOnHand - take : currentNewOnHand;
      const nextRecOnHand = source === 'RECOVERED' ? currentRecOnHand - take : currentRecOnHand;
      if (nextNewOnHand < 0 || nextRecOnHand < 0) {
        throw new BusinessException(
          `Stock ${source === 'NEW' ? 'NUEVO' : 'RECUPERADO'} insuficiente para despachar ${take} de ${String(
            item.catalog?.sku || item.catalog_id
          )}.`
        );
      }

      // Consumir la reserva y bajar el reservado antes que el físico: el CHECK
      // `reserved <= on_hand` rechazaría el orden inverso.
      const { error: reservationError } = await admin
        .from('part_reservations')
        .update({ status: 'CONSUMED', released_at: new Date().toISOString() })
        .eq('id', res.id);
      if (reservationError) throw new BusinessException(reservationError.message);

      await syncReservedCounters(admin, String(inv.id), String(item.catalog_id));

      const { error: inventoryError } = await admin
        .from('parts_inventory')
        .update({
          qty_on_hand: nextNewOnHand + nextRecOnHand,
          qty_new_on_hand: nextNewOnHand,
          qty_recovered_on_hand: nextRecOnHand,
          updated_at: new Date().toISOString(),
        })
        .eq('id', inv.id);
      if (inventoryError) throw new BusinessException(inventoryError.message);

      const requiresReturn = Boolean((item as any).catalog?.requires_return);
      const unitCost = Number((item as any).catalog?.standard_cost ?? 0);
      const { data: dItem, error: diErr } = await admin
        .from('part_dispatch_items')
        .insert({
          dispatch_id: dispatch.id,
          request_item_id: item.id,
          reservation_id: res.id,
          catalog_id: item.catalog_id,
          qty: take,
          source_type: source,
          unit_cost: unitCost,
          return_required: requiresReturn,
          return_status: requiresReturn ? 'PENDING' : 'NOT_REQUIRED',
        })
        .select('*')
        .single();
      if (diErr || !dItem) throw new BusinessException(diErr?.message || 'No se pudo crear ítem despacho');

      await writeMovement(admin, {
        catalog_id: String(item.catalog_id),
        movement_type: 'DISPATCH',
        qty: take,
        source_type: source,
        unit_cost: unitCost,
        service_order_id: request.service_order_id,
        series_id: request.series_id,
        ref_type: 'part_dispatch_item',
        ref_id: dItem.id,
        created_by: opts.userId,
      });

      toDispatch -= take;
    }

    if (toDispatch > 0) {
      throw new BusinessException(
        `Reserva insuficiente para completar el despacho de ${String(item.catalog?.sku || item.catalog_id)}`
      );
    }

    const { error: itemUpdateError } = await admin
      .from('part_request_items')
      .update({
        qty_dispatched: Number(item.qty_dispatched) + need,
        qty_reserved: 0,
        status: 'DISPATCHED',
      })
      .eq('id', item.id);
    if (itemUpdateError) throw new BusinessException(itemUpdateError.message);
  }

  const { error: requestUpdateError } = await admin
    .from('part_requests')
    .update({ status: 'FULFILLED', updated_at: new Date().toISOString() })
    .eq('id', request.id);
  if (requestUpdateError) throw new BusinessException(requestUpdateError.message);

  const resumeStatus = parseStoredResumeStatus(
    (request as { resume_status?: string | null }).resume_status,
  );
  const { error: seriesUpdateError } = await admin
    .from('series')
    .update({ current_status: resumeStatus, updated_at: new Date().toISOString() })
    .eq('service_order_id', request.service_order_id)
    .eq('current_status', 'waiting_parts');
  if (seriesUpdateError) throw new BusinessException(seriesUpdateError.message);

  return dispatch;
}

/** Despacha todas las solicitudes abiertas de un lote, una por OS. */
export async function dispatchPartRequestBatch(opts: {
  batchId: string;
  userId?: string | null;
  userName?: string | null;
  notes?: string | null;
  sourceType?: StockSourceType;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: batch } = await admin
    .from('part_request_batches')
    .select('id, batch_number, status')
    .eq('id', opts.batchId)
    .maybeSingle();
  if (!batch) throw new BusinessException('Lote de solicitudes no encontrado');

  const { data: requests, error } = await admin
    .from('part_requests')
    .select('id, service_order_id, status')
    .eq('batch_id', opts.batchId)
    .in('status', ['PENDING', 'PARTIAL'])
    .order('created_at', { ascending: true });
  if (error) throw new BusinessException(error.message);
  if (!requests?.length) throw new BusinessException('El lote no tiene solicitudes pendientes');

  const dispatched: Array<{ requestId: string; dispatchId: string; serviceOrderId: string }> = [];
  const errors: Array<{ requestId: string; serviceOrderId: string; message: string }> = [];
  for (const request of requests) {
    try {
      const dispatch = await dispatchPartRequest(
        {
          requestId: String(request.id),
          userId: opts.userId,
          userName: opts.userName,
          notes: opts.notes,
          sourceType: opts.sourceType,
        },
        admin
      );
      dispatched.push({
        requestId: String(request.id),
        dispatchId: String(dispatch.id),
        serviceOrderId: String(request.service_order_id),
      });
    } catch (dispatchError) {
      errors.push({
        requestId: String(request.id),
        serviceOrderId: String(request.service_order_id),
        message: dispatchError instanceof Error ? dispatchError.message : 'Error desconocido',
      });
    }
  }

  const status = errors.length > 0 ? 'PARTIAL' : 'FULFILLED';
  await admin
    .from('part_request_batches')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', opts.batchId);

  return { batchId: opts.batchId, batchNumber: batch.batch_number, status, dispatched, errors };
}

export async function listPartDispatches(db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data, error } = await admin
    .from('part_dispatches')
    .select(
      `*,
      service_orders:service_order_id(id, os_label),
      items:part_dispatch_items(
        id, dispatch_id, request_item_id, reservation_id, catalog_id, qty, source_type, unit_cost, return_required, return_status, created_at,
        catalog:catalog_id(id, sku, name)
      )`
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function listPendingReturns(db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data, error } = await admin
    .from('part_dispatch_items')
    .select(
      `*,
      catalog:catalog_id(id, sku, name),
      dispatch:dispatch_id(
        id, dispatch_number, created_at, dispatched_by_name,
        service_orders:service_order_id(id, os_label)
      )`
    )
    .eq('return_status', 'PENDING')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function receivePartReturn(opts: {
  dispatchItemId: string;
  userId?: string | null;
  userName?: string | null;
  status?: 'RECEIVED' | 'EVALUATED' | 'SCRAP' | 'VENDOR';
  notes?: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: item } = await admin
    .from('part_dispatch_items')
    .select('*, dispatch:dispatch_id(service_order_id)')
    .eq('id', opts.dispatchItemId)
    .maybeSingle();
  if (!item) throw new BusinessException('Ítem de despacho no encontrado');
  if (item.return_status !== 'PENDING') {
    throw new BusinessException('Este ítem no tiene retorno pendiente');
  }

  const status = opts.status || 'RECEIVED';
  const { data: ret, error } = await admin
    .from('part_returns')
    .insert({
      dispatch_item_id: item.id,
      catalog_id: item.catalog_id,
      service_order_id: (item as any).dispatch?.service_order_id ?? null,
      qty: item.qty,
      status,
      received_by: opts.userId || null,
      received_by_name: opts.userName || null,
      evaluation_notes: opts.notes || null,
    })
    .select('*')
    .single();
  if (error || !ret) throw new BusinessException(error?.message || 'No se pudo registrar retorno');

  await admin
    .from('part_dispatch_items')
    .update({ return_status: status === 'RECEIVED' ? 'RECEIVED' : status })
    .eq('id', item.id);

  await writeMovement(admin, {
    catalog_id: String(item.catalog_id),
    movement_type: status === 'SCRAP' ? 'SCRAP' : status === 'VENDOR' ? 'VENDOR_RETURN' : 'RETURN_BAD',
    qty: Number(item.qty),
    source_type: item.source_type === 'RECOVERED' ? 'RECOVERED' : 'NEW',
    unit_cost: Number(item.unit_cost ?? 0),
    service_order_id: (item as any).dispatch?.service_order_id,
    ref_type: 'part_return',
    ref_id: ret.id,
    created_by: opts.userId,
    notes: opts.notes,
  });

  return ret;
}

export async function listPartReturns(db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data, error } = await admin
    .from('part_returns')
    .select(
      `*,
      catalog:catalog_id(id, sku, name),
      service_orders:service_order_id(id, os_label)`
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function createPurchaseOrder(opts: {
  poNumber: string;
  supplier?: string | null;
  notes?: string | null;
  userId?: string | null;
  items: Array<{ catalogId: string; qty: number; unitCost: number }>;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  if (!opts.poNumber?.trim() || !opts.items?.length) {
    throw new ValidationException('PO y al menos un ítem son obligatorios');
  }
  const { data: po, error } = await admin
    .from('purchase_orders')
    .insert({
      po_number: opts.poNumber.trim().toUpperCase(),
      supplier: opts.supplier || null,
      notes: opts.notes || null,
      created_by: opts.userId || null,
      status: 'OPEN',
    })
    .select('*')
    .single();
  if (error || !po) throw new BusinessException(error?.message || 'No se pudo crear PO');

  const rows = opts.items.map((i) => ({
    po_id: po.id,
    catalog_id: i.catalogId,
    qty_ordered: i.qty,
    unit_cost: i.unitCost,
  }));
  const { error: iErr } = await admin.from('purchase_order_items').insert(rows);
  if (iErr) throw new BusinessException(iErr.message);
  return po;
}

export async function listPurchaseOrders(db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data, error } = await admin
    .from('purchase_orders')
    .select(
      `*,
      items:purchase_order_items(*, catalog:catalog_id(id, sku, name))`
    )
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function receivePurchaseOrder(opts: {
  poId: string;
  userId?: string | null;
  notes?: string | null;
  items?: Array<{ poItemId: string; qty: number }>;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: po } = await admin
    .from('purchase_orders')
    .select('*, items:purchase_order_items(*)')
    .eq('id', opts.poId)
    .maybeSingle();
  if (!po) throw new BusinessException('PO no encontrada');

  const { data: receipt, error: rErr } = await admin
    .from('purchase_receipts')
    .insert({
      po_id: po.id,
      received_by: opts.userId || null,
      notes: opts.notes || null,
    })
    .select('*')
    .single();
  if (rErr || !receipt) throw new BusinessException(rErr?.message || 'No se pudo crear recepción');

  const receiveMap = new Map(
    (opts.items || []).map((i) => [i.poItemId, i.qty])
  );

  for (const item of po.items || []) {
    const pending = Number(item.qty_ordered) - Number(item.qty_received);
    if (pending <= 0) continue;
    const qty = receiveMap.size > 0 ? (receiveMap.get(item.id) ?? 0) : pending;
    if (qty <= 0) continue;
    if (qty > pending) throw new BusinessException(`Cantidad excesiva para ítem ${item.id}`);

    await admin.from('purchase_receipt_items').insert({
      receipt_id: receipt.id,
      po_item_id: item.id,
      catalog_id: item.catalog_id,
      qty,
      unit_cost: item.unit_cost,
    });
    await admin
      .from('purchase_order_items')
      .update({ qty_received: Number(item.qty_received) + qty })
      .eq('id', item.id);

    await adjustPartsInventory(
      {
        catalogId: String(item.catalog_id),
        qtyDelta: qty,
        unitCost: Number(item.unit_cost),
        movementType: 'IN_PURCHASE',
        userId: opts.userId,
        notes: `Recepción PO ${po.po_number}`,
      },
      admin
    );
  }

  const { data: refreshed } = await admin
    .from('purchase_order_items')
    .select('qty_ordered, qty_received')
    .eq('po_id', po.id);
  const allReceived = (refreshed || []).every(
    (i) => Number(i.qty_received) >= Number(i.qty_ordered)
  );
  const anyReceived = (refreshed || []).some((i) => Number(i.qty_received) > 0);
  await admin
    .from('purchase_orders')
    .update({
      status: allReceived ? 'RECEIVED' : anyReceived ? 'PARTIAL' : 'OPEN',
      updated_at: new Date().toISOString(),
    })
    .eq('id', po.id);

  return receipt;
}

export async function getPartsAnalytics(db?: SupabaseClient) {
  const admin = adminClient(db);
  const [catalog, pendingReqs, pendingReturns, pendingNotReceived, dispatches, purchases] = await Promise.all([
    listPartsCatalog(admin, { activeOnly: false }),
    admin.from('part_requests').select('id', { count: 'exact', head: true }).in('status', ['PENDING', 'PARTIAL']),
    admin.from('part_dispatch_items').select('id', { count: 'exact', head: true }).eq('return_status', 'PENDING'),
    admin.from('part_dispatch_items').select('id', { count: 'exact', head: true }).eq('receipt_status', 'NOT_RECEIVED'),
    admin
      .from('part_dispatch_items')
      .select('catalog_id, qty, unit_cost, created_at, catalog:catalog_id(sku, name)')
      .order('created_at', { ascending: false })
      .limit(500),
    admin
      .from('purchase_order_items')
      .select('catalog_id, qty_ordered, qty_received, unit_cost, catalog:catalog_id(sku, name), po:po_id(po_number, status, created_at)')
      .limit(500),
  ]);

  const consumptionMap = new Map<string, { sku: string; name: string; qty: number; cost: number }>();
  for (const row of dispatches.data || []) {
    const id = String(row.catalog_id);
    const prev = consumptionMap.get(id) || {
      sku: (row as any).catalog?.sku || id,
      name: (row as any).catalog?.name || '',
      qty: 0,
      cost: 0,
    };
    prev.qty += Number(row.qty);
    prev.cost += Number(row.qty) * Number(row.unit_cost || 0);
    consumptionMap.set(id, prev);
  }

  const purchaseMap = new Map<string, { sku: string; name: string; qty: number; cost: number }>();
  for (const row of purchases.data || []) {
    const id = String(row.catalog_id);
    const prev = purchaseMap.get(id) || {
      sku: (row as any).catalog?.sku || id,
      name: (row as any).catalog?.name || '',
      qty: 0,
      cost: 0,
    };
    prev.qty += Number(row.qty_received || row.qty_ordered || 0);
    prev.cost += Number(row.qty_received || row.qty_ordered || 0) * Number(row.unit_cost || 0);
    purchaseMap.set(id, prev);
  }

  const reorderAlerts = catalog
    .map((c: any) => {
      const available = Number(c.qty_available ?? 0);
      const min = Number(c.stock_min ?? 0);
      const reorder = Number(c.reorder_point ?? min);
      const max = Number(c.stock_max ?? 0);
      const lead = Number(c.lead_time_days ?? 0);
      const weeklyDemand = (consumptionMap.get(c.id)?.qty || 0) / 8; // approx 8 weeks window of last 500
      const suggested = Math.max(
        0,
        Math.ceil(weeklyDemand * (lead / 7) + reorder - available)
      );
      const below = available < reorder || available < min;
      return {
        catalog_id: c.id,
        sku: c.sku,
        name: c.name,
        qty_available: available,
        qty_on_hand: c.qty_on_hand,
        qty_reserved: c.qty_reserved,
        stock_min: min,
        reorder_point: reorder,
        stock_max: max,
        lead_time_days: lead,
        suggested_qty: suggested,
        below,
      };
    })
    .filter((a) => a.below);

  const noStockPending = (await admin
    .from('part_request_items')
    .select('id, catalog_id, qty_requested, catalog:catalog_id(sku, name), request:request_id!inner(status)')
    .eq('status', 'PENDING')
    .eq('request.status', 'PENDING')).data;

  const withoutStock = (noStockPending || []).filter((item: any) => {
    const cat = catalog.find((c: any) => c.id === item.catalog_id);
    return !cat || Number(cat.qty_available) < Number(item.qty_requested);
  });

  const { count: notReceivedCount } = await admin
    .from('part_dispatch_items')
    .select('id', { count: 'exact', head: true })
    .eq('receipt_status', 'NOT_RECEIVED');
  const { data: notReceivedRows } = await admin
    .from('part_dispatch_items')
    .select(
      `id, qty, receipt_status, receipt_confirmed_at, receipt_confirmed_by_name,
      catalog:catalog_id(sku, name),
      dispatch:dispatch_id(dispatch_number, service_order_id, service_orders:service_order_id(os_label))`
    )
    .eq('receipt_status', 'NOT_RECEIVED')
    .order('receipt_confirmed_at', { ascending: false })
    .limit(50);

  return {
    alerts: {
      os_waiting: pendingReqs.count ?? 0,
      returns_pending: pendingReturns.count ?? 0,
      below_min: reorderAlerts.length,
      requests_without_stock: withoutStock.length,
      reserved_skus: catalog.filter((c: any) => Number(c.qty_reserved) > 0).length,
      parts_not_received: pendingNotReceived.count ?? notReceivedCount ?? 0,
    },
    notReceived: notReceivedRows ?? [],
    consumption: [...consumptionMap.values()].sort((a, b) => b.cost - a.cost),
    purchases: [...purchaseMap.values()].sort((a, b) => b.cost - a.cost),
    reorderAlerts,
    inventory: catalog,
  };
}

export async function getOsPartStatus(serviceOrderId: string, db?: SupabaseClient) {
  const admin = adminClient(db);
  const { data: requests } = await admin
    .from('part_requests')
    .select(
      `*,
      items:part_request_items(*, catalog:catalog_id(sku, name)),
      dispatches:part_dispatches(
        id, dispatch_number, created_at,
        items:part_dispatch_items(id, return_required, return_status, receipt_status, unused_return_status, qty, catalog:catalog_id(sku, name))
      )`
    )
    .eq('service_order_id', serviceOrderId)
    .order('created_at', { ascending: false });
  const openRequest = (requests || []).find((r) =>
    ['PENDING', 'PARTIAL'].includes(String(r.status))
  );
  const pendingReturns: any[] = [];
  for (const r of requests || []) {
    for (const d of (r as any).dispatches || []) {
      for (const it of d.items || []) {
        if (it.return_status === 'PENDING') pendingReturns.push(it);
      }
    }
  }
  return {
    requests: requests || [],
    hasOpenRequest: Boolean(openRequest),
    pendingReturns,
    // Solicitar piezas es opcional. Solo un retorno físico pendiente conserva
    // el bloqueo para evitar perder trazabilidad de la pieza reemplazada.
    canAdvance: pendingReturns.length === 0,
  };
}

async function notifyBodegaUsers(
  admin: SupabaseClient,
  notification: { title: string; body: string; kind: string; link: string; payload: Record<string, unknown> }
) {
  try {
    const { data: roleRows } = await admin.from('user_roles').select('user_id, role');
    const ids = [
      ...new Set(
        (roleRows || [])
          .filter((row) => expandOperationalRoles([String(row.role || '')]).includes('bodega'))
          .map((row) => String(row.user_id))
          .filter(Boolean)
      ),
    ];
    if (ids.length === 0) return;
    await admin.from('erp_notifications').insert(
      ids.map((userId) => ({
        user_id: userId,
        title: notification.title,
        body: notification.body,
        kind: notification.kind,
        link: notification.link,
        payload: notification.payload,
      }))
    );
  } catch {
    /* notificación opcional */
  }
}

export async function confirmDispatchItemReceipt(
  opts: {
    dispatchItemId: string;
    received: boolean;
    userId?: string | null;
    userName?: string | null;
  },
  db?: SupabaseClient
) {
  const admin = adminClient(db);
  const { data: item } = await admin
    .from('part_dispatch_items')
    .select(
      `id, qty, catalog_id, catalog:catalog_id(sku, name),
      dispatch:dispatch_id(id, dispatch_number, service_order_id, service_orders:service_order_id(os_label))`
    )
    .eq('id', opts.dispatchItemId)
    .maybeSingle();
  if (!item) throw new BusinessException('Ítem de despacho no encontrado');

  const receiptStatus = opts.received ? 'RECEIVED' : 'NOT_RECEIVED';
  const { error } = await admin
    .from('part_dispatch_items')
    .update({
      receipt_status: receiptStatus,
      receipt_confirmed_at: new Date().toISOString(),
      receipt_confirmed_by: opts.userId || null,
      receipt_confirmed_by_name: opts.userName || null,
    })
    .eq('id', item.id);
  if (error) throw new BusinessException(error.message);

  const catalog = Array.isArray(item.catalog) ? item.catalog[0] : item.catalog;
  const dispatch = Array.isArray(item.dispatch) ? item.dispatch[0] : item.dispatch;
  const order = Array.isArray(dispatch?.service_orders)
    ? dispatch.service_orders[0]
    : dispatch?.service_orders;
  const osLabel = String(order?.os_label || dispatch?.service_order_id || 'OS');
  const sku = String(catalog?.sku || item.catalog_id);

  if (!opts.received) {
    await notifyBodegaUsers(admin, {
      title: `Pieza no recibida · ${osLabel}`,
      body: `${sku} · ${catalog?.name || ''} · despacho ${dispatch?.dispatch_number || item.id}. El taller marcó que no recibió la pieza.`,
      kind: 'part_not_received',
      link: '/bodega/partes?tab=alertas',
      payload: {
        dispatch_item_id: item.id,
        service_order_id: dispatch?.service_order_id,
        sku,
      },
    });
  }

  return { id: item.id, receiptStatus };
}

export async function returnUnusedGoodPart(
  opts: {
    dispatchItemId: string;
    userId?: string | null;
    userName?: string | null;
    notes?: string | null;
  },
  db?: SupabaseClient
) {
  const admin = adminClient(db);
  const { data: item } = await admin
    .from('part_dispatch_items')
    .select(
      `id, qty, catalog_id, source_type, unused_return_status, receipt_status, unit_cost,
      catalog:catalog_id(sku, name),
      dispatch:dispatch_id(id, dispatch_number, service_order_id, series_id, service_orders:service_order_id(os_label))`
    )
    .eq('id', opts.dispatchItemId)
    .maybeSingle();
  if (!item) throw new BusinessException('Ítem de despacho no encontrado');
  if (String(item.unused_return_status) === 'RETURNED') {
    throw new BusinessException('Esta pieza buena ya fue devuelta a bodega');
  }
  if (String(item.receipt_status) === 'NOT_RECEIVED') {
    throw new BusinessException('No se puede devolver una pieza marcada como no recibida');
  }

  const qty = Number(item.qty || 0);
  if (qty <= 0) throw new BusinessException('Cantidad inválida para devolver');
  const source: StockSourceType = item.source_type === 'RECOVERED' ? 'RECOVERED' : 'NEW';
  const inv = await ensureInventoryRow(admin, String(item.catalog_id));
  const nextNewOnHand =
    source === 'NEW'
      ? Number(inv.qty_new_on_hand ?? inv.qty_on_hand ?? 0) + qty
      : Number(inv.qty_new_on_hand ?? inv.qty_on_hand ?? 0);
  const nextRecOnHand =
    source === 'RECOVERED'
      ? Number(inv.qty_recovered_on_hand ?? 0) + qty
      : Number(inv.qty_recovered_on_hand ?? 0);
  const reservedNew = Number(inv.qty_new_reserved ?? inv.qty_reserved ?? 0);
  const reservedRec = Number(inv.qty_recovered_reserved ?? 0);

  const { error: inventoryError } = await admin
    .from('parts_inventory')
    .update({
      qty_on_hand: nextNewOnHand + nextRecOnHand,
      qty_new_on_hand: nextNewOnHand,
      qty_recovered_on_hand: nextRecOnHand,
      qty_reserved: reservedNew + reservedRec,
      qty_new_reserved: reservedNew,
      qty_recovered_reserved: reservedRec,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inv.id);
  if (inventoryError) throw new BusinessException(inventoryError.message);

  const { error: itemError } = await admin
    .from('part_dispatch_items')
    .update({
      unused_return_status: 'RETURNED',
      unused_return_at: new Date().toISOString(),
      unused_return_by: opts.userId || null,
      unused_return_by_name: opts.userName || null,
      receipt_status: 'RECEIVED',
      receipt_confirmed_at: new Date().toISOString(),
      receipt_confirmed_by: opts.userId || null,
      receipt_confirmed_by_name: opts.userName || null,
    })
    .eq('id', item.id)
    .eq('unused_return_status', 'NONE');
  if (itemError) throw new BusinessException(itemError.message);

  const dispatch = Array.isArray(item.dispatch) ? item.dispatch[0] : item.dispatch;
  const catalog = Array.isArray(item.catalog) ? item.catalog[0] : item.catalog;
  const order = Array.isArray(dispatch?.service_orders)
    ? dispatch.service_orders[0]
    : dispatch?.service_orders;

  await writeMovement(admin, {
    catalog_id: String(item.catalog_id),
    movement_type: 'IN_RETURN_GOOD',
    qty,
    source_type: source,
    unit_cost: Number(item.unit_cost ?? 0),
    service_order_id: dispatch?.service_order_id || null,
    series_id: dispatch?.series_id || null,
    ref_type: 'part_dispatch_item',
    ref_id: item.id,
    created_by: opts.userId,
    notes:
      opts.notes ||
      `Devolución pieza buena sin usar · ${dispatch?.dispatch_number || item.id}`,
  });

  const osLabel = String(order?.os_label || dispatch?.service_order_id || 'OS');
  const sku = String(catalog?.sku || item.catalog_id);
  await notifyBodegaUsers(admin, {
    title: `Devolución pieza buena · ${osLabel}`,
    body: `${sku} · ${catalog?.name || ''} ×${qty} (${source === 'NEW' ? 'nuevo' : 'recuperado'}) reingresa a stock. Despacho ${dispatch?.dispatch_number || ''}.`,
    kind: 'part_return_good',
    link: '/bodega/partes?tab=historial',
    payload: {
      dispatch_item_id: item.id,
      service_order_id: dispatch?.service_order_id,
      sku,
      qty,
      source_type: source,
    },
  });

  return { id: item.id, qty, sourceType: source, qtyOnHand: nextNewOnHand + nextRecOnHand };
}

export type DispatchedSkuByOs = {
  serviceOrderId: string;
  label: string;
  items: Array<{ sku: string; name: string; qty: number }>;
};

export function formatDispatchedSkuLabel(
  items: Array<{ sku: string; qty: number }>
): string {
  return items
    .filter((item) => item.sku)
    .map((item) => (item.qty > 1 ? `${item.sku}×${item.qty}` : item.sku))
    .join(' · ');
}

/** SKUs despachados a un lote de OS (cola de Reparación). */
export async function listDispatchedSkusByServiceOrders(
  serviceOrderIds: string[],
  db?: SupabaseClient
): Promise<DispatchedSkuByOs[]> {
  const ids = [...new Set(serviceOrderIds.filter(Boolean))].slice(0, 100);
  if (ids.length === 0) return [];
  const admin = adminClient(db);
  const { data, error } = await admin
    .from('part_dispatches')
    .select(
      `service_order_id,
      items:part_dispatch_items(qty, catalog:catalog_id(sku, name))`
    )
    .in('service_order_id', ids);
  if (error) throw new BusinessException(error.message);

  const byOs = new Map<string, Map<string, { sku: string; name: string; qty: number }>>();
  for (const dispatch of data || []) {
    const osId = String(dispatch.service_order_id || '');
    if (!osId) continue;
    const bucket = byOs.get(osId) ?? new Map();
    for (const item of dispatch.items || []) {
      const catalog = Array.isArray(item.catalog) ? item.catalog[0] : item.catalog;
      const sku = String(catalog?.sku || '').trim();
      if (!sku) continue;
      const prev = bucket.get(sku);
      const qty = Number(item.qty || 0);
      bucket.set(sku, {
        sku,
        name: String(catalog?.name || prev?.name || ''),
        qty: (prev?.qty || 0) + qty,
      });
    }
    byOs.set(osId, bucket);
  }

  return ids.map((serviceOrderId) => {
    const items = [...(byOs.get(serviceOrderId)?.values() || [])];
    return {
      serviceOrderId,
      items,
      label: formatDispatchedSkuLabel(items),
    };
  });
}

export async function updatePartsLocation(opts: {
  catalogId: string;
  location: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  if (!opts.catalogId) throw new ValidationException('catalogId requerido');
  const inv = await ensureInventoryRow(admin, opts.catalogId);
  const location = opts.location?.trim() || null;
  const { error } = await admin
    .from('parts_inventory')
    .update({ location, updated_at: new Date().toISOString() })
    .eq('id', inv.id);
  if (error) throw new BusinessException(error.message);
  return { catalog_id: opts.catalogId, location };
}

/**
 * Elimina/desactiva pieza.
 * - Sin stock ni reservado: desactiva de inmediato.
 * - Con stock: crea solicitud pendiente en Autorizaciones.
 */
export async function deleteOrRequestPartDeletion(opts: {
  catalogId: string;
  reason: string;
  observations?: string | null;
  userId?: string | null;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  const reason = String(opts.reason || '').trim();
  if (!opts.catalogId) throw new ValidationException('catalogId requerido');
  if (reason.length < 5) {
    throw new ValidationException('Indique el motivo de eliminación (mín. 5 caracteres)');
  }

  const { data: catalog } = await admin
    .from('parts_catalog')
    .select('id, sku, name, active')
    .eq('id', opts.catalogId)
    .maybeSingle();
  if (!catalog) throw new BusinessException('Pieza no encontrada');

  const inv = await ensureInventoryRow(admin, opts.catalogId);
  const onHand = Number(inv.qty_on_hand);
  const reserved = Number(inv.qty_reserved);
  if (reserved > 0) {
    throw new BusinessException('No se puede eliminar: hay cantidad reservada. Libere reservas primero.');
  }

  const { data: pending } = await admin
    .from('part_deletion_requests')
    .select('id')
    .eq('catalog_id', opts.catalogId)
    .eq('status', 'pending')
    .maybeSingle();
  if (pending) {
    throw new BusinessException('Ya existe una solicitud de eliminación pendiente para esta pieza');
  }

  if (onHand <= 0) {
    const { error } = await admin
      .from('parts_catalog')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('id', opts.catalogId);
    if (error) throw new BusinessException(error.message);
    return {
      mode: 'deleted' as const,
      catalog_id: opts.catalogId,
      message: 'Pieza desactivada (sin stock).',
    };
  }

  const { data: req, error } = await admin
    .from('part_deletion_requests')
    .insert({
      catalog_id: opts.catalogId,
      sku: catalog.sku,
      part_name: catalog.name,
      qty_on_hand: onHand,
      reason,
      observations: opts.observations || null,
      requested_by: opts.userId || null,
      status: 'pending',
    })
    .select('*')
    .single();
  if (error || !req) throw new BusinessException(error?.message || 'No se pudo crear solicitud');

  // Notificar a Gerente General (si hay helper de usuarios)
  try {
    const { data: ggIds } = await admin.rpc('app_gerente_general_user_ids');
    const ids = Array.isArray(ggIds) ? ggIds : [];
    if (ids.length > 0) {
      await admin.from('erp_notifications').insert(
        ids.map((uid: string) => ({
          user_id: uid,
          title: 'Eliminación de pieza pendiente',
          body: `${catalog.sku} · ${catalog.name} (stock ${onHand})`,
          kind: 'part_deletion_request',
          link: '/autorizaciones',
          payload: { request_id: req.id, catalog_id: opts.catalogId },
        }))
      );
    }
  } catch {
    /* notificación opcional */
  }

  return {
    mode: 'authorization_required' as const,
    request: req,
    message: 'Solicitud enviada a Autorizaciones (hay stock).',
  };
}

export async function listPartDeletionRequests(
  status: string = 'pending',
  limit = 100,
  db?: SupabaseClient
) {
  const admin = adminClient(db);
  let q = admin
    .from('part_deletion_requests')
    .select('*')
    .order('requested_at', { ascending: false })
    .limit(limit);
  if (status && status !== 'all') q = q.eq('status', status);
  const { data, error } = await q;
  if (error) throw new BusinessException(error.message);
  return data ?? [];
}

export async function reviewPartDeletion(opts: {
  requestId: string;
  decision: 'approve' | 'reject';
  reviewNotes?: string | null;
  userId: string;
}, db?: SupabaseClient) {
  const admin = adminClient(db);
  if (!opts.userId) throw new ValidationException('Usuario revisor requerido');

  const { data: req, error: reqError } = await admin
    .from('part_deletion_requests')
    .select('*')
    .eq('id', opts.requestId)
    .maybeSingle();
  if (reqError) throw new BusinessException(reqError.message);
  if (!req) throw new BusinessException('Solicitud no encontrada');
  if (req.status !== 'pending') throw new BusinessException(`Solicitud ya ${req.status}`);
  if (opts.decision === 'approve' && req.requested_by === opts.userId) {
    throw new BusinessException('No puede aprobar su propia solicitud de eliminación');
  }

  // Transición condicional: ante dos revisiones simultáneas solo una gana.
  const resolveRequest = async (status: 'approved' | 'rejected') => {
    const { data, error } = await admin
      .from('part_deletion_requests')
      .update({
        status,
        reviewed_by: opts.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: opts.reviewNotes || null,
      })
      .eq('id', req.id)
      .eq('status', 'pending')
      .select('id');
    if (error) throw new BusinessException(error.message);
    if (!data?.length) throw new BusinessException('La solicitud ya fue resuelta por otra revisión');
  };

  const catalogId = String(req.catalog_id);
  if (opts.decision === 'reject') {
    await resolveRequest('rejected');
    return { status: 'rejected', catalog_id: catalogId };
  }

  const inv = await ensureInventoryRow(admin, catalogId);
  if (Number(inv.qty_reserved) > 0) {
    throw new BusinessException('No se puede aprobar: hay cantidad reservada');
  }

  await resolveRequest('approved');
  // Sin transacción entre llamadas PostgREST: si un paso falla se compensa lo ya hecho.
  let stockCleared = false;
  const stock = {
    qty_on_hand: Number(inv.qty_on_hand),
    qty_new_on_hand: Number(inv.qty_new_on_hand),
    qty_recovered_on_hand: Number(inv.qty_recovered_on_hand),
  };
  try {
    if (stock.qty_on_hand > 0) {
      // Total y desglose a la vez: lo exige parts_inventory_totals_match_split (233).
      const { data: cleared, error: stockError } = await admin
        .from('parts_inventory')
        .update({
          qty_on_hand: 0,
          qty_new_on_hand: 0,
          qty_recovered_on_hand: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', inv.id)
        .eq('qty_on_hand', stock.qty_on_hand)
        .eq('qty_new_on_hand', stock.qty_new_on_hand)
        .eq('qty_reserved', 0)
        .select('id');
      if (stockError) throw new BusinessException(stockError.message);
      if (!cleared?.length) {
        throw new BusinessException('El stock cambió durante la revisión. Intente nuevamente.');
      }
      stockCleared = true;
    }

    const { error: catalogError } = await admin
      .from('parts_catalog')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('id', catalogId);
    if (catalogError) throw new BusinessException(catalogError.message);

    // Un solo insert (atómico), al final: part_movements es evidencia y no se compensa.
    const movements = (
      [
        ['NEW', stock.qty_new_on_hand],
        ['RECOVERED', stock.qty_recovered_on_hand],
      ] as const
    )
      .filter(([, qty]) => qty > 0)
      .map(([sourceType, qty]) => ({
        catalog_id: catalogId,
        movement_type: 'OUT_ADJUST',
        qty,
        source_type: sourceType,
        unit_cost: 0,
        notes: `Eliminación aprobada: ${req.reason}`,
        created_by: opts.userId,
        ref_type: 'part_deletion',
        ref_id: req.id,
      }));
    if (movements.length > 0) {
      const { error: movementError } = await admin.from('part_movements').insert(movements);
      if (movementError) throw new BusinessException(movementError.message);
    }
  } catch (error) {
    await undoPartDeletionApproval(admin, {
      requestId: String(req.id),
      catalogId,
      inventoryId: String(inv.id),
      stock: stockCleared ? stock : null,
    });
    throw error;
  }

  return { status: 'approved', catalog_id: catalogId };
}

/** Compensa una aprobación incompleta; si tampoco se puede, deja rastro para revisión manual. */
async function undoPartDeletionApproval(
  admin: SupabaseClient,
  opts: {
    requestId: string;
    catalogId: string;
    inventoryId: string;
    stock: { qty_on_hand: number; qty_new_on_hand: number; qty_recovered_on_hand: number } | null;
  }
) {
  const failures: string[] = [];
  if (opts.stock) {
    const { data, error } = await admin
      .from('parts_inventory')
      .update({ ...opts.stock, updated_at: new Date().toISOString() })
      .eq('id', opts.inventoryId)
      .eq('qty_on_hand', 0)
      .select('id');
    if (error || !data?.length) failures.push(`stock: ${error?.message ?? 'modificado'}`);
    const { error: catalogError } = await admin
      .from('parts_catalog')
      .update({ active: true, updated_at: new Date().toISOString() })
      .eq('id', opts.catalogId);
    if (catalogError) failures.push(`catálogo: ${catalogError.message}`);
  }
  const { error } = await admin
    .from('part_deletion_requests')
    .update({ status: 'pending', reviewed_by: null, reviewed_at: null, review_notes: null })
    .eq('id', opts.requestId)
    .eq('status', 'approved');
  if (error) failures.push(`solicitud: ${error.message}`);
  if (failures.length > 0) {
    console.error('[PART_DELETION] compensación incompleta', { ...opts, failures });
  }
}

export type ListPartMovementsOpts = {
  q?: string;
  catalogId?: string;
  movementType?: string;
  limit?: number;
};

/** Historial de movimientos de bodega de partes (ajustes, ingresos, despachos, retornos). */
export async function listPartMovements(opts?: ListPartMovementsOpts, db?: SupabaseClient) {
  const admin = adminClient(db);
  const limit = Math.min(Math.max(opts?.limit ?? 300, 1), 500);

  let query = admin
    .from('part_movements')
    .select(
      `id, catalog_id, movement_type, qty, source_type, unit_cost, service_order_id, series_id,
       ref_type, ref_id, notes, created_by, created_at,
       catalog:catalog_id(id, sku, name),
       service_orders:service_order_id(id, os_label),
       series:series_id(id, serial_number)`
    )
    .order('created_at', { ascending: false })
    .limit(limit);

  if (opts?.catalogId) query = query.eq('catalog_id', opts.catalogId);
  if (opts?.movementType) query = query.eq('movement_type', opts.movementType);

  const { data, error } = await query;
  if (error) throw new BusinessException(error.message);

  const rows = data ?? [];
  const userIds = rows.map((r: { created_by?: string | null }) => r.created_by).filter(Boolean) as string[];
  const names = await resolveProfileDisplayNames(userIds, admin);

  const mapped = rows.map((row: any) => {
    const catalog = Array.isArray(row.catalog) ? row.catalog[0] : row.catalog;
    const so = Array.isArray(row.service_orders) ? row.service_orders[0] : row.service_orders;
    const series = Array.isArray(row.series) ? row.series[0] : row.series;
    return {
      id: row.id,
      catalog_id: row.catalog_id,
      movement_type: row.movement_type,
      qty: Number(row.qty ?? 0),
      source_type: row.source_type ?? 'NEW',
      unit_cost: Number(row.unit_cost ?? 0),
      notes: row.notes ?? null,
      ref_type: row.ref_type ?? null,
      ref_id: row.ref_id ?? null,
      created_at: row.created_at,
      created_by: row.created_by ?? null,
      created_by_name: row.created_by ? names[row.created_by] || '—' : '—',
      sku: catalog?.sku ?? null,
      part_name: catalog?.name ?? null,
      service_order_id: row.service_order_id ?? null,
      os_label: so?.os_label ?? null,
      series_id: row.series_id ?? null,
      serial_number: series?.serial_number ?? null,
    };
  });

  const q = opts?.q?.trim().toLowerCase();
  if (!q) return mapped;
  return mapped.filter((r) =>
    [r.sku, r.part_name, r.os_label, r.serial_number, r.created_by_name, r.notes, r.movement_type, r.source_type]
      .filter(Boolean)
      .some((x) => String(x).toLowerCase().includes(q))
  );
}
