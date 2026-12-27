import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import {
  PalletIdParams,
  palletRoutePreflight,
  palletRpcErrorResponse,
  operatorIdFromAuth,
} from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { rpcDispatchPalletLinkOutbound } from '@/modules/despacho/pallet/dispatchPalletRpc';

const Body = z.object({
  boxId: z.string().uuid(),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

export const POST = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const pre = await palletRoutePreflight(req, 'pallet_link_outbound');
    if ('response' in pre) return pre.response;
    const { id } = PalletIdParams.parse(await ctx.params);
    const body = Body.parse(await req.json());
    const { data, error } = await rpcDispatchPalletLinkOutbound(pre.db, {
      palletId: id,
      boxId: body.boxId,
      operatorId: operatorIdFromAuth(pre.auth.user.id),
      idempotencyKey: body.idempotencyKey ?? null,
    });
    if (error) return palletRpcErrorResponse(error);
    return NextResponse.json(data);
  },
  { module: 'despacho', action: 'pallet_link_outbound' }
);