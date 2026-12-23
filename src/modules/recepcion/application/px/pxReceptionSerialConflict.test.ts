import { describe, expect, it } from 'vitest';
import {
  findPxReceptionSerialConflict,
  formatPxPreflightDuplicateDescription,
} from './pxReceptionSerialConflict';

describe('findPxReceptionSerialConflict', () => {
  const liveBase = [
    { boxCode: 'CAJA-1', sn: 'SER-A', equipmentId: 'eq-1' },
    {
      boxCode: 'CAJA-2',
      sn: 'MAIN-B',
      s2: 'SEC-B',
      equipmentId: 'eq-2',
    },
  ];

  it('detecta reescaneo del mismo S1 ya capturado', () => {
    const conflict = findPxReceptionSerialConflict(['ser-a', '', '', ''], liveBase);
    expect(conflict).toEqual({
      serial: 'SER-A',
      formSlot: 'S1',
      existingBoxCode: 'CAJA-1',
      existingSlot: 'S1',
      existingEquipmentId: 'eq-1',
    });
  });

  it('detecta choque de S1 contra S2 en otra caja con la misma normalización', () => {
    const conflict = findPxReceptionSerialConflict(['sec-b', '', '', ''], liveBase);
    expect(conflict?.serial).toBe('SEC-B');
    expect(conflict?.formSlot).toBe('S1');
    expect(conflict?.existingBoxCode).toBe('CAJA-2');
    expect(conflict?.existingSlot).toBe('S2');
  });

  it('no bloquea tras anulación cuando la serie ya no está en liveSeries', () => {
    const afterVoid = liveBase.filter((e) => e.equipmentId !== 'eq-1');
    const conflict = findPxReceptionSerialConflict(['SER-A', '', '', ''], afterVoid);
    expect(conflict).toBeNull();
  });

  it('overlay desactualizado en estado React no aplica si liveSeries (ref) ya no tiene la serie', () => {
    const refAfterVoid: typeof liveBase = [{ boxCode: 'CAJA-2', sn: 'MAIN-B', s2: 'SEC-B', equipmentId: 'eq-2' }];
    const staleStateStillHasVoided = [
      ...liveBase,
      { boxCode: 'CAJA-1', sn: 'SER-A', equipmentId: 'eq-1' },
    ];
    const conflictFromRef = findPxReceptionSerialConflict(['SER-A', '', '', ''], refAfterVoid);
    const conflictFromStale = findPxReceptionSerialConflict(['SER-A', '', '', ''], staleStateStillHasVoided);
    expect(conflictFromRef).toBeNull();
    expect(conflictFromStale).not.toBeNull();
  });
});

describe('formatPxPreflightDuplicateDescription', () => {
  it('arma mensaje accionable con caja y posición', () => {
    const msg = formatPxPreflightDuplicateDescription({
      serial: 'SN-1',
      formSlot: 'S1',
      existingBoxCode: 'CAJA-9',
      existingSlot: 'S2',
    });
    expect(msg).toBe(
      'La serie SN-1, ingresada en S1, ya está registrada en la caja CAJA-9, posición S2. Revise esa caja antes de continuar.',
    );
  });
});