import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const m352 = readFileSync(
  join(root, 'supabase/migrations/352_cac_series_active_service_order_index_predicates.sql'),
  'utf8',
);

describe('352 CAC series_active_service_order index predicates', () => {
  it('incluye predicados explícitos para índices parciales', () => {
    expect(m352).toContain('s.serial_normalized IS NOT NULL');
    expect(m352).toContain("s.serial_normalized <> ''");
    expect(m352).toContain('so2.main_serial_normalized IS NOT NULL');
    expect(m352).toContain("so2.main_serial_normalized <> ''");
    expect(m352).toContain('OFFSET 0');
  });

  it('mantiene plpgsql STABLE SECURITY DEFINER', () => {
    expect(m352).toContain('LANGUAGE plpgsql');
    expect(m352).toContain('SECURITY DEFINER');
  });

  it('conserva optimización 322 (OFFSET 0 + igualdad normalizada)', () => {
    const m322 = readFileSync(
      join(root, 'supabase/migrations/322_series_active_service_order_index_lookup.sql'),
      'utf8',
    );
    expect(m352).toContain('OFFSET 0');
    expect(m322).toContain('OFFSET 0');
    expect(m352).toContain('AND s.serial_normalized = v_key');
    expect(m322).toContain('WHERE s.serial_normalized = v_key');
  });
});