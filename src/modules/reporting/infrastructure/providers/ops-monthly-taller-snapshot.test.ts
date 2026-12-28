import { describe, expect, it } from 'vitest';
import { isCalendarMonthOpenForSnapshot } from './ops-monthly-tech-report.provider';

describe('isCalendarMonthOpenForSnapshot', () => {
  it('marca el mes calendario actual como foto operativa de cola', () => {
    const now = new Date();
    expect(isCalendarMonthOpenForSnapshot(now.getFullYear(), now.getMonth() + 1)).toBe(true);
  });

  it('no atribuye cola actual a meses cerrados históricos', () => {
    const now = new Date();
    const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
    const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
    expect(isCalendarMonthOpenForSnapshot(prevYear, prevMonth)).toBe(false);
    expect(isCalendarMonthOpenForSnapshot(2026, 6)).toBe(false);
  });
});