import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@muniplay\/core\/(.*)$/, replacement: resolve(__dirname, 'packages/core/src/$1') },
      { find: '@muniplay/core', replacement: resolve(__dirname, 'packages/core/src/index.ts') },
      { find: /^@muniplay\/renderer\/(.*)$/, replacement: resolve(__dirname, 'packages/renderer/src/$1') },
      { find: '@muniplay/renderer', replacement: resolve(__dirname, 'packages/renderer/src/index.ts') },
      { find: /^@muniplay\/overview\/(.*)$/, replacement: resolve(__dirname, 'packages/overview/src/$1') },
      { find: '@muniplay/overview', replacement: resolve(__dirname, 'packages/overview/src/index.ts') },
      { find: /^@muniplay\/player\/(.*)$/, replacement: resolve(__dirname, 'packages/player/src/$1') },
      { find: '@muniplay/player', replacement: resolve(__dirname, 'packages/player/src/index.ts') },
    ],
  },
  test: {
    include: ['packages/**/test/**/*.spec.ts', 'apps/**/test/**/*.spec.ts'],
    environment: 'node',
    globals: false,
    testTimeout: 15000,
  },
  benchmark: {
    include: ['packages/**/bench/**/*.bench.ts'],
  },
});
