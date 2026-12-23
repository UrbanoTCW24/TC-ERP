import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  userHasAnyOperationalRole: vi.fn(),
  userCanAccessWorkshopTab: vi.fn(),
  assertScope: vi.fn(),
  validateSeries: vi.fn(),
  validateBatch: vi.fn(),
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
vi.mock('@/shared/authz/requireWorkshopTabAccess', () => ({
  userCanAccessWorkshopTab: mocks.userCanAccessWorkshopTab,
}));
vi.mock('@/modules/lab-certification/infrastructure/assertWorkshopSeriesScope', () => ({
  assertSeriesIdsInWorkshopScope: mocks.assertScope,
}));
vi.mock('@/modules/lab-certification/application/validateLabGate', () => ({
  validateLabGateForSeries: mocks.validateSeries,
}));
vi.mock('@/modules/lab-certification/application/validateLabGateBatch', () => ({
  validateLabGateBatch: mocks.validateBatch,
}));
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: mocks.getSupabaseServerClient,
}));

describe('lab-certification API (integración mock)', () => {
  type GetHandler = typeof import('@/app/api/v1/workshop/lab-certification/route').GET;
  let GET: GetHandler;

  beforeAll(async () => {
    ({ GET } = await import('@/app/api/v1/workshop/lab-certification/route'));
  }, 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupabaseServerClient.mockReturnValue({});
  });

  it('GET rechaza sin JWT', async () => {
    mocks.requireApiUser.mockResolvedValue(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    );
    const res = await GET(new Request('http://x/api?seriesId=00000000-0000-4000-8000-000000000001'));
    expect(res.status).toBe(401);
  });

  it('GET rechaza sin rol taller', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(false);
    const res = await GET(new Request('http://x/api?seriesId=00000000-0000-4000-8000-000000000001'));
    expect(res.status).toBe(403);
  });

  it('GET rechaza sin tab diagnóstico', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(true);
    mocks.userCanAccessWorkshopTab.mockResolvedValue(false);
    const res = await GET(new Request('http://x/api?seriesId=00000000-0000-4000-8000-000000000001'));
    expect(res.status).toBe(403);
  });

  it('GET 404 si serie fuera de pipeline', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(true);
    mocks.userCanAccessWorkshopTab.mockResolvedValue(true);
    mocks.assertScope.mockResolvedValue({ ok: false, missing: ['x'] });
    const sid = '00000000-0000-4000-8000-000000000099';
    const res = await GET(new Request(`http://x/api?seriesId=${sid}`));
    expect(res.status).toBe(404);
  });

  it('GET rechaza gate inválido (validación Zod)', async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: 'u1' } });
    mocks.userHasAnyOperationalRole.mockResolvedValue(true);
    const sid = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';
    const res = await GET(new Request(`http://x/api?seriesId=${sid}&gate=INVALID`));
    expect(res.status).toBe(400);
  });
});