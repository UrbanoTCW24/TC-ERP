import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { requireOperationalRole, ROLES_TALLER } from '@/shared/authz/roleGuard';

/**
 * Autorización obligatoria para historial de serie (independiente de AUTHZ_ENFORCE).
 * Debe ejecutarse antes de cualquier lectura con service_role.
 */
export async function authorizeSeriesHistoryRequest(
  userId: string,
  userSupabase: SupabaseClient | null,
  seriesIds: string[],
  correlationId?: string,
): Promise<NextResponse | null> {
  const deniedRole = await requireOperationalRole(userId, ROLES_TALLER, { correlationId });
  if (deniedRole) return deniedRole;

  if (!userSupabase) {
    return NextResponse.json(
      { success: false, error: 'No autorizado para esta operación', correlationId },
      { status: 403 },
    );
  }

  try {
    const { data, error } = await userSupabase.from('series').select('id').in('id', seriesIds);
    if (error) {
      console.error('[series-history] scope check failed', error);
      return NextResponse.json(
        { success: false, error: 'No se pudo verificar autorización', correlationId },
        { status: 503 },
      );
    }
    const visible = new Set((data ?? []).map((row) => String(row.id)));
    if (seriesIds.some((id) => !visible.has(id))) {
      return NextResponse.json(
        {
          success: false,
          error: 'No autorizado para una o más series solicitadas',
          correlationId,
        },
        { status: 403 },
      );
    }
    return null;
  } catch (error) {
    console.error('[series-history] scope check exception', error);
    return NextResponse.json(
      { success: false, error: 'No se pudo verificar autorización', correlationId },
      { status: 503 },
    );
  }
}