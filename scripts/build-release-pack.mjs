import {
  copyFile, lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_SOURCE = fileURLToPath(new URL('../apps/studio/public/game-assets/', import.meta.url));
const STAGE_ID = '024901';
const CHARACTER_ID = '000000';
const NAMEPLATE_ID = '00000001';
const TROPHY_ID = '000000';
const VOICE_ID = '0001';

// Extracted pack paths. Source provenance (e.g. data/dds/*.dds) is not a runtime dependency.
const PACK_PATH = /^(?:atlases|audio|catalog|charts|fieldwall|hud|songs|stages)\/[^\r\n]+\.(?:png|jpe?g|webp|json|c2s|wav|mp3|ogg|bin)$/i;
const ROOT_FILES = new Set(['gauges.json', 'skills.json', 'uvc-curves.json']);

function references(value, files = new Set()) {
  if (typeof value === 'string') {
    if (PACK_PATH.test(value) || ROOT_FILES.has(value)) files.add(value);
  } else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) references(entry, files);
  }
  return files;
}

function within(parent, child) {
  const rel = relative(parent, child);
  return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

function required(value, label) {
  if (!value) throw new Error(`Missing ${label}`);
  return value;
}

function findEntry(items, id, label) {
  return required(items.find((entry) => entry.id === id), `${label} ${id}`);
}

function serialize(json) {
  return JSON.stringify(json, null, 2) + '\n';
}

async function listFiles(root, dir = '') {
  const files = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(root, path));
    else if (entry.isFile()) files.push(path);
    else throw new Error(`Unexpected entry in release pack: ${path}`);
  }
  return files;
}

