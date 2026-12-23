import { NextResponse } from 'next/server';
import { requireOperationalRole, ROLES_RETURNS_SAP } from '@/shared/authz/roleGuard';
import {
  requireApiUser,
  type ApiAuthResult,
} from '@/shared/infrastructure/http/requireApiUser';

/** Sesión válida + rol SAP antes de usar service_role o RPC internal. */
export async function requireSapPrivilegedApi(
  req: Request
): Promise<ApiAuthResult | NextResponse> {
  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return auth;
  const denied = await requireOperationalRole(auth.user.id, ROLES_RETURNS_SAP);
  if (denied) return denied;
  return auth;
}
