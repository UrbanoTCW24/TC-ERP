import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiUser } from '@/shared/infrastructure/http/requireApiUser';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';
import { ROLES_BODEGA_DESPACHO, requireOperationalRole } from '@/shared/authz/roleGuard';
import {
  requirePartDeletionManager,
  requirePartDeletionReader,
} from '@/modules/parts/server/partDeletionAuthz';
import {
  deleteOrRequestPartDeletion,
  listPartDeletionRequests,
  reviewPartDeletion,
} from '@/modules/parts/server/partsService';

const CreateBody = z.object({
  catalogId: z.string().uuid(),
  reason: z.string().min(5).max(500),
  observations: z.string().max(1000).optional().nullable(),
});

const ReviewBody = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(['approve', 'reject']),
  reviewNotes: z.string().max(1000).optional().nullable(),
});

export const GET = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const denied = await requirePartDeletionReader(auth.user.id);
    if (denied) return denied;
    const status = new URL(req.url).searchParams.get('status') || 'pending';
    const items = await listPartDeletionRequests(status, 100);
    return NextResponse.json({ items });
  },
  { module: 'parts', action: 'deletion_list' }
);

export const POST = withErrorHandler(
  async (req: Request) => {
    const auth = await requireApiUser(req);
    if (auth instanceof NextResponse) return auth;
    const body = await req.json();

    // Autorización efectiva aquí (no depende de AUTHZ_ENFORCE): el servicio usa service_role.
    if (body?.decision !== undefined) {
      const denied = await requirePartDeletionManager(auth.user.id);
      if (denied) return denied;
      const parsed = ReviewBody.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
      }
      const result = await reviewPartDeletion({
        ...parsed.data,
        userId: auth.user.id,
      });
      return NextResponse.json({ result });
    }

    const denied = await requireOperationalRole(auth.user.id, ROLES_BODEGA_DESPACHO);
    if (denied) return denied;

    const parsed = CreateBody.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const result = await deleteOrRequestPartDeletion({
      ...parsed.data,
      userId: auth.user?.id ?? null,
    });
    return NextResponse.json(result);
  },
  { module: 'parts', action: 'deletion_write' }
);
