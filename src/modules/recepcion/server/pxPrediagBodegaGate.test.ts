import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '300_px_bodega_requires_prediag.sql'),
  'utf8',
);

const errorMapping = readFileSync(
  join(process.cwd(), 'src', 'lib', 'database', 'pxRpcErrorMapping.ts'),
  'utf8',
);

describe('PX bodega requires prediag migration', () => {
  it('expone RPC de readiness y triggers en boxes/equipment', () => {
    expect(migration).toContain('px_reception_prediag_readiness');
    expect(migration).toContain('PREDIAG_REQUIRED');
    expect(migration).toContain('px_box_bodega_requires_prediag');
    expect(migration).toContain('px_equipment_promote_requires_prediag');
  });
});

const migration301 = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '301_cac_warehouse_ingreso_requires_prediag.sql'),
  'utf8',
);

describe('PX prediag error mapping', () => {
  it('mapea PREDIAG_REQUIRED para finalize', () => {
    expect(errorMapping).toContain('PREDIAG_REQUIRED');
    expect(errorMapping).toContain('PREDIAG_REQUIRED_CAC');
  });
});

describe('CAC warehouse ingreso requires prediag', () => {
  it('trigger en series y excepción PREDIAG_REQUIRED_CAC', () => {
    expect(migration301).toContain('PREDIAG_REQUIRED_CAC');
    expect(migration301).toContain('service_order_has_operator_prediag');
  });
});