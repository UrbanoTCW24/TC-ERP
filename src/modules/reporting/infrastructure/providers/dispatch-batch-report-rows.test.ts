import { describe, expect, it } from 'vitest';
import { buildDispatchBatchReportRows } from './dispatch-batch-report-rows';

const batchClosed = {
  id: 'b1',
  batch_number: 'LS-QA-00001',
  status: 'CERRADO',
  destination: 'Cliente QA',
  created_at: '2026-06-15T18:00:00.000Z',
};

const batchOpen = {
  ...batchClosed,
  batch_number: 'LS-QA-00002',
  status: 'ABIERTO',
};

describe('buildDispatchBatchReportRows', () => {
  it('lote cerrado sin movimientos → fila Sin movimientos', () => {
    const rows = buildDispatchBatchReportRows(batchClosed, [], []);
    expect(rows).toHaveLength(1);
    expect(rows[0].Referencia).toBe('Sin movimientos');
    expect(rows[0]['Estado Lote']).toBe('CERRADO');
  });

  it('lote abierto con accesorios OUT', () => {
    const rows = buildDispatchBatchReportRows(batchOpen, [
      {
        quantity: 3,
        destination: 'Bodega X',
        condition: 'BUENO',
        created_at: '2026-06-16T12:00:00.000Z',
        accessories: { name: 'Cable HDMI' },
      },
    ], []);
    expect(rows).toHaveLength(1);
    expect(rows[0].Tipo).toBe('Accesorio');
    expect(rows[0].Cantidad).toBe(3);
    expect(rows[0].Referencia).toBe('Cable HDMI');
  });

  it('lote con despacho de equipo vinculado', () => {
    const rows = buildDispatchBatchReportRows(batchClosed, [], [
      {
        id: 'd1',
        guide_number: 'G-999',
        notes: 'Guía salida',
        dispatched_at: '2026-06-17T15:30:00.000Z',
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].Tipo).toBe('Despacho equipo');
    expect(rows[0].Referencia).toBe('G-999');
    expect(rows[0].Cantidad).toBe(1);
  });

  it('lote con múltiples movimientos (accesorio + equipo)', () => {
    const rows = buildDispatchBatchReportRows(
      batchClosed,
      [
        {
          quantity: 1,
          destination: null,
          condition: 'NUEVO',
          created_at: '2026-06-16T12:00:00.000Z',
          accessories: { name: 'Control remoto' },
        },
        {
          quantity: 2,
          destination: null,
          condition: 'USADO',
          created_at: '2026-06-16T13:00:00.000Z',
          accessories: { name: 'Fuente' },
        },
      ],
      [
        {
          id: 'd2',
          guide_number: null,
          notes: null,
          dispatched_at: '2026-06-17T16:00:00.000Z',
        },
      ],
    );
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.Tipo === 'Accesorio')).toHaveLength(2);
    expect(rows.filter((r) => r.Tipo === 'Despacho equipo')).toHaveLength(1);
  });
});