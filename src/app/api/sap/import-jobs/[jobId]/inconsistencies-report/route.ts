import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { getSapImportJobById } from '@/lib/sap/sapEtlJobService';
import {
  buildSapG985InconsistenciesWorkbook,
  type SapG985InconsistencyRow,
} from '@/lib/sap/sapG985InconsistenciesReport';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Ctx = { params: Promise<{ jobId: string }> };
const jobIdParamSchema = z.string().uuid();

async function loadInconsistencies(
  jobId: string
): Promise<SapG985InconsistencyRow[]> {
  const db = getSupabaseServerClient();
  const rows: SapG985InconsistencyRow[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('sap_g985_import_inconsistencies')
      .select(
        'serial_raw, serial_normalized, excel_row_number, material, material_text, centro, almacen, lote, lote_stock, valuation, status_sap, inconsistency_type, reconciliation_status, previous_value, file_name, file_hash'
      )
      .eq('job_id', jobId)
      .order('serial_normalized', { ascending: true })
      .order('excel_row_number', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) {
      throw new BusinessException(error.message);
    }
    const chunk = (data || []) as SapG985InconsistencyRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  return rows;
}

export async function GET(request: Request, ctx: Ctx) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const { jobId: rawJobId } = await ctx.params;
  const jobIdParsed = jobIdParamSchema.safeParse(rawJobId);
  if (!jobIdParsed.success) {
    return NextResponse.json({ success: false, error: 'jobId inválido.' }, { status: 400 });
  }

  try {
    const job = await getSapImportJobById(
      getSupabaseServerClient(),
      jobIdParsed.data,
      auth.user.id
    );
    const rows = await loadInconsistencies(job.id);
    const { searchParams } = new URL(request.url);
    if ((searchParams.get('format') || 'xlsx').toLowerCase() === 'json') {
      return NextResponse.json({
        success: true,
        job: {
          id: job.id,
          status: job.status,
          file_name: job.file_name,
          file_hash: job.file_hash,
          conflict_serials_count: job.conflict_serials_count,
        },
        count: rows.length,
        data: rows,
      });
    }

    const buffer = buildSapG985InconsistenciesWorkbook(
      {
        id: job.id,
        file_name: job.file_name,
        file_hash: job.file_hash,
        status: job.status,
        total_rows: job.total_rows,
        unique_serials: job.unique_serials,
        processed_serials_count: job.processed_serials_count,
        conflict_serials_count: job.conflict_serials_count,
        equivalent_duplicate_rows: job.equivalent_duplicate_rows,
        matched_series_count: job.matched_series_count,
        unmatched_series_count: job.unmatched_series_count,
        validados_count: job.validados_count,
        duration_ms: job.duration_ms,
        usuario_nombre: job.usuario_nombre,
        created_at: job.created_at,
        completed_at: job.completed_at,
      },
      rows
    );
    const stamp = (job.file_name || 'g985').replace(/[^\w.-]+/g, '_').slice(0, 40);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="g985-inconsistencias-${stamp}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof BusinessException) {
      const status = /autoriz/i.test(err.message) ? 403 : 404;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    const message = err instanceof Error ? err.message : 'No se pudo generar el reporte';
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}
