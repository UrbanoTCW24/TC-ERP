import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Solo `*.isolated.test.ts` — JWT E2E contra dev:isolated (:3001) + Supabase 54331.
 * Nunca incluir en test:unit (vitest.config.ts mantiene la exclusión).
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    setupFiles: ['./src/shared/testing/vitestIsolatedSetup.ts'],
    include: ['src/**/*.isolated.test.ts'],
    testTimeout: 120_000,
  },
});