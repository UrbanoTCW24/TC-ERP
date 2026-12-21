import { devStartAllowed, resolveDevSupabaseUrl } from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const r = resolveDevSupabaseUrl(process.cwd());
if (!devStartAllowed(r.effectiveTarget)) {
  console.error('');
  console.error('================================================================');
  console.error(' TC-ERP: npm run dev no arranca contra Supabase cloud/producción.');
  console.error(' Su .env.local apunta a remoto y no hay override local en .env.development.local');
  console.error('');
  console.error(' Opciones:');
  console.error('   • Certificación / PX / QA UI  →  npm run dev:isolated   (:3001, 54331)');
  console.error('   • Recuperar DEV local (recomendado)  →  npm run dev:setup');
  console.error('   • Diagnóstico                 →  npm run dev:doctor');
  console.error('================================================================');
  console.error('');
  process.exit(2);
}

let host = r.effectiveUrl;
try {
  host = new URL(r.effectiveUrl).origin;
} catch {
  /* keep */
}
console.log(`TC-ERP dev: ${host} (OK)`);