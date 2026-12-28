import { describe, expect, it } from 'vitest';
import {
  parseWorkshopExcelFiltersParam,
  serializeWorkshopExcelFilters,
} from '@/modules/workshop/shared/workshopQueueFilterCodec';

describe('workshopQueueFilterCodec', () => {
  it('serializa y restaura filtros Excel', () => {
    const filters = parseWorkshopExcelFiltersParam('diagnostico', null);
    filters.tec = new Set(['FTTH']);
    filters.os = new Set(['TC-100001']);
    const wire = serializeWorkshopExcelFilters(filters);
    const restored = parseWorkshopExcelFiltersParam('diagnostico', JSON.stringify(wire));
    expect(restored.tec?.has('FTTH')).toBe(true);
    expect(restored.os?.has('TC-100001')).toBe(true);
  });
});