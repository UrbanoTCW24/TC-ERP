import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { persistSapG985ImportInconsistencies } from './sapG985ImportInconsistencies';

describe('T15 persistencia idempotente de inconsistencias', () => {
  it('usa upsert ignoreDuplicates sobre la clave única del job', async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const supabase = {
      from: () => ({ upsert }),
    } as unknown as SupabaseClient;

    await persistSapG985ImportInconsistencies(supabase, {
      jobId: 'job-1',
      fileName: 'G985.xlsx',
      fileHash: 'abc',
      conflictVariants: [
        {
          serialNormalized: 'ABC123',
          serialRaw: 'ABC123',
          excelRowNumber: 2,
          material: '1005749',
          materialText: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'VALORADO',
          loteStock: 'VALORADO',
          valuation: 'VALORADO',
          statusSap: 'ALMA',
          inconsistencyType: 'CONFLICTO_VALORACION',
        },
      ],
      equivalentDuplicateVariants: [],
      invalidLengthVariants: [
        {
          serialNormalized: '0'.repeat(83),
          serialRaw: '0'.repeat(83),
          excelRowNumber: 10,
          material: '1005749',
          materialText: 'QA',
          centro: 'G985',
          almacen: 'G000',
          lote: 'VALORADO',
          loteStock: 'VALORADO',
          valuation: 'VALORADO',
          statusSap: 'ALMA',
          inconsistencyType: 'LONGITUD_INVALIDA',
        },
      ],
    });

    expect(upsert).toHaveBeenCalledTimes(1);
    const firstCall = upsert.mock.calls.at(0) as unknown as
      | [unknown, { onConflict?: string; ignoreDuplicates?: boolean }]
      | undefined;
    expect(firstCall?.[1]).toMatchObject({
      onConflict: 'job_id,serial_normalized,excel_row_number',
      ignoreDuplicates: true,
    });
  });
});
