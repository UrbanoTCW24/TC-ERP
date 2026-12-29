import { NextResponse } from 'next/server';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { getLatestSapImportJobForUser } from '@/lib/sap/sapEtlJobService';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const job = await getLatestSapImportJobForUser(getSupabaseServerClient(), auth.user.id);
  if (!job) {
    return NextResponse.json({ success: true, job: null });
  }

  return NextResponse.json({
    success: true,
    job: {
      id: job.id,
      status: job.status,
      stage: job.stage,
      file_name: job.file_name,
      file_size: job.file_size,
      file_hash: job.file_hash,
      storage_path: job.storage_path,
      usuario_nombre: job.usuario_nombre,
      error_message: job.error_message,
      created_at: job.created_at,
      updated_at: job.updated_at,
      current_batch: job.current_batch,
      total_batches: job.total_batches,
      total_rows: job.total_rows,
      unique_serials: job.unique_serials,
      staged_serials: job.staged_serials,
      matched_series_count: job.matched_series_count,
      validados_count: job.validados_count,
      unmatched_series_count: job.unmatched_series_count,
      conflict_serials_count: job.conflict_serials_count,
      equivalent_duplicate_rows: job.equivalent_duplicate_rows,
      processed_serials_count: job.processed_serials_count,
      duration_ms: job.duration_ms,
    },
  });
}
