import { describe, expect, it } from 'vitest';
import {
  presentPxScanApiError,
  ScanPxEquipmentApiError,
} from './pxScanErrorPresentation';

describe('presentPxScanApiError', () => {
  it('conserva mensaje del servidor y referencia de soporte en duplicado de recepción', () => {
    const err = new ScanPxEquipmentApiError({
      message:
        'La serie X ya está en guía REC-1 caja CAJA-1. Elimine el duplicado de esa caja antes de continuar.',
      errorCode: 'DUPLICATE_IN_RECEPTION',
      requestId: 'req-abc-123',
    });
    const presented = presentPxScanApiError(err);
    expect(presented.title).toBe('Duplicado en esta recepción');
    expect(presented.description).toContain('La serie X ya está en guía REC-1');
    expect(presented.description).toContain('requestId=req-abc-123');
    expect(presented.description).toContain('código=DUPLICATE_IN_RECEPTION');
  });

  it('distingue duplicado en el mismo equipo', () => {
    const presented = presentPxScanApiError(
      new ScanPxEquipmentApiError({
        message: 'La serie ya está en este equipo.',
        errorCode: 'DUPLICATE_IN_EQUIPMENT',
      }),
    );
    expect(presented.title).toBe('Duplicado en el mismo equipo');
  });

  it('distingue duplicado en otra guía', () => {
    const presented = presentPxScanApiError(
      new ScanPxEquipmentApiError({
        message: 'Serie en otra guía activa.',
        errorCode: 'DUPLICATE_IN_OTHER_GUIDE',
        requestId: 'r-1',
      }),
    );
    expect(presented.title).toBe('Duplicado en otra guía');
    expect(presented.description).toContain('Serie en otra guía activa.');
  });

  it('no inventa caja ni posición en el texto presentado', () => {
    const serverMsg = 'DUPLICATE_IN_RECEPTION: La serie X ya está en esta recepción.';
    const presented = presentPxScanApiError(
      new ScanPxEquipmentApiError({
        message: serverMsg,
        errorCode: 'DUPLICATE_IN_RECEPTION',
      }),
    );
    expect(presented.description).toContain(serverMsg);
    expect(presented.description).not.toMatch(/posición S\d/);
    expect(presented.description).not.toMatch(/caja CAJA/);
  });
});