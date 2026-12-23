import type { SupabaseClient } from '@supabase/supabase-js';
import {
  LAB_GATE_OPERATION_CODES,
  type LabGateOperationCode,
  type LabGateRuntimePolicy,
  createDefaultLabGateRuntimePolicy,
} from '../domain/labGateRuntimePolicy';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';

type SettingsRow = {
  id: string;
  version: number;
  general_obligation_enabled: boolean;
  enforcement_mode: 'informational' | 'mandatory';
  effective_from: string;
  transactional_gate_authorized: boolean;
  created_at: string;
  created_by_name: string | null;
};

type TechRow = { technology_id: string; enabled: boolean };
type OpRow = { operation_code: string; block_when_mandatory: boolean };

function mapRowsToPolicy(
  settings: SettingsRow,
  techRows: TechRow[],
  opRows: OpRow[],
): LabGateRuntimePolicy {
  const technologyEnabled = new Map<string, boolean>();
  for (const id of Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS)) {
    technologyEnabled.set(id, true);
  }
  for (const row of techRows) {
    technologyEnabled.set(row.technology_id, row.enabled);
  }

  const operationBlockWhenMandatory = new Map<LabGateOperationCode, boolean>();
  for (const code of LAB_GATE_OPERATION_CODES) {
    operationBlockWhenMandatory.set(code, false);
  }
  for (const row of opRows) {
    if (LAB_GATE_OPERATION_CODES.includes(row.operation_code as LabGateOperationCode)) {
      operationBlockWhenMandatory.set(row.operation_code as LabGateOperationCode, row.block_when_mandatory);
    }
  }

  return {
    version: settings.version,
    generalObligationEnabled: settings.general_obligation_enabled,
    enforcementMode: settings.enforcement_mode,
    effectiveFrom: settings.effective_from,
    transactionalGateAuthorized: settings.transactional_gate_authorized,
    technologyEnabled,
    operationBlockWhenMandatory,
    loadedFrom: 'database',
    lastModifiedAt: settings.created_at,
    lastModifiedByName: settings.created_by_name ?? undefined,
  };
}

export async function loadActiveLabGateRuntimePolicy(
  supabase: SupabaseClient,
): Promise<LabGateRuntimePolicy> {
  try {
    const { data: settings, error } = await supabase
      .from('lab_gate_settings')
      .select(
        'id, version, general_obligation_enabled, enforcement_mode, effective_from, transactional_gate_authorized, created_at, created_by_name',
      )
      .eq('is_active', true)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (error.code === '42P01' || error.message.includes('does not exist')) {
        return { ...createDefaultLabGateRuntimePolicy(), loadedFrom: 'unavailable' };
      }
      return { ...createDefaultLabGateRuntimePolicy(), loadedFrom: 'unavailable' };
    }
    if (!settings) {
      return createDefaultLabGateRuntimePolicy();
    }

    const settingsId = settings.id;
    const [techRes, opRes] = await Promise.all([
      supabase.from('lab_gate_technology_policies').select('technology_id, enabled').eq('settings_id', settingsId),
      supabase.from('lab_gate_operation_policies').select('operation_code, block_when_mandatory').eq('settings_id', settingsId),
    ]);

    return mapRowsToPolicy(settings as SettingsRow, (techRes.data ?? []) as TechRow[], (opRes.data ?? []) as OpRow[]);
  } catch {
    return { ...createDefaultLabGateRuntimePolicy(), loadedFrom: 'unavailable' };
  }
}

export type LabGatePolicyAuditRow = {
  id: string;
  version: number;
  actor_name: string | null;
  action: string;
  change_reason: string;
  created_at: string;
};

export async function listLabGatePolicyAudit(
  supabase: SupabaseClient,
  limit = 50,
): Promise<LabGatePolicyAuditRow[]> {
  const { data, error } = await supabase
    .from('lab_gate_policy_audit')
    .select('id, version, actor_name, action, change_reason, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as LabGatePolicyAuditRow[];
}