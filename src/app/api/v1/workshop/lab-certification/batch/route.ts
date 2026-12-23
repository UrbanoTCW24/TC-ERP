import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_TALLER, userHasAnyOperationalRole } from '@/shared/authz/roleGuard';
import { userCanAccessWorkshopTab } from '@/shared/authz/requireWorkshopTabAccess';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import { assertUuidArray } from '@/shared/infrastructure/http/batchLimit';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { validateLabGateBatch } from '@/modules/lab-certification/application/validateLabGateBatch';
import { assertSeriesIdsInWorkshopScope } from '@/modules/lab-certification/infrastructure/assertWorkshopSeriesScope';
import type { LabGate } from '@/modules/lab-certification/domain/lab-certification.types';

const Body = z.object({
  series_ids: z.array(z.string().uuid()).min(1).max(BATCH_LIMITS.WORKSHOP_OPERATE_MAX_EQUIPMENTS),
  gate: z.enum(['INITIAL_DIAGNOSTIC', 'QUALITY_CONTROL', 'DISPATCH']).default('INITIAL_DIAGNOSTIC'),
});

export const POST = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;

    const allowed = await userHasAnyOperationalRole(auth.user.id, ROLES_TALLER);
    if (!allowed) {
      return NextResponse.json(
        { error: 'Sin permiso para consultar certificación de laboratorio' },
        { status: 403 },
      );
    }

    if (!(await userCanAccessWorkshopTab(auth.user.id, 'diagnostico', 'view'))) {
      return NextResponse.json({ error: 'No autorizado para la pestaña Diagnóstico' }, { status: 403 });
    }

    const raw = await req.json().catch(() => null);
    const parsed = Body.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    assertUuidArray(parsed.data.series_ids, 'series_ids');

    const supabase = getSupabaseServerClient();
    const scope = await assertSeriesIdsInWorkshopScope(supabase, parsed.data.series_ids);
    if (!scope.ok) {
      return NextResponse.json(
        {
          error: 'SERIES_OUT_OF_SCOPE',
          detail: 'Una o más series no existen o no están en el pipeline de Taller.',
          missing: scope.missing,
        },
        { status: 404 },
      );
    }

    const summary = await validateLabGateBatch(
      supabase,
      parsed.data.series_ids,
      parsed.data.gate as LabGate,
    );

    return NextResponse.json({
      ...summary,
      phase: 1.1,
      informationalOnly: true,
    });
  },
  { module: 'taller', action: 'lab_certification_batch', roles: ROLES_TALLER },
);