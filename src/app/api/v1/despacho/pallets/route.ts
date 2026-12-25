import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO, logOnlyRoleCheck } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { dispatchPalletReadSupabase } from '@/modules/despacho/pallet/dispatchPalletReadClient';
import { assertDspPalletApiEnabled } from '@/modules/despacho/pallet/dispatchPalletApiGuard';
import { enforceDispatchPalletRole } from '@/modules/despacho/pallet/dispatchPalletRouteHelpers';
import { mapDispatchPalletRpcError, rpcDispatchPalletOpen } from '@/modules/despacho/pallet/dispatchPalletRpc';
import { asUuidOrNull } from '@/lib/database/warehouse';

const OpenBody = z.object({
  clientId: z.string().uuid(),
  destination: z.string().trim().min(1).max(200),
  capacity: z.coerce.number().int().positive().max(5000).optional().nullable(),
  idempotencyKey: z.string().uuid().optional().nullable(),
});

const ListQuery = z.object({
  status: z.string().trim().max(40).optional(),
  revalidationStatus: z.enum(['OK', 'REVALIDATION_REQUIRED', 'CLEARED_BY_SUPERVISOR']).optional(),
  clientId: z.string().uuid().optional(),
  destination: z.string().trim().max(200).optional(),
  materialSap: z.string().trim().max(200).optional(),
  valuationBucket: z.enum(['VALORADO', 'NOVALORADO']).optional(),
  brandId: z.string().uuid().optional(),
  modelId: z.string().uuid().optional(),
  dateFrom: z.string().max(40).optional(),
  dateTo: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().uuid().optional(),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const denied = await enforceDispatchPalletRole(auth);
    if (denied) return denied;

    const parsed = ListQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }

    const supabase = dispatchPalletReadSupabase(auth);
    const {
      status,
      revalidationStatus,
      clientId,
      destination,
      materialSap,
      valuationBucket,
      brandId,
      modelId,
      dateFrom,
      dateTo,
      limit,
      cursor,
    } = parsed.data;

    let q = supabase
      .from('dispatch_pallets')
      .select(
        'id, pallet_code, status, revalidation_status, client_id, destination, capacity, material_sap, valuation_bucket, brand_id, model_id, item_count, opened_at, closed_at, criteria_confirmed_at, linked_outbound_box_id'
      )
      .order('opened_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    if (status) q = q.eq('status', status);
    if (revalidationStatus) q = q.eq('revalidation_status', revalidationStatus);
    if (clientId) q = q.eq('client_id', clientId);
    if (destination) q = q.ilike('destination', `%${destination.replace(/%/g, '')}%`);
    if (materialSap) q = q.ilike('material_sap', materialSap);
    if (valuationBucket) q = q.eq('valuation_bucket', valuationBucket);
    if (brandId) q = q.eq('brand_id', brandId);
    if (modelId) q = q.eq('model_id', modelId);
    if (dateFrom) q = q.gte('opened_at', dateFrom);
    if (dateTo) q = q.lte('opened_at', dateTo);
    if (cursor) q = q.lt('id', cursor);

    const { data, error } = await q;
    if (error) {
      return NextResponse.json({ error: 'QUERY_FAILED', detail: error.message }, { status: 500 });
    }

    const rows = data ?? [];
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;

    return NextResponse.json({
      items,
      nextCursor: hasMore ? items[items.length - 1]?.id : null,
    });
  },
  { module: 'despacho', action: 'list_pallets', roles: ROLES_BODEGA_DESPACHO }
);

export const POST = withErrorHandler(
  async (req: Request) => {
    const disabled = assertDspPalletApiEnabled();
    if (disabled) return disabled;

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const openDenied = await enforceDispatchPalletRole(auth);
    if (openDenied) return openDenied;

    const roleCheck = await logOnlyRoleCheck(req, ROLES_BODEGA_DESPACHO, {
      module: 'despacho',
      action: 'open_pallet',
    });
    if (roleCheck) return roleCheck;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
    }

    const parsed = OpenBody.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 422 });
    }

    const db = getSupabaseServerClient();
    const { data, error } = await rpcDispatchPalletOpen(db, {
      clientId: parsed.data.clientId,
      destination: parsed.data.destination,
      operatorId: asUuidOrNull(auth.user.id)!,
      capacity: parsed.data.capacity ?? null,
      idempotencyKey: parsed.data.idempotencyKey ?? null,
    });

    if (error) {
      const mapped = mapDispatchPalletRpcError(error.message);
      return NextResponse.json({ error: mapped.code, detail: mapped.message }, { status: 409 });
    }

    return NextResponse.json(data, { status: 201 });
  },
  { module: 'despacho', action: 'open_pallet', roles: ROLES_BODEGA_DESPACHO }
);