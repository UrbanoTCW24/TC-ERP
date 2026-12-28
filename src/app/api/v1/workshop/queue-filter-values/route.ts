import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER } from '@/shared/authz/roleGuard';
import { getWorkshopReadClient } from '@/shared/infrastructure/workshop/workshopReadClient';
import {
  queryWorkshopQueueAllFilterValues,
  queryWorkshopQueueColumnFilterValues,
  type WorkshopTabId,
} from '@/modules/workshop/server/workshopTasksService';
import { parseWorkshopExcelFiltersParam } from '@/modules/workshop/shared/workshopQueueFilterCodec';
import {
  workshopQueueFilterColumnsForTab,
  type WorkshopQueueFilterCol,
} from '@/modules/workshop/shared/workshopQueueColumnFilters';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import type { WorkshopPermissionTab } from '@/shared/authz/workshopTabPermissions';

const FilterValuesQuery = z.object({
  tab: z.enum([
    'diagnostico',
    'reparacion',
    'esperando_partes',
    'qc',
    'reacondicionado',
    'l3',
    'scraps',
    'listo',
  ]),
  col: z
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
  except_col: z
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
  technology_id: z.string().uuid().optional(),
  model_id: z.string().uuid().optional(),
  sort_col: z.string().optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
  excel_filters: z.string().max(16_000).optional(),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const { user } = auth;

    const parsed = FilterValuesQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const tab = parsed.data.tab as WorkshopTabId;
    const col = parsed.data.col as WorkshopQueueFilterCol | undefined;

    if (
      tab !== 'listo' &&
      !(await userCanAccessWorkshopTab(user.id, tab as WorkshopPermissionTab, 'view'))
    ) {
      return NextResponse.json({ error: 'No autorizado para esta pestaña de Taller' }, { status: 403 });
    }

  const filterOpts = {
    technologyId: parsed.data.technology_id ?? null,
    modelId: parsed.data.model_id ?? null,
    sortCol: (parsed.data.sort_col as WorkshopQueueFilterCol | undefined) ?? null,
    sortDir: parsed.data.sort_dir ?? null,
    excelFilters: parseWorkshopExcelFiltersParam(tab, parsed.data.excel_filters ?? null),
  };

    if (!col) {
      const byCol = await queryWorkshopQueueAllFilterValues(
        getWorkshopReadClient(),
        tab,
        filterOpts,
      );
      return NextResponse.json({ byCol });
    }

    if (!workshopQueueFilterColumnsForTab(tab).includes(col)) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', detail: 'col inválida' }, { status: 400 });
    }

    const values = await queryWorkshopQueueColumnFilterValues(
      getWorkshopReadClient(),
      tab,
      col,
      filterOpts,
      parsed.data.except_col as WorkshopQueueFilterCol | undefined,
    );

    return NextResponse.json({ values });
  },
  { module: 'taller', action: 'queue_filter_values', roles: ROLES_TALLER },
);