import { NextResponse } from 'next/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { userHasAnyOperationalRole } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { LAB_GATE_POLICY_ROLES_AUDIT } from '@/modules/lab-certification/domain/labGatePolicyPermissions';
import { listLabGatePolicyAudit } from '@/modules/lab-certification/application/labGatePolicyService';

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const canRead = await userHasAnyOperationalRole(auth.user.id, LAB_GATE_POLICY_ROLES_AUDIT);
    if (!canRead) {
      return NextResponse.json({ error: 'Sin permiso para auditoría TC-LAB' }, { status: 403 });
    }

    const supabase = getSupabaseServerClient();
    const rows = await listLabGatePolicyAudit(supabase, 100);
    return NextResponse.json({ audit: rows });
  },
  { module: 'config', action: 'lab_gate_policy_audit', roles: LAB_GATE_POLICY_ROLES_AUDIT },
);