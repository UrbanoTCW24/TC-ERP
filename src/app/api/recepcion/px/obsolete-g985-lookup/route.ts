import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_RECEPCION } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type PreflightPayload = {
  outcome: 'found' | 'not_found' | 'inventory_unavailable' | 'invalid_serial' | string;
  serial_normalized?: string;
  material?: string | null;
  valuation?: string | null;
  snapshot_job_id?: string;
  snapshotted_at?: string;
};

export const GET = withErrorHandler(async (req: Request) => {
  const url = new URL(req.url);
  const serial = url.searchParams.get('serial')?.trim() ?? '';
  if (!serial) {
    return NextResponse.json({ success: false, error: 'serial requerido' }, { status: 400 });
  }

  const db = getSupabaseServerClient();
  const { data, error } = await db.rpc('sap_g985_px_obsolete_scan_preflight', { p_serial: serial });
  if (error) {
    return NextResponse.json(
      { success: false, error: 'No fue posible validar la serie en SAP. Intente nuevamente.', technical: error.message },
      { status: 503 },
    );
  }

  const payload = (data ?? {}) as PreflightPayload;
  return NextResponse.json({ success: true, data: payload });
}, { module: 'recepcion-px', action: 'obsolete_g985_lookup', roles: ROLES_RECEPCION });