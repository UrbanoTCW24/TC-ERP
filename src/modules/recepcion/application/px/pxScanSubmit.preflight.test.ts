import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executePxScanSubmit } from './pxScanSubmit';

vi.mock('@/components/ui', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('@/app/(erp)/recepcion/services/pxIncrementalApi', () => ({
  scanPxEquipmentApi: vi.fn(),
  DuplicateOpenOsError: class DuplicateOpenOsError extends Error {},
}));

import { notify } from '@/components/ui';
import { scanPxEquipmentApi } from '@/app/(erp)/recepcion/services/pxIncrementalApi';

const scanMock = vi.mocked(scanPxEquipmentApi);
const warnMock = vi.mocked(notify.warning);

function minimalCtx(overrides: Partial<Parameters<typeof executePxScanSubmit>[0]> = {}) {
  return {
    receptionId: 'rec-1',
    selectedBoxForScan: 'CAJA-1',
    currentScans: ['ABCDEFGHIJKLMNOPQRST', '', '', ''],
    manifestItems: [
      {
        boxCode: 'CAJA-1',
        marca: 'ZTE',
        modelo: 'MODEL',
        material: 'ONT',
        tecnologia: 'ONT / MODEM',
      },
    ],
    boxIdByCode: { 'CAJA-1': 'box-id-1' },
    boxMetaByCode: {
      'CAJA-1': {
        id: 'box-id-1',
        box_code: 'CAJA-1',
        status: 'en_captura',
        declared_quantity: 10,
        captured_count: 1,
        rejected_count: 0,
        version: 1,
        brand_id: null,
        model_id: null,
        lots: [],
        equipment: [],
        rejections: [],
      },
    },
    boxVersionByCode: { 'CAJA-1': 1 },
    systemBrands: [],
    systemModels: [
      { id: 'm1', name: 'MODEL', series_count: 1, digits_per_series: [20] },
    ],
    operatorName: 'Tester',
    ensureOperatorId: async () => 'op-1',
    operatorIdRef: { current: 'op-1' },
    onAcquireBoxLock: async () => true,
    session: {
      reconcile: vi.fn(),
      scheduleSoftReconciliation: vi.fn(),
    },
    mutators: {
      setScannedSeries: vi.fn(),
      setBoxMetaByCode: vi.fn(),
      setBoxVersionByCode: vi.fn(),
    },
    setCurrentScans: vi.fn(),
    setLastSyncedAt: vi.fn(),
    scannedSeriesRef: { current: [] },
    boxMetaRef: {
      current: {
        'CAJA-1': {
          locked_by: 'op-1',
          lock_expires_at: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    },
    getLiveScannedSeries: () => [
      { boxCode: 'CAJA-2', sn: 'ABCDEFGHIJKLMNOPQRST', equipmentId: 'eq-other' },
    ],
    getActiveScanDestination: () => ({
      receptionId: 'rec-1',
      boxCode: 'CAJA-1',
      boxId: 'box-id-1',
    }),
    ...overrides,
  } as Parameters<typeof executePxScanSubmit>[0];
}

describe('executePxScanSubmit preflight duplicate', () => {
  beforeEach(() => {
    scanMock.mockReset();
    warnMock.mockReset();
  });

  it('bloquea antes del POST y muestra Duplicado en esta recepción', async () => {
    await executePxScanSubmit(minimalCtx());

    expect(scanMock).not.toHaveBeenCalled();
    expect(warnMock).toHaveBeenCalledWith(
      'Duplicado en esta recepción',
      expect.objectContaining({
        description: expect.stringContaining('ingresada en S1'),
      }),
    );
  });
});