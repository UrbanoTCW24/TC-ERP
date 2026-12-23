import type { SupabaseClient } from '@supabase/supabase-js';
import type { IngressCycleContext } from '../domain/lab-certification.types';

const DIAGNOSTICO_ENTRY_AUDIT_ACTIONS = [
  'INGRESO A TALLER',
  'TRASLADO MASIVO A TALLER',
  'TRASLADO A DIAGNÓSTICO',
] as const;

function maxIsoTimestamp(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

export async function resolveIngressCycleStart(
  supabase: SupabaseClient,
  seriesId: string,
  ingressCount: number,
  seriesCreatedAt: string | null,
): Promise<IngressCycleContext> {
  let cycleStartAt: string | null = null;
  let source: string | undefined;

  const { data: movRows } = await supabase
    .from('warehouse_movements')
    .select('created_at')
    .eq('movement_type', 'DISPERSION_CAJA')
    .overlaps('series_ids', [seriesId])
    .order('created_at', { ascending: false })
    .limit(5);

  for (const mov of movRows || []) {
    if (mov.created_at) {
      cycleStartAt = maxIsoTimestamp(cycleStartAt, String(mov.created_at));
      source = 'warehouse_movements';
    }
  }

  const { data: auditRows } = await supabase
    .from('erp_audit_logs')
    .select('created_at, action')
    .eq('record_id', seriesId)
    .in('action', [...DIAGNOSTICO_ENTRY_AUDIT_ACTIONS])
    .order('created_at', { ascending: false })
    .limit(20);

  for (const log of auditRows || []) {
    if (log.created_at) {
      cycleStartAt = maxIsoTimestamp(cycleStartAt, String(log.created_at));
      source = source ? `${source}+audit` : 'erp_audit_logs';
    }
  }

  /** Fallback operativo débil: no usar para elegibilidad temporal del gate (ver labGateEffectiveFrom). */
  if (!cycleStartAt && seriesCreatedAt) {
    cycleStartAt = seriesCreatedAt;
    source = 'series.created_at';
  }

  if (ingressCount > 1 && !cycleStartAt) {
    return { cycleStartAt: null, confidence: 'low' };
  }

  if (!cycleStartAt) {
    return { cycleStartAt: null, confidence: 'low' };
  }

  return { cycleStartAt, confidence: 'high', source };
}