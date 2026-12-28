import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { authorizeSeriesHistoryRequest } from '@/shared/infrastructure/audit/seriesHistoryAuthorization';
import { querySeriesHistory } from '@/shared/infrastructure/audit/seriesHistoryServer';
import { estimateJsonBytes, logEgress } from '@/shared/infrastructure/http/egressLog';
import { getCorrelationIdFromHeaders } from '@/shared/infrastructure/http/correlationId';

const HistoryQuery = z.object({
  ids: z
    .string()
    .min(1)
    .transform((s) =>
      s
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    )
    .pipe(z.array(z.string().uuid()).min(1).max(50)),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const started = Date.now();
    const correlationId = getCorrelationIdFromHeaders(req.headers);
    const route = '/api/v1/audit/series-history';

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const parsed = HistoryQuery.safeParse(
      Object.fromEntries(new URL(req.url).searchParams)
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const accessDenied = await authorizeSeriesHistoryRequest(
      auth.user.id,
      auth.supabase,
      parsed.data.ids,
      correlationId,
    );
    if (accessDenied) return accessDenied;

    // Service role solo tras identidad, rol operacional y alcance RLS en `series`.
    const items = await querySeriesHistory(getSupabaseServerClient(), parsed.data.ids);
    const responseBody = { items };

    logEgress({
      route,
      module: 'audit',
      action: 'series_history',
      correlationId,
      rowCount: items.length,
      bytesEstimate: estimateJsonBytes(responseBody),
      durationMs: Date.now() - started,
      status: 200,
    });

    return NextResponse.json(responseBody);
  },
  { module: 'audit', action: 'series_history' }
);
