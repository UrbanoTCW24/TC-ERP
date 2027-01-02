import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

  it('353 migration enables RLS and revokes direct client grants on dispatch_pallet_rpc_idempotency', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase', 'migrations', '353_dispatch_pallet_rpc_idempotency_rls.sql'),
      'utf8'
    );
    expect(sql).toContain('ALTER TABLE public.dispatch_pallet_rpc_idempotency ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON TABLE public.dispatch_pallet_rpc_idempotency FROM anon');
    expect(sql).toContain('REVOKE ALL ON TABLE public.dispatch_pallet_rpc_idempotency FROM authenticated');
    expect(sql).toContain('dispatch_pallet_idempotency_get(uuid)');
    expect(sql).toContain('dispatch_pallet_idempotency_put(uuid,text,uuid,jsonb)');
  });

  it('T13: 354 tarimas bloquea series con conflicto SAP G985', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase', 'migrations', '354_g985_intelligent_import_conflicts_and_versions.sql'),
      'utf8'
    );
    expect(sql).toContain('dispatch_pallet_scan_add_tx');
    expect(sql).toContain('SAP_SERIAL_CONFLICT');
    expect(sql).toContain('sap_g985_serial_has_open_conflict');
  });
});