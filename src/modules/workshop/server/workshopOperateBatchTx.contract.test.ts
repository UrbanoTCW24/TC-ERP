/**
 * Contrato G1 (oracle TypeScript) que la RPC workshop_operate_batch_tx debe respetar.
 * SSOT: cat_diagnostics.allowed_outcomes — no nombres literales de falla.
 */
import { describe, expect, it } from 'vitest';
import {
  resolveAllowedOutcomesForDiagnostics,
  validateDiagnosticOutcome,
  type WorkshopDiagnosticCatalogEntry,
} from '@/modules/workshop/shared/workshopDiagnosticRepairPolicy';

const catalog: WorkshopDiagnosticCatalogEntry[] = [
  { id: 'd-reac', nombre: 'FRIZADO', allowedOutcomes: ['reacondicionado'] },
  { id: 'd-hw', nombre: 'NO ENCIENDE', allowedOutcomes: ['reparacion', 'l3'] },
];

describe('workshop_operate_batch_tx G1 contract (TS oracle)', () => {
  it('reacondicionado-only permite reacondicionado', () => {
    const allowed = resolveAllowedOutcomesForDiagnostics(['d-reac'], catalog);
    expect([...allowed]).toEqual(['reacondicionado']);
    expect(validateDiagnosticOutcome(['d-reac'], 'reacondicionado', catalog).ok).toBe(true);
  });

  it('mezcla reacondicionado-only + hardware rechaza reacondicionado', () => {
    const allowed = resolveAllowedOutcomesForDiagnostics(['d-reac', 'd-hw'], catalog);
    expect(allowed.has('reacondicionado')).toBe(false);
    expect(validateDiagnosticOutcome(['d-reac', 'd-hw'], 'reacondicionado', catalog).ok).toBe(
      false,
    );
  });

  it('allowed_outcomes vacío default no incluye reacondicionado', () => {
    const cat: WorkshopDiagnosticCatalogEntry[] = [{ id: 'd-empty', nombre: 'X' }];
    const allowed = resolveAllowedOutcomesForDiagnostics(['d-empty'], cat);
    expect(allowed.has('reacondicionado')).toBe(false);
    expect(allowed.has('reparacion')).toBe(true);
  });
});
