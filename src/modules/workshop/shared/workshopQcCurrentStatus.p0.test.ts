import { describe, expect, it } from 'vitest';
import { BusinessException } from '@/shared/errors/Exceptions';
import {
  assertAllowedWorkshopResult,
  resolveWorkshopNextStatus,
} from '@/modules/workshop/server/workshopOperateService';
import {
  expectedSeriesStatusForWorkshopAction,
  formatWorkshopActionStageMismatchMessage,
  selectionMatchesWorkshopTab,
  workshopQueueRowCurrentStatusFromApi,
} from '@/modules/workshop/shared/workshopTabStatus';

/** Replica del guard cliente en `handleCompleteOperation` (sin debilitar). */
function wouldBlockWorkshopConfirm(
  tab: 'diagnostico' | 'reparacion' | 'reacondicionado' | 'qc' | 'l3' | 'scraps',
  selection: { current_status?: string | null } | Array<{ current_status?: string | null }>,
): boolean {
  return !selectionMatchesWorkshopTab(tab, selection);
}

function adaptApiRowLikePage(api: { current_status?: string | null; service_orders?: { os_label?: string } }) {
  return {
    id: api.service_orders?.os_label ?? 'OS',
    current_status: workshopQueueRowCurrentStatusFromApi(api),
    etapa: 'CONTROL DE CALIDAD',
  };
}

describe('P0 hotfix — workshop queue current_status (G3)', () => {
  it('[1] fila API in_validation conserva current_status al adaptar (no desde etapa)', () => {
    const api = { current_status: 'in_validation' };
    expect(workshopQueueRowCurrentStatusFromApi(api)).toBe('in_validation');
    const row = adaptApiRowLikePage(api);
    expect(row.current_status).toBe('in_validation');
    expect(row.etapa).toBe('CONTROL DE CALIDAD');
  });

  it('[2] selección QC válida no bloquea confirmación', () => {
    const row = adaptApiRowLikePage({ current_status: 'in_validation' });
    expect(wouldBlockWorkshopConfirm('qc', row)).toBe(false);
  });

  it('[3] current_status ausente bloquea QC (guard legítimo)', () => {
    expect(wouldBlockWorkshopConfirm('qc', { current_status: undefined })).toBe(true);
    expect(
      formatWorkshopActionStageMismatchMessage({
        currentStatus: 'desconocido',
        expectedStatus: 'in_validation',
      }),
    ).toMatch(/desconocido/i);
  });

  it('[4] estado incompatible bloquea QC', () => {
    const row = adaptApiRowLikePage({ current_status: 'in_qc' });
    expect(wouldBlockWorkshopConfirm('qc', row)).toBe(true);
    expect(
      formatWorkshopActionStageMismatchMessage({
        currentStatus: 'in_qc',
        expectedStatus: 'in_validation',
      }),
    ).toMatch(/Reparación.*Control de Calidad/i);
  });

  it('[5] selección múltiple homogénea in_validation no bloquea', () => {
    const selection = [
      adaptApiRowLikePage({ current_status: 'in_validation', service_orders: { os_label: 'TC-30761' } }),
      adaptApiRowLikePage({ current_status: 'in_validation', service_orders: { os_label: 'TC-30817' } }),
    ];
    expect(wouldBlockWorkshopConfirm('qc', selection)).toBe(false);
  });

  it('[6] selección múltiple con mezcla de estados bloquea', () => {
    const selection = [
      adaptApiRowLikePage({ current_status: 'in_validation' }),
      adaptApiRowLikePage({ current_status: 'in_qc' }),
    ];
    expect(wouldBlockWorkshopConfirm('qc', selection)).toBe(true);
  });

  it('[7] OS multi-serie: todas las filas deben compartir in_validation', () => {
    const selection = [
      adaptApiRowLikePage({ current_status: 'in_validation' }),
      adaptApiRowLikePage({ current_status: 'in_validation' }),
    ];
    expect(wouldBlockWorkshopConfirm('qc', selection)).toBe(false);
    selection[1] = adaptApiRowLikePage({ current_status: 'ready_to_dispatch' });
    expect(wouldBlockWorkshopConfirm('qc', selection)).toBe(true);
  });

  it('[8] QC aprobado (listo) — destino in_central_warehouse', () => {
    expect(
      expectedSeriesStatusForWorkshopAction('CONTROL DE CALIDAD COMPLETADO'),
    ).toBe('in_validation');
    expect(() =>
      assertAllowedWorkshopResult('CONTROL DE CALIDAD COMPLETADO', 'listo'),
    ).not.toThrow();
    expect(resolveWorkshopNextStatus('listo')).toBe('in_central_warehouse');
  });

  it('[9] QC rechazado — flujo rechazado_qc → in_qc', () => {
    expect(() =>
      assertAllowedWorkshopResult('CONTROL DE CALIDAD COMPLETADO', 'rechazado_qc'),
    ).not.toThrow();
    expect(resolveWorkshopNextStatus('rechazado_qc')).toBe('in_qc');
  });

  it('[10] cambio concurrente: mensaje de conflicto con estado real distinto', () => {
    const msg = formatWorkshopActionStageMismatchMessage({
      currentStatus: 'ready_to_dispatch',
      expectedStatus: 'in_validation',
    });
    expect(msg).toMatch(/ya no está en Control de Calidad/i);
    expect(msg).toMatch(/Reacondicionado/i);
  });

  it('[11] mismo adaptador aplica a Diagnóstico, Reparación y Reacondicionado', () => {
    expect(
      wouldBlockWorkshopConfirm(
        'diagnostico',
        adaptApiRowLikePage({ current_status: 'in_workshop' }),
      ),
    ).toBe(false);
    expect(
      wouldBlockWorkshopConfirm(
        'reparacion',
        adaptApiRowLikePage({ current_status: 'in_qc' }),
      ),
    ).toBe(false);
    expect(
      wouldBlockWorkshopConfirm(
        'reacondicionado',
        adaptApiRowLikePage({ current_status: 'ready_to_dispatch' }),
      ),
    ).toBe(false);
    expect(
      workshopQueueRowCurrentStatusFromApi({ current_status: null }),
    ).toBe('');
    expect(() =>
      assertAllowedWorkshopResult('CONTROL DE CALIDAD COMPLETADO', 'scraps'),
    ).toThrow(BusinessException);
  });
});