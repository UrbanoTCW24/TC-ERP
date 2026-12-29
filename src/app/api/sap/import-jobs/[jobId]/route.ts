import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { getSapImportJobById } from '@/lib/sap/sapEtlJobService';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ jobId: string }> };

const jobIdParamSchema = z.string().uuid();

export async function GET(request: Request, ctx: Ctx) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const { jobId: rawJobId } = await ctx.params;
  const jobIdParsed = jobIdParamSchema.safeParse(rawJobId);
  if (!jobIdParsed.success) {
    return NextResponse.json({ success: false, error: 'jobId inválido.' }, { status: 400 });
  }

  try {
    const job = await getSapImportJobById(
      getSupabaseServerClient(),
      jobIdParsed.data,
      auth.user.id
    );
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
        duplicate_rows: job.duplicate_rows,
        staged_serials: job.staged_serials,
        matched_series_count: job.matched_series_count,
        validados_count: job.validados_count,
        unmatched_series_count: job.unmatched_series_count,
        conflict_serials_count: job.conflict_serials_count,
        equivalent_duplicate_rows: job.equivalent_duplicate_rows,
        processed_serials_count: job.processed_serials_count,
        duration_ms: job.duration_ms,
        completed_at: job.completed_at,
      },
    });
  } catch (err) {
    if (err instanceof BusinessException) {
      const status = /autoriz/i.test(err.message) ? 403 : 404;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    const message = err instanceof Error ? err.message : 'No se pudo consultar el trabajo SAP';
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}
