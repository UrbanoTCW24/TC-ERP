import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import {
  PalletIdParams,
  palletRoutePreflight,
  palletRpcErrorResponse,
  operatorIdFromAuth,
} from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { rpcDispatchPalletConfirmCriteria } from '@/modules/despacho/pallet/dispatchPalletRpc';

const Body = z.object({
  materialSap: z.string().trim().min(1).max(200),
  valuationBucket: z.enum(['VALORADO', 'NOVALORADO']),
  brandId: z.string().uuid(),
  modelId: z.string().uuid(),
  clientContractRuleId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

export const POST = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const pre = await palletRoutePreflight(req, 'confirm_pallet_criteria');
    if ('response' in pre) return pre.response;

    const { id } = PalletIdParams.parse(await ctx.params);
    const body = Body.parse(await req.json());

    const { data, error } = await rpcDispatchPalletConfirmCriteria(pre.db, {
      palletId: id,
      materialSap: body.materialSap,
      valuationBucket: body.valuationBucket,
      brandId: body.brandId,
      modelId: body.modelId,
      operatorId: operatorIdFromAuth(pre.auth.user.id),
      clientContractRuleId: body.clientContractRuleId ?? null,
      idempotencyKey: body.idempotencyKey ?? null,
    });

    if (error) return palletRpcErrorResponse(error);
    return NextResponse.json(data);
  },
  { module: 'despacho', action: 'confirm_pallet_criteria', roles: ROLES_BODEGA_DESPACHO }
);