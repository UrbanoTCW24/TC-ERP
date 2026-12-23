import { defineConfig } from 'vitest/config';
import path from 'path';

/** classify / recepción — ephemeral PG o CLASSIFY_FULL_DATABASE_URL. */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['src/modules/recepcion/server/*.integration.test.ts'],
    testTimeout: 180_000,
  },
});