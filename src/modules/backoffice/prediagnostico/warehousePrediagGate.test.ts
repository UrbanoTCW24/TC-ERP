import { describe, expect, it } from 'vitest';
import {
  formatCacSeriesPrediagBlock,
  formatCacWarehousePrediagError,
  formatPxPrediagFinalizeBlock,
  isOperatorPrediagnosticoComplete,
} from './warehousePrediagGate';

describe('isOperatorPrediagnosticoComplete', () => {
  it('rechaza ausencia y backfill CHG-015', () => {
    expect(isOperatorPrediagnosticoComplete(null)).toBe(false);
    expect(
      isOperatorPrediagnosticoComplete({
        clase_carcasa: 'A',
        dictamen: 'reacondicionado',
        observaciones: '[BACKFILL] sintético',
      }),
    ).toBe(false);
  });

  it('formatea bloqueo por serie CAC y PX finalize', () => {
    expect(formatCacSeriesPrediagBlock('SN-1')).toContain('SN-1');
    expect(formatCacSeriesPrediagBlock('SN-1')).toContain('Backoffice → Pre-diagnóstico');
    expect(formatCacWarehousePrediagError(['A', 'B'])).toContain('Serie A');
    expect(formatPxPrediagFinalizeBlock(2, ['PX-1', 'PX-2'])).toContain(
      'Complete el prediagnóstico en Recepción PX',
    );
    expect(formatPxPrediagFinalizeBlock(2, ['PX-1', 'PX-2'])).toContain('PX-1');
  });

  it('acepta prediagnóstico operador', () => {
    expect(
      isOperatorPrediagnosticoComplete({
        clase_carcasa: 'B',
        dictamen: 'reparado',
        observaciones: 'rayón leve',
      }),
    ).toBe(true);
  });
});