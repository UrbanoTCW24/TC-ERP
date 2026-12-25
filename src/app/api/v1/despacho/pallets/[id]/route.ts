import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { PalletIdParams } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';

export const GET = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const denied = await enforceDispatchPalletRole(auth);
    if (denied) return denied;

    const { id } = PalletIdParams.parse(await ctx.params);
    const supabase = dispatchPalletReadSupabase(auth);

    const { data, error } = await supabase.from('dispatch_pallets').select('*').eq('id', id).maybeSingle();
    if (error) {
      return NextResponse.json({ error: 'QUERY_FAILED', detail: error.message }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
    return NextResponse.json(data);
  },
  { module: 'despacho', action: 'get_pallet', roles: ROLES_BODEGA_DESPACHO }
);