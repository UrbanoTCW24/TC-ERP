import { describe, expect, it, vi } from 'vitest';
import { GenerateReportHandler } from './generate-report.handler';
import type { IReportCatalogRepository, IReportRunRepository } from '../../domain/ports/report-run.repository.port';
const baseDef = {
  code: 'RECEPCION_HISTORICO_CAC',
  name: 'Test',
  category: 'CAC',
  description: null,
  columns: ['Fecha'],
  requiresDateRange: true,
};

describe('GenerateReportHandler — validaciones Motor de Reportes', () => {
  it('rechaza reporte desconocido', async () => {
    const catalogRepo: IReportCatalogRepository = {
      listActive: vi.fn(),
      getByCode: vi.fn(async () => null),
    };
    const runRepo: IReportRunRepository = { recordRun: vi.fn(async () => {}) };
    const handler = new GenerateReportHandler(catalogRepo, runRepo, []);
    const result = await handler.execute({
      reportCode: 'NO_EXISTE',
      format: 'XLSX',
      filters: {},
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toMatch(/desconocido/i);
  });

  it('exige rango de fechas cuando requiresDateRange y sin allData', async () => {
    const catalogRepo: IReportCatalogRepository = {
      listActive: vi.fn(),
      getByCode: vi.fn(async () => ({ ...baseDef })),
    };
    const runRepo: IReportRunRepository = { recordRun: vi.fn(async () => {}) };
    const handler = new GenerateReportHandler(catalogRepo, runRepo, []);
    const result = await handler.execute({
      reportCode: baseDef.code,
      format: 'XLSX',
      filters: {},
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toMatch(/rango de fechas/i);
  });

  it('CENAM exige mes específico', async () => {
    const catalogRepo: IReportCatalogRepository = {
      listActive: vi.fn(),
      getByCode: vi.fn(async () => ({
        ...baseDef,
        code: 'CENAM_REFURBISHED',
        requiresDateRange: false,
      })),
    };
    const runRepo: IReportRunRepository = { recordRun: vi.fn(async () => {}) };
    const handler = new GenerateReportHandler(catalogRepo, runRepo, []);
    const result = await handler.execute({
      reportCode: 'CENAM_REFURBISHED',
      format: 'XLSX',
      filters: { year: '2026' },
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toMatch(/mes específico/i);
  });
});