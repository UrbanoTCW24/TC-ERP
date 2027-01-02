import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseSapUploadBuffer } from '@/lib/sap/parseSapUploadFile';
import {
  isSapImportJobTerminalSuccess,
  persistSapG985ImportInconsistencies,
} from '@/lib/sap/sapG985ImportInconsistencies';
import {
  SAP_G985_STORAGE_MAX_BYTES,
  SAP_G985_STORAGE_MAX_MB,
  SAP_PARSE_UPLOAD_MAX_BYTES,
  SAP_PARSE_UPLOAD_MAX_MB,
} from '@/lib/sap/sapUploadLimits';
import { rpcInternal } from '@/lib/supabase/rpcInternal';
import { BusinessException, ValidationException } from '@/shared/errors/Exceptions';

export const SAP_STORAGE_BUCKET = 'sap-imports';
export const SAP_STAGE_BATCH_SIZE = 10_000;

export type SapImportJobStatus =
  | 'uploading'
  | 'uploaded'
  | 'staging'
  | 'staged'
  | 'matching'
  | 'syncing'
  | 'completed'
  | 'completed_with_observations'
  | 'failed';

export type SapImportJobRecord = {
  id: string;
  created_by: string;
  usuario_nombre: string;
  file_name: string;
  file_size: number;
  file_hash: string;
  file_format: string;
  storage_bucket: string;
  storage_path: string;
  status: SapImportJobStatus;
  stage: string;
  current_batch: number;
  total_batches: number;
  total_rows: number;
  unique_serials: number;
  duplicate_rows: number;
  staged_serials: number;
  matched_series_count: number;
  matched_equipos_count: number;
  validados_count: number;
  inconsistencies_count: number;
  unmatched_series_count: number;
  unmatched_equipos_count: number;
  conflict_serials_count: number;
  equivalent_duplicate_rows: number;
  processed_serials_count: number;
  duration_ms: number | null;
  upload_id: string | null;
  session_id: string | null;
  error_message: string | null;
  log_entries: string[];
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

let bucketEnsured = false;

export function sanitizeStorageFileName(fileName: string): string {
  const base = fileName.trim() || 'sap-g985.xlsx';
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 140);
  return cleaned || 'sap-g985.xlsx';
}

export function formatJobLogEntry(message: string): string {
  const time = new Date().toLocaleTimeString('es-MX', { hour12: false });
  return `${time} - ${message}`;
}

function normalizeJobRow(raw: Record<string, unknown>): SapImportJobRecord {
  const logs = Array.isArray(raw.log_entries)
    ? raw.log_entries.map((entry) => String(entry))
    : [];
  return {
    id: String(raw.id ?? ''),
    created_by: String(raw.created_by ?? ''),
    usuario_nombre: String(raw.usuario_nombre ?? 'Usuario Activo'),
    file_name: String(raw.file_name ?? ''),
    file_size: Number(raw.file_size ?? 0),
    file_hash: String(raw.file_hash ?? ''),
    file_format: String(raw.file_format ?? 'xlsx'),
    storage_bucket: String(raw.storage_bucket ?? SAP_STORAGE_BUCKET),
    storage_path: String(raw.storage_path ?? ''),
    status: (raw.status as SapImportJobStatus) || 'uploading',
    stage: String(raw.stage ?? 'uploading'),
    current_batch: Number(raw.current_batch ?? 0),
    total_batches: Number(raw.total_batches ?? 0),
    total_rows: Number(raw.total_rows ?? 0),
    unique_serials: Number(raw.unique_serials ?? 0),
    duplicate_rows: Number(raw.duplicate_rows ?? 0),
    staged_serials: Number(raw.staged_serials ?? 0),
    matched_series_count: Number(raw.matched_series_count ?? 0),
    matched_equipos_count: Number(raw.matched_equipos_count ?? 0),
    validados_count: Number(raw.validados_count ?? 0),
    inconsistencies_count: Number(raw.inconsistencies_count ?? 0),
    unmatched_series_count: Number(raw.unmatched_series_count ?? 0),
    unmatched_equipos_count: Number(raw.unmatched_equipos_count ?? 0),
    conflict_serials_count: Number(raw.conflict_serials_count ?? 0),
    equivalent_duplicate_rows: Number(raw.equivalent_duplicate_rows ?? 0),
    processed_serials_count: Number(raw.processed_serials_count ?? 0),
    duration_ms: raw.duration_ms == null ? null : Number(raw.duration_ms),
    upload_id: raw.upload_id ? String(raw.upload_id) : null,
    session_id: raw.session_id ? String(raw.session_id) : null,
    error_message: raw.error_message ? String(raw.error_message) : null,
    log_entries: logs,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? new Date().toISOString()),
    completed_at: raw.completed_at ? String(raw.completed_at) : null,
  };
}

