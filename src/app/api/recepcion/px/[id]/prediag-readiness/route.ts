import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_RECEPCION } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { loadPxReceptionPrediagReadiness } from '@/modules/recepcion/server/pxEquipmentPrediagnosticoService';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withErrorHandler(
  async (_req: Request, context: RouteContext) => {
    const { id: receptionId } = await context.params;
    const db = getSupabaseServerClient();
    const readiness = await loadPxReceptionPrediagReadiness(db, receptionId);
    return NextResponse.json({ success: true, data: readiness });
  },
  { module: 'recepcion-px', action: 'prediag-readiness', roles: ROLES_RECEPCION },
);