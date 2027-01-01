import { EffectSlots } from '../geometry/effect-slots.js';
import type { ExTapDirection } from '@muniplay/core';
import type {
  EffectEmitterData,
  EffectLeafData,
  FlipbookSheetMeta,
  FxSpritesMetadata,
  StageParticlesData,
} from '../types.js';

/** x, y, z, u, v, atlas rect (u0, v0, u1, v1), r, g, b per vertex. */
export const EFFECT_VERTEX_FLOATS = 12;
/** Matrix 3x4, uv offset, colour per frame of a baked leaf. */
const RECORD_FLOATS = 17;
const LEAF_VERTEX_FLOATS = 5;
// Separate FIFO lists (0x190f078, stride 12). Keep auxiliary effects outside the Bomb list.
const BOMB = 0;
const CHARA = 1;
const CHARA_BG = 2;
const MINE = 3;
const AIR_RING = 4;
const SONIC_BOOM = 5;
const STARTS = [0, 24, 40, 44, 92, 108] as const;
const LIMITS = [24, 16, 4, 48, 16, 16] as const;
const MAX_EFFECTS = STARTS[SONIC_BOOM] + LIMITS[SONIC_BOOM];
const MAX_FLIPBOOKS = 24;
const AIR_BOMB_WIDTHS = [1, 2, 3, 4, 6, 8, 16] as const;
/** X scale of `chu_ef_airhold_section_XX` by note width. */
const AIR_SECTION_SCALES = [
  1, 1, 1, 1, Math.fround(5 / 6), 1, 0.875, 1, 0.5625, 0.625, 0.6875, 0.75, 0.8125, 0.875, 0.9375, 1,
] as const;

function airWidthBucket(width: number): number {
  let bucket = 0;
  while (bucket < AIR_BOMB_WIDTHS.length - 1 && AIR_BOMB_WIDTHS[bucket] < width) bucket++;
  return bucket;
}

/** x, y, z, world size, layer, column, row, mirrored */
export const FLIPBOOK_INSTANCE_FLOATS = 8;
export const FLIPBOOK_CAPACITY = MAX_FLIPBOOKS;

export const EffectLayer = { BACK: 0, FRONT: 1 } as const;

interface EffectEmitter extends Omit<EffectEmitterData, 'speed'> {
  /** Integral of the speed curve after n frames. */
  readonly travel: Float32Array;
  readonly total: number;
}

interface EffectLeaf {
  readonly rect: readonly [number, number, number, number];
  readonly start: number;
  readonly frames: number;
  readonly records: Float32Array;
  readonly verts: Float32Array;
  /** Premultiplied r, g, b per vertex, or null when all are white. */
  readonly colors: Float32Array | null;
  readonly indices: Uint16Array;
  readonly emitter: EffectEmitter | null;
}

export interface CompiledEffect {
  readonly pool?: number;
  readonly frames: number;
  readonly variants: readonly (readonly EffectLeaf[])[];
}

function sampleCurve(keys: readonly (readonly number[])[], channel: number, t: number): number {
  if (t <= keys[0][0]) return keys[0][channel];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t < b[0]) return a[channel] + ((b[channel] - a[channel]) * (t - a[0])) / (b[0] - a[0]);
  }
  return keys[keys.length - 1][channel];
}

function particleColor(keys: readonly (readonly number[])[], channel: number, age: number, mix: number): number {
  const first = sampleCurve(keys, 1 + channel, age);
  return first + (sampleCurve(keys, 5 + channel, age) - first) * mix;
}

let rng = 1;

function random(): number {
  rng ^= rng << 13;
  rng ^= rng >>> 17;
  rng ^= rng << 5;
  return (rng >>> 0) / 4294967296;
}

function range(a: number, b: number): number {
  return a + (b - a) * random();
}

/** x, y, z, half width, half height, rotation, r, g, b, a, sheet column, sheet row of the particle evaluated last. */
const particle = new Float64Array(12);

