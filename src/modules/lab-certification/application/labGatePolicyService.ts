import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import {
  LAB_GATE_OPERATION_CODES,
  type LabGateEnforcementMode,
  type LabGateOperationCode,
} from '../domain/labGateRuntimePolicy';
import { readLabGateEffectiveFromDate } from '../domain/labGateEffectiveFrom';
import { listLabGatePolicyAudit, loadActiveLabGateRuntimePolicy } from '../infrastructure/labGatePolicyRepository';

const MIN_ADMIN_EFFECTIVE_FROM = readLabGateEffectiveFromDate();

const UpdateBody = z.object({
  expected_version: z.number().int().positive(),
  general_obligation_enabled: z.boolean(),
  enforcement_mode: z.enum(['informational', 'mandatory']),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Ignorado en servidor: no se puede activar vía API hasta Fase 2 explícita. */
  transactional_gate_authorized: z.boolean().optional(),
  change_reason: z.string().min(3).max(2000),
  technologies: z
    .array(
      z.object({
        technology_id: z.string().uuid(),
        enabled: z.boolean(),
      }),
    )
    .length(3),
  operations: z.array(
    z.object({
      operation_code: z.enum(LAB_GATE_OPERATION_CODES as unknown as [LabGateOperationCode, ...LabGateOperationCode[]]),
      block_when_mandatory: z.boolean(),
    }),
  ),
});

export type LabGatePolicyDto = {
  version: number;
  general_obligation_enabled: boolean;
  enforcement_mode: LabGateEnforcementMode;
  effective_from: string;
  transactional_gate_authorized: boolean;
  technologies: { technology_id: string; enabled: boolean; label: string }[];
  operations: { operation_code: LabGateOperationCode; block_when_mandatory: boolean; label: string }[];
  last_modified_at?: string;
  last_modified_by?: string;
};

const TECH_LABELS: Record<string, string> = {
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON]: 'ONT / GPON',
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0]: 'EMTA DOCSIS 3.0',
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_1]: 'EMTA DOCSIS 3.1',
};

const OP_LABELS: Record<LabGateOperationCode, string> = {
  'GATE:INITIAL_DIAGNOSTIC': 'Diagnóstico inicial (consulta)',
  'GATE:QUALITY_CONTROL': 'Control de calidad',
  'GATE:DISPATCH': 'Despacho',
  'WORKSHOP:REPARACIÓN COMPLETADA': 'Reparación',
  'WORKSHOP:REACONDICIONADO COMPLETADO': 'Reacondicionamiento',
  'WORKSHOP:CONTROL DE CALIDAD COMPLETADO': 'Completar control de calidad',
};

type TxRpcRow = { ok: boolean; new_version: number | null; error_code: string | null };

export async function getLabGatePolicyForAdmin(supabase: SupabaseClient): Promise<LabGatePolicyDto> {
  const runtime = await loadActiveLabGateRuntimePolicy(supabase);
  const technologies = Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((id) => ({
    technology_id: id,
    enabled: runtime.technologyEnabled.get(id) !== false,
    label: TECH_LABELS[id] ?? id,
  }));
  const operations = LAB_GATE_OPERATION_CODES.map((code) => ({
    operation_code: code,
    block_when_mandatory: runtime.operationBlockWhenMandatory.get(code) === true,
    label: OP_LABELS[code],
  }));

  return {
    version: runtime.version,
    general_obligation_enabled: runtime.generalObligationEnabled,
    enforcement_mode: runtime.enforcementMode,
    effective_from: runtime.effectiveFrom,
    transactional_gate_authorized: runtime.transactionalGateAuthorized,
    technologies,
    operations,
    last_modified_at: runtime.lastModifiedAt,
    last_modified_by: runtime.lastModifiedByName,
  };
}

export async function updateLabGatePolicy(
  admin: SupabaseClient,
  userId: string,
  userName: string,
  raw: unknown,
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const parsed = UpdateBody.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: 'VALIDATION_ERROR' };
  }

  const allowedIds = new Set(Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS));
  for (const t of parsed.data.technologies) {
    if (!allowedIds.has(t.technology_id)) {
      return { ok: false, error: 'TECHNOLOGY_NOT_ALLOWED' };
    }
  }

  if (parsed.data.effective_from < MIN_ADMIN_EFFECTIVE_FROM) {
    return { ok: false, error: 'EFFECTIVE_FROM_BEFORE_MINIMUM' };
  }

  const { data, error } = await admin.rpc('admin_update_lab_gate_policy_tx', {
    p_expected_version: parsed.data.expected_version,
    p_actor_id: userId,
    p_actor_name: userName,
    p_general_obligation_enabled: parsed.data.general_obligation_enabled,
    p_enforcement_mode: parsed.data.enforcement_mode,
    p_effective_from: parsed.data.effective_from,
    p_change_reason: parsed.data.change_reason,
    p_technologies: parsed.data.technologies,
    p_operations: parsed.data.operations,
  });

  if (error) {
    if (error.message.includes('ACTIVE_VERSION_COUNT_INVALID')) {
      return { ok: false, error: 'ACTIVE_VERSION_COUNT_INVALID' };
    }
    return { ok: false, error: error.message };
  }

  const row = (Array.isArray(data) ? data[0] : data) as TxRpcRow | undefined;
  if (!row) {
    return { ok: false, error: 'RPC_EMPTY_RESULT' };
  }
  if (!row.ok) {
    return { ok: false, error: row.error_code ?? 'UPDATE_FAILED' };
  }
  if (row.new_version == null) {
    return { ok: false, error: 'UPDATE_FAILED' };
  }

  return { ok: true, version: row.new_version };
}

export { listLabGatePolicyAudit, loadActiveLabGateRuntimePolicy };