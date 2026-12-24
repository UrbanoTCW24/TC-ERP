/**
 * Matriz DEV local — rutas ERP + sign-in API (sin PX/DSP cert). Requiere npm run dev :3000.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { parseEnvFile, devStartAllowed, resolveDevSupabaseUrl } from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const BASE = (process.env.DEV_LOCAL_BASE_URL ?? 'http://localhost:3000').replace(/127\.0\.0\.1/, 'localhost');
const OUT = join(process.cwd(), 'artifacts', 'dev-local-module-matrix.json');

const MODULE_ROUTES: { module: string; path: string }[] = [
  { module: 'Dashboard', path: '/dashboard' },
  { module: 'Consulta', path: '/consulta' },
  { module: 'Recepción', path: '/recepcion' },
  { module: 'Devoluciones', path: '/logistica/devoluciones' },
  { module: 'Backoffice', path: '/produccion/backoffice' },
  { module: 'Taller', path: '/produccion/taller' },
  { module: 'Bodega', path: '/bodega/gestion' },
  { module: 'Bodega Obsoleto', path: '/bodega/obsoleto' },
  { module: 'Bodega Partes', path: '/bodega/partes' },
  { module: 'Despacho', path: '/despacho' },
  { module: 'Integración SAP', path: '/integracion-sap' },
  { module: 'Reportes', path: '/reportes' },
  { module: 'Configuración', path: '/configuracion' },
  { module: 'RRHH', path: '/rrhh' },
  { module: 'Sistema Salud', path: '/sistema/salud' },
];

function loadCreds() {
  const p = join(process.cwd(), '.local', 'dev-login.credentials');
  if (!existsSync(p)) throw new Error('npm run dev:setup primero');
  const raw = readFileSync(p, 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(raw)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(raw)?.[1]?.trim();
  if (!email || !password) throw new Error('credenciales incompletas');
  return { email, password };
}

async function fetchRoute(path: string, cookie: string): Promise<{ status: number; loginWall: boolean }> {
  const res = await fetch(`${BASE}${path}`, {
    redirect: 'manual',
    headers: cookie ? { cookie } : {},
  });
  const body = await res.text();
  const loginWall = body.includes('Bienvenido de nuevo') || body.includes('login-email');
  return { status: res.status, loginWall };
}

async function main() {
  if (!devStartAllowed(resolveDevSupabaseUrl(process.cwd()).effectiveTarget)) {
    throw new Error('Entorno no local');
  }
  const localEnvFile = existsSync(join(process.cwd(), '.env.supabase-local'))
    ? '.env.supabase-local'
    : '.env.development.local';
  const devEnv = parseEnvFile(join(process.cwd(), localEnvFile));
  const supaUrl = devEnv.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = devEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const { email, password } = loadCreds();

  const auth = createClient(supaUrl, anon, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('signIn');

  const rows: { module: string; path: string; status: number; ok: boolean; note: string }[] = [];
  for (const r of MODULE_ROUTES) {
    try {
      const { status, loginWall } = await fetchRoute(r.path, '');
      const ok = !loginWall && status >= 200 && status < 400;
      rows.push({
        module: r.module,
        path: r.path,
        status,
        ok,
        note: loginWall ? 'login_wall_ssr' : status >= 400 ? 'http_error' : 'reachable',
      });
    } catch (e) {
      rows.push({
        module: r.module,
        path: r.path,
        status: 0,
        ok: false,
        note: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const payload = {
    base: BASE,
    authApi: 'PASS',
    rows,
    passCount: rows.filter((x) => x.ok).length,
    failCount: rows.filter((x) => !x.ok).length,
    verdict: rows.every((x) => x.ok) ? 'PASS' : 'PARTIAL',
    ts: new Date().toISOString(),
  };

  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify(payload, null, 2));
  if (payload.verdict !== 'PASS') process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});