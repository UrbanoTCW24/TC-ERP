/**
 * INC-AUTH-01 — Certificación automatizada de los 6 escenarios G5 pendientes
 * (G5-03, G5-04, G5-05, G5-06, G5-08, G5-09) + verificación G5-01/02/07.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

// Mock controlado de appConfig y browser client para ejercitar la lógica real sin red
const mockAppConfig = {
  supabase: {
    url: 'http://127.0.0.1:54331',
    anonKey: 'anon-isolated-test',
    configured: true,
  },
  runtimeProfile: 'isolated-qa',
};

let mockBrowserClient: {
  auth: {
    getSession: ReturnType<typeof vi.fn>;
    refreshSession: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };
} | null = null;

vi.mock('@/lib/app-config', () => ({
  appConfig: mockAppConfig,
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => mockBrowserClient as unknown as SupabaseClient | null,
}));

// Bus BroadcastChannel en memoria para simular 2 pestañas reales en jsdom/node
class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  name: string;
  private listeners = new Set<(ev: MessageEvent) => void>();

  constructor(name: string) {
    this.name = name;
    let set = FakeBroadcastChannel.channels.get(name);
    if (!set) {
      set = new Set();
      FakeBroadcastChannel.channels.set(name, set);
    }
    set.add(this);
  }

  addEventListener(_type: string, fn: (ev: MessageEvent) => void) {
    this.listeners.add(fn);
  }

  removeEventListener(_type: string, fn: (ev: MessageEvent) => void) {
    this.listeners.delete(fn);
  }

  postMessage(data: unknown) {
    const peers = FakeBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer === this) continue;
      for (const fn of peer.listeners) {
        fn({ data } as MessageEvent);
      }
    }
  }

  close() {
    FakeBroadcastChannel.channels.get(this.name)?.delete(this);
    this.listeners.clear();
  }
}

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    _map: store,
  };
}

describe('INC-AUTH-01 G5 Certification (G5-03..G5-09)', () => {
  let sessionStore: ReturnType<typeof makeMemoryStorage>;
  let localStore: ReturnType<typeof makeMemoryStorage>;
  let assignSpy: ReturnType<typeof vi.fn>;
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    FakeBroadcastChannel.channels.clear();
    sessionStore = makeMemoryStorage();
    localStore = makeMemoryStorage();
    assignSpy = vi.fn();

    vi.stubGlobal('window', {});
    vi.stubGlobal('sessionStorage', sessionStore);
    vi.stubGlobal('localStorage', localStore);
    vi.stubGlobal('location', { assign: assignSpy });
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);

    mockAppConfig.supabase.url = 'http://127.0.0.1:54331';
    mockAppConfig.runtimeProfile = 'isolated-qa';

    mockBrowserClient = {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
        refreshSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'fresh-jwt-token' } },
          error: null,
        }),
        signOut: vi.fn().mockResolvedValue({ error: null }),
      },
    };
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.unstubAllGlobals();
  });

  it('G5-03: bloquea next dev (:3000) contra Supabase productivo sin opt-in y permite con TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1', async () => {
    const { assertLocalDevNotPointingAtProd } = await import('@/lib/supabase/localDevGuard');

    delete process.env.TC_ERP_ALLOW_PROD_SUPABASE_LOCAL;
    delete process.env.VERCEL;
    delete process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    mockAppConfig.supabase.url = 'https://gpvocfptmsskgfpacadl.supabase.co';

    expect(() => assertLocalDevNotPointingAtProd()).toThrow(
      /Next en desarrollo apunta a Supabase cloud\/producción/i,
    );

    // Con opt-in explícito sí permite diagnóstico controlado
    process.env.TC_ERP_ALLOW_PROD_SUPABASE_LOCAL = '1';
    expect(() => assertLocalDevNotPointingAtProd()).not.toThrow();

    // Sin opt-in pero apuntando a aislado 127.0.0.1:54331 sí permite
    delete process.env.TC_ERP_ALLOW_PROD_SUPABASE_LOCAL;
    mockAppConfig.supabase.url = 'http://127.0.0.1:54331';
    expect(() => assertLocalDevNotPointingAtProd()).not.toThrow();
  });

  it('G5-04: dos llamadas/pestañas concurrentes comparten un único refresh sin tormenta refresh_token_not_found', async () => {
    const { coordinatedRefreshAccessToken } = await import('@/lib/auth/refreshCoordinator');
    const { broadcastAuthTabMessage } = await import('@/lib/auth/authTabSync');

    let resolveRefresh!: (v: unknown) => void;
    mockBrowserClient!.auth.refreshSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    // 3 invocaciones simultáneas en la misma pestaña → 1 solo refreshSession()
    const p1 = coordinatedRefreshAccessToken('http_401');
    const p2 = coordinatedRefreshAccessToken('http_401');
    const p3 = coordinatedRefreshAccessToken('missing_bearer');

    // Esperar microtask de getSession() dentro de refreshCoordinator
    await Promise.resolve();
    await Promise.resolve();
    expect(mockBrowserClient!.auth.refreshSession).toHaveBeenCalledTimes(1);
    resolveRefresh({ data: { session: { access_token: 'tok-single-flight' } }, error: null });

    const [t1, t2, t3] = await Promise.all([p1, p2, p3]);
    expect(t1).toBe('tok-single-flight');
    expect(t2).toBe('tok-single-flight');
    expect(t3).toBe('tok-single-flight');

    // Simular pestaña par (Tab B) avisando REFRESH_IN_FLIGHT → Tab A espera y lee getSession sin nuevo POST /token
    mockBrowserClient!.auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'tok-from-peer-tab' } },
    });
    broadcastAuthTabMessage({ type: 'REFRESH_IN_FLIGHT', at: Date.now() });
    const tPeer = await coordinatedRefreshAccessToken('http_401');
    expect(tPeer).toBe('tok-from-peer-tab');
    expect(mockBrowserClient!.auth.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('G5-05: pestaña A invalida sesión (refresh_token_not_found) → broadcast RECOVERY_HALT detiene pestaña B sin reintentos', async () => {
    const { coordinatedRefreshAccessToken } = await import('@/lib/auth/refreshCoordinator');
    const { isAuthRecoveryHalted } = await import('@/lib/auth/sessionRecovery');
    const { subscribeAuthTabMessages } = await import('@/lib/auth/authTabSync');

    const receivedByTabB: string[] = [];
    const unsubB = subscribeAuthTabMessages((msg) => {
      receivedByTabB.push(msg.type);
    });

    mockBrowserClient!.auth.refreshSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid Refresh Token: refresh_token_not_found' },
    });

    const token = await coordinatedRefreshAccessToken('http_401');
    expect(token).toBeNull();
    expect(isAuthRecoveryHalted()).toBe(true);
    expect(receivedByTabB).toContain('RECOVERY_HALT');
    expect(assignSpy).toHaveBeenCalledWith('/');

    // Reintentos posteriores bloqueados por halt (0 llamadas adicionales a refreshSession)
    const retry = await coordinatedRefreshAccessToken('http_401');
    expect(retry).toBeNull();
    expect(mockBrowserClient!.auth.refreshSession).toHaveBeenCalledTimes(1);

    unsubB();
  });

  it('G5-06 & G5-07: apiFetch reintenta exactamente una vez GET tras 401 y nunca reintenta POST de escritura', async () => {
    const { apiFetch } = await import('@/lib/http/apiFetch');

    const fetchMock = vi
      .fn()
      // 1a llamada GET -> 401
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'No autenticado' }), { status: 401 }))
      // 2a llamada GET (retry tras refresh) -> 200
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      // 3a llamada POST -> 401 (no debe reintentar)
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'No autenticado' }), { status: 401 }));

    vi.stubGlobal('fetch', fetchMock);
    mockBrowserClient!.auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'expired-jwt' } },
    });
    mockBrowserClient!.auth.refreshSession.mockResolvedValue({
      data: { session: { access_token: 'refreshed-jwt' } },
      error: null,
    });

    // G5-06: GET 401 -> 1 refresh -> 1 retry -> 200
    const getRes = await apiFetch('/api/v1/catalogs/reference', { method: 'GET' });
    expect(getRes.status).toBe(200);
    expect(mockBrowserClient!.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // G5-07: POST 401 -> 0 retries adicionales
    const postRes = await apiFetch('/api/v1/backoffice/classify-equipment-batch', {
      method: 'POST',
      body: JSON.stringify({ units: [] }),
    });
    expect(postRes.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('G5-08: logout/recovery usa exclusivamente scope local (nunca revoca sesiones globales en otros dispositivos)', async () => {
    const { recoverFromDefinitiveAuthFailure } = await import('@/lib/auth/sessionRecovery');

    await recoverFromDefinitiveAuthFailure(mockBrowserClient as unknown as SupabaseClient);

    expect(mockBrowserClient!.auth.signOut).toHaveBeenCalledTimes(1);
    expect(mockBrowserClient!.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('G5-09: nuevo login limpia halt y aísla namespaces de presencia por entorno (54331 vs 54431 vs prod)', async () => {
    const {
      clearAuthRecoveryHalt,
      isAuthRecoveryHalted,
      markAuthRecoveryHalted,
    } = await import('@/lib/auth/sessionRecovery');
    const {
      clearErpSessionId,
      erpSessionStorageKey,
      getErpSessionId,
      setErpSessionId,
    } = await import('@/lib/session/erpSessionStorage');

    markAuthRecoveryHalted();
    expect(isAuthRecoveryHalted()).toBe(true);

    clearAuthRecoveryHalt();
    expect(isAuthRecoveryHalted()).toBe(false);

    mockAppConfig.supabase.url = 'http://127.0.0.1:54331';
    const key54331 = erpSessionStorageKey();
    setErpSessionId('sess-54331');
    expect(getErpSessionId()).toBe('sess-54331');

    mockAppConfig.supabase.url = 'http://127.0.0.1:54431';
    const key54431 = erpSessionStorageKey();
    expect(key54431).not.toBe(key54331);
    expect(getErpSessionId()).toBeNull();
    setErpSessionId('sess-54431');
    expect(getErpSessionId()).toBe('sess-54431');

    clearErpSessionId();
    expect(getErpSessionId()).toBeNull();
    mockAppConfig.supabase.url = 'http://127.0.0.1:54331';
    expect(getErpSessionId()).toBe('sess-54331');
  });
});
