import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  roles: [] as string[],
  review: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  seq: 0,
}));

vi.mock('@/lib/supabase/server-user', () => ({ getSupabaseUserServerClient: async () => null }));
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: () => ({
    rpc: m.rpc,
    from: () => ({
      select: () => ({ eq: async () => ({ data: m.roles.map((role) => ({ role })) }) }),
    }),
  }),
}));
vi.mock('@/shared/infrastructure/http/requireApiUser', () => ({
  // Id distinto por petición: roleGuard cachea roles por usuario.
  requireApiUser: async () => ({ user: { id: `user-${++m.seq}` }, token: '', supabase: null }),
}));
vi.mock('@/modules/system-health/server/httpTelemetry', () => ({ fireHttpStatusSample: vi.fn() }));
vi.mock('@/modules/parts/server/partsService', () => ({
  reviewPartDeletion: m.review,
  deleteOrRequestPartDeletion: m.create,
  listPartDeletionRequests: m.list,
}));

import { GET, POST } from './route';

const ID = '3f0f4a52-7c1e-4b7e-9d53-0c5a1b2c3d4e';
const URL_ = 'http://localhost/api/v1/parts/deletions';
const post = (body: unknown) => POST(new Request(URL_, { method: 'POST', body: JSON.stringify(body) }));
const review = () => post({ requestId: ID, decision: 'approve' });
const create = () => post({ catalogId: ID, reason: 'pieza obsoleta' });

describe('API bajas de piezas: autorización sin AUTHZ_ENFORCE', () => {
  beforeEach(() => {
    vi.stubEnv('AUTHZ_ENFORCE', 'false');
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    m.roles = [];
    m.rpc.mockResolvedValue({ data: false, error: null });
    m.review.mockResolvedValue({ status: 'approved' });
    m.create.mockResolvedValue({ mode: 'authorization_required' });
    m.list.mockResolvedValue([]);
  });

  it.each(['tecnico', 'receptor_cac', 'bodega', 'supervisor', 'admin'])(
    '%s no puede aprobar',
    async (role) => {
      m.roles = [role];
      expect((await review()).status).toBe(403);
      expect(m.review).not.toHaveBeenCalled();
    }
  );

  it('el gerente aprueba con su propio id', async () => {
    m.rpc.mockResolvedValue({ data: true, error: null });
    expect((await review()).status).toBe(200);
    expect(m.review).toHaveBeenCalledWith(expect.objectContaining({ userId: `user-${m.seq}` }));
  });

  it('si no se puede verificar al gerente, no continúa', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await review()).status).toBe(503);
    expect(m.review).not.toHaveBeenCalled();
  });

  it('solo bodega/supervisión solicita bajas', async () => {
    m.roles = ['tecnico'];
    expect((await create()).status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
    m.roles = ['bodega'];
    expect((await create()).status).toBe(200);
  });

  it('lista: técnico no, bodega sí, gerente sin rol operativo sí', async () => {
    m.roles = ['tecnico'];
    expect((await GET(new Request(URL_))).status).toBe(403);
    m.roles = ['bodega'];
    expect((await GET(new Request(URL_))).status).toBe(200);
    m.roles = [];
    m.rpc.mockResolvedValue({ data: true, error: null });
    expect((await GET(new Request(URL_))).status).toBe(200);
  });
});
