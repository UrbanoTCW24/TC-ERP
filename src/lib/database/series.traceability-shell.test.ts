import { describe, expect, it } from 'vitest';
import { pickServiceOrdersWithoutSeries } from './series';

describe('pickServiceOrdersWithoutSeries', () => {
  it('devuelve solo OS sin filas en series (cascarón)', () => {
    const orders = [
      { id: 'os-1', os_label: 'TC-1', status: 'INGRESADO', main_serial: 'ZTEATV41201994574' },
      { id: 'os-2', os_label: 'TC-2', status: 'INGRESADO', main_serial: 'OTHER' },
    ];
    const shells = pickServiceOrdersWithoutSeries(orders, new Set(['os-2']));
    expect(shells).toHaveLength(1);
    expect(shells[0]?.id).toBe('os-1');
    expect(shells[0]?.main_serial).toBe('ZTEATV41201994574');
  });

  it('vacío cuando todas las OS tienen series', () => {
    const orders = [{ id: 'os-1', os_label: 'TC-1', status: 'INGRESADO', main_serial: 'X' }];
    expect(pickServiceOrdersWithoutSeries(orders, new Set(['os-1']))).toHaveLength(0);
  });
});