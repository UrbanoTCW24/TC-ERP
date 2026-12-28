import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';

export const GET = withErrorHandler(
  async (req: Request) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const denied = await enforceDispatchPalletRole(auth);
    if (denied) return denied;

    const supabase = dispatchPalletReadSupabase(auth);

    const [
      openRes,
      closedRes,
      linkedRes,
      dispatchedRes,
      cancelledRes,
      revalidationRes,
      reservedRes,
    ] = await Promise.all([
      supabase.from('dispatch_pallets').select('*', { count: 'exact', head: true }).eq('status', 'ABIERTA'),
      supabase.from('dispatch_pallets').select('*', { count: 'exact', head: true }).eq('status', 'CERRADA'),
      supabase.from('dispatch_pallets').select('*', { count: 'exact', head: true }).eq('status', 'VINCULADA_OUTBOUND'),
      supabase.from('dispatch_pallets').select('*', { count: 'exact', head: true }).eq('status', 'DESPACHADA'),
      supabase.from('dispatch_pallets').select('*', { count: 'exact', head: true }).eq('status', 'CANCELADA'),
      supabase
        .from('dispatch_pallets')
        .select('*', { count: 'exact', head: true })
        .eq('revalidation_status', 'REVALIDATION_REQUIRED')
        .in('status', ['CERRADA', 'VINCULADA_OUTBOUND']),
      supabase
        .from('dispatch_logistics_reservations')
        .select('*', { count: 'exact', head: true })
        .is('released_at', null)
        .eq('reservation_kind', 'PALLET'),
    ]);

    for (const r of [openRes, closedRes, linkedRes, dispatchedRes, cancelledRes, revalidationRes, reservedRes]) {
      if (r.error) throw r.error;
    }

    return NextResponse.json({
      openCount: openRes.count ?? 0,
      closedCount: closedRes.count ?? 0,
      reservedEquipmentCount: reservedRes.count ?? 0,
      revalidationPendingCount: revalidationRes.count ?? 0,
      linkedOutboundCount: linkedRes.count ?? 0,
      dispatchedCount: dispatchedRes.count ?? 0,
      cancelledCount: cancelledRes.count ?? 0,
    });
  },
  { module: 'despacho', action: 'pallet_dashboard', roles: ROLES_BODEGA_DESPACHO }
);