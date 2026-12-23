import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import { BusinessException } from '@/shared/errors/Exceptions';
import {
  loadWorkshopCompletionBySeries,
  validateEquipmentPrerequisites,
} from '@/modules/workshop/server/workshopStagePrerequisites';
import {
  assertWorkshopDiagnosticOutcomeAllowed,
  assertWorkshopRepairsMatchDiagnostics,
} from '@/modules/workshop/server/workshopDiagnosticRepairValidation';
import { mapWorkshopOperateRpcError } from '@/modules/workshop/server/workshopOperateRpcErrors';
import { assertLabGateDiagnosticOperate } from '@/modules/lab-certification/application/assertLabGateDiagnosticOperate';
import {
  expectedSeriesStatusForWorkshopAction,
  formatWorkshopActionStageMismatchMessage,
  workshopTabForExpectedStatus,
} from '@/modules/workshop/shared/workshopTabStatus';
function toOperateDataError(context: string, message: string): BusinessException {
  return new BusinessException(`${context}: ${message}`);
}

export function resolveWorkshopNextStatus(result: string): string {
  if (result === 'reacondicionado') return 'ready_to_dispatch';
  if (result === 'reparacion') return 'in_qc';
  if (result === 'control_calidad') return 'in_validation';
  if (result === 'l3') return 'in_control_warehouse';
  if (result === 'scraps') return 'irreparable';
  if (result === 'listo') return 'in_central_warehouse';
  if (result === 'rechazado_qc') return 'in_qc';
  return 'in_workshop';
}

/** Resultados válidos por acción de etapa (evita saltos de flujo desde el cliente). */
const ALLOWED_RESULTS_BY_ACTION: Record<string, readonly string[]> = {
  'DIAGNÓSTICO INICIAL COMPLETADO': ['reacondicionado', 'reparacion', 'l3'],
  'REPARACIÓN COMPLETADA': ['control_calidad', 'reacondicionado', 'l3', 'scraps'],
  'REACONDICIONADO COMPLETADO': ['control_calidad', 'reparacion', 'l3', 'scraps'],
  'CONTROL DE CALIDAD COMPLETADO': ['listo', 'rechazado_qc'],
  'REPARACIÓN L3 COMPLETADA': ['reparacion', 'scraps'],
};

export function assertAllowedWorkshopResult(actionName: string, result: string): void {
  const allowed = ALLOWED_RESULTS_BY_ACTION[actionName];
  if (!allowed) return;
  if (!allowed.includes(result)) {
    throw new BusinessException(
      `Resultado "${result}" no permitido en ${actionName}. Opciones: ${allowed.join(', ')}.`
    );
  }
}

/** Estados de pipeline de taller: un equipo (OS) no se parte entre etapas. */
const WORKSHOP_PIPELINE_STATUSES = [
  'in_workshop',
  'in_qc',
  'in_validation',
  'ready_to_dispatch',
  'in_control_warehouse',
  'irreparable',
  'in_central_warehouse',
] as const;

