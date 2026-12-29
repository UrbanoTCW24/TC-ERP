import { NextResponse } from 'next/server';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(request.url);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10) || 50));
  const db = getSupabaseServerClient();

  const { data: roles } = await db.from('user_roles').select('role').eq('user_id', auth.user.id);
  const privileged = (roles ?? []).some((r) =>
    ['admin', 'supervisor'].includes(String((r as { role?: string }).role ?? ''))
  );

  let query = db
    .from('sap_import_jobs')
    .select(
      'id, file_name, file_hash, status, stage, usuario_nombre, total_rows, unique_serials, conflict_serials_count, equivalent_duplicate_rows, processed_serials_count, matched_series_count, unmatched_series_count, validados_count, duration_ms, created_at, completed_at, error_message, created_by'
    )
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!privileged) {
    query = query.eq('created_by', auth.user.id);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, data: data ?? [] });
}