/**
 * Evaluates particle `p` of an emitter at `age` frames into `particle`. `o` is the record of the
 * emitter's transform. A pure function of its arguments, so pausing and frame stepping are exact.
 */
function evalParticle(e: EffectEmitter, r: Float32Array, o: number, seed: number, p: number, age: number): void {
  const out = particle;
  rng = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(p + 1, 0x85ebca6b) || 1;
  random();
  random();

  let px = 0;
  let py = 0;
  let pz = 0;
  if (e.shape === 2) {
    px = (random() - 0.5) * e.extent[0];
    py = (random() - 0.5) * e.extent[1];
    pz = (random() - 0.5) * e.extent[2];
  } else if (e.shape === 3) {
    const angle = random() * Math.PI * 2;
    const radius = range(e.extent[0], e.extent[1]);
    px = Math.cos(angle) * radius;
    pz = Math.sin(angle) * radius;
  } else {
    const angle = random() * Math.PI * 2;
    const cos = random() * 2 - 1;
    const sin = Math.sqrt(1 - cos * cos);
    const radius = Math.cbrt(random()) * e.extent[0];
    px = Math.cos(angle) * sin * radius;
    py = (e.shape === 1 ? Math.abs(cos) : cos) * radius;
    pz = Math.sin(angle) * sin * radius;
  }

  const travel = e.travel[Math.min(Math.floor(age), e.travel.length - 1)];
  for (let i = 0; i < e.velocity.length; i++) {
    const v = e.velocity[i];
    const k = v[6] === 1 ? travel * age * 0.5 : travel;
    px += range(v[0], v[3]) * k;
    py += range(v[1], v[4]) * k;
    pz += range(v[2], v[5]) * k;
  }
  for (let i = 0; i < e.drift.length; i++) {
    const v = e.drift[i];
    px += range(v[0], v[3]) * age;
    py += range(v[1], v[4]) * age;
    pz += range(v[2], v[5]) * age;
  }

  out[0] = r[o] * px + r[o + 1] * py + r[o + 2] * pz + r[o + 3];
  out[1] = r[o + 4] * px + r[o + 5] * py + r[o + 6] * pz + r[o + 7];
  out[2] = r[o + 8] * px + r[o + 9] * py + r[o + 10] * pz + r[o + 11];

  const width = range(e.size[0], e.size[1]);
  const height = e.height ? range(e.height[0], e.height[1]) : width;
  out[3] = width * 0.5 * (e.sizes.length > 0 ? sampleCurve(e.sizes, 1, age) : 1);
  out[4] = height * 0.5 * (e.sizes.length > 0 ? sampleCurve(e.sizes, 2, age) : 1);
  out[5] = range(e.rotation[0], e.rotation[1]) + range(e.rotation[2], e.rotation[3]) * age;

  const mix = random();
  for (let c = 0; c < 4; c++) out[6 + c] = particleColor(e.colors, c, age, mix);

  out[10] = 0;
  out[11] = 0;
  if (e.cells) {
    const [cols, , count, step, shuffled] = e.cells;
    const first = shuffled ? Math.floor(random() * count) : 0;
    const cell = (first + Math.floor(age / step)) % count;
    out[10] = cell % cols;
    out[11] = Math.floor(cell / cols);
  }
}

function compileEmitter(data: EffectEmitterData, frames: number): EffectEmitter {
  const travel = new Float32Array(frames + 1);
  for (let i = 1; i <= frames; i++) travel[i] = travel[i - 1] + sampleCurve(data.speed, 1, i - 1);
  // Nothing is born on the last frame of the limit: a Tap shows 40 stars, not 80, in footage.
  const emissions = data.emitFrames >= 0 ? Math.min(frames, Math.max(1, data.emitFrames - 1)) : frames;
  let total = Math.ceil(emissions / data.interval) * data.count;
  // Particles that outlive the effect never free their slot.
  if (data.life < 0 || data.life >= frames) total = Math.min(total, data.max);
  return { ...data, travel, total };
}

