import { describe, expect, it } from 'vitest';
import { formatSkippedClassifyError } from './classify-equipment-batch-merge';

describe('formatSkippedClassifyError', () => {
  it('no convierte EQUIPMENT_IDENTITY_MISMATCH en "Serie duplicada"', () => {
    const formatted = formatSkippedClassifyError({
      main_serial: 'M1934ER01847',
      code: 'EQUIPMENT_IDENTITY_MISMATCH',
      error: 'La identidad S1-S4 o el contexto recepción/SAP no coincide con la OS activa.',
    });

    expect(formatted.description).toMatch(/identidad S1-S4|contexto recepción\/SAP/i);
    expect(formatted.description).not.toMatch(/serie duplicada/i);
    expect(formatted.title).toBe('Conflicto de identidad S1–S4');
  });

  it('no inventa OS abierta si falta error y código', () => {
    const formatted = formatSkippedClassifyError(
      { main_serial: 'ZTEATV41201994574' },
      'corr-test-94574',
    );
    expect(formatted.description).toMatch(/No se recibió detalle del servidor/);
    expect(formatted.description).not.toMatch(/orden de servicio abierta/i);
    expect(formatted.diagnostic?.correlationId).toBe('corr-test-94574');
  });
});
