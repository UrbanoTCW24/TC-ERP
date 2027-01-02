import { NextResponse } from 'next/server';
import { z } from 'zod';
import { processSapImportJobEtl } from '@/lib/sap/sapEtlJobService';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { assertSapServerServiceRoleConfigured } from '@/lib/sap/assertSapServerServiceRole';
import { auditSapImportJobAction } from '@/lib/sap/sapImportAudit';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';
/** Staging + cruce set-based en Postgres (G985 grandes). */
export const maxDuration = 300;

type Ctx = { params: Promise<{ jobId: string }> };

const jobIdParamSchema = z.string().uuid();

export async function POST(request: Request, ctx: Ctx) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const startedMs = Date.now();
  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) {
    auditSapImportJobAction({
      action: 'import-jobs-process',
      actorUserId: 'anonymous',
      outcome: 'denied',
      error: 'unauthenticated',
    });
    return auth;
  }

  const { jobId: rawJobId } = await ctx.params;
  const jobIdParsed = jobIdParamSchema.safeParse(rawJobId);
  if (!jobIdParsed.success) {
    auditSapImportJobAction({
      action: 'import-jobs-process',
      actorUserId: auth.user.id,
      jobId: rawJobId,
      outcome: 'failed',
      error: 'invalid jobId',
    });
    return NextResponse.json({ success: false, error: 'jobId inválido.' }, { status: 400 });
  }
  const jobId = jobIdParsed.data;

  try {
    assertSapServerServiceRoleConfigured();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Service role no configurado';
    auditSapImportJobAction({
      action: 'import-jobs-process',
      actorUserId: auth.user.id,
      jobId,
      outcome: 'failed',
      error: message,
    });
    return NextResponse.json({ success: false, error: message }, { status: 503 });
  }

  auditSapImportJobAction({
    action: 'import-jobs-process',
    actorUserId: auth.user.id,
    jobId,
    outcome: 'started',
  });

  const supabase = getSupabaseServerClient();

  try {
    const job = await processSapImportJobEtl(supabase, jobId, auth.user.id);
    auditSapImportJobAction({
      action: 'import-jobs-process',
      actorUserId: auth.user.id,
      jobId,
      outcome: 'completed',
      jobStatus: job.status,
      durationMs: Date.now() - startedMs,
    });
    return NextResponse.json({
      success: true,
      job: {
        id: job.id,
        status: job.status,
        file_hash: job.file_hash,
        file_format: job.file_format,
        file_name: job.file_name,
        total_rows: job.total_rows,
        unique_serials: job.unique_serials,
        duplicate_rows: job.duplicate_rows,
        staged_serials: job.staged_serials,
        matched_series_count: job.matched_series_count,
        matched_equipos_count: job.matched_equipos_count,
        validados_count: job.validados_count,
        inconsistencies_count: job.inconsistencies_count,
        unmatched_series_count: job.unmatched_series_count,
        unmatched_equipos_count: job.unmatched_equipos_count,
        conflict_serials_count: job.conflict_serials_count,
        equivalent_duplicate_rows: job.equivalent_duplicate_rows,
        processed_serials_count: job.processed_serials_count,
        duration_ms: job.duration_ms,
        stage: job.stage,
        completed_at: job.completed_at,
        upload_id: job.upload_id,
        session_id: job.session_id,
        log_entries: job.log_entries.slice(-30),
        error_message: job.error_message,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al procesar importación SAP';
    const status =
      err instanceof ValidationException ? 400 : err instanceof BusinessException ? 422 : 422;
    const deniedJob =
      /no autorizado|not found|no encontrado/i.test(message) && status === 422;
    auditSapImportJobAction({
      action: 'import-jobs-process',
      actorUserId: auth.user.id,
      jobId,
      outcome: deniedJob ? 'denied' : 'failed',
      error: message,
      durationMs: Date.now() - startedMs,
    });
    console.error('[sap/import-jobs/process]', jobId, message, err);
    return NextResponse.json({ success: false, error: message }, { status });
  }
}