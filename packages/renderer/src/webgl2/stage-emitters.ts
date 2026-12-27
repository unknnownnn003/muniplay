type V = number[];
type Base = { blend: number; baseColor: V; noDepthTest?: boolean };
type Vertex = { xyz: V; color: V };
type Trail = { mode: number; history: number; segments: number; span: number; alpha: V } & (
  | { kind: 102; ends: Vertex[] }
  | { kind: 103; width: V }
);
type Mesh =
  | { kind: 204; vertices: (Vertex & { uv: V })[] }
  | { kind: 106; shape: number; dimensions: V; alpha: V; uvMode: number; reverseLayer: boolean };
type Range3 = { a: V; b: V; mode: number };
type Key = Range3 & { duration: number; period: number; phase: number; fade?: boolean };
type Particles = (
  | { kind: 205; screen: false }
  | { kind: 209; screen: true }
  | { kind: 6001008; screen: false; rate: number; fadeFar?: number }
) & {
  distribution: number;
  extent: V;
  spacing: number;
  space: number;
  doublePool: boolean;
  capacity: number;
  enabled: boolean;
  warmup: number;
  interval: V;
  batch: V;
  lifetime: number;
  width: V;
  height: V;
  angle: V;
  spin: V;
  billboard: boolean;
  sortDepth: boolean;
  align: boolean;
  loopColor: boolean;
  scaleSize: boolean;
  loopSize: boolean;
  loopSpeed: boolean;
  atlas: { cols: number; rows: number; mode: number; last: number; step: number; loop: boolean };
  colors: Key[];
  sizes: Key[];
  motion: (Range3 & { start: number; limit: number; variant: number; period: number })[];
  drift: (Range3 & { duration: number })[];
  speed: { value: number; duration: number }[];
};
export type StageEmitterSpec = Base & (Particles | Trail | Mesh);
export const EMITTER_VERTEX_WORDS = 6;
export interface StageEmitterFrame {
  frame: number;
  worldAt(frame: number, out: Float64Array): void;
  /** Evaluated node color including the material base. */
  color: ArrayLike<number>;
  cameraEye: ArrayLike<number>;
  cameraRight: ArrayLike<number>;
  cameraUp: ArrayLike<number>;
}
const TAU = 2 * Math.PI,
  UNIT = TAU / 65536;
