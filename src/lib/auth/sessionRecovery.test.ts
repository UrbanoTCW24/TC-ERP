import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  AUTH_RECOVERY_HALT_KEY,
  clearAuthRecoveryHalt,
  isAuthRecoveryHalted,
  isDefinitiveRefreshAuthError,
  markAuthRecoveryHalted,
} from './sessionRecovery';

describe('sessionRecovery', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    });
    clearAuthRecoveryHalt();
  });

  it('detects definitive refresh failures', () => {
    expect(isDefinitiveRefreshAuthError('refresh_token_not_found')).toBe(true);
    expect(isDefinitiveRefreshAuthError('Session not found')).toBe(true);
    expect(isDefinitiveRefreshAuthError('network error')).toBe(false);
  });

  it('halt flag blocks further client recovery attempts', () => {
    expect(isAuthRecoveryHalted()).toBe(false);
    markAuthRecoveryHalted();
    expect(sessionStorage.getItem(AUTH_RECOVERY_HALT_KEY)).toBe('1');
    expect(isAuthRecoveryHalted()).toBe(true);
    clearAuthRecoveryHalt();
    expect(isAuthRecoveryHalted()).toBe(false);
  });
});