import type { StageSceneMetadata, StageColorTrack, StageTrackPlay, StageTransformOp } from '../types.js';

/**
 * Texels of one pose (rows of a 3x4 matrix) and of one slot: colour; texture offsets; highlight; rim, overlay, scale;
 * normal map, environment map (layer + 1), alpha mask; emission; grazing transparency.
 */
export const POSE_TEXELS = 3;
export const SLOT_TEXELS = 8; // last texel: independent specular and normal scroll
export const STAGE_DATA_WIDTH = 768;

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** dst = a * b for row-major 3x4 matrices; `dst` may alias `a` or `b`. */
function multiply(dst: Float64Array, d: number, a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number): void {
  const b0 = b[bo], b1 = b[bo + 1], b2 = b[bo + 2], b3 = b[bo + 3];
  const b4 = b[bo + 4], b5 = b[bo + 5], b6 = b[bo + 6], b7 = b[bo + 7];
  const b8 = b[bo + 8], b9 = b[bo + 9], b10 = b[bo + 10], b11 = b[bo + 11];
  for (let r = 0; r < 3; r++) {
    const x = a[ao + r * 4], y = a[ao + r * 4 + 1], z = a[ao + r * 4 + 2], w = a[ao + r * 4 + 3];
    const o = d + r * 4;
    dst[o] = x * b0 + y * b4 + z * b8;
    dst[o + 1] = x * b1 + y * b5 + z * b9;
    dst[o + 2] = x * b2 + y * b6 + z * b10;
    dst[o + 3] = x * b3 + y * b7 + z * b11 + w;
  }
}

/** Hermite curve over flat [frame, value, slope] keys. */
export function sampleStageCurve(keys: ArrayLike<number>, frame: number): number {
  const last = keys.length - 3;
  if (frame <= keys[0]) return keys[1];
  if (frame >= keys[last]) return keys[last + 1];
  let lo = 0;
  let hi = last / 3;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid * 3] <= frame) lo = mid;
    else hi = mid;
  }
  const a = lo * 3;
  const b = hi * 3;
  const d = keys[b] - keys[a];
  if (d <= 0) return keys[b + 1];
  const s = (frame - keys[a]) / d;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * keys[a + 1] +
    (s3 - 2 * s2 + s) * d * keys[a + 2] +
    (3 * s2 - 2 * s3) * keys[b + 1] +
    (s3 - s2) * d * keys[b + 2]
  );
}

/** Curve whose keys carry separate time tangents: [frame, value, out dt, out dv, in dt, in dv]. */
function sampleParametric(keys: readonly number[], frame: number): number {
  if (frame <= keys[0]) return keys[1];
  for (let b = 6; b < keys.length; b += 6) {
    if (frame > keys[b]) continue;
    const a = b - 6;
    let lo = 0;
    let hi = 1;
    let h0 = 0, h1 = 0, h2 = 0, h3 = 0;
    for (let i = 0; i < 24; i++) {
      const s = (lo + hi) / 2;
      const s2 = s * s;
      const s3 = s2 * s;
      h0 = 2 * s3 - 3 * s2 + 1;
      h1 = s3 - 2 * s2 + s;
      h2 = 3 * s2 - 2 * s3;
      h3 = s3 - s2;
      if (h0 * keys[a] + h1 * keys[a + 2] + h2 * keys[b] + h3 * keys[b + 4] < frame) lo = s;
      else hi = s;
    }
    return h0 * keys[a + 1] + h1 * keys[a + 3] + h2 * keys[b + 1] + h3 * keys[b + 5];
  }
  return keys[keys.length - 5];
}

// MomMaterial mode 5 (0x14b280a) and the octant reduction at 0x126a8a0.
// The polynomial and float rounding affect the final byte at a truncation boundary.
function pulseWave(now: number, period: number): number {
  if (period <= 1e-7) return 0;
  const f = Math.fround;
  const degrees = f(f(f(now % period) / f(period)) * 360);
  const phase = Math.trunc(f(degrees * f(65536 / 360))) & 0xffff;
  return turnSine(phase);
}

export function turnSine(turn: number): number {
  const f = Math.fround;
  const phase = turn & 0xffff;
  const quadrant = (phase + 8192) >> 14;
  const x = f((phase - quadrant * 16384) * f(TAU / 65536));
  const x2 = f(x * x);
  let wave: number;
  if (quadrant & 1) {
    const term = f(f(1 / 24) - f(x2 * f(1 / 720)));
    wave = f(1 + f(x2 * f(f(x2 * term) - 0.5)));
  } else {
    const term = f(f(1 / 6) - f(x2 * f(1 / 120)));
    wave = f(x * f(1 - f(x2 * term)));
  }
  return (quadrant & 2) ? -wave : wave;
}

function ease(t: number, kind: number, p: number): number {
  if (kind === 1) return Math.sin((Math.PI * t) / 2);
  if (kind === 2) return 1 - Math.cos((Math.PI * t) / 2);
  if (kind === 3 && p > 0) return t ** p;
  if (kind === 4 && p > 0) return t ** (1 / p);
  return t;
}

/** Frame of a clip after `t` frames of playback; clips may run backwards. */
export function stageClipFrame(play: StageTrackPlay, length: number, t: number): number {
  const end = play.to < 0 ? length : play.to;
  const span = Math.abs(end - play.from);
  const moved = Math.abs(play.speed) * t;
  const at = span <= 0 ? 0 : play.loop ? moved % span : Math.min(moved, span);
  return play.speed < 0 ? play.from - at : play.from + at;
}

/** Lights that reach a group: parallel (bits 0-3), rim (4-5), point (6-7), ambient (8), fog (9); 10: none, so plain white. */
export function lightBits(meta: StageSceneMetadata, group: number): number {
  const { masks } = meta;
  const reaches = (mask: number | undefined): boolean => mask === undefined || (mask >> group & 1) === 1;
  let bits = 0;
  meta.lights.forEach((_, i) => { if (reaches(masks?.lights[i])) bits |= 1 << i; });
  meta.rims.forEach((_, i) => { if (reaches(masks?.rims[i])) bits |= 16 << i; });
  meta.points?.forEach((_, i) => { if (reaches(masks?.points[i])) bits |= 64 << i; });
  if (meta.ambient !== null && reaches(masks?.ambient)) bits |= 256;
  if (meta.fog && reaches(masks?.fog)) bits |= 512;
  return (bits & 0x1cf) === 0 ? bits | 1024 : bits;
}

// Isolated replay of 0x126a570, starting at the image's 0x1cdcd10.
// Other users of the game's shared generator can change the actual phase.
class PatternRandom {
  lo = 0x97b89f75;
  hi = 0xaac4e68b;

