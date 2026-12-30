import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const webp = ['-frames:v', '1', '-c:v', 'libwebp', '-compression_level', '4'];
const lossy = (quality) => [...webp, '-quality', String(quality)];
const lossless = [...webp, '-lossless', '1', '-quality', '80'];
// libwebp through FFmpeg has no exact mode. Alpha 1 preserves the RGB under the original
// transparent texels for straight-alpha linear/mipmap sampling. Round RGB by at most 4
// levels before lossless encoding to keep sharp edges without chroma subsampling.
const rgb = 'clip(round(val/8)*8,0,255)';
const sharpAtlas = ['-vf', `lutrgb=r='${rgb}':g='${rgb}':b='${rgb}':a='max(val,1)'`, ...lossless];
const straightAlpha = ['-vf', "lutrgb=a='max(val,1)'", ...lossless];
// The chart picture bakes every note at 18 pixels of height or less, so half the atlas size is plenty.
const pictureAtlas = (width, height) => ['-vf',
  `premultiply=inplace=1,scale=${width}:${height}:flags=area,unpremultiply=inplace=1,lutrgb=a='clip(round(val/8)*8,0,255)'`, ...lossy(88)];
const PICTURE_NOTES = /^ntt_(?:tap|extap|flick|hold|slide|dmg|ahact|ahtapend|air)/;
const PICTURE_MESHES = /^ntt_air(?:up|dw|lad$)/;
const mp3 = ['-c:a', 'libmp3lame', '-b:a', '192k', '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '1', '-f', 'mp3'];

function flacInfo(bytes) {
  // Native FLAC starts with the STREAMINFO block.
  if (bytes.toString('ascii', 0, 4) !== 'fLaC' || (bytes[4] & 127) !== 0 || bytes.length < 42) {
    throw new Error('Expected native FLAC with a STREAMINFO block');
  }
  const info = bytes.readBigUInt64BE(18);
  return {
    sourceSampleRate: Number(info >> 44n),
    channels: Number((info >> 41n) & 7n) + 1,
    originalSampleCount: Number(info & ((1n << 36n) - 1n)),
  };
}

function mp3Padding(bytes, rate, channels) {
  // FFmpeg writes an Info/Xing frame without ID3. The LAME tag follows its optional fields.
  const version = (bytes[1] >> 3) & 3;
  const mono = (bytes[3] >> 6) === 3;
  const frameRate = [44100, 48000, 32000][(bytes[2] >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const sideInfoSize = version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const xing = 4 + sideInfoSize + ((bytes[1] & 1) === 0 ? 2 : 0);
  if (bytes[0] !== 255 || frameRate !== rate || (mono ? 1 : 2) !== channels ||
      !['Info', 'Xing'].includes(bytes.toString('ascii', xing, xing + 4))) {
    throw new Error('MP3 encoder did not preserve the sample format or write gapless metadata');
  }
  const flags = bytes.readUInt32BE(xing + 4);
  const tag = xing + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  const padding = bytes.readUIntBE(tag + 21, 3);
  // The synthesis filter adds 529 samples to the encoder delay and consumes that much end padding.
  return { encoderDelaySamples: (padding >> 12) + 529, encoderPaddingSamples: Math.max(0, (padding & 4095) - 529) };
}

function loopFilter(cue, rate, samples) {
  const start = Math.round((cue.loopStartSec ?? 0) * rate);
  const end = Math.round((cue.loopEndSec ?? samples / rate) * rate);
  // Give the encoder the matching continuation after the loop end. A cue whose loop starts later begins from silence.
  const padding = Math.min(1824, end - start);
  if (start < 0 || end > samples || !Number.isSafeInteger(padding) || padding <= 0) {
    throw new Error('Invalid loop points for an SE cue');
  }
  const filter = 'asplit=3[pre][body][post];' +
    `[pre]atrim=start_sample=${end - padding}:end_sample=${end},asetpts=PTS-STARTPTS${start ? ',volume=0' : ''}[a];` +
    `[post]atrim=start_sample=${start}:end_sample=${start + padding},asetpts=PTS-STARTPTS[b];` +
    '[a][body][b]concat=n=3:v=0:a=1';
  return { padding, filter };
}

/** Compacts a private copy of the preview assets before the kit is published. */
export async function compactAssets(root, { ffmpeg, cache }) {
  const { stdout: encoderVersion } = await run(ffmpeg, ['-version']);
  const readJson = async (file) => JSON.parse(await readFile(join(root, file), 'utf8'));
  const writeJson = (file, value) => writeFile(join(root, file), JSON.stringify(value));
  if (cache) await mkdir(cache, { recursive: true });

  async function encode(file, output, args, source = null, inspect = null) {
    const key = cache && createHash('sha256')
      .update(JSON.stringify([encoderVersion, args]))
      .update(source ?? await readFile(join(root, file))).digest('hex');
    const entry = key && join(cache, key);
    const destination = join(root, output);
    async function restore() {
      await copyFile(join(entry, 'asset'), destination);
      return inspect ? inspect(await readFile(destination)) : undefined;
    }
    if (entry) {
      try {
        return await restore();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }

    const temporary = await mkdtemp(join(cache ?? root, '.encode-'));
    try {
      const asset = join(temporary, 'asset');
      await run(ffmpeg, ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1',
        '-i', join(root, file), ...args, asset]);
      const result = inspect ? inspect(await readFile(asset)) : undefined;
      await copyFile(asset, destination);
      if (entry) {
        try {
          await rename(temporary, entry);
        } catch (error) {
          if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY') throw error;
        }
      }
      return result;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  const manifest = await readJson('manifest.json');
  const metadata = new Map([['manifest.json', manifest]]);
  const load = async (file) => {
    if (!metadata.has(file)) metadata.set(file, await readJson(file));
    return metadata.get(file);
  };
  const images = new Map();
  const image = (file, args) => { if (file?.endsWith('.png')) images.set(file, args); };
  const notes = await load(manifest.atlases.notes.metadata);
  const glyphs = await load(manifest.arcadeGlyphs.metadata);
  const fx = await load(manifest.fxSprites.metadata);
  const flipbooks = await load(manifest.flipbooks.metadata);
  const ribbons = await load(manifest.ribbons.metadata);
  image(notes.image || manifest.atlases.notes.image, sharpAtlas);
  image(glyphs.image || manifest.arcadeGlyphs.image, sharpAtlas);
  image(fx.image || manifest.fxSprites.image, lossy(88));

  // stepAutoplay/seek only resolve Justice Heaven. spawnHitEffects uses the critical
  // grade, and an avoided Mine uses the Tap effect. Judgement display only changes text.
  for (const name of Object.keys(fx.effects ?? {})) {
    if (name === 'mine' || name === 'flick_attack' || /_(justice|attack)(_|$)/.test(name)) delete fx.effects[name];
  }
  let firstLayer = 0;
  for (const [name, sheet] of Object.entries(flipbooks.sheets)) {
    if (name !== 'tap_jcr' && name !== 'flick_jcr') {
      delete flipbooks.sheets[name];
      await rm(join(root, sheet.file));
      continue;
    }
    if (sheet.firstLayer !== undefined) {
      sheet.firstLayer = firstLayer;
      firstLayer += sheet.height / sheet.width;
    }
    image(sheet.file, lossy(86));
  }
  manifest.flipbooks.sheets = Object.keys(flipbooks.sheets);
  manifest.flipbooks.count = manifest.flipbooks.sheets.length;
  for (const layer of ribbons.layers) image(layer.file, straightAlpha);
  for (const wall of Object.values(manifest.fieldWalls)) image(wall.file, lossy(88));
  for (const stage of Object.values(manifest.stages)) {
    image(stage.backdrop, lossy(90));
    image(stage.field?.deck, lossless);
    image(stage.particles?.image, lossy(88));
    if (stage.metadata) await load(stage.metadata);
    if (stage.scene) {
      const scene = await load(stage.scene.metadata);
      for (const file of [...scene.textures.small, ...scene.textures.large]) image(file, straightAlpha);
      for (const file of scene.textures.images) image(file, lossy(90));
    }
  }

  if (notes.width % 2 || notes.height % 2 || Object.values(notes.rects).some(({ x, y, w, h }) => (x | y | w | h) & 1)) {
    throw new Error('The note atlas does not halve evenly');
  }
  const picture = { image: 'atlases/picture-notes.webp', metadata: 'atlases/picture-notes.json' };
  const pictureSize = { width: notes.width / 2, height: notes.height / 2 };
  await encode(notes.image || manifest.atlases.notes.image, picture.image, [...pictureAtlas(pictureSize.width, pictureSize.height), '-f', 'webp']);
  await writeJson(picture.metadata, {
    image: picture.image, ...pictureSize,
    rects: Object.fromEntries(Object.entries(notes.rects).filter(([name]) => PICTURE_NOTES.test(name))
      .map(([name, { x, y, w, h }]) => [name, { x: x / 2, y: y / 2, w: w / 2, h: h / 2 }])),
    meshes: Object.fromEntries(Object.entries(notes.meshes ?? {}).filter(([name]) => PICTURE_MESHES.test(name))),
  });
  manifest.atlases.picture = picture;

  const renamed = new Map();
  for (const [file, args] of images) {
    const output = file.replace(/\.png$/, '.webp');
    await encode(file, output, [...args, '-f', 'webp']);
    renamed.set(file, output);
    await rm(join(root, file));
  }
  // Keep each standalone image for the chart picture, which fetches only the layers it uses.
  // The preview needs every layer, and can decode the same images from one response.
  ribbons.bundle = 'atlases/ribbons.webp.bin';
  let offset = 0;
  const layers = [];
  for (const layer of ribbons.layers) {
    const bytes = await readFile(join(root, renamed.get(layer.file) ?? layer.file));
    layer.byteRange = [offset, offset + bytes.length];
    offset += bytes.length;
    layers.push(bytes);
  }
  await writeFile(join(root, ribbons.bundle), Buffer.concat(layers));

  const sounds = await load(manifest.seManifest);
  // The autoplay tail cues are also Justice Heaven. hitSeKind only emits a miss
  // or Mine hit for Guilty, and mapSeEventToCueSlot only selects these attacks for Attack.
  const omitted = new Set(['holdattack', 'slideattack', 'flickattack', 'damagehit', 'error']);
  const unusedSounds = new Set();
  for (const [slot, cue] of Object.entries(sounds.files)) {
    if (!omitted.has(slot)) continue;
    unusedSounds.add(cue.file);
    delete sounds.files[slot];
  }
  const converted = new Map();
  for (const cue of Object.values(sounds.files)) {
    let trim = converted.get(cue.file);
    if (!trim) {
      const source = await readFile(join(root, cue.file));
      const { originalSampleCount, sourceSampleRate, channels } = flacInfo(source);
      const loop = /_loop\.audio\.json$/.test(cue.file) ? loopFilter(cue, sourceSampleRate, originalSampleCount) : null;
      const args = [...(loop ? ['-af', loop.filter] : []), ...mp3];
      const padding = await encode(cue.file, cue.file, args, source, (bytes) => mp3Padding(bytes, sourceSampleRate, channels));
      trim = { originalSampleCount, sourceSampleRate, ...padding, ...(loop ? { loopPaddingSamples: loop.padding } : {}) };
      converted.set(cue.file, trim);
    }
    Object.assign(cue, trim);
  }
  for (const file of unusedSounds) if (!converted.has(file)) await rm(join(root, file));

  const rewrite = (value) => {
    if (typeof value === 'string') return renamed.get(value) ?? value;
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)]));
    return value;
  };
  for (const [file, value] of metadata) await writeJson(file, rewrite(value));
}
