import type { StageSceneMetadata, StageTrackPlay, StageTransformOp } from '../types.js';

/** Texels of one pose (rows of a 3x4 matrix) and of one slot (colour, texture offsets). */
export const POSE_TEXELS = 3;
export const SLOT_TEXELS = 2;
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

  private readonly meta: StageSceneMetadata;
  private readonly rigStart: number[] = [];
  private readonly joints: Float64Array;
  private readonly local = new Float64Array(12);
  private readonly op = new Float64Array(12);
  private readonly vec = new Float64Array(3);
  private readonly rgba = new Float64Array(4);
  private readonly trs = new Float64Array(10);
  private state = -1;
  private stateTime = 0;

  constructor(meta: StageSceneMetadata) {
    this.meta = meta;
    this.world = new Float64Array(meta.nodes.length * 12);
    let joints = 0;
    for (const rig of meta.rigs) {
      this.rigStart.push(joints);
      joints += rig.joints.length;
    }
    this.joints = new Float64Array(joints * 12);
    this.slotBase = meta.poses.length * POSE_TEXELS;
    const texels = this.slotBase + meta.slots.length * SLOT_TEXELS;
    this.dataRows = Math.max(1, Math.ceil(texels / STAGE_DATA_WIDTH));
    this.data = new Float32Array(this.dataRows * STAGE_DATA_WIDTH * 4);
  }

  evaluate(frame: number): void {
    const { nodes, rigs, poses, slots } = this.meta;
    const t = Math.max(0, frame);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const local = this.local;
      identity(local);
      if (node.ops) {
        this.enter(i, t);
        for (let k = 0; k < node.ops.length; k++) {
          const op = node.ops[k];
          if (op.s >= 0 && op.s !== this.state) continue;
          this.applyOp(op, op.s < 0 ? t : this.stateTime);
          multiply(local, 0, local, 0, this.op, 0);
        }
      }
      if (node.parent >= 0) multiply(this.world, i * 12, this.world, node.parent * 12, local, 0);
      else this.world.set(local, i * 12);
    }

    for (let r = 0; r < rigs.length; r++) this.evaluateRig(r, t);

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
      if (slot.uv) {
        for (let k = 0; k < slot.uv.length; k++) {
          const track = slot.uv[k];
          if (track.s >= 0 && track.s !== this.state) continue;
          const now = track.s < 0 ? t : this.stateTime;
          const v = track.v;
          if (track.k === 0) {
            const cell = Math.floor(now / v[1]) % (v[2] + 1);
            u0 = u1 = (cell % v[0]) / v[0];
            v0 = v1 = Math.floor(cell / v[0]) / v[0];
          } else if (track.k === 1) {
            u0 = u1 = v[0];
            v0 = v1 = v[1];
          } else {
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
          const at = stageClipFrame(play, slot.clip.length, play.s < 0 ? t : this.stateTime);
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
    }
  }

  /** Colour of a node at a frame; the returned buffer is reused. */
  color(node: number, frame: number): Float64Array {
    this.nodeColor(node, Math.max(0, frame));
    return this.rgba;
  }

  private enter(node: number, t: number): void {
    const states = this.meta.nodes[node].states;
    this.state = -1;
    this.stateTime = t;
    if (!states) return;
    let lo = 0;
    let hi = states.length / 2;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (states[mid * 2] <= t) lo = mid;
      else hi = mid;
    }
    this.state = states[lo * 2 + 1];
    this.stateTime = t - states[lo * 2];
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
    if (!node.colors) return;
    for (let i = 0; i < node.colors.length; i++) {
      const track = node.colors[i];
      if (track.s >= 0 && track.s !== this.state) continue;
      const keys = track.keys;
      const last = keys.length - 6;
      let now = track.s < 0 ? t : this.stateTime;
      let total = 0;
      for (let k = 4; k < keys.length; k += 6) total += keys[k];
      const wrapped = track.loop === true && total > 0 && now >= total;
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
        const from = key > 0 ? keys[key - 6 + c] : wrapped ? keys[last + c] : track.init ? track.init[c] : node.color[c];
        const period = keys[key + 5];
        const target = period > 0 ? keys[key + c] * (0.5 + 0.5 * Math.cos((TAU * t) / period)) : keys[key + c];
        out[c] = from + (target - from) * share;
      }
    }
  }

  private applyOp(op: StageTransformOp, t: number): void {
    const v = this.vec;
    const p = op.v;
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
      let now = t;
      for (let k = 0; k < p.length; k += 6) {
        const frames = p[k + 3];
        const share = frames <= 0 ? 1 : ease(Math.min(1, now / frames), p[k + 4], p[k + 5]);
        for (let i = 0; i < 3; i++) v[i] += (p[k + i] - v[i]) * share;
        now -= Math.max(0, frames);
        if (now < 0) break;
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

  private evaluateRig(index: number, t: number): void {
    const rig = this.meta.rigs[index];
    const start = this.rigStart[index];
    this.enter(rig.node, t);
    const play = this.activePlay(rig.plays);
    const at = play ? stageClipFrame(play, rig.length, play.s < 0 ? t : this.stateTime) : 0;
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
        multiply(this.joints, o, this.world, rig.node * 12, joint.above, 0);
        multiply(this.joints, o, this.joints, o, m, 0);
      } else {
        multiply(this.joints, o, this.world, rig.node * 12, m, 0);
      }
    }
  }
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
