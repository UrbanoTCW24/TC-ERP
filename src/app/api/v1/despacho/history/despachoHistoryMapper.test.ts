import { describe, expect, it } from 'vitest';
import {
  countEquiposByOs,
  parseDespachoHistoryLimit,
  parseDespachoHistoryPageSize,
  seriesNumbersFromItems,
} from './despachoHistoryMapper';

describe('despachoHistoryMapper', () => {
  it('parseDespachoHistoryLimit acota al máximo', () => {
    expect(parseDespachoHistoryLimit(null)).toBe(200);
    expect(parseDespachoHistoryLimit('9999')).toBe(400);
  });

  it('parseDespachoHistoryPageSize acepta 25/50/100 y acota', () => {
    expect(parseDespachoHistoryPageSize(null)).toBe(25);
    expect(parseDespachoHistoryPageSize('50')).toBe(50);
    expect(parseDespachoHistoryPageSize('100')).toBe(100);
    expect(parseDespachoHistoryPageSize('999')).toBe(100);
  });

  it('countEquiposByOs distingue OS', () => {
    const n = countEquiposByOs([
      { series_id: 'a', series: { service_order_id: 'os-1', serial_number: 'S1' } },
      { series_id: 'b', series: { service_order_id: 'os-1', serial_number: 'S2' } },
      { series_id: 'c', series: { service_order_id: 'os-2', serial_number: 'S3' } },
    ]);
    expect(n).toBe(2);
  });

  it('seriesNumbersFromItems respeta tope', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
      series: { serial_number: `SN${i}` },
    }));
    expect(seriesNumbersFromItems(items, 5)).toHaveLength(5);
  });
});