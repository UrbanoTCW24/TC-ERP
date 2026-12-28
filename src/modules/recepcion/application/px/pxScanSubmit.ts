import { startTransition } from 'react';
import { notify } from '@/components/ui';
import {
  previewEquipmentReentry,
  previewIngressWarranty,
  formatIngresoLabel,
} from '@/modules/recepcion/client/receptions';
import {
  scanPxEquipmentApi,
  DuplicateOpenOsError,
  type ScanPxEquipmentResult,
} from '@/app/(erp)/recepcion/services/pxIncrementalApi';
import { recordPxScan } from '@/modules/recepcion/client/pxReceptionSessionMetrics';
import { getWorkstationLabel } from '@/app/(erp)/recepcion/utils/pxWorkstation';
import {
  modelHasDigitRules,
  resolveModelDigitRules,
  prepareScannedSerial,
  validateScanSlotsAgainstDigitRules,
} from '@/shared/validation/serialDigitRules';
import type { PxManifestItem, PxScannedSeries } from '@/app/(erp)/recepcion/types/reception.types';
import type { PxBoxSnapshot } from '@/modules/recepcion/client/pxCapture';
import type { PxCatalogBrand, PxCatalogModel, PxOperationalMutators, PxSessionCommands } from './pxCommandTypes';
import {
  attachReentryCountToSeries,
  buildOptimisticScanPatch,
  reconcileScanSeriesWithResult,
} from './pxScanCommands';
import {
  findPxReceptionSerialConflict,
  formatPxPreflightDuplicateDescription,
} from './pxReceptionSerialConflict';
import {
  presentPxScanApiError,
  ScanPxEquipmentApiError,
} from './pxScanErrorPresentation';
import {
  enqueuePxBoxCapture,
  isPxBoxBusyMessage,
  isPxBoxQueueEnabled,
  isPxCaptureTimeoutMessage,
  isPxNetworkCaptureError,
  isPxSerialBusyMessage,
  PX_BOX_BUSY_MAX_RETRIES,
  PX_BOX_BUSY_RETRY_DELAY_MS,
  sleepMs,
} from './pxBoxCaptureQueue';
import { createPxCaptureRequestContext } from './pxCaptureTracing';
import {
  destinationsMatch,
  readPxScanDestinationFromForm,
  type PxScanDestinationSnapshot,
} from './pxScanDestination';

type PxScanCaptureOutcome =
  | { kind: 'success' }
  | { kind: 'box_busy' }
  | { kind: 'serial_busy' }
  | { kind: 'error'; message: string; err: unknown };

export type PxScanSubmitContext = {
  receptionId: string | null;
  selectedBoxForScan: string | null;
  currentScans: string[];
  manifestItems: PxManifestItem[];
  boxIdByCode: Record<string, string>;
  boxMetaByCode: Record<string, PxBoxSnapshot>;
  boxVersionByCode: Record<string, number>;
  systemBrands: PxCatalogBrand[];
  systemModels: PxCatalogModel[];
  systemTechnologies?: Array<{
    name?: string;
    series_count?: number | null;
    digits_per_series?: unknown;
  }>;
  operatorName: string;
  ensureOperatorId: () => Promise<string | null>;
  operatorIdRef: React.MutableRefObject<string | null>;
  onAcquireBoxLock: (boxCode: string, boxId: string) => Promise<boolean>;
  session: Pick<PxSessionCommands, 'reconcile' | 'scheduleSoftReconciliation'>;
  mutators: PxOperationalMutators;
  setCurrentScans: (value: string[]) => void;
  setLastSyncedAt: (value: string | null) => void;
  scannedSeriesRef: React.MutableRefObject<PxScannedSeries[]>;
  boxMetaRef: React.MutableRefObject<Record<string, PxBoxSnapshot>>;
  getLiveScannedSeries: () => PxScannedSeries[];
  submitForm?: HTMLFormElement | null;
  getActiveScanDestination: () => PxScanDestinationSnapshot;
};

