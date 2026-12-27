import { apiFetch } from '@/lib/http/apiFetch';

export type DispatchPalletRow = {
  id: string;
  pallet_code: string;
  status: string;
  revalidation_status: string;
  client_id: string;
  destination: string;
  capacity: number | null;
  material_sap: string | null;
  valuation_bucket: string | null;
  brand_id: string | null;
  model_id: string | null;
  item_count: number;
  opened_at: string;
  closed_at: string | null;
  criteria_confirmed_at: string | null;
  opened_by?: string | null;
  linked_outbound_box_id?: string | null;
};

export type PalletListFilters = {
  status?: string;
  revalidationStatus?: string;
  clientId?: string;
  destination?: string;
  materialSap?: string;
  valuationBucket?: string;
  brandId?: string;
  modelId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  cursor?: string;
};

export type PalletDashboardStats = {
  openCount: number;
  closedCount: number;
  reservedEquipmentCount: number;
  revalidationPendingCount: number;
  linkedOutboundCount: number;
  dispatchedCount: number;
  cancelledCount: number;
};

function qs(filters: Record<string, string | number | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== '') p.set(k, String(v));
  }
  return p.toString();
}

export async function fetchPalletDashboardStats(): Promise<PalletDashboardStats> {
  const res = await apiFetch('/api/v1/despacho/pallets/dashboard');
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as PalletDashboardStats;
}

export async function fetchPalletsPage(filters: PalletListFilters = {}) {
  const query = qs({
    status: filters.status,
    revalidationStatus: filters.revalidationStatus,
    clientId: filters.clientId,
    destination: filters.destination,
    materialSap: filters.materialSap,
    valuationBucket: filters.valuationBucket,
    brandId: filters.brandId,
    modelId: filters.modelId,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    limit: filters.limit ?? 25,
    cursor: filters.cursor,
  });
  const res = await apiFetch(`/api/v1/despacho/pallets?${query}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as { items: DispatchPalletRow[]; nextCursor: string | null };
}

export async function fetchPalletById(id: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${id}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as DispatchPalletRow & Record<string, unknown>;
}

export async function fetchPalletItems(id: string, cursor?: string) {
  const query = qs({ limit: 50, cursor });
  const res = await apiFetch(`/api/v1/despacho/pallets/${id}/items?${query}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as { items: Array<Record<string, unknown>>; nextCursor: string | null };
}

export async function fetchPalletEvents(id: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${id}/events`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as { items: Array<Record<string, unknown>> };
}

export async function fetchPalletClientsLookup(search = '', limit = 50) {
  const res = await apiFetch(`/api/v1/despacho/pallets/lookup?${qs({ q: search, limit })}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as { items: Array<{ id: string; code: string; name: string }> };
}

export async function openPalletApi(body: {
  clientId: string;
  destination: string;
  capacity?: number | null;
  idempotencyKey?: string;
}) {
  const res = await apiFetch('/api/v1/despacho/pallets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data as { pallet_id: string; pallet_code: string };
}

export async function confirmPalletCriteriaApi(
  palletId: string,
  body: {
    materialSap: string;
    valuationBucket: 'VALORADO' | 'NOVALORADO';
    brandId: string;
    modelId: string;
    idempotencyKey?: string;
  }
) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/confirm-criteria`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data;
}

export async function scanPalletApi(palletId: string, token: string, idempotencyKey: string) {
  const t0 = performance.now();
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, idempotencyKey }),
  });
  const data = await res.json();
  const latencyMs = Math.round(performance.now() - t0);
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & {
      code?: string;
      latencyMs?: number;
    };
    err.code = data.error;
    err.latencyMs = latencyMs;
    throw err;
  }
  return { ...data, latencyMs } as { success: boolean; latencyMs: number; item_count?: number };
}

export async function removePalletItemApi(
  palletId: string,
  seriesId: string,
  reason: string,
  idempotencyKey: string
) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/remove`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seriesId, reason, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data;
}

export async function closePalletApi(palletId: string, idempotencyKey: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data;
}

export async function reopenPalletApi(palletId: string, reason: string, idempotencyKey: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/reopen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data;
}

export async function cancelPalletApi(palletId: string, reason: string, idempotencyKey: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data;
}

export async function linkPalletOutboundApi(
  palletId: string,
  boxId: string,
  idempotencyKey: string
) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/link-outbound`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ boxId, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data;
}

export async function unlinkPalletOutboundApi(palletId: string, reason: string, idempotencyKey: string) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/unlink-outbound`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data;
}

export async function clearPalletRevalidationApi(
  palletId: string,
  reason: string,
  idempotencyKey: string
) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/clear-revalidation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, ackPayload: { allows_outbound: true }, idempotencyKey }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data;
}

export async function dispatchPalletFinalApi(
  palletId: string,
  body: {
    destination?: string;
    guideNumber?: string;
    idempotencyKey: string;
  }
) {
  const res = await apiFetch(`/api/v1/despacho/pallets/${palletId}/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.detail ?? data.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  return data as { success: boolean; dispatch_id: string; guide_number: string; series_count: number };
}

export function palletErrorMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'REVALIDATION_REQUIRED':
      return 'Revalidación SAP pendiente. Un supervisor debe autorizar antes de Outbound o despacho.';
    case 'CRITERIA_NOT_CONFIRMED':
      return 'Confirme criterios de tarima antes de pistolear.';
    case 'NOT_IN_EQUIPO_LISTO':
      return 'El equipo no está en estado Equipo Listo o ya tiene reserva activa.';
    case 'ALREADY_RESERVED':
      return 'Serie reservada en otra tarima, Outbound o flujo incompatible.';
    case 'CONSOLIDATION_MISMATCH':
      return 'Material, valoración o marca/modelo no coinciden con los criterios de la tarima.';
    case 'SCAN_NOT_FOUND':
      return 'Código no encontrado. Verifique S2/S3/S4 o número de serie.';
    case 'SCAN_AMBIGUOUS':
      return 'Código ambiguo entre varias órdenes. Use un identificador más específico.';
    case 'FORBIDDEN':
      return 'No tiene permiso para esta acción.';
    case 'FEATURE_DISABLED':
      return 'Gestión de tarimas no está habilitada en este entorno.';
    default:
      return fallback;
  }
}