function compileLeaf(leaf: EffectLeafData): EffectLeaf {
  const records = Float32Array.from(leaf.records);
  const frames = records.length / RECORD_FLOATS;
  return {
    rect: leaf.rect,
    start: leaf.start,
    frames,
    records,
    verts: Float32Array.from(leaf.verts ?? []),
    colors: leaf.colors ? Float32Array.from(leaf.colors) : null,
    indices: Uint16Array.from(leaf.indices ?? []),
    emitter: leaf.emitter ? compileEmitter(leaf.emitter, frames) : null,
  };
}

/** Every baked effect of an asset pack, resolved once so spawning needs no string lookups. */
export class EffectLibrary {
  readonly tap: readonly (CompiledEffect | null)[];
  readonly flick: readonly (CompiledEffect | null)[];
  readonly airAction: readonly (CompiledEffect | null)[];
  readonly exTap: CompiledEffect | null;
  readonly slideKeep: CompiledEffect | null;
  readonly airCrush: CompiledEffect | null;
  readonly airKeyBeam: CompiledEffect | null;
  /** Sensor lights shown while a hand is in the air: glow plane, track glow, one beam per sensor band. */
  readonly airFloat: CompiledEffect | null;
  readonly airKeep: CompiledEffect | null;
  readonly airBeams: readonly (CompiledEffect | null)[];
  readonly mine: CompiledEffect | null;
  readonly exTapBackground: Readonly<Record<ExTapDirection, CompiledEffect | null>>;
  private readonly airUp: readonly (readonly (CompiledEffect | null)[])[];
  private readonly airDown: readonly (readonly (CompiledEffect | null)[])[];
  private readonly airSections: readonly (CompiledEffect | null)[];

  constructor(meta: FxSpritesMetadata) {
    const get = (key: string): CompiledEffect | null => {
      const variants = meta.effects?.[key]?.map((leaves) => leaves.map(compileLeaf));
      if (!variants || variants.length === 0) return null;
      let frames = 0;
      for (const leaves of variants) for (const l of leaves) frames = Math.max(frames, l.start + l.frames);
      const pool = key === 'extap' ? CHARA : key.startsWith('exbg_') ? CHARA_BG :
        key === 'mine' ? MINE : key === 'air_keybeam' ? SONIC_BOOM :
        key.startsWith('air_section_') ? AIR_RING : BOMB;
      return { frames, variants, pool };
    };
    const grades = ['critical', 'justice', 'attack'];
    const byWidth = (prefix: string) =>
      grades.map((g) => AIR_BOMB_WIDTHS.map((w) => get(`${prefix}_${g}_${String(w).padStart(2, '0')}`)));
    this.tap = grades.map((g) => get(`tap_${g}`));
    this.flick = [get('flick_hit'), get('flick_hit'), get('flick_attack')];
    this.airAction = grades.map((g) => get(`air_action_${g}`));
    this.airUp = byWidth('air');
    this.airDown = byWidth('airdown');
    this.exTap = get('extap');
    this.slideKeep = get('slide_keep');
    this.airCrush = get('air_crush');
    this.airKeyBeam = get('air_keybeam');
    this.airFloat = get('air_float');
    this.airKeep = get('air_keep');
    this.airBeams = [0, 1, 2, 3, 4].map((i) => get(`air_beam_${i}`));
    this.airSections = AIR_BOMB_WIDTHS.map((w) => get(`air_section_${String(w).padStart(2, '0')}`));
    this.mine = get('mine');
    this.exTapBackground = {
      UP: get('exbg_UP'),
      DW: get('exbg_DW'),
      CE: get('exbg_CE'),
      BS: get('exbg_BS'),
      LS: get('exbg_LS'),
      RS: get('exbg_RS'),
      LC: get('exbg_LC'),
      RC: get('exbg_RC'),
    };
  }

  air(isDown: boolean, gradeIndex: number, width: number): CompiledEffect | null {
    return (isDown ? this.airDown : this.airUp)[gradeIndex][airWidthBucket(width)];
  }

