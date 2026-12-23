import type { SupabaseClient } from '@supabase/supabase-js';

const WORKSHOP_READ_STATUSES = [
  'in_workshop',
  'in_qc',
  'in_validation',
  'ready_to_dispatch',
  'in_control_warehouse',
  'irreparable',
  'in_central_warehouse',
] as const;

export async function assertSeriesIdsInWorkshopScope(
  supabase: SupabaseClient,
  seriesIds: string[],
): Promise<{ ok: true; found: string[] } | { ok: false; missing: string[] }> {
  const unique = [...new Set(seriesIds)];
  if (unique.length === 0) return { ok: true, found: [] };

  const { data, error } = await supabase
    .from('series')
    .select('id, current_status')
    .in('id', unique);

  if (error) throw new Error(error.message);

  const foundSet = new Set<string>();
  for (const row of data || []) {
    const status = String(row.current_status || '');
    if (WORKSHOP_READ_STATUSES.includes(status as (typeof WORKSHOP_READ_STATUSES)[number])) {
      foundSet.add(String(row.id));
    }
  }

  const missing = unique.filter((id) => !foundSet.has(id));
  if (missing.length > 0) {
    return { ok: false, missing };
  }
  return { ok: true, found: [...foundSet] };
}