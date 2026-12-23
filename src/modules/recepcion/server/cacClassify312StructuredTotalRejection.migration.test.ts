import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '312_cac_classify_structured_total_rejection.sql'),
  'utf8'
);

describe('312_cac_classify_structured_total_rejection', () => {
  it('returns structured JSON when preflight rejects all units', () => {
    expect(migration).toContain("'rejected_all', true");
    expect(migration).toContain("'classification_outcome', 'rejected_all'");
    expect(migration).toContain("'units_processed', 0");
    expect(migration.includes('IF jsonb_array_length(v_valid_units) = 0 THEN')).toBe(true);
    expect(
      migration.includes(
        "RAISE EXCEPTION 'No hay equipos para clasificar. %',\n      coalesce(v_errors->0->>'error'"
      )
    ).toBe(false);
  });

  it('preserves auth raises and writer grant surface', () => {
    expect(migration).toContain("RAISE EXCEPTION 'Not authenticated'");
    expect(migration).toContain('classify_equipment_batch_tx_validated_write');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.classify_equipment_batch_tx');
    expect(migration).toContain('TO authenticated, service_role');
    expect(migration).not.toContain('TO anon');
  });
});