const strip = [0, 1, 2, 2, 1, 3];
const cycle = 512;
// Five minutes includes the stage lead and the whole song.
const pathFrames = 5 * 60 * 60;
const mix = (x: number, y: number, t: number) => x + (y - x) * t;
function rand(id: number, channel: number) {
  let x = id ^ Math.imul(channel + 1, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function pick(pair: V, id: number, c: number) {
  return pair[1] < 0 ? pair[0] : mix(pair[0], pair[1], rand(id, c));
}
function point(m: Float64Array, k: number, x: number, y: number, z: number) {
  return m[k] * x + m[k + 1] * y + m[k + 2] * z + m[k + 3];
}
function norm(x: number, y: number, z: number) {
  return Math.sqrt(x * x + y * y + z * z);
}
function target(key: Key, t: number, k: number, id: number) {
  if (key.mode === 1) return mix(key.a[k], key.b[k], rand(id, 40 + k));
  if (key.mode !== 4) return key.a[k];
  const angle = Math.trunc(((key.phase + (360 * t) / Math.max(1, key.period)) * 65536) / 360);
  return mix(key.b[k], key.a[k], (1 + Math.sin(angle * UNIT)) / 2);
}
function curve(keys: Key[], age: number, loop: boolean, k: number, id: number) {
  if (loop) {
    let period = 0;
    for (let j = 1; j < keys.length; j++) period += keys[j].duration;
    if (period > 0) age %= period;
  }
  let j = 1;
  for (; j < keys.length; j++) {
    const key = keys[j];
    if (age < key.duration) {
      const b = target(key, age, k, id + j);
      return key.fade === false
        ? b
        : mix(target(keys[j - 1], keys[j - 1].duration, k, id + j - 1), b, age / key.duration);
    }
    age -= key.duration;
  }
  return target(keys[j - 1], age, k, id + j - 1);
}
function segments(s: Trail) {
  return s.mode ? s.segments : Math.min(s.history - 1, s.segments);
}
function budget(s: StageEmitterSpec) {
  switch (s.kind) {
    case 6001008:
      // Bound the buffer by the live interval, even for a 100000-entry pool.
      return 6 * Math.min(s.capacity, Math.ceil(s.lifetime * s.rate));
    case 205:
    case 209:
      return s.capacity * 6 * (s.doublePool ? 2 : 1);
    case 102:
    case 103:
      return segments(s) * 6;
    case 204:
      return (s.vertices.length - 2) * 3;
    case 106:
      return s.shape === 1
        ? 36
        : 6 *
            Math.trunc(s.dimensions[2]) *
            (s.shape === 0 ? Math.trunc(s.dimensions[1]) : s.shape === 3 && s.reverseLayer ? 2 : 1);
  }
}
export class StageEmitter {
  readonly maxVertices: number;
  private readonly spec: StageEmitterSpec;
  private readonly seed: number;
  private readonly world = new Float64Array(12);
  private readonly birth = new Float64Array(12);
  private readonly prev = new Float64Array(12);
  private readonly older = new Float64Array(12);
  private readonly scratch = new Float64Array(12);
  private readonly pathEvents: Float64Array;
  private pathSize = -1;
  private pathPeriod = 0;
  private readonly times = new Float64Array(cycle + 1);
  private readonly data: Float64Array;
  private basicScale = 1;
  private readonly history: Float64Array;
  private readonly depth: Float64Array;
  private readonly order: Uint32Array;
  private readonly weights: Float64Array;
  constructor(spec: StageEmitterSpec, seed: number) {
    this.pathEvents = new Float64Array('distribution' in spec && spec.distribution === 6 ? 3 * pathFrames : 0);
    this.spec = spec;
    this.seed = seed | 0;
    this.maxVertices = budget(spec);
    this.data = new Float64Array(this.maxVertices * 6);
    this.history = new Float64Array('history' in spec ? spec.history * 6 : 0);
    this.depth = new Float64Array(this.maxVertices / 6);
    this.order = new Uint32Array(this.depth.length);
    this.weights = new Float64Array('motion' in spec ? (Math.ceil(spec.lifetime) + 2) * spec.motion.length : 0);
    if ('motion' in spec) {
      const s = spec;
      this.times[0] = Math.max(0, Math.floor(pick(s.interval, seed, 0) - s.interval[0]));
      for (let j = 0; j < cycle; j++)
        this.times[j + 1] = this.times[j] + 1 + Math.floor(pick(s.interval, seed, j + 1));
      // Integrate each motion basis once at integer dt.
      let key = 1,
        t = 0;
      for (let a = 0; a <= s.lifetime; a++, t++) {
        while (key < s.speed.length && t >= s.speed[key].duration) {
          t -= s.speed[key++].duration;
          if (key === s.speed.length && s.loopSpeed && s.speed[key - 1].duration > 0) key = 1;
        }
        const v = s.speed[key - 1].value,
          speed = key === s.speed.length ? v : mix(v, s.speed[key].value, t / s.speed[key].duration);
        for (let j = 0; j < s.motion.length; j++) {
          const m = s.motion[j],
            i = a * s.motion.length + j;
          this.weights[i + s.motion.length] =
            this.weights[i] + (a < m.start ? 0 : speed * (m.mode === 1 ? a - m.start : 1));
        }
      }
    } else if ('dimensions' in spec || spec.kind === 204) this.mesh(spec);
  }
  reset() {
    this.pathSize = -1;
  }
  private set(i: number, x: number, y: number, z: number, u: number, v: number, c: number) {
    const a = this.data,
      p = i * 6;
    a[p] = x;
    a[p + 1] = y;
    a[p + 2] = z;
    a[p + 3] = u;
    a[p + 4] = v;
    a[p + 5] = c;
  }
  private mesh(s: Mesh) {
    if (s.kind === 204) {
      for (let i = 0; i < this.maxVertices; i++) {
        const t = Math.floor(i / 3),
          j = i % 3,
          b = s.vertices[t + (t % 2 && j < 2 ? 1 - j : j)],
          p = b.xyz,
          c = b.color;
        this.set(i, p[0], p[1], p[2], b.uv[0], b.uv[1], c[0] | (c[1] << 8) | (c[2] << 16) | (c[3] << 24));
      }
      return;
    }
    const [r, h, n] = s.dimensions;
    if (s.shape === 1) {
      for (let i = 0; i < 36; i++) {
        const face = Math.floor(i / 6),
          axis = face >> 1,
          q = strip[i % 6],
          sign = face % 2 ? 1 : -1;
        this.scratch[axis] = sign / 2;
        this.scratch[(axis + 1) % 3] = sign * ((q >> 1) - 0.5);
        this.scratch[(axis + 2) % 3] = 0.5 - (q & 1);
        this.set(i, r * this.scratch[0], h * this.scratch[1], n * this.scratch[2], q >> 1, q & 1, -1);
      }
      return;
    }
    const sphere = s.shape === 0,
      ring = s.shape === 4,
      rows = sphere ? h : 1;
    for (let i = 0; i < this.maxVertices; i++) {
      const cell = Math.floor(i / 6),
        back = cell >= rows * n,
        q = strip[back ? 5 - (i % 6) : i % 6],
        side = q & 1,
        col = (cell % n) + (q >> 1),
        row = (Math.floor(cell / n) % rows) + side;
      const a = col === n ? 0 : col * Math.trunc(65536 / n) * UNIT,
        b = row === rows ? Math.PI : row * Math.trunc(32768 / rows) * UNIT;
      const radius = sphere ? r * Math.sin(b) : ring && side ? h : r;
      const y = sphere ? r * Math.cos(b) : ring ? 0 : h * (0.5 - side);
      const u = sphere && (row === 0 || row === rows) ? ((cell % n) + 0.5) / n : col / n;
      this.set(
        i,
        radius * Math.sin(a),
        y,
        radius * Math.cos(a),
        u,
        s.uvMode === 2 ? 0.5 + side * 0.5 : row / rows,
        0xffffff | (s.alpha[side] << 24),
      );
    }
  }

  private sample(x: number, k: number, last: number, smooth: boolean) {
    const a = this.history,
      i = Math.floor(x),
      p = i * 6 + k;
    if (!smooth || i === last) return a[p];
    if (last === 1) return mix(a[p], a[p + 6], x);
    // Uniform cubic Hermite with one-sided endpoint tangents.
    const t = x - i,
      b = a[p],
      c = a[p + 6];
    const d0 = i === 0 ? 1.5 * (c - b) - 0.25 * (a[p + 12] - b) : 0.5 * (c - a[p - 6]);
    const d1 = i + 1 === last ? 1.5 * (c - b) - 0.25 * (c - a[p - 6]) : 0.5 * (a[p + 12] - b);
    return b + t * (d0 + t * (3 * (c - b) - 2 * d0 - d1 + t * (2 * (b - c) + d0 + d1)));
  }
  private trail(s: Trail, state: StageEmitterFrame, frame: number) {
    const m = this.birth,
      last = s.mode ? s.history - 1 : segments(s),
      n = segments(s),
      a = this.history;
    for (let i = 0; i <= last; i++) {
      state.worldAt(Math.max(0, frame - i), m);
      for (let k = 0; k < (s.kind === 102 ? 6 : 3); k++) {
        const row = (k % 3) * 4;
        if (s.kind === 103) a[i * 6 + k] = m[row + 3];
        else {
          const p = s.ends[k < 3 ? 0 : 1].xyz;
          a[i * 6 + k] = point(m, row, p[0], p[1], p[2]);
        }
      }
    }
    const eye = state.cameraEye,
      q = this.scratch;
    let sx = state.cameraRight[0],
      sy = state.cameraRight[1],
      sz = state.cameraRight[2];
    for (let j = 0; j <= n; j++) {
      const t = j / n,
        x = (j * last) / n;
      for (let k = 0; k < 6; k++) q[k] = this.sample(x, k, last, s.mode === 1);
      if (s.kind === 103) {
        const y = j ? ((j - 1) * last) / n : last / n,
          sign = j ? -1 : 1;
        const dx = this.sample(y, 0, last, s.mode === 1) - q[0],
          dy = this.sample(y, 1, last, s.mode === 1) - q[1],
          dz = this.sample(y, 2, last, s.mode === 1) - q[2];
        const ex = eye[0] - q[0],
          ey = eye[1] - q[1],
          ez = eye[2] - q[2];
        let rx = sign * (dy * ez - dz * ey),
          ry = sign * (dz * ex - dx * ez),
          rz = sign * (dx * ey - dy * ex);
        if (norm(rx, ry, rz) < 1e-9) {
          rx = sx;
          ry = sy;
          rz = sz;
        } else {
          sx = rx;
          sy = ry;
          sz = rz;
        }
        const w = (mix(s.width[0], s.width[1], t) * 0.5) / (norm(rx, ry, rz) || 1);
        q[3] = q[0] + rx * w;
        q[4] = q[1] + ry * w;
        q[5] = q[2] + rz * w;
        q[0] -= rx * w;
        q[1] -= ry * w;
        q[2] -= rz * w;
      }
      for (let side = 0; side < 2; side++) {
        const c = s.kind === 102 ? s.ends[side].color : null,
          k = side * 3;
        const alpha = Math.trunc(mix(s.alpha[0], s.alpha[1], t));
        const color = c
          ? c[0] | (c[1] << 8) | (c[2] << 16) | (Math.trunc((c[3] * alpha) / 255) << 24)
          : 0xffffff | (alpha << 24);
        if (j < n) {
          this.set(6 * j + side, q[k], q[k + 1], q[k + 2], side, t * s.span, color);
          if (side) this.set(6 * j + 4, q[k], q[k + 1], q[k + 2], side, t * s.span, color);
        }
        if (j > 0) {
          this.set(6 * j + (side ? -1 : -4), q[k], q[k + 1], q[k + 2], side, t * s.span, color);
          if (!side) this.set(6 * j - 3, q[k], q[k + 1], q[k + 2], side, t * s.span, color);
        }
      }
    }
  }
  // Spacing and pool occupancy both depend on every previously accepted birth.
  preparePath(state: StageEmitterFrame) {
    const s = this.spec;
    if (!('distribution' in s) || s.distribution !== 6 || !s.enabled) return;
    const events = this.pathEvents, birth = this.birth, prev = this.prev;
    let used = 0, head = 0, size = 0;
    for (let t = 0; t < pathFrames; t++) {
      while (head < size && t - events[head] > s.lifetime + 1) {
        used -= events[head + 1];
        head += 3;
      }
      if (used === this.depth.length) continue;
      state.worldAt(t, birth);
      const distance = norm(birth[3] - prev[3], birth[7] - prev[7], birth[11] - prev[11]);
      if (t !== 0 && distance < s.spacing) continue;
      const requested = t === 0 ? 1 : s.spacing > 0 ? Math.trunc((s.batch[0] * distance) / s.spacing) : s.batch[0];
      const n = Math.min(this.depth.length - used, requested);
      if (n <= 0) continue;
      events[size++] = t;
      events[size++] = n;
      events[size++] = requested;
      used += n;
      prev.set(birth);
    }
    this.pathSize = size;
    // A looping transform can take several turns to repeat the spacing and pool state.
    this.pathPeriod = 0;
    for (let i = size - 6; i >= 0; i -= 3) {
      const period = events[size - 3] - events[i];
      if (period > pathFrames / 3) break;
      if (events[i + 3] + period < pathFrames) continue;
      let a = i, b = size - 3;
      while (a >= 0 && events[b] - events[a] === period &&
        events[b + 1] === events[a + 1] && events[b + 2] === events[a + 2]) {
        a -= 3;
        b -= 3;
      }
      if (events[b] < pathFrames / 2) {
        this.pathPeriod = period;
        break;
      }
    }
  }
  private moving(s: Particles, state: StageEmitterFrame, frame: number) {
    if (this.pathSize < 0) this.preparePath(state);
    const events = this.pathEvents, b = this.birth, prev = this.prev, old = this.older;
    const shift = frame >= pathFrames && this.pathPeriod
      ? (1 + Math.floor((frame - pathFrames) / this.pathPeriod)) * this.pathPeriod : 0;
    let lo = 0, hi = this.pathSize / 3;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid * 3] + shift <= frame) lo = mid + 1;
      else hi = mid;
    }
    let count = 0;
    for (let i = lo * 3 - 3; i >= 0; i -= 3) {
      const tick = events[i] + shift;
      if (frame - tick > s.lifetime + 1) break;
      const id = this.seed ^ Math.imul(tick, 0x85ebca6b);
      state.worldAt(tick, b);
      state.worldAt(events[Math.max(0, i - 3)] + shift, prev);
      state.worldAt(events[Math.max(0, i - 6)] + shift, old);
      for (let j = events[i + 1] - 1; j >= 0; j--) {
        this.particle(s, state, count++, id ^ Math.imul(j, 0x27d4eb2d), frame - tick, (j + 1) / events[i + 2]);
      }
    }
    return count * 6;
  }
  private particles(s: Particles, state: StageEmitterFrame, frame: number) {
    if (!s.enabled) return 0;
    if (s.kind === 6001008) {
      // SglBasicParticle 0x12df30a..0x12df388, uploaded at 0x6de0a2.
      // ParticleSystem.h:436 scales both axes before rotation, including billboards.
      const m = this.world;
      this.basicScale = norm(m[0] + m[1] + m[2], m[4] + m[5] + m[6], m[8] + m[9] + m[10]) / Math.sqrt(3);
      // SglBasicParticle: 0x12df3bd adds warmup. 0x6c8c74..0x6c8cc6 counts
      // births between max(0, now - lifetime) and now, at batch / interval.
      const now = frame + s.warmup;
      const end = Math.floor(now * s.rate);
      const start = Math.floor(Math.max(0, now - s.lifetime) * s.rate);
      const count = Math.min(this.depth.length, end - start);
      for (let i = 0; i < count; i++) {
        const event = end - i;
        const tick = event / s.rate;
        state.worldAt(Math.max(0, Math.floor(tick) - s.warmup), this.birth);
        const id = this.seed ^ Math.imul(event, 0x85ebca6b);
        this.particle(s, state, i, id, Math.max(0, Math.floor(now - tick)), 1);
      }
      return count * 6;
    }
    if (s.distribution === 6) return this.moving(s, state, frame);
    const now = frame + s.warmup,
      period = this.times[cycle] - this.times[0],
      pool = this.depth.length;
    const first = this.times[0];
    if (now < first) return 0;
    const epoch = Math.floor((now - first) / period);
    let idx = 0,
      hi = cycle;
    while (hi - idx > 1) {
      const mid = (hi + idx) >> 1;
      if (this.times[mid] + epoch * period > now) hi = mid;
      else idx = mid;
    }
    let count = 0;
    // Full fixed-rate pools repeat once their oldest batch is recycled.
    const stride = this.times[1] - first;
    const saturated =
      s.interval[1] < 0 &&
      s.batch[1] < 0 &&
      pool % s.batch[0] === 0 &&
      (pool / s.batch[0]) * stride < s.lifetime + 2;
    const block = s.lifetime + 2,
      slots = pool / s.batch[0];
    let event = saturated
      ? Math.floor(now / block) * slots + Math.min(slots - 1, Math.floor((now % block) / stride))
      : epoch * cycle + idx;
    for (; event >= 0 && count < pool; event--) {
      const tick = saturated
        ? Math.floor(event / slots) * block + (event % slots) * stride
        : Math.floor(event / cycle) * period + this.times[event % cycle];
      const age = now - tick;
      if (age > s.lifetime + 1) break;
      const time = Math.max(0, tick - s.warmup),
        b = this.birth;
      state.worldAt(time, b);
      const id = this.seed ^ Math.imul(event, 0x85ebca6b);
      let batch =
        s.batch[1] < 0
          ? s.batch[0]
          : Math.min(s.batch[0], s.batch[1]) + Math.floor(rand(id, 10) * (Math.abs(s.batch[1] - s.batch[0]) + 1));
      if (s.doublePool) batch = Math.trunc(batch / 2);
      for (let j = Math.min(batch, pool - count) - 1; j >= 0; j--) {
        this.particle(s, state, count++, id ^ Math.imul(j, 0x27d4eb2d), age, (j + 1) / batch);
      }
    }
    return count * 6;
  }
  private particle(s: Particles, state: StageEmitterFrame, index: number, id: number, age: number, path: number) {
    const q = this.scratch,
      b = this.birth,
      m = this.world,
      e = s.extent,
      screen = s.screen,
      local = s.space < 2 && s.distribution !== 6;
    let x = rand(id, 0) - 0.5,
      y = rand(id, 1) - 0.5,
      z = screen ? 0 : rand(id, 2) - 0.5;
    if (s.distribution === 2) {
      x *= e[0];
      y *= e[1];
      z *= e[2];
    } else {
      const r = mix(e[0], e[1], rand(id, 3));
      if (s.distribution === 3) {
        x = Math.cos(TAU * rand(id, 0)) * r;
        const offset = Math.sin(TAU * rand(id, 0)) * r;
        y = screen ? offset : 0;
        z = screen ? 0 : offset;
      } else {
        const l = r / (norm(x, y, z) || 1);
        x *= l;
        y *= l;
        z *= l;
      }
    }
    const drift = s.drift[0];
    // ParticleSystem.h:156. A constant force is sampled per particle.
    const driftSeed = s.kind === 6001008 ? id : this.seed;
    for (let k = 0; k < 3; k++) {
      const d = drift ? mix(drift.a[k], drift.b[k], rand(driftSeed, 24 + k)) : 0;
      q[k] = age * d;
      q[k + 3] = d;
    }
    for (let j = 0; j < s.motion.length; j++) {
      const a = s.motion[j],
        t = age - a.start;
      if (t < 0) continue;
      const key = id + 100 * j;
      let vx = mix(a.a[0], a.b[0], rand(key, 4)),
        vy = mix(a.a[1], a.b[1], rand(key, 5)),
        vz = mix(a.a[2], a.b[2], rand(key, 6));
      if (a.mode === 2) {
        const scale = vx / (norm(x, y, z) || 1);
        vx = x * scale;
        vy = y * scale;
        vz = z * scale;
      } else if (a.mode === 0 && a.variant === 1) {
        const u = vx,
          v = vy;
        vx = b[0] * u + b[1] * v + b[2] * vz;
        vy = b[4] * u + b[5] * v + b[6] * vz;
        vz = b[8] * u + b[9] * v + b[10] * vz;
      }
      for (let k = 0; k < 3; k++) {
        const v = k === 0 ? vx : k === 1 ? vy : vz;
        if (a.mode === 3) {
          const phase = a.variant ? rand(key, 30 + (a.variant === 2 ? k : 0)) : 0;
          q[k] += v * Math.sin(UNIT * Math.trunc(65536 * (phase + Math.max(0, t - 1) / Math.max(1, a.period))));
        } else {
          q[k] += v * this.weights[age * s.motion.length + j];
          q[k + 3] += v * (a.mode === 1 ? t : 1);
        }
      }
    }
    const lx = x + q[0],
      ly = y + q[1],
      lz = z + q[2];
    const old = this.older,
      prev = this.prev;
    const bend =
      s.distribution === 6
        ? (s.extent[2] * path * (1 - path) * norm(b[3] - prev[3], b[7] - prev[7], b[11] - prev[11])) /
          (norm(prev[3] - old[3], prev[7] - old[7], prev[11] - old[11]) || 1)
        : 0;
    for (let k = 0; k < 3; k++) {
      const row = k * 4;
      if (local) {
        q[k] = point(m, row, lx, ly, lz);
      } else if (s.distribution === 6)
        q[k] +=
          (k === 0 ? x : k === 1 ? y : z) +
          mix(prev[row + 3], b[row + 3], path) +
          bend * (prev[row + 3] - old[row + 3]);
      else q[k] += point(b, row, x, y, z);
    }
    const right = state.cameraRight,
      up = state.cameraUp;
    let angle =
      UNIT *
      (Math.trunc(mix(s.angle[0], s.angle[1], rand(id, 7))) +
        age * Math.trunc(mix(s.spin[0], s.spin[1], rand(id, 8))));
    if (s.align && s.billboard) {
      // Project the velocity segment in camera coordinates. The common
      // focal length cancels when normalizing its screen direction.
      let dx = 0,
        dy = 0,
        dz = 0,
        px = 0,
        py = 0,
        pz = 0;
      for (let k = 0; k < 3; k++) {
        const v = local ? point(m, k * 4, q[3], q[4], q[5]) - m[k * 4 + 3] : q[k + 3];
        const u = (k + 1) % 3,
          w = (k + 2) % 3,
          forward = up[u] * right[w] - up[w] * right[u];
        const p = q[k] - state.cameraEye[k];
        dx += v * right[k];
        dy += v * up[k];
        dz += v * forward;
        px += p * right[k];
        py += p * up[k];
        pz += p * forward;
      }
      if (pz > 0 && pz - dz > 0) {
        dx = dx * pz - px * dz;
        dy = dy * pz - py * dz;
      }
      angle = Math.trunc(Math.atan2(-dx, dy) / UNIT) * UNIT;
    }
    const w = pick(s.width, id, 11),
      h = s.height[0] < 0 ? w : pick(s.height, id, 12);
    const basic = s.kind === 6001008;
    const sx = basic ? this.basicScale : s.scaleSize ? norm(m[0], m[4], m[8]) : 1;
    const sy = basic ? this.basicScale : s.scaleSize ? norm(m[1], m[5], m[9]) : 1;
    const hw = 0.5 * w * curve(s.sizes, age, s.loopSize, 0, id) * sx;
    const hh = 0.5 * h * curve(s.sizes, age, s.loopSize, 1, id) * sy;
    let color = 0;
    if (s.kind === 6001008) {
      // ParticleSystem.h:35-54,457-463. All five keys use the same random
      // vector. A nonzero first duration interpolates from transparent white.
      let left = age;
      let key = 0;
      while (left > 0 && key < s.colors.length && left >= s.colors[key].duration) {
        left -= s.colors[key++].duration;
      }
      for (let k = 0; k < 4; k++) {
        let value = key ? target(s.colors[key - 1], age, k, id) : k === 3 ? 0 : 255;
        if (left > 0 && key < s.colors.length) {
          value = mix(value, target(s.colors[key], age, k, id), left / s.colors[key].duration);
        }
        if (k === 3 && s.fadeFar) {
          // ParticleSystem.h:501, smoothstep(far, far / 2, distance).
          const distance = norm(q[0] - state.cameraEye[0], q[1] - state.cameraEye[1], q[2] - state.cameraEye[2]);
          const t = Math.min(1, Math.max(0, 2 - 2 * distance / s.fadeFar));
          value *= t * t * (3 - 2 * t);
        }
        color |= Math.trunc(value) << (8 * k);
      }
    } else {
      for (let k = 0; k < 4; k++) color |= Math.trunc(curve(s.colors, age, s.loopColor, k, id)) << (8 * k);
    }
    const atlas = s.atlas, cols = atlas.cols, rows = atlas.rows || cols;
    let cell: number;
    if (basic) {
      // 0x12de487..0x12de4c4, 0x6dd285 and ParticleSystem.h:212-240.
      // This field is a count for BasicParticle. Zero selects the whole sheet.
      const count = atlas.last > 0 ? atlas.last : cols * rows;
      const step = Math.max(0.0001, atlas.step < 0 ? s.lifetime / count : atlas.step);
      const start = atlas.mode > 0 ? count * rand(id, 60) : 0;
      const index = Math.floor(start + age / step);
      cell = atlas.loop ? index % count : Math.min(index, count);
    } else {
      const last = atlas.last < 0 ? cols * rows - 1 : Math.min(cols * rows - 1, atlas.last);
      const step = atlas.step < 0 ? s.lifetime / (last || 1) : atlas.step;
      const delta = step > 0 ? Math.floor(age / step) : 0;
      cell =
        atlas.mode === 10
          ? Math.floor(rand(id, 60 + delta) * (last + 1))
          : delta + (atlas.mode === 1 ? Math.floor(rand(id, 60) * (last + 1)) : 0);
      cell = atlas.loop ? cell % (last + 1) : Math.min(last, cell);
    }
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    for (let k = 0; k < 3; k++) {
      const rx = screen ? (local ? m[k * 4] : +(k === 0)) : s.billboard ? right[k] : m[k * 4];
      const uy = screen ? (local ? -m[k * 4 + 1] : -+(k === 1)) : s.billboard ? up[k] : m[k * 4 + 1];
      q[6 + k] = (rx * cos + uy * sin) * hw;
      q[9 + k] = (uy * cos - rx * sin) * hh;
    }
    for (let i = 0; i < 6; i++) {
      const col = strip[i] >> 1,
        row = strip[i] & 1,
        u = 2 * col - 1,
        v = 1 - 2 * row;
      this.set(
        index * 6 + i,
        q[0] + u * q[6] + v * q[9],
        q[1] + u * q[7] + v * q[10],
        screen ? 0 : q[2] + u * q[8] + v * q[11],
        ((cell % cols) + col) / cols,
        (Math.floor(cell / cols) + row) / rows,
        color,
      );
    }
    let pos = index;
    if (s.sortDepth && s.billboard && !(s.kind === 6001008 && this.spec.blend === 4)) {
      const depth =
        q[0] * (right[1] * up[2] - right[2] * up[1]) +
        q[1] * (right[2] * up[0] - right[0] * up[2]) +
        q[2] * (right[0] * up[1] - right[1] * up[0]);
      this.depth[index] = depth;
      while (pos > 0 && this.depth[this.order[pos - 1]] > depth) {
        this.order[pos] = this.order[pos - 1];
        pos--;
      }
    }
    this.order[pos] = index;
  }
  write(state: StageEmitterFrame, f32: Float32Array, u32: Uint32Array, offset: number): number {
    const s = this.spec,
      m = this.world,
      a = this.data,
      c = state.color,
      frame = Math.max(0, Math.floor(state.frame));
    state.worldAt(frame, m);
    const local = s.kind === 106 || s.kind === 204,
      particles = 'motion' in s;
    if ('history' in s) this.trail(s, state, frame);
    const count = particles ? this.particles(s, state, frame) : this.maxVertices;
    for (let i = 0; i < count; i++, offset += 6) {
      const p = particles ? this.order[Math.floor(i / 6)] * 36 + (i % 6) * 6 : i * 6,
        x = a[p],
        y = a[p + 1],
        z = a[p + 2],
        rgba = a[p + 5];
      f32[offset] = local ? point(m, 0, x, y, z) : x;
      f32[offset + 1] = local ? point(m, 4, x, y, z) : y;
      f32[offset + 2] = local ? point(m, 8, x, y, z) : z;
      f32[offset + 3] = a[p + 3];
      f32[offset + 4] = a[p + 4];
      u32[offset + 5] =
        Math.trunc((rgba & 255) * c[0]) |
        (Math.trunc(((rgba >>> 8) & 255) * c[1]) << 8) |
        (Math.trunc(((rgba >>> 16) & 255) * c[2]) << 16) |
        (Math.trunc((rgba >>> 24) * c[3]) << 24);
    }
    return count;
  }
}
