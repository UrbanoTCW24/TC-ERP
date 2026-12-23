import { describe, expect, it, vi } from 'vitest';
import { assertLabGateDiagnosticOperate } from './assertLabGateDiagnosticOperate';
import { LabGateBlockedException } from '../domain/labGateBlockedException';
import type { LabBatchSummary } from './validateLabGateBatch';

vi.mock('./validateLabGateBatch', () => ({
  validateLabGateBatch: vi.fn(),
}));

import { validateLabGateBatch } from './validateLabGateBatch';

const mockBatch = vi.mocked(validateLabGateBatch);

describe('assertLabGateDiagnosticOperate', () => {
  it('no valida acciones fuera de alcance', async () => {
    await assertLabGateDiagnosticOperate({} as never, {
      actionName: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'l3',
      targetSeriesIds: ['30000000-0000-4000-8000-0000000000f1'],
    });
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('lanza LabGateBlockedException si enforcement activo sin PASS', async () => {
    const summary: LabBatchSummary = {
      totalEquipments: 1,
      passValid: 0,
      failValid: 0,
      missing: 1,
      stale: 0,
      unknownVigency: 0,
      invalid: 0,
      notCompliant: 1,
      legacyExempt: 0,
      techExempt: 0,
      requiresReview: 0,
      expired: 0,
      results: [
        {
          allowed: false,
          gate: 'INITIAL_DIAGNOSTIC',
          state: 'MISSING',
          seriesId: '30000000-0000-4000-8000-0000000000f1',
          serial: 'SN1',
          vigencyStatus: 'OK',
          policyCompliant: false,
          transactionalBlock: true,
          gateMandatory: true,
          transactionalEnforcementActive: true,
          message: 'Sin corrida',
          reasonCode: 'MISSING',
        },
      ],
      durationMs: 1,
      queries: { seriesLoads: 1, ontRunLoads: 1 },
    };
    mockBatch.mockResolvedValueOnce(summary);

    await expect(
      assertLabGateDiagnosticOperate({} as never, {
        actionName: 'DIAGNÓSTICO INICIAL COMPLETADO',
        result: 'reparacion',
        targetSeriesIds: ['30000000-0000-4000-8000-0000000000f1'],
      }),
    ).rejects.toBeInstanceOf(LabGateBlockedException);
  });
});