  /** X scale that fits the bucket's effect to the note. */
  airScale(width: number): number {
    return width / AIR_BOMB_WIDTHS[airWidthBucket(width)];
  }

  airSection(width: number): CompiledEffect | null {
    return this.airSections[airWidthBucket(width)];
  }

  airSectionScale(width: number): number {
    return AIR_SECTION_SCALES[Math.max(1, Math.min(16, Math.round(width))) - 1];
  }
}

/** Expands effects into one additive triangle list. All storage is allocated up front. */
export class EffectBatcher {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  vertexCount = 0;
  indexCount = 0;

  private rx = 1;
  private ry = 0;
  private rz = 0;
  private ux = 0;
  private uy = 1;
  private uz = 0;
  private scaleX = 1;
  private gain = 1;

  constructor(private readonly maxVertices: number) {
    this.vertices = new Float32Array(maxVertices * EFFECT_VERTEX_FLOATS);
    this.indices = new Uint32Array(maxVertices * 3);
  }

  /** `view` is the camera's column-major view matrix; particles face the camera. */
  begin(view: Float32Array): void {
    this.vertexCount = 0;
    this.indexCount = 0;
    this.rx = view[0];
    this.ry = view[4];
    this.rz = view[8];
    this.ux = view[1];
    this.uy = view[5];
    this.uz = view[9];
  }

