import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSapImportJob } from './sapEtlJobService';
import { SAP_G985_STORAGE_MAX_BYTES } from './sapUploadLimits';

function buildCreateDb() {
  const signedCalls: Array<{ path: string; upsert?: boolean }> = [];
  const store: Record<string, unknown> = {};
  const supabase = {
    from: () => ({
      insert: (payload: Record<string, unknown>) => {
        Object.assign(store, payload);
        return {
          select: () => ({
            single: async () => ({ data: { ...store }, error: null }),
          }),
        };
      },
      update: (payload: Record<string, unknown>) => {
        Object.assign(store, payload);
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({ data: { ...store }, error: null }),
            }),
          }),
        };
      },
    }),
    storage: {
      getBucket: async () => ({ data: { id: 'sap-imports' }, error: null }),
      createBucket: async () => ({ data: { name: 'sap-imports' }, error: null }),
      from: () => ({
        createSignedUploadUrl: async (path: string, opts?: { upsert?: boolean }) => {
          signedCalls.push({ path, upsert: opts?.upsert });
          return {
            data: {
              path,
              token: 'temp-signed-token',
              signedUrl: `https://example.supabase.co/upload/${path}`,
            },
            error: null,
          };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { supabase, signedCalls, store };
}

describe('createSapImportJob G1', () => {
  it('en modo v1 acepta hasta 50 MB, ruta única y signed URL sin upsert', async () => {
    const { supabase, signedCalls } = buildCreateDb();
    const size = 21 * 1024 * 1024;
    expect(size).toBeLessThanOrEqual(SAP_G985_STORAGE_MAX_BYTES);
    const res = await createSapImportJob(supabase, {
      userId: 'user-123',
      userName: 'Supervisor SAP',
      fileName: 'G985 021226 1.XLSX',
      fileSize: size,
      mode: 'g985-v1',
    });
    expect(res.job.status).toBe('uploading');
    expect(res.upload.path).toMatch(/^user-123\/[0-9a-f-]{36}\//);
    expect(signedCalls[0]?.upsert).toBe(false);
  });

  it('en modo v1 rechaza CSV y archivos mayores de 50 MB', async () => {
    const { supabase } = buildCreateDb();
    await expect(
      createSapImportJob(supabase, {
        userId: 'user-123',
        userName: 'Supervisor SAP',
        fileName: 'G985.csv',
        fileSize: 1024,
        mode: 'g985-v1',
      })
    ).rejects.toThrow(/xlsx/i);

    await expect(
      createSapImportJob(supabase, {
        userId: 'user-123',
        userName: 'Supervisor SAP',
        fileName: 'G985.xlsx',
        fileSize: SAP_G985_STORAGE_MAX_BYTES + 1,
        mode: 'g985-v1',
      })
    ).rejects.toThrow(/50/);
  });
});
