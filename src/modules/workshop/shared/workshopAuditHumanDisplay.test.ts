import { describe, expect, it } from 'vitest';
import { buildHumanAuditPayloadLines } from './workshopAuditHumanDisplay';

describe('buildHumanAuditPayloadLines', () => {
  it('traduce INGRESO A TALLER desde dispersión de bodega', () => {
    const lines = buildHumanAuditPayloadLines({
      boxId: '64380135-ed23-4a7f-a3c0-0c99def8a46a',
      boxCode: 'BOX-1527',
      atomic_tx: true,
      fromStatus: 'in_central_warehouse',
      nextStatus: 'in_workshop',
      sourceModule: 'Bodega',
      targetModule: 'Taller',
    });

    const text = lines.map((l) => `${l.label}:${l.value}`).join('|');
    expect(text).toContain('Caja de origen:BOX-1527');
    expect(text).toContain('Movimiento:Bodega → Taller');
    expect(text).toContain('Estado anterior:EQUIPO LISTO / BODEGA');
    expect(text).toContain('Estado nuevo:DIAGNÓSTICO');
    expect(text).toContain('Integridad:');
    expect(text).not.toMatch(/boxId|atomic_tx|fromStatus/);
  });
});