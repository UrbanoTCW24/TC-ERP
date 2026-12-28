import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER } from '@/shared/authz/roleGuard';
import {
  queryWorkshopTasksPage,
  type WorkshopTabId,
  type WorkshopTasksPageQueryOpts,
} from '@/modules/workshop/server/workshopTasksService';
import {
  parseWorkshopExcelFiltersParam,
  type WorkshopQueueExcelFiltersWire,
} from '@/modules/workshop/shared/workshopQueueFilterCodec';
import { workshopQueueFilterColumnsForTab } from '@/modules/workshop/shared/workshopQueueColumnFilters';
import { estimateJsonBytes, logEgress } from '@/shared/infrastructure/http/egressLog';
import { getCorrelationIdFromHeaders } from '@/shared/infrastructure/http/correlationId';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import { getWorkshopReadClient } from '@/shared/infrastructure/workshop/workshopReadClient';
import { WORKSHOP_SEARCH_Q_MAX_CHARS } from '@/modules/workshop/shared/workshopSearch';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import type { WorkshopPermissionTab } from '@/shared/authz/workshopTabPermissions';

const TasksQuery = z.object({
  tab: z
    .enum([
      'diagnostico',
      'reparacion',
      'esperando_partes',
      'qc',
      'reacondicionado',
      'l3',
      'scraps',
      'listo',
    ])
    .default('diagnostico'),
  cursor: z.string().max(64).optional(),
  q: z.string().max(WORKSHOP_SEARCH_Q_MAX_CHARS).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(BATCH_LIMITS.API_PAGE_MAX)
    .default(BATCH_LIMITS.WORKSHOP_QUEUE_PAGE_OS),
  page: z.coerce.number().int().min(1).optional(),
  technology_id: z.string().uuid().optional(),
  model_id: z.string().uuid().optional(),
  sort_col: z
    .enum([
      'os',
      's1',
      's2',
      's3',
      's4',
      'hist',
      'tec',
      'modelo',
      'sku',
      'diagnostico',
      'detalle_diagnostico',
      'razon_scrap',
      'responsable_scrap',
      'reparacion',
      'reacondicionado',
      'fecha',
      'ingresos',
    ])
    .optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
  excel_filters: z.string().max(16_000).optional(),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const started = Date.now();
    const correlationId = getCorrelationIdFromHeaders(req.headers);
    const route = '/api/v1/workshop/tasks';

    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const { user } = auth;

    const db = getWorkshopReadClient();

    const parsed = TasksQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const tab = parsed.data.tab as WorkshopTabId;
    const { cursor, limit, q, page, technology_id, model_id, sort_col, sort_dir, excel_filters } =
      parsed.data;
    if (
      sort_col &&
      !workshopQueueFilterColumnsForTab(tab).includes(sort_col)
    ) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', detail: 'sort_col inválido' }, { status: 400 });
    }
    if (
      tab !== 'listo' &&
      !(await userCanAccessWorkshopTab(user.id, tab as WorkshopPermissionTab, 'view'))
    ) {
      return NextResponse.json({ error: 'No autorizado para esta pestaña de Taller' }, { status: 403 });
    }
    const queryOpts: WorkshopTasksPageQueryOpts = {
      cursor: cursor ?? null,
      limit,
      search: q,
      page,
      technologyId: technology_id ?? null,
      modelId: model_id ?? null,
      sortCol: sort_col ?? null,
      sortDir: sort_dir ?? null,
      excelFilters: parseWorkshopExcelFiltersParam(tab, excel_filters ?? null),
    };
    const pageResult = await queryWorkshopTasksPage(db, tab, queryOpts);
    const responseBody = pageResult;

    logEgress({
      route,
      module: 'taller',
      action: 'list_tasks',
      correlationId,
      rowCount: pageResult.items.length,
      bytesEstimate: estimateJsonBytes(responseBody),
      durationMs: Date.now() - started,
      status: 200,
    });

    return NextResponse.json(responseBody);
  },
  { module: 'taller', action: 'list_tasks', roles: ROLES_TALLER }
);
