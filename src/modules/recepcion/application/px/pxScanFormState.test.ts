/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { effectivePxScanSlotsForSubmit } from './pxScanFormState';

function formWithInputs(values: string[]): HTMLFormElement {
  const form = document.createElement('form');
  values.forEach((v, idx) => {
    const input = document.createElement('input');
    input.id = `scan-input-${idx}`;
    input.value = v;
    form.appendChild(input);
  });
  return form;
}

describe('effectivePxScanSlotsForSubmit', () => {
  it('usa series del DOM cuando el state React aún está vacío (submit tras escaneo)', () => {
    const form = formWithInputs(['QA0000000001', 'PX0000000001']);
    const effective = effectivePxScanSlotsForSubmit(form, ['', '', '', '']);
    expect(effective[0]).toBe('QA0000000001');
    expect(effective[1]).toBe('PX0000000001');
  });

  it('mantiene state si el formulario no tiene inputs', () => {
    const form = document.createElement('form');
    const state = ['A', 'B', '', ''];
    expect(effectivePxScanSlotsForSubmit(form, state)).toEqual(state);
  });
});