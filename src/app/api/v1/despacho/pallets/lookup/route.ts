import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';

const Query = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const denied = await enforceDispatchPalletRole(auth);
    if (denied) return denied;

    const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR' }, { status: 400 });
    }

    const supabase = dispatchPalletReadSupabase(auth);
    let q = supabase
      .from('clients')
      .select('id, code, name')
      .order('name', { ascending: true })
      .limit(parsed.data.limit);

    const term = parsed.data.q?.trim();
    if (term) {
      const like = `%${term.replace(/%/g, '')}%`;
      q = q.or(`name.ilike.${like},code.ilike.${like}`);
    }

    const { data, error } = await q;
    if (error) {
      return NextResponse.json({ error: 'QUERY_FAILED', detail: error.message }, { status: 500 });
    }

    return NextResponse.json({ items: data ?? [] });
  },
  { module: 'despacho', action: 'pallet_lookup_clients', roles: ROLES_BODEGA_DESPACHO }
);