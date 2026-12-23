import type { SupabaseClient } from '@supabase/supabase-js';
import { LabGateBlockedException, type LabGateBlockedFailure } from '../domain/labGateBlockedException';
import {
  isLabGateDiagnosticTransitionBlocked,
  requiresLabGateDiagnosticOperate,
} from '../domain/labGateDiagnosticTransition';
import { validateLabGateBatch } from './validateLabGateBatch';

/**
 * Gate 01 — solo Diagnóstico → Reacondicionado / Reparación (fail-fast; autoridad en RPC).
 */
export async function assertLabGateDiagnosticOperate(
  supabase: SupabaseClient,
  params: {
    actionName: string;
    result: string;
    targetSeriesIds: string[];
  },
): Promise<void> {
  const { actionName, result, targetSeriesIds } = params;
  if (!requiresLabGateDiagnosticOperate(actionName, result)) {
    return;
  }
  if (targetSeriesIds.length === 0) {
    return;
  }

  const batch = await validateLabGateBatch(supabase, targetSeriesIds, 'INITIAL_DIAGNOSTIC');
  const failures: LabGateBlockedFailure[] = [];

  for (const validation of batch.results) {
    if (!isLabGateDiagnosticTransitionBlocked(validation)) {
      continue;
    }
    failures.push({
      seriesId: validation.seriesId,
      reasonCode: validation.reasonCode ?? validation.state,
      message: validation.message ?? 'Certificación TC-LAB obligatoria no cumplida.',
      serial: validation.serial || undefined,
    });
  }

  if (failures.length > 0) {
    failures.sort((a, b) => a.seriesId.localeCompare(b.seriesId));
    throw new LabGateBlockedException(failures);
  }
}