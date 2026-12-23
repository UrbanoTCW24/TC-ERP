import { NextResponse } from 'next/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { userHasAnyOperationalRole } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import {
  LAB_GATE_POLICY_ROLES_READ,
  LAB_GATE_POLICY_ROLES_WRITE,
} from '@/modules/lab-certification/domain/labGatePolicyPermissions';
import { getLabGatePolicyForAdmin, updateLabGatePolicy } from '@/modules/lab-certification/application/labGatePolicyService';

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const canRead = await userHasAnyOperationalRole(auth.user.id, LAB_GATE_POLICY_ROLES_READ);
    if (!canRead) {
      return NextResponse.json({ error: 'Sin permiso para consultar política TC-LAB' }, { status: 403 });
    }

    const supabase = getSupabaseServerClient();
    const dto = await getLabGatePolicyForAdmin(supabase);
    return NextResponse.json({ policy: dto, phase: '1.4' });
  },
  { module: 'config', action: 'lab_gate_policy_read', roles: LAB_GATE_POLICY_ROLES_READ },
);

export const PUT = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const canWrite = await userHasAnyOperationalRole(auth.user.id, LAB_GATE_POLICY_ROLES_WRITE);
    if (!canWrite) {
      return NextResponse.json({ error: 'Sin permiso para modificar política TC-LAB' }, { status: 403 });
    }

    const raw = await req.json().catch(() => null);
    const supabase = getSupabaseServerClient();
    const actorName =
      (auth.user.user_metadata?.full_name as string | undefined) ??
      auth.user.email ??
      'Administrador';

    const result = await updateLabGatePolicy(supabase, auth.user.id, actorName, raw);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    const dto = await getLabGatePolicyForAdmin(supabase);
    return NextResponse.json({ success: true, version: result.version, policy: dto });
  },
  { module: 'config', action: 'lab_gate_policy_write', roles: LAB_GATE_POLICY_ROLES_WRITE },
);