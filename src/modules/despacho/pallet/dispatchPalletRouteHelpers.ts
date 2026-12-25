import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import {
  ROLES_BODEGA_DESPACHO,
  authzEnforced,
  logOnlyRoleCheck,
  requireOperationalRole,
} from '@/shared/authz/roleGuard';
import type { ApiAuthResult } from '@/shared/infrastructure/http/requireApiUser';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { mapDispatchPalletRpcError } from '@/modules/despacho/pallet/dispatchPalletRpc';
import { asUuidOrNull } from '@/lib/database/warehouse';

export const PalletIdParams = z.object({ id: z.string().uuid() });

/** RBAC efectivo con identidad ya resuelta (Bearer o cookie). Solo rutas Tarimas. */
export async function enforceDispatchPalletRole(auth: ApiAuthResult): Promise<NextResponse | null> {
  if (!authzEnforced()) return null;
  return requireOperationalRole(auth.user.id, ROLES_BODEGA_DESPACHO);
}

export async function palletRoutePreflight(
  req: Request,
  action: string,
  roles: typeof ROLES_BODEGA_DESPACHO = ROLES_BODEGA_DESPACHO
) {
  const disabled = assertDspPalletApiEnabled();
  if (disabled) return { response: disabled } as const;

  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return { response: auth } as const;

  const palletRole = await enforceDispatchPalletRole(auth);
  if (palletRole) return { response: palletRole } as const;

  const roleCheck = await logOnlyRoleCheck(req, roles, { module: 'despacho', action });
  if (roleCheck) return { response: roleCheck } as const;

  return { auth, db: getSupabaseServerClient() } as const;
}

export function palletRpcErrorResponse(error: { message: string }) {
  const mapped = mapDispatchPalletRpcError(error.message);
  const status = /NOT_FOUND/i.test(error.message) ? 404 : 409;
  return NextResponse.json({ error: mapped.code, detail: mapped.message }, { status });
}

export function operatorIdFromAuth(userId: string) {
  return asUuidOrNull(userId)!;
}