function chunkIds(ids: string[], size = BATCH_LIMITS.UUID_IN_CLAUSE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Expande series sueltas a TODAS las series del mismo service_order
 * que siguen en pipeline de taller (unidad indivisible).
 */
export async function expandSeriesIdsToEquipmentSiblings(
  supabase: SupabaseClient,
  seriesIds: string[]
): Promise<string[]> {
  const unique = [...new Set(seriesIds.filter(Boolean))];
  if (unique.length === 0) return [];

  const osIds = new Set<string>();
  const orphanIds: string[] = [];

  for (const chunk of chunkIds(unique)) {
    const { data, error } = await supabase
      .from('series')
      .select('id, service_order_id')
      .in('id', chunk);
    if (error) throw toOperateDataError('No se pudo resolver el equipo', error.message);
    for (const row of data || []) {
      if (row.service_order_id) osIds.add(String(row.service_order_id));
      else orphanIds.push(String(row.id));
    }
  }

  const expanded = new Set<string>(orphanIds);
  const osList = [...osIds];
  for (let i = 0; i < osList.length; i += BATCH_LIMITS.UUID_IN_CLAUSE) {
    const chunk = osList.slice(i, i + BATCH_LIMITS.UUID_IN_CLAUSE);
    const { data, error } = await supabase
      .from('series')
      .select('id')
      .in('service_order_id', chunk)
      .in('current_status', [...WORKSHOP_PIPELINE_STATUSES]);
    if (error) throw toOperateDataError('No se pudo expandir series del equipo', error.message);
    for (const row of data || []) {
      expanded.add(String(row.id));
    }
  }

  return [...expanded];
}

export type WorkshopOperateParams = {
  seriesIds: string[];
  result: string;
  notes: string;
  selectedDiagnostics?: string[];
  actionName: string;
  userId: string;
  userRole?: string;
  operatorName?: string;
  /** Clave de idempotencia (UUID); la RPC la persiste en la misma TX. */
  idempotencyKey: string;
};

export type WorkshopOperateBatchResult = {
  processed: number;
  fromStatus: string | null;
  toStatus: string | null;
  sourceTab: string | null;
  targetTab: string | null;
  seriesIds: string[];
  serviceOrderIds: string[];
};

/**
 * Valida prerrequisitos en Node (fail-fast) y muta vía RPC atómica
 * `workshop_operate_batch_tx` con JWT de usuario (G2–G3).
 * Lecturas de catálogo/prerreq pueden usar service_role; la mutación no.
 */
export async function operateWorkshopSeriesBatch(
  userClient: SupabaseClient,
  params: WorkshopOperateParams
): Promise<WorkshopOperateBatchResult> {
  const {
    seriesIds,
    result,
    notes,
    selectedDiagnostics = [],
    actionName,
    userId,
    operatorName,
    idempotencyKey,
  } = params;

  const key = String(idempotencyKey || '').trim();
  if (!key) {
    throw new BusinessException('idempotency_key requerido');
  }

  if (seriesIds.length === 0) {
    return {
      processed: 0,
      fromStatus: null,
      toStatus: null,
      sourceTab: null,
      targetTab: null,
      seriesIds: [],
      serviceOrderIds: [],
    };
  }

  const admin = getSupabaseServerClient();

  // Unidad completa: todas las series hermanas de la(s) OS en pipeline
  const targetSeriesIds = await expandSeriesIdsToEquipmentSiblings(admin, seriesIds);

  const seriesToOs = new Map<string, string | null>();
  const seriesStatus = new Map<string, string>();
  for (const chunk of chunkIds(targetSeriesIds)) {
    const { data, error } = await admin
      .from('series')
      .select('id, service_order_id, current_status')
      .in('id', chunk);
    if (error) throw toOperateDataError('No se pudo leer el estado de las series', error.message);
    for (const row of data || []) {
      const id = String(row.id);
      seriesToOs.set(id, row.service_order_id ? String(row.service_order_id) : null);
      seriesStatus.set(id, String(row.current_status || ''));
    }
  }

  const statusList = targetSeriesIds.map((id) => seriesStatus.get(id) || '');
  const fromStatus = statusList[0] || '';

  // Replay idempotente: si la clave ya confirmó, la RPC devuelve el resultado sin re-mutar.
  // No aplicar pre-check de etapa (el equipo ya avanzó de estado).
  const { data: priorIdem } = await admin
    .from('workshop_operate_idempotency')
    .select('idempotency_key')
    .eq('idempotency_key', key)
    .eq('operator_id', userId)
    .maybeSingle();
  const idempotencyReplay = Boolean(priorIdem?.idempotency_key);

  const expectedForAction = expectedSeriesStatusForWorkshopAction(actionName);
  if (!idempotencyReplay && expectedForAction && fromStatus) {
    const mismatch = targetSeriesIds.find(
      (id) => (seriesStatus.get(id) || '') !== expectedForAction
    );
    if (mismatch) {
      throw new BusinessException(
        formatWorkshopActionStageMismatchMessage({
          currentStatus: seriesStatus.get(mismatch) || fromStatus,
          expectedStatus: expectedForAction,
        })
      );
    }
  }

  if (!idempotencyReplay) {
    const completedBySeries = await loadWorkshopCompletionBySeries(admin, targetSeriesIds);
    const prerequisiteCheck = validateEquipmentPrerequisites(
      targetSeriesIds,
      seriesToOs,
      completedBySeries,
      actionName,
      seriesStatus
    );
    if (!prerequisiteCheck.ok) {
      throw new BusinessException(prerequisiteCheck.message);
    }

    assertAllowedWorkshopResult(actionName, result);

    await assertWorkshopDiagnosticOutcomeAllowed(
      admin,
      selectedDiagnostics,
      result,
      actionName,
    );

    await assertWorkshopRepairsMatchDiagnostics(
      admin,
      targetSeriesIds,
      selectedDiagnostics,
      actionName,
    );

    await assertLabGateDiagnosticOperate(admin, {
      actionName,
      result,
      targetSeriesIds,
    });
  }

  // p_operator_id debe coincidir con auth.uid() del JWT (la RPC lo exige; no es fuente de identidad).
  const serviceOrderIds = [
    ...new Set(
      [...seriesToOs.values()].filter((id): id is string => Boolean(id)),
    ),
  ];

  const { data, error } = await userClient.rpc('workshop_operate_batch_tx', {
    p_series_ids: targetSeriesIds,
    p_action_name: actionName,
    p_result: result,
    p_notes: notes,
    p_diagnostics: selectedDiagnostics,
    p_operator_id: userId,
    p_operator_name: operatorName ?? null,
    p_idempotency_key: key,
  });

  if (error) {
    throw mapWorkshopOperateRpcError(error.message);
  }

  const payload = (data || {}) as { processed?: number; next_status?: string };
  const processed = Number(payload.processed ?? targetSeriesIds.length);
  const toStatus = String(payload.next_status || resolveWorkshopNextStatus(result));
  const sourceTab = workshopTabForExpectedStatus(fromStatus);
  const targetTab = workshopTabForExpectedStatus(toStatus);

  return {
    processed,
    fromStatus: fromStatus || null,
    toStatus,
    sourceTab,
    targetTab,
    seriesIds: targetSeriesIds,
    serviceOrderIds,
  };
}
