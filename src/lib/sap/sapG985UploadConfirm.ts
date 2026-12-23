import type { SupabaseClient } from '@supabase/supabase-js';
import {
  formatJobLogEntry,
  getSapImportJobById,
  type SapImportJobRecord,
} from '@/lib/sap/sapEtlJobService';
import {
  assertSapJobStorageFolderMatchesExpected,
  assertSapStorageObjectXlsxMagic,
  getSapStorageObjectByteSize,
  purgeSapJobStorageFolder,
} from '@/lib/sap/sapG985StorageObjectMeta';
import { SAP_G985_STORAGE_MAX_BYTES } from '@/lib/sap/sapUploadLimits';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

function ownerPathPrefix(userId: string, jobId: string): string {
  return `${userId}/${jobId}/`;
}

export type SapG985TransferConfirmResult = SapImportJobRecord & {
  transfer_completed: true;
  content_validated: false;
  file_processed: false;
  catalog_published: false;
};

export async function confirmSapG985Upload(
  supabase: SupabaseClient,
  params: { jobId: string; userId: string }
): Promise<SapG985TransferConfirmResult> {
  const job = await getSapImportJobById(supabase, params.jobId, params.userId);
  if (job.created_by !== params.userId) {
    throw new BusinessException('No autorizado para confirmar esta importación SAP.');
  }
  if (!job.storage_path.startsWith(ownerPathPrefix(params.userId, job.id))) {
    throw new BusinessException('La ruta de Storage no pertenece a esta importación.');
  }

  if (job.status === 'uploaded' && job.stage === 'uploaded') {
    return {
      ...job,
      transfer_completed: true,
      content_validated: false,
      file_processed: false,
      catalog_published: false,
    };
  }
  if (job.status !== 'uploading') {
    throw new ValidationException(
      `La importación no admite confirmación de transferencia en estado ${job.status}.`
    );
  }

  try {
    await assertSapJobStorageFolderMatchesExpected(
      supabase,
      job.storage_bucket,
      job.storage_path,
      params.userId,
      job.id
    );

    const storedSize = await getSapStorageObjectByteSize(
      supabase,
      job.storage_bucket,
      job.storage_path
    );

    await assertSapStorageObjectXlsxMagic(
      supabase,
      job.storage_bucket,
      job.storage_path,
      job.file_name
    );

    if (storedSize > SAP_G985_STORAGE_MAX_BYTES) {
      throw new ValidationException(
        `El objeto en Storage (${storedSize} bytes) supera el límite permitido.`
      );
    }
    if (storedSize !== job.file_size) {
      throw new ValidationException(
        `El tamaño en Storage (${storedSize} bytes) no coincide con el declarado (${job.file_size} bytes).`
      );
    }
  } catch (err) {
    if (err instanceof ValidationException || err instanceof BusinessException) {
      await purgeSapJobStorageFolder(supabase, job.storage_bucket, params.userId, job.id).catch(
        () => undefined
      );
    }
    throw err;
  }

  const storedSize = await getSapStorageObjectByteSize(
    supabase,
    job.storage_bucket,
    job.storage_path
  );

  const { data, error } = await supabase
    .from('sap_import_jobs')
    .update({
      status: 'uploaded',
      stage: 'uploaded',
      file_hash: '',
      error_message: null,
      log_entries: [
        ...job.log_entries,
        formatJobLogEntry(
          `Transferencia completada · ${storedSize} bytes en Storage · contenido sin validar (G1)`
        ),
      ].slice(-250),
      updated_at: new Date().toISOString(),
    })
    .eq('id', job.id)
    .eq('created_by', params.userId)
    .select('*')
    .single();

  if (error || !data) {
    throw new BusinessException(
      `No se pudo registrar la transferencia SAP: ${error?.message || 'sin respuesta'}`
    );
  }

  return {
    ...job,
    ...(data as Partial<SapImportJobRecord>),
    status: 'uploaded',
    stage: 'uploaded',
    file_hash: '',
    transfer_completed: true,
    content_validated: false,
    file_processed: false,
    catalog_published: false,
  };
}