export async function buildReleasePack({ source = DEFAULT_SOURCE, out, songs = [] }) {
  const root = await realpath(source);
  const output = resolve(required(out, '--out'));
  for (const id of songs) {
    if (!/^\d{4,}$/.test(id)) throw new Error(`Invalid song ID: ${id}`);
  }
  const outputParent = await realpath(dirname(output));
  const canonicalOutput = join(outputParent, basename(output));
  if (within(root, canonicalOutput) || within(canonicalOutput, root)) {
    throw new Error('Source and output must be separate directories');
  }
  const sourceFile = async (path) => {
    if (typeof path !== 'string' || isAbsolute(path) || path.includes('\\') ||
        normalize(path).split(sep).join('/') !== path || !within(root, resolve(root, path))) {
      throw new Error(`Invalid pack path: ${path}`);
    }
    const file = join(root, path);
    const info = await lstat(file).catch((error) => {
      if (error.code === 'ENOENT') throw new Error(`Missing referenced asset: ${path}`);
      throw error;
    });
    if (!info.isFile() || !within(root, await realpath(file))) {
      throw new Error(`Invalid source asset: ${path}`);
    }
    return { file, bytes: info.size };
  };
  const readJson = async (path) => JSON.parse(await readFile((await sourceFile(path)).file, 'utf8'));

  const manifest = await readJson('manifest.json');
  const stage = required(manifest.stages?.[STAGE_ID], `stage ${STAGE_ID}`);
  manifest.stages = { [STAGE_ID]: stage };
  manifest.fallbackStageId = STAGE_ID;

  const generated = new Map();
  async function trimCatalog(key, collection, select) {
    const ref = required(manifest.catalog?.[key], `catalog.${key}`);
    const json = await readJson(ref.file);
    const chosen = select(json[collection], json);
    json[collection] = chosen;
    ref.count = json.count = chosen.length;
    generated.set(ref.file, json);
    return chosen;
  }

  await trimCatalog('stages', 'stages', (stages) => [
    required(stages.find((entry) => entry.stageId === STAGE_ID), `catalog stage ${STAGE_ID}`),
  ]);
  const [character] = await trimCatalog('characters', 'characters', (characters, json) => {
    const penguin = findEntry(characters, CHARACTER_ID, 'character');
    json.imageCount = 1;
    return [{ ...penguin, addImages: [] }];
  });
  const penguinImage = required(character.defaultImageId, 'default penguin image');
  const penguinImages = Object.fromEntries(
    ['art', 'bust', 'icon'].map((kind) => [kind, `catalog/chara/${penguinImage}_${kind}.png`]),
  );
  const avatar = await trimCatalog('avatars', 'items', (items) => {
    const defaults = new Map();
    for (const item of items) {
      if (item.defaultHave && !defaults.has(item.category)) defaults.set(item.category, item);
    }
    return [...defaults.values()];
  });
  const [nameplate] = await trimCatalog('nameplates', 'items', (items) => [
    findEntry(items, NAMEPLATE_ID, 'nameplate'),
  ]);
  await trimCatalog('trophies', 'items', (items, json) => {
    const trophy = findEntry(items, TROPHY_ID, 'trophy');
    json.bases = (json.bases ?? []).filter(({ rareType }) => rareType === trophy.rareType);
    return [trophy];
  });
  const [voice] = await trimCatalog('voices', 'items', (items) => [findEntry(items, VOICE_ID, 'voice')]);
  const voiceManifest = await readJson(manifest.voiceManifest);
  generated.set(manifest.voiceManifest, {
    files: { [voice.cue]: required(voiceManifest.files?.[voice.cue], 'default voice preview') },
    lines: { [voice.cue]: required(voiceManifest.lines?.[voice.cue], 'default voice result lines') },
  });

  // Older extracted packs may also carry the generic non-TAP Critical sample.
  // Current cue routing uses the separate long-note/FLICK cues.
  const nonTapCritical = 'audio/se/se_touch_nontap_jcritical.audio.json';
  if ((await stat(join(root, nonTapCritical), { throwIfNoEntry: false }))?.isFile()) {
    const se = await readJson(manifest.seManifest);
    generated.set(manifest.seManifest, { ...se, auxiliarySamples: [nonTapCritical] });
  }

  const hud = await readJson(manifest.hud.metadata);
  const alignedTextures = {
    nameplate: nameplate.image,
    chara_bust: penguinImages.bust,
    chara_icon: penguinImages.icon,
    avatar_wear: avatar.find((item) => item.category === 1)?.texture,
    avatar_head: avatar.find((item) => item.category === 2)?.texture,
    avatar_skin: avatar.find((item) => item.category === 4)?.texture,
  };
  for (const key of new Set([...Object.keys(manifest.hud.textures), ...Object.keys(hud.textures)])) {
    if (key === 'team_emblem' || (key.startsWith('chara_') &&
        !['chara_base', 'chara_main', 'chara_mask', 'chara_bust', 'chara_icon'].includes(key) &&
        /^chara_(?:mate_)?(?:main|mask|bust|icon|art)$/.test(key))) {
      delete manifest.hud.textures[key];
      delete hud.textures[key];
    } else if (alignedTextures[key]) {
      manifest.hud.textures[key] = alignedTextures[key];
      if (hud.textures[key]) hud.textures[key].file = alignedTextures[key];
    }
  }
  generated.set(manifest.hud.metadata, hud);

  const selectedIds = new Set(songs);
  const songRef = required(manifest.catalog?.songs, 'catalog.songs');
  const charts = await readJson(songRef.file);
  const selectedSongs = [];
  const officialCharts = [];
  for (const song of charts.songs) {
    if (!selectedIds.delete(song.musicId)) continue;
    const conventionalBgm = `charts/${song.musicId}/bgm.audio.json`;
    const bgmFile = song.bgmFile || ((await stat(join(root, conventionalBgm), { throwIfNoEntry: false }))?.isFile() ? conventionalBgm : null);
    if (!song.difficulties.length) throw new Error(`Song has no charts: ${song.musicId}`);
    if (bgmFile) await sourceFile(bgmFile);
    const selected = { ...song, bgmFile, stageId: STAGE_ID, stageName: stage.name };
    const metadata = `charts/${song.musicId}/meta.json`;
    selectedSongs.push(selected);
    generated.set(metadata, selected);
    officialCharts.push({
      musicId: song.musicId, title: song.title, artist: song.artist, stageId: STAGE_ID,
      jacket: song.jacket, bgmFile, metadata, difficultyCount: song.difficulties.length,
    });
  }
  if (selectedIds.size) throw new Error(`Unknown song ID: ${[...selectedIds].join(', ')}`);
  songRef.count = charts.count = selectedSongs.length;
  charts.songs = selectedSongs;
  generated.set(songRef.file, charts);
  manifest.officialCharts = officialCharts;
  manifest.audioSongs = { decoded: selectedSongs.filter((song) => song.bgmFile).length, scope: 'release' };
  generated.set('manifest.json', manifest);

  // Walk from the output manifests, following runtime paths in each referenced JSON.
  // The character catalog stores an image ID, so seed its three conventional paths explicitly.
  const pending = ['manifest.json', ...Object.values(penguinImages)];
  const planned = new Map();
  for (const path of pending) {
    if (planned.has(path)) continue;
    if (!within(output, resolve(output, path))) throw new Error(`Invalid output path: ${path}`);
    if (generated.has(path)) {
      const json = generated.get(path);
      const contents = path === manifest.hud.metadata ? JSON.stringify(json) + '\n' : serialize(json);
      planned.set(path, { contents, bytes: Buffer.byteLength(contents) });
      pending.push(...references(json));
    } else {
      const info = await sourceFile(path);
      planned.set(path, info);
      if (path.endsWith('.json') && !path.endsWith('.audio.json') && path !== stage.scene?.bin) {
        pending.push(...references(await readJson(path)));
      }
    }
  }

  await mkdir(output); // Refuse an existing destination, so extra files cannot survive a rerun.
  try {
    const files = [...planned].sort(([a], [b]) => a.localeCompare(b)).map(([path, info]) => ({
      path, bytes: info.bytes,
    }));
    for (const { path } of files) {
      const target = join(output, path);
      await mkdir(dirname(target), { recursive: true });
      const info = planned.get(path);
      if (info.file) await copyFile(info.file, target);
      else await writeFile(target, info.contents);
      if ((await stat(target)).size !== info.bytes) throw new Error(`Size mismatch: ${path}`);
    }
    const actual = await listFiles(output);
    if (actual.length !== files.length || actual.some((path) => !planned.has(path))) {
      throw new Error('Unexpected files in release pack');
    }
    const totalBytes = files.reduce((sum, { bytes }) => sum + bytes, 0);
    const report = { stageId: STAGE_ID, songs: selectedSongs.map(({ musicId }) => musicId), totalBytes, files };
    await writeFile(join(output, 'release-files.json'), serialize(report));
    return report;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { values } = parseArgs({ options: {
      source: { type: 'string' }, out: { type: 'string' }, songs: { type: 'string' },
    } });
    const songs = values.songs?.split(',').map((id) => id.trim()) ?? [];
    const report = await buildReleasePack({ source: values.source, out: values.out, songs });
    console.log(`${report.files.length} assets, ${report.totalBytes} bytes. File list: ${join(values.out, 'release-files.json')}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
