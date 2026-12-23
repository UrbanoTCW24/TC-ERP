/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import {
  destinationsMatch,
  PX_SCAN_FORM_ATTR,
  readPxScanDestinationFromForm,
} from './pxScanDestination';

describe('pxScanDestination', () => {
  it('lee receptionId, boxCode y boxId desde el formulario', () => {
    const form = document.createElement('form');
    form.setAttribute(PX_SCAN_FORM_ATTR.receptionId, 'rec-1');
    form.setAttribute(PX_SCAN_FORM_ATTR.boxCode, 'CAJA-9');
    form.setAttribute(PX_SCAN_FORM_ATTR.boxId, 'box-uuid');
    expect(readPxScanDestinationFromForm(form)).toEqual({
      receptionId: 'rec-1',
      boxCode: 'CAJA-9',
      boxId: 'box-uuid',
    });
  });

  it('rechaza respuesta tardía si la caja activa cambió', () => {
    const requested = { receptionId: 'rec-1', boxCode: 'CAJA-A', boxId: 'a-id' };
    expect(
      destinationsMatch(requested, { receptionId: 'rec-1', boxCode: 'CAJA-B', boxId: 'b-id' }),
    ).toBe(false);
    expect(
      destinationsMatch(requested, { receptionId: 'rec-1', boxCode: 'CAJA-A', boxId: 'a-id' }),
    ).toBe(true);
  });
});