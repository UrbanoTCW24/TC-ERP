import type { SupabaseClient } from '@supabase/supabase-js';

export type DispatchPalletRpcErrorCode =
  | 'FEATURE_DISABLED'
  | 'RPC_ERROR'
  | 'UNAUTHORIZED';

export function mapDispatchPalletRpcError(message: string): { code: string; message: string } {
  const m = message || 'Error desconocido';
  if (/CRITERIA_NOT_CONFIRMED/i.test(m)) return { code: 'CRITERIA_NOT_CONFIRMED', message: m };
  if (/NOT_IN_EQUIPO_LISTO/i.test(m)) return { code: 'NOT_IN_EQUIPO_LISTO', message: m };
  if (/LOGISTICS_RESERVED|PALLET|ALREADY_RESERVED/i.test(m)) return { code: 'ALREADY_RESERVED', message: m };
  if (/SCAN_AMBIGUOUS/i.test(m)) return { code: 'SCAN_AMBIGUOUS', message: m };
  if (/SCAN_NOT_FOUND/i.test(m)) return { code: 'SCAN_NOT_FOUND', message: m };
  if (/CONSOLIDATION_MISMATCH/i.test(m)) return { code: 'CONSOLIDATION_MISMATCH', message: m };
  if (/SAP_SERIAL_CONFLICT/i.test(m)) return { code: 'SAP_SERIAL_CONFLICT', message: m };
  if (/REVALIDATION_REQUIRED/i.test(m)) return { code: 'REVALIDATION_REQUIRED', message: m };
  if (/REOPEN_FORBIDDEN|UNLINK_REQUIRED/i.test(m)) return { code: 'REOPEN_FORBIDDEN', message: m };
  if (/FORBIDDEN|authentication required|insufficient role/i.test(m)) return { code: 'FORBIDDEN', message: m };
  return { code: 'RPC_ERROR', message: m };
}

export async function rpcDispatchPalletOpen(
  supabase: SupabaseClient,
  input: {
    clientId: string;
    destination: string;
    operatorId: string;
    capacity?: number | null;
    idempotencyKey?: string | null;
  }
) {
  return supabase.rpc('dispatch_pallet_open_tx', {
    p_client_id: input.clientId,
    p_destination: input.destination,
    p_operator_id: input.operatorId,
    p_capacity: input.capacity ?? null,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletConfirmCriteria(
  supabase: SupabaseClient,
  input: {
    palletId: string;
    materialSap: string;
    valuationBucket: 'VALORADO' | 'NOVALORADO';
    brandId: string;
    modelId: string;
    operatorId: string;
    clientContractRuleId?: string | null;
    idempotencyKey?: string | null;
  }
) {
  return supabase.rpc('dispatch_pallet_confirm_criteria_tx', {
    p_pallet_id: input.palletId,
    p_material_sap: input.materialSap,
    p_valuation_bucket: input.valuationBucket,
    p_brand_id: input.brandId,
    p_model_id: input.modelId,
    p_operator_id: input.operatorId,
    p_client_contract_rule_id: input.clientContractRuleId ?? null,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletScanAdd(
  supabase: SupabaseClient,
  input: { palletId: string; token: string; operatorId: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_scan_add_tx', {
    p_pallet_id: input.palletId,
    p_token: input.token,
    p_operator_id: input.operatorId,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletRemove(
  supabase: SupabaseClient,
  input: {
    palletId: string;
    seriesId: string;
    reason: string;
    operatorId: string;
    idempotencyKey?: string | null;
  }
) {
  return supabase.rpc('dispatch_pallet_remove_tx', {
    p_pallet_id: input.palletId,
    p_series_id: input.seriesId,
    p_reason: input.reason,
    p_operator_id: input.operatorId,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletClose(
  supabase: SupabaseClient,
  input: { palletId: string; operatorId: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_close_tx', {
    p_pallet_id: input.palletId,
    p_operator_id: input.operatorId,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletReopen(
  supabase: SupabaseClient,
  input: { palletId: string; operatorId: string; reason: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_reopen_tx', {
    p_pallet_id: input.palletId,
    p_operator_id: input.operatorId,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletCancel(
  supabase: SupabaseClient,
  input: { palletId: string; operatorId: string; reason: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_cancel_tx', {
    p_pallet_id: input.palletId,
    p_operator_id: input.operatorId,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletCheckSapDrift(supabase: SupabaseClient, palletId: string) {
  return supabase.rpc('dispatch_pallet_check_sap_drift_tx', { p_pallet_id: palletId });
}

export async function rpcDispatchPalletClearRevalidation(
  supabase: SupabaseClient,
  input: {
    palletId: string;
    operatorId: string;
    reason: string;
    ackPayload: Record<string, unknown>;
    idempotencyKey?: string | null;
  }
) {
  return supabase.rpc('dispatch_pallet_clear_revalidation_tx', {
    p_pallet_id: input.palletId,
    p_operator_id: input.operatorId,
    p_reason: input.reason,
    p_ack_payload: input.ackPayload,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletLinkOutbound(
  supabase: SupabaseClient,
  input: { palletId: string; boxId: string; operatorId: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_link_outbound_tx', {
    p_pallet_id: input.palletId,
    p_box_id: input.boxId,
    p_operator_id: input.operatorId,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletUnlinkOutbound(
  supabase: SupabaseClient,
  input: { palletId: string; operatorId: string; reason: string; idempotencyKey?: string | null }
) {
  return supabase.rpc('dispatch_pallet_unlink_outbound_tx', {
    p_pallet_id: input.palletId,
    p_operator_id: input.operatorId,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}

export async function rpcDispatchPalletDispatch(
  supabase: SupabaseClient,
  input: {
    palletId: string;
    destination: string;
    guideNumber: string;
    operatorId: string;
    operatorName: string;
    dispatchBatchId?: string | null;
    idempotencyKey?: string | null;
  }
) {
  return supabase.rpc('dispatch_pallet_dispatch_tx', {
    p_pallet_id: input.palletId,
    p_destination: input.destination,
    p_guide_number: input.guideNumber,
    p_operator_id: input.operatorId,
    p_operator_name: input.operatorName,
    p_dispatch_batch_id: input.dispatchBatchId ?? null,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
}