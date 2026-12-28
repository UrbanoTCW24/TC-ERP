import { describe, expect, it } from 'vitest';
import { classifySupabaseUrl, devStartAllowed, resolveDevSupabaseUrl } from './resolveDevSupabaseEnv';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('resolveDevSupabaseEnv', () => {
  it('clasifica URLs locales y cloud', () => {
    expect(classifySupabaseUrl('http://127.0.0.1:54321')).toBe('local-default');
    expect(classifySupabaseUrl('http://127.0.0.1:54331')).toBe('isolated-verify');
    expect(classifySupabaseUrl('https://gpvocfptmsskgfpacadl.supabase.co')).toBe('cloud-prod');
    expect(devStartAllowed('local-default')).toBe(true);
    expect(devStartAllowed('cloud-prod')).toBe(true);
  });

  it('.env.development.local prevalece sobre .env.local', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-erp-dev-env-'));
    writeFileSync(
      join(dir, '.env.local'),
      'NEXT_PUBLIC_SUPABASE_URL=https://gpvocfptmsskgfpacadl.supabase.co\n',
    );
    writeFileSync(join(dir, '.env.development.local'), 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n');
    const r = resolveDevSupabaseUrl(dir);
    expect(r.effectiveTarget).toBe('local-default');
    expect(devStartAllowed(r.effectiveTarget)).toBe(true);
  });

  it('npm run dev por defecto ignora .env.development.local y usa .env.local', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-erp-dev-env-'));
    writeFileSync(
      join(dir, '.env.local'),
      'NEXT_PUBLIC_SUPABASE_URL=https://gpvocfptmsskgfpacadl.supabase.co\n',
    );
    writeFileSync(join(dir, '.env.development.local'), 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n');
    const r = resolveDevSupabaseUrl(dir, { ignoreDevelopmentLocal: true });
    expect(r.effectiveTarget).toBe('cloud-prod');
  });
});