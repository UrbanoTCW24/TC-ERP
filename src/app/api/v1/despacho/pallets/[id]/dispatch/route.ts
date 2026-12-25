import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import {
  PalletIdParams,
  palletRoutePreflight,
  palletRpcErrorResponse,
  operatorIdFromAuth,
} from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { rpcDispatchPalletDispatch } from '@/modules/despacho/pallet/dispatchPalletRpc';

const Body = z.object({
  destination: z.string().trim().max(500).optional().nullable(),
  guideNumber: z.string().trim().max(120).optional().nullable(),
  operatorName: z.string().trim().max(120).optional().nullable(),
  dispatchBatchId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

export const POST = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const pre = await palletRoutePreflight(req, 'pallet_dispatch');
    if ('response' in pre) return pre.response;
    const { id } = PalletIdParams.parse(await ctx.params);
    const body = Body.parse(await req.json().catch(() => ({})));
    const operatorName =
      body.operatorName?.trim() ||
      (typeof pre.auth.user.email === 'string' ? pre.auth.user.email.split('@')[0] : 'Operador');

    const { data, error } = await rpcDispatchPalletDispatch(pre.db, {
      palletId: id,
      destination: body.destination ?? '',
      guideNumber: body.guideNumber ?? '',
      operatorId: operatorIdFromAuth(pre.auth.user.id),
      operatorName,
      dispatchBatchId: body.dispatchBatchId ?? null,
      idempotencyKey: body.idempotencyKey ?? null,
    });
    if (error) return palletRpcErrorResponse(error);
    return NextResponse.json(data);
  },
  { module: 'despacho', action: 'pallet_dispatch' }
);