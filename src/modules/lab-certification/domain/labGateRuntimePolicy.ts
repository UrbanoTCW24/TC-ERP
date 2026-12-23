import type { LabGate } from './lab-certification.types';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from './labGateTechnologyScope';
import { readLabGateEffectiveFromDate } from './labGateEffectiveFrom';
import { WORKSHOP_STAGE_ACTIONS } from '@/modules/workshop/server/workshopStagePrerequisites';

export type LabGateEnforcementMode = 'informational' | 'mandatory';

export type LabGateOperationCode =
  | 'GATE:INITIAL_DIAGNOSTIC'
  | 'GATE:QUALITY_CONTROL'
  | 'GATE:DISPATCH'
  | 'WORKSHOP:REPARACIÓN COMPLETADA'
  | 'WORKSHOP:REACONDICIONADO COMPLETADO'
  | 'WORKSHOP:CONTROL DE CALIDAD COMPLETADO';

export const LAB_GATE_OPERATION_CODES: readonly LabGateOperationCode[] = [
  'GATE:INITIAL_DIAGNOSTIC',
  'GATE:QUALITY_CONTROL',
  'GATE:DISPATCH',
  'WORKSHOP:REPARACIÓN COMPLETADA',
  'WORKSHOP:REACONDICIONADO COMPLETADO',
  'WORKSHOP:CONTROL DE CALIDAD COMPLETADO',
] as const;

export const DEFAULT_WORKSHOP_OPERATION_POLICY_CODES: {
  code: LabGateOperationCode;
  label: string;
}[] = [
  { code: 'WORKSHOP:REPARACIÓN COMPLETADA', label: 'Reparación' },
  { code: 'WORKSHOP:REACONDICIONADO COMPLETADO', label: 'Reacondicionamiento' },
  { code: 'WORKSHOP:CONTROL DE CALIDAD COMPLETADO', label: 'Control de calidad' },
  { code: 'GATE:DISPATCH', label: 'Despacho' },
];

export type LabGateRuntimePolicy = {
  version: number;
  generalObligationEnabled: boolean;
  enforcementMode: LabGateEnforcementMode;
  effectiveFrom: string;
  transactionalGateAuthorized: boolean;
  technologyEnabled: ReadonlyMap<string, boolean>;
  operationBlockWhenMandatory: ReadonlyMap<LabGateOperationCode, boolean>;
  loadedFrom: 'database' | 'default' | 'unavailable';
  lastModifiedAt?: string;
  lastModifiedByName?: string;
};

/** Estado inicial seguro Fase 1.4 — informativo, sin bloqueo productivo. */
export function createDefaultLabGateRuntimePolicy(): LabGateRuntimePolicy {
  const tech = new Map<string, boolean>();
  for (const id of Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS)) {
    tech.set(id, true);
  }
  const ops = new Map<LabGateOperationCode, boolean>();
  for (const code of LAB_GATE_OPERATION_CODES) {
    ops.set(code, false);
  }
  return {
    version: 0,
    generalObligationEnabled: false,
    enforcementMode: 'informational',
    effectiveFrom: readLabGateEffectiveFromDate(),
    transactionalGateAuthorized: false,
    technologyEnabled: tech,
    operationBlockWhenMandatory: ops,
    loadedFrom: 'default',
  };
}

export function labGateToOperationCode(gate: LabGate): LabGateOperationCode {
  if (gate === 'INITIAL_DIAGNOSTIC') return 'GATE:INITIAL_DIAGNOSTIC';
  if (gate === 'QUALITY_CONTROL') return 'GATE:QUALITY_CONTROL';
  return 'GATE:DISPATCH';
}

export function workshopActionToOperationCode(actionName: string): LabGateOperationCode | null {
  if (actionName === WORKSHOP_STAGE_ACTIONS.REP) return 'WORKSHOP:REPARACIÓN COMPLETADA';
  if (actionName === WORKSHOP_STAGE_ACTIONS.REAC) return 'WORKSHOP:REACONDICIONADO COMPLETADO';
  if (actionName === WORKSHOP_STAGE_ACTIONS.QC) return 'WORKSHOP:CONTROL DE CALIDAD COMPLETADO';
  return null;
}

/**
 * Obligatoriedad dinámica (Fase 1.4). No habilita bloqueo real sin transactionalGateAuthorized (Fase 2).
 */
export function resolveDynamicMandatory(params: {
  policy: LabGateRuntimePolicy;
  gate: LabGate;
  technologyId?: string | null;
  staticGateMandatory: boolean;
}): { gateMandatory: boolean; transactionalEnforcementActive: boolean } {
  const { policy, gate, technologyId, staticGateMandatory } = params;
  if (!staticGateMandatory) {
    return { gateMandatory: false, transactionalEnforcementActive: false };
  }

  const techId = technologyId?.trim();
  const techEnabled = !techId || policy.technologyEnabled.get(techId) !== false;

  const opCode = labGateToOperationCode(gate);
  const opPrepared = policy.operationBlockWhenMandatory.get(opCode) === true;

  const configuredMandatory =
    policy.generalObligationEnabled &&
    policy.enforcementMode === 'mandatory' &&
    techEnabled &&
    opPrepared;

  const transactionalEnforcementActive =
    configuredMandatory && policy.transactionalGateAuthorized;

  return { gateMandatory: configuredMandatory, transactionalEnforcementActive };
}

/** Política con obligatoriedad administrativa activa (solo pruebas / staging). */
export function createLabGateMandatoryPolicyForTests(): LabGateRuntimePolicy {
  const ops = new Map(createDefaultLabGateRuntimePolicy().operationBlockWhenMandatory);
  ops.set('GATE:INITIAL_DIAGNOSTIC', true);
  ops.set('GATE:QUALITY_CONTROL', true);
  ops.set('GATE:DISPATCH', true);
  return {
    ...createDefaultLabGateRuntimePolicy(),
    version: 99,
    generalObligationEnabled: true,
    enforcementMode: 'mandatory',
    operationBlockWhenMandatory: ops,
    loadedFrom: 'default',
  };
}