import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import {
  ROLES_BODEGA_DESPACHO,
  authzEnforced,
  requireOperationalRole,
  userHasAnyOperationalRole,
} from '@/shared/authz/roleGuard';
import type { ApiAuthResult } from '@/shared/infrastructure/http/requireApiUser';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { resolveDispatchPalletReadClient } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { mapDispatchPalletRpcError } from '@/modules/despacho/pallet/dispatchPalletRpc';
import { asUuidOrNull } from '@/lib/database/warehouse';

export const PalletIdParams = z.object({ id: z.string().uuid() });

/** RBAC Tarimas con identidad ya resuelta (Bearer o cookie); una sola lectura de roles. */
export async function enforceDispatchPalletRole(auth: ApiAuthResult): Promise<NextResponse | null> {
  const userId = auth.user.id;
  if (authzEnforced()) {
    return requireOperationalRole(userId, ROLES_BODEGA_DESPACHO);
  }
  try {
    await userHasAnyOperationalRole(userId, ROLES_BODEGA_DESPACHO);
  } catch (error) {
    console.error('[AUTHZ_LOGONLY] dispatch pallet', error);
  }
  return null;
}

export async function palletRoutePreflight(
  req: Request,
  _action: string,
  _roles: typeof ROLES_BODEGA_DESPACHO = ROLES_BODEGA_DESPACHO
) {
  const disabled = assertDspPalletApiEnabled();
  if (disabled) return { response: disabled } as const;

  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return { response: auth } as const;

  const roleCheck = await enforceDispatchPalletRole(auth);
  if (roleCheck) return { response: roleCheck } as const;

  const { client } = resolveDispatchPalletReadClient(auth);
  return { auth, db: client } as const;
}

export function palletRpcErrorResponse(error: { message: string }) {
  const mapped = mapDispatchPalletRpcError(error.message);
  let status = 409;
  if (/NOT_FOUND/i.test(error.message)) status = 404;
  else if (mapped.code === 'FORBIDDEN') status = 403;
  return NextResponse.json({ error: mapped.code, detail: mapped.message }, { status });
}

export function operatorIdFromAuth(userId: string) {
  return asUuidOrNull(userId)!;
}