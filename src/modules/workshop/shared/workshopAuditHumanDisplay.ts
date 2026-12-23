import { formatWorkshopNextStatusLabel } from '@/modules/workshop/shared/workshopHistoryDisplay';

export type HumanAuditLine = {
  label: string;
  value: string;
  emphasize?: boolean;
};

const PAYLOAD_KEYS_HANDLED = new Set([
  'boxId',
  'boxCode',
  'atomic_tx',
  'fromStatus',
  'nextStatus',
  'sourceModule',
  'targetModule',
  'warehouseMovementId',
  'equipment_complete',
  'idempotency_key',
  'operator_name',
  'registered_by',
  'classified_by',
  'reason',
  'status',
  'notes',
  'observations',
  'comment',
  'box',
  'box_id',
  'result',
  'items',
  'repairs',
  'diagnostics',
  'source',
]);

function formatModuleLabel(raw: unknown): string {
  const key = String(raw || '')
    .trim()
    .toLowerCase();
  if (key === 'bodega') return 'Bodega';
  if (key === 'taller') return 'Taller';
  if (key === 'despacho') return 'Despacho';
  if (key === 'recepcion' || key === 'recepción') return 'Recepción';
  if (!key) return '—';
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function shortId(id: unknown): string {
  const s = String(id || '').trim();
  if (!s) return '';
  if (s.length <= 12) return s;
  return `${s.slice(0, 8)}…`;
}

/** Convierte payload de auditoría (dispersión, traslados) en líneas legibles para operadores. */
export function buildHumanAuditPayloadLines(payload: Record<string, unknown>): HumanAuditLine[] {
  const lines: HumanAuditLine[] = [];

  const boxCode = String(payload.boxCode || payload.box || '').trim();
  if (boxCode) {
    lines.push({ label: 'Caja de origen', value: boxCode, emphasize: true });
  }

  const source = payload.sourceModule;
  const target = payload.targetModule;
  if (source || target) {
    lines.push({
      label: 'Movimiento',
      value: `${formatModuleLabel(source)} → ${formatModuleLabel(target)}`,
      emphasize: true,
    });
  }

  if (payload.fromStatus) {
    lines.push({
      label: 'Estado anterior',
      value: formatWorkshopNextStatusLabel(payload.fromStatus),
    });
  }

  if (payload.nextStatus) {
    lines.push({
      label: 'Estado nuevo',
      value: formatWorkshopNextStatusLabel(payload.nextStatus),
    });
  }

  if (payload.status && !payload.fromStatus && !payload.nextStatus) {
    lines.push({
      label: 'Estado',
      value: formatWorkshopNextStatusLabel(payload.status),
    });
  }

  if (payload.atomic_tx === true) {
    lines.push({
      label: 'Integridad',
      value: 'Registro atómico (la operación se guardó completa o no se aplicó cambio parcial)',
    });
  }

  if (payload.equipment_complete === true) {
    lines.push({
      label: 'Validación de caja',
      value: 'El equipo estaba completo en la caja al enviar a taller',
    });
  }

  const movementId = payload.warehouseMovementId;
  if (movementId) {
    lines.push({
      label: 'ID movimiento bodega',
      value: shortId(movementId),
    });
  }

  if (payload.reason) {
    lines.push({ label: 'Motivo', value: String(payload.reason) });
  }

  return lines;
}

/** Claves ya explicadas en líneas humanas — no repetir como texto crudo. */
export function auditPayloadKeysForRawFallback(payload: Record<string, unknown>): string[] {
  return Object.keys(payload).filter((k) => {
    if (PAYLOAD_KEYS_HANDLED.has(k)) return false;
    const v = payload[k];
    return v !== null && v !== undefined && v !== '' && typeof v !== 'object';
  });
}