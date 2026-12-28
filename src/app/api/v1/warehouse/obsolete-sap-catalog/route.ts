import { NextRequest, NextResponse } from 'next/server';
import { parseSapObsoletoCatalogBuffer } from '@/lib/sap/parseSapObsoletoCatalogFile';
import { SAP_OBSOLETE_CATALOG_MAX_BYTES, SAP_OBSOLETE_CATALOG_MAX_MB } from '@/lib/sap/sapObsoletoCatalogLimits';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { logOnlyRoleCheck, type OperationalRole } from '@/shared/authz/roleGuard';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const ROLES_OBSOLETE_SAP_CATALOG: OperationalRole[] = [
  'admin',
  'supervisor',
  'bodega',
  'receptor_px',
];

export async function GET(req: NextRequest) {
  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return auth;

  const roleCheck = await logOnlyRoleCheck(req, ROLES_OBSOLETE_SAP_CATALOG, {
    module: 'bodega',
    action: 'obsolete_sap_catalog_stats',
  });
  if (roleCheck) return roleCheck;

  const db = getSupabaseServerClient();
  const { data, error } = await db.rpc('sap_obsolete_catalog_stats');
  if (error) {
    return NextResponse.json({ error: `STATS_FAILED: ${error.message}` }, { status: 500 });
  }
  return NextResponse.json({ success: true, stats: data });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return auth;

  const roleCheck = await logOnlyRoleCheck(req, ROLES_OBSOLETE_SAP_CATALOG, {
    module: 'bodega',
    action: 'obsolete_sap_catalog_upload',
  });
  if (roleCheck) return roleCheck;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ success: false, error: 'Formulario inválido.' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ success: false, error: 'Adjunte un archivo CSV o Excel.' }, { status: 400 });
  }

  if (file.size > SAP_OBSOLETE_CATALOG_MAX_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: `El archivo supera ${SAP_OBSOLETE_CATALOG_MAX_MB} MB. Exporte solo las series obsoletas (no el G985 completo).`,
      },
      { status: 413 },
    );
  }

  const buffer = await file.arrayBuffer();
  let parsed: Awaited<ReturnType<typeof parseSapObsoletoCatalogBuffer>>;
  try {
    parsed = await parseSapObsoletoCatalogBuffer(buffer, file.name);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'No se pudo leer el archivo';
    return NextResponse.json({ success: false, error: message }, { status: 422 });
  }

  const db = getSupabaseServerClient();
  const payload = parsed.items.map((item) => ({
    serial: item.serial,
    material: item.material ?? null,
    valuation: item.valuation ?? null,
  }));

  const { data, error } = await db.rpc('replace_sap_obsolete_catalog_tx', {
    p_items: payload,
    p_file_name: file.name,
    p_uploaded_by: auth.user.id,
  });

  if (error) {
    const msg = error.message || 'Error al guardar catálogo';
    const status = /AUTH_REQUIRED|app_assert/i.test(msg) ? 403 : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }

  return NextResponse.json({
    success: true,
    ...data,
    parsed_rows: parsed.rowCount,
  });
}