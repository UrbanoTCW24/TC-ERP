'use client';

import { memo, useMemo } from 'react';
import { Card, Button, Badge, notify, confirmDialog } from '@/components/ui';
import {
  Stethoscope, Box, ChevronDown, AlertCircle, Wrench, Activity,
  RefreshCw, XCircle, Loader2, Printer, PackagePlus, ClipboardList,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchOsPartStatus, confirmDispatchItemReceiptApi, returnUnusedGoodPartApi } from '@/lib/api/parts';
import { apiFetch } from '@/lib/http/apiFetch';
import { labelPrediagnosticoDictamen } from '@/shared/catalogs/prediagnosticoDictamenLabels';
import {
  displayPrediagnosticoObservaciones,
  isPrediagnosticoBackfillNotes,
} from '@/modules/backoffice/prediagnostico/prediagnosticoBackfillMarkers';
import {
  isKaonQcPrintableModel,
  printKaonQcLabel,
} from '../printKaonQcLabel';
import {
  explainClaroLotePrintBlock,
  printClaroQcLoteLabel,
  resolveClaroLoteTreatment,
  resolveSapBarcodeSerial,
} from '../printClaroQcLoteLabel';
import { printClaroManualBatchLabels } from '../printClaroManualBatchLabel';
import {
  explainManualLoteInvalid,
  isValidManualLoteCode,
  type ClaroTscLabelKind,
} from '../claroTscLabelCatalog';
import { ClaroTscPrintControls } from './ClaroTscPrintControls';
import {
  filterDiagnosticsForTechnology,
  intersectAllowedRepairIdsAcrossEquipments,
  resolveAllowedOutcomesForDiagnostics,
  resolveAllowedRepairIdsForDiagnostics,
  WORKSHOP_DIAGNOSTIC_OUTCOME_LABELS,
  type WorkshopDiagnosticOutcome,
} from '@/modules/workshop/shared/workshopDiagnosticRepairPolicy';
import { LabCertificationStatus } from '@/modules/lab-certification/components/LabCertificationStatus';
import { LabCertificationBatchStatus } from '@/modules/lab-certification/components/LabCertificationBatchStatus';
import type { LabBatchSummary } from '@/modules/lab-certification/application/validateLabGateBatch';
import type { LabValidationResult } from '@/modules/lab-certification/domain/lab-certification.types';
import {
  isLabGateDiagnosticTransitionBlocked,
} from '@/modules/lab-certification/domain/labGateDiagnosticTransition';

type PrediagnosticoCatalogItem = { id: string; name: string; kind?: string };
type PrediagnosticoSnapshot = {
  shellClass: string | null;
  cosmetics: Record<string, string>;
  functionChecks: Record<string, string>;
  verdict: string | null;
  notes: string;
  operatorName: string;
  performedAt: string | null;
};

function formatPrediagCheckValue(raw: string): string {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'si' || v === 'sí' || v === 'yes' || v === 'ok') return 'Sí';
  if (v === 'no') return 'No';
  if (v === 'na' || v === 'n/a') return 'N/A';
  return String(raw || '—');
}

/** Actor/notas sintéticas CHG-015 — no deben verse en Taller. */
function isPrediagnosticoBackfillNoise(value: string | null | undefined): boolean {
  const text = String(value ?? '');
  if (!text.trim()) return false;
  if (isPrediagnosticoBackfillNotes(text)) return true;
  return /backfill|chg[\s-]*015|pre-diagn[oó]stico sint[eé]tico/i.test(text);
}

type DispatchedPart = {
  id: string;
  sku: string;
  name: string;
  qty: number;
  dispatchNumber: string;
  dispatchedAt: string | null;
  returnRequired: boolean;
  returnStatus: string;
  receiptStatus: 'PENDING' | 'RECEIVED' | 'NOT_RECEIVED';
  unusedReturned: boolean;
};

/** Aplana los despachos de la OS para listarlos con su fecha en el drawer. */
function collectDispatchedParts(requests: any[] | undefined): DispatchedPart[] {
  const rows: DispatchedPart[] = [];
  for (const request of requests || []) {
    for (const dispatch of request.dispatches || []) {
      for (const item of dispatch.items || []) {
        rows.push({
          id: String(item.id),
          sku: String(item.catalog?.sku || '—'),
          name: String(item.catalog?.name || ''),
          qty: Number(item.qty || 0),
          dispatchNumber: String(dispatch.dispatch_number || ''),
          dispatchedAt: dispatch.created_at || null,
          returnRequired: Boolean(item.return_required),
          returnStatus: String(item.return_status || ''),
          receiptStatus:
            item.receipt_status === 'RECEIVED' || item.receipt_status === 'NOT_RECEIVED'
              ? item.receipt_status
              : 'PENDING',
          unusedReturned: String(item.unused_return_status) === 'RETURNED',
        });
      }
    }
  }
  return rows.sort((a, b) => {
    const ta = a.dispatchedAt ? new Date(a.dispatchedAt).getTime() : 0;
    const tb = b.dispatchedAt ? new Date(b.dispatchedAt).getTime() : 0;
    return tb - ta;
  });
}

