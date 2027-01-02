import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createSapImportJob,
  processSapImportJobEtl,
  sanitizeStorageFileName,
  stageSapImportJob,
} from './sapEtlJobService';

vi.mock('@/lib/supabase/rpcInternal', () => ({
  rpcInternal: vi.fn(async (_supabase: unknown, fn: string, args: Record<string, unknown>) => {
    if (fn === 'sap_job_stage_batch') {
      const serials = (args.p_serials as string[]) || [];
      return {
        data: {
          job_id: args.p_job_id,
          batch_index: args.p_batch_index,
          total_batches: args.p_total_batches,
          batch_rows: serials.length,
          staged_serials: serials.length,
          status: 'staged',
        },
        error: null,
      };
    }
    if (fn === 'sap_job_finalize_etl') {
      return {
        data: {
          job_id: args.p_job_id,
          upload_id: 'up-111',
          session_id: 'sess-222',
          series_matched: 2,
          equipos_matched: 2,
          validados: 2,
          inconsistencias: 0,
          series_unmatched: 5,
          equipos_unmatched: 3,
          time_str: '4 s',
        },
        error: null,
      };
    }
    return { data: null, error: { message: 'Unknown RPC' } };
  }),
}));

function buildMockJobDb(initialJob?: Partial<Record<string, unknown>>) {
  const store: Record<string, unknown> = {
    id: 'job-001',
    created_by: 'user-123',
    usuario_nombre: 'Supervisor SAP',
    file_name: 'G985 09.11.26.csv',
    file_size: 8_189_379,
    file_hash: '',
    file_format: 'csv',
    storage_bucket: 'sap-imports',
    storage_path: 'user-123/job-001/G985_09.11.26.csv',
    status: 'uploaded',
    stage: 'uploaded',
    current_batch: 0,
    total_batches: 0,
    total_rows: 0,
    unique_serials: 0,
    duplicate_rows: 0,
    staged_serials: 0,
    matched_series_count: 0,
    matched_equipos_count: 0,
    validados_count: 0,
    inconsistencies_count: 0,
    unmatched_series_count: 0,
    unmatched_equipos_count: 0,
    upload_id: null,
    session_id: null,
    error_message: null,
    log_entries: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    completed_at: null,
    ...initialJob,
  };

  const csvContent = [
    'Material,Texto breve de material,Número de serie,Centro,Almacén,Lote,Status del sistema,Lote de stock',
    '1005749,SMART CARD,SN0001,G985,G000,VALORADO,ALMA,VALORADO',
    '1005749,SMART CARD,SN0002,G985,G000,NOVALORAD,ALMA,NOVALORAD',
    '1005749,SMART CARD,SN0001,G985,G000,VALORADO,ALMA,VALORADO', // duplicada
  ].join('\n');

  const supabase = {
    from: (table: string) => {
      if (table === 'sap_g985_import_inconsistencies') {
        return {
          upsert: async () => ({ error: null }),
        };
      }
      return {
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
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { ...store }, error: null }),
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: { ...store }, error: null }),
            }),
          }),
        }),
      }),
    };
    },
    storage: {
      getBucket: async () => ({ data: { id: 'sap-imports' }, error: null }),
      createBucket: async () => ({ data: { name: 'sap-imports' }, error: null }),
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({
          data: {
            path,
            token: 'temp-signed-token',
            signedUrl: `https://example.supabase.co/storage/v1/object/upload/sign/sap-imports/${path}?token=temp-signed-token`,
          },
          error: null,
        }),
        download: async () => ({
          data: new Blob([csvContent], { type: 'text/csv' }),
          error: null,
        }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
  } as unknown as SupabaseClient;

  return { supabase, store };
}

describe('sapEtlJobService', () => {
  it('sanitiza nombres de archivo con espacios y caracteres especiales para Storage', () => {
    expect(sanitizeStorageFileName('G985 09.11.26 (Final).XLSX')).toBe('G985_09.11.26_Final_.XLSX');
  });

  it('crea job ETL y devuelve autorización temporal sin exponer service_role', async () => {
    const { supabase } = buildMockJobDb();
    const res = await createSapImportJob(supabase, {
      userId: 'user-123',
      userName: 'Supervisor SAP',
      fileName: 'G985 09.11.26.XLSX',
      fileSize: 8_189_379,
    });

    expect(res.job.status).toBe('uploading');
    expect(res.upload.bucket).toBe('sap-imports');
    expect(res.upload.token).toBe('temp-signed-token');
    expect(res.upload.path).toContain('user-123/');
  });

  it('ejecuta stageSapImportJob leyendo de Storage, detectando duplicadas y guardando checkpoints', async () => {
    const { supabase } = buildMockJobDb();
    const staged = await stageSapImportJob(supabase, 'job-001', 'user-123');

    expect(staged.status).toBe('staged');
    expect(staged.total_rows).toBe(3);
    expect(staged.unique_serials).toBe(2);
    expect(staged.duplicate_rows).toBe(1);
    expect(staged.staged_serials).toBe(2);
  });

  it('ejecuta processSapImportJobEtl de forma idempotente y finaliza el job', async () => {
    const { supabase, store } = buildMockJobDb({
      status: 'staged',
      stage: 'staged',
      total_rows: 3,
      unique_serials: 2,
      staged_serials: 2,
    });

    const completed = await processSapImportJobEtl(supabase, 'job-001', 'user-123');
    expect(completed.status).toBe('completed');
    expect(store.status).toBe('completed');

    // Segunda llamada sobre job completado es no-op idempotente
    const secondCall = await processSapImportJobEtl(supabase, 'job-001', 'user-123');
    expect(secondCall.status).toBe('completed');
  });
});
