import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeClassifyEquipmentError } from '../../client/humanizeClassifyError';
import type {
  ClassifyBatchParams,
  ClassifyBatchResult,
  ClassifyUnitSkipError,
} from '../../domain/types/equipment-unit.types';
import { chunkClassifyUnits } from './classify-equipment-batch-chunk';
import {
  CLASSIFY_TIMEOUT_SAFE_MESSAGE,
  findReconciledOpenServiceOrder,
  isClassifyIdentityMismatch,
  isClassifyLockTimeout,
  isClassifyRpcTimeout,
  reconciledClassifyResult,
} from './classify-batch-reconcile';
import { attachClassifyBatchOutcome } from './classify-batch-outcome';
import { formatSkippedClassifyError, mergeClassifyBatchResults } from './classify-equipment-batch-merge';

export const CLASSIFY_MAX_CONCURRENCY = 2;

export async function mapClassifyRpcPayload(
  params: ClassifyBatchParams,
  data: unknown,
  correlationId: string,
): Promise<ClassifyBatchResult> {
  const payload = data as {
    rejected_all?: boolean;
    technical_error?: boolean;
    classification_outcome?: string;
    service_orders?: unknown[];
    series_ids?: string[];
    errors?: ClassifyUnitSkipError[];
    units_processed?: number;
    units_skipped?: number;
    correlation_id?: string;
  } | null;

  const serviceOrders = Array.isArray(payload?.service_orders)
    ? payload.service_orders
    : [];

  const seriesIds = Array.isArray(payload?.series_ids)
    ? payload.series_ids.filter((id): id is string => typeof id === 'string')
    : [];

  const skippedErrors = Array.isArray(payload?.errors)
    ? payload.errors.filter((e): e is ClassifyUnitSkipError => !!e && typeof e === 'object')
    : [];

  const unitsProcessed = Number(payload?.units_processed ?? serviceOrders.length);
  const unitsSkipped = Number(payload?.units_skipped ?? skippedErrors.length);

  const rejectedAll =
    payload?.rejected_all === true ||
    (serviceOrders.length === 0 &&
      unitsProcessed === 0 &&
      skippedErrors.length > 0 &&
      skippedErrors.length === params.units.length);

  // Eventos de dominio cac.* se emiten en classify_equipment_batch_tx (migración 303+).
  // Next conserva solo reconciliación de payload; no duplica emit_domain_event post-commit.

  let partialError: string | undefined;
  let errorTitle: string | undefined;
  let diagnostic: ClassifyBatchResult['diagnostic'];

  if (skippedErrors.length > 0) {
    const formatted = formatSkippedClassifyError(skippedErrors[0], correlationId);
    partialError = formatted.description;
    errorTitle = formatted.title;
    diagnostic = formatted.diagnostic;
  } else if (unitsSkipped > 0 && serviceOrders.length < params.units.length) {
    partialError = `${params.units.length - serviceOrders.length} equipo(s) no se procesaron; el servidor no devolvió detalle por unidad.`;
    errorTitle = 'No se pudo clasificar';
  }

  const isTechnicalError =
    payload?.technical_error === true ||
    payload?.classification_outcome === 'technical_error' ||
    diagnostic?.isTechnicalError === true ||
    skippedErrors.some((e) => e.is_technical_error === true);

  return {
    data: serviceOrders.length > 0 ? serviceOrders : undefined,
    error: partialError,
    errorTitle,
    diagnostic: diagnostic
      ? {
          ...diagnostic,
          correlationId: diagnostic.correlationId ?? payload?.correlation_id ?? correlationId,
        }
      : rejectedAll
        ? { correlationId: payload?.correlation_id ?? correlationId }
        : undefined,
    skippedErrors: skippedErrors.length > 0 ? skippedErrors : undefined,
    unitsProcessed,
    unitsSkipped,
    rejectedAll: rejectedAll || undefined,
    isTechnicalError: isTechnicalError || undefined,
  };
}

export async function classifyEquipmentBatchOnce(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  const correlationId = params.correlationId ?? params.receptionId;

  const { data, error } = await supabase.rpc('classify_equipment_batch_tx', {
    p_reception_id: params.receptionId,
    p_sap_transfer_id: params.sapTransferId,
    p_units: params.units,
    p_registered_by: params.registeredBy,
    p_correlation_id: correlationId,
  });

  if (error) {
    console.error('classify_equipment_batch_tx:', error);
    if (isClassifyLockTimeout(error.message, error.code)) {
      return {
        error: 'Conflicto de bloqueo al clasificar. Espere un momento e intente de nuevo.',
        rpcCode: error.code,
      };
    }
    if (isClassifyRpcTimeout(error.message, error.code)) {
      return {
        error: CLASSIFY_TIMEOUT_SAFE_MESSAGE,
        rpcCode: error.code,
        infrastructureTimeout: true,
      };
    }
    const human = humanizeClassifyEquipmentError(error.message);
    return { error: human.description, rpcCode: error.code };
  }

  return mapClassifyRpcPayload(params, data, correlationId);
}

