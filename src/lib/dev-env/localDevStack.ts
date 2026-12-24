import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnvFile } from './resolveDevSupabaseEnv.ts';

export const LOCAL_API_URL = 'http://127.0.0.1:54321';
export const LOCAL_PROJECT_ID = 'tc-erp-local';

/** Archivo de override local; Next no lo carga solo (a diferencia de `.env.development.local`). */
export function localDevEnvFilePath(cwd: string): string {
  const preferred = join(cwd, '.env.supabase-local');
  if (existsSync(preferred)) return preferred;
  return join(cwd, '.env.development.local');
}

export type LocalSupabaseStatus = {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
  DB_URL: string;
  PUBLISHABLE_KEY?: string;
};

function extractJson(raw: string): LocalSupabaseStatus {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('supabase status: JSON no encontrado');
  const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, string>;
  const api = (parsed.API_URL ?? '').trim().replace(/\/$/, '');
  if (api !== LOCAL_API_URL) {
    throw new Error(`Refusing: API_URL debe ser ${LOCAL_API_URL} (got ${api})`);
  }
  if (!parsed.ANON_KEY || !parsed.SERVICE_ROLE_KEY || !parsed.DB_URL) {
    throw new Error('supabase status incompleto (ANON_KEY / SERVICE_ROLE_KEY / DB_URL)');
  }
  if (parsed.DB_URL.includes('supabase.com') || parsed.DB_URL.includes('gpvocfpt')) {
    throw new Error('Refusing: DB_URL remota en stack local');
  }
  return {
    API_URL: api,
    ANON_KEY: parsed.ANON_KEY,
    SERVICE_ROLE_KEY: parsed.SERVICE_ROLE_KEY,
    DB_URL: parsed.DB_URL,
    PUBLISHABLE_KEY: parsed.PUBLISHABLE_KEY,
  };
}

export function assertLocalDevConfig(supabaseDir: string): void {
  const configPath = join(supabaseDir, 'config.toml');
  if (!existsSync(configPath)) throw new Error(`Missing ${configPath}`);
  const text = readFileSync(configPath, 'utf8');
  if (!/project_id\s*=\s*"tc-erp-local"/.test(text)) {
    throw new Error('Refusing: project_id debe ser tc-erp-local en supabase/config.toml');
  }
  if (/project_id\s*=\s*"tc-erp-isolated-verify"/.test(text)) {
    throw new Error('Refusing: config aislado en ruta local');
  }
  if (!/\[api\][\s\S]*?port\s*=\s*54321\b/.test(text)) {
    throw new Error('Refusing: [api] port debe ser 54321');
  }
}

export function dockerAvailable(): boolean {
  try {
    execSync('docker info', { stdio: 'pipe', timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}

/** `supabase start` idempotente (no db reset). */
export function ensureLocalSupabaseStarted(cwd: string): void {
  execSync('npx supabase start', { cwd, stdio: 'inherit', timeout: 600_000 });
}

export function readLocalSupabaseStatus(cwd: string): LocalSupabaseStatus {
  const raw = execSync('npx supabase status -o json', {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  return extractJson(raw);
}

export function buildDevelopmentLocalEnvContent(status: LocalSupabaseStatus): string {
  const lines = [
    '# Generado por npm run dev:setup — override de .env.local para desarrollo (no commitear).',
    `NEXT_PUBLIC_SUPABASE_PROJECT_REF=${LOCAL_PROJECT_ID}`,
    `NEXT_PUBLIC_SUPABASE_URL=${status.API_URL}`,
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${status.ANON_KEY}`,
  ];
  if (status.PUBLISHABLE_KEY) {
    lines.push(`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${status.PUBLISHABLE_KEY}`);
  }
  lines.push(
    `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
    `DATABASE_URL=${status.DB_URL}`,
    `DIRECT_URL=${status.DB_URL}`,
    '',
  );
  return lines.join('\n');
}

export function writeDevelopmentLocalEnv(cwd: string, status: LocalSupabaseStatus): string {
  const path = join(cwd, '.env.supabase-local');
  const body = buildDevelopmentLocalEnvContent(status);
  writeFileSync(path, body, { encoding: 'utf8', mode: 0o600 });
  return path;
}

/** Tras escribir override local, confirma que el archivo apunta a 54321. */
export function assertEffectiveDevIsLocal(cwd: string): void {
  const localPath = join(cwd, '.env.supabase-local');
  const fallback = join(cwd, '.env.development.local');
  const devOnly = parseEnvFile(existsSync(localPath) ? localPath : fallback);
  const url = devOnly.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!url.includes(':54321')) {
    throw new Error(`Tras dev:setup, URL local inválida (${url || 'vacía'})`);
  }
  const db = devOnly.DATABASE_URL ?? '';
  if (db.includes('supabase.com') || db.includes('gpvocfpt')) {
    throw new Error('DATABASE_URL local no debe ser productiva');
  }
}