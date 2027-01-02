import { NextResponse } from 'next/server';
import { z } from 'zod';
import { normalizeSerial } from '@/lib/sap/normalizeSerial';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { resolveReadClient } from '@/shared/infrastructure/http/resolveReadClient';
import { logOnlyRoleCheck, ROLES_RETURNS_SAP } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';

/**
 * SEC-04: el número de serie es input no confiable. Se acota longitud y charset
 * (alfanumérico + separadores habituales) antes de usarlo en la consulta.
 */
const QuerySchema = z.object({
  sn: z
    .string()
    .trim()
    .min(1, "Parámetro 'sn' es requerido")
    .max(120)
    .regex(/^[A-Za-z0-9._\-/ ]+$/, 'Formato de serie inválido'),
});

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if (auth instanceof NextResponse) return auth;
  const denied = await logOnlyRoleCheck(request, ROLES_RETURNS_SAP, { module: 'sap', action: 'query' });
  if (denied) return denied;
  const { client: supabase } = resolveReadClient(auth.supabase);
  const { searchParams } = new URL(request.url);

  const parsed = QuerySchema.safeParse({ sn: searchParams.get('sn') ?? '' });
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? "Parámetro 'sn' inválido" },
      { status: 400 }
    );
  }
  const snRaw = parsed.data.sn;
  const sn = normalizeSerial(snRaw);

  try {
    // Preferir columna normalizada (migración 097); fallback a ilike exacto
    let seriesData: Record<string, unknown> | null = null;
    let seriesError: { message?: string } | null = null;

    const byNorm = await supabase
      .from('series')
      .select(`
        *,
        service_orders(
          id, os_label, sap_integration_status, last_sap_sync,
          series(serial_number, sap_status)
        )
      `)
      .eq('serial_normalized', sn)
      .limit(1)
      .maybeSingle();

    if (!byNorm.error && byNorm.data) {
      seriesData = byNorm.data as Record<string, unknown>;
    } else {
      // Fallback pre-migración / sin columna: case-insensitive
      const byIlike = await supabase
        .from('series')
        .select(`
          *,
          service_orders(
            id, os_label, sap_integration_status, last_sap_sync,
            series(serial_number, sap_status)
          )
        `)
        .ilike('serial_number', sn)
        .limit(1)
        .maybeSingle();
      seriesData = (byIlike.data as Record<string, unknown> | null) ?? null;
      seriesError = byIlike.error;
    }

    const loadG985Conflict = async () => {
      const g985Db = getSupabaseServerClient();
      const { data: invRow } = await g985Db
        .from('sap_g985_serial_inventory')
        .select('snapshot_job_id')
        .limit(1)
        .maybeSingle();
      const snapshotJobId = invRow?.snapshot_job_id ? String(invRow.snapshot_job_id) : null;
      if (!snapshotJobId) return null;
      const { data: conflictRows } = await g985Db
        .from('sap_g985_import_inconsistencies')
        .select(
          'id, job_id, serial_normalized, inconsistency_type, reconciliation_status, material, valuation, excel_row_number, previous_value'
        )
        .eq('job_id', snapshotJobId)
        .eq('serial_normalized', sn)
        .eq('reconciliation_status', 'pending')
        .neq('inconsistency_type', 'DUPLICADO_EQUIVALENTE')
        .limit(20);
      if (conflictRows && conflictRows.length > 0) {
        return { jobId: snapshotJobId, serial: sn, variants: conflictRows };
      }
      return null;
    };

    if (seriesError || !seriesData) {
      const g985Conflict = await loadG985Conflict();
      if (g985Conflict) {
        return NextResponse.json({
          success: true,
          data: { series: null, validations: null, queriedAs: sn, g985Conflict },
        });
      }
      return NextResponse.json(
        { success: false, error: 'Serie no encontrada en inventario TC' },
        { status: 404 }
      );
    }

    const serviceOrders = seriesData.service_orders as { id?: string } | null | undefined;
    const equipoId = serviceOrders?.id;

    let validationDetails = null;
    if (equipoId) {
      const { data: vData, error: vError } = await supabase
        .from('sap_validation_details')
        .select(`
            *,
            sap_validation_sessions(fecha_fin, upload_id, sap_uploads(archivo, hash_sha256))
         `)
        .eq('equipo_id', equipoId)
        .order('id', { ascending: false })
        .limit(4);

      if (!vError && vData) {
        validationDetails = vData;
      }
    }

    const g985Conflict = await loadG985Conflict();

    return NextResponse.json({
      success: true,
      data: { series: seriesData, validations: validationDetails, queriedAs: sn, g985Conflict },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Error querying SAP series:', error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
