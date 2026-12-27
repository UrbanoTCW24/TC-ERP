import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';

import type { SupabaseClient } from '@supabase/supabase-js';

async function countWhere(
  supabase: SupabaseClient,
  table: 'dispatch_pallets' | 'dispatch_logistics_reservations',
  apply: (q: ReturnType<SupabaseClient['from']>) => ReturnType<SupabaseClient['from']>
) {
  let q = supabase.from(table).select('*', { count: 'exact', head: true });
  q = apply(q);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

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
      openCount,
      closedCount,
      linkedOutboundCount,
      dispatchedCount,
      cancelledCount,
      revalidationPendingCount,
      reservedEquipmentCount,
    ] = await Promise.all([
      countWhere(supabase, 'dispatch_pallets', (q) => q.eq('status', 'ABIERTA')),
      countWhere(supabase, 'dispatch_pallets', (q) => q.eq('status', 'CERRADA')),
      countWhere(supabase, 'dispatch_pallets', (q) => q.eq('status', 'VINCULADA_OUTBOUND')),
      countWhere(supabase, 'dispatch_pallets', (q) => q.eq('status', 'DESPACHADA')),
      countWhere(supabase, 'dispatch_pallets', (q) => q.eq('status', 'CANCELADA')),
      countWhere(supabase, 'dispatch_pallets', (q) =>
        q.eq('revalidation_status', 'REVALIDATION_REQUIRED').in('status', ['CERRADA', 'VINCULADA_OUTBOUND'])
      ),
      countWhere(supabase, 'dispatch_logistics_reservations', (q) =>
        q.is('released_at', null).eq('reservation_kind', 'PALLET')
      ),
    ]);

    return NextResponse.json({
      openCount,
      closedCount,
      reservedEquipmentCount,
      revalidationPendingCount,
      linkedOutboundCount,
      dispatchedCount,
      cancelledCount,
    });
  },
  { module: 'despacho', action: 'pallet_dashboard', roles: ROLES_BODEGA_DESPACHO }
);