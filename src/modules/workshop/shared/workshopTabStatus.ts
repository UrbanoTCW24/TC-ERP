import type { WorkshopTabId } from '@/modules/workshop/client/workshop';

const WORKSHOP_STAGE_LABEL_BY_STATUS: Record<string, string> = {
  in_workshop: 'Diagnóstico',
  in_qc: 'Reparación',
  waiting_parts: 'Esperando partes',
  ready_to_dispatch: 'Reacondicionado',
  in_validation: 'Control de Calidad',
  in_control_warehouse: 'L3 (Avanzado)',
  irreparable: 'SCRAPS',
  scrapped: 'SCRAPS',
  scrap: 'SCRAPS',
  in_central_warehouse: 'Equipo Listo',
};

export function workshopStageLabelForStatus(status: string | null | undefined): string {
  const key = String(status || '').trim();
  return WORKSHOP_STAGE_LABEL_BY_STATUS[key] || key || 'desconocida';
}

/** Estado canónico de fila de cola desde API Taller (no inferir desde `etapa`). */
export function workshopQueueRowCurrentStatusFromApi(row: {
  current_status?: string | null;
  status?: string | null;
}): string {
  return String(row.current_status ?? row.status ?? '').trim();
}

/** Estado de serie esperado para ejecutar la acción (alineado a RPC 289). */
export function expectedSeriesStatusForWorkshopAction(actionName: string): string | null {
  switch (actionName) {
    case 'DIAGNÓSTICO INICIAL COMPLETADO':
      return 'in_workshop';
    case 'REPARACIÓN COMPLETADA':
      return 'in_qc';
    case 'REACONDICIONADO COMPLETADO':
      return 'ready_to_dispatch';
    case 'CONTROL DE CALIDAD COMPLETADO':
      return 'in_validation';
    case 'REPARACIÓN L3 COMPLETADA':
      return 'in_control_warehouse';
    default:
      return null;
  }
}

export function workshopTabForExpectedStatus(status: string): WorkshopTabId | null {
  switch (status) {
    case 'in_workshop':
      return 'diagnostico';
    case 'in_qc':
      return 'reparacion';
    case 'ready_to_dispatch':
      return 'reacondicionado';
    case 'in_validation':
      return 'qc';
    case 'in_control_warehouse':
      return 'l3';
    case 'irreparable':
      return 'scraps';
    case 'in_central_warehouse':
      return 'listo';
    default:
      return null;
  }
}

export function formatWorkshopActionStageMismatchMessage(opts: {
  currentStatus: string;
  expectedStatus: string;
}): string {
  const currentLabel = workshopStageLabelForStatus(opts.currentStatus);
  const expectedLabel = workshopStageLabelForStatus(opts.expectedStatus);
  return (
    `Este equipo ya no está en ${expectedLabel} (está en ${currentLabel}). ` +
    `Actualice la cola o use Regresar a ${expectedLabel}.`
  );
}

export function isWorkshopStageMismatchErrorMessage(message: string | null | undefined): boolean {
  const msg = String(message || '');
  return (
    /ya no está en .+ \(está en/i.test(msg) ||
    /Actualice la cola o use Regresar/i.test(msg) ||
    /TRANSITION_NOT_ALLOWED/i.test(msg)
  );
}

export function selectionMatchesWorkshopTab(
  tab: WorkshopTabId,
  selection:
    | { current_status?: string | null }
    | Array<{ current_status?: string | null }>
    | null
    | undefined,
): boolean {
  if (!selection) return false;
  const items = Array.isArray(selection) ? selection : [selection];
  const expected =
    tab === 'diagnostico'
      ? 'in_workshop'
      : tab === 'reparacion'
        ? 'in_qc'
        : tab === 'reacondicionado'
          ? 'ready_to_dispatch'
          : tab === 'qc'
            ? 'in_validation'
            : tab === 'l3'
              ? 'in_control_warehouse'
              : tab === 'scraps'
                ? 'irreparable'
                : null;
  if (!expected) return true;
  return items.every((row) => String(row?.current_status || '') === expected);
}