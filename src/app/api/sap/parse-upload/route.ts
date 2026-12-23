import { NextResponse } from 'next/server';
import { z } from 'zod';
import { parseSapUploadBuffer } from '@/lib/sap/parseSapUploadFile';
import { parseSapFileFromImportJob } from '@/lib/sap/sapEtlJobService';
import {
  SAP_PARSE_UPLOAD_DIRECT_MAX_MB,
  SAP_PARSE_UPLOAD_MAX_BYTES,
  SAP_PARSE_UPLOAD_MAX_MB,
} from '@/lib/sap/sapUploadLimits';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { BusinessException } from '@/shared/errors/Exceptions';

export const dynamic = 'force-dynamic';
/** Excel G985 grandes: parseo en Node, no en el navegador. */
export const maxDuration = 120;

export async function POST(request: Request) {
  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const contentType = request.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    const supabase = getSupabaseServerClient();

    let json: unknown;
    try {
      json = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'JSON inválido.' }, { status: 400 });
    }

    const jobSchema = z.object({ jobId: z.string().uuid() });
    const jobParsed = jobSchema.safeParse(json);
    if (!jobParsed.success) {
      return NextResponse.json({ success: false, error: 'Indique jobId (UUID) del archivo en Storage.' }, { status: 400 });
    }

    try {
      const parsed = await parseSapFileFromImportJob(supabase, jobParsed.data.jobId, auth.user.id);
      return NextResponse.json({ success: true, ...parsed });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo leer el archivo SAP';
      const status = err instanceof BusinessException ? 422 : 422;
      console.error('[sap/parse-upload] storage', message, err);
      return NextResponse.json({ success: false, error: message }, { status });
    }
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: `Cuerpo multipart inválido o truncado (límite ~${SAP_PARSE_UPLOAD_DIRECT_MAX_MB} MB en producción). Use la carga automática vía Supabase Storage para archivos mayores.`,
      },
      { status: 400 }
    );
  }

  const file = form.get('file');
  if (!(file instanceof File) || !file.size) {
    return NextResponse.json(
      { success: false, error: 'Seleccione un archivo Excel o CSV SAP.' },
      { status: 400 }
    );
  }

  if (file.size > SAP_PARSE_UPLOAD_MAX_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: `Archivo demasiado grande (${(file.size / 1024 / 1024).toFixed(1)} MB). Máximo ${SAP_PARSE_UPLOAD_MAX_MB} MB. Si supera el límite, exporte a CSV desde SAP o divida el Excel.`,
      },
      { status: 413 }
    );
  }

  const name = file.name || 'sap-upload.xlsx';
  const lower = name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.csv')) {
    return NextResponse.json(
      { success: false, error: 'Formato no soportado. Use .xlsx, .xls o .csv.' },
      { status: 400 }
    );
  }

  try {
    const buffer = await file.arrayBuffer();
    const parsed = await parseSapUploadBuffer(buffer, name);
    return NextResponse.json({
      success: true,
      hash: parsed.hash,
      format: parsed.format,
      totalRows: parsed.rowCount,
      serialCount: parsed.serials.length,
      serials: parsed.serials,
      materials: parsed.materials,
      valuations: parsed.valuations,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'No se pudo leer el archivo SAP';
    console.error('[sap/parse-upload]', message, err);
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }
}
