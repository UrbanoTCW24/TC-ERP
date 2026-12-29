'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, UploadCloud } from 'lucide-react';
import { Button, notify } from '@/components/ui';
import { erpSoftStat } from '@/lib/design/tokens';
import { apiFetch } from '@/lib/http/apiFetch';
import {
  SAP_G985_STORAGE_MAX_BYTES,
  SAP_G985_STORAGE_MAX_MB,
} from '@/lib/sap/sapUploadLimits';
import { uploadSapFileToStorage } from '@/lib/sap/sapStorageUpload';
import { downloadSapG985InconsistenciesReport } from '@/lib/sap/downloadSapG985InconsistenciesReport';
import {
  clearSapG985UploadResumeHint,
  readSapG985UploadResumeHint,
  writeSapG985UploadResumeHint,
} from '@/lib/sap/sapG985UploadResume';

type JobSnapshot = {
  id: string;
  status: string;
  stage?: string;
  file_name: string;
  file_size: number;
  file_hash: string | null;
  usuario_nombre: string;
  updated_at: string;
  error_message: string | null;
  total_rows?: number;
  unique_serials?: number;
  matched_series_count?: number;
  validados_count?: number;
  unmatched_series_count?: number;
  conflict_serials_count?: number;
  equivalent_duplicate_rows?: number;
  processed_serials_count?: number;
  duration_ms?: number | null;
  current_batch?: number;
  total_batches?: number;
  staged_serials?: number;
};

type Props = {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onLog: (msg: string) => void;
};

const STAGE_LABELS: Array<{ id: string; label: string }> = [
  { id: 'transfer', label: '1. Transferencia' },
  { id: 'validate', label: '2. Validación estructura' },
  { id: 'read', label: '3. Lectura Excel' },
  { id: 'analyze', label: '4. Análisis inconsistencias' },
  { id: 'stage', label: '5. Procesamiento series' },
  { id: 'match', label: '6. Cruce / sincronización' },
  { id: 'publish', label: '7. Publicación' },
];

function isTerminalSuccess(status: string): boolean {
  return status === 'completed' || status === 'completed_with_observations';
}

function stageIndex(job: JobSnapshot | null, tusActive: boolean): number {
  if (!job) return tusActive ? 0 : -1;
  if (job.status === 'uploading') return 0;
  if (job.status === 'uploaded') return 1;
  if (job.stage === 'parsing') return 1;
  if (job.stage === 'analyzing') return 3;
  if (job.status === 'staging' || job.stage === 'staging') return 4;
  if (job.status === 'staged') return 4;
  if (job.status === 'matching' || job.status === 'syncing') return 5;
  if (isTerminalSuccess(job.status)) return 6;
  if (job.status === 'failed') return -1;
  return tusActive ? 0 : 2;
}

function visibleStatus(status: string | undefined): string {
  if (!status) return 'CARGANDO';
  if (status === 'uploading') return 'CARGANDO';
  if (status === 'uploaded' || status === 'staging') return 'VALIDANDO';
  if (status === 'staged' || status === 'matching' || status === 'syncing') return 'PROCESANDO';
  if (status === 'completed') return 'COMPLETADO';
  if (status === 'completed_with_observations') return 'COMPLETADO CON OBSERVACIONES';
  if (status === 'failed') return 'ERROR';
  return status.toUpperCase();
}

function notifyG985UploadError(message: string): void {
  notify.error(message, {
    literalError: true,
    title: 'Importación G985',
    description: message,
  });
}

