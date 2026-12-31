import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

// Produce a separate, immutable overlay. Never copy the full character or song catalog.
const { values: { assets, out } } = parseArgs({ options: { assets: { type: 'string' }, out: { type: 'string' } } });
if (!assets || !out) throw Error('Expected --assets <game-assets> --out <kit>');
const read = async path => JSON.parse(await readFile(join(assets, path), 'utf8'));
const source = await read('manifest.json');
const files = new Map();
const sizes = {};
const overlay = { stages: {}, hud: source.hud, sizes };
async function add(file) {
  if (!file || files.has(file)) return;
  if (!/^(hud|stages\/0000(?:0\d|1[0-2]))\/(?:[\w-]+\/)*[\w.-]+$/.test(file)) throw Error(file);
  files.set(file, await readFile(join(assets, file)));
}
const size = () => Array.from(files.values()).reduce((sum, bytes) => sum + bytes.length, 0);
await add(source.hud.metadata);
for (const path of Object.values(source.hud.textures)) await add(path);
sizes.hud = size();
for (let n = 0; n <= 12; n++) {
  const id = String(n).padStart(6, '0');
  const before = size();
  const { metadata, ...stage } = source.stages[id];
  overlay.stages[id] = stage;
  for (const file of [stage.backdrop, stage.field?.deck, stage.particles?.image, stage.scene.metadata, stage.scene.bin]) await add(file);
  const scene = await read(stage.scene.metadata);
  for (const group of ['small', 'large', 'images']) for (const file of scene.textures[group]) await add(file);
  sizes[id] = size() - before;
}
files.set('manifest.json', Buffer.from(JSON.stringify(overlay)));
const hash = createHash('sha256');
for (const [name, bytes] of files) hash.update(name).update(bytes);
const folder = 'arcade-' + hash.digest('hex').slice(0, 16);
for (const [name, bytes] of files) {
  const path = join(out, 'assets', folder, name);
  await mkdir(dirname(path), { recursive: true });
  const contents = name === 'manifest.json' || name.endsWith('/scene.json')
    ? JSON.stringify(JSON.parse(bytes), (_, value) =>
      typeof value === 'string' && /^(hud|stages)\//.test(value) ? folder + '/' + value : value)
    : bytes;
  await writeFile(path, contents);
}
console.log({ folder, files: files.size, sizes });