  next(count: number): number {
    const a = this.lo ^ (0xac897965 << (this.lo & 3));
    const b = this.hi;
    const leftLo = a ^ (a << 1), leftHi = b ^ (b << 1) ^ (a >>> 31);
    const rightLo = a ^ (a >>> 1) ^ (b << 31), rightHi = b ^ (b >>> 1);
    this.lo = a ^ (leftLo << 2) ^ (rightHi << 30) ^ (rightLo >>> 2);
    this.hi = b ^ (rightHi >>> 2) ^ (leftLo >>> 30) ^ (leftHi << 2);
    return (this.lo & 0x7fffffff) % count;
  }
}

// The same selection applies to all materials of an instance. Advance only
// on entry to the relevant state, including a transition back to itself.
class MotionSample {
  private readonly rng = new PatternRandom();
  private last = -1;
  private value = 0;
  constructor(private readonly play: StageTrackPlay) {}

  frame(length: number, time: number, entry: number, states?: ArrayLike<number>): number {
    const play = this.play;
    if (play.s < 0) entry = 0;
    if (this.last < 0 || entry < this.last) {
      this.rng.lo = play.seed![0];
      this.rng.hi = play.seed![1];
      this.last = -1;
    }
    while (this.last < entry) {
      this.last++;
      if (states && play.s >= 0 && states[2 * this.last + 1] !== play.s) continue;
      this.value = this.rng.next(play.starts?.length ?? 0x80000000);
    }
    const end = play.to < 0 ? length : play.to;
    const first = play.starts ? play.starts[this.value] : Math.fround(Math.fround(this.value) * length / 0x80000000);
    const at = first + time * play.speed;
    const limit = play.starts ? first + end - play.from : end;
    if (at <= limit || !play.loop) return Math.min(at, limit);
    const span = limit - (play.fullLoop ? 0 : first);
    return span > 0 ? at - Math.ceil((at - limit) / span) * span : limit;
  }
}

// One isolated colour stream per track. The machine shares its RNG with
// other effects. Replay from the saved seed when seeking backwards.
class ColorRolls {
  private readonly random = new PatternRandom();
  private readonly lo: number;
  private readonly hi: number;
  private cycle = -1;
  readonly keys: number[];
  readonly last = new Float64Array(4);

  constructor(private readonly track: StageColorTrack, seed: PatternRandom, private readonly initial: number[]) {
    this.keys = track.keys.slice();
    this.lo = this.random.lo = seed.lo;
    this.hi = this.random.hi = seed.hi;
    this.sample(0);
    seed.lo = this.random.lo;
    seed.hi = this.random.hi;
  }

  sample(cycle: number): number[] {
    if (cycle < this.cycle) {
      this.cycle = -1;
      this.random.lo = this.lo;
      this.random.hi = this.hi;
    }
    while (this.cycle < cycle) {
      this.cycle++;
      const { keys, roll } = this.track;
      for (let c = 0; c < 4; c++) {
        this.last[c] = this.cycle ? this.keys[keys.length - 6 + c] : this.initial[c];
      }
      for (let j = 0; j < roll!.length; j++) {
        const end = roll![j];
        if (!end) continue;
        for (let i = 0; i < 4; i++) {
          const c = i < 3 ? 2 - i : 3; // 0x148ed3c: B, G, R, A
          const k = 6 * j + c;
          if (!end.length) {
            this.keys[k] = j ? this.keys[k - 6] : this.last[c];
            continue;
          }
          const a = Math.round(keys[k] * 255), b = end[c];
          this.keys[k] = (a === b ? a : Math.min(a, b) + this.random.next(Math.abs(a - b) + 1)) / 255;
        }
      }
    }
    return this.keys;
  }
}

type Timers = NonNullable<StageSceneMetadata['timers']>;

// Keep the pack immutable. Append events once, in frame and AFNC traversal
// order, so seeking back and drawing the same pack twice remain deterministic.
class TimerTail {
  readonly histories: (number[] | undefined)[] = [];
  private readonly random = new PatternRandom();
  private readonly ids: number[];
  private readonly machines: Timers['machines'] = {};
  private readonly contacts: NonNullable<Timers['contacts']> = [];
  private nextFrame: number;

  constructor(meta: StageSceneMetadata, timers: Timers) {
    this.random.lo = timers.lo;
    this.random.hi = timers.hi;
    this.ids = Object.keys(timers.machines).map(Number);
    for (const id of this.ids) {
      const m = this.machines[id] = { ...timers.machines[id] };
      if (m.node >= 0) this.histories[m.node] = meta.nodes[m.node].states?.slice();
    }
    for (const c of timers.contacts ?? []) this.contacts.push([...c]);
    this.nextFrame = this.nextAfter(timers.through);
  }

  private dispatch(frame: number, source: number, low: number, high: number, targets: number[]): void {
    const state = low < 0 || low === high ? high : low + this.random.next(high - low + 1);
    for (let i = 0; i < targets.length; i++) {
      const id = targets[i];
      const m = this.machines[id];
      if (!m) continue;
      const next = m.valid.includes(state) ? state : m.fallback;
      if (next < 0 || !m.valid.includes(next)) continue;
      m.start = frame + Number(id <= source);
      m.state = next;
      const h = this.histories[m.node];
      if (!h) continue;
      if (h[h.length - 2] === m.start) h.length -= 2;
      h.push(m.start, next);
    }
  }

  // Deadlines only change on a dispatch or contact. Keep the nearest one
  // across frames, including reads of earlier poses for particle births.
  private nextAfter(through: number): number {
    let next = Infinity;
    for (let i = 0; i < this.ids.length; i++) {
      const m = this.machines[this.ids[i]];
      for (let j = 0; j < m.actions.length; j++) {
        const a = m.actions[j];
        const due = m.start + a[1];
        if (a[0] === m.state && due > through && due < next) next = due;
      }
    }
    for (let i = 0; i < this.contacts.length; i++) next = Math.min(next, this.contacts[i][0]);
    return next;
  }

  advance(t: number): void {
    if (!Number.isFinite(t)) return;
    const end = Math.floor(t);
    while (this.nextFrame <= end) {
      const frame = this.nextFrame;
      for (let i = 0; i < this.ids.length; i++) {
        const id = this.ids[i];
        // Snapshot the state before the first command, even for self transitions.
        const { state, start, actions } = this.machines[id];
        for (let j = 0; j < actions.length; j++) {
          const a = actions[j];
          if (a[0] === state && start + a[1] === frame) this.dispatch(frame, id, a[2], a[3], a[4]);
        }
      }
      for (let i = 0; i < this.contacts.length; i++) {
        const c = this.contacts[i];
        if (c[0] !== frame) continue;
        c[0] += c[1];
        const m = this.machines[c[2]];
        if (m.state === c[3] && m.start <= frame) this.dispatch(frame, Infinity, c[4], c[5], c[6]);
      }
      this.nextFrame = this.nextAfter(frame);
    }
  }
}

