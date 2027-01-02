import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/server-user', () => ({ getSupabaseUserServerClient: vi.fn() }));

import { reviewPartDeletion } from './partsService';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failOn: string | null;

/** PostgREST mínimo en memoria, con la restricción de desglose de la migración 233. */
function fakeDb(): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    let inserted: Row[] | null = null;
    const run = () => {
      if ((patch || inserted) && failOn === table) return { data: null, error: { message: `fallo ${table}` } };
      if (inserted) {
        tables[table]!.push(...inserted);
        return { data: inserted, error: null };
      }
      const rows = tables[table]!.filter((r) => filters.every(([k, v]) => r[k] === v));
      if (patch) {
        for (const r of rows) {
          const next = { ...r, ...patch };
          if (
            table === 'parts_inventory' &&
            next.qty_on_hand !== Number(next.qty_new_on_hand) + Number(next.qty_recovered_on_hand)
          ) {
            return { data: null, error: { message: 'parts_inventory_totals_match_split' } };
          }
          Object.assign(r, patch);
        }
      }
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (filters.push([k, v]), q),
      update: (p: Row) => ((patch = p), q),
      insert: (r: Row | Row[]) => ((inserted = Array.isArray(r) ? r : [r]), q),
      maybeSingle: async () => {
        const r = run();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(ok, ko),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const call = (userId = 'gerente', decision: 'approve' | 'reject' = 'approve') =>
  reviewPartDeletion({ requestId: 'r1', decision, userId }, fakeDb());

describe('reviewPartDeletion', () => {
  beforeEach(() => {
    failOn = null;
    tables = {
      part_deletion_requests: [
        { id: 'r1', catalog_id: 'c1', status: 'pending', requested_by: 'bodega', reason: 'obsoleta' },
      ],
      parts_inventory: [
        { id: 'i1', catalog_id: 'c1', qty_on_hand: 5, qty_new_on_hand: 3, qty_recovered_on_hand: 2, qty_reserved: 0 },
      ],
      parts_catalog: [{ id: 'c1', active: true }],
      part_movements: [],
    };
  });

  it('aprueba: stock y desglose a 0, movimiento por origen y pieza inactiva', async () => {
    await call();
    expect(tables.parts_inventory![0]).toMatchObject({ qty_on_hand: 0, qty_new_on_hand: 0, qty_recovered_on_hand: 0 });
    expect(tables.part_movements!.map((r) => [r.source_type, r.qty])).toEqual([['NEW', 3], ['RECOVERED', 2]]);
    expect(tables.parts_catalog![0]!.active).toBe(false);
    expect(tables.part_deletion_requests![0]).toMatchObject({ status: 'approved', reviewed_by: 'gerente' });
  });

  it('el solicitante no aprueba su solicitud, pero puede rechazarla', async () => {
    await expect(call('bodega')).rejects.toThrow('propia solicitud');
    expect(tables.parts_inventory![0]!.qty_on_hand).toBe(5);
    await call('bodega', 'reject');
    expect(tables.part_deletion_requests![0]!.status).toBe('rejected');
  });

  it('dos aprobaciones simultáneas generan una sola salida', async () => {
    const results = await Promise.allSettled([call(), call()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(tables.part_movements).toHaveLength(2);
  });

  it.each(['parts_inventory', 'parts_catalog', 'part_movements'])(
    'si falla %s, la solicitud vuelve a pendiente y el stock se conserva',
    async (table) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      failOn = table;
      await expect(call()).rejects.toThrow(`fallo ${table}`);
      expect(tables.part_deletion_requests![0]!.status).toBe('pending');
      expect(tables.parts_inventory![0]!.qty_on_hand).toBe(5);
      expect(tables.parts_catalog![0]!.active).toBe(true);
      expect(tables.part_movements).toHaveLength(0);
    }
  );
});
