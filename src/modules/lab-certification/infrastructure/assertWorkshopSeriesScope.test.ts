import { describe, expect, it, vi } from 'vitest';
import { assertSeriesIdsInWorkshopScope } from './assertWorkshopSeriesScope';

describe('assertSeriesIdsInWorkshopScope', () => {
  it('rechaza series fuera del pipeline de taller', async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          in: async () => ({
            data: [{ id: 'a', current_status: 'archivado' }],
            error: null,
          }),
        }),
      }),
    };
    const res = await assertSeriesIdsInWorkshopScope(supabase as never, ['a']);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.missing).toContain('a');
  });

  it('acepta series en in_workshop', async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          in: async () => ({
            data: [{ id: 'b', current_status: 'in_workshop' }],
            error: null,
          }),
        }),
      }),
    };
    const res = await assertSeriesIdsInWorkshopScope(supabase as never, ['b']);
    expect(res.ok).toBe(true);
  });
});