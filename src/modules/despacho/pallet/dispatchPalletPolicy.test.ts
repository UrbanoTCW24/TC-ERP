import { describe, expect, it } from 'vitest';
import { classifyValuationBucket } from '@/modules/despacho/outboundMaterialValuationPolicy';
import { mapDispatchPalletRpcError } from '@/modules/despacho/pallet/dispatchPalletRpc';

describe('dispatchPalletPolicy', () => {
  it('classifyValuationBucket aligns with SQL buckets', () => {
    expect(classifyValuationBucket('Valorado SAP')).toBe('valorado');
    expect(classifyValuationBucket('NO VALORADO')).toBe('no_valorado');
  });

  it('maps logistics reservation errors', () => {
    expect(mapDispatchPalletRpcError('LOGISTICS_RESERVED_PALLET: x').code).toBe('ALREADY_RESERVED');
    expect(mapDispatchPalletRpcError('CRITERIA_NOT_CONFIRMED').code).toBe('CRITERIA_NOT_CONFIRMED');
  });
});