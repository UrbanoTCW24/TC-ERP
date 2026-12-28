import { buildIdentity } from '@/lib/build/buildIdentity';
import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/shared/infrastructure/http/apiHandler';

export const dynamic = 'force-dynamic';

export const GET = withErrorHandler(async () => {
  const identity = buildIdentity();
  return NextResponse.json({
    status: 'ok',
    service: 'tc-erp-web',
    timestamp: new Date().toISOString(),
    version: identity.packageVersion,
    build: identity,
  });
});
