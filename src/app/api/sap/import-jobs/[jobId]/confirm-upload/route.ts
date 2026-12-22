import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { confirmSapG985Upload } from '@/lib/sap/sapG985UploadConfirm';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Ctx = { params: Promise<{ jobId: string }> };

const jobIdParamSchema = z.string().uuid();

export async function POST(request: Request, ctx: Ctx) {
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

  const contentLength = Number(request.headers.get('content-length') || '0');
  if (contentLength > 4_096) {
    return NextResponse.json(
      { success: false, error: 'La confirmación solo admite metadatos pequeños.' },
      { status: 413 }
    );
  }

  try {
    const job = await confirmSapG985Upload(getSupabaseServerClient(), {
      jobId: jobIdParsed.data,
      userId: auth.user.id,
    });
    return NextResponse.json({
      success: true,
      transfer_completed: job.transfer_completed,
      content_validated: job.content_validated,
      file_processed: job.file_processed,
      catalog_published: job.catalog_published,
      job: {
        id: job.id,
        status: job.status,
        stage: job.stage,
        file_name: job.file_name,
        file_size: job.file_size,
        file_hash: job.file_hash || null,
        storage_path: job.storage_path,
        usuario_nombre: job.usuario_nombre,
        updated_at: job.updated_at,
      },
    });
  } catch (err) {
    if (err instanceof ValidationException) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    if (err instanceof BusinessException) {
      const status = /autoriz/i.test(err.message) ? 403 : 422;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    const message = err instanceof Error ? err.message : 'No se pudo confirmar la transferencia';
    console.error('[sap/import-jobs/confirm-upload]', message, err);
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}
