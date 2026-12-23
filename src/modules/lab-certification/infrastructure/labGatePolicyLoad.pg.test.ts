/**
 * G5 — latencia carga política activa (PG aislado).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import { loadActiveLabGateRuntimePolicy } from './labGatePolicyRepository';

describe('lab_gate_policy carga PG (G5)', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate load bench');
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });

  const sizes = [100, 250, 500, 1000] as const;

  beforeAll(() => {
    expect(url).toBe('http://127.0.0.1:54331');
  });

  for (const n of sizes) {
    it(`carga política activa × ${n} (misma consulta, sin N+1 por equipo)`, async () => {
      const started = Date.now();
      let lastVersion = 0;
      for (let i = 0; i < n; i += 1) {
        const p = await loadActiveLabGateRuntimePolicy(admin);
        lastVersion = p.version;
        expect(p.loadedFrom).toBe('database');
      }
      const durationMs = Date.now() - started;
      const msPerLoad = durationMs / n;
      expect(lastVersion).toBeGreaterThan(0);
      expect(msPerLoad).toBeLessThan(250);
    });
  }
});