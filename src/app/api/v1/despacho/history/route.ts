import { NextResponse } from 'next/server';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO } from '@/shared/authz/roleGuard';
import { estimateJsonBytes, logEgress } from '@/shared/infrastructure/http/egressLog';
import { getCorrelationIdFromHeaders } from '@/shared/infrastructure/http/correlationId';
import { resolveProfileDisplayNames } from '@/shared/infrastructure/profiles/resolveProfileDisplayNames';
import { parseDespachoHistoryPageSize } from './despachoHistoryMapper';
import { parseDespachoHistoryCursor, rpcCursorToEncoded } from './despachoHistoryCursor';
import {
  mapRpcItemsToHistoryGroups,
  type DespachoHistoryRpcItem,
} from './despachoHistoryRpcMapper';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type RpcPayload = {
  items?: DespachoHistoryRpcItem[];
  has_more?: boolean;
  next_cursor?: { at?: string; id?: string } | null;
  limit?: number;
  search?: string;
};

function isRpcMissing(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === '42883' ||
    /list_despacho_history_groups_page|search_despacho_history_groups/i.test(err.message ?? '')
  );
}

export const GET = withErrorHandler(
  async (req: Request) => {
    const started = Date.now();
    const authStarted = started;
    const correlationId = getCorrelationIdFromHeaders(req.headers);
    const route = '/api/v1/despacho/history';
    const { searchParams } = new URL(req.url);
    const pageSize = parseDespachoHistoryPageSize(
      searchParams.get('pageSize') ?? searchParams.get('limit'),
    );
    const q = searchParams.get('q')?.trim() ?? '';
    const cursor = parseDespachoHistoryCursor(searchParams.get('cursor'));
    if (searchParams.get('cursor') && !cursor) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', detail: 'Cursor de historial inválido' },
        { status: 400 },
      );
    }

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const authMs = Date.now() - authStarted;
    const { supabase } = auth;

    if (!supabase) {
      return NextResponse.json({ error: 'SERVER_CLIENT_REQUIRED' }, { status: 500 });
    }

    const rpcStarted = Date.now();
    const cursorAt = cursor?.at ?? null;
    const cursorId = cursor?.id ?? null;

    const { data: rpcData, error: rpcError } = q
      ? await supabase.rpc('search_despacho_history_groups', {
          p_query: q,
          p_limit: pageSize,
          p_cursor_at: cursorAt,
          p_cursor_id: cursorId,
        })
      : await supabase.rpc('list_despacho_history_groups_page', {
          p_limit: pageSize,
          p_cursor_at: cursorAt,
          p_cursor_id: cursorId,
        });

    const rpcMs = Date.now() - rpcStarted;

    if (rpcError) {
      const isForbidden =
        rpcError.code === '42501' || /permission denied|insufficient_privilege/i.test(rpcError.message ?? '');
      const isTimeout = /timeout|57014|canceling statement/i.test(rpcError.message);
      if (isForbidden) {
        return NextResponse.json({ error: 'FORBIDDEN', detail: 'Sin permiso para historial de despacho' }, { status: 403 });
      }
      if (isRpcMissing(rpcError)) {
        return NextResponse.json(
          {
            error: 'MIGRATION_REQUIRED',
            detail:
              'Aplique la migración 327_dsp_perf_dispatch_history en el entorno Supabase antes de usar el historial paginado.',
          },
          { status: 503 },
        );
      }
      return NextResponse.json(
        {
          error: isTimeout ? 'QUERY_TIMEOUT' : 'QUERY_FAILED',
          detail: isTimeout
            ? 'El historial tardó demasiado. Intente acotar la búsqueda.'
            : rpcError.message,
        },
        { status: isTimeout ? 504 : 500 },
      );
    }

    const payload = (rpcData ?? {}) as RpcPayload;
    const rpcItems = payload.items ?? [];
    const userIds = rpcItems
      .map((r) => r.dispatched_by)
      .filter(Boolean) as string[];

    const namesStarted = Date.now();
    const names = await resolveProfileDisplayNames(userIds, supabase);
    const namesMs = Date.now() - namesStarted;

    const mapStarted = Date.now();
    const groups = mapRpcItemsToHistoryGroups(rpcItems, names);
    const mapMs = Date.now() - mapStarted;

    const nextCursor = rpcCursorToEncoded(payload.next_cursor ?? null);
    const hasMore = Boolean(payload.has_more);
    const totalMs = Date.now() - started;

    const responseBody = {
      items: groups,
      pageSize,
      hasMore,
      nextCursor,
      search: q || undefined,
      /** Compatibilidad temporal: ya no truncamos por lote fijo de despachos. */
      truncated: hasMore,
      limit: pageSize,
    };

    logEgress({
      route,
      module: 'despacho',
      action: q ? 'history_search' : 'history',
      correlationId,
      rowCount: groups.length,
      bytesEstimate: estimateJsonBytes(responseBody),
      durationMs: totalMs,
      status: 200,
    });

    return NextResponse.json(responseBody, {
      headers: {
        'Server-Timing': `auth;dur=${authMs}, rpc;dur=${rpcMs}, names;dur=${namesMs}, map;dur=${mapMs}, total;dur=${totalMs}`,
        'X-Despacho-History-Rows': String(groups.length),
        'X-Despacho-History-Queries': '1',
      },
    });
  },
  { module: 'despacho', action: 'history', roles: ROLES_BODEGA_DESPACHO },
);