type UvTrack = NonNullable<StageSceneMetadata['slots'][number]['uv']>[number];

class TexturePattern {
  private readonly rng = new PatternRandom();
  private readonly initial: number;
  private readonly last: number;
  private readonly start: number;
  private readonly lo: number;
  private readonly hi: number;
  private step = 0;
  index: number;

  constructor(track: UvTrack, count: number, random: PatternRandom) {
    const p = track.pattern!, v = track.v;
    this.initial = this.index = p.roll ? random.next(count) : p.first;
    this.last = p.last || this.initial;
    this.start = p.start >= 0 ? Math.min(v[4], p.start)
      : v[3] === v[4] ? v[3] : v[3] + random.next(v[4] - v[3] + 1);
    this.lo = this.rng.lo = random.lo;
    this.hi = this.rng.hi = random.hi;
  }

  cell(track: UvTrack, steps: number): number {
    const p = track.pattern!, v = track.v;
    const cells = v[4] - v[3] + 1;
    // Random texture mode in the assets has one cell. A repeated roll
    // advances only the cell (0x1308dbb), so repeats are possible.
    if (p.mode === 2) {
      if (steps < this.step) {
        this.step = 0;
        this.index = this.initial;
        this.rng.lo = this.lo;
        this.rng.hi = this.hi;
      }
      while (this.step < steps) {
        if (this.last > p.first) this.index = p.first + this.rng.next(this.last - p.first + 1);
        this.step++;
      }
      return this.start;
    }
    const length = (this.last - p.first + 1) * cells;
    const at = (this.initial - p.first) * cells + this.start - v[3] + steps;
    const pos = p.loop ? at % length : Math.min(at, length - 1);
    this.index = p.first + Math.floor(pos / cells);
    return v[3] + pos % cells;
  }
}

/**
 * Evaluates a stage's exported scene graph (node transforms with their state timers, joint clips,
 * colours and texture offsets) for one frame into preallocated buffers.
 */
export class StageGraph {
  /** Row-major 3x4 world matrix of every node. */
  readonly world: Float64Array;
  /** RGBA32F texels: all poses, then all slots. */
  readonly data: Float32Array;
  readonly dataRows: number;
  readonly slotBase: number;
  readonly filter = new Float32Array(8);
  readonly images: Int32Array;
  private readonly patterns = new Map<UvTrack, TexturePattern>();

  private readonly meta: StageSceneMetadata;
  private readonly rigStart: number[] = [];
  private readonly earlyRig: (number | undefined)[] = [];
  private readonly joints: Float64Array;
  private readonly past: Float64Array;
  private readonly local = new Float64Array(12);
  private readonly op = new Float64Array(12);
  private readonly vec = new Float64Array(3);
  private readonly rgba = new Float64Array(4);
  private readonly trs = new Float64Array(10);
  private readonly motion = new Map<StageTrackPlay, MotionSample>();
  private readonly rolls = new Map<StageColorTrack, ColorRolls>();
  private entry = 0;
  private tail?: TimerTail;
  private previous = -1;
  private state = -1;
  private stateTime = 0;
  private elapsed = 0;

  constructor(meta: StageSceneMetadata) {
    this.meta = meta;
    this.filter.fill(1);
    this.filter.set(meta.filter);
    this.images = new Int32Array(meta.slots.length).fill(-1);
    const random = new PatternRandom();
    const register = (play: StageTrackPlay) => {
      if (play.seed) this.motion.set(play, new MotionSample(play));
    };
    for (const rig of meta.rigs) rig.plays.forEach(register);
    for (const slot of meta.slots) {
      slot.clip?.plays.forEach(register);
      if (!slot.patternTextures || !slot.uv) continue;
      for (const track of slot.uv) {
        if (track.pattern) this.patterns.set(track, new TexturePattern(track, slot.patternTextures.length, random));
      }
    }
    const colorSeed = new PatternRandom();
    colorSeed.lo = colorSeed.hi = 0;
    for (const node of meta.nodes) {
      if (node.colors) for (const track of node.colors) {
        if (track.roll) this.rolls.set(track, new ColorRolls(track, colorSeed, node.color));
      }
    }
    this.world = new Float64Array(meta.nodes.length * 12);
    this.past = new Float64Array(this.world.length);
    let joints = 0;
    for (const rig of meta.rigs) {
      this.rigStart.push(joints);
      joints += rig.joints.length;
    }
    for (const { locator } of meta.nodes) {
      if (locator) this.earlyRig[meta.rigs[locator.rig].node] = locator.rig;
    }
    this.joints = new Float64Array(joints * 12);
    this.slotBase = meta.poses.length * POSE_TEXELS;
    const texels = this.slotBase + meta.slots.length * SLOT_TEXELS;
    this.dataRows = Math.max(1, Math.ceil(texels / STAGE_DATA_WIDTH));
    this.data = new Float32Array(this.dataRows * STAGE_DATA_WIDTH * 4);
    meta.slots.forEach(({ surface, group = 0 }, s) => {
      const o = (this.slotBase + s * SLOT_TEXELS + 2) * 4;
      if (surface?.specular) this.data.set(surface.specular, o);
      this.data[o + 4] = surface?.rim ?? 1;
      this.data[o + 5] = surface?.overlay ? 1 : 0;
      this.data[o + 6] = surface?.scale ?? 1;
      this.data[o + 7] = Math.max(0.0001, (surface?.alphaRef ?? 25) / 255);
      this.data[o + 8] = (surface?.normal ?? -1) + 1;
      this.data[o + 9] = (surface?.environment ?? -1) + 1;
      // Negative values identify a separate RGB mask on a two-base material.
      this.data[o + 10] = surface?.highlightMap !== undefined ? -1 - surface.highlightMap : surface?.maskAlpha ? 1 : 0;
      let bits = lightBits(meta, group);
      const map = meta.lightMap;
      if (map) {
        const flags = meta.slots[s].mapFlags ?? 0;
        if (map.kind === 'reflection' ? flags & 1 : flags & 2) bits |= 2048;
        const receives = map.kind === 'reflection' ? !(flags & 16) : (flags & 4) !== 0;
        if ((map.mask & (1 << group)) && receives) bits |= 4096;
        if (flags & 8) bits |= 8192;
      }
      this.data[o + 11] = bits;
      if (surface?.emissive) this.data.set(surface.emissive, o + 12);
      this.data[o + 15] = surface?.emissionMap ?? 0;
      if (surface?.edge) this.data.set(surface.edge, o + 16);
      this.data[o + 19] = surface?.sways ? 1 : 0;
    });
  }

