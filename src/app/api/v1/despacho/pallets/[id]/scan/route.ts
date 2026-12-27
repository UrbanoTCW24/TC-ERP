import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import {
  PalletIdParams,
  palletRoutePreflight,
  palletRpcErrorResponse,
  operatorIdFromAuth,
} from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { rpcDispatchPalletScanAdd } from '@/modules/despacho/pallet/dispatchPalletRpc';

const Body = z.object({
  token: z.string().trim().min(3).max(120),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

export const POST = withErrorHandler(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const authStart = performance.now();
    const pre = await palletRoutePreflight(req, 'pallet_scan');
    if ('response' in pre) return pre.response;
    const authMs = Math.round(performance.now() - authStart);

    const { id } = PalletIdParams.parse(await ctx.params);
    const body = Body.parse(await req.json());

    const rpcStart = performance.now();
    const { data, error } = await rpcDispatchPalletScanAdd(pre.db, {
      palletId: id,
      token: body.token,
      operatorId: operatorIdFromAuth(pre.auth.user.id),
      idempotencyKey: body.idempotencyKey ?? null,
    });
    const rpcMs = Math.round(performance.now() - rpcStart);

    if (error) return palletRpcErrorResponse(error);
    const timingOn =
      process.env.DSP_PALLET_SCAN_TIMING === '1' || process.env.NODE_ENV === 'production';
    const headers = timingOn
      ? {
          'x-pallet-scan-auth-ms': String(authMs),
          'x-pallet-scan-rpc-ms': String(rpcMs),
        }
      : undefined;
    return NextResponse.json(data, headers ? { headers } : undefined);
  },
  { module: 'despacho', action: 'pallet_scan' }
);