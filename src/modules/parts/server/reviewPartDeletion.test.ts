import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/server-user', () => ({ getSupabaseUserServerClient: vi.fn() }));

import { reviewPartDeletion } from './partsService';

const from = vi.fn();
const db = (rpc: ReturnType<typeof vi.fn>) => ({ rpc, from }) as unknown as SupabaseClient;

describe('reviewPartDeletion', () => {
  it('resuelve con una única llamada transaccional, sin escrituras sueltas', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { status: 'approved', catalog_id: 'c1' }, error: null });
    await expect(
      reviewPartDeletion({ requestId: 'r1', decision: 'approve', reviewNotes: 'ok', userId: 'gerente' }, db(rpc))
    ).resolves.toEqual({ status: 'approved', catalog_id: 'c1' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('part_deletion_review_tx', {
      p_request_id: 'r1',
      p_decision: 'approve',
      p_reviewer_id: 'gerente',
      p_review_notes: 'ok',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('propaga el rechazo de la base sin el código interno', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'SELF_APPROVAL: No puede aprobar su propia solicitud.' },
    });
    await expect(
      reviewPartDeletion({ requestId: 'r1', decision: 'approve', userId: 'bodega' }, db(rpc))
    ).rejects.toThrow(/^No puede aprobar su propia solicitud\.$/);
  });

  it('exige el usuario revisor', async () => {
    const rpc = vi.fn();
    await expect(
      reviewPartDeletion({ requestId: 'r1', decision: 'reject', userId: '' }, db(rpc))
    ).rejects.toThrow('Usuario revisor requerido');
    expect(rpc).not.toHaveBeenCalled();
  });
});
