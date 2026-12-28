import { describe, expect, it } from 'vitest';
import { listoCountFromAllTabs } from '@/modules/workshop/server/workshopTasksService';

describe('listoCountFromAllTabs', () => {
  it('usa el conteo auditado de count_workshop_os_all_tabs', () => {
    expect(listoCountFromAllTabs({ listo: 42, diagnostico: 10 })).toBe(42);
  });

  it('no acepta un conteo crudo de in_central_warehouse como sustituto', () => {
    expect(listoCountFromAllTabs({ in_central_warehouse: 900 })).toBeNull();
    expect(listoCountFromAllTabs(null)).toBeNull();
    expect(listoCountFromAllTabs({ listo: 'nope' })).toBeNull();
  });
});
