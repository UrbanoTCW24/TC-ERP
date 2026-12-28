import { describe, expect, it } from 'vitest';
import { isSapG985ImportV1Enabled } from './sapG985ImportFlag';

describe('isSapG985ImportV1Enabled', () => {
  it('queda apagado por defecto', () => {
    expect(isSapG985ImportV1Enabled({})).toBe(false);
  });

  it('se enciende solo con el flag explícito fuera de producción Vercel', () => {
    expect(
      isSapG985ImportV1Enabled({
        SAP_G985_IMPORT_V1: '1',
        VERCEL_ENV: 'preview',
      })
    ).toBe(true);
  });

  it('permanece apagado en producción Vercel aunque el flag esté en 1', () => {
    expect(
      isSapG985ImportV1Enabled({
        SAP_G985_IMPORT_V1: '1',
        NEXT_PUBLIC_SAP_G985_IMPORT_V1: '1',
        VERCEL_ENV: 'production',
      })
    ).toBe(false);
  });
});
