import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  userHasAnyOperationalRole: vi.fn(),
  getLabGatePolicyForAdmin: vi.fn(),
  updateLabGatePolicy: vi.fn(),
  listLabGatePolicyAudit: vi.fn(),
  getSupabaseServerClient: vi.fn(),
}));

vi.mock('@/shared/infrastructure/http/requireApiUser', () => ({
  requireApiUser: mocks.requireApiUser,
}));
vi.mock('@/shared/authz/roleGuard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/authz/roleGuard')>();
  return {
    ...actual,
    userHasAnyOperationalRole: mocks.userHasAnyOperationalRole,
  };
});
vi.mock('@/modules/lab-certification/application/labGatePolicyService', () => ({
  getLabGatePolicyForAdmin: mocks.getLabGatePolicyForAdmin,
  updateLabGatePolicy: mocks.updateLabGatePolicy,
  listLabGatePolicyAudit: mocks.listLabGatePolicyAudit,
}));
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: mocks.getSupabaseServerClient,
}));

describe('lab-gate-policy API (integración mock)', () => {
  type GetHandler = typeof import('@/app/api/v1/admin/lab-gate-policy/route').GET;
  type PutHandler = typeof import('@/app/api/v1/admin/lab-gate-policy/route').PUT;
  type GetAuditHandler = typeof import('@/app/api/v1/admin/lab-gate-policy/audit/route').GET;
  let getPolicy: GetHandler;
  let putPolicy: PutHandler;
  let getAudit: GetAuditHandler;

  beforeAll(async () => {
    ({ GET: getPolicy, PUT: putPolicy } = await import('@/app/api/v1/admin/lab-gate-policy/route'));
    ({ GET: getAudit } = await import('@/app/api/v1/admin/lab-gate-policy/audit/route'));
  }, 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupabaseServerClient.mockReturnValue({});
    mocks.getLabGatePolicyForAdmin.mockResolvedValue({ version: 1 });
    mocks.listLabGatePolicyAudit.mockResolvedValue([]);
  });

  it('GET rechaza sin JWT', async () => {
    mocks.requireApiUser.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    const res = await getPolicy(new Request('http://x/api/v1/admin/lab-gate-policy'));
    expect(res.status).toBe(401);
  });

  it('GET rechaza sin rol lectura', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1', email: 'x@y.com' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(false);
    const res = await getPolicy(new Request('http://x/api/v1/admin/lab-gate-policy'));
    expect(res.status).toBe(403);
  });

  it('PUT rechaza sin rol escritura', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1', email: 'x@y.com' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(false);
    const res = await putPolicy(
      new Request('http://x/api/v1/admin/lab-gate-policy', {
        method: 'PUT',
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(403);
  });

  it('GET audit rechaza sin rol auditoría', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1', email: 'x@y.com' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(false);
    const res = await getAudit(new Request('http://x/api/v1/admin/lab-gate-policy/audit'));
    expect(res.status).toBe(403);
  });
});