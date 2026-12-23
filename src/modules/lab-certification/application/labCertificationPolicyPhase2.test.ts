import { describe, expect, it } from 'vitest';
import type { LabRunState } from '../domain/lab-certification.types';

/**
 * Política futura Gate 01 (Fase 2) — solo documentación ejecutable.
 * PASS/FAIL vigentes permiten; UNKNOWN, STALE, MISSING, INVALID bloquean.
 * Ciclos legados (antes de lab_gate_effective_from) no bloquean.
 */
function wouldBlockTransactionalGate(
  state: LabRunState,
  vigency: 'OK' | 'STALE' | 'UNKNOWN',
  gateMandatory = true,
): boolean {
  if (
    !gateMandatory ||
    state === 'NOT_APPLICABLE_LEGACY_CYCLE' ||
    state === 'NOT_APPLICABLE_TECHNOLOGY'
  ) {
    return false;
  }
  if (state === 'REQUIRES_REVIEW' || state === 'EXPIRED') return true;
  if (vigency === 'UNKNOWN' || vigency === 'STALE') return true;
  if (state === 'STALE' || state === 'MISSING' || state === 'INVALID') return true;
  if (state === 'NOT_RUN' || state === 'ABORTED' || state === 'INCOMPLETE') return true;
  return !(state === 'PASS' || state === 'FAIL');
}

describe('policy Phase 2 (design oracle)', () => {
  it('PASS vigente → no bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'OK')).toBe(false);
  });
  it('FAIL vigente → no bloquea', () => {
    expect(wouldBlockTransactionalGate('FAIL', 'OK')).toBe(false);
  });
  it('UNKNOWN → bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'UNKNOWN')).toBe(true);
  });
  it('STALE → bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'STALE')).toBe(true);
  });
  it('NOT_APPLICABLE_LEGACY_CYCLE → no bloquea', () => {
    expect(wouldBlockTransactionalGate('NOT_APPLICABLE_LEGACY_CYCLE', 'OK', false)).toBe(false);
  });
  it('MISSING en ciclo obligatorio → bloquea', () => {
    expect(wouldBlockTransactionalGate('MISSING', 'OK', true)).toBe(true);
  });
});