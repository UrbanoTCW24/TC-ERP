import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const m306 = readFileSync(join(root, 'supabase/migrations/306_qc_listo_sin_prediag_cac.sql'), 'utf8');
const m349 = readFileSync(
  join(root, 'supabase/migrations/349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql'),
  'utf8',
);

function triggerBody(sql: string): string {
  const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.trg_series_cac_ingreso_requires_prediag');
  const end = sql.indexOf('COMMENT ON FUNCTION public.trg_series_cac_ingreso_requires_prediag');
  return sql.slice(start, end).trim();
}

describe('P0-01 hotfix 349 vs certificado 306', () => {
  it('cuerpo del trigger coincide con 306 (sin in_validation en OLD)', () => {
    expect(triggerBody(m349)).toBe(triggerBody(m306));
  });

  it('no reintroduce in_validation en guard de prediag', () => {
    expect(m349).not.toMatch(/'in_validation'/);
    expect(m349).toContain('recepcionado_bodega_general');
    expect(m349).toContain('pendiente_ingreso_bodega');
  });
});