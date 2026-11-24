import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const alias = { '@shared': resolve(__dirname, 'src/shared') };

export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    /*
     * The default `forks` and `threads` pools cannot start a runner on this toolchain (every test
     * file fails with "Vitest failed to find the runner" before any test executes). `vmThreads`
     * works, including the native better-sqlite3 integration tests.
     */
    pool: 'vmThreads',
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['tests/unit/**/*.test.{ts,tsx}'], environment: 'jsdom', setupFiles: ['tests/unit/setup.ts'] },
      },
      {
        extends: true,
        test: { name: 'integration', include: ['tests/integration/**/*.test.ts'], environment: 'node', testTimeout: 30000 },
      },
    ],
  },
});
