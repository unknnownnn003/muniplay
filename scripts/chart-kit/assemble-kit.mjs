#!/usr/bin/env node
/**
 * Assembles everything a site needs to show charts: the SDK build, the smallest set of game art and sounds,
 * the sealed charts, the public catalogue, the demo and a reference server.
 *
 *   node scripts/chart-kit/assemble-kit.mjs --index <index.json> --assets <game-assets> --out <dir> [--ffmpeg <path>] [--asset-cache <dir>] [--music <dir>] [--music-map <json>]
 *   node scripts/chart-kit/assemble-kit.mjs --sdk-only --out <dir>
 *
 * `--sdk-only` replaces the code of an existing kit, or writes the code alone, and leaves art, charts and catalogue as they are.
 *
 * Run scripts/build-chart-kit.mjs into <out>/charts first.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { CHART_PACK_VERSION, CHART_SEAL_VERSION } from '@muniplay/core';
import { CATALOG_VERSION, publicCatalog } from './catalog.mjs';
import { compactAssets } from './compact-assets.mjs';
import { atomicOutput, lockOutput } from './kit-io.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(HERE, '../..');
const STAGE = '024901';

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const readOptional = (path) => readJson(path).catch((error) => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const run = promisify(execFile);

async function listFiles(root, dir = '') {
  const files = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(root, path));
    else files.push(path);
  }
  return files.sort();
}

/** Autoplay needs the field, the note art and the hit sounds. The arcade HUD, other stages and voices stay out. */
async function copyAssets(source, out) {
  const manifest = await readJson(join(source, 'manifest.json'));
  const files = new Set();
  const read = async (path) => {
    files.add(path);
    return readJson(join(source, path));
  };
  const { atlases, ribbons, flipbooks, fxSprites, arcadeGlyphs, uvcCurves, fieldWalls, seManifest } = manifest;
  const notes = await read(atlases.notes.metadata);
  files.add(notes.image || atlases.notes.image);
  if (atlases.picture) files.add((await read(atlases.picture.metadata)).image);
  const { layers, bundle } = await read(ribbons.metadata);
  if (bundle) files.add(bundle);
  for (const layer of layers) files.add(layer.file);
  for (const sheet of Object.values((await read(flipbooks.metadata)).sheets)) files.add(sheet.file);
  files.add((await read(fxSprites.metadata)).image || fxSprites.image);
  files.add((await read(arcadeGlyphs.metadata)).image || arcadeGlyphs.image);
  for (const wall of Object.values(fieldWalls)) files.add(wall.file);
  await read(uvcCurves.metadata);
  const stage = manifest.stages[STAGE];
  const collect = (value) => {
    if (typeof value === 'string' && value.startsWith(`stages/${STAGE}/`)) files.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(stage);
  if (stage.scene) collect(await read(stage.scene.metadata));
  const sounds = await readJson(join(source, seManifest));
  // Result, skill and menu sounds never play in a preview.
  const kept = Object.fromEntries(Object.entries(sounds.files).filter(([, cue]) => !/se_(?:result|skill|system|trackskip)/.test(cue.file)));
  for (const cue of Object.values(kept)) files.add(cue.file);
  for (const file of files) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await copyFile(join(source, file), join(out, file));
  }
  await mkdir(dirname(join(out, seManifest)), { recursive: true });
  await writeFile(join(out, seManifest), JSON.stringify({ files: kept }));
  await writeFile(join(out, 'manifest.json'), JSON.stringify({
    schemaVersion: manifest.schemaVersion, format: manifest.format, atlases, ribbons, flipbooks, fxSprites, arcadeGlyphs, uvcCurves,
    fieldWalls, hideFieldWallAtLevelZero: true, seManifest, stages: { [STAGE]: stage },
  }));
}

