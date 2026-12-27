import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { PalletIdParams } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';

const Query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().uuid().optional(),
});

export const GET = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const denied = await enforceDispatchPalletRole(auth);
    if (denied) return denied;

    const { id } = PalletIdParams.parse(await ctx.params);
    const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR' }, { status: 400 });
    }

    const supabase = dispatchPalletReadSupabase(auth);
    let q = supabase
      .from('dispatch_pallet_items')
      .select(
        'id, series_id, service_order_id, scanned_token, scanned_match_field, added_at, snapshot_serial_number, snapshot_s2, snapshot_s3, snapshot_s4, snapshot_material, snapshot_valuation'
      )
      .eq('pallet_id', id)
      .is('removed_at', null)
      .order('added_at', { ascending: false })
      .limit(parsed.data.limit + 1);

    if (parsed.data.cursor) q = q.lt('id', parsed.data.cursor);

    const { data, error } = await q;
    if (error) {
      return NextResponse.json({ error: 'QUERY_FAILED', detail: error.message }, { status: 500 });
    }

    const rows = data ?? [];
    const hasMore = rows.length > parsed.data.limit;
    const items = hasMore ? rows.slice(0, parsed.data.limit) : rows;

    return NextResponse.json({ items, nextCursor: hasMore ? items[items.length - 1]?.id : null });
  },
  { module: 'despacho', action: 'list_pallet_items', roles: ROLES_BODEGA_DESPACHO }
);