function formatDispatchDate(value: string | null): string {
  if (!value) return 'Sin fecha';
  return new Date(value).toLocaleString('es-GT', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type Props = {
  activeTab: string;
  selectedForOperation: any;
  setSelectedForOperation: (v: any) => void;
  diagnosticResult: string | null;
  setDiagnosticResult: (v: string | null) => void;
  diagnosticNotes: string;
  setDiagnosticNotes: (v: string) => void;
  setFunctionalChecks: (v: Record<string, 'OPERATIVO' | 'NO_OPERATIVO'>) => void;
  cosmeticClass: string | null;
  setCosmeticClass: (v: string | null) => void;
  labelStatus: string | null;
  setLabelStatus: (v: string | null) => void;
  qcEtiqueta: string | null;
  setQcEtiqueta: (v: string | null) => void;
  qcSello: string | null;
  setQcSello: (v: string | null) => void;
  qcChecklist: string | null;
  setQcChecklist: (v: string | null) => void;
  qcLegible: string | null;
  setQcLegible: (v: string | null) => void;
  reacondTests: string[];
  setReacondTests: (v: string[]) => void;
  selectedDiagnostics: string[];
  setSelectedDiagnostics: (v: string[]) => void;
  isCosmeticOpen: boolean;
  setIsCosmeticOpen: (v: boolean) => void;
  isLabelOpen: boolean;
  setIsLabelOpen: (v: boolean) => void;
  isDiagnosticsOpen: boolean;
  setIsDiagnosticsOpen: (v: boolean) => void;
  lockedCosmetic: string | null;
  lockedDiagProfile: string | null;
  lockedDiagnostics: string[];
  lockedRepProfile: string | null;
  lockedRepairs: string[];
  loading: boolean;
  /** Bloqueo de Guardar (cola o envío operate); distinto de `loading` de la tabla. */
  operateSubmitting?: boolean;
  catDiagnosticos: any[];
  catReparaciones: any[];
  catTecnologias: any[];
  catModelos: any[];
  catReacondicionadoTests: any[];
  handleCompleteOperation: () => void;
  onRequestPart?: () => void;
  qcTscLabelKind: ClaroTscLabelKind;
  setQcTscLabelKind: (v: ClaroTscLabelKind) => void;
  qcManualLote: string;
  setQcManualLote: (v: string) => void;
};

/**
 * C1: drawer de ejecución de operación (diagnóstico/reparación/QC/reacondicionado)
 * extraído del monolito produccion/taller y memoizado.
 * Todo el estado vive en el padre; la lógica de guardado (handleCompleteOperation)
 * también permanece en el padre y se recibe como prop.
 */
export const OperationDrawer = memo(function OperationDrawer({
  activeTab,
  selectedForOperation,
  setSelectedForOperation,
  diagnosticResult,
  setDiagnosticResult,
  diagnosticNotes,
  setDiagnosticNotes,
  setFunctionalChecks,
  cosmeticClass,
  setCosmeticClass,
  labelStatus,
  setLabelStatus,
  qcEtiqueta,
  setQcEtiqueta,
  qcSello,
  setQcSello,
  qcChecklist,
  setQcChecklist,
  qcLegible,
  setQcLegible,
  reacondTests,
  setReacondTests,
  selectedDiagnostics,
  setSelectedDiagnostics,
  isCosmeticOpen,
  setIsCosmeticOpen,
  isLabelOpen,
  setIsLabelOpen,
  isDiagnosticsOpen,
  setIsDiagnosticsOpen,
  lockedCosmetic,
  lockedDiagProfile,
  lockedDiagnostics,
  lockedRepProfile,
  lockedRepairs,
  loading,
  operateSubmitting = false,
  catDiagnosticos,
  catReparaciones,
  catTecnologias,
  catModelos,
  catReacondicionadoTests,
  handleCompleteOperation,
  onRequestPart,
  qcTscLabelKind,
  setQcTscLabelKind,
  qcManualLote,
  setQcManualLote,
}: Props) {
  const operationItems = useMemo(
    () =>
      !selectedForOperation
        ? []
        : Array.isArray(selectedForOperation)
          ? selectedForOperation
          : [selectedForOperation],
    [selectedForOperation],
  );

  const diagnosticIdsForRepairGate = useMemo(() => {
    if (activeTab !== 'reparacion' && activeTab !== 'l3' && activeTab !== 'qc') return [] as string[];
    if (operationItems.length === 0) return lockedDiagnostics;

    const perItem = operationItems.map((item) => {
      const fromRow = Array.isArray(item?.current_diagnostics)
        ? item.current_diagnostics.map(String).filter(Boolean)
        : [];
      return fromRow.length > 0 ? fromRow : lockedDiagnostics;
    });

    if (operationItems.length === 1) return perItem[0] ?? [];

    return [...new Set(perItem.flat())];
  }, [activeTab, operationItems, lockedDiagnostics]);

  const availableRepairs = useMemo(() => {
    if (activeTab === 'diagnostico') return [];
    if (activeTab !== 'reparacion' && activeTab !== 'l3' && activeTab !== 'qc') return catReparaciones;

    if (diagnosticIdsForRepairGate.length === 0) return [];

    if (operationItems.length <= 1) {
      const allowed = resolveAllowedRepairIdsForDiagnostics(
        diagnosticIdsForRepairGate,
        catDiagnosticos,
      );
      if (allowed.size === 0) return [];
      return catReparaciones.filter((r) => allowed.has(String(r.id)));
    }

    const perItemDiags = operationItems.map((item) => {
      const fromRow = Array.isArray(item?.current_diagnostics)
        ? item.current_diagnostics.map(String).filter(Boolean)
        : [];
      return fromRow.length > 0 ? fromRow : lockedDiagnostics;
    });
    const allowed = intersectAllowedRepairIdsAcrossEquipments(perItemDiags, catDiagnosticos);
    if (allowed.size === 0) return [];
    return catReparaciones.filter((r) => allowed.has(String(r.id)));
  }, [
    activeTab,
    catDiagnosticos,
    catReparaciones,
    diagnosticIdsForRepairGate,
    operationItems,
    lockedDiagnostics,
  ]);

  useEffect(() => {
    if (activeTab !== 'reparacion' && activeTab !== 'l3' && activeTab !== 'qc') return;
    if (availableRepairs.length === 0 || selectedDiagnostics.length === 0) return;
    const allowed = new Set(availableRepairs.map((r) => String(r.id)));
    const next = selectedDiagnostics.filter((id) => allowed.has(String(id)));
    if (next.length !== selectedDiagnostics.length) {
      if (activeTab === 'qc') {
        notify.warning(
          'La reparación seleccionada no corresponde al diagnóstico del equipo. Elija una opción del catálogo permitido.',
        );
      }
      setSelectedDiagnostics(next);
    }
  }, [activeTab, availableRepairs, selectedDiagnostics, setSelectedDiagnostics]);

  const availableDiagnostics = useMemo(() => {
    if (activeTab !== 'diagnostico') return catDiagnosticos;

    const resolveTechId = (item: { tecnologia?: string; technology_id?: string }) => {
      if (item.technology_id) return String(item.technology_id);
      const techName = item.tecnologia;
      if (!techName) return null;
      const hit = catTecnologias.find(
        (t) => String(t.name || t.nombre || '').toUpperCase() === String(techName).toUpperCase(),
      );
      return hit?.id ? String(hit.id) : null;
    };

    if (operationItems.length <= 1) {
      const techId = operationItems[0] ? resolveTechId(operationItems[0]) : null;
      return filterDiagnosticsForTechnology(catDiagnosticos, techId);
    }

    const perItem = operationItems.map((item) =>
      filterDiagnosticsForTechnology(catDiagnosticos, resolveTechId(item)),
    );
    const allowedIds = new Set(perItem.flat().map((d) => String(d.id)));
    return catDiagnosticos.filter((d) => allowedIds.has(String(d.id)));
  }, [activeTab, catDiagnosticos, catTecnologias, operationItems]);

  const repairOutcomeBlocked =
    (activeTab === 'reparacion' || activeTab === 'l3') &&
    (selectedDiagnostics.length === 0 || availableRepairs.length === 0);

  const allowedDiagnosticOutcomes = useMemo(() => {
    if (activeTab !== 'diagnostico') {
      return null as Set<WorkshopDiagnosticOutcome> | null;
    }
    // Preferir la lista filtrada (misma fuente del select) para no perder allowedOutcomes.
    const catalogForOutcomes =
      availableDiagnostics.length > 0 ? availableDiagnostics : catDiagnosticos;
    return resolveAllowedOutcomesForDiagnostics(selectedDiagnostics, catalogForOutcomes);
  }, [activeTab, selectedDiagnostics, availableDiagnostics, catDiagnosticos]);

  useEffect(() => {
    if (repairOutcomeBlocked && diagnosticResult) {
      setDiagnosticResult(null);
    }
  }, [repairOutcomeBlocked, diagnosticResult, setDiagnosticResult]);

  useEffect(() => {
    if (
      activeTab === 'diagnostico' &&
      diagnosticResult &&
      allowedDiagnosticOutcomes &&
      !allowedDiagnosticOutcomes.has(diagnosticResult as WorkshopDiagnosticOutcome)
    ) {
      setDiagnosticResult(null);
    }
  }, [activeTab, diagnosticResult, allowedDiagnosticOutcomes, setDiagnosticResult]);

  const [partStatus, setPartStatus] = useState<{
    hasOpenRequest: boolean;
    pendingReturns: any[];
    canAdvance: boolean;
    dispatchedParts: DispatchedPart[];
  } | null>(null);
  const [receiptBusyId, setReceiptBusyId] = useState<string | null>(null);
  const [prediagnostico, setPrediagnostico] = useState<PrediagnosticoSnapshot | null>(null);
  const [prediagnosticoItems, setPrediagnosticoItems] = useState<PrediagnosticoCatalogItem[]>([]);
  const [prediagnosticoLoading, setPrediagnosticoLoading] = useState(false);
  const [prediagnosticoMissing, setPrediagnosticoMissing] = useState(false);
  const [showPrediagnosticoDetail, setShowPrediagnosticoDetail] = useState(false);
  const [labCertification, setLabCertification] = useState<LabValidationResult | null>(null);
  const [labCertificationLoading, setLabCertificationLoading] = useState(false);
  const [labCertificationError, setLabCertificationError] = useState<string | null>(null);
  const [labBatch, setLabBatch] = useState<LabBatchSummary | null>(null);
  const [labBatchLoading, setLabBatchLoading] = useState(false);
  const [labBatchError, setLabBatchError] = useState<string | null>(null);

  const labDiagnosticExitBlocked = useMemo(() => {
    if (activeTab !== 'diagnostico') return null;
    if (!diagnosticResult || (diagnosticResult !== 'reacondicionado' && diagnosticResult !== 'reparacion')) {
      return null;
    }
    if (Array.isArray(selectedForOperation)) {
      const blocked = labBatch?.results?.find((r) => isLabGateDiagnosticTransitionBlocked(r));
      if (!blocked) return null;
      return blocked.message ?? 'Certificación TC-LAB obligatoria no cumplida.';
    }
    if (!labCertification || !isLabGateDiagnosticTransitionBlocked(labCertification)) return null;
    return labCertification.message ?? 'Certificación TC-LAB obligatoria no cumplida.';
  }, [
    activeTab,
    diagnosticResult,
    labBatch?.results,
    labCertification,
    selectedForOperation,
  ]);

  const refreshLabCertification = useMemo(() => {
    return () => {
      const target = Array.isArray(selectedForOperation) ? null : selectedForOperation;
      const seriesId = String(
        target?.seriesId || target?.all_dbIds?.[0] || '',
      ).trim();
      if (!seriesId || activeTab !== 'diagnostico') return;
      setLabCertificationLoading(true);
      setLabCertificationError(null);
      const params = new URLSearchParams({
        seriesId,
        gate: 'INITIAL_DIAGNOSTIC',
      });
      void apiFetch(`/api/v1/workshop/lab-certification?${params}`)
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as LabValidationResult & {
            error?: string;
          };
          if (!res.ok) throw new Error(data?.error || 'No se pudo consultar TC-LAB');
          setLabCertification(data);
        })
        .catch((err) => {
          setLabCertification(null);
          setLabCertificationError(err instanceof Error ? err.message : 'Error de comunicación con TC-LAB');
        })
        .finally(() => setLabCertificationLoading(false));
    };
  }, [activeTab, selectedForOperation]);

  useEffect(() => {
    let cancelled = false;
    const target = Array.isArray(selectedForOperation) ? null : selectedForOperation;
    const seriesId = String(target?.seriesId || target?.all_dbIds?.[0] || '').trim();
    if (!seriesId || activeTab !== 'diagnostico') {
      setLabCertification(null);
      setLabCertificationError(null);
      setLabCertificationLoading(false);
      return;
    }
    setLabCertificationLoading(true);
    setLabCertificationError(null);
    const params = new URLSearchParams({ seriesId, gate: 'INITIAL_DIAGNOSTIC' });
    void apiFetch(`/api/v1/workshop/lab-certification?${params}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as LabValidationResult & { error?: string };
        if (!res.ok) throw new Error(data?.error || 'No se pudo consultar TC-LAB');
        if (!cancelled) setLabCertification(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLabCertification(null);
          setLabCertificationError(
            err instanceof Error ? err.message : 'Error de comunicación con TC-LAB',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLabCertificationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedForOperation]);

  const refreshLabBatch = useMemo(() => {
    return () => {
      if (!Array.isArray(selectedForOperation) || activeTab !== 'diagnostico') return;
      const seriesIds = selectedForOperation
        .map((item) => String(item.seriesId || item.all_dbIds?.[0] || '').trim())
        .filter(Boolean);
      if (seriesIds.length === 0) return;
      setLabBatchLoading(true);
      setLabBatchError(null);
      void apiFetch('/api/v1/workshop/lab-certification/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ series_ids: seriesIds, gate: 'INITIAL_DIAGNOSTIC' }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as LabBatchSummary & { error?: string };
          if (!res.ok) throw new Error(data?.error || 'No se pudo consultar TC-LAB');
          setLabBatch(data);
        })
        .catch((err) => {
          setLabBatch(null);
          setLabBatchError(err instanceof Error ? err.message : 'Error de comunicación con TC-LAB');
        })
        .finally(() => setLabBatchLoading(false));
    };
  }, [activeTab, selectedForOperation]);

  useEffect(() => {
    let cancelled = false;
    if (!Array.isArray(selectedForOperation) || activeTab !== 'diagnostico') {
      setLabBatch(null);
      setLabBatchError(null);
      setLabBatchLoading(false);
      return;
    }
    const seriesIds = selectedForOperation
      .map((item) => String(item.seriesId || item.all_dbIds?.[0] || '').trim())
      .filter(Boolean);
    if (seriesIds.length === 0) {
      setLabBatch(null);
      return;
    }
    setLabBatchLoading(true);
    setLabBatchError(null);
    void apiFetch('/api/v1/workshop/lab-certification/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ series_ids: seriesIds, gate: 'INITIAL_DIAGNOSTIC' }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as LabBatchSummary & { error?: string };
        if (!res.ok) throw new Error(data?.error || 'No se pudo consultar TC-LAB');
        if (!cancelled) setLabBatch(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLabBatch(null);
          setLabBatchError(err instanceof Error ? err.message : 'Error de comunicación con TC-LAB');
        }
      })
      .finally(() => {
        if (!cancelled) setLabBatchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedForOperation]);

  useEffect(() => {
    let cancelled = false;
    const target = Array.isArray(selectedForOperation)
      ? null
      : selectedForOperation;
    const osId = target?.dbId || target?.groupId || target?.service_order_id;
    if (!osId || activeTab !== 'diagnostico') {
      setPrediagnostico(null);
      setPrediagnosticoItems([]);
      setPrediagnosticoMissing(false);
      setPrediagnosticoLoading(false);
      setShowPrediagnosticoDetail(false);
      return;
    }
    setShowPrediagnosticoDetail(false);

    setPrediagnosticoLoading(true);
    setPrediagnosticoMissing(false);
    const params = new URLSearchParams({ serviceOrderId: String(osId) });
    if (target?.techId) params.set('techId', String(target.techId));
    if (target?.brandId) params.set('brandId', String(target.brandId));
    if (target?.modelId) params.set('modelId', String(target.modelId));

    void apiFetch(`/api/v1/backoffice/prediagnostico?${params}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'No se pudo cargar prediagnóstico');
        if (cancelled) return;
        const item = data.item as Record<string, unknown> | null;
        const catalog = Array.isArray(data.items) ? (data.items as PrediagnosticoCatalogItem[]) : [];
        setPrediagnosticoItems(catalog);
        if (!item) {
          setPrediagnostico(null);
          setPrediagnosticoMissing(true);
          return;
        }
        const rawNotes = String(item.notes ?? item.observaciones ?? '');
        const actorRaw = String(
          item.updatedByName ??
            item.actualizado_por_nombre ??
            item.createdByName ??
            item.creado_por_nombre ??
            '',
        );
        const isBackfill =
          isPrediagnosticoBackfillNoise(rawNotes) || isPrediagnosticoBackfillNoise(actorRaw);
        const cleanNotes = displayPrediagnosticoObservaciones(rawNotes);
        const performedAtRaw = String(item.updatedAt ?? item.actualizado_en ?? item.createdAt ?? item.creado_en ?? '');
        setPrediagnostico({
          shellClass: String(item.shellClass ?? item.clase_carcasa ?? '') || null,
          cosmetics: (item.cosmetics as Record<string, string>) ||
            (item.detalles_cosmeticos as Record<string, string>) ||
            {},
          functionChecks: (item.functionChecks as Record<string, string>) ||
            (item.funcionamiento as Record<string, string>) ||
            {},
          verdict: String(item.verdict ?? item.dictamen ?? '') || null,
          notes: isBackfill || isPrediagnosticoBackfillNoise(cleanNotes) ? '' : cleanNotes,
          operatorName: isBackfill ? '' : actorRaw,
          performedAt: isBackfill || !performedAtRaw ? null : performedAtRaw,
        });
        setPrediagnosticoMissing(false);
        if (!cosmeticClass && item.shellClass) {
          setCosmeticClass(String(item.shellClass).toUpperCase());
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPrediagnostico(null);
          setPrediagnosticoMissing(true);
        }
      })
      .finally(() => {
        if (!cancelled) setPrediagnosticoLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // cosmeticClass / setCosmeticClass solo para prefijo inicial; no re-fetch al cambiar clase
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedForOperation, activeTab]);

  const reloadPartStatus = async (osId: string) => {
    const status = await fetchOsPartStatus(String(osId));
    setPartStatus({
      hasOpenRequest: Boolean(status.hasOpenRequest),
      pendingReturns: status.pendingReturns || [],
      canAdvance: Boolean(status.canAdvance),
      dispatchedParts: collectDispatchedParts(status.requests),
    });
  };

  useEffect(() => {
    let cancelled = false;
    const target = Array.isArray(selectedForOperation)
      ? selectedForOperation[0]
      : selectedForOperation;
    const osId = target?.dbId || target?.groupId;
    if (!osId || (activeTab !== 'reparacion' && activeTab !== 'l3' && activeTab !== 'qc')) {
      setPartStatus(null);
      return;
    }
    (async () => {
      try {
        const status = await fetchOsPartStatus(String(osId));
        if (!cancelled) {
          setPartStatus({
            hasOpenRequest: Boolean(status.hasOpenRequest),
            pendingReturns: status.pendingReturns || [],
            canAdvance: Boolean(status.canAdvance),
            dispatchedParts: collectDispatchedParts(status.requests),
          });
        }
      } catch {
        if (!cancelled) setPartStatus(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedForOperation, activeTab]);

  const handleReceipt = async (part: DispatchedPart, received: boolean) => {
    const target = Array.isArray(selectedForOperation)
      ? selectedForOperation[0]
      : selectedForOperation;
    const osId = target?.dbId || target?.groupId;
    setReceiptBusyId(part.id);
    try {
      await confirmDispatchItemReceiptApi(part.id, received);
      if (received) {
        notify.success('Pieza marcada como recibida');
      } else {
        notify.warning('Caso marcado: no recibió la pieza', {
          description: 'Se envió notificación a Bodega.',
        });
      }
      if (osId) await reloadPartStatus(String(osId));
    } catch (error) {
      notify.error('No se pudo registrar la recepción', {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setReceiptBusyId(null);
    }
  };

  const handleReturnGood = async (part: DispatchedPart) => {
    const target = Array.isArray(selectedForOperation)
      ? selectedForOperation[0]
      : selectedForOperation;
    const osId = target?.dbId || target?.groupId;
    const ok = await confirmDialog({
      title: 'Devolver pieza buena a bodega',
      message: `${part.sku}${part.name ? ` · ${part.name}` : ''} volverá al stock (${part.qty} unidad(es)) sin pasar por Bodega Mala.`,
      confirmText: 'Devolver a stock',
      cancelText: 'Cancelar',
    });
    if (!ok) return;
    setReceiptBusyId(part.id);
    try {
      await returnUnusedGoodPartApi(part.id);
      notify.success('Pieza buena reingresada a stock', {
        description: 'El movimiento quedó en Historial de Bodega.',
      });
      if (osId) await reloadPartStatus(String(osId));
    } catch (error) {
      notify.error('No se pudo devolver la pieza', {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setReceiptBusyId(null);
    }
  };

  const canPrintKaonLabel = useMemo(() => {
    if (!selectedForOperation || Array.isArray(selectedForOperation)) return false;
    if (activeTab !== 'qc') return false;
    return isKaonQcPrintableModel(
      String(selectedForOperation.modelo || ''),
      String(selectedForOperation.marca || '')
    );
  }, [activeTab, selectedForOperation]);

  const claroQcLoteInput = useMemo(() => {
    if (!selectedForOperation || Array.isArray(selectedForOperation)) return null;
    const item = selectedForOperation;
    return {
      sn: String(item.sn || ''),
      all_sns: Array.isArray(item.all_sns)
        ? item.all_sns.map((s: string) => String(s || ''))
        : [],
      series_sap_by_sn: item.series_sap_by_sn as Record<string, string | null> | undefined,
      passed_repair: Boolean(item.passed_repair),
      passed_reacond: Boolean(item.passed_reacond),
      current_repairs: Array.isArray(item.current_repairs)
        ? item.current_repairs.map(String).filter(Boolean)
        : [],
      current_reacondicionado: Array.isArray(item.current_reacondicionado)
        ? item.current_reacondicionado.map(String).filter(Boolean)
        : [],
      reparacionLabel: String(item.reparacionLabel || ''),
      reacondicionadoLabel: String(item.reacondicionadoLabel || ''),
      pending_repair_ids:
        activeTab === 'qc' ? selectedDiagnostics.map(String).filter(Boolean) : [],
    };
  }, [activeTab, selectedDiagnostics, selectedForOperation]);

  const claroLoteTreatment = useMemo(() => {
    if (!claroQcLoteInput) return null;
    return resolveClaroLoteTreatment(claroQcLoteInput);
  }, [claroQcLoteInput]);

  const claroLoteSerial = useMemo(() => {
    if (!claroQcLoteInput) return '';
    return resolveSapBarcodeSerial(claroQcLoteInput);
  }, [claroQcLoteInput]);

  const canPrintClaroLoteLabel = useMemo(() => {
    if (activeTab !== 'qc' || !claroQcLoteInput) return false;
    return Boolean(claroLoteTreatment && claroLoteSerial);
  }, [activeTab, claroQcLoteInput, claroLoteSerial, claroLoteTreatment]);

  const claroLotePrintBlockReason = useMemo(() => {
    if (activeTab !== 'qc' || !claroQcLoteInput) return null;
    return explainClaroLotePrintBlock({
      treatment: claroLoteTreatment,
      serial: claroLoteSerial,
    });
  }, [activeTab, claroQcLoteInput, claroLoteSerial, claroLoteTreatment]);

  const drawerTscPrintBlockReason = useMemo(() => {
    if (activeTab !== 'qc') return null;
    if (qcTscLabelKind === 'lote_manual') {
      return explainManualLoteInvalid(qcManualLote);
    }
    return claroLotePrintBlockReason;
  }, [activeTab, claroLotePrintBlockReason, qcManualLote, qcTscLabelKind]);

  const drawerTscCanPrint = useMemo(() => {
    if (activeTab !== 'qc') return false;
    if (qcTscLabelKind === 'lote_manual') return isValidManualLoteCode(qcManualLote);
    return canPrintClaroLoteLabel;
  }, [activeTab, canPrintClaroLoteLabel, qcManualLote, qcTscLabelKind]);

  const handleDrawerQcTscPrint = async () => {
    if (qcTscLabelKind === 'lote_manual') {
      try {
        const printed = await printClaroManualBatchLabels(qcManualLote, 1, {
          onInvalid: (msg) => notify.warning('Lote inválido', { description: msg }),
          onBarcodeError: () => notify.error('No se pudo generar el código de barras.'),
        });
        if (printed > 0) notify.success('Etiqueta ST-CLARO enviada a impresión');
      } catch (err) {
        console.error(err);
        notify.error('Error al imprimir etiqueta de lote');
      }
      return;
    }
    await handlePrintClaroLoteLabel();
  };

  const handlePrintClaroLoteLabel = async () => {
    if (!claroQcLoteInput) return;
    try {
      await printClaroQcLoteLabel(
        claroQcLoteInput,
        {
          onEmpty: () =>
            notify.warning('Sin serie para código de barras', {
              description: 'Capture S1–S4 o verifique integración SAP.',
            }),
          onMissingTreatment: () =>
            notify.warning('Sin tratamiento RC/RP', {
              description:
                'El historial del equipo debe mostrar RC (reacondicionado) o RP (reparación) antes de imprimir la etiqueta de lote.',
            }),
          onMissingSapSerial: () =>
            notify.warning('Serie sin Validado SAP', {
              description: 'Se imprimirá la mejor serie disponible; confirme con el G985 si aplica.',
            }),
          onBarcodeError: () => notify.error('No se pudo generar el código de barras.'),
        },
      );
    } catch (err) {
      console.error(err);
      notify.error('Error al imprimir etiqueta de lote');
    }
  };

  const handlePrintKaonLabel = async () => {
    if (!selectedForOperation || Array.isArray(selectedForOperation)) return;
    try {
      await printKaonQcLabel(
        {
          modelo: String(selectedForOperation.modelo || ''),
          marca: String(selectedForOperation.marca || ''),
          sn: String(selectedForOperation.sn || ''),
          all_sns: Array.isArray(selectedForOperation.all_sns)
            ? selectedForOperation.all_sns.map((s: string) => String(s || ''))
            : [],
        },
        {
          onEmpty: () =>
            notify.warning('Sin series para imprimir', {
              description: 'El equipo no tiene serial/MAC capturados.',
            }),
          onUnsupportedModel: () =>
            notify.warning('Modelo no soportado', {
              description: 'La impresión de label aplica solo a CG-2200 y CG-3000.',
            }),
          onBarcodeError: () =>
            notify.error('No se pudo generar la etiqueta de impresión.'),
        }
      );
    } catch (err) {
      console.error(err);
      notify.error('Error al imprimir label');
    }
  };

  return (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[#181c3a]/40 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
          <Card className="max-w-3xl w-full max-h-[94vh] my-2 sm:my-4 shadow-xl animate-rise-in p-0 flex flex-col overflow-hidden">
            <div className={`px-4 py-3 text-white flex items-start justify-between gap-2 shrink-0 ${
              activeTab === 'diagnostico' ? 'bg-amber-500' :
              activeTab === 'reparacion' ? 'bg-blue-500' :
              activeTab === 'reacondicionado' ? 'bg-emerald-500' :
              activeTab === 'qc' ? 'bg-purple-500' :
              activeTab === 'l3' ? 'bg-orange-500' :
              activeTab === 'scraps' ? 'bg-rose-500' :
              activeTab === 'listo' ? 'bg-teal-500' :
              'bg-[#181c3a]'
            }`}>
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="bg-white/20 p-1.5 rounded-lg backdrop-blur-sm shrink-0">
                  <Stethoscope className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <Badge variant="blue" className="bg-white/20 text-white font-black text-xs uppercase border-none backdrop-blur-sm px-1.5 py-0">
                      {Array.isArray(selectedForOperation)
                        ? `MASIVO · ${selectedForOperation.length} eq.`
                        : selectedForOperation.id}
                    </Badge>
                    <span className="text-sm font-bold text-white uppercase tracking-wide">
                      {activeTab === 'diagnostico' ? 'Diagnóstico' : activeTab === 'reparacion' ? 'Reparación' : activeTab === 'qc' ? 'QC' : activeTab === 'reacondicionado' ? 'Reacond.' : 'Operación'}
                    </span>
                    
                    {!Array.isArray(selectedForOperation) && (
                      <div className="flex gap-1 flex-wrap">
                        <Badge variant="slate" className={`border-none font-black text-sm uppercase px-1.5 py-0 ${selectedForOperation.ingress_count > 1 ? 'bg-amber-500 text-white' : 'bg-black/40 text-white'}`}>
                          {selectedForOperation.ingress_count === 1 ? '1° ing.' : `${selectedForOperation.ingress_count}° ing.`}
                        </Badge>
                        <Badge variant="slate" className="bg-black/40 text-white border-none font-black text-sm uppercase px-1.5 py-0">
                          {selectedForOperation.etapa}
                        </Badge>
                      </div>
                    )}
                  </div>
                  <h3 className="text-base font-black leading-tight truncate">
                    {Array.isArray(selectedForOperation) ? 'Varios equipos' : selectedForOperation.modelo}
                    <span className="text-white/90 font-mono text-sm font-bold block sm:inline sm:ml-2 truncate">
                      {Array.isArray(selectedForOperation) ? '' : selectedForOperation.sn}
                    </span>
                  </h3>
                </div>
              </div>
              <button 
                onClick={() => {
                  setSelectedForOperation(null);
                  setDiagnosticResult(null);
                  setDiagnosticNotes('');
                  setFunctionalChecks({});
                  setCosmeticClass(null);
                  setLabelStatus(null);
                  setQcEtiqueta(null);
                  setQcSello(null);
                  setQcChecklist(null);
                  setQcLegible(null);
                  setReacondTests([]);
                }}  
                className="text-white/80 hover:text-white p-1 hover:bg-white/20 rounded-lg transition-all shrink-0 text-lg leading-none"
              >✕</button>
            </div>

            <div className="p-4 bg-slate-50/80 space-y-3.5 overflow-y-auto flex-1 min-h-0">

              {(activeTab === 'reparacion' || activeTab === 'l3') &&
                onRequestPart &&
                !Array.isArray(selectedForOperation) && (
                <div className="flex flex-col gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 w-full gap-1.5 border-blue-200 bg-blue-50 text-[13px] font-black uppercase text-blue-700"
                    onClick={onRequestPart}
                  >
                    <PackagePlus className="h-3.5 w-3.5" />
                    Solicitar pieza (opcional)
                  </Button>
                  {partStatus && partStatus.dispatchedParts.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                      <p className="mb-1.5 text-xs font-black uppercase tracking-wide text-slate-700">
                        Piezas despachadas a esta OS
                      </p>
                      <ul className="space-y-1">
                        {partStatus.dispatchedParts.map((part) => (
                          <li
                            key={part.id}
                            className="space-y-1 border-b border-slate-100 pb-1.5 last:border-b-0 last:pb-0"
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                              <span className="text-[13px] font-bold text-slate-700">
                                <span className="font-mono">{part.sku}</span>
                                {part.name ? ` · ${part.name}` : ''}
                                {part.qty > 1 ? ` ×${part.qty}` : ''}
                              </span>
                              <span className="text-xs font-semibold text-slate-500">
                                {formatDispatchDate(part.dispatchedAt)}
                                {part.dispatchNumber ? ` · ${part.dispatchNumber}` : ''}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-xs font-black uppercase text-slate-400">
                                ¿Recibiste la pieza?
                              </span>
                              <Button
                                size="sm"
                                className="h-6 px-2 text-xs font-black uppercase"
                                disabled={receiptBusyId === part.id}
                                variant={part.receiptStatus === 'RECEIVED' ? 'primary' : 'outline'}
                                onClick={() => void handleReceipt(part, true)}
                              >
                                Sí
                              </Button>
                              <Button
                                size="sm"
                                className="h-6 px-2 text-xs font-black uppercase text-rose-600"
                                disabled={receiptBusyId === part.id}
                                variant={part.receiptStatus === 'NOT_RECEIVED' ? 'primary' : 'outline'}
                                onClick={() => void handleReceipt(part, false)}
                              >
                                No
                              </Button>
                              {part.receiptStatus === 'RECEIVED' && (
                                <span className="text-xs font-black uppercase text-emerald-600">Recibida</span>
                              )}
                              {part.receiptStatus === 'NOT_RECEIVED' && (
                                <span className="text-xs font-black uppercase text-rose-600">
                                  No recibida · Bodega notificada
                                </span>
                              )}
                              {part.unusedReturned && (
                                <span className="text-xs font-black uppercase text-emerald-700">
                                  Devuelta a stock (buena)
                                </span>
                              )}
                              {!part.unusedReturned && part.receiptStatus !== 'NOT_RECEIVED' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-xs font-black uppercase"
                                  disabled={receiptBusyId === part.id}
                                  onClick={() => void handleReturnGood(part)}
                                >
                                  Devolver buena
                                </Button>
                              )}
                              {part.returnRequired && (
                                <span
                                  className={`text-xs font-black uppercase ${
                                    part.returnStatus === 'PENDING' ? 'text-amber-600' : 'text-emerald-600'
                                  }`}
                                >
                                  {part.returnStatus === 'PENDING'
                                    ? 'Retorno pendiente'
                                    : 'Retorno entregado'}
                                </span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {partStatus && (partStatus.hasOpenRequest || partStatus.pendingReturns.length > 0) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[13px] font-semibold text-amber-800">
                      {partStatus.hasOpenRequest && (
                        <p>Solicitud de piezas abierta. Es informativa y no bloquea completar la reparación.</p>
                      )}
                      {partStatus.pendingReturns.length > 0 && (
                        <p>
                          Retorno pendiente: {partStatus.pendingReturns.length} pieza(s) por entregar en
                          Bodega Mala. Es informativo y no bloquea completar la reparación.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}


              {/* 1. PRE-DIAGNÓSTICO (clasificación de recepción / backoffice) */}
              {activeTab === 'diagnostico' && !Array.isArray(selectedForOperation) ? (
                <div className="bg-violet-50 p-3 rounded-xl shadow-sm border border-violet-200 space-y-2">
                  <h4 className="text-sm font-black uppercase tracking-wide text-violet-800 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4" />
                    1. Pre-diagnóstico
                  </h4>
                  {prediagnosticoLoading ? (
                    <p className="text-[13px] font-bold text-violet-600/80 flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Cargando clasificación…
                    </p>
                  ) : prediagnostico ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-violet-200 px-2.5 py-1.5 text-[12px] font-bold text-slate-800">
                          <span className="text-[10px] uppercase tracking-wide text-violet-600">Dictamen</span>
                          {labelPrediagnosticoDictamen(String(prediagnostico.verdict || '—'))}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-violet-200 px-2.5 py-1.5 text-[12px] font-bold text-slate-800">
                          <span className="text-[10px] uppercase tracking-wide text-violet-600">Clase</span>
                          {prediagnostico.shellClass || '—'}
                        </span>
                      </div>
                      {prediagnostico.operatorName &&
                      !isPrediagnosticoBackfillNoise(prediagnostico.operatorName) ? (
                        <p className="text-[11px] font-semibold text-violet-900/80">
                          Por {prediagnostico.operatorName}
                          {prediagnostico.performedAt
                            ? ` · ${new Date(prediagnostico.performedAt).toLocaleString('es-GT')}`
                            : ''}
                        </p>
                      ) : null}
                      {(() => {
                        const cosmeticEntries = Object.entries(prediagnostico.cosmetics || {});
                        const functionEntries = Object.entries(prediagnostico.functionChecks || {});
                        const hasDetail =
                          cosmeticEntries.length > 0 ||
                          functionEntries.length > 0 ||
                          (Boolean(prediagnostico.notes.trim()) &&
                            !isPrediagnosticoBackfillNoise(prediagnostico.notes));
                        if (!hasDetail) return null;

                        const nameById = new Map(
                          prediagnosticoItems.map((it) => [String(it.id), String(it.name || it.id)]),
                        );

                        const renderGroup = (
                          title: string,
                          entries: [string, string][],
                        ) => {
                          if (entries.length === 0) return null;
                          return (
                            <div className="rounded-lg border border-violet-100 bg-white overflow-hidden">
                              <div className="bg-violet-100/70 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-violet-800">
                                {title}
                              </div>
                              <table className="w-full text-left text-[12px]">
                                <thead className="bg-violet-50 text-[10px] uppercase font-black text-violet-700">
                                  <tr>
                                    <th className="px-2.5 py-1.5">Ítem</th>
                                    <th className="px-2.5 py-1.5 w-16 text-center">Res.</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-violet-50">
                                  {entries.map(([id, value]) => {
                                    const label = nameById.get(String(id)) || String(id);
                                    const shown = formatPrediagCheckValue(value);
                                    return (
                                      <tr key={`${title}-${id}`}>
                                        <td className="px-2.5 py-1.5 font-semibold text-slate-700">
                                          {label}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-center">
                                          <span
                                            className={`inline-block min-w-[2rem] rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${
                                              shown === 'Sí'
                                                ? 'bg-emerald-50 text-emerald-700'
                                                : shown === 'No'
                                                  ? 'bg-rose-50 text-rose-700'
                                                  : 'bg-slate-50 text-slate-600'
                                            }`}
                                          >
                                            {shown}
                                          </span>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          );
                        };

                        return (
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={() => setShowPrediagnosticoDetail((v) => !v)}
                              className="w-full flex items-center justify-between rounded-lg border border-violet-200 bg-white px-3 py-2 text-left hover:bg-violet-50 transition-colors"
                            >
                              <span className="text-[12px] font-black uppercase tracking-wide text-violet-800">
                                {showPrediagnosticoDetail ? 'Ocultar detalle' : 'Mostrar detalle'}
                                <span className="ml-2 font-bold normal-case tracking-normal text-violet-600">
                                  ({cosmeticEntries.length + functionEntries.length} ítems
                                  {prediagnostico.verdict
                                    ? ` · ${labelPrediagnosticoDictamen(String(prediagnostico.verdict))}`
                                    : ''}
                                  )
                                </span>
                              </span>
                              <ChevronDown
                                className={`w-4 h-4 text-violet-600 transition-transform ${
                                  showPrediagnosticoDetail ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {showPrediagnosticoDetail ? (
                              <div className="space-y-2 animate-in slide-in-from-top-1 fade-in duration-150">
                                {renderGroup('Cosmético', cosmeticEntries)}
                                {renderGroup('Funcionamiento', functionEntries)}
                                {prediagnostico.notes.trim() &&
                                !isPrediagnosticoBackfillNoise(prediagnostico.notes) ? (
                                  <p className="text-[12px] font-medium text-slate-700 bg-white border border-violet-100 rounded-lg px-2.5 py-2">
                                    <span className="text-[10px] font-black uppercase text-violet-600 block mb-0.5">
                                      Observaciones
                                    </span>
                                    {prediagnostico.notes}
                                  </p>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    <p className="text-[13px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                      {prediagnosticoMissing
                        ? 'Sin pre-diagnóstico registrado para esta OS. Complete el prediagnóstico en Recepción/Backoffice.'
                        : 'Sin datos de pre-diagnóstico.'}
                    </p>
                  )}
                </div>
              ) : null}

              {activeTab === 'diagnostico' && !Array.isArray(selectedForOperation) ? (
                <LabCertificationStatus
                  loading={labCertificationLoading}
                  error={labCertificationError}
                  result={labCertification}
                  onRefresh={refreshLabCertification}
                />
              ) : null}

              {activeTab === 'diagnostico' && Array.isArray(selectedForOperation) ? (
                <LabCertificationBatchStatus
                  loading={labBatchLoading}
                  error={labBatchError}
                  summary={labBatch}
                  onRefresh={refreshLabBatch}
                />
              ) : null}

              {/* 2. CLASIFICACIÓN COSMÉTICA */}
              {activeTab === 'diagnostico' ? (
                <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 transition-all">
                  <button 
                    onClick={() => setIsCosmeticOpen(!isCosmeticOpen)}
                    className="w-full flex items-center justify-between group outline-none"
                  >
                    <h4 className="text-sm font-black uppercase tracking-wide text-amber-700 flex items-center gap-2">
                      <Box className="w-4 h-4 group-hover:scale-110 transition-transform" />
                      2. Clasificación Cosmética
                    </h4>
                    <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${isCosmeticOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isCosmeticOpen && (
                    <div className="grid grid-cols-4 gap-2 border-t border-slate-100 pt-3 mt-3 animate-in slide-in-from-top-2 fade-in duration-200">
                    {[
                      { val: 'A', label: 'Excelente' },
                      { val: 'B', label: 'Bueno' },
                      { val: 'C', label: 'Regular' },
                      { val: 'D', label: 'Dañado' },
                    ].map((item) => (
                      <button 
                        key={item.val}
                        onClick={() => setCosmeticClass(item.val)}
                        className={`p-2 rounded-lg border text-center transition-all flex flex-col items-center justify-center gap-0.5 ${cosmeticClass === item.val ? 'border-amber-500 bg-amber-50 shadow-sm' : 'border-slate-200 bg-transparent hover:border-amber-400'}`}
                      >
                        <span className={`text-base font-black ${cosmeticClass === item.val ? 'text-amber-500' : 'text-slate-600'}`}>{item.val}</span>
                        <span className={`text-[13px] font-bold ${cosmeticClass === item.val ? 'text-amber-700' : 'text-slate-600'}`}>{item.label}</span>
                      </button>
                    ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-slate-50 p-3 rounded-xl shadow-sm border border-slate-200">
                  <h4 className="text-xs font-black uppercase tracking-wide text-slate-700 flex items-center gap-2 mb-4">
                    <Box className="w-4 h-4" />
                    Clasificación Cosmética Inicial (Bloqueada)
                  </h4>
                  <div className="flex items-center gap-4">
                    {lockedCosmetic ? (
                      <div className="px-6 py-3 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center gap-3">
                        <span className="text-xl font-black text-slate-600">{lockedCosmetic}</span>
                        <span className="text-[13px] font-bold text-slate-600 uppercase tracking-wide">
                          {lockedCosmetic === 'A' ? 'Excelente' : lockedCosmetic === 'B' ? 'Bueno' : lockedCosmetic === 'C' ? 'Regular' : 'Dañado'}
                        </span>
                      </div>
                    ) : (
                      <p className="text-[13px] font-bold text-slate-600 uppercase tracking-wide">NO HAY CLASIFICACIÓN REGISTRADA</p>
                    )}
                  </div>
                </div>
              )}



              {/* 3. ESTADO DE LA ETIQUETA DE DATOS */}
              {activeTab === 'diagnostico' && (
              <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 transition-all">
                <button 
                  onClick={() => setIsLabelOpen(!isLabelOpen)}
                  className="w-full flex items-center justify-between group outline-none"
                >
                  <h4 className="text-sm font-black uppercase tracking-wide text-amber-700 flex items-center gap-2">
                    <Badge className="w-4 h-4 group-hover:scale-110 transition-transform" />
                    3. Estado de la Etiqueta de Datos
                  </h4>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${isLabelOpen ? 'rotate-180' : ''}`} />
                </button>

                {isLabelOpen && (
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 mt-3 animate-in slide-in-from-top-2 fade-in duration-200">
                  <button 
                    onClick={() => setLabelStatus('OK')}
                    className={`p-2 rounded-lg border text-center transition-all flex items-center justify-center ${labelStatus === 'OK' ? 'border-emerald-500 bg-emerald-50 shadow-sm' : 'border-slate-200 bg-transparent hover:border-amber-400'}`}
                  >
                    <span className={`text-xs font-black uppercase ${labelStatus === 'OK' ? 'text-emerald-600' : 'text-slate-500'}`}>Etiqueta OK</span>
                  </button>
                  <button 
                    onClick={() => setLabelStatus('MAL')}
                    className={`p-2 rounded-lg border text-center transition-all flex items-center justify-center ${labelStatus === 'MAL' ? 'border-rose-400 bg-rose-50 shadow-sm' : 'border-slate-200 bg-transparent hover:border-amber-400'}`}
                  >
                    <span className={`text-xs font-black uppercase ${labelStatus === 'MAL' ? 'text-rose-600' : 'text-slate-500'}`}>Etiqueta mal</span>
                  </button>
                  </div>
                )}
              </div>
              )}

              {/* DIAGNÓSTICO PREVIO (SOLO EN REPARACIÓN/OTROS) */}
              {activeTab !== 'diagnostico' && (
                <div className="bg-slate-50 p-3 rounded-xl shadow-sm border border-slate-200">
                  <h4 className="text-xs font-black uppercase tracking-wide text-slate-700 mb-4 flex flex-wrap items-center gap-2">
                    <AlertCircle className="w-4 h-4" />
                    Diagnóstico Inicial (Bloqueado)
                    {lockedDiagProfile && <span className="ml-auto text-xs font-black text-slate-100 bg-slate-800 px-3 py-1 rounded-full shadow-sm tracking-wide border border-slate-900">POR: {lockedDiagProfile.toUpperCase()}</span>}
                  </h4>
                  <div className="flex flex-col gap-2">
                    {(lockedDiagnostics.length > 0 ? lockedDiagnostics : diagnosticIdsForRepairGate).length > 0 ? (
                      (lockedDiagnostics.length > 0 ? lockedDiagnostics : diagnosticIdsForRepairGate).map((id: string) => {
                        const diag = catDiagnosticos.find(d => d.id === id);
                        return (
                          <div key={id} className="bg-white border border-slate-200 text-slate-600 px-4 py-3 rounded-xl shadow-sm flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-slate-300"></span>
                            <span className="text-sm font-black uppercase tracking-wide">{diag ? diag.nombre : id}</span>
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-[13px] font-bold text-slate-600 uppercase tracking-wide">NO HAY DIAGNÓSTICOS REGISTRADOS</p>
                    )}
                  </div>
                </div>
              )}

              {/* REPARACIONES PREVIAS (SOLO EN REACOND / L3 — en QC son editables abajo) */}
              {activeTab !== 'diagnostico' && activeTab !== 'reparacion' && activeTab !== 'qc' && (
                <div className="bg-slate-50 p-3 rounded-xl shadow-sm border border-slate-200 mt-2">
                  <h4 className="text-xs font-black uppercase tracking-wide text-blue-700 mb-4 flex flex-wrap items-center gap-2">
                    <Wrench className="w-4 h-4" />
                    Reparaciones Aplicadas (Bloqueado)
                    {lockedRepProfile && <span className="ml-auto text-xs font-black text-slate-100 bg-slate-800 px-3 py-1 rounded-full shadow-sm tracking-wide border border-slate-900">POR: {lockedRepProfile.toUpperCase()}</span>}
                  </h4>
                  <div className="flex flex-col gap-2">
                    {activeTab === 'reacondicionado' ? (
                      <div className="bg-white border border-blue-200 text-blue-700 px-4 py-3 rounded-xl shadow-sm flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                        <span className="text-sm font-black uppercase tracking-wide">MASTER RESET</span>
                      </div>
                    ) : lockedRepairs && lockedRepairs.length > 0 ? (
                      lockedRepairs.map((id: string) => {
                        const rep = catReparaciones.find(r => r.id === id);
                        return (
                          <div key={id} className="bg-white border border-blue-200 text-blue-700 px-4 py-3 rounded-xl shadow-sm flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                            <span className="text-sm font-black uppercase tracking-wide">{rep ? rep.nombre : id}</span>
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-[13px] font-bold text-slate-600 uppercase tracking-wide">NO HAY REPARACIONES REGISTRADAS</p>
                    )}
                  </div>
                </div>
              )}

              {/* 4. FALLAS O REPARACIONES */}
              {(activeTab === 'diagnostico' || activeTab === 'reparacion' || activeTab === 'l3' || activeTab === 'qc') && (
              <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 transition-all">
                <button 
                  onClick={() => setIsDiagnosticsOpen(!isDiagnosticsOpen)}
                  className="w-full flex items-center justify-between group outline-none"
                >
                  <h4 className={`text-sm font-black uppercase tracking-wide flex items-center gap-2 ${activeTab === 'diagnostico' ? 'text-amber-700' : activeTab === 'l3' ? 'text-orange-700' : activeTab === 'qc' ? 'text-purple-700' : 'text-blue-700'}`}>
                    {activeTab === 'diagnostico' ? <AlertCircle className="w-4 h-4 group-hover:scale-110 transition-transform" /> : <Wrench className="w-4 h-4 group-hover:scale-110 transition-transform" />}
                    {activeTab === 'diagnostico'
                      ? '4. Fallas Encontradas (Catálogo)'
                      : activeTab === 'l3'
                        ? '4. Reparaciones L3 (Catálogo)'
                        : activeTab === 'qc'
                          ? '4. Reparaciones Aplicadas (Editable en QC)'
                          : '4. Reparaciones Aplicadas (Catálogo)'}
                  </h4>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${isDiagnosticsOpen ? 'rotate-180' : ''}`} />
                </button>
                
                {isDiagnosticsOpen && (() => {
                  const optionsList = activeTab === 'diagnostico' ? availableDiagnostics : availableRepairs;
                  const repairGateMessage =
                    activeTab === 'reparacion' || activeTab === 'l3' || activeTab === 'qc'
                      ? diagnosticIdsForRepairGate.length === 0
                        ? 'Registre el diagnóstico inicial antes de aplicar reparaciones.'
                        : availableRepairs.length === 0
                          ? operationItems.length > 1
                            ? 'Ninguna reparación es válida para todos los equipos seleccionados.'
                            : 'No hay reparaciones configuradas para este diagnóstico. Revise Configuración → Catálogo Taller.'
                          : null
                      : null;

                  return (
                  <div className="mt-6 border-t border-slate-100 pt-6 animate-in slide-in-from-top-2 fade-in duration-200">
                    <p className="text-[13px] font-bold text-slate-600 mb-4 uppercase tracking-wide">
                      {activeTab === 'diagnostico'
                        ? 'Seleccione hasta 3 diagnósticos'
                        : activeTab === 'qc'
                          ? 'Corrija la reparación registrada (hasta 3) — p. ej. CAMBIO DE LED / AJUSTE DE LED'
                          : 'Seleccione hasta 3 reparaciones'}
                    </p>
                    {repairGateMessage ? (
                      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-bold uppercase tracking-wide text-amber-700">
                        {repairGateMessage}
                      </p>
                    ) : null}
                    
                    <div className="flex flex-col gap-4">
                      <select
                        className={`w-full bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs font-black uppercase text-slate-700 outline-none shadow-sm ${activeTab === 'diagnostico' ? 'focus:border-amber-400' : 'focus:border-blue-400'}`}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val && !selectedDiagnostics.includes(val)) {
                            if (selectedDiagnostics.length < 3) {
                              setSelectedDiagnostics([...selectedDiagnostics, val]);
                            } else {
                              notify.warning(`Solo puedes agregar un máximo de 3 ${activeTab === 'diagnostico' ? 'diagnósticos' : 'reparaciones'}.`);
                            }
                          }
                          e.target.value = ''; // reset
                        }}
                        defaultValue=""
                      >
                        <option value="" disabled>
                          {activeTab === 'diagnostico' ? 'SELECCIONAR FALLA DE LA LISTA...' : 'SELECCIONAR REPARACIÓN DE LA LISTA...'}
                        </option>
                        {optionsList.map(item => (
                          <option key={item.id} value={item.id} disabled={selectedDiagnostics.includes(item.id)}>
                            {item.nombre}
                          </option>
                        ))}
                      </select>

                      {optionsList.length === 0 && (
                         <span className="text-xs font-bold text-slate-600">
                           No hay {activeTab === 'diagnostico' ? 'diagnósticos' : 'reparaciones vinculadas'} configurados en el catálogo.
                         </span>
                      )}

                      <div className="flex flex-col gap-2">
                        {selectedDiagnostics.map(id => {
                          const item = optionsList.find(d => d.id === id);
                          if (!item) return null;
                          return (
                            <div key={id} className={`flex items-center justify-between border px-4 py-3 rounded-xl shadow-sm ${
                              activeTab === 'diagnostico' 
                                ? 'bg-amber-50 border-amber-200 text-amber-700' 
                                : 'bg-blue-50 border-blue-200 text-blue-700'
                            }`}>
                              <span className="text-sm font-black uppercase tracking-wide">{item.nombre}</span>
                              <button 
                                onClick={() => setSelectedDiagnostics(selectedDiagnostics.filter(sid => sid !== id))} 
                                className={`transition-colors ${activeTab === 'diagnostico' ? 'text-amber-500 hover:text-rose-500' : 'text-blue-500 hover:text-rose-500'}`}
                              >
                                <XCircle className="w-5 h-5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  );
                })()}
              </div>
              )}

              {/* FORMULARIO DE CONTROL DE CALIDAD */}
              {activeTab === 'qc' && (
                <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                  <h4 className="text-xs font-black uppercase tracking-wide text-purple-700 flex items-center gap-2">
                    <Activity className="w-4 h-4" />
                    Detalle de Control de Calidad
                  </h4>
                  <div className="flex flex-col items-stretch gap-2 flex-shrink-0 w-full sm:max-w-md sm:ml-auto">
                    <ClaroTscPrintControls
                      labelKind={qcTscLabelKind}
                      onLabelKindChange={setQcTscLabelKind}
                      manualLote={qcManualLote}
                      onManualLoteChange={setQcManualLote}
                      printCount={1}
                      canPrint={drawerTscCanPrint}
                      blockReason={drawerTscPrintBlockReason}
                      onPrint={() => void handleDrawerQcTscPrint()}
                      selectionCount={1}
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                    {canPrintKaonLabel ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          void handlePrintKaonLabel();
                        }}
                        className="text-[13px] font-black uppercase tracking-wider text-white bg-[#181c3a] hover:bg-slate-800 px-4 py-2 rounded-xl transition-all border border-[#181c3a] shadow-sm hover:shadow active:scale-95 inline-flex items-center gap-1.5"
                        title="Imprimir label del equipo (CG-2200 / CG-3000)"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Label KAON
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setQcEtiqueta('SI');
                        setQcSello('SI');
                        setQcChecklist('SI');
                        setQcLegible('SI');
                      }}
                      className="text-[13px] font-black uppercase tracking-wide text-purple-700 bg-purple-50 hover:bg-purple-100 px-4 py-2 rounded-xl transition-all border border-purple-200 shadow-sm hover:shadow active:scale-95"
                    >
                      Marcar Todos SÍ
                    </button>
                    </div>
                  </div>
                </div>
                  
                  <div className="grid grid-cols-1 gap-4">
                    {/* Cambio de Etiqueta */}
                    <div className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200 transition-colors hover:border-purple-200">
                      <span className="text-xs font-bold text-slate-700">Cambio de Etiqueta</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcEtiqueta('SI'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcEtiqueta === 'SI' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>SÍ</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcEtiqueta('NO'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcEtiqueta === 'NO' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>NO</button>
                      </div>
                    </div>
                    {/* Sello de Seguridad */}
                    <div className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200 transition-colors hover:border-purple-200">
                      <span className="text-xs font-bold text-slate-700">Sello de Seguridad</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcSello('SI'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcSello === 'SI' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>SÍ</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcSello('NO'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcSello === 'NO' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>NO</button>
                      </div>
                    </div>
                    {/* Check List Funcional */}
                    <div className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200 transition-colors hover:border-purple-200">
                      <span className="text-xs font-bold text-slate-700">Check List</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcChecklist('SI'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcChecklist === 'SI' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>SÍ</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcChecklist('NO'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcChecklist === 'NO' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>NO</button>
                      </div>
                    </div>
                    {/* Datos Legibles */}
                    <div className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200 transition-colors hover:border-purple-200">
                      <span className="text-xs font-bold text-slate-700">Datos Legibles</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcLegible('SI'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcLegible === 'SI' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>SÍ</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); setQcLegible('NO'); }} className={`w-16 py-2 rounded-xl text-xs font-black transition-all ${qcLegible === 'NO' ? 'bg-purple-600 text-white shadow-md scale-105' : 'bg-slate-50 border border-slate-200 text-slate-400 hover:border-purple-300 hover:bg-white'}`}>NO</button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* FORMULARIO DE REACONDICIONADO */}
              {activeTab === 'reacondicionado' && (() => {
                const currentTechName = selectedForOperation?.tecnologia;
                const currentModelName = selectedForOperation?.modelo;

                const currentTech = catTecnologias.find(t => t.name === currentTechName);
                const currentModel = catModelos.find(m => m.name === currentModelName);

                const REACOND_OPTIONS = catReacondicionadoTests
                  .filter(rt => {
                     if (rt.technology_ids?.length > 0 && currentTech && !rt.technology_ids.includes(currentTech.id)) return false;
                     if (rt.model_ids?.length > 0 && currentModel && !rt.model_ids.includes(currentModel.id)) return false;
                     return true;
                  })
                  .map(rt => rt.name);

                return (
                <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-3">
                  <h4 className="text-xs font-black uppercase tracking-wide text-emerald-700 flex items-center gap-2 mb-6">
                    <RefreshCw className="w-4 h-4" />
                    Pruebas de Reacondicionado
                  </h4>
                  
                  <div className="flex flex-col gap-4">
                    <div className="flex gap-2">
                      <select
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs font-black uppercase text-slate-700 outline-none shadow-sm focus:border-emerald-400"
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val && !reacondTests.includes(val)) {
                            setReacondTests([...reacondTests, val]);
                          }
                          e.target.value = ''; // reset
                        }}
                        defaultValue=""
                      >
                        <option value="" disabled>SELECCIONAR PRUEBA REALIZADA...</option>
                        {REACOND_OPTIONS.map(item => (
                          <option key={item} value={item} disabled={reacondTests.includes(item)}>
                            {item}
                          </option>
                        ))}
                      </select>
                      <button 
                        onClick={() => setReacondTests(REACOND_OPTIONS)}
                        className="shrink-0 bg-emerald-500 text-white hover:bg-emerald-600 font-black uppercase tracking-wide text-[13px] px-6 rounded-xl transition-all shadow-sm shadow-emerald-500/20 flex items-center justify-center"
                      >
                        Cargar Todas
                      </button>
                    </div>

                    <div className="flex flex-col gap-2">
                      {reacondTests.map(test => (
                        <div key={test} className="flex items-center justify-between border px-4 py-3 rounded-xl shadow-sm bg-emerald-50 border-emerald-200 text-emerald-700">
                          <span className="text-sm font-black uppercase tracking-wide">{test}</span>
                          <button 
                            onClick={() => setReacondTests(reacondTests.filter(t => t !== test))} 
                            className="transition-colors text-emerald-500 hover:text-rose-500"
                          >
                            <XCircle className="w-5 h-5" />
                          </button>
                        </div>
                      ))}
                      {reacondTests.length === 0 && (
                        <p className="text-[13px] font-bold text-slate-600 uppercase tracking-wide px-2">No se han seleccionado pruebas.</p>
                      )}
                    </div>
                  </div>
                </div>
              )})()}

              {/* Observaciones Técnicas */}
              <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
                <label className="text-sm font-black uppercase tracking-wide text-amber-700 flex items-center gap-1.5">
                  Observaciones{diagnosticResult === 'l3' ? ' / Motivo L3' : ''}
                </label>
                <textarea 
                  value={diagnosticNotes}
                  onChange={(e) => setDiagnosticNotes(e.target.value)}
                  className="w-full h-24 bg-white border border-slate-300 rounded-lg p-3 text-sm font-medium text-slate-800 placeholder:text-slate-500 outline-none focus:border-amber-500 resize-none"
                  placeholder={
                    diagnosticResult === 'l3'
                      ? 'Obligatorio si no hay diagnóstico: indique por qué se envía a L3...'
                      : 'Detalle hallazgos, componentes a cambiar o anomalías detectadas...'
                  }
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-white shrink-0 space-y-3">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <h4 className={`text-sm font-black uppercase tracking-wide mb-2 flex items-center gap-1.5 ${activeTab === 'qc' ? 'text-purple-700' : 'text-amber-700'}`}>
                  <Activity className="w-4 h-4" />
                  Resultado de evaluación
                </h4>
                {repairOutcomeBlocked ? (
                  <p className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-bold uppercase tracking-wide text-rose-700">
                    {availableRepairs.length === 0
                      ? 'No hay reparaciones válidas para el diagnóstico. Revise el catálogo antes de continuar.'
                      : 'Seleccione al menos una reparación del catálogo para habilitar el resultado.'}
                  </p>
                ) : null}
                {activeTab === 'diagnostico' && selectedDiagnostics.length > 0 && allowedDiagnosticOutcomes ? (
                  <p className="mb-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-bold text-slate-600">
                    Destinos habilitados:{' '}
                    {[...allowedDiagnosticOutcomes]
                      .map((o) => WORKSHOP_DIAGNOSTIC_OUTCOME_LABELS[o])
                      .join(' · ') || 'Ninguno — revise Configuración'}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  {(activeTab === 'qc' ? [
                    { label: 'Aceptado → Listo', value: 'listo', variant: 'text-emerald-600 border-emerald-500/30 hover:border-emerald-500 hover:bg-emerald-50' },
                    { label: 'Rechazado → Técnico', value: 'rechazado_qc', variant: 'text-rose-600 border-rose-500/30 hover:border-rose-500 hover:bg-rose-50' },
                  ] : activeTab === 'reparacion' ? [
                    { label: 'Control Calidad', value: 'control_calidad', variant: 'text-purple-600 border-purple-500/30 hover:border-purple-500 hover:bg-purple-50' },
                    { label: 'Reacondicionado', value: 'reacondicionado', variant: 'text-emerald-600 border-emerald-500/30 hover:border-emerald-500 hover:bg-emerald-50' },
                    { label: 'L3 Avanzado', value: 'l3', variant: 'text-orange-600 border-orange-500/30 hover:border-orange-500 hover:bg-orange-50' },
                    { label: 'Scraps', value: 'scraps', variant: 'text-rose-600 border-rose-500/30 hover:border-rose-500 hover:bg-rose-50' }
                  ] : activeTab === 'reacondicionado' ? [
                    // Reacondicionado → QC (no saltar a Equipo Listo).
                    { label: 'Control Calidad', value: 'control_calidad', variant: 'text-purple-600 border-purple-500/30 hover:border-purple-500 hover:bg-purple-50' },
                    { label: 'Reparación L1/L2', value: 'reparacion', variant: 'text-blue-600 border-blue-500/30 hover:border-blue-500 hover:bg-blue-50' },
                    { label: 'Reparación L3', value: 'l3', variant: 'text-orange-600 border-orange-500/30 hover:border-orange-500 hover:bg-orange-50' },
                    { label: 'Scraps', value: 'scraps', variant: 'text-rose-600 border-rose-500/30 hover:border-rose-500 hover:bg-rose-50' }
                  ] : activeTab === 'l3' ? [
                    { label: 'Reparaciones', value: 'reparacion', variant: 'text-blue-600 border-blue-500/30 hover:border-blue-500 hover:bg-blue-50' },
                    { label: 'Scraps', value: 'scraps', variant: 'text-rose-600 border-rose-500/30 hover:border-rose-500 hover:bg-rose-50' },
                  ] : [
                    // Diagnóstico inicial — SCRAP solo desde Reparación, Reacondicionado o L3.
                    { label: 'Reacondicionar', value: 'reacondicionado', variant: 'text-emerald-600 border-emerald-500/30 hover:border-emerald-500 hover:bg-emerald-50' },
                    { label: 'Reparación L1/L2', value: 'reparacion', variant: 'text-blue-600 border-blue-500/30 hover:border-blue-500 hover:bg-blue-50' },
                    { label: 'Nivel 3', value: 'l3', variant: 'text-orange-600 border-orange-500/30 hover:border-orange-500 hover:bg-orange-50' },
                  ]).map((res) => {
                    const outcomeBlockedByCatalog =
                      activeTab === 'diagnostico' &&
                      Boolean(allowedDiagnosticOutcomes) &&
                      !allowedDiagnosticOutcomes!.has(res.value as WorkshopDiagnosticOutcome);
                    const disabled = repairOutcomeBlocked || outcomeBlockedByCatalog;
                    return (
                    <button 
                      key={res.value}
                      type="button"
                      disabled={disabled}
                      title={
                        outcomeBlockedByCatalog
                          ? `Este diagnóstico no permite ${res.label}. Configure destinos en Configuración → Diagnósticos.`
                          : undefined
                      }
                      onClick={() => {
                        if (disabled) return;
                        setDiagnosticResult(res.value);
                      }}
                      className={`p-3 rounded-xl border text-center transition-all ${res.variant} ${diagnosticResult === res.value ? 'bg-current/10 border-current shadow-sm' : 'bg-white border-slate-200'} ${disabled ? 'cursor-not-allowed opacity-40 pointer-events-none' : ''}`}
                    >
                      <p className="text-sm font-black uppercase leading-snug">{res.label}</p>
                    </button>
                    );
                  })}
                </div>
              </div>

              {labDiagnosticExitBlocked ? (
                <p className="text-[13px] font-bold text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-2 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{labDiagnosticExitBlocked}</span>
                </p>
              ) : null}

              <div className="flex gap-2">
              <Button 
                variant="outline" 
                className="flex-1 h-11 font-black uppercase tracking-wide text-sm" 
                onClick={() => {
                  setSelectedForOperation(null);
                  setDiagnosticResult(null);
                  setDiagnosticNotes('');
                  setFunctionalChecks({});
                  setCosmeticClass(null);
                  setLabelStatus(null);
                  setSelectedDiagnostics([]);
                }}
              >
                Cancelar
              </Button>
              <Button 
                variant="primary" 
                className="flex-[2] h-11 font-black uppercase tracking-wide text-sm bg-[#181c3a] shadow-md" 
                disabled={
                  loading ||
                  operateSubmitting ||
                  !diagnosticResult ||
                  repairOutcomeBlocked ||
                  Boolean(labDiagnosticExitBlocked) ||
                  (activeTab === 'diagnostico' && (!cosmeticClass || !labelStatus || selectedDiagnostics.length === 0)) ||
                  (diagnosticResult === 'l3' &&
                    activeTab !== 'diagnostico' &&
                    !diagnosticNotes.trim() &&
                    lockedDiagnostics.length === 0 &&
                    !(selectedForOperation?.current_diagnostics?.length > 0))
                }
                onClick={handleCompleteOperation}
              >
                {operateSubmitting ? (
                  <Loader2 className="animate-spin w-4 h-4" />
                ) : (
                  `Guardar ${activeTab === 'diagnostico' ? 'diagnóstico' : activeTab === 'reparacion' ? 'reparación' : 'operación'}`
                )}
              </Button>
            </div>
            </div>
          </Card>
        </div>
  );
});