async function appendJobLogs(
  supabase: SupabaseClient,
  jobId: string,
  currentLogs: string[],
  newMessages: string[],
  extraFields: Record<string, unknown> = {}
): Promise<SapImportJobRecord> {
  const merged = [...currentLogs, ...newMessages.map(formatJobLogEntry)].slice(-250);
  const { data, error } = await supabase
    .from('sap_import_jobs')
    .update({
      ...extraFields,
      log_entries: merged,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .select('*')
    .single();

  if (error || !data) {
    throw new BusinessException(
      `No se pudo actualizar estado del trabajo SAP: ${error?.message || 'sin respuesta'}`
    );
  }
  return normalizeJobRow(data as Record<string, unknown>);
}

export async function ensureSapStorageBucket(supabase: SupabaseClient): Promise<void> {
  if (bucketEnsured) return;
  try {
    const { data: existing, error: getErr } = await supabase.storage.getBucket(SAP_STORAGE_BUCKET);
    if (!getErr && existing) {
      bucketEnsured = true;
      return;
    }
    const { error: createErr } = await supabase.storage.createBucket(SAP_STORAGE_BUCKET, {
      public: false,
      fileSizeLimit: 52_428_800,
      allowedMimeTypes: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
        'text/csv',
        'text/plain',
        'application/octet-stream',
      ],
    });
    if (!createErr || /already exists|duplicate/i.test(createErr.message || '')) {
      bucketEnsured = true;
    }
  } catch {
    // Si el bucket ya existe por migración 290, continuar sin bloquear.
  }
}

export async function createSapImportJob(
  supabase: SupabaseClient,
  params: {
    userId: string;
    userName: string;
    fileName: string;
    fileSize: number;
    mode?: 'legacy' | 'g985-v1';
  }
): Promise<{
  job: SapImportJobRecord;
  upload: {
    bucket: string;
    path: string;
    token: string;
    signedUrl: string;
  };
}> {
  const lower = params.fileName.toLowerCase();
  const v1 = params.mode === 'g985-v1';
  if (v1) {
    if (!lower.endsWith('.xlsx')) {
      throw new ValidationException('Formato no soportado. El flujo G985 v1 acepta únicamente .xlsx.');
    }
  } else if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.csv')) {
    throw new ValidationException('Formato no soportado. Use archivos .xlsx, .xls o .csv.');
  }
  if (params.fileSize <= 0) {
    throw new ValidationException('El archivo seleccionado está vacío.');
  }
  const maxBytes = v1 ? SAP_G985_STORAGE_MAX_BYTES : SAP_PARSE_UPLOAD_MAX_BYTES;
  const maxMb = v1 ? SAP_G985_STORAGE_MAX_MB : SAP_PARSE_UPLOAD_MAX_MB;
  if (params.fileSize > maxBytes) {
    const sizeMb = (params.fileSize / 1024 / 1024).toFixed(1);
    throw new ValidationException(
      `Archivo demasiado grande (${sizeMb} MB). Máximo permitido: ${maxMb} MB.`
    );
  }

  await ensureSapStorageBucket(supabase);

  const jobId = randomUUID();
  const safeName = sanitizeStorageFileName(params.fileName);
  const storagePath = `${params.userId}/${jobId}/${safeName}`;
  const format = lower.endsWith('.csv') ? 'csv' : 'xlsx';
  const sizeMb = (params.fileSize / 1024 / 1024).toFixed(2);
  const uploadModeLabel =
    params.fileSize > 6 * 1024 * 1024 ? 'TUS reanudable (>6 MB)' : 'URL firmada directa';

  const initialLogs = [
    formatJobLogEntry(`Archivo seleccionado: ${params.fileName} (${sizeMb} MB)`),
    formatJobLogEntry(
      `Job ETL #${jobId.slice(0, 8)} creado · Modo de carga a Supabase Storage: ${uploadModeLabel}`
    ),
  ];

  const { data: inserted, error: insertErr } = await supabase
    .from('sap_import_jobs')
    .insert({
      id: jobId,
      created_by: params.userId,
      usuario_nombre: params.userName || 'Usuario Activo',
      file_name: params.fileName,
      file_size: params.fileSize,
      file_format: format,
      storage_bucket: SAP_STORAGE_BUCKET,
      storage_path: storagePath,
      status: 'uploading',
      stage: 'uploading',
      log_entries: initialLogs,
    })
    .select('*')
    .single();

  if (insertErr || !inserted) {
    const pgMsg = insertErr?.message || 'error desconocido';
    if (/does not exist|relation.*sap_import_jobs/i.test(pgMsg) && !/permission|policy|pgrst/i.test(pgMsg)) {
      throw new BusinessException(
        'La tabla sap_import_jobs no existe en este proyecto Supabase. Aplique la migración 290_sap_g985_storage_and_etl_jobs.sql en el mismo proyecto que usa la app (Vercel: NEXT_PUBLIC_SUPABASE_URL).'
      );
    }
    throw new BusinessException(`No se pudo registrar el trabajo ETL SAP: ${pgMsg}`);
  }

  const { data: signedData, error: signedErr } = await supabase.storage
    .from(SAP_STORAGE_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: v1 ? false : true });

  if (signedErr || !signedData?.token || !signedData?.signedUrl) {
    await supabase
      .from('sap_import_jobs')
      .update({
        status: 'failed',
        stage: 'failed',
        error_message: signedErr?.message || 'No se pudo generar URL firmada en Supabase Storage',
      })
      .eq('id', jobId);
    throw new BusinessException(
      `No se pudo autorizar subida a Supabase Storage: ${signedErr?.message || 'bucket sap-imports no disponible'}`
    );
  }

  return {
    job: normalizeJobRow(inserted as Record<string, unknown>),
    upload: {
      bucket: SAP_STORAGE_BUCKET,
      path: storagePath,
      token: signedData.token,
      signedUrl: signedData.signedUrl,
    },
  };
}