  private place(i: number, t: number, w: Float64Array): void {
    const node = this.meta.nodes[i];
    const local = this.local;
    identity(local);
    if (node.ops) {
      this.enter(i, t);
      for (let k = 0; k < (node.turnAt ?? node.ops.length); k++) {
        const op = node.ops[k];
        if (op.s >= 0 && op.s !== this.state) continue;
        this.applyOp(op, op.s < 0 ? this.elapsed : this.stateTime);
        multiply(local, 0, local, 0, this.op, 0);
      }
    }
    const o = i * 12;
    if (node.locator) {
      const { rig, joint, translate } = node.locator;
      const j = (this.rigStart[rig] + joint) * 12;
      if (translate) {
        // 0x12e7cc5..0x12e7d16 resets the basis before applying local tracks.
        // MomTurnCamera mode 1 (0x14aeb1e..0x14aed81): retain up,
        // point Z towards the eye and normalize up cross Z for X.
        if (node.faceEye !== undefined && node.turnCamera === undefined) {
          const eye = node.faceEye * 12;
          const x = w[eye + 3] - this.joints[j + 3];
          const y = w[eye + 7] - this.joints[j + 7];
          const z = w[eye + 11] - this.joints[j + 11];
          const length = Math.hypot(x, y, z);
          const horizontal = Math.hypot(x, z);
          if (horizontal > 0) {
            const basis = this.op;
            identity(basis);
            basis[0] = z / horizontal;
            basis[8] = -x / horizontal;
            basis[2] = x / length;
            basis[6] = y / length;
            basis[10] = z / length;
            multiply(local, 0, basis, 0, local, 0);
          }
        }
        w.set(local, o);
        for (let k = 3; k < 12; k += 4) w[o + k] += this.joints[j + k];
      } else multiply(w, o, this.joints, j, local, 0);
    } else if (node.follow !== undefined && node.turns) multiply(w, o, w, node.follow * 12, local, 0);
    else if (node.parent >= 0) multiply(w, o, w, node.parent * 12, local, 0);
    else w.set(local, o);
    if (!node.locator && node.follow !== undefined && !node.turns) {
      for (let k = 3; k < 12; k += 4) w[o + k] += w[node.follow * 12 + k];
    }
    if (node.faceEye !== undefined && node.turnCamera !== undefined) {
      const eye = node.faceEye * 12;
      faceCamera(w, o, w[eye + 3] - w[o + 3], w[eye + 7] - w[o + 7], w[eye + 11] - w[o + 11],
        node.turnCamera, this.op);
      if (node.turnAt !== undefined && node.ops) {
        for (let k = node.turnAt; k < node.ops.length; k++) {
          const op = node.ops[k];
          if (op.s >= 0 && op.s !== this.state) continue;
          this.applyOp(op, op.s < 0 ? this.elapsed : this.stateTime);
          multiply(w, o, w, o, this.op, 0);
        }
      }
    }
    const reset = node.reset;
    if (reset) {
      if (reset & 1) {
        w[o] = w[o + 5] = w[o + 10] = 1;
        w[o + 1] = w[o + 2] = w[o + 4] = w[o + 6] = w[o + 8] = w[o + 9] = 0;
      }
      if (reset & 2) w[o + 3] = 0;
      if (reset & 4) w[o + 7] = 0;
      if (reset & 8) w[o + 11] = 0;
    }
    // Children can themselves carry an animated model. Evaluate parent
    // joints in tree order, also when sampling a particle's birth frame.
    const rig = this.earlyRig[i];
    if (rig !== undefined) this.evaluateRig(rig, t, w);
  }

  /** The nodes that decide where `node` is, itself last. */
  ancestry(node: number): Uint16Array {
    const found = new Set<number>();
    const visit = (i: number): void => {
      if (i < 0 || found.has(i)) return;
      const { parent, follow } = this.meta.nodes[i];
      visit(parent);
      visit(follow ?? -1);
      visit(this.meta.nodes[i].faceEye ?? -1);
      found.add(i);
    };
    visit(node);
    return Uint16Array.from(found);
  }

  /** Writes the world matrix the last node of an `ancestry` has at any frame; `world` stays as it is. */
  worldAt(chain: Uint16Array, frame: number, out: Float64Array, offset: number): void {
    const past = this.past;
    for (let i = 0; i < chain.length; i++) this.place(chain[i], frame, past);
    const o = chain[chain.length - 1] * 12;
    for (let k = 0; k < 12; k++) out[offset + k] = past[o + k];
  }

  // 0x14554a0: each duration belongs to the destination. Registration
  // leaves the last key as the initial value, also on the first cycle.
  private evaluateFilter(t: number): void {
    const track = this.meta.filterTrack;
    if (!track) return;
    const keys = track.keys;
    if (track.loop) {
      let period = 0;
      for (let i = 0; i < keys.length; i += 9) period += keys[i];
      if (period > 0) t %= period;
    }
    let prev = keys.length - 9;
    for (let i = 0; i < keys.length; i += 9) {
      if (t < keys[i]) {
        const f = t / keys[i];
        for (let k = 1; k <= 8; k++) {
          const a = keys[prev + k];
          this.filter[k - 1] = a + f * (keys[i + k] - a);
        }
        return;
      }
      t -= keys[i];
      prev = i;
    }
    for (let k = 1; k <= 8; k++) this.filter[k - 1] = keys[prev + k];
  }

