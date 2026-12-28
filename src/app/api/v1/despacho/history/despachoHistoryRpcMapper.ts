import type { DespachoHistoryGroup } from '@/lib/api/groupDespachoHistory';

export type DespachoHistoryRpcItem = {
  id?: string;
  guide_number?: string | null;
  dispatch_type?: string | null;
  notes?: string | null;
  dispatched_at?: string | null;
  dispatched_by?: string | null;
  member_ids?: string[] | null;
  box_codes?: string[] | null;
  box_count?: number | null;
  equipos_count?: number | null;
};

export function mapRpcItemsToHistoryGroups(
  items: DespachoHistoryRpcItem[],
  names: Record<string, string>,
): DespachoHistoryGroup[] {
  return items.map((row) => {
    const memberIds = Array.isArray(row.member_ids)
      ? row.member_ids.map(String)
      : row.id
        ? [String(row.id)]
        : [];
    const boxCodes = Array.isArray(row.box_codes)
      ? row.box_codes.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const dispatchedAt = row.dispatched_at ?? undefined;
    const dispatchedBy = row.dispatched_by ?? undefined;
    return {
      id: String(row.id ?? memberIds[0] ?? ''),
      guide_number: row.guide_number ?? undefined,
      dispatch_type: row.dispatch_type ?? undefined,
      notes: row.notes ?? undefined,
      dispatched_at: dispatchedAt,
      created_at: dispatchedAt,
      dispatched_by: dispatchedBy,
      dispatched_by_name: (dispatchedBy && names[dispatchedBy]) || 'Sistema',
      box_code: boxCodes[0] ?? null,
      equipos_count: Number(row.equipos_count ?? 0),
      memberIds,
      box_codes: boxCodes,
      box_count: Number(row.box_count ?? (boxCodes.length || memberIds.length || 1)),
      series_numbers: [],
    };
  });
}