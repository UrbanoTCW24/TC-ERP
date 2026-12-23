import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { confirmSapG985Upload } from './sapG985UploadConfirm';

function buildDb(opts: {
  createdBy: string;
  status?: string;
  stage?: string;
  fileHash?: string;
  storedSize?: number | null;
}) {
  const storedSize = opts.storedSize === undefined ? 1024 : opts.storedSize;
  const store: Record<string, unknown> = {
    id: '11111111-1111-4111-8111-111111111111',
    created_by: opts.createdBy,
    usuario_nombre: 'Supervisor SAP',
    file_name: 'G985.xlsx',
    file_size: storedSize ?? 1024,
    file_hash: opts.fileHash ?? '',
    file_format: 'xlsx',
    storage_bucket: 'sap-imports',
    storage_path: `${opts.createdBy}/11111111-1111-4111-8111-111111111111/G985.xlsx`,
    status: opts.status ?? 'uploading',
    stage: opts.stage ?? opts.status ?? 'uploading',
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
  };

  const supabase = {
    schema: (name: string) => {
      if (name !== 'storage') {
        throw new Error(`unexpected schema ${name}`);
      }
      return {
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  if (storedSize == null) return { data: null, error: null };
                  return { data: { metadata: { size: storedSize } }, error: null };
                },
              }),
            }),
          }),
        }),
      };
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          if (table === 'user_roles') {
            return Promise.resolve({ data: [], error: null });
          }
          return {
            maybeSingle: async () => ({ data: { ...store }, error: null }),
          };
        },
      }),
      update: (payload: Record<string, unknown>) => {
        Object.assign(store, payload);
        const chain = {
          eq: () => chain,
          select: () => ({
            single: async () => ({ data: { ...store }, error: null }),
          }),
        };
        return chain;
      },
    }),
    storage: {
      from: () => ({
        download: async () => {
          throw new Error('confirm G1 no debe descargar el archivo');
        },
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

  return { supabase, store };
}

describe('confirmSapG985Upload', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('marca UPLOADED sin hash ni validación de contenido', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])))
    );
    const { supabase, store } = buildDb({ createdBy: 'user-a' });
    const result = await confirmSapG985Upload(supabase, {
      jobId: String(store.id),
      userId: 'user-a',
    });
    expect(result.status).toBe('uploaded');
    expect(result.stage).toBe('uploaded');
    expect(result.file_hash).toBe('');
    expect(result.content_validated).toBe(false);
    expect(result.transfer_completed).toBe(true);
    expect(store.status).toBe('uploaded');
  });

  it('es idempotente si la transferencia ya quedó UPLOADED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])))
    );
    const { supabase, store } = buildDb({
      createdBy: 'user-a',
      status: 'uploaded',
      stage: 'uploaded',
    });
    const first = await confirmSapG985Upload(supabase, {
      jobId: String(store.id),
      userId: 'user-a',
    });
    const second = await confirmSapG985Upload(supabase, {
      jobId: String(store.id),
      userId: 'user-a',
    });
    expect(first.status).toBe('uploaded');
    expect(second.status).toBe('uploaded');
    expect(second.content_validated).toBe(false);
  });

  it('rechaza confirmar una importación ajena', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])))
    );
    const { supabase, store } = buildDb({ createdBy: 'user-a' });
    await expect(
      confirmSapG985Upload(supabase, {
        jobId: String(store.id),
        userId: 'user-b',
      })
    ).rejects.toThrow(/autoriz/i);
  });

  it('rechaza si el objeto no existe en Storage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])))
    );
    const { supabase, store } = buildDb({ createdBy: 'user-a', storedSize: null });
    await expect(
      confirmSapG985Upload(supabase, {
        jobId: String(store.id),
        userId: 'user-a',
      })
    ).rejects.toThrow(/Storage|archivo/i);
  });
});