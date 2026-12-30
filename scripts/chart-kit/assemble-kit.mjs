#!/usr/bin/env node
/**
 * Assembles everything a site needs to show charts: the SDK build, the smallest set of game art and sounds,
 * the sealed charts, the public catalogue, the demo and a reference server.
 *
 *   node scripts/chart-kit/assemble-kit.mjs --index <index.json> --assets <game-assets> --out <dir> [--music <dir>] [--music-map <json>]
 *
 * Run scripts/build-chart-kit.mjs into <out>/charts first.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { publicCatalog } from './catalog.mjs';
import { LOCK_NAME, atomicOutput, lockOutput } from './kit-io.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(HERE, '../..');
const STAGE = '024901';
const BLACK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgYGAAAAAEAAHI6uv5AAAAAElFTkSuQmCC', 'base64');

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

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
  for (const layer of (await read(ribbons.metadata)).layers) files.add(layer.file);
  for (const sheet of Object.values((await read(flipbooks.metadata)).sheets)) files.add(sheet.file);
  files.add((await read(fxSprites.metadata)).image || fxSprites.image);
  files.add((await read(arcadeGlyphs.metadata)).image || arcadeGlyphs.image);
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
  // The field wall normally ends behind the HUD. Without one it would show as a grey block, so it gets the colour of the field.
  for (const wall of Object.values(fieldWalls)) {
    await mkdir(dirname(join(out, wall.file)), { recursive: true });
    await writeFile(join(out, wall.file), BLACK_PNG);
  }
  await mkdir(dirname(join(out, seManifest)), { recursive: true });
  await writeFile(join(out, seManifest), JSON.stringify({ files: kept }));
  await writeFile(join(out, 'manifest.json'), JSON.stringify({
    schemaVersion: manifest.schemaVersion, format: manifest.format, atlases, ribbons, flipbooks, fxSprites, arcadeGlyphs, uvcCurves,
    fieldWalls, seManifest, stages: { [STAGE]: stage },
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
  execFileSync(process.execPath, [tsc, ...compile, ...['chart', 'overview', 'player'].map((name) => join(HERE, 'sdk', `${name}.ts`))], { cwd: REPO, stdio: 'inherit' });
  for (const name of ['chart', 'overview', 'player']) {
    const text = await readFile(join(temporary, `${name}.d.ts`), 'utf8');
    await writeFile(join(out, `${name}.d.ts`), text.replace(/(['"])@muniplay\/(\w+)\1/g, '$1./packages/$2/index.js$1'));
  }
  await rm(temporary, { recursive: true });
}

async function readOptions() {
  const { values } = parseArgs({ options: {
    index: { type: 'string' }, assets: { type: 'string' }, out: { type: 'string' }, music: { type: 'string' }, 'music-map': { type: 'string' },
  } });
  const { index, assets, out, music } = values;
  if (!index || !assets || !out) throw new Error('Usage: assemble-kit.mjs --index <json> --assets <dir> --out <dir> [--music <dir>] [--music-map <json>]');
  return { index, assets, music, kit: resolve(out), musicMap: values['music-map'] };
}

async function assemble({ index, assets, music, kit, musicMap }) {
  const packed = await readJson(join(kit, 'charts/manifest.json'));
  // Everything is finished aside first. A failed run leaves the previous kit as it was.
  const next = join(kit, '.next');
  await rm(next, { recursive: true, force: true });
  const vite = join(REPO, 'node_modules/vite/bin/vite.js');
  const build = (dir, ...extra) => execFileSync(process.execPath,
    [vite, 'build', '-c', join(HERE, 'vite.config.mjs'), '--outDir', join(next, dir), '--logLevel', 'warn', ...extra], { cwd: REPO, stdio: 'inherit' });
  build('sdk');
  build('server', '--mode', 'server');
  await copyTypes(join(next, 'sdk/types'));
  await copyAssets(assets, join(next, 'assets'));
  await cp(join(HERE, 'demo'), join(next, 'demo'), { recursive: true });
  for (const file of ['serve.mjs', 'keys.mjs']) await copyFile(join(HERE, file), join(next, 'server', file));
  await copyFile(join(REPO, 'docs/CHART_KIT.md'), join(next, 'README.md'));

  const available = music ? new Set((await readdir(music)).filter((name) => name.endsWith('.mp3')).map((name) => name.slice(0, -4))) : new Set();
  const map = musicMap ? await readJson(musicMap) : {};
  const catalog = publicCatalog(await readJson(index), {
    published: new Set(packed.map(({ id, revision }) => `${id}/${revision}`)),
    musicOf: (id) => [map[id], id].find((name) => available.has(name)) ?? null,
  });
  await writeFile(join(next, 'catalog.json'), JSON.stringify(catalog));

  // VERSION.json goes first and comes back last: a kit without it is incomplete.
  await rm(join(kit, 'VERSION.json'), { force: true });
  for (const name of await readdir(next)) {
    await rm(join(kit, name), { recursive: true, force: true });
    await rename(join(next, name), join(kit, name));
  }
  await rm(next, { recursive: true });

  const files = {};
  const sizes = {};
  for (const file of await listFiles(kit)) {
    if (file === LOCK_NAME) continue;
    const { size } = await stat(join(kit, file));
    const part = file.includes('/') ? file.slice(0, file.indexOf('/')) : file;
    sizes[part] = (sizes[part] ?? 0) + size;
    // Sealed charts carry their hashes in charts/manifest.json.
    if (!file.endsWith('.mck')) files[file] = createHash('sha256').update(await readFile(join(kit, file))).digest('hex');
  }
  const { version } = await readJson(join(REPO, 'package.json'));
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  const summary = { version, commit, songs: catalog.songs.length, charts: packed.length, sizes, files };
  await atomicOutput(kit, 'VERSION.json', (handle) => handle.writeFile(`${JSON.stringify(summary, null, 2)}\n`));
  console.log(JSON.stringify({ songs: catalog.songs.length, revisions: packed.length, sizes }));
}

const options = await readOptions();
const unlock = await lockOutput(options.kit);
try {
  await assemble(options);
} finally {
  await unlock();
}