async function classifyUnitWithReconcile(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  const mainSerial = params.units[0]?.main_serial ?? '';
  const last = await classifyEquipmentBatchOnce(supabase, params);

  if (!last.error || last.data?.length) {
    return last;
  }

  if (isClassifyLockTimeout(last.error ?? '', last.rpcCode)) {
    return {
      error: last.error ?? 'Conflicto de bloqueo al clasificar. Espere e intente de nuevo.',
      rpcCode: last.rpcCode,
    };
  }

  if (isClassifyRpcTimeout(last.error ?? '', last.rpcCode)) {
    if (params.units.length === 1) {
      const reconciled = await findReconciledOpenServiceOrder(supabase, {
        receptionId: params.receptionId,
        sapTransferId: params.sapTransferId,
        mainSerial,
      });
      if (reconciled) {
        return reconciledClassifyResult(reconciled);
      }
      return {
        error: CLASSIFY_TIMEOUT_SAFE_MESSAGE,
        rpcCode: last.rpcCode,
        infrastructureTimeout: true,
      };
    }

    const reconciledRows = (
      await Promise.all(
        params.units.map((u) =>
          findReconciledOpenServiceOrder(supabase, {
            receptionId: params.receptionId,
            sapTransferId: params.sapTransferId,
            mainSerial: u.main_serial,
            allSeries: u.all_series,
          }),
        ),
      )
    ).filter((row): row is NonNullable<typeof row> => row !== null);

    if (reconciledRows.length === params.units.length) {
      return {
        data: reconciledRows,
        unitsProcessed: reconciledRows.length,
        unitsSkipped: 0,
      };
    }

    const fullReconcile = reconciledRows.length === params.units.length;
    return {
      data: reconciledRows.length > 0 ? reconciledRows : undefined,
      unitsProcessed: reconciledRows.length,
      unitsSkipped: params.units.length - reconciledRows.length,
      error: fullReconcile ? undefined : CLASSIFY_TIMEOUT_SAFE_MESSAGE,
      rpcCode: fullReconcile ? undefined : last.rpcCode,
      infrastructureTimeout: !fullReconcile,
    };
  }

  if (last.isTechnicalError) {
    return last;
  }

  if (params.units.length === 1) {
    const identityHint =
      last.skippedErrors?.find(
        (skip) =>
          isClassifyIdentityMismatch(String(skip.error || '')) ||
          /EQUIPMENT_IDENTITY_MISMATCH|ACTIVE_OS_CONTEXT_MISMATCH/i.test(String(skip.code || '')),
      )?.error ?? last.error ?? '';

    if (isClassifyIdentityMismatch(identityHint)) {
      const reconciled = await findReconciledOpenServiceOrder(supabase, {
        receptionId: params.receptionId,
        sapTransferId: params.sapTransferId,
        mainSerial,
        allSeries: params.units[0]?.all_series,
      });
      if (reconciled) {
        return reconciledClassifyResult(reconciled);
      }
    }
  }

  return last;
}

/** Ejecuta classify en sub-lotes (Config C: 10 equipos/RPC, concurrencia 2) — usable en servidor o cliente. */
export async function runClassifyEquipmentBatchChunked(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  if (!params.units.length) {
    return { error: 'No hay equipos para clasificar.' };
  }

  const chunks = chunkClassifyUnits(params.units);
  const parts: ClassifyBatchResult[] = [];
  const baseCorrelation = params.correlationId ?? params.receptionId;
  const concurrency = chunks.length > 1 ? Math.min(CLASSIFY_MAX_CONCURRENCY, chunks.length) : 1;

  for (let start = 0; start < chunks.length; start += concurrency) {
    const wave = chunks.slice(start, start + concurrency);
    const waveParts = await Promise.all(
      wave.map((chunkUnits, offset) =>
        classifyUnitWithReconcile(supabase, {
          ...params,
          units: chunkUnits,
          correlationId: `${baseCorrelation}:u${start + offset + 1}`,
        }),
      ),
    );

    parts.push(...waveParts);

    const stopWave =
      waveParts.some((part) => part.infrastructureTimeout) ||
      waveParts.some((part) => part.error && !part.data?.length);
    if (stopWave) {
      break;
    }
  }

  return attachClassifyBatchOutcome(mergeClassifyBatchResults(params, parts), params);
}