export async function getSapImportJobById(
  supabase: SupabaseClient,
  jobId: string,
  userId: string
): Promise<SapImportJobRecord> {
  const { data, error } = await supabase
    .from('sap_import_jobs')
    .select('*')
    .eq('id', jobId)
    .maybeSingle();

  if (error) {
    throw new BusinessException(`Error al consultar job SAP: ${error.message}`);
  }
  if (!data) {
    throw new BusinessException('Trabajo de importación SAP no encontrado.');
  }

  const job = normalizeJobRow(data as Record<string, unknown>);
  if (job.created_by !== userId) {
    const { data: roles } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);
    const isAdmin = (roles ?? []).some((r) => String((r as { role?: string }).role ?? '') === 'admin');
    if (!isAdmin) {
      throw new BusinessException('No autorizado para consultar este trabajo de importación SAP.');
    }
  }

  return job;
}

export type SapParseFromJobResult = {
  hash: string;
  format: string;
  totalRows: number;
  serialCount: number;
  serials: string[];
  materials: Record<string, string>;
  valuations: Record<string, string>;
  conflictCount: number;
  equivalentDuplicateRows: number;
};

/** Descarga el G985 desde Storage (job ETL) y lo parsea sin pasar por el body HTTP de Vercel. */
export async function parseSapFileFromImportJob(
  supabase: SupabaseClient,
  jobId: string,
  userId: string
): Promise<SapParseFromJobResult> {
  const job = await getSapImportJobById(supabase, jobId, userId);

  const { data: blob, error: downloadErr } = await supabase.storage
    .from(job.storage_bucket)
    .download(job.storage_path);

  if (downloadErr || !blob) {
    throw new BusinessException(
      `No se encontró el archivo en Supabase Storage. Confirme que la subida terminó (${job.storage_path}): ${
        downloadErr?.message || 'objeto no encontrado'
      }`
    );
  }

  const arrayBuffer = await blob.arrayBuffer();
  const parsed = await parseSapUploadBuffer(arrayBuffer, job.file_name);

  await supabase
    .from('sap_import_jobs')
    .update({
      status: 'uploaded',
      stage: 'parsed',
      file_hash: parsed.hash,
      file_format: parsed.format,
      total_rows: parsed.rowCount,
      unique_serials: parsed.serials.length,
      conflict_serials_count: parsed.conflictCount,
      equivalent_duplicate_rows: parsed.equivalentDuplicateRows,
      error_message: null,
      log_entries: [
        ...job.log_entries,
        formatJobLogEntry(
          `Parseo OK · ${parsed.rowCount} filas · ${parsed.serials.length} series válidas · ${parsed.conflictCount} series en conflicto · hash ${parsed.hash.slice(0, 12)}…`
        ),
      ].slice(-250),
    })
    .eq('id', jobId);

  return {
    hash: parsed.hash,
    format: parsed.format,
    totalRows: parsed.rowCount,
    serialCount: parsed.serials.length,
    serials: parsed.serials,
    materials: parsed.materials,
    valuations: parsed.valuations,
    conflictCount: parsed.conflictCount,
    equivalentDuplicateRows: parsed.equivalentDuplicateRows,
  };
}

