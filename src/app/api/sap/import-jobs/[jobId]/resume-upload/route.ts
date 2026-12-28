import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { getSapImportJobById, SAP_STORAGE_BUCKET } from '@/lib/sap/sapEtlJobService';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import {
  inspectSapG985StorageTransfer,
  sapG985StorageResumeUserMessage,
} from '@/lib/sap/sapG985StorageObjectMeta';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';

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

  try {
    const supabase = getSupabaseServerClient();
    const job = await getSapImportJobById(supabase, jobIdParsed.data, auth.user.id);
    if (job.created_by !== auth.user.id) {
      throw new BusinessException('No autorizado para reanudar esta importación SAP.');
    }
    if (job.status !== 'uploading') {
      throw new ValidationException(`La importación no está pendiente de transferencia (${job.status}).`);
    }
    if (!job.storage_path.startsWith(`${auth.user.id}/${job.id}/`)) {
      throw new BusinessException('La ruta de Storage no pertenece a esta importación.');
    }

    const bucket = job.storage_bucket || SAP_STORAGE_BUCKET;
    const inspect = await inspectSapG985StorageTransfer(supabase, {
      bucket,
      storagePath: job.storage_path,
      expectedSize: job.file_size,
      fileName: job.file_name,
      userId: auth.user.id,
      jobId: job.id,
    });

    if (inspect.state === 'ready') {
      return NextResponse.json({
        success: true,
        transfer_complete: true,
        stored_size: inspect.storedSize,
        message: sapG985StorageResumeUserMessage('TRANSFER_ALREADY_IN_STORAGE'),
        job: { id: job.id, storage_bucket: bucket, storage_path: job.storage_path },
        upload: null,
      });
    }

    if (inspect.state === 'partial') {
      throw new ValidationException(
        `${sapG985StorageResumeUserMessage('TRANSFER_PARTIAL_IN_STORAGE')} (${inspect.storedSize}/${job.file_size} bytes).`
      );
    }

    const { data: signedData, error: signedErr } = await supabase.storage
      .from(bucket)
      .createSignedUploadUrl(job.storage_path, { upsert: false });

    if (signedErr || !signedData?.token || !signedData?.signedUrl) {
      const msg = signedErr?.message || 'No se pudo reautorizar la subida a Storage.';
      if (/already exists|resource already exists/i.test(msg)) {
        throw new ValidationException(sapG985StorageResumeUserMessage('STORAGE_OBJECT_EXISTS'));
      }
      throw new BusinessException(msg);
    }

    return NextResponse.json({
      success: true,
      transfer_complete: false,
      job: { id: job.id, storage_bucket: bucket, storage_path: job.storage_path },
      upload: {
        bucket,
        path: job.storage_path,
        token: signedData.token,
        signedUrl: signedData.signedUrl,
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
    const message = err instanceof Error ? err.message : 'No se pudo reanudar la transferencia';
    if (/already exists|resource already exists/i.test(message)) {
      return NextResponse.json(
        {
          success: false,
          error: sapG985StorageResumeUserMessage('STORAGE_OBJECT_EXISTS'),
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}