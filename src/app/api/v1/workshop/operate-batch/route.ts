import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { appConfig } from '@/lib/app-config';
import { requireApiUser, type ApiAuthResult } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER } from '@/shared/authz/roleGuard';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import { assertUuidArray } from '@/shared/infrastructure/http/batchLimit';
import { operateWorkshopSeriesBatch } from '@/modules/workshop/server/workshopOperateService';
import { resolveSessionActor } from '@/shared/infrastructure/session/resolveSessionActor';
import { estimateJsonBytes, logEgress } from '@/shared/infrastructure/http/egressLog';
import { getCorrelationIdFromHeaders } from '@/shared/infrastructure/http/correlationId';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import { workshopTabForActionName } from '@/shared/authz/workshopTabPermissions';

function supabaseClientForApiAuth(auth: ApiAuthResult): SupabaseClient {
  if (auth.supabase) return auth.supabase;
  return createClient(appConfig.supabase.url, appConfig.supabase.anonKey, {
    global: { headers: { Authorization: `Bearer ${auth.token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const OperateBody = z.object({
  series_ids: z.array(z.string().uuid()).min(1),
  result: z.string().min(1).max(80),
  notes: z.string().max(8000).default(''),
  selected_diagnostics: z.array(z.string().max(200)).max(50).optional(),
  action_name: z.string().min(1).max(120),
  idempotency_key: z.string().uuid(),
});

export const POST = withErrorHandler(
  async (req: Request) => {
    const started = Date.now();
    const correlationId = getCorrelationIdFromHeaders(req.headers);
    const route = '/api/v1/workshop/operate-batch';

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const { user } = auth;
    const supabase = supabaseClientForApiAuth(auth);

    const raw = await req.json().catch(() => null);
    const parsed = OperateBody.safeParse(raw);
    if (!parsed.success) {
      const missingIdem = parsed.error.issues.some(
        (i) => i.path.join('.') === 'idempotency_key',
      );
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          code: missingIdem ? 'IDEMPOTENCY_KEY_REQUIRED' : 'VALIDATION_ERROR',
          detail: missingIdem
            ? 'Actualice la página del Taller (Ctrl+F5) para obtener el cliente con idempotencia antes de guardar.'
            : undefined,
          issues: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { series_ids, result, notes, selected_diagnostics, action_name, idempotency_key } =
      parsed.data;

    const headerKey = req.headers.get('idempotency-key')?.trim() || undefined;
    if (headerKey && headerKey !== idempotency_key) {
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          detail: 'Idempotency-Key del header no coincide con el body.',
        },
        { status: 400 }
      );
    }

    const permissionTab = workshopTabForActionName(action_name);
    if (!permissionTab) {
      return NextResponse.json({ error: 'Operación de Taller no reconocida' }, { status: 400 });
    }
    if (!(await userCanAccessWorkshopTab(user.id, permissionTab, 'edit'))) {
      return NextResponse.json({ error: 'No autorizado para operar esta pestaña de Taller' }, { status: 403 });
    }

    if (series_ids.length > BATCH_LIMITS.WORKSHOP_OPERATE_SERIES_BATCH) {
      return NextResponse.json(
        {
          error: 'BATCH_TOO_LARGE',
          detail: `Máximo ${BATCH_LIMITS.WORKSHOP_OPERATE_SERIES_BATCH} equipos por lote; recibidos ${series_ids.length}`,
          max: BATCH_LIMITS.WORKSHOP_OPERATE_SERIES_BATCH,
        },
        { status: 400 }
      );
    }

    assertUuidArray(series_ids, 'series_ids');

    const { data: roleData } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .maybeSingle();

    const actor = await resolveSessionActor(user);

    const resultBatch = await operateWorkshopSeriesBatch(supabase, {
      seriesIds: series_ids,
      result,
      notes,
      selectedDiagnostics: selected_diagnostics,
      actionName: action_name,
      userId: user.id,
      userRole: roleData?.role,
      operatorName: actor.fullName,
      idempotencyKey: idempotency_key,
    });

    const responseBody = {
      success: true,
      processed: resultBatch.processed,
      fromStatus: resultBatch.fromStatus,
      toStatus: resultBatch.toStatus,
      sourceTab: resultBatch.sourceTab,
      targetTab: resultBatch.targetTab,
      seriesIds: resultBatch.seriesIds ?? series_ids,
      serviceOrderIds: resultBatch.serviceOrderIds ?? [],
    };

    logEgress({
      route,
      module: 'taller',
      action: 'operate_batch',
      correlationId,
      rowCount: resultBatch.processed,
      bytesEstimate: estimateJsonBytes(responseBody),
      durationMs: Date.now() - started,
      status: 200,
    });

    return NextResponse.json(responseBody);
  },
  { module: 'taller', action: 'operate_batch', roles: ROLES_TALLER }
);