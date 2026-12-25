import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@muniplay\/core\/(.*)$/, replacement: resolve(__dirname, '../../packages/core/src/$1') },
      { find: '@muniplay/core', replacement: resolve(__dirname, '../../packages/core/src/index.ts') },
      { find: /^@muniplay\/renderer\/(.*)$/, replacement: resolve(__dirname, '../../packages/renderer/src/$1') },
      { find: '@muniplay/renderer', replacement: resolve(__dirname, '../../packages/renderer/src/index.ts') },
      { find: /^@muniplay\/player\/(.*)$/, replacement: resolve(__dirname, '../../packages/player/src/$1') },
      { find: '@muniplay/player', replacement: resolve(__dirname, '../../packages/player/src/index.ts') },
    ],
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
