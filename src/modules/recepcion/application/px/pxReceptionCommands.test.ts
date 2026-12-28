import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeResumeReception } from './pxReceptionCommands';
import type { PxSessionCommands } from './pxCommandTypes';

const UI_PREFS_KEY = 'tc_erp_px_ui_prefs';

function mockLocalStorage() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', ls);
  vi.stubGlobal('window', { localStorage: ls });
  return store;
}

describe('executeResumeReception', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    mockLocalStorage();
  });
  it('limpia caja escaneo y series al Continuar recepción', async () => {
    const switchReception = vi.fn().mockResolvedValue(true);
    const setSelectedBoxForScan = vi.fn();
    const setCurrentScans = vi.fn();
    const setIsReceptionStarted = vi.fn();

    const session = { switchReception } as unknown as PxSessionCommands;
    await executeResumeReception(
      { session, setIsReceptionStarted, setSelectedBoxForScan, setCurrentScans },
      'rec-1',
    );

    expect(switchReception).toHaveBeenCalledWith('rec-1');
    expect(setSelectedBoxForScan).toHaveBeenCalledWith(null);
    expect(setCurrentScans).toHaveBeenCalledWith(['', '', '', '']);
    expect(setIsReceptionStarted).toHaveBeenCalledWith(true);
  });

  it('borra selectedBoxForScan persistido en localStorage al reanudar', async () => {
    localStorage.setItem(
      UI_PREFS_KEY,
      JSON.stringify({ selectedBoxForScan: 'CAJA-99', guideDataDraft: { sap: 'x' } }),
    );

    const session = { switchReception: vi.fn().mockResolvedValue(true) } as unknown as PxSessionCommands;
    await executeResumeReception(
      {
        session,
        setIsReceptionStarted: vi.fn(),
      },
      'rec-2',
    );

    const prefs = JSON.parse(localStorage.getItem(UI_PREFS_KEY) ?? '{}') as {
      selectedBoxForScan?: string | null;
      guideDataDraft?: { sap?: string };
    };
    expect(prefs.selectedBoxForScan).toBeNull();
    expect(prefs.guideDataDraft?.sap).toBe('x');
  });
});