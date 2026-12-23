import { describe, expect, it } from 'vitest';
import type { LabValidationResult } from './lab-certification.types';
import {
  isLabGateDiagnosticExitSatisfied,
  isLabGateDiagnosticTransitionBlocked,
  requiresLabGateDiagnosticOperate,
} from './labGateDiagnosticTransition';

function baseValidation(
  partial: Partial<LabValidationResult> = {},
): LabValidationResult {
  return {
    allowed: true,
    gate: 'INITIAL_DIAGNOSTIC',
    state: 'PASS',
    seriesId: '30000000-0000-4000-8000-0000000000f1',
    serial: 'SN1',
    vigencyStatus: 'OK',
    policyCompliant: true,
    transactionalBlock: false,
    gateMandatory: true,
    transactionalEnforcementActive: true,
    labVerdict: 'PASS',
    message: 'ok',
    reasonCode: 'PASS',
    ...partial,
  };
}

describe('labGateDiagnosticTransition', () => {
  it('requiere gate solo en reacondicionado/reparacion', () => {
    expect(
      requiresLabGateDiagnosticOperate('DIAGNÓSTICO INICIAL COMPLETADO', 'reparacion'),
    ).toBe(true);
    expect(requiresLabGateDiagnosticOperate('DIAGNÓSTICO INICIAL COMPLETADO', 'l3')).toBe(false);
    expect(requiresLabGateDiagnosticOperate('REPARACIÓN COMPLETADA', 'reparacion')).toBe(false);
  });

  it('PASS cumple salida cuando enforcement activo', () => {
    expect(isLabGateDiagnosticExitSatisfied(baseValidation())).toBe(true);
    expect(isLabGateDiagnosticTransitionBlocked(baseValidation())).toBe(false);
  });

  it('FAIL bloquea salida', () => {
    const v = baseValidation({ state: 'FAIL', labVerdict: 'FAIL', policyCompliant: true });
    expect(isLabGateDiagnosticExitSatisfied(v)).toBe(false);
    expect(isLabGateDiagnosticTransitionBlocked(v)).toBe(true);
  });

  it('exentos no bloquean', () => {
    const v = baseValidation({
      state: 'NOT_APPLICABLE_TECHNOLOGY',
      gateMandatory: false,
      transactionalEnforcementActive: false,
    });
    expect(isLabGateDiagnosticTransitionBlocked(v)).toBe(false);
  });

  it('enforcement off no bloquea', () => {
    const v = baseValidation({ transactionalEnforcementActive: false, gateMandatory: false });
    expect(isLabGateDiagnosticTransitionBlocked(v)).toBe(false);
  });

  it('l3 vía API no entra en requiresLabGate', () => {
    expect(requiresLabGateDiagnosticOperate('DIAGNÓSTICO INICIAL COMPLETADO', 'l3')).toBe(false);
  });
});