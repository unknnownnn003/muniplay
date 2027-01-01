import { fileURLToPath } from 'node:url';
import { defineConfig, transformWithEsbuild } from 'vite';

const TARGET = ['chrome99', 'safari15.4'];

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Vite keeps the whitespace of ES module libraries for later bundlers. Browsers load these files as they are. */
function minifyModules() {
  return {
    name: 'minify-modules',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        const { code } = await transformWithEsbuild(file.code, file.fileName, { minify: true, target: TARGET, format: 'esm', legalComments: 'none', sourcemap: false });
        file.code = code;
      }
    },
  };
}

/**
 * One build with shared chunks, so a page that uses the picture and the player loads the engine once.
 * `--mode server` bundles the key endpoint into a single file for the server.
 */
export default defineConfig(({ mode }) => ({
  root: at('.'),
  plugins: mode === 'server' ? [] : [minifyModules()],
  resolve: {
    alias: [
      { find: '@muniplay/player/video-export', replacement: at('../../packages/player/src/video-export.ts') },
      ...['core', 'renderer', 'overview', 'player'].map((name) => (
        { find: `@muniplay/${name}`, replacement: at(`../../packages/${name}/src/index.ts`) })),
    ],
  },
  build: {
    target: TARGET,
    cssTarget: 'chrome99',
    emptyOutDir: mode !== 'server',
    lib: {
      entry: mode === 'server' ? { 'key-endpoint': at('key-endpoint.mjs') }
        : { chart: at('sdk/chart.ts'), overview: at('sdk/overview.ts'), player: at('sdk/player.ts'), export: at('sdk/export.ts'), viewer: at('sdk/viewer.ts') },
      formats: ['es'],
    },
    rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
  },
}));
