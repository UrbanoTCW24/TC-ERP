import {
  BATCH_LIMITS,
  getWorkshopOperateBatchSize,
} from '@/shared/constants/batchLimits';
import { apiFetch } from '@/lib/http/apiFetch';
import { newWorkshopAttemptIdempotencyKeys } from '@/modules/workshop/shared/workshopIdempotency';

export type WorkshopOperatePayload = {
  seriesIds: string[];
  result: string;
  notes: string;
  selectedDiagnostics?: string[];
  actionName: string;
  idempotencyKey: string;
};

function chunkSeriesIds(ids: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

export type WorkshopOperateBatchResult = {
  processed: number;
  fromStatus: string | null;
  toStatus: string | null;
  sourceTab: string | null;
  targetTab: string | null;
  seriesIds: string[];
  serviceOrderIds: string[];
};

export class WorkshopOperateHttpError extends Error {
  readonly status: number;
  readonly correlationId?: string;

  constructor(message: string, status: number, correlationId?: string) {
    super(message);
    this.name = 'WorkshopOperateHttpError';
    this.status = status;
    this.correlationId = correlationId;
  }
}

export async function operateWorkshopBatchCall(
  payload: WorkshopOperatePayload
): Promise<WorkshopOperateBatchResult> {
  const idempotencyKey = String(payload.idempotencyKey || '').trim();
  if (!idempotencyKey) {
    throw new Error('idempotency_key requerido (UUID del intento de UI).');
  }

  const res = await apiFetch('/api/v1/workshop/operate-batch', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      series_ids: payload.seriesIds,
      result: payload.result,
      notes: payload.notes,
      selected_diagnostics: payload.selectedDiagnostics,
      action_name: payload.actionName,
      idempotency_key: idempotencyKey,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    message?: string;
    error?: string;
    detail?: string;
    correlationId?: string;
    processed?: number;
    fromStatus?: string | null;
    toStatus?: string | null;
    sourceTab?: string | null;
    targetTab?: string | null;
    seriesIds?: string[];
    serviceOrderIds?: string[];
  };

  if (!res.ok) {
    const base =
      data.message?.trim() ||
      data.detail?.trim() ||
      data.error?.trim() ||
      `HTTP ${res.status}`;
    const withRef = data.correlationId ? `${base} (ref: ${data.correlationId})` : base;
    throw new WorkshopOperateHttpError(withRef, res.status, data.correlationId);
  }

  return {
    processed: Number(data.processed ?? payload.seriesIds.length),
    fromStatus: data.fromStatus ?? null,
    toStatus: data.toStatus ?? null,
    sourceTab: data.sourceTab ?? null,
    targetTab: data.targetTab ?? null,
    seriesIds: Array.isArray(data.seriesIds) ? data.seriesIds.map(String) : payload.seriesIds,
    serviceOrderIds: Array.isArray(data.serviceOrderIds)
      ? data.serviceOrderIds.map(String)
      : [],
  };
}

export type WorkshopOperateProgress = {
  processedSeries: number;
  totalSeries: number;
  equipmentCount: number;
  batchIndex: number;
  batchCount: number;
};

export async function operateWorkshopInBatches(
  payload: Omit<WorkshopOperatePayload, 'seriesIds' | 'idempotencyKey'> & {
    seriesIds: string[];
    equipmentCount: number;
    idempotencyKeys: string[];
  },
  onProgress?: (p: WorkshopOperateProgress) => void
): Promise<WorkshopOperateBatchResult> {
  const batchSize = getWorkshopOperateBatchSize();
  const chunks = chunkSeriesIds(payload.seriesIds, batchSize);
  if (payload.idempotencyKeys.length !== chunks.length) {
    throw new Error(`idempotencyKeys debe tener ${chunks.length} UUID(s) (una por lote).`);
  }

  let processedSeries = 0;
  let last: WorkshopOperateBatchResult | null = null;
  const serviceOrderIds = new Set<string>();

  for (let i = 0; i < chunks.length; i++) {
    const batch = await operateWorkshopBatchCall({
      ...payload,
      seriesIds: chunks[i],
      idempotencyKey: payload.idempotencyKeys[i],
    });
    last = batch;
    processedSeries += batch.processed;
    for (const id of batch.serviceOrderIds) serviceOrderIds.add(id);
    onProgress?.({
      processedSeries,
      totalSeries: payload.seriesIds.length,
      equipmentCount: payload.equipmentCount,
      batchIndex: i + 1,
      batchCount: chunks.length,
    });
  }

  return {
    processed: processedSeries,
    fromStatus: last?.fromStatus ?? null,
    toStatus: last?.toStatus ?? null,
    sourceTab: last?.sourceTab ?? null,
    targetTab: last?.targetTab ?? null,
    seriesIds: payload.seriesIds,
    serviceOrderIds: [...serviceOrderIds],
  };
}

export function resolveOperateAttemptKeys(
  seriesCount: number,
  existing: string[] | null | undefined
): string[] {
  const batchSize = getWorkshopOperateBatchSize();
  const chunkCount = Math.ceil(Math.max(0, seriesCount) / batchSize) || 0;
  if (existing && existing.length === chunkCount && existing.every(Boolean)) {
    return existing;
  }
  return newWorkshopAttemptIdempotencyKeys(chunkCount);
}

export function countEquipmentsInSelection(
  items: Array<{ all_dbIds?: string[]; dbId?: string }>
): number {
  return items.length;
}

export function countSeriesInSelection(
  items: Array<{ all_dbIds?: string[]; dbId?: string; total_series?: number }>
): number {
  return items.reduce((sum, item) => sum + (item.all_dbIds?.length || item.total_series || 1), 0);
}

export function validateWorkshopOperateSelection(
  equipmentCount: number,
  seriesCount: number
): { ok: true } | { ok: false; message: string } {
  if (equipmentCount > BATCH_LIMITS.WORKSHOP_OPERATE_MAX_EQUIPMENTS) {
    return {
      ok: false,
      message: `Máximo ${BATCH_LIMITS.WORKSHOP_OPERATE_MAX_EQUIPMENTS} equipos por operación. Seleccionó ${equipmentCount}.`,
    };
  }
  if (seriesCount > BATCH_LIMITS.WORKSHOP_OPERATE_MAX_SERIES) {
    return {
      ok: false,
      message: `Máximo ${BATCH_LIMITS.WORKSHOP_OPERATE_MAX_SERIES} series por operación. Seleccionó ${seriesCount} (${equipmentCount} equipos).`,
    };
  }
  if (equipmentCount === 0) {
    return { ok: false, message: 'Seleccione al menos un equipo.' };
  }
  return { ok: true };
}

export function formatWorkshopSelectionLabel(
  items: Array<{ all_dbIds?: string[]; dbId?: string; total_series?: number }>
): string {
  const eq = countEquipmentsInSelection(items);
  const ser = countSeriesInSelection(items);
  return `${eq} equipo${eq !== 1 ? 's' : ''} / ${ser} serie${ser !== 1 ? 's' : ''}`;
}