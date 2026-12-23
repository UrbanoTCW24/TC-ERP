import type { SupabaseClient } from '@supabase/supabase-js';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { mapOntRunRow } from '@/modules/ont-runs/server/mapOntRunRow';

const MAX_ALIASES_QUERY = 8;
const ROW_LIMIT = 120;

export async function fetchOntRunsForSerialAliases(
  supabase: SupabaseClient,
  aliases: string[],
): Promise<OntRun[]> {
  const tokens = [...new Set(aliases.map((a) => a.trim()).filter(Boolean))].slice(0, MAX_ALIASES_QUERY);
  if (tokens.length === 0) return [];

  const orParts = tokens.flatMap((t) => [
    `serial.ilike.${t}`,
    `mac.ilike.${t}`,
  ]);
  const orFilter = orParts.join(',');

  const { data, error } = await supabase
    .from('ont_runs')
    .select('*')
    .or(orFilter)
    .order('recorded_at', { ascending: false })
    .limit(ROW_LIMIT);

  if (error) throw new Error(error.message);

  return (data || []).map((row) => mapOntRunRow(row as Parameters<typeof mapOntRunRow>[0]));
}