/** Declarations keep the package folders, with the package names rewritten to relative paths. */
async function copyTypes(out) {
  for (const name of ['core', 'renderer', 'overview', 'player']) {
    const dist = join(REPO, 'packages', name, 'dist');
    for (const file of await listFiles(dist)) {
      if (!file.endsWith('.d.ts')) continue;
      const target = join(out, 'packages', name, file);
      const text = (await readFile(join(dist, file), 'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm, '')
        .replace(/(['"])@muniplay\/(\w+)\1/g, (_, quote, other) =>
          `${quote}${relative(dirname(target), join(out, 'packages', other, 'index.js')).replaceAll('\\', '/')}${quote}`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }
  }
  const tsc = join(REPO, 'node_modules/typescript/bin/tsc');
  const temporary = join(out, '.sdk');
  const compile = ['--declaration', '--emitDeclarationOnly', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext',
    '--moduleResolution', 'bundler', '--strict', '--lib', 'ES2022,DOM,DOM.Iterable', '--rootDir', join(HERE, 'sdk'), '--outDir', temporary];
  execFileSync(process.execPath, [tsc, ...compile, ...['styles.d', 'chart', 'overview', 'player', 'viewer'].map((name) => join(HERE, 'sdk', `${name}.ts`))], { cwd: REPO, stdio: 'inherit' });
  for (const name of await readdir(temporary)) {
    const text = await readFile(join(temporary, name), 'utf8');
    await writeFile(join(out, name), text.replace(/(['"])@muniplay\/(\w+)\1/g, '$1./packages/$2/index.js$1'));
  }
  await rm(temporary, { recursive: true });
  // TypeScript looks for declarations beside the module that a page imports.
  for (const name of ['chart', 'overview', 'player', 'viewer']) await writeFile(join(out, '..', `${name}.d.ts`), `export * from './types/${name}.js';\n`);
}

async function readOptions() {
  const { values } = parseArgs({ options: {
    index: { type: 'string' }, assets: { type: 'string' }, out: { type: 'string' }, music: { type: 'string' }, 'music-map': { type: 'string' },
    ffmpeg: { type: 'string' }, 'asset-cache': { type: 'string' }, 'sdk-only': { type: 'boolean' },
  } });
  const { index, assets, out, music } = values;
  if (out && values['sdk-only']) return { kit: resolve(out), sdkOnly: true };
  if (!index || !assets || !out) throw new Error('Usage: assemble-kit.mjs --sdk-only --out <dir>, or --index <json> --assets <dir> --out <dir> [--ffmpeg <path>] [--asset-cache <dir>] [--music <dir>] [--music-map <json>]');
  return { index, assets, music, kit: resolve(out), musicMap: values['music-map'],
    ffmpeg: values.ffmpeg, assetCache: values['asset-cache'] };
}

async function assemble(options) {
  const { kit, sdkOnly } = options;
  const packed = sdkOnly ? null : await readJson(join(kit, 'charts/manifest.json'));
  if (sdkOnly) await checkContent(kit);
  // Everything is finished aside first. A failed run leaves the previous kit as it was.
  const next = join(kit, '.next');
  await rm(next, { recursive: true, force: true });
  const vite = join(REPO, 'node_modules/vite/bin/vite.js');
  const build = (dir, ...extra) => execFileSync(process.execPath,
    [vite, 'build', '-c', join(HERE, 'vite.config.mjs'), '--outDir', join(next, dir), '--logLevel', 'warn', ...extra], { cwd: REPO, stdio: 'inherit' });
  build('sdk');
  build('server', '--mode', 'server');
  await copyTypes(join(next, 'sdk/types'));
  await cp(join(HERE, 'demo'), join(next, 'demo'), { recursive: true });
  for (const file of ['serve.mjs', 'keys.mjs']) await copyFile(join(HERE, file), join(next, 'server', file));
  await copyFile(join(REPO, 'docs/CHART_KIT.md'), join(next, 'README.md'));
  if (!sdkOnly) await assembleContent(next, packed, options);
  const summary = await describe(kit, next);

  // VERSION.json goes first and comes back last: a kit without it is incomplete.
  const old = join(kit, '.previous');
  await rm(old, { recursive: true, force: true });
  await mkdir(old);
  const move = (from, to) => rename(from, to).then(() => true, (error) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const swapped = [];
  try {
    for (const name of ['VERSION.json', ...await readdir(next)]) {
      const existed = await move(join(kit, name), join(old, name));
      swapped.push([name, existed]);
      if (name !== 'VERSION.json') await rename(join(next, name), join(kit, name));
    }
    await atomicOutput(kit, 'VERSION.json', (handle) => handle.writeFile(`${JSON.stringify(summary, null, 2)}\n`));
  } catch (error) {
    for (const [name, existed] of swapped.reverse()) {
      await rm(join(kit, name), { recursive: true, force: true });
      if (existed) await rename(join(old, name), join(kit, name));
    }
    throw error;
  }
  for (const left of [old, next]) {
    await rm(left, { recursive: true }).catch((error) => console.warn(`The kit is complete, but ${left} could not be deleted: ${error.message}`));
  }
  const { songs, charts, sizes } = summary;
  console.log(JSON.stringify({ songs, charts, sizes }));
}

/** New code cannot read the catalogue or the charts of an older format. */
async function checkContent(kit) {
  const catalog = await readOptional(join(kit, 'catalog.json'));
  const charts = await readOptional(join(kit, 'charts/manifest.json'));
  if ((catalog && catalog.version !== CATALOG_VERSION) || charts?.some(({ sealVersion, formatVersion }) => sealVersion !== CHART_SEAL_VERSION || formatVersion !== CHART_PACK_VERSION)) {
    throw new Error('The charts or the catalogue of this kit have an older format. Build the charts again and assemble the whole kit.');
  }
}

/** Counts, sizes and hashes of the kit as it will be once the parts in `next` have replaced theirs. */
async function describe(kit, next) {
  const replaced = new Set(await readdir(next));
  const files = {};
  const sizes = {};
  for (const root of [kit, next]) {
    for (const file of await listFiles(root)) {
      const part = file.split('/')[0];
      if (root === kit && (part.startsWith('.') || part === 'VERSION.json' || replaced.has(part))) continue;
      const { size } = await stat(join(root, file));
      sizes[part] = (sizes[part] ?? 0) + size;
      // Sealed charts carry their hashes in charts/manifest.json.
      if (!file.endsWith('.mck')) files[file] = createHash('sha256').update(await readFile(join(root, file))).digest('hex');
    }
  }
  const catalog = await readOptional(join(replaced.has('catalog.json') ? next : kit, 'catalog.json'));
  const charts = await readOptional(join(kit, 'charts/manifest.json'));
  const { version } = await readJson(join(REPO, 'package.json'));
  const { stdout } = await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO });
  return { version, commit: stdout.trim(), songs: catalog?.songs.length, charts: charts?.length, sizes, files };
}

/** Art, sounds, the search list and the song records. */
async function assembleContent(next, packed, { index, assets, music, musicMap, ffmpeg, assetCache }) {
  await copyAssets(assets, join(next, 'assets'));
  if (ffmpeg) await compactAssets(join(next, 'assets'), { ffmpeg, cache: assetCache });
  else console.log('Assets copied without compression. Pass --ffmpeg to compact them.');
  const available = music ? new Set((await readdir(music)).filter((name) => name.endsWith('.mp3')).map((name) => name.slice(0, -4))) : new Set();
  const map = Object.fromEntries(Object.entries(musicMap ? await readJson(musicMap) : {}).map(([id, name]) => [id, String(name)]));
  const wrong = Object.values(map).find((name) => !/^\d{4,}$/.test(name));
  if (wrong !== undefined) throw new Error(`Music file names are numbers of four digits or more, not ${wrong}`);
  const { catalog, details } = publicCatalog(await readJson(index), {
    published: new Set(packed.map(({ id, revision }) => JSON.stringify([id, revision]))),
    musicOf: (id) => [map[id], id].find((name) => available.has(name)) ?? null,
  });
  await writeFile(join(next, 'catalog.json'), JSON.stringify(catalog));
  await mkdir(join(next, 'songs'));
  for (const song of details) await writeFile(join(next, 'songs', `${song.id}.json`), JSON.stringify(song));
}

const options = await readOptions();
const unlock = await lockOutput(options.kit);
try {
  await assemble(options);
} finally {
  await unlock();
}
