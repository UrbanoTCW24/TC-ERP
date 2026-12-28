import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export type SupabaseTarget = 'local-default' | 'isolated-verify' | 'cloud-prod' | 'cloud-unknown' | 'empty';

const PROD_MARKERS = ['gpvocfptmsskgfpacadl'];

export function parseEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const key = t.slice(0, eq).trim();
    let val = t.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function classifySupabaseUrl(url: string | undefined): SupabaseTarget {
  const u = (url ?? '').trim();
  if (!u) return 'empty';
  const lower = u.toLowerCase();
  if (lower.includes('127.0.0.1:54321') || lower.includes('localhost:54321')) {
    return 'local-default';
  }
  if (lower.includes('127.0.0.1:54331') || lower.includes('localhost:54331')) {
    return 'isolated-verify';
  }
  if (PROD_MARKERS.some((m) => lower.includes(m))) return 'cloud-prod';
  if (lower.includes('.supabase.co') && !lower.includes('127.0.0.1')) return 'cloud-unknown';
  return 'cloud-unknown';
}

export function resolveDevSupabaseUrl(
  cwd: string,
  opts?: { ignoreDevelopmentLocal?: boolean },
): {
  effectiveUrl: string;
  effectiveTarget: SupabaseTarget;
  sources: { file: string; url: string; target: SupabaseTarget }[];
} {
  const files = opts?.ignoreDevelopmentLocal
    ? ['.env', '.env.local', '.env.development']
    : ['.env', '.env.local', '.env.development', '.env.development.local'];
  const sources: { file: string; url: string; target: SupabaseTarget }[] = [];
  const merged: Record<string, string> = {};
  for (const name of files) {
    const data = parseEnvFile(join(cwd, name));
    if (data.NEXT_PUBLIC_SUPABASE_URL) {
      sources.push({
        file: name,
        url: data.NEXT_PUBLIC_SUPABASE_URL,
        target: classifySupabaseUrl(data.NEXT_PUBLIC_SUPABASE_URL),
      });
    }
    Object.assign(merged, data);
  }
  const effectiveUrl = merged.NEXT_PUBLIC_SUPABASE_URL ?? '';
  return {
    effectiveUrl,
    effectiveTarget: classifySupabaseUrl(effectiveUrl),
    sources,
  };
}

/** Arranque `npm run dev`: Cloud autorizado (.env.local) o stacks locales. */
export function devStartAllowed(effectiveTarget: SupabaseTarget): boolean {
  return (
    effectiveTarget === 'local-default' ||
    effectiveTarget === 'isolated-verify' ||
    effectiveTarget === 'cloud-prod' ||
    effectiveTarget === 'cloud-unknown'
  );
}

export function isCloudDevTarget(effectiveTarget: SupabaseTarget): boolean {
  return effectiveTarget === 'cloud-prod' || effectiveTarget === 'cloud-unknown';
}