  evaluate(frame: number): void {
    const { nodes, rigs, poses, slots } = this.meta;
    const t = Math.max(0, frame);
    this.evaluateFilter(t);
    for (let i = 0; i < nodes.length; i++) this.place(i, t, this.world);

    for (let r = 0; r < rigs.length; r++) {
      if (this.earlyRig[rigs[r].node] !== r) this.evaluateRig(r, t, this.world);
    }

    const data = this.data;
    const m = this.local;
    for (let p = 0; p < poses.length; p++) {
      const pose = poses[p];
      let src = this.world;
      let o = 0;
      if (pose.rig !== undefined) {
        src = this.joints;
        o = (this.rigStart[pose.rig] + pose.joint!) * 12;
      } else {
        o = pose.node! * 12;
      }
      if (pose.bind) {
        multiply(m, 0, src, o, pose.bind, 0);
        src = m;
        o = 0;
      }
      const out = p * POSE_TEXELS * 4;
      for (let k = 0; k < 12; k++) data[out + k] = src[o + k];
    }

    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s];
      const o = (this.slotBase + s * SLOT_TEXELS) * 4;
      this.nodeColor(slot.node, t);
      data[o] = this.rgba[0];
      data[o + 1] = this.rgba[1];
      data[o + 2] = this.rgba[2];
      data[o + 3] = this.rgba[3];
      let u0 = 0, v0 = 0, u1 = 0, v1 = 0;
      let us = 0, vs = 0, un = 0, vn = 0;
      const split = slot.mapScroll === true;
      if (slot.patternTextures) {
        this.images[s] = -1;
        data[o + 27] = 0;
      }
      if (slot.uv) {
        for (let k = 0; k < slot.uv.length; k++) {
          const track = slot.uv[k];
          if (track.s >= 0 && track.s !== this.state) continue;
          const now = track.s < 0 ? this.elapsed : this.stateTime;
          const v = track.v;
          if (track.k === 0) {
            // Columns, rows, frames per cell, first and last cell.
            const steps = Math.floor(now / v[2]);
            const pattern = track.pattern && this.patterns.get(track);
            const cell = pattern ? pattern.cell(track, steps) : v[3] + (steps % (v[4] - v[3] + 1));
            if (pattern) {
              const image = slot.patternTextures![pattern.index];
              this.images[s] = image;
              // Negative wind flag encodes the selected quad layer plus one.
              data[o + 27] = -1 - image;
            }
            u0 = u1 = (cell % v[0]) / v[0];
            v0 = v1 = Math.floor(cell / v[0]) / v[1];
          } else if (track.k === 1) {
            u0 = u1 = v[0];
            v0 = v1 = v[1];
          } else {
            if (split) {
              const du = v[0] * now, dv = v[1] * now;
              const layer = track.layer ?? -1;
              if (layer < 0 || layer === 0) { u0 += du; v0 += dv; }
              if (layer < 0 || layer === 1) { u1 += du; v1 += dv; }
              if (layer < 0 || layer === 2) { us += du; vs += dv; }
              if (layer < 0 || layer === 3) { un += du; vn += dv; }
              continue;
            }
            if (track.layer !== 1) {
              u0 += v[0] * now;
              v0 += v[1] * now;
            }
            if (track.layer !== 0) {
              u1 += v[0] * now;
              v1 += v[1] * now;
            }
          }
        }
      }
      if (slot.clip) {
        const play = this.activePlay(slot.clip.plays);
        if (play) {
          const at = this.clipFrame(slot.node, play, slot.clip.length);
          const [first, second] = slot.clip.layers;
          if (first) {
            if (first[0]) u0 += sampleStageCurve(first[0], at);
            if (first[1]) v0 += sampleStageCurve(first[1], at);
          }
          if (second) {
            if (second[0]) u1 += sampleStageCurve(second[0], at);
            if (second[1]) v1 += sampleStageCurve(second[1], at);
          }
        }
      }
      // Whole turns are invisible on repeating textures and would cost precision in long songs.
      data[o + 4] = u0 % 1;
      data[o + 5] = v0 % 1;
      data[o + 6] = u1 % 1;
      data[o + 7] = v1 % 1;
      data[o + 28] = (split ? us : u1) % 1;
      data[o + 29] = (split ? vs : v1) % 1;
      data[o + 30] = (split ? un : u0) % 1;
      data[o + 31] = (split ? vn : v0) % 1;
    }
  }

  /** Colour of a node at a frame; the returned buffer is reused. */
  color(node: number, frame: number): Float64Array {
    this.nodeColor(node, Math.max(0, frame));
    return this.rgba;
  }

  /** Colour of a light or fog node: alpha divides the channels, so a low alpha is a light beyond white. */
  light(node: number, frame: number): Float64Array {
    const c = this.color(node, frame);
    const scale = 1 / Math.max(0.001, c[3]);
    for (let i = 0; i < 3; i++) c[i] *= scale;
    return c;
  }

  localFrame(index: number, frame: number): number {
    const { rate, birth = 0 } = this.meta.nodes[index];
    const age = Math.max(0, frame - birth);
    if (!rate) return age;
    const fast = rate[1] === null ? age : Math.min(age, Math.max(0, rate[1] - birth));
    return age + (rate[0] - 1) * fast;
  }

  /** Convert a particle's birth time back to the frame used by the whole transform chain. */
  stageFrame(index: number, local: number): number {
    const { rate, birth = 0 } = this.meta.nodes[index];
    if (!rate) return birth + local;
    const fast = rate[1] === null ? Infinity : Math.max(0, rate[1] - birth);
    return birth + (local <= fast * rate[0] ? local / rate[0] : local - fast * (rate[0] - 1));
  }

  private enter(node: number, t: number): void {
    const timers = this.meta.timers;
    if (timers && t > timers.through) {
      this.tail ??= new TimerTail(this.meta, timers);
      this.tail.advance(t);
    }
    const states = this.tail?.histories[node] ?? this.meta.nodes[node].states;
    this.previous = -1;
    this.entry = 0;
    this.state = -1;
    this.stateTime = this.elapsed = this.localFrame(node, t);
    if (!states) return;
    let lo = 0;
    let hi = states.length / 2;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (states[mid * 2] <= t) lo = mid;
      else hi = mid;
    }
    this.entry = lo;
    if (lo > 0) this.previous = states[lo * 2 - 1];
    this.state = states[lo * 2 + 1];
    this.stateTime = this.elapsed - this.localFrame(node, states[lo * 2]);
  }

  private clipFrame(node: number, play: StageTrackPlay, length: number): number {
    const time = play.s < 0 ? this.elapsed : this.stateTime;
    if (!play.seed) return stageClipFrame(play, length, time);
    const states = this.tail?.histories[node] ?? this.meta.nodes[node].states;
    return this.motion.get(play)!.frame(length, time, this.entry, states);
  }

  private activePlay(plays: readonly StageTrackPlay[]): StageTrackPlay | null {
    for (let i = 0; i < plays.length; i++) if (plays[i].s < 0 || plays[i].s === this.state) return plays[i];
    return null;
  }

  private nodeColor(index: number, t: number): void {
    const node = this.meta.nodes[index];
    const out = this.rgba;
    for (let c = 0; c < 4; c++) out[c] = node.color[c];
    this.enter(index, t);
    if ((node.birth !== undefined && t < node.birth) || (node.stop !== undefined && t >= node.stop)) {
      out[3] = -1; // skip emitters and pictures, clip model vertices including depth passes
      return;
    }
    const zColor = node.zColor;
    if (zColor && (zColor.s < 0 || zColor.s === this.state)) {
      // 0x14b3650 clamps outside the first and last Z keys.
      const keys = zColor.keys, z = this.world[index * 12 + 11];
      let b = 0;
      while (b + 5 < keys.length && z > keys[b]) b += 5;
      const a = b && z < keys[b] ? b - 5 : b;
      const u = a === b ? 0 : Math.fround((z - keys[a]) / (keys[b] - keys[a]));
      for (let c = 0; c < 4; c++) {
        const from = keys[a + c + 1], to = keys[b + c + 1];
        out[c] = (from === to ? from : Math.trunc(Math.fround(Math.fround((1 - u) * from)
          + Math.fround(u * to)))) / 255;
      }
    }
    if (!node.colors) return;
    for (let i = 0; i < node.colors.length; i++) {
      const track = node.colors[i];
      if (track.s >= 0 && track.s !== this.state) continue;
      let keys = track.keys;
      const last = keys.length - 6;
      let now = track.s < 0 ? this.elapsed : this.stateTime;
      if (track.hold) {
        for (const prior of node.colors) {
          if (prior.s !== this.previous) continue;
          for (let c = 0; c < 4; c++) if ((track.mask >> c) & 1) out[c] = prior.keys[6 + c];
        }
        const fade = keys[10];
        const mix = now < keys[4] ? 0 : fade > 0 ? Math.min(1, (now - keys[4]) / fade) : 1;
        for (let c = 0; c < 4; c++) if ((track.mask >> c) & 1) out[c] += (keys[6 + c] - out[c]) * mix;
        continue;
      }
      if (track.pulseFrom) {
        // MomMaterial uses a 16-bit angle and truncates each interpolated byte.
        const wave = pulseWave(now, keys[5]);
        for (let c = 0; c < 4; c++) {
          if (!((track.mask >> c) & 1)) continue;
          const a = Math.round(track.pulseFrom[c] * 255);
          const b = Math.round(keys[c] * 255);
          out[c] = Math.trunc(Math.fround((a + b) * 0.5 + Math.fround((b - a) * 0.5 * wave))) / 255;
        }
        continue;
      }
      let total = 0;
      for (let k = 4; k < keys.length; k += 6) total += keys[k];
      const wrapped = track.loop === true && total > 0 && now >= total;
      const rolls = track.roll && this.rolls.get(track);
      if (rolls) {
        let cycle = wrapped ? Math.floor(now / total) : 0;
        if (track.s >= 0 && this.entry) {
          const states = this.tail?.histories[index] ?? node.states!;
          for (let j = 0; j < 2 * this.entry; j += 2) {
            if (states[j + 1] !== track.s) continue;
            const span = states[j + 2] - states[j];
            cycle += track.loop && total > 0 ? Math.ceil(span / total) : 1;
          }
        }
        keys = rolls.sample(cycle);
      }
      if (wrapped) now %= total;
      let key = 0;
      while (key < last && now >= keys[key + 4]) {
        now -= keys[key + 4];
        key += 6;
      }
      const frames = keys[key + 4];
      const share = frames > 0 && now < frames ? now / frames : 1;
      for (let c = 0; c < 4; c++) {
        if (!((track.mask >> c) & 1)) continue;
        const from = key > 0 ? keys[key - 6 + c] : wrapped ? (rolls ? rolls.last[c] : keys[last + c]) : track.init ? track.init[c] : node.color[c];
        const period = keys[key + 5];
        const target = period > 0 ? keys[key + c] * (0.5 + 0.5 * Math.cos((TAU * t) / period)) : keys[key + c];
        out[c] = from + (target - from) * share;
      }
    }
  }

  private applyOp(op: StageTransformOp, t: number): void {
    const v = this.vec;
    const p = op.v;
    if (op.k === 5) {
      this.op.set(p);
      return;
    }
    if (op.k === 4) {
      const ch = op.channels!;
      identity(this.op);
      const m = this.op;
      const c = this.trs;
      for (let i = 0; i < 9; i++) {
        const keys = ch[i];
        c[i] = keys ? sampleParametric(keys, t) : i < 6 ? 0 : 1;
      }
      m[3] = c[0];
      m[7] = c[1];
      m[11] = c[2];
      rotation(m, c[3], c[4], c[5]);
      scaleColumns(m, c[6], c[7], c[8]);
      return;
    }
    if (op.k === 0) {
      v[0] = p[0];
      v[1] = p[1];
      v[2] = p[2];
    } else if (op.k === 1) {
      let now = Math.max(0, t - (op.from ?? 0));
      if (op.to !== undefined) now = Math.min(now, Math.max(0, op.to - (op.from ?? 0)));
      const unit = op.p === 2 ? 1 : 0;
      for (let i = 0; i < 3; i++) v[i] = unit + p[i] * now + 0.5 * p[i + 3] * now * now;
    } else if (op.k === 2) {
      const w = 0.5 + 0.5 * Math.cos((TAU * t) / op.period!);
      for (let i = 0; i < 3; i++) v[i] = p[i + 3] + (p[i] - p[i + 3]) * w;
    } else {
      v[0] = v[1] = v[2] = op.p === 2 ? 1 : 0;
      let now = t, cycles = 0;
      if (op.loop) {
        let total = 0;
        for (let k = 3; k < p.length; k += 6) total += Math.max(0, p[k]);
        if (op.accumulate && total > 0) {
          // 0x14a3b91 samples the endpoint, then 0x14a29a5 saves the
          // composed matrix for the next update. AFNC time is in 60 Hz ticks.
          cycles = Math.floor(now / (total + 1));
          now -= cycles * (total + 1);
        } else if (total > 0) now %= total;
      }
      for (let k = 0; k < p.length; k += 6) {
        const frames = p[k + 3];
        const share = frames <= 0 ? 1 : ease(Math.min(1, now / frames), p[k + 4], p[k + 5]);
        for (let i = 0; i < 3; i++) v[i] += (p[k + i] - v[i]) * share;
        now -= Math.max(0, frames);
        if (now < 0) break;
      }
      if (cycles) {
        for (let i = 0; i < 3; i++) v[i] += cycles * p[p.length - 6 + i];
      }
    }
    const m = this.op;
    identity(m);
    if (op.p === 0) {
      m[3] = v[0];
      m[7] = v[1];
      m[11] = v[2];
    } else if (op.p === 1) {
      rotation(m, v[0], v[1], v[2]);
    } else {
      m[0] = v[0];
      m[5] = v[1];
      m[10] = v[2];
    }
  }

  private evaluateRig(index: number, t: number, world: Float64Array): void {
    const rig = this.meta.rigs[index];
    const start = this.rigStart[index];
    this.enter(rig.node, t);
    const play = this.activePlay(rig.plays);
    const at = play ? this.clipFrame(rig.node, play, rig.length) : 0;
    const trs = this.trs;
    const m = this.op;
    for (let j = 0; j < rig.joints.length; j++) {
      const joint = rig.joints[j];
      for (let c = 0; c < 10; c++) {
        const curve = play && joint.curves ? joint.curves[c] : null;
        trs[c] = curve ? sampleStageCurve(curve, at) : joint.rest[c];
      }
      const n = 1 / (Math.hypot(trs[6], trs[7], trs[8], trs[9]) || 1);
      const x = trs[6] * n, y = trs[7] * n, z = trs[8] * n, w = trs[9] * n;
      m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w); m[3] = trs[0];
      m[4] = 2 * (x * y + z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z - x * w); m[7] = trs[1];
      m[8] = 2 * (x * z - y * w); m[9] = 2 * (y * z + x * w); m[10] = 1 - 2 * (x * x + y * y); m[11] = trs[2];
      scaleColumns(m, trs[3], trs[4], trs[5]);
      const o = (start + j) * 12;
      if (joint.parent >= 0) {
        multiply(this.joints, o, this.joints, (start + joint.parent) * 12, m, 0);
      } else if (joint.above) {
        multiply(this.joints, o, world, rig.node * 12, joint.above, 0);
        multiply(this.joints, o, this.joints, o, m, 0);
      } else {
        multiply(this.joints, o, world, rig.node * 12, m, 0);
      }
    }
  }
}

