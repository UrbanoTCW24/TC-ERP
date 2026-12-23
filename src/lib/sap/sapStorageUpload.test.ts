import { describe, expect, it, vi } from 'vitest';
import {
  buildTusUploadMetadata,
  TUS_CHUNK_BYTES,
  TUS_RESUMABLE_THRESHOLD_BYTES,
  uploadSapFileToStorage,
  uploadViaTusResumable,
  type SapStorageUploadProgress,
} from './sapStorageUpload';

vi.mock('@/lib/app-config', () => ({
  appConfig: {
    supabase: {
      projectRef: 'testproj',
      url: 'https://testproj.supabase.co',
      anonKey: 'anon-test-key',
      configured: true,
    },
  },
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => null,
}));

describe('sapStorageUpload (TUS >6MB + Signed URL)', () => {
  it('codifica Upload-Metadata en Base64 UTF-8 según especificación TUS 1.0.0', () => {
    const metadata = buildTusUploadMetadata({
      bucketName: 'sap-imports',
      objectName: 'user-1/job-1/G985_09.11.26.XLSX',
    });
    expect(metadata).toContain('bucketName ');
    expect(metadata).toContain('objectName ');
    const parts = Object.fromEntries(
      metadata.split(',').map((pair) => {
        const [k, v] = pair.split(' ');
        return [k, Buffer.from(v, 'base64').toString('utf8')];
      })
    );
    expect(parts.bucketName).toBe('sap-imports');
    expect(parts.objectName).toBe('user-1/job-1/G985_09.11.26.XLSX');
  });

  it('divide un archivo G985 de 7.81 MB en 2 fragmentos TUS (6 MB + 1.81 MB) y reporta progreso', async () => {
    const sizeBytes = Math.round(7.81 * 1024 * 1024); // ~8,189,379 bytes (> 6 MB)
    expect(sizeBytes).toBeGreaterThan(TUS_RESUMABLE_THRESHOLD_BYTES);

    const file = new File([new Uint8Array(sizeBytes)], 'G985 09.11.26.XLSX', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const calls: Array<{ url: string; method: string; offset?: string | null; bodySize?: number }> = [];
    const progressEvents: SapStorageUploadProgress[] = [];

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const headers = new Headers(init?.headers);
      const offset = headers.get('Upload-Offset');
      const body = init?.body as Blob | undefined;
      calls.push({ url, method, offset, bodySize: body?.size });

      if (method === 'POST') {
        return new Response(null, {
          status: 201,
          headers: {
            Location: 'https://testproj.supabase.co/storage/v1/upload/resumable/session-123',
          },
        });
      }

      if (method === 'PATCH') {
        const startOffset = Number.parseInt(offset || '0', 10);
        const nextOffset = startOffset + (body?.size ?? 0);
        return new Response(null, {
          status: 204,
          headers: {
            'Upload-Offset': String(nextOffset),
          },
        });
      }

      return new Response(null, { status: 200 });
    });

    const res = await uploadViaTusResumable({
      file,
      bucket: 'sap-imports',
      path: 'u1/j1/G985_09.11.26.XLSX',
      token: 'signed-token-abc',
      fetchImpl: mockFetch,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(res.mode).toBe('tus');
    expect(calls).toHaveLength(3); // 1 POST create + 2 PATCH chunks
    expect(calls[0].method).toBe('POST');
    expect(calls[1].method).toBe('PATCH');
    expect(calls[1].offset).toBe('0');
    expect(calls[1].bodySize).toBe(TUS_CHUNK_BYTES);
    expect(calls[2].method).toBe('PATCH');
    expect(calls[2].offset).toBe(String(TUS_CHUNK_BYTES));
    expect(calls[2].bodySize).toBe(sizeBytes - TUS_CHUNK_BYTES);
    expect(progressEvents.at(-1)?.percentage).toBe(100);
  });

  it('recupera el Upload-Offset con HEAD y reanuda cuando un fragmento TUS falla transitoriamente', async () => {
    const sizeBytes = 7 * 1024 * 1024;
    const file = new File([new Uint8Array(sizeBytes)], 'G985.xlsx');

    let patchAttempts = 0;
    const methodsCalled: string[] = [];

    const mockFetch: typeof fetch = vi.fn(async (_input, init) => {
      const method = init?.method || 'GET';
      const headers = new Headers(init?.headers);
      const body = init?.body as Blob | undefined;
      methodsCalled.push(method);

      if (method === 'POST') {
        return new Response(null, {
          status: 201,
          headers: { Location: '/storage/v1/upload/resumable/ul-99' },
        });
      }

      if (method === 'PATCH') {
        patchAttempts += 1;
        if (patchAttempts === 1) {
          return new Response('Gateway Timeout', { status: 504 });
        }
        const startOffset = Number.parseInt(headers.get('Upload-Offset') || '0', 10);
        return new Response(null, {
          status: 204,
          headers: { 'Upload-Offset': String(startOffset + (body?.size ?? 0)) },
        });
      }

      if (method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'Upload-Offset': '0' },
        });
      }

      return new Response(null, { status: 200 });
    });

    const res = await uploadSapFileToStorage({
      file,
      bucket: 'sap-imports',
      path: 'u1/j1/G985.xlsx',
      token: 'tok-1',
      fetchImpl: mockFetch,
    });

    expect(res.mode).toBe('tus');
    expect(methodsCalled).toContain('HEAD');
    expect(patchAttempts).toBe(3); // 1 failed + 1 retry chunk1 + 1 chunk2
  });

  it('usa URL firmada directa para archivos <= 6 MB', async () => {
    const smallFile = new File([new Uint8Array(1024 * 100)], 'small.csv', { type: 'text/csv' });
    const mockFetch: typeof fetch = vi.fn(async () => new Response(null, { status: 200 }));

    const res = await uploadSapFileToStorage({
      file: smallFile,
      bucket: 'sap-imports',
      path: 'u1/j1/small.csv',
      token: 'tok-small',
      signedUrl: 'https://testproj.supabase.co/storage/v1/object/upload/sign/sap-imports/u1/j1/small.csv?token=tok-small',
      fetchImpl: mockFetch,
    });

    expect(res.mode).toBe('signed-url');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
