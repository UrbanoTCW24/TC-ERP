import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runClassifyEquipmentBatchChunked } from './classify-equipment-batch-runner';
import type { ClassifyBatchParams } from '../../domain/types/equipment-unit.types';
import { CLASSIFY_TIMEOUT_SAFE_MESSAGE } from './classify-batch-reconcile';

const rpcMock = vi.fn();
const maybeSingleMock = vi.fn();
const limitMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
const eqChain = {
  eq: vi.fn(function eq(this: unknown) {
    return eqChain;
  }),
  limit: limitMock,
  maybeSingle: maybeSingleMock,
  in: vi.fn(() => Promise.resolve({ data: [], error: null })),
};
const selectMock = vi.fn(() => eqChain);
type FromTableResult = { select: (...args: unknown[]) => unknown };
const fromMock = vi.fn<(table?: string) => FromTableResult>((_table?: string) => ({
  select: selectMock,
}));

vi.mock('../audit', () => ({
  auditClassifiedSeries: vi.fn().mockResolvedValue(undefined),
  auditClassifyBatchCompleted: vi.fn().mockResolvedValue(undefined),
}));

function unit(label: string) {
  return {
    main_serial: label,
    model_id: 'model-1',
    brand_id: 'brand-1',
    all_series: [label],
  };
}

function baseParams(units: ClassifyBatchParams['units']): ClassifyBatchParams {
  return {
    receptionId: '11111111-1111-1111-1111-111111111111',
    sapTransferId: '22222222-2222-2222-2222-222222222222',
    units,
    registeredBy: 'Operador Test',
    correlationId: 'corr-batch',
  };
}

