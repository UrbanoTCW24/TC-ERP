'use client';

import React, { useState, useRef, useCallback } from 'react';
import { 
  Database, UploadCloud, Activity, LayoutDashboard, History, Settings, FileSpreadsheet, 
  Search, ArrowRightLeft, FileWarning, CheckCircle2, AlertTriangle, Loader2, Warehouse, Download
} from 'lucide-react';
import { Card, Button, Badge, DataTable, TablePagination, type DataTableColumn, notify } from '@/components/ui';
import { erpTab, erpSoftStat, erpInputClass } from '@/lib/design/tokens';
import { apiFetch } from '@/lib/http/apiFetch';
import { useQuery } from '@tanstack/react-query';
import { SapIntegracionErrorBoundary } from './SapIntegracionErrorBoundary';
import {
  SAP_PARSE_UPLOAD_DIRECT_MAX_BYTES,
  SAP_PARSE_UPLOAD_DIRECT_MAX_MB,
  SAP_PARSE_UPLOAD_MAX_BYTES,
  SAP_PARSE_UPLOAD_MAX_MB,
} from '@/lib/sap/sapUploadLimits';
import { uploadSapFileToStorage } from '@/lib/sap/sapStorageUpload';
import {
  type OsInventoryModules,
} from '@/lib/sap/osInventoryModules';
import { OsCapacityInstalledPanel } from './_components/OsCapacityInstalledPanel';
import { SapG985DirectUploadPanel } from './_components/SapG985DirectUploadPanel';
import { isSapG985ImportV1PublicEnabled } from '@/lib/sap/sapG985ImportFlag';
import { SapStatusDetailPanel } from './_components/SapStatusDetailPanel';
import {
  pctOfActivas,
  SAP_DASHBOARD_STATES,
} from '@/lib/sap/sapDashboardStates';
import { downloadSapUnmatchedExcel } from '@/lib/sap/downloadSapUnmatchedExport';
import { downloadSapG985InconsistenciesReport } from '@/lib/sap/downloadSapG985InconsistenciesReport';
import { downloadSapEnPlantaSeriesExcel } from '@/lib/sap/downloadSapEnPlantaSeriesExport';
import type { SapValidationState } from '@/modules/sap-integration/domain/sap-validation-status';
import { DEFAULT_PAGE_SIZE, useClientPagination } from '@/hooks/useClientPagination';

// Referencia estable para la query mientras no hay datos.
const EMPTY_SAP_HISTORY: any[] = [];
const SAP_HISTORY_PAGE_SIZE = DEFAULT_PAGE_SIZE; // 25

// Columnas del historial de validaciones SAP (C3: tabla virtualizada).
const SAP_HISTORY_COLUMNS: DataTableColumn<any>[] = [
  { id: 'fecha', header: 'Fecha', cell: (h) => new Date(h.fecha).toLocaleString() },
  { id: 'archivo', header: 'Archivo', cell: (h) => h.archivo },
  { id: 'usuario', header: 'Usuario', cell: (h) => h.usuario },
  { id: 'registros', header: 'Filas Leídas', align: 'right', cell: (h) => h.registros },
  {
    id: 'encontrados',
    header: 'Validados',
    align: 'right',
    cellClassName: 'text-[var(--success)]',
    cell: (h) => h.encontrados,
  },
  {
    id: 'sin_coincidencia',
    header: 'Sin coincidencia',
    align: 'right',
    cellClassName: 'text-[var(--danger)]',
    cell: (h) => h.no_encontrados ?? 0,
  },
  {
    id: 'inconsistencias',
    header: 'Inconsist.',
    align: 'right',
    cellClassName: 'text-[var(--warning)]',
    cell: (h) => h.inconsistencias ?? 0,
  },
  {
    id: 'estado',
    header: 'Estado',
    align: 'center',
    cell: (h) => (
      <Badge className="bg-[var(--success)]/15 text-[var(--success)] border-none uppercase text-[9px] font-black tracking-widest">
        {h.estado}
      </Badge>
    ),
  },
];

type UploadStatus = 'idle' | 'parsing' | 'hashing' | 'fetching' | 'matching' | 'syncing' | 'done' | 'error';

type SapDashboardKpis = Record<string, number>;

type SapLastUpload = {
  archivo: string;
  fecha: string;
  usuario: string;
  estado: string;
  registros: number;
  encontrados: number;
  tiempo_proceso?: string | null;
};

type SapDashboardPayload = {
  success?: boolean;
  kpis?: SapDashboardKpis;
  lastUpload?: SapLastUpload | null;
  osModules?: OsInventoryModules | null;
  pctDenominator?: number;
  enPlanta?: number;
};

const yieldUi = () => new Promise<void>((r) => setTimeout(r, 0));

