import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import {
  PalletIdParams,
  palletRoutePreflight,
  palletRpcErrorResponse,
  operatorIdFromAuth,
} from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { rpcDispatchPalletClearRevalidation } from '@/modules/despacho/pallet/dispatchPalletRpc';

const Body = z.object({
  reason: z.string().trim().min(1).max(500),
  ackPayload: z.record(z.string(), z.unknown()).default({ allows_outbound: true }),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

export const POST = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const pre = await palletRoutePreflight(req, 'pallet_clear_revalidation');
    if (!pre.ok) return pre.response;
    const { id } = PalletIdParams.parse(await ctx.params);
    const body = Body.parse(await req.json());
    const { data, error } = await rpcDispatchPalletClearRevalidation(pre.db, {
      palletId: id,
      operatorId: operatorIdFromAuth(pre.auth.user.id),
      reason: body.reason,
      ackPayload: body.ackPayload,
      idempotencyKey: body.idempotencyKey ?? null,
    });
    if (error) return palletRpcErrorResponse(error);
    return NextResponse.json(data);
  },
  { module: 'despacho', action: 'pallet_clear_revalidation' }
);