import type { ReportRow } from '../../domain/types/report.types';

export type DispatchBatchMeta = {
  id: string;
  batch_number: string;
  status: string;
  destination: string | null;
  created_at: string;
};

export type DispatchBatchAccessoryLine = {
  quantity: number | null;
  destination: string | null;
  condition: string | null;
  created_at: string;
  accessories: { name?: string } | null;
};

export type DispatchBatchEquipmentLine = {
  id: string;
  guide_number: string | null;
  notes: string | null;
  dispatched_at: string;
};

export function buildDispatchBatchReportRows(
  batch: DispatchBatchMeta,
  accessoryLines: DispatchBatchAccessoryLine[],
  dispatches: DispatchBatchEquipmentLine[],
): ReportRow[] {
  const rows: ReportRow[] = [];

  for (const line of accessoryLines) {
    const acc = line.accessories;
    rows.push({
      Lote: batch.batch_number,
      'Estado Lote': batch.status,
      Tipo: 'Accesorio',
      Referencia: acc?.name || '---',
      Detalle: line.condition || '---',
      Cantidad: line.quantity ?? 0,
      Destino: line.destination || batch.destination || '---',
      Fecha: new Date(line.created_at).toLocaleString('es-GT'),
    });
  }

  for (const d of dispatches) {
    rows.push({
      Lote: batch.batch_number,
      'Estado Lote': batch.status,
      Tipo: 'Despacho equipo',
      Referencia: d.guide_number || d.id,
      Detalle: d.notes || '---',
      Cantidad: 1,
      Destino: batch.destination || '---',
      Fecha: new Date(d.dispatched_at).toLocaleString('es-GT'),
    });
  }

  if (accessoryLines.length === 0 && dispatches.length === 0) {
    rows.push({
      Lote: batch.batch_number,
      'Estado Lote': batch.status,
      Tipo: '—',
      Referencia: 'Sin movimientos',
      Detalle: '—',
      Cantidad: 0,
      Destino: batch.destination || '---',
      Fecha: new Date(batch.created_at).toLocaleString('es-GT'),
    });
  }

  return rows;
}