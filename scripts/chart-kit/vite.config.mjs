import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * One build with shared chunks, so a page that uses the picture and the player loads the engine once.
 * `--mode server` bundles the key endpoint into a single file for the server.
 */
export default defineConfig(({ mode }) => ({
  root: at('.'),
  resolve: {
    alias: ['core', 'renderer', 'overview', 'player'].map((name) => (
      { find: `@muniplay/${name}`, replacement: at(`../../packages/${name}/src/index.ts`) })),
  },
  build: {
    target: 'chrome99',
    cssTarget: 'chrome99',
    emptyOutDir: mode !== 'server',
    lib: {
      entry: mode === 'server' ? { 'key-endpoint': at('key-endpoint.mjs') }
        : { chart: at('sdk/chart.ts'), overview: at('sdk/overview.ts'), player: at('sdk/player.ts') },
      formats: ['es'],
    },
    rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
  },
}));
