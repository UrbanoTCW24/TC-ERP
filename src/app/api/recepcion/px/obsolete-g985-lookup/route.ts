import { NextResponse } from 'next/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { ROLES_RECEPCION, requireOperationalRole } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type PreflightPayload = {
  outcome: 'found' | 'not_found' | 'inventory_unavailable' | 'invalid_serial' | 'sap_conflict' | string;
  serial_normalized?: string;
  material?: string | null;
  valuation?: string | null;
  snapshot_job_id?: string;
  snapshotted_at?: string;
};

export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return auth;

  const denied = await requireOperationalRole(auth.user.id, ROLES_RECEPCION);
  if (denied) return denied;

  const url = new URL(req.url);
  const serial = url.searchParams.get('serial')?.trim() ?? '';
  if (!serial) {
    return NextResponse.json({ success: false, error: 'serial requerido' }, { status: 400 });
  }

  const db = auth.supabase ?? getSupabaseServerClient();
  const { data, error } = await db.rpc('sap_g985_px_obsolete_scan_preflight', { p_serial: serial });
  if (error) {
    return NextResponse.json(
      { success: false, error: 'No fue posible validar la serie en SAP. Intente nuevamente.' },
      { status: 503 },
    );
  }

  const payload = (data ?? {}) as PreflightPayload;
  return NextResponse.json({ success: true, data: payload });
}