describe('runClassifyEquipmentBatchChunked', () => {
  const supabase = { rpc: rpcMock, from: fromMock } as unknown as SupabaseClient;

  beforeEach(() => {
    rpcMock.mockReset();
    fromMock.mockClear();
    selectMock.mockClear();
    maybeSingleMock.mockReset();
    eqChain.eq.mockClear();
    limitMock.mockClear();
    maybeSingleMock.mockResolvedValue({ data: null, error: null });
  });

  it('rechazo total estructurado (rejected_all) => error + skippedErrors, sin data', async () => {
    rpcMock.mockResolvedValue({
      data: {
        rejected_all: true,
        service_orders: [],
        series_ids: [],
        units_processed: 0,
        units_skipped: 1,
        correlation_id: 'corr-batch:u1',
        errors: [
          {
            code: 'PARTIAL_SERIAL_MATCH',
            main_serial: 'U1',
            error: 'La serie SHARED pertenece a otra identidad de equipo activa.',
            active_os: 'TC-90001',
          },
        ],
      },
      error: null,
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('U1')]));

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(result.rejectedAll).toBe(true);
    expect(result.data).toBeUndefined();
    expect(result.error).toBeDefined();
    expect(result.skippedErrors).toHaveLength(1);
    expect(result.unitsProcessed).toBe(0);
  });

  it('no reintenta errores de negocio (serie duplicada)', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'Serie duplicada: ABC123 ya está registrada', code: 'P0001' },
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('ABC123')]));

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(result.data).toBeUndefined();
    expect(result.error).toMatch(/ABC123|orden de servicio/i);
  });

  it('timeout con OS reconciliada => éxito sin segundo RPC', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'upstream request timeout', code: '57014' },
    });
    maybeSingleMock.mockResolvedValue({
      data: {
        id: 'os-reconciled',
        main_serial: 'T1',
        status: 'INGRESADO',
        reception_id: '11111111-1111-1111-1111-111111111111',
        sap_transfer_id: '22222222-2222-2222-2222-222222222222',
      },
      error: null,
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('T1')]));

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledWith('service_orders');
    expect(result.data).toHaveLength(1);
    expect(result.error).toBeUndefined();
  });

  it('timeout infra marca outcome y no lanza tercer sub-lote', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'canceling statement due to statement timeout', code: '57014' },
    });

    const units = Array.from({ length: 25 }, (_, i) => unit(`U${i + 1}`));
    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams(units));

    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(result.infrastructureTimeout).toBe(true);
    expect(result.outcome).toBe('infrastructure_timeout');
  });

  it('timeout sin OS => un RPC y mensaje seguro (sin solapar)', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'upstream request timeout', code: '57014' },
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('T1')]));

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(result.data).toBeUndefined();
    expect(result.error).toBe(CLASSIFY_TIMEOUT_SAFE_MESSAGE);
  });

  it('55P03 lock timeout => no reintenta', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'canceling statement due to lock timeout', code: '55P03' },
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('T1')]));

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(fromMock).not.toHaveBeenCalled();
    expect(result.error).toMatch(/bloqueo/i);
  });

  it('correlationId estable por equipo (sin :tryN)', async () => {
    rpcMock.mockResolvedValue({
      data: {
        service_orders: [{ id: 'os-1' }],
        series_ids: ['s1'],
        units_processed: 1,
        units_skipped: 0,
      },
      error: null,
    });

    await runClassifyEquipmentBatchChunked(supabase, baseParams([unit('U1')]));

    expect(rpcMock.mock.calls[0][1].p_correlation_id).toBe('corr-batch:u1');
  });

  it('detiene olas siguientes si un sub-lote falla sin data', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: {
          service_orders: Array.from({ length: 10 }, (_, i) => ({ id: `os-${i + 1}` })),
          series_ids: [],
          units_processed: 10,
          units_skipped: 0,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Not authenticated' },
      });

    const units = Array.from({ length: 25 }, (_, i) => unit(`U${i + 1}`));
    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams(units));

    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(result.data).toHaveLength(10);
    expect(result.unitsProcessed).toBe(10);
    expect(result.error).toMatch(/permiso|autentic/i);
  });

  it('combina resultados parciales (data + skippedErrors dentro del mismo chunk de 10)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        service_orders: [{ id: 'os-1' }],
        series_ids: ['s1'],
        units_processed: 1,
        units_skipped: 1,
        errors: [{ main_serial: 'U2', error: 'Serie duplicada: U2' }],
      },
      error: null,
    });

    const result = await runClassifyEquipmentBatchChunked(
      supabase,
      baseParams([unit('U1'), unit('U2')]),
    );

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(result.data).toHaveLength(1);
    expect(result.skippedErrors).toHaveLength(1);
    expect(result.unitsProcessed).toBe(1);
    expect(result.unitsSkipped).toBe(1);
    expect(result.error).toMatch(/duplicad|U2/i);
  });

  it('procesa 25 equipos en 3 chunks de 10 con concurrencia limitada a 2 (Config C)', async () => {
    let active = 0;
    let maxActive = 0;

    rpcMock.mockImplementation(async (_name, args) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      const chunk = args.p_units as Array<{ main_serial: string }>;
      return {
        data: {
          service_orders: chunk.map((u) => ({ id: `os-${u.main_serial}` })),
          series_ids: [],
          units_processed: chunk.length,
          units_skipped: 0,
        },
        error: null,
      };
    });

    const units = Array.from({ length: 25 }, (_, index) => unit(`U${index + 1}`));
    const result = await runClassifyEquipmentBatchChunked(supabase, baseParams(units));

    expect(rpcMock).toHaveBeenCalledTimes(3);
    expect(result.data).toHaveLength(25);
    expect(maxActive).toBe(2);
  });

  it('soft-skip EQUIPMENT_IDENTITY_MISMATCH con doc SAP equivalente => éxito reconciliado', async () => {
    const receptionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const retryTransferId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const originalTransferId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const seriesOs89089 = ['M1934ER01847', '12E000158586', '2240001410438230'];

    rpcMock.mockResolvedValue({
      data: {
        service_orders: [],
        series_ids: [],
        units_processed: 0,
        units_skipped: 1,
        errors: [
          {
            code: 'EQUIPMENT_IDENTITY_MISMATCH',
            main_serial: 'M1934ER01847',
            active_os: '89089',
            error: 'La identidad S1-S4 o el contexto recepción/SAP no coincide con la OS activa.',
          },
        ],
      },
      error: null,
    });

    const serviceOrdersSelect = vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            limit: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
          limit: vi.fn(async () => ({
            data: [
              {
                id: 'os-89089',
                main_serial: 'M1934ER01847',
                status: 'INGRESADO',
                reception_id: receptionId,
                sap_transfer_id: originalTransferId,
              },
            ],
            error: null,
          })),
        })),
      })),
    }));
    const sapTransferSelect = vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({
          data: { sap_document_number: '418845465/4' },
          error: null,
        })),
      })),
      in: vi.fn(async () => ({
        data: [{ id: originalTransferId, sap_document_number: '418845465/4' }],
        error: null,
      })),
    }));
    const seriesSelect = vi.fn(() => ({
      in: vi.fn(async () => ({
        data: seriesOs89089.map((serial_number) => ({
          service_order_id: 'os-89089',
          serial_number,
        })),
        error: null,
      })),
    }));
    fromMock.mockImplementation((table?: string) => {
      if (table === 'service_orders') return { select: serviceOrdersSelect };
      if (table === 'sap_transfer_documents') return { select: sapTransferSelect };
      if (table === 'series') return { select: seriesSelect };
      return { select: selectMock };
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, {
      receptionId,
      sapTransferId: retryTransferId,
      registeredBy: 'Operador Test',
      correlationId: 'dta101u-soft-skip',
      units: [
        {
          main_serial: 'M1934ER01847',
          model_id: 'model-dta101u',
          brand_id: 'brand-dta',
          all_series: seriesOs89089,
        },
      ],
    });

    expect(result.data).toEqual([
      expect.objectContaining({ id: 'os-89089', main_serial: 'M1934ER01847' }),
    ]);
    expect(result.error).toBeUndefined();
  });

  it('OS 89089: identidad S1-S4 con sap_transfer_id distinto pero mismo doc SAP => éxito reconciliado', async () => {
    const receptionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const retryTransferId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const originalTransferId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const seriesOs89089 = ['M1934ER01847', '12E000158586', '2240001410438230'];

    rpcMock.mockResolvedValue({
      data: null,
      error: {
        message:
          'No hay equipos para clasificar. La identidad S1-S4 o el contexto recepción/SAP no coincide con la OS activa.',
        code: 'P0001',
      },
    });

    const serviceOrdersSelect2 = vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            limit: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
          limit: vi.fn(async () => ({
            data: [
              {
                id: 'os-89089',
                main_serial: 'M1934ER01847',
                status: 'INGRESADO',
                reception_id: receptionId,
                sap_transfer_id: originalTransferId,
              },
            ],
            error: null,
          })),
        })),
      })),
    }));
    const sapTransferSelect2 = vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({
          data: { sap_document_number: '418845465/4' },
          error: null,
        })),
      })),
      in: vi.fn(async () => ({
        data: [{ id: originalTransferId, sap_document_number: '418845465/4' }],
        error: null,
      })),
    }));
    const seriesSelect2 = vi.fn(() => ({
      in: vi.fn(async () => ({
        data: seriesOs89089.map((serial_number) => ({
          service_order_id: 'os-89089',
          serial_number,
        })),
        error: null,
      })),
    }));
    fromMock.mockImplementation((table?: string) => {
      if (table === 'service_orders') return { select: serviceOrdersSelect2 };
      if (table === 'sap_transfer_documents') return { select: sapTransferSelect2 };
      if (table === 'series') return { select: seriesSelect2 };
      return { select: selectMock };
    });

    const result = await runClassifyEquipmentBatchChunked(supabase, {
      receptionId,
      sapTransferId: retryTransferId,
      registeredBy: 'Operador Test',
      correlationId: 'dta101u-os89089',
      units: [
        {
          main_serial: 'M1934ER01847',
          model_id: 'model-dta101u',
          brand_id: 'brand-dta',
          all_series: seriesOs89089,
        },
      ],
    });

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual([
      expect.objectContaining({ id: 'os-89089', main_serial: 'M1934ER01847' }),
    ]);
    expect(result.error).toBeUndefined();
    expect(result.unitsProcessed).toBe(1);
  });
});
