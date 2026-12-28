import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER } from '@/shared/authz/roleGuard';
import { getWorkshopReadClient } from '@/shared/infrastructure/workshop/workshopReadClient';
import {
  queryWorkshopQueueFacets,
  type WorkshopTabId,
} from '@/modules/workshop/server/workshopTasksService';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import type { WorkshopPermissionTab } from '@/shared/authz/workshopTabPermissions';

const FacetsQuery = z.object({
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
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const { user } = auth;

    const parsed = FacetsQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const tab = parsed.data.tab as WorkshopTabId;
    if (
      tab !== 'listo' &&
      !(await userCanAccessWorkshopTab(user.id, tab as WorkshopPermissionTab, 'view'))
    ) {
      return NextResponse.json({ error: 'No autorizado para esta pestaña de Taller' }, { status: 403 });
    }

    const facets = await queryWorkshopQueueFacets(getWorkshopReadClient(), tab);
    return NextResponse.json(facets);
  },
  { module: 'taller', action: 'queue_facets', roles: ROLES_TALLER },
);