import { describe, expect, it } from 'vitest';
import {
  encodeDespachoHistoryCursor,
  parseDespachoHistoryCursor,
  rpcCursorToEncoded,
} from './despachoHistoryCursor';

describe('despachoHistoryCursor', () => {
  const sample = {
    at: '2025-01-15T12:00:00.000Z',
    id: '550e8400-e29b-41d4-a716-446655440000',
  };

  it('round-trip encode/parse', () => {
    const enc = encodeDespachoHistoryCursor(sample);
    expect(parseDespachoHistoryCursor(enc)).toEqual(sample);
  });

  it('rechaza cursor corrupto', () => {
    expect(parseDespachoHistoryCursor('not-valid')).toBeNull();
    expect(parseDespachoHistoryCursor('')).toBeNull();
  });

  it('rpcCursorToEncoded', () => {
    expect(rpcCursorToEncoded(sample)).toBeTruthy();
    expect(rpcCursorToEncoded({ at: 'x', id: 'bad' })).toBeNull();
  });
});