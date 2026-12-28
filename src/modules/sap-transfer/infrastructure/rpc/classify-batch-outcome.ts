import type { ClassifyBatchParams, ClassifyBatchOutcome, ClassifyBatchResult } from '../../domain/types/equipment-unit.types';
import { isClassifyRpcTimeout } from './classify-batch-reconcile';

export function classifyBatchOutcome(result: ClassifyBatchResult, params?: ClassifyBatchParams): ClassifyBatchOutcome {
  const requested = params?.units.length ?? 0;
  const processed = Number(result.unitsProcessed ?? result.data?.length ?? 0);
  const hasData = (result.data?.length ?? 0) > 0;

  if (result.rejectedAll) {
    return 'rejected_all';
  }

  if (result.infrastructureTimeout || isClassifyRpcTimeout(result.error ?? '', result.rpcCode)) {
    if (hasData && requested > 0 && processed < requested) {
      return 'partial_success';
    }
  }

  if (result.infrastructureTimeout) {
    return 'infrastructure_timeout';
  }

  if (hasData && (result.error || result.skippedErrors?.length || (requested > 0 && processed < requested))) {
    return 'partial_success';
  }

  if (hasData && !result.error) {
    return 'success';
  }

  if (result.error) {
    if (isClassifyRpcTimeout(result.error, result.rpcCode)) {
      return 'infrastructure_timeout';
    }
    return 'error';
  }

  return hasData ? 'success' : 'error';
}

export function attachClassifyBatchOutcome(
  result: ClassifyBatchResult,
  params?: ClassifyBatchParams,
): ClassifyBatchResult {
  const outcome = classifyBatchOutcome(result, params);
  return { ...result, outcome };
}

export function classifyBatchHttpStatus(result: ClassifyBatchResult): number {
  switch (result.outcome) {
    case 'success':
    case 'partial_success':
      return 200;
    case 'infrastructure_timeout':
      return 504;
    case 'rejected_all':
      return 422;
    case 'error':
    default:
      return result.data?.length ? 200 : 422;
  }
}