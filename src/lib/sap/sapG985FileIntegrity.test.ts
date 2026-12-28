import { describe, expect, it } from 'vitest';
import {
  assertSapG985UploadBytes,
  sha256HexFromBytes,
} from './sapG985FileIntegrity';

function zipWithDeclaredSizes(compressed: number, uncompressed: number): Uint8Array {
  const name = new TextEncoder().encode('xl/workbook.xml');
  const local = new Uint8Array(30 + name.length + compressed);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(8, 0, true);
  localView.setUint32(18, compressed, true);
  localView.setUint32(22, uncompressed, true);
  localView.setUint16(26, name.length, true);
  local.set(name, 30);

  const central = new Uint8Array(46 + name.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint32(16, 0, true);
  centralView.setUint32(20, compressed, true);
  centralView.setUint32(24, uncompressed, true);
  centralView.setUint16(28, name.length, true);
  centralView.setUint32(42, 0, true);
  central.set(name, 46);

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, 1, true);
  eocdView.setUint16(10, 1, true);
  eocdView.setUint32(12, central.length, true);
  eocdView.setUint32(16, local.length, true);

  const out = new Uint8Array(local.length + central.length + eocd.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(eocd, local.length + central.length);
  return out;
}

describe('sapG985FileIntegrity', () => {
  it('acepta un XLSX ZIP mínimo y calcula SHA-256 estable', async () => {
    const bytes = zipWithDeclaredSizes(12, 24);
    const result = assertSapG985UploadBytes({
      fileName: 'G985.xlsx',
      bytes,
      declaredSize: bytes.byteLength,
    });
    expect(result.format).toBe('xlsx');
    const hash = await sha256HexFromBytes(bytes);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await sha256HexFromBytes(bytes)).toBe(hash);
  });

  it('rechaza un archivo que no es ZIP/XLSX', () => {
    const bytes = new TextEncoder().encode('esto no es un excel');
    expect(() =>
      assertSapG985UploadBytes({
        fileName: 'G985.xlsx',
        bytes,
        declaredSize: bytes.byteLength,
      })
    ).toThrow(/corrupto|formato/i);
  });

  it('rechaza un ZIP cuya expansión declarada parece bomba', () => {
    const bytes = zipWithDeclaredSizes(10, 50_000_000);
    expect(() =>
      assertSapG985UploadBytes({
        fileName: 'G985.xlsx',
        bytes,
        declaredSize: bytes.byteLength,
      })
    ).toThrow(/compresi[oó]n|zip/i);
  });

  it('rechaza tamaño distinto al declarado en el job', () => {
    const bytes = zipWithDeclaredSizes(12, 24);
    expect(() =>
      assertSapG985UploadBytes({
        fileName: 'G985.xlsx',
        bytes,
        declaredSize: bytes.byteLength + 10,
      })
    ).toThrow(/tamaño/i);
  });
});
