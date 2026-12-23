import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const seriesId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000099';
const idemKey = '40000000-0000-4000-8000-0000000000aa';

const loadWorkshopCompletionBySeries = vi.fn();
const validateEquipmentPrerequisites = vi.fn();
const assertWorkshopDiagnosticOutcomeAllowed = vi.fn();
const assertWorkshopRepairsMatchDiagnostics = vi.fn();
const getSupabaseServerClient = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: () => getSupabaseServerClient(),
}));

vi.mock('@/modules/workshop/server/workshopStagePrerequisites', () => ({
  loadWorkshopCompletionBySeries: (...args: unknown[]) => loadWorkshopCompletionBySeries(...args),
  validateEquipmentPrerequisites: (...args: unknown[]) => validateEquipmentPrerequisites(...args),
}));

vi.mock('@/modules/workshop/server/workshopDiagnosticRepairValidation', () => ({
  assertWorkshopDiagnosticOutcomeAllowed: (...args: unknown[]) =>
    assertWorkshopDiagnosticOutcomeAllowed(...args),
  assertWorkshopRepairsMatchDiagnostics: (...args: unknown[]) =>
    assertWorkshopRepairsMatchDiagnostics(...args),
}));

vi.mock('@/modules/lab-certification/application/assertLabGateDiagnosticOperate', () => ({
  assertLabGateDiagnosticOperate: vi.fn().mockResolvedValue(undefined),
}));

describe('operateWorkshopSeriesBatch → workshop_operate_batch_tx', () => {
  beforeEach(() => {
    vi.resetModules();
    loadWorkshopCompletionBySeries.mockResolvedValue(new Map());
    validateEquipmentPrerequisites.mockReturnValue({ ok: true, message: '' });
    assertWorkshopDiagnosticOutcomeAllowed.mockResolvedValue(undefined);
    assertWorkshopRepairsMatchDiagnostics.mockResolvedValue(undefined);

    getSupabaseServerClient.mockReturnValue({
      from: (table: string) => {
        if (table === 'workshop_operate_idempotency') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({
              data: [{ id: seriesId, service_order_id: null, current_status: 'in_workshop' }],
              error: null,
            }),
          }),
        };
      },
    });
  });

  it('mutates via workshop_operate_batch_tx with user client (no series.update)', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { success: true, processed: 1, next_status: 'in_qc' },
      error: null,
    });
    const from = vi.fn();
    const userClient = { rpc, from } as unknown as SupabaseClient;

    const { operateWorkshopSeriesBatch } = await import('./workshopOperateService');

    const result = await operateWorkshopSeriesBatch(userClient, {
      seriesIds: [seriesId],
      result: 'reparacion',
      notes: '',
      selectedDiagnostics: ['00000000-0000-4000-8000-0000000000aa'],
      actionName: 'DIAGNÓSTICO INICIAL COMPLETADO',
      userId,
      operatorName: 'Op Test',
      idempotencyKey: idemKey,
    });

    expect(result.processed).toBe(1);
    expect(rpc).toHaveBeenCalledWith(
      'workshop_operate_batch_tx',
      expect.objectContaining({
        p_result: 'reparacion',
        p_action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
        p_operator_id: userId,
        p_series_ids: [seriesId],
        p_idempotency_key: idemKey,
      }),
    );
    expect(from).not.toHaveBeenCalled();
  });

  it('propaga TRANSITION_NOT_ALLOWED como BusinessException', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'TRANSITION_NOT_ALLOWED: reacondicionado no aplica' },
    });
    const userClient = { rpc, from: vi.fn() } as unknown as SupabaseClient;
    const { operateWorkshopSeriesBatch } = await import('./workshopOperateService');

    await expect(
      operateWorkshopSeriesBatch(userClient, {
        seriesIds: [seriesId],
        result: 'reacondicionado',
        notes: '',
        selectedDiagnostics: ['00000000-0000-4000-8000-0000000000bb'],
        actionName: 'DIAGNÓSTICO INICIAL COMPLETADO',
        userId,
        idempotencyKey: idemKey,
      }),
    ).rejects.toThrow(/TRANSITION_NOT_ALLOWED/);
  });
});
