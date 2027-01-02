import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');

function readMigration(prefix: string): string {
  if (!existsSync(migrationsDir)) return '';
  const file = readdirSync(migrationsDir).find((name) => name.includes(prefix));
  return file ? readFileSync(join(migrationsDir, file), 'utf8') : '';
}

function migration325Sql(): string {
  return readMigration('325_px_obsolete_sap');
}

function migration333Sql(): string {
  return readMigration('333_px_obs');
}

function migration347Sql(): string {
  return readMigration('347_px_obs_g985');
}

describe('migración PX-OBS-001 (325)', () => {
  const sql = migration325Sql();

  it('define inventario SAP durable y lookup por serie normalizada', () => {
    expect(sql).toContain('sap_g985_serial_inventory');
    expect(sql).toContain('sap_g985_lookup_serial');
    expect(sql).toContain('sap_g985_publish_inventory_snapshot');
  });

  it('valida SAP en capture solo con destino persistido en recepción', () => {
    expect(sql).toContain("inventory_destination, 'CENTRAL') = 'OBSOLETE'");
    expect(sql).toContain('SAP_NOT_REGISTERED');
    expect(sql).toContain('capture_rejected_sap');
    expect(sql).toContain('sap_validated_at');
  });

  it('prepara y promueve obsoletos a OBSOLETO/obsolete sin pre-diagnóstico', () => {
    expect(sql).toContain('v_target_rack');
    expect(sql).toContain("'OBSOLETO'");
    expect(sql).toContain('v_target_series_status');
    expect(sql).toContain("v_destination = 'OBSOLETE'");
  });
});

function migration348Sql(): string {
  return readMigration('348_px_obs_g985');
}

describe('migración PX-OBS-G985 seguridad (348)', () => {
  const sql = migration348Sql();

  it('revoca anon y exige rol en preflight', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.sap_g985_px_obsolete_scan_preflight');
    expect(sql).toContain('FROM PUBLIC, anon');
    expect(sql).toContain('app_assert_any_role');
  });
});

describe('migración PX-OBS-G985 (347)', () => {
  const sql = migration347Sql();

  it('define lookup PX obsoleto solo sobre inventario G985 publicado', () => {
    expect(sql).toContain('sap_g985_lookup_serial_for_px_obsolete');
    expect(sql).toContain('sap_g985_published_inventory_is_ready');
    expect(sql).toContain('FROM public.sap_g985_serial_inventory i');
    expect(sql).not.toContain('sap_obsolete_serial_catalog');
  });

  it('capture PX obsoleto usa lookup G985 dedicado', () => {
    expect(sql).toContain('sap_g985_lookup_serial_for_px_obsolete(v_sap_norm)');
    expect(sql).toContain('SAP_NOT_REGISTERED: Serie no encontrada en el inventario SAP G985');
  });
});

describe('migración 354 PX conflicto SAP', () => {
  const sql = readMigration('354_g985_intelligent');

  it('T12: preflight y capture bloquean conflicto distinto de not_found', () => {
    expect(sql).toContain("'outcome', 'sap_conflict'");
    expect(sql).toContain('SAP_SERIAL_CONFLICT');
    expect(sql).toContain('sap_g985_serial_has_open_conflict');
    const preflightIdx = sql.indexOf('sap_g985_px_obsolete_scan_preflight');
    const conflictIdx = sql.indexOf("'outcome', 'sap_conflict'", preflightIdx);
    const notFoundIdx = sql.indexOf("'outcome', 'not_found'", preflightIdx);
    expect(conflictIdx).toBeGreaterThan(preflightIdx);
    expect(notFoundIdx).toBeGreaterThan(conflictIdx);
  });
});

describe('migración PX-OBS-001 corrective (333)', () => {
  const sql = migration333Sql();

  it('exime prediag cuando inventory_destination es OBSOLETE', () => {
    expect(sql).toContain('px_reception_prediag_readiness');
    expect(sql).toContain("coalesce(v_destination, 'CENTRAL') = 'OBSOLETE'");
  });

  it('prep one box asigna rack según destino', () => {
    expect(sql).toContain('finalize_px_reception_prep_one_box_tx');
    expect(sql).toContain('v_target_rack');
    expect(sql).toContain("'OBSOLETO'");
    expect(sql).toContain("'BODEGA_CENTRAL'");
  });

  it('deduplica snapshot G985 y bloquea conflictos', () => {
    expect(sql).toContain('SAP_SNAPSHOT_DUPLICATE_CONFLICT');
    expect(sql).toContain('DISTINCT ON (stg.serial_normalized)');
  });

  it('impide PATCH directo de inventory_destination en PX', () => {
    expect(sql).toContain('trg_receptions_px_destination_guard');
    expect(sql).toContain('DIRECT_DESTINATION_FORBIDDEN');
    expect(sql).toContain('app.px_allow_inventory_destination_write');
  });
});