export async function executePxScanSubmit(ctx: PxScanSubmitContext): Promise<void> {
  const liveSeries = ctx.getLiveScannedSeries();

  const domDestination = readPxScanDestinationFromForm(ctx.submitForm ?? null);
  const boxCode = domDestination?.boxCode ?? ctx.selectedBoxForScan;
  const receptionId = domDestination?.receptionId ?? ctx.receptionId;
  const boxId = domDestination?.boxId ?? (boxCode ? ctx.boxIdByCode[boxCode] : undefined);

  if (!receptionId) {
    notify.warning('Recepción no iniciada en servidor.');
    return;
  }
  if (!boxCode) {
    notify.warning('Seleccione una caja primero.');
    return;
  }
  if (!boxId) {
    notify.warning('La caja no está registrada en servidor. Agregue un lote primero.');
    return;
  }

  if (domDestination && ctx.receptionId && domDestination.receptionId !== ctx.receptionId) {
    notify.warning('La recepción activa no coincide con el formulario. Reanude la guía o recargue.');
    return;
  }

  if (domDestination && ctx.selectedBoxForScan && domDestination.boxCode !== ctx.selectedBoxForScan) {
    notify.warning('La caja del formulario no coincide con la selección activa. Vuelva a entrar a la caja.');
    return;
  }

  const submitDestination = {
    receptionId,
    boxCode,
    boxId,
  };

  if (!ctx.currentScans[0]?.trim()) return;

  const boxLot = ctx.manifestItems.find((i) => i.boxCode === boxCode);
  const meta = ctx.boxMetaByCode[boxCode];
  const metaLots = meta?.lots ?? [];
  const metaLot = metaLots[metaLots.length - 1] ?? metaLots[0];
  let model =
    ctx.systemModels.find((m) => m.name === boxLot?.modelo) ||
    ctx.systemModels.find((m) => m.id === meta?.model_id) ||
    (metaLot?.model_id ? ctx.systemModels.find((m) => m.id === metaLot.model_id) : undefined);
  if (!modelHasDigitRules(model) && ctx.systemTechnologies?.length) {
    const techName = boxLot?.tecnologia || metaLot?.technology_name || '';
    const tech = ctx.systemTechnologies.find((t) => t.name === techName);
    if (tech && modelHasDigitRules(tech)) {
      model = {
        id: model?.id ?? metaLot?.model_id ?? '',
        name: tech.name ?? model?.name ?? techName,
        digits_per_series: tech.digits_per_series,
        series_count: tech.series_count,
      };
    }
  }
  const digitRules = resolveModelDigitRules(model as Parameters<typeof resolveModelDigitRules>[0]);
  const digitCheck = validateScanSlotsAgainstDigitRules(ctx.currentScans, digitRules);
  if (!digitCheck.ok) {
    notify.warning(digitCheck.message, { description: digitCheck.description });
    return;
  }

  const opId = ctx.operatorIdRef.current ?? (await ctx.ensureOperatorId());
  if (!opId) {
    notify.warning('Sesión de usuario no lista. Espere un momento o recargue la página.');
    return;
  }

  const metaLive = ctx.boxMetaRef.current[boxCode] ?? ctx.boxMetaByCode[boxCode];
  const declared = metaLive?.declared_quantity ?? 0;
  const captured = metaLive?.captured_count ?? 0;
  if (declared > 0 && captured >= declared) {
    notify.warning(`Caja ${boxCode} llena: ${captured}/${declared} equipos.`, {
      description: 'No se permiten más equipos. Cierre esta caja y continúe en la siguiente.',
      duration: 8000,
    });
    return;
  }

  const validScans = ctx.currentScans.map((s) => prepareScannedSerial(s)).filter(Boolean);
  if (new Set(validScans).size !== validScans.length) {
    notify.warning('Duplicado en el mismo equipo', {
      description:
        'Las series S1–S4 no pueden repetirse en un mismo escaneo. Corrija la grilla e intente de nuevo.',
    });
    return;
  }

  const receptionDuplicate = findPxReceptionSerialConflict(ctx.currentScans, liveSeries);
  if (receptionDuplicate) {
    notify.warning('Duplicado en esta recepción', {
      description: formatPxPreflightDuplicateDescription(receptionDuplicate),
      duration: 10000,
    });
    return;
  }

  const lockHeldByMe =
    metaLive?.locked_by &&
    opId &&
    metaLive.locked_by === opId &&
    metaLive.lock_expires_at &&
    new Date(metaLive.lock_expires_at) > new Date();

  if (!lockHeldByMe) {
    const ok = await ctx.onAcquireBoxLock(boxCode, boxId);
    if (!ok) return;
  }

  const captureTracing = createPxCaptureRequestContext();

  const scanPayload = {
    receptionId,
    boxId,
    mainSerial: validScans[0]!,
    serialS2: ctx.currentScans[1]?.trim(),
    serialS3: ctx.currentScans[2]?.trim(),
    serialS4: ctx.currentScans[3]?.trim(),
    brandId: ctx.systemBrands.find((b) => b.name === boxLot?.marca)?.id || metaLive?.brand_id,
    modelId:
      ctx.systemModels.find((m) => m.name === boxLot?.modelo)?.id ||
      metaLive?.model_id ||
      metaLot?.model_id,
    material: boxLot?.material,
    operatorId: opId,
    operatorName: ctx.operatorName,
    workstationLabel: getWorkstationLabel(),
    requestId: captureTracing.requestId,
    clientEnqueuedAt: captureTracing.clientEnqueuedAt,
  };

  const patch = buildOptimisticScanPatch({
    boxCode,
    currentScans: ctx.currentScans,
    validScans,
    material: boxLot?.material,
    liveSeries,
    meta,
    boxVersion: ctx.boxVersionByCode[boxCode],
  });

  ctx.scannedSeriesRef.current = patch.nextSeries;
  if (meta) {
    ctx.boxMetaRef.current = {
      ...ctx.boxMetaRef.current,
      [boxCode]: {
        ...meta,
        captured_count: patch.optimisticResult.capturedCount,
        declared_quantity: patch.optimisticResult.declaredQuantity,
        status: patch.optimisticResult.boxStatus,
      },
    };
  }

  startTransition(() => {
    ctx.mutators.setScannedSeries(patch.nextSeries);
    ctx.mutators.setBoxMetaByCode((prev) => {
      const current = prev[boxCode];
      if (!current) return prev;
      return {
        ...prev,
        [boxCode]: {
          ...current,
          captured_count: patch.optimisticResult.capturedCount,
          declared_quantity: patch.optimisticResult.declaredQuantity,
          status: patch.optimisticResult.boxStatus,
        },
      };
    });
    ctx.mutators.setBoxVersionByCode((prev) => ({
      ...prev,
      [boxCode]: (prev[boxCode] ?? 1) + 1,
    }));
    ctx.setCurrentScans(['', '', '', '']);
    ctx.setLastSyncedAt(new Date().toISOString());
  });
  setTimeout(() => document.getElementById('scan-input-0')?.focus(), 10);

  const rollback = () => {
    ctx.scannedSeriesRef.current = patch.seriesBeforePending;
    if (patch.rollbackMeta) {
      ctx.boxMetaRef.current = { ...ctx.boxMetaRef.current, [boxCode]: patch.rollbackMeta };
    }
    startTransition(() => {
      ctx.mutators.setScannedSeries(patch.seriesBeforePending);
      ctx.setCurrentScans(patch.rollbackScans);
      if (patch.rollbackMeta) {
        ctx.mutators.setBoxMetaByCode((prev) => ({ ...prev, [boxCode]: patch.rollbackMeta! }));
      }
      if (patch.rollbackVersion !== undefined) {
        ctx.mutators.setBoxVersionByCode((prev) => ({ ...prev, [boxCode]: patch.rollbackVersion! }));
      }
    });
  };

  const reconcile = (result: ScanPxEquipmentResult) => {
    if (!destinationsMatch(submitDestination, ctx.getActiveScanDestination())) {
      ctx.session.scheduleSoftReconciliation();
      return;
    }
    const reconciled = reconcileScanSeriesWithResult(
      ctx.scannedSeriesRef.current,
      patch.pendingId,
      result
    );
    ctx.scannedSeriesRef.current = reconciled;
    if (meta) {
      ctx.boxMetaRef.current = {
        ...ctx.boxMetaRef.current,
        [boxCode]: {
          ...(ctx.boxMetaRef.current[boxCode] ?? meta),
          captured_count: result.capturedCount,
          declared_quantity: result.declaredQuantity,
          status: result.boxStatus,
        },
      };
    }
    startTransition(() => {
      ctx.mutators.setScannedSeries(reconciled);
      ctx.mutators.setBoxMetaByCode((prev) => {
        const current = prev[boxCode];
        if (!current) return prev;
        return {
          ...prev,
          [boxCode]: {
            ...current,
            captured_count: result.capturedCount,
            declared_quantity: result.declaredQuantity,
            status: result.boxStatus,
          },
        };
      });
    });
    ctx.session.scheduleSoftReconciliation();
  };

  const attachReentryPreview = async (equipmentId: string) => {
    try {
      const serials = [
        scanPayload.mainSerial,
        scanPayload.serialS2,
        scanPayload.serialS3,
        scanPayload.serialS4,
      ].filter(Boolean) as string[];
      const warrantyPreview = await previewIngressWarranty(serials);
      const count = warrantyPreview.reentryCount;
      if (count <= 1) return;
      const patched = attachReentryCountToSeries(
        ctx.scannedSeriesRef.current,
        equipmentId,
        patch.pendingId,
        count,
        warrantyPreview.isGarantia
      );
      ctx.scannedSeriesRef.current = patched;
      startTransition(() => ctx.mutators.setScannedSeries(patched));
      const ingresoLabel = formatIngresoLabel(
        count,
        warrantyPreview.isGarantia ? 'garantia' : 'normal'
      );
      notify.info(`${ingresoLabel} detectado (PX)`, {
        description: warrantyPreview.isGarantia
          ? `Reingreso en ventana de garantía (${warrantyPreview.warrantyProfile === 'bueno' ? 'Bueno' : 'Equipo Listo'}).`
          : `La serie ${serials[0]} ya estuvo en el sistema y vuelve a ingresar.`,
      });
    } catch {
      /* preview opcional */
    }
  };

  const notifyScanFailure = async (outcome: PxScanCaptureOutcome) => {
    rollback();
    const message =
      outcome.kind === 'error'
        ? outcome.message
        : 'Hay otra captura en proceso en esta caja. Espere unos segundos e intente nuevamente.';

    if (outcome.kind === 'error' && outcome.err instanceof ScanPxEquipmentApiError) {
      const presented = presentPxScanApiError(outcome.err);
      await ctx.session.reconcile('ERROR_RECONCILIATION');
      notify.error(presented.title, {
        description: presented.description,
        literalError: true,
        duration: 12000,
      });
      return;
    }

    if (outcome.kind === 'error' && outcome.err instanceof DuplicateOpenOsError) {
      const duplicate = outcome.err.details;
      await ctx.session.reconcile('ERROR_RECONCILIATION');
      notify.error('SERIE DUPLICADA – ORDEN DE SERVICIO ABIERTA', {
        description:
          `La serie ${duplicate.serial} ya está registrada en otra OS abierta. ` +
          `OS: ${duplicate.existing_os_number || 'sin número'} · ` +
          `Estado: ${duplicate.existing_os_status || 'sin estado'}. ` +
          'Esta unidad NO fue ingresada ni contabilizada. Resuelva la OS existente antes de reintentar.',
        duration: 15000,
      });
      return;
    }

    if (message.includes('caja alcanzó su capacidad') || message.includes('BOX_FULL')) {
      await ctx.session.reconcile('ERROR_RECONCILIATION');
      notify.warning(`Caja ${boxCode} llena`, {
        description:
          'El equipo no fue registrado. Cierre esta caja y seleccione o cree la siguiente.',
        duration: 10000,
      });
      return;
    }

    if (outcome.kind === 'serial_busy' || isPxSerialBusyMessage(message)) {
      notify.warning('Serie en captura', {
        description: message,
        duration: 5000,
      });
      return;
    }

    if (outcome.kind === 'box_busy' || isPxBoxBusyMessage(message)) {
      notify.warning('Caja ocupada', {
        description: message,
        duration: 6000,
      });
      return;
    }

    if (isPxCaptureTimeoutMessage(message)) {
      notify.error(message, {
        description: 'El equipo no fue registrado. Espere unos segundos e intente de nuevo.',
        duration: 10000,
      });
      return;
    }

    notify.error(message);
  };

  const submitScanOnce = async (retryOnLock = false, networkRetried = false): Promise<PxScanCaptureOutcome> => {
    try {
      recordPxScan();
      const result = await scanPxEquipmentApi(scanPayload);
      reconcile(result);
      void attachReentryPreview(result.equipmentId);
      if (result.declaredQuantity > 0 && result.capturedCount >= result.declaredQuantity) {
        notify.success(`Caja ${boxCode} completada`, {
          description: `${result.capturedCount}/${result.declaredQuantity} equipos. El escáner quedó bloqueado; cierre la caja para continuar.`,
          duration: 10000,
        });
      }
      return { kind: 'success' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al guardar escaneo en servidor';

      if (!retryOnLock && message.includes('tomar control')) {
        const ok = await ctx.onAcquireBoxLock(boxCode, boxId);
        if (ok) return submitScanOnce(true, networkRetried);
      }

      if (!networkRetried && isPxNetworkCaptureError(err)) {
        await sleepMs(600);
        return submitScanOnce(retryOnLock, true);
      }

      if (isPxSerialBusyMessage(message)) {
        return { kind: 'serial_busy' };
      }

      if (isPxBoxBusyMessage(message)) {
        return { kind: 'box_busy' };
      }

      if (isPxCaptureTimeoutMessage(message)) {
        return { kind: 'error', message, err };
      }

      return { kind: 'error', message, err };
    }
  };

  const runQueuedCapture = async (): Promise<void> => {
    for (let busyAttempt = 0; busyAttempt <= PX_BOX_BUSY_MAX_RETRIES; busyAttempt += 1) {
      const outcome = await submitScanOnce();
      if (outcome.kind === 'success') return;

      if (
        (outcome.kind === 'box_busy' || outcome.kind === 'serial_busy') &&
        busyAttempt < PX_BOX_BUSY_MAX_RETRIES
      ) {
        await sleepMs(PX_BOX_BUSY_RETRY_DELAY_MS);
        continue;
      }

      await notifyScanFailure(outcome);
      return;
    }
  };

  if (isPxBoxQueueEnabled()) {
    void enqueuePxBoxCapture(boxId, captureTracing.requestId, runQueuedCapture);
    return;
  }

  await runQueuedCapture();
}