export async function getLatestSapImportJobForUser(
  supabase: SupabaseClient,
  userId: string
): Promise<SapImportJobRecord | null> {
  const { data, error } = await supabase
    .from('sap_import_jobs')
    .select('*')
    .eq('created_by', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }
  return normalizeJobRow(data as Record<string, unknown>);
}

/**
 * Etapa 2: Descarga el archivo desde Supabase Storage en el servidor, valida y
 * parsea el G985, e inserta las series únicas en `public.sap_import_staging`
 * en lotes con checkpoint (`sap_job_stage_batch`).
 */
export async function stageSapImportJob(
  supabase: SupabaseClient,
  jobId: string,
  userId: string
): Promise<SapImportJobRecord> {
  let job = await getSapImportJobById(supabase, jobId, userId);

  if (job.status === 'staged' || isSapImportJobTerminalSuccess(job.status)) {
    return job;
  }

  try {
    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      ['Subida confirmada en Supabase Storage. Leyendo y validando estructura G985 en servidor...'],
      {
        status: 'staging',
        stage: 'parsing',
        error_message: null,
      }
    );

    const { data: blob, error: downloadErr } = await supabase.storage
      .from(job.storage_bucket)
      .download(job.storage_path);

    if (downloadErr || !blob) {
      throw new BusinessException(
        `No se pudo leer el archivo desde Supabase Storage (${job.storage_path}): ${downloadErr?.message || 'objeto no encontrado'}`
      );
    }

    const arrayBuffer = await blob.arrayBuffer();
    const parsed = await parseSapUploadBuffer(arrayBuffer, job.file_name);

    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      [
        `Estructura validada (${parsed.format.toUpperCase()}) · ${parsed.rowCount} filas leídas · hash ${parsed.hash.slice(0, 12)}…`,
        `Análisis de inconsistencias: ${parsed.conflictCount} series en conflicto · ${parsed.equivalentDuplicateRows} filas duplicadas equivalentes · ${parsed.invalidLengthVariants.length} series con longitud inválida.`,
      ],
      {
        file_hash: parsed.hash,
        file_format: parsed.format,
        total_rows: parsed.rowCount,
        unique_serials: parsed.serials.length,
        conflict_serials_count: parsed.conflictCount,
        equivalent_duplicate_rows: parsed.equivalentDuplicateRows,
        status: 'staging',
        stage: 'analyzing',
      }
    );

    await persistSapG985ImportInconsistencies(supabase, {
      jobId,
      fileName: job.file_name,
      fileHash: parsed.hash,
      conflictVariants: parsed.conflictVariants,
      equivalentDuplicateVariants: parsed.equivalentDuplicateVariants,
      invalidLengthVariants: parsed.invalidLengthVariants,
    });

    const duplicateRows = Math.max(0, parsed.equivalentDuplicateRows);
    const totalBatches = Math.max(1, Math.ceil(parsed.serials.length / SAP_STAGE_BATCH_SIZE));

    const startBatchIndex =
      job.current_batch > 0 && job.current_batch < totalBatches ? job.current_batch : 0;

    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      [
        `Series válidas a procesar: ${parsed.serials.length} (${parsed.conflictCount} series excluidas por conflicto · ${parsed.invalidLengthVariants.length} por longitud inválida).`,
        `Indexando ${parsed.serials.length} series en staging PostgreSQL (${totalBatches} lotes de hasta ${SAP_STAGE_BATCH_SIZE} series)...`,
      ],
      {
        duplicate_rows: duplicateRows,
        total_batches: totalBatches,
        processed_serials_count: parsed.serials.length,
        status: 'staging',
        stage: 'staging',
      }
    );

    for (let batchIdx = startBatchIndex; batchIdx < totalBatches; batchIdx++) {
      const start = batchIdx * SAP_STAGE_BATCH_SIZE;
      const batchSerials = parsed.serials.slice(start, start + SAP_STAGE_BATCH_SIZE);
      const batchMaterials = batchSerials.map((sn) => parsed.materials[sn] || '');
      const batchValuations = batchSerials.map((sn) => parsed.valuations[sn] || '');
      const batchNo = batchIdx + 1;

      let lastErr: string | null = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await rpcInternal<{
          staged_serials?: number;
          status?: string;
        }>(supabase, 'sap_job_stage_batch', {
          p_job_id: jobId,
          p_batch_index: batchNo,
          p_total_batches: totalBatches,
          p_serials: batchSerials,
          p_materials: batchMaterials,
          p_valuations: batchValuations,
        });

        if (!res.error) {
          lastErr = null;
          break;
        }
        lastErr = res.error.message || 'Error en sap_job_stage_batch';
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }

      if (lastErr) {
        throw new BusinessException(
          `Error en lote de staging ${batchNo}/${totalBatches}: ${lastErr}`
        );
      }

      if (batchNo === 1 || batchNo === totalBatches || batchNo % 5 === 0) {
        const stagedSoFar = Math.min(parsed.serials.length, batchNo * SAP_STAGE_BATCH_SIZE);
        job = await appendJobLogs(supabase, jobId, job.log_entries, [
          `Checkpoint staging lote ${batchNo}/${totalBatches} completado (${stagedSoFar}/${parsed.serials.length} series indexadas).`,
        ]);
      }
    }

    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      ['Staging completado al 100%. Listo para cruce set-based en PostgreSQL.'],
      {
        status: 'staged',
        stage: 'staged',
        current_batch: totalBatches,
        staged_serials: parsed.serials.length,
      }
    );

    return job;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error durante la lectura/staging SAP';
    await appendJobLogs(supabase, jobId, job.log_entries, [`ERROR en etapa de staging: ${message}`], {
      status: 'failed',
      stage: 'failed',
      error_message: message,
    }).catch(() => {});
    if (err instanceof BusinessException || err instanceof ValidationException) {
      throw err;
    }
    throw new BusinessException(message);
  }
}

