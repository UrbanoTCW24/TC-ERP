/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePxBoxSavedPrediagFlags } from './usePxBoxSavedPrediagFlags';

const { apiFetch, readApiJson } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  readApiJson: vi.fn(),
}));

vi.mock('@/lib/http/apiFetch', () => ({
  apiFetch,
  readApiJson,
}));

const LOT = { techId: 't1', brandId: 'b1', modelId: 'm1' };

function mockOk(saved: string[]) {
  apiFetch.mockResolvedValueOnce({ ok: true });
  readApiJson.mockResolvedValueOnce({ savedEquipmentIds: saved });
}

describe('usePxBoxSavedPrediagFlags', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    readApiJson.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refresh envía source=px_box_saved_flags', async () => {
    vi.useRealTimers();
    mockOk(['e1']);

    const { result } = renderHook(() =>
      usePxBoxSavedPrediagFlags(true, ['e1'], LOT, 'BOX-1'),
    );

    await act(async () => {
      result.current.refresh();
      await Promise.resolve();
    });

    const lastCall = apiFetch.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    expect(String(lastCall?.[0])).toContain('source=px_box_saved_flags');
  });

  it('agrupa escaneos rápidos: ≤2 solicitudes tras debounce 450ms', async () => {
    vi.useRealTimers();

    const { rerender } = renderHook(
      ({ ids }) => usePxBoxSavedPrediagFlags(true, ids, LOT, 'BOX-1'),
      { initialProps: { ids: [] as string[] } },
    );

    mockOk(['e1', 'e2', 'e3']);

    await act(async () => {
      rerender({ ids: ['e1'] });
      rerender({ ids: ['e1', 'e2'] });
      rerender({ ids: ['e1', 'e2', 'e3'] });
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 520));
    });

    expect(apiFetch.mock.calls.length).toBeLessThanOrEqual(2);
    const lastUrl = String(apiFetch.mock.calls.at(-1)?.[0]);
    expect(lastUrl).toContain('e3');
    expect(lastUrl).toContain('source=px_box_saved_flags');
  }, 10_000);

  it('al cambiar de caja consulta prediag con los ids de la caja activa (sin esperar debounce)', async () => {
    vi.useRealTimers();
    mockOk(['e-b1']);

    const { rerender } = renderHook(
      ({ scope, ids }) => usePxBoxSavedPrediagFlags(true, ids, LOT, scope),
      { initialProps: { scope: 'CAJA-A', ids: ['e-a1', 'e-a2'] as string[] } },
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 520));
    });

    mockOk(['e-b1']);

    await act(async () => {
      rerender({ scope: 'CAJA-B', ids: ['e-b1'] });
      await Promise.resolve();
    });

    const lastUrl = String(apiFetch.mock.calls.at(-1)?.[0]);
    expect(lastUrl).toContain('e-b1');
    expect(lastUrl).not.toContain('e-a1');
  });

  it('respuesta tardía de otra caja no sobrescribe el estado actual', async () => {
    vi.useRealTimers();

    let resolveSlow: (v: { ok: boolean }) => void = () => undefined;
    apiFetch.mockImplementationOnce((_url, init?: { signal?: AbortSignal }) => {
      return new Promise<{ ok: boolean }>((resolve, reject) => {
        resolveSlow = resolve;
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    const { result, rerender } = renderHook(
      ({ box, ids }) => usePxBoxSavedPrediagFlags(true, ids, LOT, box),
      { initialProps: { box: 'BOX-A', ids: [] as string[] } },
    );

    await act(async () => {
      rerender({ box: 'BOX-A', ids: ['e1'] });
      await new Promise((r) => setTimeout(r, 520));
    });

    mockOk(['fresh']);
    mockOk(['fresh']);
    await act(async () => {
      rerender({ box: 'BOX-B', ids: ['e9'] });
      await new Promise((r) => setTimeout(r, 520));
    });

    await act(async () => {
      try {
        resolveSlow({ ok: true });
        readApiJson.mockResolvedValueOnce({ savedEquipmentIds: ['stale'] });
      } catch {
        /* petición BOX-A abortada al cambiar de caja */
      }
      await Promise.resolve();
    });

    expect([...result.current.savedEquipmentIds]).toEqual(['fresh']);
  }, 10_000);
});