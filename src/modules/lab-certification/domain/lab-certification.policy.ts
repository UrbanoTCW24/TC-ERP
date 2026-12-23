import type { OntRun } from '@/modules/ont-runs/domain/types';
import { assessOntRunReportQuality } from '@/modules/ont-runs/domain/ontRunReportQuality';
import type {
  EquipmentSerialContext,
  IngressCycleContext,
  LabGate,
  LabRunState,
  LabValidationResult,
  LabVigencyStatus,
} from './lab-certification.types';
import { gateAllowsState, pickLabRunForGate } from './pickLabRunForGate';
import { getLabGateEffectiveFromConfig } from './labGateEffectiveFrom';
import { resolveLabGateMandatory } from './labGateMandatory';
import {
  createDefaultLabGateRuntimePolicy,
  type LabGateRuntimePolicy,
} from './labGateRuntimePolicy';

const STATE_MESSAGES: Partial<Record<LabRunState, string>> = {
  NOT_APPLICABLE_LEGACY_CYCLE:
    'Ciclo de ingreso anterior a la vigencia del gate de certificación. La certificación obligatoria no aplica; no equivale a PASS de laboratorio.',
  NOT_APPLICABLE_TECHNOLOGY:
    'La tecnología del equipo no está sujeta al gate de certificación de laboratorio (alcance: ONT/GPON, EMTA 3.0, EMTA 3.1).',
  REQUIRES_REVIEW:
    'Información de tecnología o de ingreso insuficiente o inconsistente. Requiere revisión; no se asume certificación válida.',
  EXPIRED:
    'La única corrida encontrada es de un ingreso anterior — certificación vencida para el ciclo actual.',
  MISSING:
    'No existe una corrida de TC-LAB para este DUT en el ciclo actual. Ejecute y sincronice las pruebas antes de completar el diagnóstico.',
  NOT_RUN: 'La última corrida está marcada como NOT_RUN (prueba no ejecutada).',
  ABORTED: 'La corrida fue abortada o no produjo un resultado técnico válido.',
  INCOMPLETE: 'La corrida está incompleta o es un registro stub — no hay evidencia técnica suficiente.',
  INVALID: 'La corrida pertenece a otro DUT (serie no coincide con el equipo).',
};

function baseEquipmentFields(equipment: EquipmentSerialContext) {
  return {
    seriesId: equipment.seriesId,
    serial: equipment.primarySerial,
    serviceOrderId: equipment.serviceOrderId ?? undefined,
    serviceOrderLabel: equipment.serviceOrderLabel,
    ingressCount: equipment.ingressCount,
    technologyId: equipment.technologyId ?? undefined,
    technologyName: equipment.technologyName ?? undefined,
  };
}

function buildExemptResult(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
  state: 'NOT_APPLICABLE_LEGACY_CYCLE' | 'NOT_APPLICABLE_TECHNOLOGY';
}): LabValidationResult {
  const { gate, equipment, cycle, state } = params;
  const { lab_gate_effective_from, timezone } = getLabGateEffectiveFromConfig();
  const suffix =
    state === 'NOT_APPLICABLE_LEGACY_CYCLE'
      ? ` Vigencia desde ${lab_gate_effective_from} (${timezone}).`
      : '';

  return {
    allowed: true,
    gate,
    state,
    ...baseEquipmentFields(equipment),
    cycleStartAt: cycle.cycleStartAt ?? undefined,
    vigencyStatus: 'OK',
    reasonCode: state,
    message: `${STATE_MESSAGES[state]}${suffix}`,
    policyCompliant: true,
    transactionalBlock: false,
    gateMandatory: false,
    labGateEffectiveFrom: lab_gate_effective_from,
  };
}

function buildRequiresReviewResult(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
}): LabValidationResult {
  const { gate, equipment, cycle } = params;
  const { lab_gate_effective_from } = getLabGateEffectiveFromConfig();

  return {
    allowed: false,
    gate,
    state: 'REQUIRES_REVIEW',
    ...baseEquipmentFields(equipment),
    cycleStartAt: cycle.cycleStartAt ?? undefined,
    vigencyStatus: cycle.confidence === 'low' ? 'UNKNOWN' : 'OK',
    reasonCode: 'REQUIRES_REVIEW',
    message: STATE_MESSAGES.REQUIRES_REVIEW,
    policyCompliant: false,
    transactionalBlock: false,
    gateMandatory: false,
    labGateEffectiveFrom: lab_gate_effective_from,
  };
}

function reasonForState(state: LabRunState, vigency: LabVigencyStatus): string | undefined {
  if (vigency === 'UNKNOWN' && state !== 'REQUIRES_REVIEW') {
    return STATE_MESSAGES.REQUIRES_REVIEW;
  }
  return STATE_MESSAGES[state];
}

