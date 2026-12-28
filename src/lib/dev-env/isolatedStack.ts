import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

export const ISOLATED_API_URL = 'http://127.0.0.1:54331';
export const ISOLATED_DB_PORT = 54332;
export const ISOLATED_PROJECT_ID = 'tc-erp-isolated-verify';

export function dockerAvailable(): boolean {
  try {
    execSync('docker info', { stdio: 'pipe', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

/** Valida config.toml del stack aislado (sin tocar prod/local 54322). */
export function assertIsolatedConfig(workdir: string): void {
  const configPath = join(workdir, 'config.toml');
  if (!existsSync(configPath)) {
    throw new Error(`Missing isolated config: ${configPath}`);
  }
  const text = readFileSync(configPath, 'utf8');
  if (!/project_id\s*=\s*"tc-erp-isolated-verify"/.test(text)) {
    throw new Error(`Refusing: project_id must be ${ISOLATED_PROJECT_ID} in ${workdir}`);
  }
  if (/project_id\s*=\s*"tc-erp-local"/.test(text)) {
    throw new Error('Refusing: tc-erp-local config in isolated workdir');
  }
  if (!/\[api\][\s\S]*?port\s*=\s*54331\b/.test(text)) {
    throw new Error('Refusing: isolated [api] port must be 54331');
  }
  if (!/\[db\][\s\S]*?port\s*=\s*54332\b/.test(text)) {
    throw new Error('Refusing: isolated [db] port must be 54332');
  }
  if (/\[db\][\s\S]*?port\s*=\s*54322\b/.test(text)) {
    throw new Error('Refusing: must not use protected local db port 54322');
  }
}

export async function fetchIsolatedHealth(
  baseUrl: string = ISOLATED_API_URL,
  timeoutMs = 5000,
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/auth/v1/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function waitForIsolatedHealth(opts: {
  baseUrl?: string;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<void> {
  const base = opts.baseUrl ?? ISOLATED_API_URL;
  const deadline = Date.now() + (opts.timeoutMs ?? 180_000);
  const interval = opts.intervalMs ?? 2_000;
  while (Date.now() < deadline) {
    if (await fetchIsolatedHealth(base)) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timeout waiting for isolated Supabase health at ${base}`);
}