export function SapG985DirectUploadPanel({ fileInputRef, onLog }: Props) {
  const [busy, setBusy] = useState(false);
  const [tusProgress, setTusProgress] = useState(0);
  const [tusActive, setTusActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [resumeHint, setResumeHint] = useState<string | null>(null);
  const onLogRef = useRef(onLog);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    onLogRef.current = onLog;
  }, [onLog]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hint = readSapG985UploadResumeHint();
      const res = await apiFetch(
        hint?.jobId ? `/api/sap/import-jobs/${hint.jobId}` : '/api/sap/import-jobs/active'
      );
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        job?: JobSnapshot | null;
      };
      if (cancelled || !res.ok || !json.success || !json.job) return;
      setJob(json.job);
      if (json.job.status === 'uploading') {
        setResumeHint(
          `Transferencia pendiente de ${json.job.file_name}. Vuelva a seleccionar el mismo archivo para reanudar o confirmar si ya está en Storage.`
        );
        onLogRef.current(`Estado recuperado: job ${json.job.id.slice(0, 8)} en ${json.job.status}`);
      } else if (json.job.status === 'uploaded') {
        onLogRef.current(`Estado recuperado: ${json.job.file_name} registrado como UPLOADED`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stopPoll = () => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const startPoll = (jobId: string) => {
    stopPoll();
    pollRef.current = window.setInterval(() => {
      void (async () => {
        const res = await apiFetch(`/api/sap/import-jobs/${jobId}`);
        const json = (await res.json().catch(() => ({}))) as { success?: boolean; job?: JobSnapshot };
        if (res.ok && json.success && json.job) setJob(json.job);
      })();
    }, 800);
  };

  useEffect(() => () => stopPoll(), []);

  const confirmUpload = async (jobId: string) => {
    const confirmRes = await apiFetch(`/api/sap/import-jobs/${jobId}/confirm-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      content_validated?: boolean;
      job?: JobSnapshot;
      serials?: unknown;
    };
    if (!confirmRes.ok || !confirmJson.success || !confirmJson.job) {
      throw new Error(confirmJson.error || `No se pudo confirmar la transferencia (HTTP ${confirmRes.status})`);
    }
    if (confirmJson.content_validated === true) {
      throw new Error('La confirmación G1 no debe marcar contenido como validado.');
    }
    if (confirmJson.serials !== undefined) {
      throw new Error('La confirmación G1 no debe devolver series al navegador.');
    }
    setJob(confirmJson.job);
    clearSapG985UploadResumeHint();
    onLog('Transferencia registrada (UPLOADED). Iniciando ETL en servidor…');
    return confirmJson.job;
  };

  const runProcessEtl = async (jobId: string) => {
    startPoll(jobId);
    try {
      const processRes = await apiFetch(`/api/sap/import-jobs/${jobId}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const processJson = (await processRes.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        serials?: unknown;
        job?: JobSnapshot;
      };
      if (processJson.serials !== undefined) {
        throw new Error('El ETL no debe devolver series al navegador.');
      }
      if (!processRes.ok || !processJson.success || !processJson.job) {
        throw new Error(processJson.error || `ETL falló (HTTP ${processRes.status})`);
      }
      if (!isTerminalSuccess(processJson.job.status)) {
        throw new Error(`ETL terminó en estado ${processJson.job.status}`);
      }
      setJob(processJson.job);
      const conflicts = processJson.job.conflict_serials_count ?? 0;
      onLog(
        `ETL ${visibleStatus(processJson.job.status)} · filas ${processJson.job.total_rows ?? '—'} · series ${processJson.job.unique_serials ?? '—'} · conflictos ${conflicts} · matches ${processJson.job.matched_series_count ?? '—'}`
      );
    } finally {
      stopPoll();
    }
  };

  const handleProcessUploaded = async () => {
    if (!job?.id || job.status !== 'uploaded') return;
    setErrorMsg(null);
    setBusy(true);
    try {
      onLog(`Procesar archivo G985 · job ${job.id.slice(0, 8)}…`);
      await runProcessEtl(job.id);
      notify.success('Importación G985 procesada en servidor (sin cruce en el navegador).');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al procesar el archivo';
      setErrorMsg(message);
      onLog(`ERROR: ${message}`);
      notifyG985UploadError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setBusy(true);
    setTusProgress(0);
    setTusActive(true);
    const sizeMb = file.size / 1024 / 1024;
    onLog(`Archivo seleccionado: ${file.name} (${sizeMb.toFixed(2)} MB)`);

    try {
      if (!file.name.toLowerCase().endsWith('.xlsx')) {
        throw new Error('El flujo G985 v1 acepta únicamente archivos .xlsx.');
      }
      if (file.size > SAP_G985_STORAGE_MAX_BYTES) {
        throw new Error(`Archivo demasiado grande. Máximo ${SAP_G985_STORAGE_MAX_MB} MB.`);
      }

      let jobId = job?.status === 'uploading' ? job.id : '';
      let upload: { bucket: string; path: string; token: string; signedUrl?: string } | null = null;
      let skipTus = false;

      if (jobId && job && job.file_name === file.name && job.file_size === file.size) {
        onLog(`Reanudando transferencia del job ${jobId.slice(0, 8)}…`);
        const resumeRes = await apiFetch(`/api/sap/import-jobs/${jobId}/resume-upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const resumeJson = (await resumeRes.json().catch(() => ({}))) as {
          success?: boolean;
          error?: string;
          transfer_complete?: boolean;
          message?: string;
          job?: { id: string };
          upload?: { bucket: string; path: string; token: string; signedUrl?: string } | null;
        };
        if (!resumeRes.ok || !resumeJson.success || !resumeJson.job?.id) {
          throw new Error(resumeJson.error || 'No se pudo reautorizar la subida.');
        }
        jobId = resumeJson.job.id;
        if (resumeJson.transfer_complete) {
          skipTus = true;
          onLog(resumeJson.message || 'Archivo ya presente en Storage. Omitiendo TUS…');
          setTusProgress(100);
        } else if (resumeJson.upload) {
          upload = resumeJson.upload;
        } else {
          throw new Error('Respuesta de reanudación incompleta: falta autorización TUS.');
        }
      } else {
        const prepRes = await apiFetch('/api/sap/import-jobs/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
        });
        const prepJson = (await prepRes.json().catch(() => ({}))) as {
          success?: boolean;
          error?: string;
          job?: { id: string };
          upload?: { bucket: string; path: string; token: string; signedUrl?: string };
        };
        if (!prepRes.ok || !prepJson.success || !prepJson.job?.id || !prepJson.upload) {
          throw new Error(prepJson.error || `No se pudo preparar Storage (HTTP ${prepRes.status})`);
        }
        jobId = prepJson.job.id;
        upload = prepJson.upload;
      }

      writeSapG985UploadResumeHint({
        jobId,
        fileName: file.name,
        fileSize: file.size,
        updatedAt: new Date().toISOString(),
      });

      if (!skipTus) {
        if (!upload) {
          throw new Error('No se recibió autorización de Storage.');
        }
        onLog('Cargando XLSX directo a Supabase Storage (TUS)…');
        await uploadSapFileToStorage({
          file,
          bucket: upload.bucket,
          path: upload.path,
          token: upload.token,
          signedUrl: upload.signedUrl,
          allowUpsert: false,
          onProgress: (p) => setTusProgress(p.percentage),
        });
        setTusProgress(100);
      }

      setTusActive(false);
      onLog('Transferencia completa. Confirmando metadatos en servidor…');
      const uploaded = await confirmUpload(jobId);
      await runProcessEtl(uploaded.id);
      notify.success('Importación G985 procesada en servidor (sin cruce en el navegador).');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al transferir el archivo';
      setErrorMsg(message);
      onLog(`ERROR: ${message}`);
      notifyG985UploadError(message);
    } finally {
      setBusy(false);
      setTusActive(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownload = async () => {
    if (!job?.id) return;
    try {
      await downloadSapG985InconsistenciesReport(job.id);
    } catch (err: unknown) {
      notifyG985UploadError(err instanceof Error ? err.message : 'No se pudo descargar el reporte');
    }
  };

  const currentStage = stageIndex(job, tusActive);
  const batchPct =
    job && (job.total_batches ?? 0) > 0 && (job.status === 'staging' || job.stage === 'staging')
      ? Math.round(((job.current_batch ?? 0) / (job.total_batches ?? 1)) * 100)
      : null;

  return (
    <>
      <input
        type="file"
        accept=".xlsx"
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileSelect}
      />
      {busy ? (
        <div className="flex flex-col items-center justify-center space-y-6 w-full">
          <Loader2 className="w-10 h-10 text-[var(--accent)] animate-spin" />
          <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest">
            {visibleStatus(job?.status)}
          </p>
          <ol className="w-full max-w-sm text-left space-y-1">
            {STAGE_LABELS.map((stage, idx) => (
              <li
                key={stage.id}
                className={`text-[10px] font-black uppercase tracking-widest ${
                  idx === currentStage
                    ? 'text-[var(--accent)]'
                    : idx < currentStage
                      ? 'text-[var(--success)]'
                      : 'text-[var(--muted)]'
                }`}
              >
                {stage.label}
              </li>
            ))}
          </ol>
          {tusActive ? (
            <div className="w-full max-w-sm">
              <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-2">
                Transferencia {tusProgress}%
              </p>
              <div className="h-2 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all"
                  style={{ width: `${tusProgress}%` }}
                />
              </div>
            </div>
          ) : batchPct != null ? (
            <div className="w-full max-w-sm">
              <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-2">
                Staging lote {job?.current_batch ?? 0}/{job?.total_batches ?? 0} · {batchPct}%
              </p>
              <div className="h-2 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all"
                  style={{ width: `${batchPct}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="text-[10px] font-bold text-[var(--muted)] uppercase tracking-widest">
              Procesando en servidor (sin porcentaje estimado)
            </p>
          )}
        </div>
      ) : (
        <>
          <UploadCloud className="w-16 h-16 text-[var(--muted)]/40 mb-4" />
          <h3 className="text-xl font-black text-[var(--heading)] uppercase tracking-tight mb-2">
            Cargar Archivo G985
          </h3>
          <p className="text-sm font-bold text-[var(--muted)] max-w-sm mb-8">
            El Excel se transfiere directo a Storage. Vercel solo autoriza y confirma metadatos.
          </p>
          <Button
            onClick={() => fileInputRef.current?.click()}
            className="bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-xl font-black uppercase text-xs tracking-widest px-8 py-6"
          >
            Seleccionar Excel G985
          </Button>
        </>
      )}

      {resumeHint && (
        <div className={`mt-8 flex items-center gap-2 px-4 py-2 rounded-xl text-left ${erpSoftStat.warning}`}>
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="text-xs font-bold">{resumeHint}</span>
        </div>
      )}

      {job && isTerminalSuccess(job.status) && (
        <div className="mt-8 w-full max-w-lg space-y-4">
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl ${
              job.status === 'completed_with_observations' ? erpSoftStat.warning : erpSoftStat.success
            }`}
          >
            <CheckCircle2 className="w-5 h-5" />
            <span className="text-xs font-black uppercase tracking-widest">
              {visibleStatus(job.status)} · {job.file_name}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-left">
            {[
              ['Filas', job.total_rows],
              ['Series válidas', job.unique_serials],
              ['Duplicados equiv.', job.equivalent_duplicate_rows],
              ['Series conflicto', job.conflict_serials_count],
              ['Procesadas', job.processed_serials_count ?? job.unique_serials],
              ['Encontradas TC', job.matched_series_count],
              ['No encontradas', job.unmatched_series_count],
              ['Equipos validados', job.validados_count],
              ['Tiempo ms', job.duration_ms],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-[var(--surface-hover)] px-3 py-2">
                <p className="text-[9px] font-black uppercase tracking-widest text-[var(--muted)]">{label}</p>
                <p className="text-sm font-black text-[var(--heading)]">{value ?? '—'}</p>
              </div>
            ))}
          </div>
          <Button
            type="button"
            onClick={() => void handleDownload()}
            className="w-full rounded-xl font-black uppercase text-xs tracking-widest py-4"
          >
            <Download className="w-4 h-4 mr-2" />
            Descargar reporte de inconsistencias SAP
          </Button>
        </div>
      )}
      {job?.status === 'uploaded' && !busy && (
        <div className="mt-8 flex flex-col items-center gap-3 w-full max-w-sm">
          <div className={`flex items-center gap-2 px-4 py-2 rounded-xl w-full ${erpSoftStat.warning}`}>
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="text-xs font-black uppercase tracking-widest">
              UPLOADED · {job.file_name}
            </span>
          </div>
          <Button
            type="button"
            onClick={() => void handleProcessUploaded()}
            className="w-full bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-xl font-black uppercase text-xs tracking-widest py-5"
          >
            Procesar archivo G985
          </Button>
        </div>
      )}

      {errorMsg && (
        <div className={`mt-8 flex items-center gap-2 px-4 py-2 rounded-xl text-left ${erpSoftStat.danger}`}>
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="text-xs font-bold">{errorMsg}</span>
        </div>
      )}
    </>
  );
}