// 0x14ae2f0 and 0x14ae8b0. All stage turn tracks have a zero distance offset.
function faceCamera(w: Float64Array, o: number, x: number, y: number, z: number,
                    mode: number, m: Float64Array): void {
  if (mode === 1) {
    const length = Math.hypot(x, y, z), horizontal = Math.hypot(x, z);
    if (!horizontal) return;
    w[o] = z / horizontal; w[o + 4] = 0; w[o + 8] = -x / horizontal;
    w[o + 1] = 0; w[o + 5] = 1; w[o + 9] = 0;
    w[o + 2] = x / length; w[o + 6] = y / length; w[o + 10] = z / length;
    return;
  }
  // The direction is transformed by the inverse linear part before rotation.
  const a = w[o], b = w[o + 1], c = w[o + 2];
  const d = w[o + 4], e = w[o + 5], f = w[o + 6];
  const g = w[o + 8], h = w[o + 9], i = w[o + 10];
  const det = a * (e*i - f*h) + b * (f*g - d*i) + c * (d*h - e*g);
  if (!det) return;
  const u = ((e*i - f*h)*x + (c*h - b*i)*y + (b*f - c*e)*z) / det;
  const v = ((f*g - d*i)*x + (a*i - c*g)*y + (c*d - a*f)*z) / det;
  const r = ((d*h - e*g)*x + (b*g - a*h)*y + (a*e - b*d)*z) / det;
  const length = Math.hypot(u, v, r);
  if (!length) return;
  x = u / length; y = v / length; z = r / length;
  identity(m);
  // Shortest arc from +Z. At the antipode the game turns half a revolution around Y.
  if (Math.sqrt(2 + 2 * z) < 0.01) {
    m[0] = m[10] = -1;
  } else {
    const inv = 1 / (1 + z);
    m[0] = 1 - x*x*inv; m[1] = m[4] = -x*y*inv; m[5] = 1 - y*y*inv;
    m[2] = x; m[6] = y; m[8] = -x; m[9] = -y; m[10] = z;
  }
  multiply(w, o, w, o, m, 0);
}

