import { getSupabaseServerClient } from '@/lib/supabase/server';
import type { IReportDataProvider } from '../../domain/ports/report-data-provider.port';
import type { ReportDataResult, ReportFilterParams, ReportRow } from '../../domain/types/report.types';
import { buildDispatchBatchReportRows } from './dispatch-batch-report-rows';

export class DispatchBatchReportProvider implements IReportDataProvider {
  readonly code = 'DESPACHO_POR_LOTE_SALIDA';

  async fetch(filters: ReportFilterParams): Promise<ReportDataResult> {
    const supabase = getSupabaseServerClient();
    let batchQuery = supabase
      .from('dispatch_batches')
      .select('id, batch_number, status, destination, created_at, closed_at')
      .order('created_at', { ascending: false })
      .limit(500);

    if (filters.from) batchQuery = batchQuery.gte('created_at', `${filters.from}T00:00:00-06:00`);
    if (filters.to) batchQuery = batchQuery.lte('created_at', `${filters.to}T23:59:59.999-06:00`);
    if (filters.batchNumber?.trim()) {
      batchQuery = batchQuery.ilike('batch_number', `%${filters.batchNumber.trim()}%`);
    }
    if (filters.batchId?.trim()) batchQuery = batchQuery.eq('id', filters.batchId.trim());

    const { data: batches, error } = await batchQuery;
    if (error) throw new Error(error.message);

    const rows: ReportRow[] = [];

    for (const batch of batches || []) {
      const [{ data: accessoryLines }, { data: dispatches }] = await Promise.all([
        supabase
          .from('accessory_movements')
          .select('quantity, destination, condition, created_at, accessories(name)')
          .eq('dispatch_batch_id', batch.id)
          .eq('movement_type', 'OUT'),
        supabase
          .from('dispatches')
          .select('id, guide_number, notes, dispatched_at')
          .eq('dispatch_batch_id', batch.id),
      ]);

      rows.push(
        ...buildDispatchBatchReportRows(
          {
            id: String(batch.id),
            batch_number: String(batch.batch_number),
            status: String(batch.status),
            destination: batch.destination ? String(batch.destination) : null,
            created_at: String(batch.created_at),
          },
          (accessoryLines || []).map((line) => ({
            quantity: line.quantity ?? null,
            destination: line.destination ?? null,
            condition: line.condition ?? null,
            created_at: String(line.created_at),
            accessories: (line.accessories as { name?: string } | null) ?? null,
          })),
          (dispatches || []).map((d) => ({
            id: String(d.id),
            guide_number: d.guide_number ?? null,
            notes: d.notes ?? null,
            dispatched_at: String(d.dispatched_at),
          })),
        ),
      );
    }

    return { rows };
  }
}
