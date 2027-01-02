import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { ROLES_BODEGA_DESPACHO, requireOperationalRole } from '@/shared/authz/roleGuard';

/**
 * Solo el gerente autorizado resuelve bajas de piezas. Misma fuente de verdad que
 * las cajas (`app_is_box_deletion_manager`). Fail-closed: si no se puede verificar → 503.
 */
export async function requirePartDeletionManager(userId: string): Promise<NextResponse | null> {
  try {
    const { data, error } = await getSupabaseServerClient().rpc('app_is_box_deletion_manager', {
      p_user_id: userId,
    });
    if (error) throw new Error(error.message);
    if (data === true) return null;
    return NextResponse.json(
      { success: false, error: 'Solo el gerente autorizado puede resolver bajas de piezas' },
      { status: 403 }
    );
  } catch (error) {
    console.error('[AUTHZ] requirePartDeletionManager', error);
    return NextResponse.json(
      { success: false, error: 'No se pudo verificar autorización' },
      { status: 503 }
    );
  }
}

/** Lectura de solicitudes: bodega/supervisión o el gerente autorizado. */
export async function requirePartDeletionReader(userId: string): Promise<NextResponse | null> {
  const denied = await requireOperationalRole(userId, ROLES_BODEGA_DESPACHO);
  if (!denied) return null;
  return requirePartDeletionManager(userId);
}
