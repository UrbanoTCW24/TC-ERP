import { functionalFlagsSnapshot } from '@/lib/build/functionalFlagsSnapshot';

export function buildIdentity() {
  const sha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
    process.env.TC_ERP_BUILD_SHA ||
    null;
  return {
    app: 'tc-erp-web',
    packageVersion: process.env.npm_package_version || '0.1.0',
    releaseLabel: process.env.TC_ERP_RELEASE_LABEL || null,
    commitSha: sha,
    commitShort: sha ? sha.slice(0, 7) : null,
    branch:
      process.env.VERCEL_GIT_COMMIT_REF ||
      process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF ||
      process.env.TC_ERP_BUILD_BRANCH ||
      null,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    builtAt: process.env.TC_ERP_BUILD_TIME || null,
    flags: functionalFlagsSnapshot(),
  };
}