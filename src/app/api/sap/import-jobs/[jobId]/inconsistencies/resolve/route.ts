import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import { requireSapPrivilegedApi } from '@/lib/sap/requireSapPrivilegedApi';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { requireOperationalRole } from '@/shared/authz/roleGuard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ jobId: string }> };
const jobIdParamSchema = z.string().uuid();
const bodySchema = z.object({
  inconsistencyId: z.string().uuid(),
  status: z.enum(['resolved', 'wont_fix']),
  justification: z.string().trim().min(8).max(2000),
  confirmedValue: z.record(z.string(), z.unknown()).optional(),
  evidenceNote: z.string().trim().max(2000).optional(),
});

export async function POST(request: Request, ctx: Ctx) {
  if (!isSapG985ImportV1Enabled()) {
    return NextResponse.json({ success: false, error: 'Flujo G985 v1 deshabilitado.' }, { status: 404 });
  }

  const auth = await requireSapPrivilegedApi(request);
  if (auth instanceof NextResponse) return auth;

  const denied = await requireOperationalRole(auth.user.id, ['admin', 'supervisor']);
  if (denied) return denied;

  const { jobId: rawJobId } = await ctx.params;
  const jobIdParsed = jobIdParamSchema.safeParse(rawJobId);
  if (!jobIdParsed.success) {
    return NextResponse.json({ success: false, error: 'jobId inválido.' }, { status: 400 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'JSON inválido.' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Payload inválido' },
      { status: 400 }
    );
  }

  const db = getSupabaseServerClient();
  const { data: row, error: findErr } = await db
    .from('sap_g985_import_inconsistencies')
    .select('id, job_id')
    .eq('id', parsed.data.inconsistencyId)
    .eq('job_id', jobIdParsed.data)
    .maybeSingle();
  if (findErr || !row) {
    return NextResponse.json({ success: false, error: 'Inconsistencia no encontrada.' }, { status: 404 });
  }

  if (!auth.supabase) {
    return NextResponse.json({ success: false, error: 'Sesión no disponible.' }, { status: 401 });
  }

  const { data, error } = await auth.supabase.rpc('sap_g985_resolve_inconsistency', {
    p_id: parsed.data.inconsistencyId,
    p_status: parsed.data.status,
    p_justification: parsed.data.justification,
    p_confirmed_value: parsed.data.confirmedValue ?? null,
    p_evidence_note: parsed.data.evidenceNote ?? null,
  });
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 422 });
  }
  return NextResponse.json({ success: true, data });
}
