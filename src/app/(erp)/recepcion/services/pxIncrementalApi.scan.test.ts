import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanPxEquipmentApi, ScanPxEquipmentApiError } from './pxIncrementalApi';

vi.mock('@/lib/http/apiFetch', () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from '@/lib/http/apiFetch';

const mockedFetch = vi.mocked(apiFetch);

describe('scanPxEquipmentApi — errores 409', () => {
  afterEach(() => {
    mockedFetch.mockReset();
  });

  it('propaga errorCode y requestId en ScanPxEquipmentApiError', async () => {
    mockedFetch.mockResolvedValue({
      json: async () => ({
        success: false,
        error: 'La serie SN-DUP ya está registrada en esta recepción.',
        errorCode: 'DUPLICATE_IN_RECEPTION',
      }),
    } as Response);

    await expect(
      scanPxEquipmentApi({
        receptionId: 'rec-1',
        boxId: 'box-1',
        mainSerial: 'SN-DUP',
        requestId: 'client-req-99',
      }),
    ).rejects.toMatchObject({
      name: 'ScanPxEquipmentApiError',
      errorCode: 'DUPLICATE_IN_RECEPTION',
      requestId: 'client-req-99',
      serverMessage: 'La serie SN-DUP ya está registrada en esta recepción.',
    });

    mockedFetch.mockResolvedValueOnce({
      json: async () => ({
        success: false,
        error: 'La serie SN-DUP ya está registrada en esta recepción.',
        errorCode: 'DUPLICATE_IN_RECEPTION',
      }),
    } as Response);

    await expect(
      scanPxEquipmentApi({
        receptionId: 'rec-1',
        boxId: 'box-1',
        mainSerial: 'SN-DUP',
        requestId: 'client-req-99',
      }),
    ).rejects.toBeInstanceOf(ScanPxEquipmentApiError);
  });

  it('usa requestId del cuerpo de respuesta cuando el servidor lo devuelve', async () => {
    mockedFetch.mockResolvedValue({
      json: async () => ({
        success: false,
        error: 'Conflicto',
        errorCode: 'DUPLICATE_SERIAL',
        requestId: 'srv-req-77',
      }),
    } as Response);

    await expect(
      scanPxEquipmentApi({
        receptionId: 'rec-1',
        boxId: 'box-1',
        mainSerial: 'X',
        requestId: 'client-req-99',
      }),
    ).rejects.toMatchObject({
      requestId: 'srv-req-77',
    });
  });
});