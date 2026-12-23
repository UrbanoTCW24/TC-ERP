import type { LabValidationResult } from './lab-certification.types';

export const LAB_GATE_DIAGNOSTIC_OPERATE_ACTION = 'DIAGNÓSTICO INICIAL COMPLETADO' as const;

export const LAB_GATE_DIAGNOSTIC_TARGET_RESULTS = ['reacondicionado', 'reparacion'] as const;

export type LabGateDiagnosticTargetResult = (typeof LAB_GATE_DIAGNOSTIC_TARGET_RESULTS)[number];

export function requiresLabGateDiagnosticOperate(actionName: string, result: string): boolean {
  return (
    actionName === LAB_GATE_DIAGNOSTIC_OPERATE_ACTION &&
    (LAB_GATE_DIAGNOSTIC_TARGET_RESULTS as readonly string[]).includes(result)
  );
}

/** Salida diagnóstico → Reac./Rep.: PASS vigente; exentos no bloquean. */
export function isLabGateDiagnosticExitSatisfied(result: LabValidationResult): boolean {
  if (!result.transactionalEnforcementActive || !result.gateMandatory) {
    return true;
  }
  if (result.vigencyStatus === 'UNKNOWN' || result.vigencyStatus === 'STALE') {
    return false;
  }
  return result.state === 'PASS' && result.labVerdict === 'PASS';
}

export function isLabGateDiagnosticTransitionBlocked(result: LabValidationResult): boolean {
  return !isLabGateDiagnosticExitSatisfied(result);
}