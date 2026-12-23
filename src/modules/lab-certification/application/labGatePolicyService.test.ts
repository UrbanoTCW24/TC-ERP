import { describe, expect, it, vi } from 'vitest';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { LAB_GATE_OPERATION_CODES } from '../domain/labGateRuntimePolicy';
import { updateLabGatePolicy } from './labGatePolicyService';

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    expected_version: 1,
    general_obligation_enabled: true,
    enforcement_mode: 'mandatory' as const,
    effective_from: '2026-11-29',
    transactional_gate_authorized: true,
    change_reason: 'prueba unitaria',
    technologies: Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((technology_id) => ({
      technology_id,
      enabled: true,
    })),
    operations: LAB_GATE_OPERATION_CODES.map((operation_code) => ({
      operation_code,
      block_when_mandatory: false,
    })),
    ...overrides,
  };
}

function buildMockAdmin(rpcResult: { ok: boolean; new_version: number | null; error_code: string | null }) {
  const rpc = vi.fn().mockResolvedValue({ data: [rpcResult], error: null });
  return { admin: { rpc } as never, rpc };
}

describe('updateLabGatePolicy', () => {
  it('rechaza fecha anterior al corte mínimo', async () => {
    const { admin } = buildMockAdmin({ ok: true, new_version: 2, error_code: null });
    const r = await updateLabGatePolicy(admin, 'u1', 'Admin', validPayload({ effective_from: '2026-01-01' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('EFFECTIVE_FROM_BEFORE_MINIMUM');
  });

  it('rechaza UUID de tecnología no autorizado', async () => {
    const { admin } = buildMockAdmin({ ok: true, new_version: 2, error_code: null });
    const techs = validPayload().technologies.map((t, i) =>
      i === 0 ? { ...t, technology_id: '00000000-0000-4000-8000-000000000099' } : t,
    );
    const r = await updateLabGatePolicy(admin, 'u1', 'Admin', validPayload({ technologies: techs }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('TECHNOLOGY_NOT_ALLOWED');
  });

  it('propaga VERSION_CONFLICT desde RPC', async () => {
    const { admin } = buildMockAdmin({ ok: false, new_version: null, error_code: 'VERSION_CONFLICT' });
    const r = await updateLabGatePolicy(admin, 'u1', 'Admin', validPayload());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('VERSION_CONFLICT');
  });

  it('ignora transactional_gate_authorized del cliente (RPC conserva flag)', async () => {
    const { admin, rpc } = buildMockAdmin({ ok: true, new_version: 2, error_code: null });
    const r = await updateLabGatePolicy(
      admin,
      'u1',
      'Admin',
      validPayload({ transactional_gate_authorized: true }),
    );
    expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalled();
    const args = rpc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(args).not.toHaveProperty('p_transactional_gate_authorized');
  });
});