export function buildLabValidationResult(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
  run: OntRun | null;
  state: LabRunState;
  stale: boolean;
  gateMandatory: boolean;
  runtimePolicy: LabGateRuntimePolicy;
  transactionalEnforcementActive: boolean;
}): LabValidationResult {
  const { gate, equipment, cycle, run, state, stale, gateMandatory, runtimePolicy, transactionalEnforcementActive } =
    params;

  let vigencyStatus: LabVigencyStatus = 'OK';
  if (cycle.confidence === 'low') {
    vigencyStatus = 'UNKNOWN';
  } else if (stale || state === 'STALE') {
    vigencyStatus = 'STALE';
  }

  let effectiveState: LabRunState = state;
  if (stale || state === 'STALE') {
    effectiveState = 'EXPIRED';
  } else if (vigencyStatus === 'UNKNOWN' && state !== 'MISSING') {
    effectiveState = 'REQUIRES_REVIEW';
  }

  const policyCompliant =
    vigencyStatus !== 'UNKNOWN' &&
    vigencyStatus !== 'STALE' &&
    gateAllowsState(gate, state === 'STALE' ? state : effectiveState === 'EXPIRED' ? 'STALE' : effectiveState);

  const quality = run ? assessOntRunReportQuality(run) : null;
  const labVerdict =
    run && (effectiveState === 'PASS' || effectiveState === 'FAIL') ? effectiveState : undefined;

  const message = reasonForState(effectiveState, vigencyStatus);
  const { lab_gate_effective_from } = getLabGateEffectiveFromConfig();

  return {
    allowed: policyCompliant,
    gate,
    state: effectiveState,
    ...baseEquipmentFields(equipment),
    runId: run?.runId,
    recordedAt: run?.recordedAt,
    profile: quality?.profile,
    station: run?.station,
    deviceType: run?.deviceType,
    cycleStartAt: cycle.cycleStartAt ?? undefined,
    vigencyStatus,
    reasonCode: effectiveState,
    message,
    labVerdict,
    policyCompliant,
    transactionalBlock: transactionalEnforcementActive && !policyCompliant,
    gateMandatory,
    labGateEffectiveFrom: lab_gate_effective_from,
    labGatePolicyVersion: runtimePolicy.version,
    labGateEnforcementMode: runtimePolicy.enforcementMode,
    transactionalEnforcementActive,
    configurationLoadedFrom: runtimePolicy.loadedFrom,
  };
}

function withPolicyMeta(result: LabValidationResult, policy: LabGateRuntimePolicy): LabValidationResult {
  return {
    ...result,
    labGatePolicyVersion: policy.version,
    labGateEnforcementMode: policy.enforcementMode,
    configurationLoadedFrom: policy.loadedFrom,
  };
}

export function validateLabGateFromRuns(
  gate: LabGate,
  equipment: EquipmentSerialContext,
  cycle: IngressCycleContext,
  runs: OntRun[],
  runtimePolicy: LabGateRuntimePolicy = createDefaultLabGateRuntimePolicy(),
): LabValidationResult {
  const mandatory = resolveLabGateMandatory({ gate, equipment, cycle, runtimePolicy });

  if (mandatory.outcome === 'NOT_APPLICABLE_LEGACY_CYCLE') {
    return withPolicyMeta(
      buildExemptResult({
        gate,
        equipment,
        cycle,
        state: 'NOT_APPLICABLE_LEGACY_CYCLE',
      }),
      runtimePolicy,
    );
  }
  if (mandatory.outcome === 'NOT_APPLICABLE_TECHNOLOGY') {
    return withPolicyMeta(
      buildExemptResult({
        gate,
        equipment,
        cycle,
        state: 'NOT_APPLICABLE_TECHNOLOGY',
      }),
      runtimePolicy,
    );
  }
  if (mandatory.outcome === 'REQUIRES_REVIEW') {
    return withPolicyMeta(buildRequiresReviewResult({ gate, equipment, cycle }), runtimePolicy);
  }

  const aliasSet = new Set(equipment.aliases);
  const picked = pickLabRunForGate(runs, {
    gate,
    aliasSet,
    cycleStartAt: cycle.cycleStartAt,
    cycleConfidence: cycle.confidence,
  });

  return buildLabValidationResult({
    gate,
    equipment,
    cycle,
    run: picked.run,
    state: picked.state,
    stale: picked.stale,
    gateMandatory: mandatory.gateMandatory,
    runtimePolicy,
    transactionalEnforcementActive: mandatory.transactionalEnforcementActive,
  });
}