function identity(m: Float64Array): void {
  m.fill(0);
  m[0] = m[5] = m[10] = 1;
}

/** Sets the 3x3 part to a rotation about X, then Y, then Z (degrees). */
function rotation(m: Float64Array, x: number, y: number, z: number): void {
  const cx = Math.cos(x * DEG), sx = Math.sin(x * DEG);
  const cy = Math.cos(y * DEG), sy = Math.sin(y * DEG);
  const cz = Math.cos(z * DEG), sz = Math.sin(z * DEG);
  m[0] = cz * cy; m[1] = cz * sy * sx - sz * cx; m[2] = cz * sy * cx + sz * sx;
  m[4] = sz * cy; m[5] = sz * sy * sx + cz * cx; m[6] = sz * sy * cx - cz * sx;
  m[8] = -sy; m[9] = cy * sx; m[10] = cy * cx;
}

function scaleColumns(m: Float64Array, x: number, y: number, z: number): void {
  for (let r = 0; r < 12; r += 4) {
    m[r] *= x;
    m[r + 1] *= y;
    m[r + 2] *= z;
  }
}

type MapSource = { node: number; mask: number; width: number; height: number };
type ShadowLight = MapSource & {
  kind: 'shadow'; projection: number; softness: number; edgeHide: boolean; colorMode: number;
  cascades: number; depths: number[]; length: number; bias: number; slope: number; alphaRef: number;
  specular: number[]; shadowColor: number[];
};
export type StageLightMap = ShadowLight | (MapSource & {
  kind: 'reflection'; divisor: number; refractive: number; hdr: boolean; clip: boolean;
});

declare module '../types.js' {
  interface StageSceneMetadata { lightMap?: StageLightMap }
  /** Visible to reflection, caster, receiver, double-sided and no environment override, in ascending bit order. */
  interface StageSceneSlot { mapFlags?: number }
}

/** P V (I - 2 [n,0] plane^T), in column-major order. AllEnvMirror keeps the main eye. */
function mirror(out: Float32Array, pv: Float32Array, plane: Float32Array): void {
  for (let r = 0; r < 4; r++) {
    const s = 2 * (pv[r] * plane[0] + pv[r + 4] * plane[1] + pv[r + 8] * plane[2]);
    for (let c = 0; c < 4; c++) out[4 * c + r] = pv[4 * c + r] - s * plane[c];
  }
}

/** Only allocated for scenes with a secondary camera. Matrices here exclude raster half-pixel offsets. */
export class StageMapCamera {
  readonly plane = new Float32Array(4);
  readonly first = new Float32Array(16);
  readonly second = new Float32Array(16);
  private readonly bounds = new Float64Array(6);
  private readonly radii = new Float32Array(2);

