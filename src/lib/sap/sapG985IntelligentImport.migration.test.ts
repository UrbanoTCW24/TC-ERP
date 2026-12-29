import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');

function read353(): string {
  if (!existsSync(migrationsDir)) return '';
  const file = readdirSync(migrationsDir).find((name) => name.startsWith('354_g985'));
  return file ? readFileSync(join(migrationsDir, file), 'utf8') : '';
}

describe('migración 354 G985 intelligent import', () => {
  const sql = read353();

  it('crea inconsistencias append-only, versiones y status observations', () => {
    expect(sql).toContain('sap_g985_import_inconsistencies');
    expect(sql).toContain('sap_g985_inventory_versions');
    expect(sql).toContain('completed_with_observations');
    expect(sql).toContain('UNIQUE (job_id, serial_normalized, excel_row_number)');
    expect(sql).toContain("'LONGITUD_INVALIDA'");
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
  });

  it('finalize no resetea series con observación pendiente a Sin Coincidencia', () => {
    expect(sql).toContain('tmp_sap_observed_serials');
    expect(sql).toContain("inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE'");
  });

  it('publish omite conflictos pendientes, versiona y aplica stale guard', () => {
    expect(sql).toContain('SAP_STALE_PUBLISH');
    expect(sql).toContain('sap_g985_inventory_versions');
    expect(sql).toContain("reconciliation_status = 'pending'");
    expect(sql).toContain('TRUNCATE TABLE public.sap_g985_serial_inventory');
  });

  it('PX y tarimas distinguen conflicto de no encontrado', () => {
    expect(sql).toContain("'outcome', 'sap_conflict'");
    expect(sql).toContain('SAP_SERIAL_CONFLICT');
    expect(sql).toContain('dispatch_pallet_scan_add_tx');
    expect(sql).toContain('sap_g985_resolve_inconsistency');
  });
});
