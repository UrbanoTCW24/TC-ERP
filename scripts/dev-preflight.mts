import {
  isCloudDevTarget,
  resolveDevSupabaseUrl,
} from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const localMode = process.env.TC_ERP_DEV_TARGET === 'local';
const r = resolveDevSupabaseUrl(process.cwd(), { ignoreDevelopmentLocal: !localMode });

if (!r.effectiveUrl) {
  console.error('TC-ERP: falta NEXT_PUBLIC_SUPABASE_URL (.env.local o modo local).');
  process.exit(2);
}

let host = r.effectiveUrl;
try {
  host = new URL(r.effectiveUrl).origin;
} catch {
  /* keep */
}

if (localMode) {
  console.log(`TC-ERP dev local: ${host}`);
} else if (isCloudDevTarget(r.effectiveTarget)) {
  console.log(`TC-ERP dev Cloud: ${host}`);
} else {
  console.log(`TC-ERP dev: ${host} (OK)`);
}
