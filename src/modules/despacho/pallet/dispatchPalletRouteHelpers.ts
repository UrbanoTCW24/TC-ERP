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

export type PalletRoutePreflight =
  | { ok: false; response: NextResponse }
  | { ok: true; auth: ApiAuthResult; db: ReturnType<typeof resolveDispatchPalletReadClient>['client'] };

export async function palletRoutePreflight(
  req: Request,
  _action: string,
  _roles: typeof ROLES_BODEGA_DESPACHO = ROLES_BODEGA_DESPACHO
): Promise<PalletRoutePreflight> {
  const disabled = assertDspPalletApiEnabled();
  if (disabled) return { ok: false, response: disabled };

  const auth = await requireApiUser(req);
  if (auth instanceof NextResponse) return { ok: false, response: auth };

  const roleCheck = await enforceDispatchPalletRole(auth);
  if (roleCheck) return { ok: false, response: roleCheck };

  const { client } = resolveDispatchPalletReadClient(auth);
  return { ok: true, auth, db: client };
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