import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inspectSapG985StorageTransfer } from './sapG985StorageObjectMeta';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const jobId = '11111111-1111-4111-8111-111111111111';
const bucket = 'sap-imports';
const storagePath = `${userId}/${jobId}/G985.xlsx`;
const expectedSize = 7764105;

function buildSupabase(storedSize: number | null): SupabaseClient {
  return {
    schema: () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () =>
                storedSize == null
                  ? { data: null, error: null }
                  : { data: { metadata: { size: storedSize } }, error: null },
            }),
          }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        list: async () => ({
          data:
            storedSize == null
              ? []
              : [{ name: 'G985.xlsx', metadata: { size: storedSize } }],
          error: null,
        }),
        createSignedUrl: async () => ({
          data: { signedUrl: 'http://127.0.0.1/signed-mock' },
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient;
}

describe('inspectSapG985StorageTransfer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('devuelve absent si no hay objeto', async () => {
    const supabase = buildSupabase(null);
    const result = await inspectSapG985StorageTransfer(supabase, {
      bucket,
      storagePath,
      expectedSize,
      fileName: 'G985.xlsx',
      userId,
      jobId,
    });
    expect(result).toEqual({ state: 'absent' });
  });

  it('devuelve partial si el tamaño almacenado es menor', async () => {
    const supabase = buildSupabase(expectedSize - 1);
    const result = await inspectSapG985StorageTransfer(supabase, {
      bucket,
      storagePath,
      expectedSize,
      fileName: 'G985.xlsx',
      userId,
      jobId,
    });
    expect(result).toEqual({ state: 'partial', storedSize: expectedSize - 1 });
  });

  it('devuelve ready si tamaño e integridad coinciden', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])))
    );
    const supabase = buildSupabase(expectedSize);
    const result = await inspectSapG985StorageTransfer(supabase, {
      bucket,
      storagePath,
      expectedSize,
      fileName: 'G985.xlsx',
      userId,
      jobId,
    });
    expect(result).toEqual({ state: 'ready', storedSize: expectedSize });
  });
});