  /** `scaleX` stretches (or, when negative, mirrors) the effect about its origin; `gain` dims it. */
  emit(
    effect: CompiledEffect,
    seed: number,
    age: number,
    x: number,
    y: number,
    z: number,
    scaleX = 1,
    gain = 1,
  ): void {
    this.scaleX = scaleX;
    this.gain = gain;
    const leaves = effect.variants[(seed >>> 0) % effect.variants.length];
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];
      const frame = Math.floor(age) - leaf.start;
      if (frame < 0 || frame >= leaf.frames) continue;
      if (leaf.emitter) this.emitParticles(leaf, leaf.emitter, seed + i * 7919, frame, x, y, z);
      else this.emitMesh(leaf, frame, x, y, z);
    }
  }

  private emitMesh(leaf: EffectLeaf, frame: number, x: number, y: number, z: number): void {
    const r = leaf.records;
    const o = frame * RECORD_FLOATS;
    const cr = r[o + 14] * this.gain;
    const cg = r[o + 15] * this.gain;
    const cb = r[o + 16] * this.gain;
    if (cr + cg + cb < 0.004) return;
    const src = leaf.verts;
    const tint = leaf.colors;
    const count = src.length / LEAF_VERTEX_FLOATS;
    if (this.vertexCount + count > this.maxVertices || this.indexCount + leaf.indices.length > this.indices.length) return;

    const out = this.vertices;
    let w = this.vertexCount * EFFECT_VERTEX_FLOATS;
    for (let v = 0, c = 0; v < src.length; v += LEAF_VERTEX_FLOATS, c += 3) {
      const px = src[v];
      const py = src[v + 1];
      const pz = src[v + 2];
      out[w++] = x + this.scaleX * (r[o] * px + r[o + 1] * py + r[o + 2] * pz + r[o + 3]);
      out[w++] = y + r[o + 4] * px + r[o + 5] * py + r[o + 6] * pz + r[o + 7];
      out[w++] = z + r[o + 8] * px + r[o + 9] * py + r[o + 10] * pz + r[o + 11];
      out[w++] = src[v + 3] + r[o + 12];
      out[w++] = src[v + 4] + r[o + 13];
      w = tint
        ? this.writeStyle(w, leaf.rect, cr * tint[c], cg * tint[c + 1], cb * tint[c + 2])
        : this.writeStyle(w, leaf.rect, cr, cg, cb);
    }
    for (let k = 0; k < leaf.indices.length; k++) this.indices[this.indexCount++] = this.vertexCount + leaf.indices[k];
    this.vertexCount += count;
  }

  private writeStyle(w: number, rect: EffectLeaf['rect'], r: number, g: number, b: number): number {
    const out = this.vertices;
    out[w++] = rect[0];
    out[w++] = rect[1];
    out[w++] = rect[2];
    out[w++] = rect[3];
    out[w++] = r;
    out[w++] = g;
    out[w++] = b;
    return w;
  }

  private emitParticles(
    leaf: EffectLeaf,
    e: EffectEmitter,
    seed: number,
    frame: number,
    x: number,
    y: number,
    z: number,
  ): void {
    const r = leaf.records;
    const colorAt = frame * RECORD_FLOATS + 14;
    const cr = r[colorAt] * this.gain;
    const cg = r[colorAt + 1] * this.gain;
    const cb = r[colorAt + 2] * this.gain;
    if (cr + cg + cb < 0.004) return;

    for (let p = 0; p < e.total; p++) {
      const birth = Math.floor(p / e.count) * e.interval;
      if (birth > frame) break;
      const age = frame - birth;
      if (e.life >= 0 && age >= e.life) continue;
      if (this.vertexCount + 4 > this.maxVertices) return;

      evalParticle(e, r, (e.local ? frame : birth) * RECORD_FLOATS, seed, p, age);
      const alpha = particle[9];
      if (alpha <= 0) continue;
      const wx = x + particle[0] * this.scaleX;
      const wy = y + particle[1];
      const wz = z + particle[2];
      const cos = Math.cos(particle[5]);
      const sin = Math.sin(particle[5]);
      const ax = (this.rx * cos + this.ux * sin) * particle[3];
      const ay = (this.ry * cos + this.uy * sin) * particle[3];
      const az = (this.rz * cos + this.uz * sin) * particle[3];
      const bx = (this.ux * cos - this.rx * sin) * particle[4];
      const by = (this.uy * cos - this.ry * sin) * particle[4];
      const bz = (this.uz * cos - this.rz * sin) * particle[4];

      const pr = cr * alpha * particle[6];
      const pg = cg * alpha * particle[7];
      const pb = cb * alpha * particle[8];

      const cellW = e.cells ? 1 / e.cells[0] : 1;
      const cellH = e.cells ? 1 / e.cells[1] : 1;
      const out = this.vertices;
      let w = this.vertexCount * EFFECT_VERTEX_FLOATS;
      for (let c = 0; c < 4; c++) {
        const sx = c & 1 ? 1 : -1;
        const sy = c & 2 ? -1 : 1;
        out[w++] = wx + ax * sx + bx * sy;
        out[w++] = wy + ay * sx + by * sy;
        out[w++] = wz + az * sx + bz * sy;
        out[w++] = (particle[10] + (c & 1)) * cellW;
        out[w++] = (particle[11] + (c >> 1)) * cellH;
        w = this.writeStyle(w, leaf.rect, pr, pg, pb);
      }
      const base = this.vertexCount;
      const idx = this.indices;
      idx[this.indexCount++] = base;
      idx[this.indexCount++] = base + 2;
      idx[this.indexCount++] = base + 1;
      idx[this.indexCount++] = base + 1;
      idx[this.indexCount++] = base + 2;
      idx[this.indexCount++] = base + 3;
      this.vertexCount += 4;
    }
  }
}

/** Fixed ring of running one-shot effects; ages come from the chart frame. */
export class EffectPool {
  private readonly effects = new Array<CompiledEffect | null>(MAX_EFFECTS).fill(null);
  private readonly layers = new Uint8Array(MAX_EFFECTS);
  /** start frame, x, y, z */
  private readonly data = new Float32Array(MAX_EFFECTS * 4);
  private readonly seeds = new Int32Array(MAX_EFFECTS);
  private readonly scales = new Float32Array(MAX_EFFECTS);
  private readonly slots = new EffectSlots(MAX_EFFECTS);

  reset(): void {
    this.effects.fill(null);
    this.slots.reset();
  }