async function apiFetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await apiFetch(url, { ...init, signal: controller.signal });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      if (res.status === 429) {
        throw new Error('Demasiadas solicitudes. Espere 10–20 s y vuelva a cargar el archivo.');
      }
      if (res.status === 401) {
        throw new Error('Sesión expirada durante la carga. Vuelva a iniciar sesión e intente de nuevo.');
      }
      const corr =
        typeof data.correlationId === 'string' && data.correlationId
          ? ` (ref: ${data.correlationId})`
          : res.headers.get('x-correlation-id')
            ? ` (ref: ${res.headers.get('x-correlation-id')})`
            : '';
      const issueHint =
        Array.isArray(data.issues) && data.issues.length > 0
          ? ` (${(data.issues as Array<{ path?: string; message?: string }>)
              .slice(0, 3)
              .map((x) => `${x.path || '?'}: ${x.message || ''}`)
              .join('; ')})`
          : '';
      const msg =
        String(data.message || data.error || `Error HTTP ${res.status}`) + issueHint + corr;
      throw new Error(msg);
    }
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). Reintente; si el Excel es muy grande, exporte a CSV o divídalo.`
      );
    }
    if (err instanceof Error && /abort/i.test(err.message)) {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). Reintente; si el Excel es muy grande, exporte a CSV o divídalo.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

type SapParseUploadResponse = {
  success: boolean;
  error?: string;
  hash?: string;
  format?: 'csv' | 'xlsx';
  totalRows?: number;
  serialCount?: number;
  serials?: string[];
  materials?: Record<string, string>;
  valuations?: Record<string, string>;
};

function describeSapParseHttpError(status: number): string {
  if (status === 413) {
    return (
      `El servidor rechazó el cuerpo de la petición (HTTP 413). En Vercel el límite de subida directa es ~${SAP_PARSE_UPLOAD_DIRECT_MAX_MB} MB; ` +
      'archivos mayores deben cargarse vía Supabase Storage (actualice la app si sigue viendo este error).'
    );
  }
  return `Error al leer archivo (HTTP ${status})`;
}

async function parseSapUploadViaApi(
  file: File,
  logProcess: (msg: string) => void
): Promise<SapParseUploadResponse> {
  const useStorage = file.size > SAP_PARSE_UPLOAD_DIRECT_MAX_BYTES;

  if (useStorage) {
    logProcess(
      `Archivo > ${SAP_PARSE_UPLOAD_DIRECT_MAX_MB} MB: la API de Vercel no acepta el Excel completo en el body. Subiendo a Supabase Storage…`
    );
    const prepRes = await apiFetch('/api/sap/import-jobs/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
    });
    const prepJson = (await prepRes.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      job?: { id: string };
      upload?: { bucket: string; path: string; token: string; signedUrl: string };
    };
    if (!prepRes.ok || !prepJson.success || !prepJson.job?.id || !prepJson.upload) {
      throw new Error(prepJson.error || `No se pudo preparar Storage (HTTP ${prepRes.status})`);
    }

    await uploadSapFileToStorage({
      file,
      bucket: prepJson.upload.bucket,
      path: prepJson.upload.path,
      token: prepJson.upload.token,
      signedUrl: prepJson.upload.signedUrl,
      onProgress: (p) => {
        if (p.percentage >= 100) {
          logProcess(`Supabase Storage: carga completa (${p.mode})`);
        }
      },
    });

    logProcess('Validando estructura G985 en servidor (desde Storage)…');
    const parseRes = await apiFetch('/api/sap/parse-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: prepJson.job.id }),
    });
    const parseJson = (await parseRes.json().catch(() => ({}))) as SapParseUploadResponse;
    if (!parseRes.ok || !parseJson.success) {
      throw new Error(parseJson.error || describeSapParseHttpError(parseRes.status));
    }
    return parseJson;
  }

  logProcess('Subiendo y validando en servidor (Excel G985 no se procesa en el navegador)…');
  const form = new FormData();
  form.append('file', file);
  const parseRes = await apiFetch('/api/sap/parse-upload', {
    method: 'POST',
    body: form,
  });
  const parseJson = (await parseRes.json().catch(() => ({}))) as SapParseUploadResponse;
  if (!parseRes.ok || !parseJson.success) {
    throw new Error(parseJson.error || describeSapParseHttpError(parseRes.status));
  }
  return parseJson;
}

async function runSapMatchingPipeline(
  file: File,
  parsed: {
    hash: string;
    format: string;
    totalRows: number;
    serials: string[];
    materials: Record<string, string>;
    valuations: Record<string, string>;
  },
  logProcess: (msg: string) => void,
  setUploadStatus: (s: UploadStatus) => void,
  _setErrorMsg: (msg: string | null) => void
) {
  logProcess(`Estructura validada (${parsed.format.toUpperCase()}). Filas con serie: ${parsed.totalRows}`);

  setUploadStatus('matching');
  await yieldUi();

  const serials = parsed.serials;
  const materials = parsed.materials;
  const valuations = parsed.valuations;

  logProcess(`Series únicas SAP: ${serials.length} (de ${parsed.totalRows} filas)`);
  if (serials.length > 40_000) {
    logProcess('Aviso: archivo muy grande (>40k series). El cruce puede tardar varios minutos.');
  }
  logProcess('Cruce por lotes (solo coincidencias → bajo egress)...');

  // Lotes más chicos: menos riesgo de timeout / body grande por request.
  const BATCH = serials.length > 80_000 ? 600 : 800;
  const MATCH_CHECKPOINT_KEY = `sap-g985-match:${parsed.hash}`;
  type MatchRow = {
    id: string;
    serial_number: string;
    service_order_id: string;
    material: string | null;
    valuation: string | null;
  };
  const allMatches: MatchRow[] = [];
  let totalQueries = 0;
  let totalElapsed = 0;
  const totalBatches = Math.ceil(serials.length / BATCH);
  const batchTimeoutMs = serials.length > 50_000 ? 180_000 : 120_000;
  let startOffset = 0;

  try {
    const raw = sessionStorage.getItem(MATCH_CHECKPOINT_KEY);
    if (raw) {
      const ck = JSON.parse(raw) as {
        hash?: string;
        nextOffset?: number;
        allMatches?: MatchRow[];
        totalQueries?: number;
        totalElapsed?: number;
      };
      if (
        ck.hash === parsed.hash &&
        typeof ck.nextOffset === 'number' &&
        ck.nextOffset > 0 &&
        ck.nextOffset < serials.length &&
        Array.isArray(ck.allMatches)
      ) {
        allMatches.push(...ck.allMatches);
        totalQueries = ck.totalQueries ?? 0;
        totalElapsed = ck.totalElapsed ?? 0;
        startOffset = ck.nextOffset;
        logProcess(
          `↻ Reanudando desde lote ${Math.floor(startOffset / BATCH) + 1}/${totalBatches} · ${allMatches.length} coincidencias ya guardadas`,
        );
      }
    }
  } catch {
    /* checkpoint inválido */
  }

  for (let i = startOffset; i < serials.length; i += BATCH) {
    const chunk = serials.slice(i, i + BATCH);
    const batchMaterials: Record<string, string> = {};
    const batchValuations: Record<string, string> = {};
    for (const sn of chunk) {
      if (materials[sn]) batchMaterials[sn] = materials[sn];
      if (valuations[sn]) batchValuations[sn] = valuations[sn];
    }
    const batchNo = Math.floor(i / BATCH) + 1;
    logProcess(`Lote ${batchNo}/${totalBatches}: ${chunk.length} series...`);
    await yieldUi();

      let data: Record<string, unknown> | null = null;
    let lastErr: unknown = null;
    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        data = await apiFetchJsonWithTimeout(
          '/api/sap/match-batch',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serials: chunk,
              materials: batchMaterials,
              valuations: batchValuations,
            }),
          },
          batchTimeoutMs,
        );
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts) {
          const waitMs = Math.min(30_000, 1_500 * 2 ** (attempt - 1));
          logProcess(
            `  ↻ Reintento lote ${batchNo} (${attempt}/${maxAttempts - 1}) en ${Math.round(waitMs / 1000)}s…`,
          );
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
    }
    if (lastErr || !data) {
      try {
        sessionStorage.setItem(
          MATCH_CHECKPOINT_KEY,
          JSON.stringify({
            hash: parsed.hash,
            nextOffset: i,
            allMatches,
            totalQueries,
            totalElapsed,
            savedAt: Date.now(),
          }),
        );
        logProcess(
          `Progreso guardado (lote ${batchNo}). Vuelva a cargar el mismo archivo para continuar desde aquí.`,
        );
      } catch {
        /* storage lleno */
      }
      throw lastErr instanceof Error ? lastErr : new Error('Error en lote de cruce');
    }

    if (!data.success) {
      throw new Error(String(data.error || 'Error en lote de cruce'));
    }
    const matches = (data.matches || []) as MatchRow[];
    allMatches.push(...matches);
    const stats = (data.stats || {}) as { queries?: number; elapsedMs?: number; matches?: number };
    totalQueries += stats.queries || 0;
    totalElapsed += stats.elapsedMs || 0;
    logProcess(`  → ${stats.matches ?? matches.length} coincidencias (queries: ${stats.queries || 0})`);

    try {
      sessionStorage.setItem(
        MATCH_CHECKPOINT_KEY,
        JSON.stringify({
          hash: parsed.hash,
          nextOffset: i + BATCH,
          allMatches,
          totalQueries,
          totalElapsed,
          savedAt: Date.now(),
        }),
      );
    } catch {
      /* storage lleno */
    }
  }

  try {
    sessionStorage.removeItem(MATCH_CHECKPOINT_KEY);
  } catch {
    /* ignore */
  }

  // Agregar por equipo (solo matches)
  const seriesByEquipo = new Map<string, MatchRow[]>();
  const matchedById = new Map<string, MatchRow>();
  for (const m of allMatches) {
    matchedById.set(m.id, m);
    if (!seriesByEquipo.has(m.service_order_id)) seriesByEquipo.set(m.service_order_id, []);
    seriesByEquipo.get(m.service_order_id)!.push(m);
  }

  let validados = 0;
  let inconsistencias = 0;
  const matchedEquipos: { id: string; sap_integration_status: string }[] = [];
  const matchedSeries = Array.from(matchedById.values()).map((m) => ({
    id: m.id,
    material: m.material,
    valuation: m.valuation,
  }));
  const validationDetails: Record<string, unknown>[] = [];
  const auditCap = 5_000;

  for (const [equipoId, eqMatches] of seriesByEquipo) {
    const materialsFound = new Set(
      eqMatches.map((m) => m.material).filter((x): x is string => Boolean(x))
    );
    let status = 'Validado SAP';
    if (materialsFound.size > 2) {
      status = 'Pendiente Revisión';
      inconsistencias++;
    } else {
      validados++;
    }
    matchedEquipos.push({ id: equipoId, sap_integration_status: status });

    if (validationDetails.length < auditCap) {
      eqMatches.forEach((m, idx) => {
        if (validationDetails.length >= auditCap) return;
        validationDetails.push({
          equipo_id: equipoId,
          tipo_serie: `S${idx + 1}`,
          serie: m.serial_number,
          material: m.material,
          lote: m.valuation,
          valoracion: m.valuation,
          coincidencia: true,
        });
      });
    }
  }

  const seriesMatchRows = allMatches.length;
  logProcess(
    `Resumen cruce: ${seriesMatchRows} filas SAP↔TC (${matchedSeries.length} series TC únicas) · ${validados} equipos Validado SAP · ${inconsistencias} equipos Pendiente Revisión (3+ materiales) · queries=${totalQueries} · ${totalElapsed}ms`
  );
  if (matchedSeries.length > validationDetails.length) {
    logProcess(
      `Detalle auditoría: ${validationDetails.length} de ${matchedSeries.length} (tope 5k; estados se aplican a todas).`
    );
  }

  if (matchedSeries.length > 3_000 && validationDetails.length > 0) {
    validationDetails.length = 0;
    logProcess('Detalle auditoría omitido (archivo grande) para reducir tamaño del sync.');
  }

  setUploadStatus('syncing');
  logProcess('Sincronizando (solo matches + reset set-based en BD)...');
  await yieldUi();

  const syncData = await apiFetchJsonWithTimeout(
    '/api/sap/sync-matches',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileInfo: { name: file.name, hash: parsed.hash, totalRows: parsed.totalRows, user: 'Usuario Activo' },
        results: {
          encontrados: validados,
          noEncontrados: 0,
          inconsistencias,
          timeStr: `${Math.max(1, Math.round(totalElapsed / 1000))} s`,
        },
        matchedSeries,
        matchedEquipos,
        validationDetails,
        resetUnmatched: true,
      }),
    },
    240_000
  );

  if (!syncData.success) {
    throw new Error(String(syncData.error || 'Error al sincronizar'));
  }

  if (syncData.mode === 'legacy') {
    logProcess('Aviso: sync legacy. Para G985 grandes aplique migración 184 en Supabase.');
  } else if (syncData.mode === 'chunked') {
    logProcess('Sync por lotes (chunked) — apto para G985 grandes.');
  }
  if (syncData.stats && typeof syncData.stats === 'object') {
    const st = syncData.stats as Record<string, number>;
    logProcess(
      `BD: ${st.seriesMatched} series OK · ${st.seriesUnmatched} sin match · ${st.equiposMatched} equipos OK · ${st.equiposUnmatched} sin match`
    );
  }
  logProcess(`Sincronización exitosa (${String(syncData.mode || 'ok')}).`);
  setUploadStatus('done');
}

export default function IntegracionSapPageRoot() {
  return (
    <SapIntegracionErrorBoundary>
      <IntegracionSapPage />
    </SapIntegracionErrorBoundary>
  );
}

type SapTab = 'dashboard' | 'cargar' | 'historial' | 'consulta' | 'detalle' | 'config';

function IntegracionSapPage() {
  const [activeTab, setActiveTab] = useState<SapTab>('dashboard');
  const [detailSapStatus, setDetailSapStatus] = useState<SapValidationState | null>(null);

  const [uploadStatus, setUploadStatus] = useState<'idle' | 'parsing' | 'hashing' | 'fetching' | 'matching' | 'syncing' | 'done' | 'error'>('idle');
  const [progressLog, setProgressLog] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // C6: dashboard e historial SAP vía TanStack Query (cachea y deja de
  // re-consultar en cada cambio de pestaña dentro de la ventana de staleTime).
  const dashboardQuery = useQuery({
    queryKey: ['sap-dashboard', 'v10-en-planta-kpis'],
    queryFn: async () => {
      const data = await apiFetchJsonWithTimeout('/api/sap/dashboard', {}, 45_000);
      if (!data.success) throw new Error(String(data.error || 'Error al cargar dashboard SAP'));
      return data;
    },
    enabled: activeTab === 'dashboard' || activeTab === 'detalle',
    retry: 1,
    staleTime: 60_000,
  });
  const dashboardData = (dashboardQuery.data ?? null) as SapDashboardPayload | null;
  const isLoadingDashboard = dashboardQuery.isLoading;

  const [exportingUnmatched, setExportingUnmatched] = useState(false);
  const [exportingEnPlanta, setExportingEnPlanta] = useState(false);

  const openStatusDetail = (status: SapValidationState) => {
    setDetailSapStatus(status);
    setActiveTab('detalle');
  };

  const handleExportUnmatched = async () => {
    setExportingUnmatched(true);
    try {
      await downloadSapUnmatchedExcel();
      notify.success('Excel de Sin Coincidencia descargado');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Error al exportar');
    } finally {
      setExportingUnmatched(false);
    }
  };

  const handleCopyEnPlantaEtl = async () => {
    const cmd = 'npm run export:sap:en-planta';
    try {
      await navigator.clipboard.writeText(cmd);
      notify.success('Comando ETL copiado', {
        description:
          'En PowerShell: cd web → pegue el comando. CSV en web/dist/ (~80k OS, sin timeout del navegador). Ver docs/export-sap-en-planta.md',
        duration: 14_000,
      });
    } catch {
      notify.info('ETL local (recomendado)', {
        description: `PowerShell en carpeta web: ${cmd} → dist/SAP_EN_PLANTA_*.csv`,
        duration: 14_000,
      });
    }
  };

  const handleExportEnPlantaSeries = async () => {
    setExportingEnPlanta(true);
    try {
      notify.warning('Descarga web limitada', {
        description: 'Para ~80k OS use ETL: npm run export:sap:en-planta (botón ETL).',
        duration: 8_000,
      });
      await downloadSapEnPlantaSeriesExcel();
      notify.success('Excel En planta descargado');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Error al exportar En planta');
    } finally {
      setExportingEnPlanta(false);
    }
  };

  const historyQuery = useQuery({
    queryKey: ['sap-history'],
    queryFn: async () => {
      const data = await apiFetchJsonWithTimeout('/api/sap/history?limit=100', {}, 45_000);
      if (!data.success) throw new Error(String(data.error || 'Error al cargar historial SAP'));
      return (data.data ?? []) as any[];
    },
    enabled: activeTab === 'historial',
    retry: 1,
    staleTime: 30_000,
  });
  const historyData = historyQuery.data ?? EMPTY_SAP_HISTORY;
  const historyPagination = useClientPagination(historyData, SAP_HISTORY_PAGE_SIZE, [
    historyData.length,
    activeTab,
  ]);
  const isLoadingHistory = historyQuery.isLoading;

  const [queryInput, setQueryInput] = useState('');
  const [queryResult, setQueryResult] = useState<any>(null);
  const [isQuerying, setIsQuerying] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryInput.trim()) return;
    
    setIsQuerying(true);
    setQueryError(null);
    setQueryResult(null);

    try {
      const res = await apiFetch(`/api/sap/query?sn=${encodeURIComponent(queryInput.trim())}`);
      const data = await res.json();
      if (data.success) {
        setQueryResult(data.data);
      } else {
        setQueryError(data.error);
      }
    } catch (err: any) {
      setQueryError("Error de conexión al consultar serie");
    } finally {
      setIsQuerying(false);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const logProcess = useCallback((msg: string) => {
    setProgressLog((prev) => {
      const next = [...prev, `${new Date().toLocaleTimeString()} - ${msg}`];
      return next.length > 400 ? next.slice(-400) : next;
    });
  }, []);
  const sapG985V1 = isSapG985ImportV1PublicEnabled();
  const g985JobsQuery = useQuery({
    queryKey: ['sap-g985-jobs'],
    queryFn: async () => {
      const res = await apiFetch('/api/sap/import-jobs?limit=50');
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        data?: Array<Record<string, unknown>>;
        error?: string;
      };
      if (!res.ok || !data.success) throw new Error(String(data.error || 'Error al cargar jobs G985'));
      return data.data ?? [];
    },
    enabled: activeTab === 'historial' && sapG985V1,
    retry: 1,
    staleTime: 30_000,
  });

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadStatus('parsing');
    setProgressLog([]);
    setErrorMsg(null);
    const sizeMb = file.size / 1024 / 1024;
    logProcess(`Archivo seleccionado: ${file.name} (${sizeMb.toFixed(2)} MB)`);
    if (file.size > SAP_PARSE_UPLOAD_MAX_BYTES) {
      const msg = `Archivo demasiado grande (${sizeMb.toFixed(1)} MB). Máximo ${SAP_PARSE_UPLOAD_MAX_MB} MB. Exporte a CSV desde SAP o divida el Excel.`;
      setErrorMsg(msg);
      setUploadStatus('idle');
      notify.error(msg);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (sizeMb > 20) {
      logProcess('Aviso: archivo >20 MB. Preferible exportar CSV o dividir el Excel.');
    }

    try {
      await yieldUi();
      const parseJson = await parseSapUploadViaApi(file, logProcess);
      if (
        !parseJson.hash ||
        !parseJson.format ||
        !parseJson.serials?.length ||
        parseJson.totalRows === undefined
      ) {
        throw new Error('Respuesta incompleta del servidor al parsear SAP.');
      }

      logProcess(
        `Lectura OK · ${parseJson.totalRows} filas · ${parseJson.serials.length} series · hash ${parseJson.hash.slice(0, 12)}…`
      );
      await yieldUi();

      await runSapMatchingPipeline(
        file,
        {
          hash: parseJson.hash,
          format: parseJson.format,
          totalRows: parseJson.totalRows,
          serials: parseJson.serials,
          materials: parseJson.materials || {},
          valuations: parseJson.valuations || {},
        },
        logProcess,
        setUploadStatus,
        setErrorMsg
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al procesar archivo';
      logProcess(`ERROR: ${message}`);
      setErrorMsg(message);
      setUploadStatus('error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderDashboard = () => {
    if (isLoadingDashboard) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[400px]">
          <Loader2 className="w-12 h-12 text-[var(--accent)] animate-spin" />
          <p className="mt-4 text-xs font-bold text-[var(--muted)] uppercase tracking-widest">Cargando métricas...</p>
        </div>
      );
    }

    if (dashboardQuery.isError) {
      return (
        <div className={`${erpSoftStat.danger} p-6 rounded-2xl flex items-start gap-3`}>
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <div>
            <p className="text-sm font-black uppercase tracking-widest mb-1">No se pudo cargar el dashboard</p>
            <p className="text-xs font-bold opacity-90">
              {dashboardQuery.error instanceof Error
                ? dashboardQuery.error.message
                : 'Error desconocido'}
            </p>
            <Button
              type="button"
              variant="outline"
              className="mt-4"
              onClick={() => void dashboardQuery.refetch()}
            >
              Reintentar
            </Button>
          </div>
        </div>
      );
    }

    const { kpis, lastUpload, osModules, pctDenominator, enPlanta } =
      dashboardData ?? {
        kpis: {} as SapDashboardKpis,
        lastUpload: null,
        osModules: null,
        pctDenominator: 0,
        enPlanta: 0,
      };

    const mods = (osModules as OsInventoryModules | null) ?? null;

    const enPlantaSap = Number(enPlanta ?? pctDenominator ?? 0);

    const kpiRecord = kpis as Record<string, number | undefined>;

    const stateAccentText: Record<string, string> = {
      success: 'text-[var(--success)]',
      warning: 'text-[var(--warning)]',
      danger: 'text-[var(--danger)]',
      muted: 'text-[var(--muted)]',
    };

    const needsOsMigration =
      Boolean(mods) &&
      Number(mods?.taller_diagnostico ?? 0) === 0 &&
      Number(mods?.taller_reparacion ?? 0) === 0 &&
      Number(mods?.bodega_scraps ?? 0) === 0 &&
      Number(mods?.taller_qc ?? mods?.qc ?? 0) > 0 &&
      Number(mods?.backoffice ?? 0) > 2000;

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="p-5 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-1">
                  Universo TC (histórico)
                </p>
                <h3 className="text-3xl font-black text-[var(--heading)]">
                  {(kpis?.totalTC ?? 0).toLocaleString()}
                </h3>
                <p className="text-[10px] font-bold text-[var(--muted)] mt-2 leading-snug">
                  Todas las OS registradas en TC (incluye fuera de planta).
                </p>
              </div>
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${erpSoftStat.accent}`}>
                <Database className="w-6 h-6" />
              </div>
            </div>
          </Card>

          <Card className="p-5 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-1">
                  En planta
                </p>
                <h3 className="text-3xl font-black text-[var(--heading)]">
                  {enPlantaSap.toLocaleString()}
                </h3>
                <p className="text-[10px] font-bold text-[var(--muted)] mt-2 leading-snug">
                  Histórico − despachadas − devueltas. Base de las tarjetas SAP y los %.
                </p>
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0">
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${erpSoftStat.success}`}>
                  <Warehouse className="w-6 h-6" />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-8 text-[9px] font-black uppercase tracking-wider gap-1.5"
                  disabled={enPlantaSap <= 0}
                  onClick={() => void handleCopyEnPlantaEtl()}
                >
                  <Database className="w-3 h-3" />
                  ETL CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-[9px] font-black uppercase tracking-wider gap-1.5"
                  disabled={exportingEnPlanta || enPlantaSap <= 0}
                  onClick={() => void handleExportEnPlantaSeries()}
                  title="Solo volúmenes pequeños; preferir ETL CSV"
                >
                  {exportingEnPlanta ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  Excel web
                </Button>
              </div>
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {SAP_DASHBOARD_STATES.map((cfg) => {
            const count = Number(kpiRecord[cfg.kpiKey] ?? 0);
            const soft =
              cfg.accent === 'success'
                ? erpSoftStat.success
                : cfg.accent === 'danger'
                  ? erpSoftStat.danger
                  : cfg.accent === 'muted'
                    ? erpSoftStat.accent
                    : erpSoftStat.warning;
            const cardShellClass =
              'text-left p-5 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)] flex flex-col justify-between min-h-[9.5rem] gap-2 hover:border-[var(--accent)]/50 hover:shadow-md transition-all';

            const cardBody = (
              <>
                <div className="flex justify-between items-start w-full">
                  <div>
                    <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-1">
                      {cfg.title}
                    </p>
                    <h3 className={`text-2xl font-black ${stateAccentText[cfg.accent]}`}>
                      {count.toLocaleString()}
                    </h3>
                  </div>
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${soft}`}>
                    {cfg.status === 'Validado SAP' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : cfg.status === 'Sin Coincidencia' ? (
                      <AlertTriangle className="w-5 h-5" />
                    ) : cfg.status === 'Pendiente Revisión' ? (
                      <FileWarning className="w-5 h-5" />
                    ) : (
                      <Activity className="w-5 h-5" />
                    )}
                  </div>
                </div>
                <p className="text-[10px] font-bold text-[var(--muted)] leading-snug">{cfg.description}</p>
                <p className="text-[10px] font-black text-[var(--heading)]">
                  {pctOfActivas(count, enPlantaSap)}%
                </p>
              </>
            );

            if (cfg.status === 'Sin Coincidencia') {
              return (
                <div key={cfg.status} className={cardShellClass}>
                  <button
                    type="button"
                    onClick={() => openStatusDetail(cfg.status)}
                    className="flex flex-col gap-2 text-left flex-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-xl"
                    title={`Ver detalle: ${cfg.title}`}
                  >
                    {cardBody}
                  </button>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/60">
                    <button
                      type="button"
                      onClick={() => openStatusDetail(cfg.status)}
                      className="text-[9px] font-black uppercase tracking-widest text-[var(--accent)] hover:underline"
                    >
                      Ver detalle →
                    </button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[9px] font-black uppercase tracking-wider gap-1.5 shrink-0"
                      disabled={exportingUnmatched}
                      onClick={() => void handleExportUnmatched()}
                    >
                      {exportingUnmatched ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="w-3 h-3" />
                      )}
                      Excel
                    </Button>
                  </div>
                </div>
              );
            }

            return (
              <button
                key={cfg.status}
                type="button"
                onClick={() => openStatusDetail(cfg.status)}
                className={`${cardShellClass} focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]`}
                title={`Ver detalle: ${cfg.title}`}
              >
                {cardBody}
                <span className="text-[9px] font-black uppercase tracking-widest text-[var(--accent)]">
                  Ver detalle →
                </span>
              </button>
            );
          })}
        </div>

        <OsCapacityInstalledPanel mods={mods} needsMigration={needsOsMigration} />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card className="p-6 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)]">
            <h3 className="text-xs font-black uppercase tracking-widest text-[var(--muted)] mb-6">Última Sincronización</h3>
            {lastUpload ? (
              <div className="space-y-4">
                <div className="flex items-center gap-4 p-4 rounded-2xl bg-[var(--surface-hover)] border border-[var(--border)]">
                  <div className="w-12 h-12 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-6 h-6 text-[var(--accent)]" />
                  </div>
                  <div className="flex-1">
                    <h4 className="text-sm font-black text-[var(--heading)]">{lastUpload.archivo}</h4>
                    <p className="text-[10px] font-bold text-[var(--muted)] uppercase tracking-widest mt-1">
                      {new Date(lastUpload.fecha).toLocaleString()} • {lastUpload.usuario}
                    </p>
                  </div>
                  <Badge className="bg-[var(--success)]/15 text-[var(--success)] border-none uppercase text-[9px] font-black tracking-widest px-3 py-1">
                    {lastUpload.estado}
                  </Badge>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-3 bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl text-center">
                    <p className="text-xl font-black text-[var(--heading)]">{lastUpload.registros > 1000 ? Math.round(lastUpload.registros/1000) + 'K' : lastUpload.registros}</p>
                    <p className="text-[8px] font-black text-[var(--muted)] uppercase tracking-widest mt-1">Líneas Leídas</p>
                  </div>
                  <div className="p-3 bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl text-center">
                    <p className="text-xl font-black text-[var(--heading)]">{lastUpload.encontrados > 1000 ? Math.round(lastUpload.encontrados/1000) + 'K' : lastUpload.encontrados}</p>
                    <p className="text-[8px] font-black text-[var(--muted)] uppercase tracking-widest mt-1">Match TC</p>
                  </div>
                  <div className="p-3 bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl text-center">
                    <p className="text-xl font-black text-[var(--heading)]">{lastUpload.tiempo_proceso || 'N/A'}</p>
                    <p className="text-[8px] font-black text-[var(--muted)] uppercase tracking-widest mt-1">Tiempo</p>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-[var(--muted)] text-sm font-bold text-center py-8">No hay cargas registradas.</p>
            )}
          </Card>

          <Card className="p-6 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)]">
            <h3 className="text-xs font-black uppercase tracking-widest text-[var(--muted)] mb-6">Calidad de Coincidencia (KPI)</h3>
            <div className="space-y-4">
              {SAP_DASHBOARD_STATES.map((cfg) => {
                const count = Number(kpiRecord[cfg.kpiKey] ?? 0);
                const pct = pctOfActivas(count, enPlantaSap);
                const barColor =
                  cfg.accent === 'success'
                    ? 'bg-[var(--success)]'
                    : cfg.accent === 'danger'
                      ? 'bg-[var(--danger)]'
                      : cfg.accent === 'muted'
                        ? 'bg-[var(--muted)]'
                        : 'bg-[var(--warning)]';
                return (
                  <div key={cfg.status}>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-[var(--heading)]">{cfg.title}</span>
                      <span className={stateAccentText[cfg.accent]}>{pct}%</span>
                    </div>
                    <div className="w-full bg-[var(--surface-hover)] rounded-full h-2">
                      <div className={`${barColor} h-2 rounded-full`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
    );
  };

  const renderDetalleEstado = () => {
    if (!detailSapStatus) {
      return (
        <Card className="p-8 text-center border border-[var(--border)] rounded-3xl">
          <p className="text-sm font-bold text-[var(--muted)]">
            Seleccione un estado SAP en el Dashboard para ver el detalle de equipos.
          </p>
        </Card>
      );
    }
    return (
      <SapStatusDetailPanel
        status={detailSapStatus}
        onConsultSerial={(serial) => {
          if (!serial) return;
          setQueryInput(serial);
          setActiveTab('consulta');
        }}
      />
    );
  };

  const renderTabs = () => {
    const tabs = [
      { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={14} /> },
      { id: 'detalle', label: 'Detalle por estado', icon: <FileWarning size={14} /> },
      { id: 'cargar', label: 'Cargar Archivo', icon: <UploadCloud size={14} /> },
      { id: 'historial', label: 'Historial', icon: <History size={14} /> },
      { id: 'consulta', label: 'Consultar Serie', icon: <Search size={14} /> },
    ];

    return (
      <div className={`${erpTab.list} mb-6 w-fit max-w-full overflow-x-auto hide-scrollbar`} role="tablist">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex items-center gap-2 ${erpTab.trigger} ${active ? erpTab.triggerActive : erpTab.triggerInactive}`}
            >
              {tab.icon}
              {tab.label}
            </button>
          );
        })}
      </div>
    );
  };

  const renderHistory = () => {
    return (
      <Card className="p-6 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)]">
        <h3 className="text-xl font-black text-[var(--heading)] uppercase tracking-tight mb-2">
          Historial de Validaciones
        </h3>
        <p className="text-[11px] font-bold text-[var(--muted)] mb-6 max-w-3xl leading-relaxed">
          <span className="text-[var(--danger)]">Sin coincidencia</span> = equipos en TC que no estaban en ese
          G985 (no es por espacios: el cruce normaliza trim/espacios/mayúsculas).{' '}
          <span className="text-[var(--warning)]">Inconsist.</span> = mismo equipo con materiales SAP distintos.
        </p>
        {isLoadingHistory ? (
          <div className="flex justify-center items-center py-12"><Loader2 className="w-8 h-8 animate-spin text-[var(--accent)]" /></div>
        ) : historyQuery.isError ? (
          <div className={`${erpSoftStat.danger} p-4 rounded-xl flex items-start gap-3`}>
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <div>
              <p className="text-sm font-bold mb-2">
                {historyQuery.error instanceof Error
                  ? historyQuery.error.message
                  : 'No se pudo cargar el historial'}
              </p>
              <Button type="button" variant="outline" onClick={() => void historyQuery.refetch()}>
                Reintentar
              </Button>
            </div>
          </div>
        ) : (
          <>
            <DataTable
              columns={SAP_HISTORY_COLUMNS}
              data={historyPagination.slice}
              getRowId={(h) => h.id}
              minWidth={860}
              maxBodyHeight={560}
              emptyMessage="No hay registros de cargas."
            />
            <TablePagination
              totalCount={historyPagination.totalCount}
              page={historyPagination.page}
              totalPages={historyPagination.totalPages}
              startItem={historyPagination.startItem}
              endItem={historyPagination.endItem}
              pageSize={historyPagination.pageSize}
              onPageChange={historyPagination.setPage}
              itemLabel="cargas"
            />
          </>
        )}
        {sapG985V1 && (
          <div className="mt-8">
            <h4 className="text-sm font-black uppercase tracking-widest text-[var(--heading)] mb-3">
              Jobs G985 (incluye observaciones)
            </h4>
            {g985JobsQuery.isLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
            ) : (
              <div className="space-y-2">
                {(g985JobsQuery.data ?? []).map((job) => (
                  <div
                    key={String(job.id)}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] px-3 py-2"
                  >
                    <div className="text-xs font-bold">
                      <p>{String(job.file_name ?? '')}</p>
                      <p className="text-[var(--muted)] uppercase tracking-widest">
                        {String(job.status ?? '')} · conflictos {String(job.conflict_serials_count ?? 0)} ·{' '}
                        {job.created_at ? new Date(String(job.created_at)).toLocaleString() : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void downloadSapG985InconsistenciesReport(String(job.id)).catch((err: unknown) =>
                          notify.error(err instanceof Error ? err.message : 'No se pudo descargar')
                        )
                      }
                    >
                      Reporte inconsistencias
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
    );
  };

  const renderQuery = () => {
    return (
      <Card className="p-6 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)] min-h-[400px]">
        <h3 className="text-xl font-black text-[var(--heading)] uppercase tracking-tight mb-6">Consulta Forense</h3>
        <form onSubmit={handleQuery} className="flex gap-4 mb-8">
          <input 
            type="text" 
            placeholder="Ingrese Número de Serie (SN, S1...)" 
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            className={`flex-1 ${erpInputClass} uppercase`}
          />
          <Button type="submit" disabled={isQuerying} variant="primary" className="rounded-xl px-8 shadow-md">
            {isQuerying ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
          </Button>
        </form>

        {queryError && (
          <div className={`${erpSoftStat.danger} p-4 rounded-xl flex items-center gap-3 mb-6 font-bold text-sm`}>
            <AlertTriangle className="w-5 h-5" />
            {queryError}
          </div>
        )}

        {queryResult && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
            {queryResult.g985Conflict && (
              <div className={`${erpSoftStat.warning} p-4 rounded-xl text-sm font-bold`}>
                <p className="uppercase tracking-widest text-[10px] mb-2">Conflicto SAP G985 pendiente</p>
                <p>
                  La serie {String(queryResult.g985Conflict.serial)} tiene inconsistencia en el inventario
                  publicado. No se trata como “no encontrada”. Job {String(queryResult.g985Conflict.jobId).slice(0, 8)}.
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-[var(--surface-hover)] border border-[var(--border)] p-5 rounded-2xl">
                <h4 className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mb-4">Información TC-Multimedia</h4>
                <div className="space-y-2 text-sm font-bold text-[var(--heading)]">
                  <p>Serie: <span className="text-[var(--accent)]">{queryResult.series?.serial_number || queryResult.queriedAs}</span></p>
                  <p>Orden (OS): {queryResult.series?.service_orders?.os_label || 'S/OS'}</p>
                  <p>Estatus Actual: {queryResult.series?.sap_status || 'N/A'}</p>
                  <p>Integración General (Equipo): {queryResult.series?.service_orders?.sap_integration_status || 'N/A'}</p>
                </div>
              </div>
              
              <div className={`${erpSoftStat.success} p-5 rounded-2xl`}>
                <h4 className="text-[10px] font-black uppercase tracking-widest mb-4 opacity-80">Últimas Validaciones SAP</h4>
                {queryResult.validations && queryResult.validations.length > 0 ? (
                  <div className="space-y-3">
                    {queryResult.validations.map((v: any) => (
                      <div key={v.id} className="text-xs font-bold border-b border-[var(--success)]/20 pb-2">
                        <p>{v.coincidencia ? 'MATCH' : 'SIN COINCIDENCIA'} - {v.tipo_serie}</p>
                        <p className="opacity-80">Material: {v.material || 'N/A'} - Lote: {v.lote || 'N/A'}</p>
                        <p className="text-[9px] uppercase tracking-widest opacity-60 mt-1">Sesión: {new Date(v.sap_validation_sessions?.fecha_fin).toLocaleString()}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs font-bold">No hay validaciones registradas para este equipo.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>
    );
  };

  return (
    <div className="p-4 md:p-8 max-w-[1600px] mx-auto min-h-screen bg-[var(--background)]">
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-black text-[var(--heading)] uppercase tracking-tight flex items-center gap-3">
            Centro de Integración SAP
            <Badge className="bg-[var(--accent)]/15 text-[var(--accent)] border-none px-3 py-1 text-[10px] tracking-widest">NÚCLEO</Badge>
          </h1>
          <p className="text-[var(--muted)] text-sm font-bold uppercase tracking-widest mt-1">
            Validación y Sincronización Maestra
          </p>
        </div>
      </div>

      {renderTabs()}

      <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
        {activeTab === 'dashboard' && renderDashboard()}
        
        {activeTab === 'cargar' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <Card className="p-12 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)] text-center flex flex-col items-center justify-center min-h-[500px]">
              {sapG985V1 ? (
                <SapG985DirectUploadPanel fileInputRef={fileInputRef} onLog={logProcess} />
              ) : uploadStatus === 'idle' || uploadStatus === 'done' || uploadStatus === 'error' ? (
                <>
                  <UploadCloud className="w-16 h-16 text-[var(--muted)]/40 mb-4" />
                  <h3 className="text-xl font-black text-[var(--heading)] uppercase tracking-tight mb-2">Cargar Archivo SAP</h3>
                  <p className="text-sm font-bold text-[var(--muted)] max-w-sm mb-8">
                    Arrastra y suelta el archivo Excel (.xlsx) o CSV exportado de SAP. El sistema validará su estructura y ejecutará el motor en cascada.
                  </p>
                  
                  <input 
                    type="file" 
                    accept=".xlsx,.xls,.csv" 
                    className="hidden" 
                    ref={fileInputRef} 
                    onChange={handleFileSelect} 
                  />
                  <Button 
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-xl font-black uppercase text-xs tracking-widest px-8 py-6 shadow-[0_0_20px_color-mix(in_srgb,var(--accent)_30%,transparent)]"
                  >
                    Seleccionar Excel / CSV SAP
                  </Button>

                  {uploadStatus === 'done' && (
                    <div className={`mt-8 flex items-center gap-2 px-4 py-2 rounded-xl ${erpSoftStat.success}`}>
                      <CheckCircle2 className="w-5 h-5" />
                      <span className="text-xs font-black uppercase tracking-widest">Sincronización Finalizada</span>
                    </div>
                  )}

                  {errorMsg && (
                    <div className={`mt-8 flex items-center gap-2 px-4 py-2 rounded-xl text-left ${erpSoftStat.danger}`}>
                      <AlertTriangle className="w-5 h-5 shrink-0" />
                      <span className="text-xs font-bold">{errorMsg}</span>
                    </div>
                  )}

                  <div className={`mt-12 rounded-2xl p-4 flex items-start gap-3 max-w-md text-left ${erpSoftStat.warning}`}>
                    <FileWarning className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest mb-1">Columnas Obligatorias</p>
                      <p className="text-[9px] font-bold opacity-80 leading-relaxed">
                        Material, Texto breve de material, Número de serie, Centro, Almacén,
                        Lote (VALORADO/NOVALORAD), Status del sistema (ALMA), Lote de stock.
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center space-y-6">
                  <div className="relative">
                    <div className="absolute inset-0 bg-[var(--accent)]/20 rounded-full blur-xl animate-pulse"></div>
                    <div className="w-24 h-24 bg-[var(--surface)] border border-[var(--border)] rounded-3xl shadow-xl flex items-center justify-center relative z-10">
                      <Loader2 className="w-10 h-10 text-[var(--accent)] animate-spin" />
                    </div>
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-[var(--heading)] uppercase tracking-tight">Procesando Validación</h3>
                    <p className="text-[10px] font-black text-[var(--muted)] uppercase tracking-widest mt-1">
                      {uploadStatus === 'parsing' && "Analizando Estructura y Filas..."}
                      {uploadStatus === 'hashing' && "Calculando Huella del Archivo..."}
                      {uploadStatus === 'fetching' && "Obteniendo Base de TC-Multimedia..."}
                      {uploadStatus === 'matching' && "Ejecutando Match en Cascada..."}
                      {uploadStatus === 'syncing' && "Escribiendo en Base de Datos..."}
                    </p>
                  </div>
                </div>
              )}
            </Card>

            {/* Bitacora / Audit Log live view */}
            <Card className="p-6 border border-[var(--border)] shadow-sm rounded-3xl bg-[var(--surface)] flex flex-col h-full overflow-hidden">
              <div className="flex items-center gap-2 mb-4 shrink-0 border-b border-[var(--border)] pb-4">
                <div className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse"></div>
                <h3 className="text-xs font-black text-[var(--heading)] uppercase tracking-widest">Bitácora de Procesamiento en Vivo</h3>
              </div>
              <div className="flex-1 overflow-y-auto space-y-3 custom-scrollbar pr-2 font-mono text-[10px]">
                {progressLog.length === 0 ? (
                  <div className="text-[var(--muted)] text-center mt-10">Esperando carga de archivo...</div>
                ) : (
                  progressLog.map((log, i) => (
                    <div key={i} className="text-[var(--foreground)] animate-in fade-in slide-in-from-left-2">{log}</div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}

        {activeTab === 'historial' && renderHistory()}
        {activeTab === 'detalle' && renderDetalleEstado()}
        {activeTab === 'consulta' && renderQuery()}
      </div>
    </div>
  );
}