  update(map: StageLightMap, world: Float64Array, eye: Float32Array, view: Float32Array,
         proj: Float32Array, viewProj: Float32Array): void {
    const i = map.node * 12;
    const p = this.plane;
    // 0x6cd309: Direction is the transformed local -Z.
    const scale = -1 / (Math.hypot(world[i + 2], world[i + 6], world[i + 10]) || 1);
    p[0] = world[i + 2] * scale;
    p[1] = world[i + 6] * scale;
    p[2] = world[i + 10] * scale;
    p[3] = -(p[0] * world[i + 3] + p[1] * world[i + 7] + p[2] * world[i + 11]);
    if (map.kind === 'reflection') {
      mirror(this.first, viewProj, p);
    } else {
      this.cascade(this.first, 0, map, eye, view, proj);
      this.cascade(this.second, 1, map, eye, view, proj);
    }
  }

  private cascade(m: Float32Array, i: number, map: ShadowLight, eye: Float32Array,
                  v: Float32Array, proj: Float32Array): void {
    const a = map.depths[i], b = map.depths[i + 1];
    const n = this.plane;
    const fx = -v[2], fy = -v[6], fz = -v[10];
    if (map.projection === 0) {
      // Uniform (0x686c60). The camera clamps far before unprojecting the eight corners.
      const far = Math.max(a + 0.0001, b);
      const mid = (a + far) / 2;
      const next = Math.hypot(far / proj[0], far / proj[5], far - mid);
      // 0x686cf5..686d49 compares against the raw interval, before the camera clamp.
      if (Math.abs(this.radii[i] - next) > 0.1 * (b - a)) this.radii[i] = next;
      const radius = this.radii[i];
      const cx = eye[0] + fx * mid, cy = eye[1] + fy * mid, cz = eye[2] + fz * mid;
      const x = n[0] + 0.02, y = n[1] + 0.02, z = n[2] + 0.02;
      const inv = 1 / Math.hypot(x, y, z);
      const xy = Math.hypot(x, y);
      const depth = 2 * radius + map.length;
      // Up = +Z. Ortho width and height = 2r, depth range = [0, 4r + 2 length].
      m[0] = -y / xy / radius; m[4] = x / xy / radius; m[8] = 0;
      m[1] = -x * z * inv / xy / radius; m[5] = -y * z * inv / xy / radius; m[9] = xy * inv / radius;
      m[2] = -x * inv / depth; m[6] = -y * inv / depth; m[10] = -z * inv / depth;
      m[3] = m[7] = m[11] = 0; m[15] = 1;
      // Project world origin and snap upwards to a texel (0x68715d, 0x68717b).
      m[12] = Math.ceil(-(m[0] * cx + m[4] * cy) * map.width / 2) * 2 / map.width;
      m[13] = Math.ceil(-(m[1] * cx + m[5] * cy + m[9] * cz) * map.height / 2) * 2 / map.height;
      m[14] = -(m[2] * cx + m[6] * cy + m[10] * cz) - radius / depth;
      return;
    }

    // LSPSM, non-parallel branch used by 000063 (0x686728). The up axis is the
    // main forward vector projected onto the plane perpendicular to the light.
    const cosine = -(fx * n[0] + fy * n[1] + fz * n[2]);
    if (Math.abs(cosine) > 0.97) {
      // 0x686775 exits before the warp. Its alternate orthographic fit isn't exported.
      // Reject the cascade in both clip space and the receiver's diamond test.
      m.fill(0);
      m[12] = 2;
      m[15] = 1;
      return;
    }
    const sine = Math.sqrt(1 - cosine * cosine);
    const ux = (fx + cosine * n[0]) / sine;
    const uy = (fy + cosine * n[1]) / sine;
    const uz = (fz + cosine * n[2]) / sine;
    const rx = uy * n[2] - uz * n[1], ry = uz * n[0] - ux * n[2], rz = ux * n[1] - uy * n[0];
    const near = cosine < 0 ? 0.1 + 0.4 * (1 - cosine) : 0.5;
    // In this scene the lower bound on the extent exceeds the entire frustum.
    const extent = 100000 + Math.max(0, 0.4 - cosine) * 1000000;
    const k = near / sine;
    const d = (k + Math.sqrt(k * (sine * extent + k))) / sine;
    const scale = (d + extent) / extent;
    // Light-view (x,y,z) -> (x, scale*(y-d), -z, y), 0x6868f5.
    const shift = near + d;
    m[0] = rx; m[4] = ry; m[8] = rz;
    m[12] = -(rx * eye[0] + ry * eye[1] + rz * eye[2]);
    m[3] = ux; m[7] = uy; m[11] = uz;
    m[15] = shift - ux * eye[0] - uy * eye[1] - uz * eye[2];
    m[1] = scale * ux; m[5] = scale * uy; m[9] = scale * uz;
    m[13] = scale * (m[15] - d);
    m[2] = -n[0]; m[6] = -n[1]; m[10] = -n[2];
    m[14] = n[0] * eye[0] + n[1] * eye[1] + n[2] * eye[2];

    // 0x68763f..687838: frustum faces plus near centre extruded towards the light.
    const low = Math.max(0.0001, Math.min(a, b));
    const high = Math.max(low + 0.0001, a, b);
    const bounds = this.bounds;
    for (let j = 0; j <= 8; j++) {
      const z = j >= 4 && j < 8 ? high : low;
      const x = j === 8 ? 0 : (j & 2 ? z : -z) / proj[0];
      const y = j === 8 ? 0 : (j & 1 ? z : -z) / proj[5];
      const h = j === 8 ? map.length : 0;
      const px = fx * z + v[0] * x + v[1] * y + n[0] * h;
      const py = fy * z + v[4] * x + v[5] * y + n[1] * h;
      const pz = fz * z + v[8] * x + v[9] * y + n[2] * h;
      const w = ux * px + uy * py + uz * pz + shift;
      for (let r = 0; r < 3; r++) {
        const t = r === 0 ? rx * px + ry * py + rz * pz :
          r === 1 ? scale * (w - d) : -(n[0] * px + n[1] * py + n[2] * pz);
        // 0x6835e7 seeds both extrema before division. The first corner also
        // occurs on the side faces and participates in the divided bounds.
        if (j === 0) bounds[r] = bounds[r + 3] = t;
        bounds[r] = Math.min(bounds[r], t / w);
        bounds[r + 3] = Math.max(bounds[r + 3], t / w);
      }
    }
    // Crop after the perspective warp (0x683f30), converting Z to WebGL [-w,w].
    for (let r = 0; r < 3; r++) {
      const lo = bounds[r], hi = bounds[r + 3];
      for (let c = 0; c < 16; c += 4) m[c + r] = (2 * m[c + r] - (hi + lo) * m[c + 3]) / (hi - lo);
    }
  }
}
