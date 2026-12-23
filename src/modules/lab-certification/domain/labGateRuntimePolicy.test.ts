import { describe, expect, it } from 'vitest';
import {
  createDefaultLabGateRuntimePolicy,
  createLabGateMandatoryPolicyForTests,
  resolveDynamicMandatory,
} from './labGateRuntimePolicy';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from './labGateTechnologyScope';

describe('labGateRuntimePolicy (Fase 1.4)', () => {
  it('estado inicial: general off, sin enforcement transaccional', () => {
    const p = createDefaultLabGateRuntimePolicy();
    const r = resolveDynamicMandatory({
      policy: p,
      gate: 'INITIAL_DIAGNOSTIC',
      technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
      staticGateMandatory: true,
    });
    expect(r.gateMandatory).toBe(false);
    expect(r.transactionalEnforcementActive).toBe(false);
  });

  it('obligatorio admin sin transactional_gate_authorized → no bloqueo', () => {
    const p = createLabGateMandatoryPolicyForTests();
    const r = resolveDynamicMandatory({
      policy: p,
      gate: 'INITIAL_DIAGNOSTIC',
      technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
      staticGateMandatory: true,
    });
    expect(r.gateMandatory).toBe(true);
    expect(r.transactionalEnforcementActive).toBe(false);
  });

  it('transaccional solo con flag autorizado + operación preparada', () => {
    const p = createLabGateMandatoryPolicyForTests();
    p.transactionalGateAuthorized = true;
    const ops = new Map(p.operationBlockWhenMandatory);
    ops.set('GATE:QUALITY_CONTROL', true);
    const policy = { ...p, operationBlockWhenMandatory: ops };
    const r = resolveDynamicMandatory({
      policy,
      gate: 'QUALITY_CONTROL',
      technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_1,
      staticGateMandatory: true,
    });
    expect(r.gateMandatory).toBe(true);
    expect(r.transactionalEnforcementActive).toBe(true);
  });

  it('tecnología deshabilitada en admin → sin obligatoriedad', () => {
    const p = createLabGateMandatoryPolicyForTests();
    const tech = new Map(p.technologyEnabled);
    tech.set(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON, false);
    const policy = { ...p, technologyEnabled: tech };
    const r = resolveDynamicMandatory({
      policy,
      gate: 'INITIAL_DIAGNOSTIC',
      technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
      staticGateMandatory: true,
    });
    expect(r.gateMandatory).toBe(false);
  });
});