  spawn(
    effect: CompiledEffect | null,
    layer: number,
    startFrame: number,
    seed: number,
    x: number,
    y: number,
    z: number,
    scaleX = 1,
  ): void {
    if (!effect) return;
    const group = effect.pool ?? BOMB;
    const i = this.slots.acquire(startFrame, effect.frames, STARTS[group], LIMITS[group]);
    this.effects[i] = effect;
    this.layers[i] = layer;
    this.seeds[i] = seed;
    this.scales[i] = scaleX;
    this.data[i * 4] = startFrame;
    this.data[i * 4 + 1] = x;
    this.data[i * 4 + 2] = y;
    this.data[i * 4 + 3] = z;
  }

  emit(batcher: EffectBatcher, layer: number, curFrame: number): void {
    for (let i = 0; i < MAX_EFFECTS; i++) {
      const effect = this.effects[i];
      if (!effect || this.layers[i] !== layer) continue;
      const o = i * 4;
      const age = curFrame - this.data[o];
      if (age < 0) continue;
      if (age >= effect.frames) this.effects[i] = null;
      else {
        batcher.emit(effect, this.seeds[i], age, this.data[o + 1], this.data[o + 2], this.data[o + 3], this.scales[i]);
      }
    }
  }
}

/** Running Tap / Flick reaction flipbooks: one sheet cell per frame on an upright quad. */
export class FlipbookPool {
  readonly instanceData = new Float32Array(MAX_FLIPBOOKS * FLIPBOOK_INSTANCE_FLOATS);
  private readonly sheetIndex = new Int8Array(MAX_FLIPBOOKS).fill(-1);
  /** start frame, x, y, z */
  private readonly data = new Float32Array(MAX_FLIPBOOKS * 4);
  private readonly mirrored = new Uint8Array(MAX_FLIPBOOKS);
  private readonly slots = new EffectSlots(MAX_FLIPBOOKS);

  constructor(private readonly sheets: readonly (FlipbookSheetMeta | undefined)[]) {}

  reset(): void {
    this.sheetIndex.fill(-1);
    this.slots.reset();
  }

  spawn(sheet: number, startFrame: number, x: number, y: number, z: number, mirrored = false): void {
    const meta = this.sheets[sheet];
    if (!meta) return;
    const i = this.slots.acquire(startFrame, meta.sequence.length);
    this.sheetIndex[i] = sheet;
    this.mirrored[i] = mirrored ? 1 : 0;
    this.data[i * 4] = startFrame;
    this.data[i * 4 + 1] = x;
    this.data[i * 4 + 2] = y;
    this.data[i * 4 + 3] = z;
  }

  /** Packs the visible cells into `instanceData` and returns their count. */
  update(curFrame: number): number {
    const dst = this.instanceData;
    let live = 0;
    for (let i = 0; i < MAX_FLIPBOOKS; i++) {
      const layer = this.sheetIndex[i];
      if (layer < 0) continue;
      const sheet = this.sheets[layer]!;
      const o = i * 4;
      const frame = Math.floor(curFrame - this.data[o]);
      if (frame < 0) continue;
      if (frame >= sheet.sequence.length) {
        this.sheetIndex[i] = -1;
        continue;
      }
      const cell = sheet.sequence[frame];
      if (cell < 0) continue;
      let w = live++ * FLIPBOOK_INSTANCE_FLOATS;
      dst[w++] = this.data[o + 1];
      dst[w++] = this.data[o + 2] + sheet.yOffset;
      dst[w++] = this.data[o + 3];
      dst[w++] = sheet.worldSize;
      const first = sheet.firstLayer;
      const separate = first !== undefined;
      dst[w++] = separate ? first + cell : layer;
      dst[w++] = separate ? 0 : cell % sheet.cols;
      dst[w++] = separate ? 0 : Math.floor(cell / sheet.cols);
      dst[w] = this.mirrored[i];
    }
    return live;
  }
}

/** ndcX, ndcY, half width, half height, rotation, additive, 2 unused, u0, v0, u1, v1, rgba per instance. */
export const STAGE_PARTICLE_FLOATS = 16;
export const MAX_STAGE_PARTICLES = 1536;

