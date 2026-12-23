import { renderHook, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useWorkshopOperateSubmitLock } from './useWorkshopOperateSubmitLock';

describe('useWorkshopOperateSubmitLock', () => {
  it('escenario 03: segundo acquire síncrono falla antes del await', () => {
    const { result } = renderHook(() => useWorkshopOperateSubmitLock());
    let first = false;
    let second = false;
    act(() => {
      first = result.current.tryAcquire();
      second = result.current.tryAcquire();
    });
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(result.current.submitting).toBe(true);
    act(() => {
      result.current.release();
    });
    expect(result.current.submitting).toBe(false);
    act(() => {
      expect(result.current.tryAcquire()).toBe(true);
    });
  });
});