/**
 * Etapa 3: Ejecuta el cruce en cascada set-based (`serial_normalized`, `s2`, `s3`, `s4`)
 * y sincronización transaccional dentro de PostgreSQL (`sap_job_finalize_etl`),
 * eliminando las 2,992 consultas HTTP individuales.
 */
export async function processSapImportJobEtl(
  supabase: SupabaseClient,
  jobId: string,
  userId: string
): Promise<SapImportJobRecord> {
  let job = await getSapImportJobById(supabase, jobId, userId);

  if (isSapImportJobTerminalSuccess(job.status)) {
    return job;
  }

  // Si el job aún no completó staging (p.ej. reintento tras recarga), completar staging primero.
  if (
    job.status === 'uploading' ||
    job.status === 'uploaded' ||
    job.status === 'staging' ||
    job.staged_serials === 0 ||
    (job.unique_serials > 0 && job.staged_serials < job.unique_serials)
  ) {
    job = await stageSapImportJob(supabase, jobId, userId);
  }

  try {
    const startedMs = Date.now();
    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      [
        'Iniciando cruce set-based en PostgreSQL (JOIN indexado por serial_normalized, S2, S3 y S4)...',
      ],
      {
        status: 'matching',
        stage: 'matching',
        error_message: null,
      }
    );

    const finalizeRes = await rpcInternal<{
      job_id?: string;
      upload_id?: string;
      session_id?: string;
      series_matched?: number;
      equipos_matched?: number;
      validados?: number;
      inconsistencias?: number;
      series_unmatched?: number;
      equipos_unmatched?: number;
      conflict_serials_count?: number;
      status?: string;
      time_str?: string;
    }>(supabase, 'sap_job_finalize_etl', {
      p_job_id: jobId,
      p_reset_unmatched: true,
    });

    if (finalizeRes.error || !finalizeRes.data) {
      throw new BusinessException(
        `Fallo en cruce/sincronización set-based: ${finalizeRes.error?.message || 'sin respuesta de sap_job_finalize_etl'}`
      );
    }

    const stats = finalizeRes.data;
    const elapsedMs = Date.now() - startedMs;
    const terminalStatus =
      stats.status === 'completed_with_observations' || (stats.conflict_serials_count ?? 0) > 0
        ? 'completed_with_observations'
        : 'completed';

    job = await getSapImportJobById(supabase, jobId, userId);
    job = await appendJobLogs(
      supabase,
      jobId,
      job.log_entries,
      [
        `Cruce set-based finalizado en ${elapsedMs} ms · ${stats.series_matched ?? 0} series TC validadas · ${stats.validados ?? 0} equipos Validado SAP · ${stats.inconsistencias ?? 0} equipos Pendiente Revisión (3+ materiales).`,
        `Actualización BD completada: ${stats.equipos_unmatched ?? 0} equipos activos Sin Coincidencia (${stats.series_unmatched ?? 0} series) · Sesión #${String(stats.session_id ?? '').slice(0, 8)}.`,
        terminalStatus === 'completed_with_observations'
          ? `Sincronización ETL G985 finalizada con observaciones (${stats.conflict_serials_count ?? job.conflict_serials_count} series en conflicto excluidas del inventario).`
          : 'Sincronización ETL G985 finalizada exitosamente.',
      ],
      {
        status: terminalStatus,
        stage: terminalStatus,
        duration_ms: elapsedMs,
      }
    );

    // MVP-ETL-001: conservar el objeto original en Storage (evidencia / reintentos).
    await appendJobLogs(supabase, jobId, job.log_entries, [
      'Archivo original conservado en Supabase Storage (sin borrado post-ETL).',
    ]).catch(() => {});

    return job;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al ejecutar cruce set-based SAP';
    await appendJobLogs(supabase, jobId, job.log_entries, [`ERROR en cruce/sync: ${message}`], {
      status: 'failed',
      stage: 'failed',
      error_message: message,
    }).catch(() => {});
    if (err instanceof BusinessException || err instanceof ValidationException) {
      throw err;
    }
    throw new BusinessException(message);
  }
}
