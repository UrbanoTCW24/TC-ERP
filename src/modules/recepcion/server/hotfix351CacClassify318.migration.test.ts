import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const m318 = readFileSync(
  join(root, 'supabase/migrations/318_cac_classify_perf_setbased_and_tray.sql'),
  'utf8',
);
const m351 = readFileSync(
  join(root, 'supabase/migrations/351_hotfix_p0_03_restore_cac_classify_318_perf.sql'),
  'utf8',
);

function bodyAfterHeader(sql: string): string {
  const marker = 'CREATE OR REPLACE FUNCTION public.series_active_service_order';
  return sql.slice(sql.indexOf(marker)).trim();
}

describe('P0-03 hotfix 351 vs certificado 318', () => {
  it('restaura el cuerpo funcional 318 (perf classify)', () => {
    expect(bodyAfterHeader(m351)).toBe(bodyAfterHeader(m318));
  });

  it('incluye serial_normalized en validated_write', () => {
    expect(m351).toContain('s.serial_normalized = v_sn');
    expect(m351).toContain('so.main_serial_normalized = v_main_key');
  });
});