interface StageEmitter {
  readonly rect: readonly [number, number, number, number];
  readonly record: Float32Array;
  /** Scale of the emitter's transform, which sprites inherit. */
  readonly scale: number;
  readonly opacity: number;
  readonly additive: number;
  readonly emitter: EffectEmitter;
  /** Particles alive at any moment. */
  readonly alive: number;
}

/** Endless emitters of a stage, drawn over its still image through the stage's own camera. */
export class StageParticles {
  private readonly viewProjection = new Float64Array(16);
  private readonly scaleX: number;
  private readonly scaleY: number;
  private readonly emitters: readonly StageEmitter[];

  constructor(data: StageParticlesData) {
    const { view, projection } = data;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        for (let k = 0; k < 4; k++) this.viewProjection[c * 4 + r] += projection[k * 4 + r] * view[c * 4 + k];
      }
    }
    this.scaleX = projection[0];
    this.scaleY = projection[5];
    const share = Math.floor(MAX_STAGE_PARTICLES / data.emitters.length);
    this.emitters = data.emitters.map((leaf) => {
      const e = leaf.emitter;
      // Star fields with thousands of sub-pixel particles are thinned to a fixed budget.
      const births = Math.max(1, Math.ceil(e.life / e.interval));
      const count = Math.max(1, Math.min(e.count, Math.floor(share / births)));
      return {
        rect: leaf.rect,
        record: Float32Array.from(leaf.record),
        scale: Math.hypot(leaf.record[0], leaf.record[4], leaf.record[8]),
        opacity: leaf.opacity,
        additive: leaf.additive ? 1 : 0,
        emitter: compileEmitter({ ...e, count }, Math.ceil(e.life)),
        alive: Math.min(births * count, e.max, share),
      };
    });
  }

  /** Legacy live scenes animate the strip through the current stage camera. */
  setCamera(viewProjection: Float32Array): void {
    this.viewProjection.set(viewProjection);
  }

  /** Packs the particles alive at a time into `dst` and returns their count. */
  pack(timeSec: number, dst: Float32Array): number {
    const m = this.viewProjection;
    let live = 0;
    for (let i = 0; i < this.emitters.length; i++) {
      const { emitter: e, record, scale, rect, opacity, additive, alive } = this.emitters[i];
      // Start a day in, so negative lead-in times are already populated.
      const frame = 5184000 + timeSec * 60;
      const newest = (Math.floor(frame / e.interval) + 1) * e.count - 1;
      for (let p = newest; p > newest - alive; p--) {
        const age = frame - Math.floor(p / e.count) * e.interval;
        if (age >= e.life) break;
        evalParticle(e, record, 0, i * 7919, p, age);
        const alpha = particle[9] * opacity;
        const x = particle[0];
        const y = particle[1];
        const z = particle[2];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (alpha <= 0 || w <= 0.5) continue;
        let o = live++ * STAGE_PARTICLE_FLOATS;
        dst[o++] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
        dst[o++] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        dst[o++] = (particle[3] * scale * this.scaleX) / w;
        dst[o++] = (particle[4] * scale * this.scaleY) / w;
        dst[o++] = particle[5];
        dst[o++] = additive;
        o += 2;
        const cellW = (rect[2] - rect[0]) / (e.cells ? e.cells[0] : 1);
        const cellH = (rect[3] - rect[1]) / (e.cells ? e.cells[1] : 1);
        dst[o++] = rect[0] + particle[10] * cellW;
        dst[o++] = rect[1] + particle[11] * cellH;
        dst[o++] = rect[0] + (particle[10] + 1) * cellW;
        dst[o++] = rect[1] + (particle[11] + 1) * cellH;
        dst[o++] = record[14] * particle[6];
        dst[o++] = record[15] * particle[7];
        dst[o++] = record[16] * particle[8];
        dst[o] = alpha;
      }
    }
    return live;
  }
}
