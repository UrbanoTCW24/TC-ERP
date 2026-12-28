import { describe, expect, it } from 'vitest';
import { STATIC_REPORT_CATALOG } from './catalog/static-report-catalog';
import { listReportDataProviders } from './providers/report-provider.registry';

/**
 * Contrato del Motor de Reportes: cada ítem del catálogo estático debe tener provider implementado.
 */
describe('Motor de Reportes — catálogo vs providers', () => {
  const staticCodes = STATIC_REPORT_CATALOG.map((r) => r.code).sort();
  const providerCodes = listReportDataProviders()
    .map((p) => p.code)
    .sort();

  it('todos los códigos del catálogo estático tienen provider', () => {
    for (const code of staticCodes) {
      expect(providerCodes, `Falta provider para ${code}`).toContain(code);
    }
  });

  it('no hay providers huérfanos fuera del catálogo estático', () => {
    for (const code of providerCodes) {
      expect(staticCodes, `Provider sin entrada en STATIC_REPORT_CATALOG: ${code}`).toContain(code);
    }
  });

  it('cada provider expone fetch', () => {
    for (const p of listReportDataProviders()) {
      expect(typeof p.fetch).toBe('function');
      expect(p.code.length).toBeGreaterThan(0);
    }
  });
});