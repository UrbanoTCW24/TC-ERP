import { describe, expect, it } from 'vitest';
import {
  attachClassifyBatchOutcome,
  classifyBatchHttpStatus,
  classifyBatchOutcome,
} from './classify-batch-outcome';
import { CLASSIFY_TIMEOUT_SAFE_MESSAGE } from './classify-batch-reconcile';

describe('classifyBatchOutcome', () => {
  it('success cuando hay data sin error', () => {
    expect(classifyBatchOutcome({ data: [{}], unitsProcessed: 1 })).toBe('success');
  });

  it('partial_success con data y skips', () => {
    expect(
      classifyBatchOutcome(
        { data: [{}], unitsProcessed: 1, error: 'duplicado', skippedErrors: [{}] },
        { units: [{}, {}] } as never,
      ),
    ).toBe('partial_success');
  });

  it('infrastructure_timeout sin data', () => {
    expect(
      classifyBatchOutcome({
        error: CLASSIFY_TIMEOUT_SAFE_MESSAGE,
        rpcCode: '57014',
        infrastructureTimeout: true,
      }),
    ).toBe('infrastructure_timeout');
  });

  it('HTTP 504 solo en timeout infra sin éxito completo', () => {
    const r = attachClassifyBatchOutcome({
      error: CLASSIFY_TIMEOUT_SAFE_MESSAGE,
      infrastructureTimeout: true,
      rpcCode: '57014',
    });
    expect(classifyBatchHttpStatus(r)).toBe(504);
  });

  it('HTTP 200 en partial_success', () => {
    const r = attachClassifyBatchOutcome({
      data: [{}],
      unitsProcessed: 1,
      error: '1 skip',
    });
    expect(r.outcome).toBe('partial_success');
    expect(classifyBatchHttpStatus(r)).toBe(200);
  });
});