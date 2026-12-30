import { createReadStream, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { cp, stat } from 'node:fs/promises';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';

/**
 * Serves a local folder with the music of the songs (`index.json` and `<musicId>.mp3`) under
 * `/game-assets/songs/` in dev and preview. The files stay out of `public/`, so builds never copy them.
 * Like the asset pack it names audio `.audio.json` and types it as JSON: download managers such as IDM
 * take over any request that looks like media, and the page never gets the music.
 */
function localSongs(dir: string | undefined): Plugin {
  const serve: Connect.NextHandleFunction = (req, res) => {
    const [, id, audio] = /^\/([\w-]+)(\.audio)?\.json(?:\?|$)/.exec(req.url ?? '') ?? [];
    const file = dir && id ? resolve(__dirname, dir, `${id}.${audio ? 'mp3' : 'json'}`) : null;
    const stat = file ? statSync(file, { throwIfNoEntry: false }) : undefined;
    if (!file || !stat?.isFile()) {
      res.statusCode = 404; // not the index page, which the dev server gives for unknown paths
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Accept-Ranges', 'bytes');
    // Media elements ask for ranges when they seek.
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (range && start > end) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      res.end();
      return;
    }
    if (range) {
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    }
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') res.end();
    else createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  };
  return {
    name: 'local-songs',
    configureServer: (server) => void server.middlewares.use('/game-assets/songs', serve),
    configurePreviewServer: (server) => void server.middlewares.use('/game-assets/songs', serve),
  };
}

function releaseAssets(): Plugin {
  const input = process.env.MUNIPLAY_RELEASE_PACK_DIR;
  if (!input) throw new Error('Set MUNIPLAY_RELEASE_PACK_DIR to the output of npm run pack:release');
  const pack = resolve(__dirname, '../..', input);
  return {
    name: 'release-assets',
    async buildStart() {
      for (const name of ['manifest.json', 'release-files.json']) {
        if (!(await stat(resolve(pack, name), { throwIfNoEntry: false }))?.isFile()) {
          throw new Error(`Release pack is missing ${name}: ${pack}`);
        }
      }
    },
    async writeBundle(options) {
      if (!options.dir) throw new Error('Release build requires an output directory');
      await cp(pack, resolve(options.dir, 'game-assets'), { recursive: true });
    },
  };
}

export default defineConfig(({ mode }) => ({
  ...(mode === 'engine' || mode === 'release' ? { publicDir: false as const, envDir: false as const } : {}),
  ...(mode === 'engine' ? { base: './' } : {}),
  plugins: mode === 'engine'
    ? [{
        name: 'offline-engine',
        transformIndexHtml(html: string) {
          return html.replace(/<link\b[^>]*href="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"]*"[^>]*>/gi, '');
        },
      }]
    : mode === 'release'
      ? [releaseAssets()]
      : [localSongs(loadEnv(mode, __dirname, 'MUNIPLAY_').MUNIPLAY_SONGS_DIR)],
  resolve: {
    alias: [
      { find: /^@muniplay\/core\/(.*)$/, replacement: resolve(__dirname, '../../packages/core/src/$1') },
      { find: '@muniplay/core', replacement: resolve(__dirname, '../../packages/core/src/index.ts') },
      { find: /^@muniplay\/renderer\/(.*)$/, replacement: resolve(__dirname, '../../packages/renderer/src/$1') },
      { find: '@muniplay/renderer', replacement: resolve(__dirname, '../../packages/renderer/src/index.ts') },
      { find: /^@muniplay\/overview\/(.*)$/, replacement: resolve(__dirname, '../../packages/overview/src/$1') },
      { find: '@muniplay/overview', replacement: resolve(__dirname, '../../packages/overview/src/index.ts') },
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
    target: 'chrome99',
    cssTarget: 'chrome99',
    outDir: mode === 'engine' ? 'dist-engine' : mode === 'release' ? 'dist-release' : 'dist',
  },
}));
