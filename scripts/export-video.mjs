#!/usr/bin/env node
/** Renders a chart, or a part of it, to a video file in a headless browser. See docs/VIDEO_EXPORT.md. */
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const USAGE = `Usage: node scripts/export-video.mjs --chart <file.c2s|.sus|.ugc> --out <file.mp4|.webm>
  --music <file>         song audio
  --assets <dir>         game asset folder with manifest.json
  --jacket <file>        jacket for the arcade HUD
  --from <s>, --to <s>   part of the song in seconds (default: the whole song)
  --size <w>x<h>         default 1920x1080
  --fps <n>              default 60
  --bitrate <bits/s>     video bitrate
  --settings <json>      file or JSON text: { "player": {…}, "song": {…}, "judgeRanges": {…} }
  --browser <path>       Chrome or Chromium to use (default: the installed Chrome)
  --gpu                  render on the GPU instead of in software
  --angle <backend>      graphics API with --gpu: d3d11, vulkan, metal or gl (default: the browser's choice)`;

const number = (name, value) => {
  if (value === undefined) return undefined;
  const result = Number(value);
  if (!value.trim() || !Number.isFinite(result)) throw new Error(`--${name} must be a number.`);
  return result;
};
const milliseconds = (name, value) => value === undefined ? undefined : number(name, value) * 1000;

async function readOptions() {
  const text = { type: 'string' };
  const { values } = parseArgs({ options: {
    chart: text, out: text, music: text, assets: text, jacket: text, from: text, to: text, size: text, fps: text,
    bitrate: text, settings: text, browser: text, angle: text, gpu: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help || !values.chart || !values.out) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  if (values.angle && !values.gpu) throw new Error('--angle needs --gpu.');
  const format = extname(values.out).slice(1).toLowerCase();
  if (format !== 'mp4' && format !== 'webm') throw new Error('--out must end in .mp4 or .webm.');
  const size = /^(\d+)x(\d+)$/.exec(values.size ?? '1920x1080');
  if (!size) throw new Error('--size must look like 1920x1080.');
  const { settings = '{}' } = values;
  const { player, song, judgeRanges, ...unknown } = JSON.parse(settings.trim().startsWith('{') ? settings : await readFile(settings, 'utf8'));
  if (Object.keys(unknown).length) throw new Error(`Unknown settings: ${Object.keys(unknown).join(', ')}`);
  const files = { chart: values.chart, music: values.music, assets: values.assets && join(values.assets, 'manifest.json'), jacket: values.jacket };
  for (const [name, file] of Object.entries(files)) {
    if (file && !(await stat(file).catch(() => null))?.isFile()) throw new Error(`--${name}: ${file} does not exist.`);
  }
  return {
    values,
    job: {
      chartName: basename(values.chart), music: !!values.music, assets: !!values.assets, jacket: !!values.jacket,
      startMs: milliseconds('from', values.from), endMs: milliseconds('to', values.to),
      width: Number(size[1]), height: Number(size[2]), fps: number('fps', values.fps),
      videoBitrate: number('bitrate', values.bitrate), format, player, song, judgeRanges,
    },
  };
}

/** Serves the input files to the page and takes the video back. */
function files({ chart, music, assets, jacket }, partial) {
  const root = assets && resolve(assets);
  const inputs = { '/input/chart': chart, '/input/music': music, '/input/jacket': jacket };
  return async (request, response, next) => {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    try {
      if (path === '/output' && request.method === 'POST') {
        await pipeline(request, createWriteStream(partial));
        return void response.end();
      }
      if (!path.startsWith('/input/')) return void next();
      let file = inputs[path];
      if (root && path.startsWith('/input/assets/')) {
        file = resolve(root, path.slice('/input/assets/'.length));
        if (!file.startsWith(root + sep)) file = undefined;
      }
      if (!file || !(await stat(file).catch(() => null))?.isFile()) return void response.writeHead(404).end();
      await pipeline(createReadStream(file), response);
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    }
  };
}

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

async function main() {
  const { values, job } = await readOptions();
  const out = resolve(values.out);
  const partial = `${out}.part`;
  const server = await createServer({
    configFile: false,
    root: at('export-video'),
    logLevel: 'error',
    cacheDir: at('../node_modules/.vite-export-video'),
    plugins: [{ name: 'export-files', configureServer: (vite) => void vite.middlewares.use(files(values, partial)) }],
    resolve: { alias: [
      { find: '@muniplay/player/video-export', replacement: at('../packages/player/src/video-export.ts') },
      ...['core', 'renderer', 'player'].map((name) => ({ find: `@muniplay/${name}`, replacement: at(`../packages/${name}/src/index.ts`) })),
    ] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, fs: { allow: [at('..')] } },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      ...(values.browser ? { executablePath: values.browser } : { channel: 'chrome' }),
      args: ['--ignore-gpu-blocklist', ...(values.gpu ? ['--enable-gpu', ...(values.angle ? [`--use-angle=${values.angle}`] : [])] : ['--use-gl=angle', '--use-angle=swiftshader'])],
    });
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error(error.message));
    await page.exposeFunction('reportProgress', (progress) => {
      if (process.stderr.isTTY) process.stderr.write(`\r${Math.round(progress * 100)}%${progress === 1 ? '\n' : ''}`);
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await page.waitForFunction(() => 'runExport' in window);
    const result = await page.evaluate((options) => window.runExport(options), job);
    await rename(partial, out);
    console.log(JSON.stringify({ file: out, ...result }));
  } finally {
    await browser?.close();
    await server.close();
    await rm(partial, { force: true });
  }
}

main().catch((error) => {
  // Playwright puts its own prefix before an error of the page and the page's stack after it.
  console.error(error.message.split('\n    at ')[0].replace(/^page\.evaluate: (?:\w*Error: )?/, ''));
  process.exitCode = 1;
});
