import type { EquipmentSerialContext, IngressCycleContext, LabGate, LabRunState } from './lab-certification.types';
import { evaluateLabGateTechnologyScope } from './labGateTechnologyScope';
import { evaluateLabGateTemporalApplicability } from './labGateEffectiveFrom';
import {
  createDefaultLabGateRuntimePolicy,
  resolveDynamicMandatory,
  type LabGateRuntimePolicy,
} from './labGateRuntimePolicy';

export type LabGateMandatoryVerdict =
  | {
      outcome: 'EVALUATE_LAB';
      gateMandatory: boolean;
      transactionalEnforcementActive: boolean;
      staticGateMandatory: boolean;
    }
  | { outcome: LabRunState; gateMandatory: false; transactionalEnforcementActive: false };

const AUTHORIZED_LAB_GATES = new Set<LabGate>(['INITIAL_DIAGNOSTIC', 'QUALITY_CONTROL', 'DISPATCH']);

/**
 * Obligatoriedad solo si tecnología en alcance + ciclo en vigencia + gate autorizado.
 */
export function resolveLabGateMandatory(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
  runtimePolicy?: LabGateRuntimePolicy;
}): LabGateMandatoryVerdict {
  const runtimePolicy = params.runtimePolicy ?? createDefaultLabGateRuntimePolicy();
  if (!AUTHORIZED_LAB_GATES.has(params.gate)) {
    return { outcome: 'REQUIRES_REVIEW', gateMandatory: false, transactionalEnforcementActive: false };
  }

  const tech = evaluateLabGateTechnologyScope({
    technologyId: params.equipment.technologyId,
    technologyName: params.equipment.technologyName,
  });
  const temporal = evaluateLabGateTemporalApplicability(params.cycle);

  if (tech === 'NOT_APPLICABLE_TECHNOLOGY') {
    return { outcome: 'NOT_APPLICABLE_TECHNOLOGY', gateMandatory: false, transactionalEnforcementActive: false };
  }
  if (temporal === 'NOT_APPLICABLE_LEGACY_CYCLE') {
    return { outcome: 'NOT_APPLICABLE_LEGACY_CYCLE', gateMandatory: false, transactionalEnforcementActive: false };
  }
  if (tech === 'REQUIRES_REVIEW' || temporal === 'REQUIRES_REVIEW') {
    return { outcome: 'REQUIRES_REVIEW', gateMandatory: false, transactionalEnforcementActive: false };
  }

  const techId = params.equipment.technologyId;
  if (techId && runtimePolicy.technologyEnabled.get(techId) === false) {
    return { outcome: 'NOT_APPLICABLE_TECHNOLOGY', gateMandatory: false, transactionalEnforcementActive: false };
  }

  const staticGateMandatory = true;
  const dynamic = resolveDynamicMandatory({
    policy: runtimePolicy,
    gate: params.gate,
    technologyId: techId,
    staticGateMandatory,
  });

  return {
    outcome: 'EVALUATE_LAB',
    gateMandatory: dynamic.gateMandatory,
    transactionalEnforcementActive: dynamic.transactionalEnforcementActive,
    staticGateMandatory,
  };
}