import { humanizeClassifySkipError } from '../../client/classifySkipErrorPresentation';
import { humanizeClassifyEquipmentError } from '../../client/humanizeClassifyError';
import type {
  ClassifyBatchParams,
  ClassifyBatchResult,
  ClassifyUnitSkipError,
} from '../../domain/types/equipment-unit.types';

export function formatSkippedClassifyError(
  err: ClassifyUnitSkipError,
  correlationId?: string,
): { title: string; description: string; diagnostic: ClassifyBatchResult['diagnostic'] } {
  const presented = humanizeClassifySkipError(err, { correlationId });
  return {
    title: presented.title,
    description: presented.description,
    diagnostic: presented.diagnostic,
  };
}

export function mergeClassifyBatchResults(
  params: ClassifyBatchParams,
  parts: ClassifyBatchResult[],
): ClassifyBatchResult {
  const serviceOrders: unknown[] = [];
  const skippedErrors: ClassifyUnitSkipError[] = [];
  let unitsProcessed = 0;
  let unitsSkipped = 0;
  const fatalErrors: string[] = [];
  let rejectedAll = false;
  let infrastructureTimeout = false;
  const baseCorrelation = params.correlationId ?? params.receptionId;

  for (const part of parts) {
    if (part.infrastructureTimeout) {
      infrastructureTimeout = true;
    }
    if (part.rejectedAll) {
      rejectedAll = true;
    }
    if (part.data?.length) {
      serviceOrders.push(...part.data);
    }
    if (part.skippedErrors?.length) {
      skippedErrors.push(...part.skippedErrors);
    }
    unitsProcessed += Number(part.unitsProcessed ?? part.data?.length ?? 0);
    unitsSkipped += Number(part.unitsSkipped ?? part.skippedErrors?.length ?? 0);
    if (part.error) {
      fatalErrors.push(part.error);
    }
  }

  let partialError: string | undefined;
  let errorTitle: string | undefined;
  let diagnostic: ClassifyBatchResult['diagnostic'];

  if (skippedErrors.length > 0) {
    const formatted = formatSkippedClassifyError(skippedErrors[0], baseCorrelation);
    partialError = formatted.description;
    errorTitle = formatted.title;
    diagnostic = formatted.diagnostic;
  } else if (unitsSkipped > 0 && serviceOrders.length < params.units.length) {
    const missing = params.units.length - serviceOrders.length;
    const human = humanizeClassifyEquipmentError(
      `${missing} equipo(s) no se procesaron; el servidor no devolvió detalle por unidad.`,
    );
    partialError = human.description;
    errorTitle = human.title;
  } else if (fatalErrors.length > 0 && serviceOrders.length === 0) {
    partialError = fatalErrors[0];
    const human = humanizeClassifyEquipmentError(fatalErrors[0]);
    errorTitle = human.title;
  } else if (fatalErrors.length > 0) {
    partialError = fatalErrors[fatalErrors.length - 1];
    const human = humanizeClassifyEquipmentError(fatalErrors[fatalErrors.length - 1]);
    errorTitle = human.title;
  }

  if (serviceOrders.length === 0 && skippedErrors.length >= params.units.length && unitsProcessed === 0) {
    rejectedAll = true;
  }

  return {
    data: serviceOrders.length > 0 ? serviceOrders : undefined,
    error: partialError,
    errorTitle,
    diagnostic,
    skippedErrors: skippedErrors.length > 0 ? skippedErrors : undefined,
    unitsProcessed,
    unitsSkipped,
    rejectedAll: rejectedAll || undefined,
    infrastructureTimeout: infrastructureTimeout || undefined,
  };
}