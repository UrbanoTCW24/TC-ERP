import type { SupabaseClient } from '@supabase/supabase-js';
import type { LabGate, LabValidationResult } from '../domain/lab-certification.types';
import { validateLabGateFromRuns } from '../domain/lab-certification.policy';
import { loadActiveLabGateRuntimePolicy } from '../infrastructure/labGatePolicyRepository';
import {
  type SeriesRowForLab,
  toEquipmentSerialContext,
} from '../domain/equipmentSerialAliases';
import { fetchOntRunsForSerialAliases } from '../infrastructure/ontRunsRepository';
import { resolveIngressCycleStart } from '../infrastructure/resolveIngressCycleStart';

export async function validateLabGateForSeries(
  supabase: SupabaseClient,
  seriesId: string,
  gate: LabGate,
): Promise<LabValidationResult> {
  const { data: row, error } = await supabase
    .from('series')
    .select(
      'id, serial_number, s2, s3, s4, service_order_id, ingress_count, created_at, service_orders(os_label), model_id, models:model_id (technology_id, technologies (id, name))',
    )
    .eq('id', seriesId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) {
    return {
      allowed: false,
      gate,
      state: 'MISSING',
      seriesId,
      serial: '',
      vigencyStatus: 'UNKNOWN',
      policyCompliant: false,
      transactionalBlock: false,
      message: 'Serie no encontrada.',
      reasonCode: 'SERIES_NOT_FOUND',
    };
  }

  const equipment = toEquipmentSerialContext(row as SeriesRowForLab);
  if (equipment.aliases.length === 0) {
    return {
      allowed: false,
      gate,
      state: 'MISSING',
      seriesId,
      serial: '',
      vigencyStatus: 'UNKNOWN',
      policyCompliant: false,
      transactionalBlock: false,
      message: 'El equipo no tiene seriales capturados para consultar TC-LAB.',
      reasonCode: 'NO_ALIASES',
    };
  }

  const cycle = await resolveIngressCycleStart(
    supabase,
    seriesId,
    equipment.ingressCount,
    row.created_at ? String(row.created_at) : null,
  );

  let runs: Awaited<ReturnType<typeof fetchOntRunsForSerialAliases>>;
  try {
    runs = await fetchOntRunsForSerialAliases(supabase, equipment.aliases);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error de comunicación con TC-LAB.';
    return {
      allowed: false,
      gate,
      state: 'MISSING',
      seriesId: equipment.seriesId,
      serial: equipment.primarySerial,
      serviceOrderId: equipment.serviceOrderId ?? undefined,
      serviceOrderLabel: equipment.serviceOrderLabel,
      ingressCount: equipment.ingressCount,
      vigencyStatus: 'UNKNOWN',
      policyCompliant: false,
      transactionalBlock: false,
      message: msg,
      reasonCode: 'LAB_QUERY_FAILED',
    };
  }

  const runtimePolicy = await loadActiveLabGateRuntimePolicy(supabase);
  const result = validateLabGateFromRuns(gate, equipment, cycle, runs, runtimePolicy);
  return { ...result, transactionalBlock: result.transactionalEnforcementActive === true && !result.policyCompliant };
}