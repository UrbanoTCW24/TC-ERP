import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER, userHasAnyOperationalRole } from '@/shared/authz/roleGuard';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { validateLabGateForSeries } from '@/modules/lab-certification/application/validateLabGate';
import { assertSeriesIdsInWorkshopScope } from '@/modules/lab-certification/infrastructure/assertWorkshopSeriesScope';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import type { LabGate } from '@/modules/lab-certification/domain/lab-certification.types';

const Query = z.object({
  seriesId: z.string().uuid(),
  gate: z.enum(['INITIAL_DIAGNOSTIC', 'QUALITY_CONTROL', 'DISPATCH']).default('INITIAL_DIAGNOSTIC'),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const allowed = await userHasAnyOperationalRole(auth.user.id, ROLES_TALLER);
    if (!allowed) {
      return NextResponse.json({ error: 'Sin permiso para consultar certificación de laboratorio' }, { status: 403 });
    }

    if (!(await userCanAccessWorkshopTab(auth.user.id, 'diagnostico', 'view'))) {
      return NextResponse.json({ error: 'No autorizado para la pestaña Diagnóstico' }, { status: 403 });
    }

    const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const supabase = getSupabaseServerClient();
    const scope = await assertSeriesIdsInWorkshopScope(supabase, [parsed.data.seriesId]);
    if (!scope.ok) {
      return NextResponse.json(
        {
          error: 'SERIES_OUT_OF_SCOPE',
          detail: 'La serie no existe o no está en el pipeline de Taller.',
        },
        { status: 404 },
      );
    }

    const result = await validateLabGateForSeries(
      supabase,
      parsed.data.seriesId,
      parsed.data.gate as LabGate,
    );

    return NextResponse.json({
      ...result,
      phase: 1.1,
      informationalOnly: true,
    });
  },
  { module: 'taller', action: 'lab_certification_read', roles: ROLES_TALLER },
);