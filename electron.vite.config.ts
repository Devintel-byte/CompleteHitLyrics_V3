import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const alias = { '@shared': resolve(__dirname, 'src/shared') };

export default defineConfig({
  main: {
    // music-metadata is ESM-only, so it is bundled; better-sqlite3 (native) stays external.
    plugins: [externalizeDepsPlugin({ exclude: ['music-metadata', 'zod'] })],
    resolve: { alias },
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['zod'] })],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          player: resolve(__dirname, 'src/renderer/player.html'),
          admin: resolve(__dirname, 'src/renderer/admin.html'),
          leaderboard: resolve(__dirname, 'src/renderer/leaderboard.html'),
        },
      },
    },
  },
});
