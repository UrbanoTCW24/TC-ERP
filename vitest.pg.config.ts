import { defineConfig } from 'vitest/config';
import path from 'path';

/** Solo `*.pg.test.ts` — requiere ISOLATED_* ; nunca en test:unit. */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['src/**/*.pg.test.ts'],
    testTimeout: 180_000,
  },
});
