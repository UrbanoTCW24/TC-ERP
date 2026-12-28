import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { authorizeSeriesHistoryRequest } from './seriesHistoryAuthorization';

vi.mock('@/shared/authz/roleGuard', () => ({
  ROLES_TALLER: ['admin', 'tecnico'],
  requireOperationalRole: vi.fn(),
}));

import { requireOperationalRole } from '@/shared/authz/roleGuard';

const USER = 'user-allowed-1';
const SERIES_A = 'a06a8e12-de7d-4887-9546-4c02ef3676a3';
const SERIES_B = 'b16b9f23-ee8e-5988-a657-5d13fg4787b4';

function mockSupabaseSeries(ids: string[] | 'error'): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        in: async () => {
          if (ids === 'error') {
            return { data: null, error: { message: 'permission denied' } };
          }
          return { data: ids.map((id) => ({ id })), error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
}

describe('authorizeSeriesHistoryRequest', () => {
  it('deniega cuando requireOperationalRole devuelve 403', async () => {
    vi.mocked(requireOperationalRole).mockResolvedValue(
      NextResponse.json({ error: 'No autorizado' }, { status: 403 }),
    );
    const res = await authorizeSeriesHistoryRequest(USER, mockSupabaseSeries([SERIES_A]), [SERIES_A]);
    expect(res?.status).toBe(403);
  });

  it('deniega sin cliente Supabase del usuario', async () => {
    vi.mocked(requireOperationalRole).mockResolvedValue(null);
    const res = await authorizeSeriesHistoryRequest(USER, null, [SERIES_A]);
    expect(res?.status).toBe(403);
  });

  it('deniega si RLS oculta alguna serie', async () => {
    vi.mocked(requireOperationalRole).mockResolvedValue(null);
    const res = await authorizeSeriesHistoryRequest(
      USER,
      mockSupabaseSeries([SERIES_A]),
      [SERIES_A, SERIES_B],
    );
    expect(res?.status).toBe(403);
  });

  it('deniega con 503 si falla la consulta de alcance', async () => {
    vi.mocked(requireOperationalRole).mockResolvedValue(null);
    const res = await authorizeSeriesHistoryRequest(USER, mockSupabaseSeries('error'), [SERIES_A]);
    expect(res?.status).toBe(503);
  });

  it('permite cuando rol y alcance son válidos', async () => {
    vi.mocked(requireOperationalRole).mockResolvedValue(null);
    const res = await authorizeSeriesHistoryRequest(
      USER,
      mockSupabaseSeries([SERIES_A, SERIES_B]),
      [SERIES_A],
    );
    expect(res).toBeNull();
  });
});