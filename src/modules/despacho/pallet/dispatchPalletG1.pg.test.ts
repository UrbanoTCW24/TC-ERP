/**
 * TC-ERP-DSP-PALLET-001 G1 — certificación PostgreSQL efímero (concurrencia + BD-05).
 * npm run test:integration:dispatch-pallet-g1
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import {
  BRAND_ID,
  CLIENT_ID,
  MODEL_ID,
  OB_BOX_ID,
  OP_BODEGA,
  OP_SUP,
  SERIES_LISTO,
  installDispatchPalletSchema,
  seedDispatchPalletFixtures,
  setAuthSession,
  startDispatchPalletPg,
} from './dispatchPalletEphemeralHarness';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

async function openPallet(client: Client) {
  await setAuthSession(client, OP_BODEGA);
  const r = await client.query(
    `SELECT public.dispatch_pallet_open_tx($1::uuid, $2, $3::uuid) AS j`,
    [CLIENT_ID, 'Destino QA', OP_BODEGA]
  );
  return r.rows[0].j as { pallet_id: string };
}

async function confirmCriteria(client: Client, palletId: string) {
  await setAuthSession(client, OP_BODEGA);
  await client.query(
    `SELECT public.dispatch_pallet_confirm_criteria_tx($1::uuid, $2, $3, $4::uuid, $5::uuid, $6::uuid)`,
    [palletId, 'MATQA', 'VALORADO', BRAND_ID, MODEL_ID, OP_BODEGA]
  );
}

async function scanAdd(client: Client, palletId: string, token = 'SN1234567890123') {
  await setAuthSession(client, OP_BODEGA);
  const r = await client.query(
    `SELECT public.dispatch_pallet_scan_add_tx($1::uuid, $2, $3::uuid) AS j`,
    [palletId, token, OP_BODEGA]
  );
  return r.rows[0].j;
}

describe('dispatch_pallet G1 PostgreSQL efímero', () => {
  let pg: Awaited<ReturnType<typeof startDispatchPalletPg>>;
  let admin: Client;
  let aux: Client;

  beforeAll(async () => {
    pg = await startDispatchPalletPg();
    admin = pg.client;
    await installDispatchPalletSchema(admin, REPO_ROOT);
    aux = new Client({ host: '127.0.0.1', port: pg.port, user: 'postgres', database: 'postgres' });
    await aux.connect();
  }, 180_000);

  afterAll(async () => {
    try {
      await aux?.end();
    } catch {
      /* ignore */
    }
    try {
      await admin?.end();
    } catch {
      /* ignore */
    }
    await pg?.stop();
  });

  beforeEach(async () => {
    await admin.query('RESET ROLE');
    await seedDispatchPalletFixtures(admin);
  });

  it('crea tarima, confirma criterios y escanea equipo listo', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    const j = await scanAdd(admin, pallet_id);
    expect(j.success).toBe(true);
    const cnt = await admin.query(
      `SELECT item_count FROM dispatch_pallets WHERE id = $1`,
      [pallet_id]
    );
    expect(cnt.rows[0].item_count).toBe(1);
  });

  it('rechaza scan sin criterios confirmados', async () => {
    const { pallet_id } = await openPallet(admin);
    await setAuthSession(admin, OP_BODEGA);
    await expect(
      admin.query(`SELECT public.dispatch_pallet_scan_add_tx($1::uuid, $2, $3::uuid)`, [
        pallet_id,
        'SN1234567890123',
        OP_BODEGA,
      ])
    ).rejects.toThrow(/CRITERIA_NOT_CONFIRMED/);
  });

  it('rechaza material incompatible', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await admin.query('RESET ROLE');
    await admin.query(`UPDATE series SET material = 'OTRO' WHERE id = $1`, [SERIES_LISTO]);
    await expect(scanAdd(admin, pallet_id)).rejects.toThrow(/CONSOLIDATION_MISMATCH/);
  });

  it('rechaza equipo no en equipo listo', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await admin.query('RESET ROLE');
    await admin.query(`UPDATE series SET current_status = 'in_workshop' WHERE id = $1`, [SERIES_LISTO]);
    await expect(scanAdd(admin, pallet_id)).rejects.toThrow(/NOT_IN_EQUIPO_LISTO/);
  });

  it('cierra tarima con snapshot SAP ref', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await scanAdd(admin, pallet_id);
    await setAuthSession(admin, OP_BODEGA);
    await admin.query(`SELECT public.dispatch_pallet_close_tx($1::uuid, $2::uuid)`, [pallet_id, OP_BODEGA]);
    const snap = await admin.query(
      `SELECT snapshot_sap_validation_ref, snapshot_taken_at FROM dispatch_pallet_items WHERE pallet_id = $1`,
      [pallet_id]
    );
    expect(snap.rows[0].snapshot_sap_validation_ref).toBe('Validado SAP');
    expect(snap.rows[0].snapshot_taken_at).not.toBeNull();
  });

  it('marca REVALIDATION_REQUIRED ante drift SAP post-cierre', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await scanAdd(admin, pallet_id);
    await setAuthSession(admin, OP_BODEGA);
    await admin.query(`SELECT public.dispatch_pallet_close_tx($1::uuid, $2::uuid)`, [pallet_id, OP_BODEGA]);
    await admin.query('RESET ROLE');
    await admin.query(`UPDATE series SET material = 'DRIFT' WHERE id = $1`, [SERIES_LISTO]);
    await admin.query(`SELECT public.dispatch_pallet_check_sap_drift_tx($1::uuid)`, [pallet_id]);
    const st = await admin.query(`SELECT revalidation_status FROM dispatch_pallets WHERE id = $1`, [pallet_id]);
    expect(st.rows[0].revalidation_status).toBe('REVALIDATION_REQUIRED');
  });

  it('reapertura solo supervisor; bodega rechazada', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await scanAdd(admin, pallet_id);
    await setAuthSession(admin, OP_BODEGA);
    await admin.query(`SELECT public.dispatch_pallet_close_tx($1::uuid, $2::uuid)`, [pallet_id, OP_BODEGA]);
    await setAuthSession(admin, OP_BODEGA);
    await expect(
      admin.query(`SELECT public.dispatch_pallet_reopen_tx($1::uuid, $2::uuid, $3, $4::uuid)`, [
        pallet_id,
        OP_BODEGA,
        'motivo qa',
        OP_BODEGA,
      ])
    ).rejects.toThrow(/FORBIDDEN/);
    await setAuthSession(admin, OP_SUP);
    await admin.query(`SELECT public.dispatch_pallet_reopen_tx($1::uuid, $2::uuid, $3, $4::uuid)`, [
      pallet_id,
      OP_SUP,
      'supervisor autoriza',
      OP_SUP,
    ]);
    const st = await admin.query(`SELECT status FROM dispatch_pallets WHERE id = $1`, [pallet_id]);
    expect(st.rows[0].status).toBe('ABIERTA');
  });

  it('cancelación libera reserva; código pallet no reutilizable', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await scanAdd(admin, pallet_id);
    const code = (
      await admin.query(`SELECT pallet_code FROM dispatch_pallets WHERE id = $1`, [pallet_id])
    ).rows[0].pallet_code;
    await setAuthSession(admin, OP_BODEGA);
    await admin.query(`SELECT public.dispatch_pallet_cancel_tx($1::uuid, $2::uuid, $3, $4::uuid)`, [
      pallet_id,
      OP_BODEGA,
      'cancel qa',
      OP_BODEGA,
    ]);
    const res = await admin.query(
      `SELECT count(*)::int AS c FROM dispatch_logistics_reservations WHERE series_id = $1 AND released_at IS NULL`,
      [SERIES_LISTO]
    );
    expect(res.rows[0].c).toBe(0);
    const again = await openPallet(admin);
    const codes = await admin.query(`SELECT pallet_code FROM dispatch_pallets WHERE id IN ($1, $2)`, [
      pallet_id,
      again.pallet_id,
    ]);
    const list = codes.rows.map((r: { pallet_code: string }) => r.pallet_code);
    expect(list[0]).toBe(code);
    expect(new Set(list).size).toBe(2);
  });

  it('BD-05: bloquea Outbound legacy current_box_id si hay reserva tarima', async () => {
    const { pallet_id } = await openPallet(admin);
    await confirmCriteria(admin, pallet_id);
    await scanAdd(admin, pallet_id);
    await admin.query('RESET ROLE');
    await expect(
      admin.query(`UPDATE series SET current_box_id = $1 WHERE id = $2`, [OB_BOX_ID, SERIES_LISTO])
    ).rejects.toThrow(/LOGISTICS_RESERVED_PALLET/);
  });

  it('BD-05 concurrencia: dos tarimas no pueden reservar la misma serie', async () => {
    const p1 = await openPallet(admin);
    const p2 = await openPallet(admin);
    await confirmCriteria(admin, p1.pallet_id);
    await confirmCriteria(admin, p2.pallet_id);

    const results = await Promise.allSettled([
      scanAdd(admin, p1.pallet_id),
      scanAdd(aux, p2.pallet_id),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected');
    expect(ok.length).toBe(1);
    expect(bad.length).toBe(1);
    const active = await admin.query(
      `SELECT count(*)::int AS c FROM dispatch_logistics_reservations WHERE series_id = $1 AND released_at IS NULL`,
      [SERIES_LISTO]
    );
    expect(active.rows[0].c).toBe(1);
  });
});