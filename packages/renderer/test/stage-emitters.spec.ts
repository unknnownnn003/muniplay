import { describe, it, expect } from 'vitest';
import { StageEmitter, type StageEmitterSpec, type StageEmitterFrame } from '../src/webgl2/stage-emitters.js';
const samples: Record<number, StageEmitterSpec> = {
  // 000001:st_label_basic_0001_yellowring.afb:8348
  8348: {
    kind: 205,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    screen: false,
    distribution: 0,
    extent: [0.0, 0.0, 0.0],
    spacing: 0.0,
    space: 0,
    doublePool: false,
    capacity: 400,
    enabled: true,
    warmup: 100,
    interval: [1.0, -1.0],
    batch: [1, -1],
    lifetime: 200.0,
    width: [3.0, -1.0],
    height: [30.0, 60.0],
    angle: [0, 0],
    spin: [0, 0],
    billboard: true,
    sortDepth: true,
    align: true,
    loopColor: false,
    scaleSize: false,
    loopSize: false,
    atlas: { cols: 1, rows: 0, mode: 0, last: -1, step: -1.0, loop: false },
    loopSpeed: false,
    colors: [
      { mode: 0, a: [255, 255, 255, 255], b: [0, 0, 0, 255], fade: true, duration: 0.0, period: 0.0, phase: 0.0 },
    ],
    sizes: [{ mode: 0, a: [1.0, 1.0], b: [0.0, 0.0], duration: 0.0, period: 0.0, phase: 0.0 }],
    motion: [
      { a: [-1.0, -1.0, 7.0], b: [1.0, -0.1, 10.0], mode: 0, start: 0.0, limit: -1.0, variant: 0, period: 0.0 },
    ],
    drift: [{ a: [0.0, 0.0, 0.0], b: [0.0, 0.0, 0.0], duration: 0.0, mode: 0 }],
    speed: [{ value: 1.0, duration: 0.0 }],
  },
  // 000001:st_label_basic_0001_yellowring.afb:7152
  7152: {
    kind: 106,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    shape: 3,
    dimensions: [1000.0, 4.0, 128.0],
    alpha: [255, 255],
    uvMode: 2,
    reverseLayer: false,
  },
  // 000002:st_label_basic_0002_air.afb:27972
  27972: {
    kind: 204,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    vertices: [
      { uv: [1.0, -1.0], color: [255, 255, 255, 0], xyz: [50.0, 50.0, 0.0] },
      { uv: [0.0, -1.0], color: [255, 255, 255, 0], xyz: [-50.0, 50.0, 0.0] },
      { uv: [1.0, 0.0], color: [255, 255, 255, 255], xyz: [50.0, -50.0, 0.0] },
      { uv: [0.0, 0.0], color: [255, 255, 255, 255], xyz: [-50.0, -50.0, 0.0] },
    ],
  },
  // 000002:st_label_basic_0002_air.afb:7912
  7912: {
    kind: 103,
    blend: 3,
    baseColor: [255, 55, 204, 200],
    mode: 0,
    history: 100,
    segments: 60,
    width: [2.4, 3.0],
    alpha: [255, 0],
    span: 1.0,
  },
  // 000004:st_label_basic_0004_amazon.afb:3336
  3336: {
    kind: 209,
    blend: 4,
    baseColor: [72, 72, 46, 255],
    screen: true,
    distribution: 3,
    extent: [0.0, 0.0, 0.0],
    spacing: 0.0,
    space: 0,
    doublePool: false,
    capacity: 100,
    enabled: true,
    warmup: 0,
    interval: [60.0, 120.0],
    batch: [1, -1],
    lifetime: 300.0,
    width: [200.0, 100.0],
    height: [2000.0, 1500.0],
    angle: [12743, 1820],
    spin: [9, -9],
    billboard: false,
    sortDepth: false,
    align: false,
    loopColor: false,
    scaleSize: false,
    loopSize: false,
    atlas: { cols: 1, rows: 0, mode: 0, last: -1, step: -1.0, loop: false },
    loopSpeed: false,
    colors: [
      { mode: 0, a: [255, 255, 255, 0], b: [0, 0, 0, 255], fade: true, duration: 0.0, period: 0.0, phase: 0.0 },
      { mode: 0, a: [255, 255, 123, 255], b: [0, 0, 0, 255], fade: true, duration: 60.0, period: 0.0, phase: 0.0 },
      {
        mode: 0,
        a: [255, 255, 121, 255],
        b: [0, 0, 0, 255],
        fade: true,
        duration: 120.0,
        period: 0.0,
        phase: 0.0,
      },
      { mode: 0, a: [255, 255, 255, 0], b: [0, 0, 0, 255], fade: true, duration: 120.0, period: 0.0, phase: 0.0 },
    ],
    sizes: [{ mode: 0, a: [1.0, 1.0], b: [0.0, 0.0], duration: 0.0, period: 0.0, phase: 0.0 }],
    motion: [
      { a: [0.0, 0.0, 0.0], b: [0.0, 0.0, 0.0], mode: 0, start: 0.0, limit: -1.0, variant: 0, period: 0.0 },
    ],
    drift: [{ a: [0.0, 0.0, 0.0], b: [0.0, 0.0, 0.0], duration: 0.0, mode: 0 }],
    speed: [{ value: 1.0, duration: 0.0 }],
  },
  // 000007:st_label_basic_0007_paradiselost.afb:17332
  17332: {
    kind: 103,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    mode: 1,
    history: 120,
    segments: 240,
    width: [0.05, 0.4],
    alpha: [255, 0],
    span: 1.0,
  },
  // 005501:st_wlw_0001_forest.afb:6828
  6828: {
    kind: 102,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    mode: 1,
    history: 60,
    segments: 120,
    ends: [
      { xyz: [-0.2, 0.0, -0.2], color: [255, 255, 255, 255] },
      { xyz: [0.2, 0.0, 0.2], color: [255, 255, 255, 255] },
    ],
    alpha: [255, 0],
    span: 0.5,
  },
  // 005501:st_wlw_0001_forest.afb:7508
  7508: {
    kind: 102,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    mode: 1,
    history: 60,
    segments: 120,
    ends: [
      { xyz: [0.0, -0.2, 0.0], color: [255, 255, 255, 255] },
      { xyz: [0.0, 0.2, 0.0], color: [255, 255, 255, 255] },
    ],
    alpha: [255, 0],
    span: 0.5,
  },
  // 005501:st_wlw_0001_forest.afb:8260
  8260: {
    kind: 205,
    blend: 4,
    baseColor: [255, 255, 255, 255],
    screen: false,
    distribution: 6,
    extent: [0.0, 0.0, 0.0],
    spacing: 0.1,
    space: 2,
    doublePool: false,
    capacity: 400,
    enabled: true,
    warmup: 0,
    interval: [0.0, -1.0],
    batch: [1, -1],
    lifetime: 65.0,
    width: [0.09, 0.12],
    height: [-1.0, -1.0],
    angle: [0, 0],
    spin: [182, -182],
    billboard: true,
    sortDepth: true,
    align: false,
    loopColor: false,
    scaleSize: true,
    loopSize: false,
    atlas: { cols: 4, rows: 4, mode: 1, last: 12, step: 90.0, loop: false },
    loopSpeed: false,
    colors: [
      { mode: 0, a: [255, 255, 255, 0], b: [0, 0, 0, 255], fade: true, duration: 0.0, period: 0.0, phase: 0.0 },
      { mode: 0, a: [255, 255, 255, 225], b: [0, 0, 0, 255], fade: true, duration: 15.0, period: 0.0, phase: 0.0 },
      { mode: 0, a: [255, 255, 255, 225], b: [0, 0, 0, 255], fade: true, duration: 10.0, period: 0.0, phase: 0.0 },
      {
        mode: 1,
        a: [255, 255, 255, 0],
        b: [255, 255, 255, 128],
        fade: true,
        duration: 20.0,
        period: 0.0,
        phase: 0.0,
      },
      { mode: 0, a: [0, 0, 0, 0], b: [0, 0, 0, 255], fade: true, duration: 20.0, period: 0.0, phase: 0.0 },
    ],
    sizes: [
      { mode: 0, a: [0.05, 0.05], b: [0.0, 0.0], duration: 0.0, period: 0.0, phase: 0.0 },
      { mode: 0, a: [2.0, 2.0], b: [0.0, 0.0], duration: 30.0, period: 0.0, phase: 0.0 },
      { mode: 0, a: [3.0, 3.0], b: [0.0, 0.0], duration: 30.0, period: 0.0, phase: 0.0 },
    ],
    motion: [
      { a: [0.0, 0.05, 0.0], b: [0.0, 0.05, 0.0], mode: 0, start: 0.0, limit: 15.0, variant: 1, period: 0.0 },
      {
        a: [-0.005, 0.003, -0.005],
        b: [0.005, 0.003, 0.005],
        mode: 0,
        start: 45.0,
        limit: -1.0,
        variant: 0,
        period: 0.0,
      },
      {
        a: [-0.01, 0.003, -0.01],
        b: [0.01, 0.03, 0.01],
        mode: 1,
        start: 40.0,
        limit: -1.0,
        variant: 1,
        period: 0.0,
      },
    ],
    drift: [{ a: [0.0, 0.0, 0.0], b: [0.0, 0.0, 0.0], duration: 0.0, mode: 0 }],
    speed: [
      { value: 1.0, duration: 0.0 },
      { value: 0.0, duration: 15.0 },
      { value: 0.0, duration: 30.0 },
      { value: 1.0, duration: 30.0 },
    ],
  },
  // 022501:st_22501.afb:1768
  1768: {
    kind: 209,
    blend: 3,
    baseColor: [255, 255, 255, 255],
    screen: true,
    distribution: 2,
    extent: [1920.0, 0.0, 0.0],
    spacing: 0.0,
    space: 0,
    doublePool: false,
    capacity: 1000,
    enabled: true,
    warmup: 3000,
    interval: [120.0, -1.0],
    batch: [1, -1],
    lifetime: 3000.0,
    width: [100.0, 20.0],
    height: [-1.0, -1.0],
    angle: [65536, 0],
    spin: [36, 18],
    billboard: false,
    sortDepth: false,
    align: false,
    loopColor: false,
    scaleSize: false,
    loopSize: false,
    atlas: { cols: 1, rows: 1, mode: 0, last: -1, step: 100000.0, loop: false },
    loopSpeed: false,
    colors: [
      { mode: 0, a: [255, 255, 255, 0], b: [0, 0, 0, 255], fade: true, duration: 0.0, period: 0.0, phase: 0.0 },
      {
        mode: 0,
        a: [255, 255, 255, 255],
        b: [0, 0, 0, 255],
        fade: true,
        duration: 120.0,
        period: 0.0,
        phase: 0.0,
      },
      {
        mode: 0,
        a: [255, 255, 255, 255],
        b: [0, 0, 0, 255],
        fade: true,
        duration: 2760.0,
        period: 0.0,
        phase: 0.0,
      },
      { mode: 0, a: [255, 255, 255, 0], b: [0, 0, 0, 255], fade: true, duration: 120.0, period: 0.0, phase: 0.0 },
    ],
    sizes: [{ mode: 0, a: [1.0, 1.0], b: [0.0, 0.0], duration: 0.0, period: 0.0, phase: 0.0 }],
    motion: [
      { a: [0.0, 0.5, 0.0], b: [0.0, 0.5, 0.0], mode: 0, start: 0.0, limit: -1.0, variant: 0, period: 0.0 },
      { a: [-100.0, 0.0, 0.0], b: [100.0, 0.0, 0.0], mode: 3, start: 0.0, limit: -1.0, variant: 0, period: 480.0 },
    ],
    drift: [{ a: [0.0, 0.0, 0.0], b: [0.0, 0.0, 0.0], duration: 0.0, mode: 0 }],
    speed: [{ value: 1.0, duration: 0.0 }],
  },
};

const state: StageEmitterFrame = {
  frame: 120,
  color: [1, 1, 1, 1],
  cameraEye: [0, 0, 2000],
  cameraRight: [1, 0, 0],
  cameraUp: [0, 1, 0],
  worldAt(t, m) {
    m.fill(0);
    m[0] = m[5] = m[10] = 1;
    m[3] = t - 120;
  },
};
function buffer(spec: StageEmitterSpec) {
  const e = new StageEmitter(spec, 73);
  const f = new Float32Array(6 * e.maxVertices + 8),
    u = new Uint32Array(f.buffer);
  function render(frame: number) {
    state.frame = frame;
    u.fill(0xdeadbeef);
    const n = e.write(state, f, u, 4);
    expect(n).toBeLessThanOrEqual(e.maxVertices);
    expect(u[3]).toBe(0xdeadbeef);
    expect(u[4 + n * 6]).toBe(0xdeadbeef);
    return n;
  }
  return { render, e, f, u };
}
const white = 0xffffffff;
const cases: [number, number, number[], number[]][] = [
  [
    8348,
    606,
    [-12.512578, -19.871887, 0, 0, 0, white],
    [-190.741882, 195.635941, -205.807846, 19.871887, 0, 1940.380737],
  ],
  [7152, 768, [0, 2, 1000, 0, 0.5, white], [-1000, 1000, -2, 2, -1000, 1000]],
  [27972, 6, [50, 50, 0, 1, -1, 0xffffff], [-50, 50, -50, 50, 0, 0]],
  [7912, 360, [0, -1.2, 0, 0, 0, white], [-60, 0, -1.5, 1.5, 0, 0]],
  [
    3336,
    12,
    [-746.528381, -341.854156, 0, 0, 0, 0xffffff],
    [-752.094177, 752.094177, -432.800293, 432.800293, 0, 0],
  ],
  [17332, 1440, [0, -0.025, 0, 0, 0, white], [-119, 0, -0.2, 0.2, 0, 0]],
  [6828, 720, [-0.2, 0, -0.2, 0, 0, white], [-59.2, 0.2, 0, 0, -0.2, 0.2]],
  [7508, 720, [0, -0.2, 0, 0, 0, white], [-59, 0, -0.2, 0.2, 0, 0]],
];
describe('AFNC stage geometry', () => {
  for (const [node, count, first, bounds] of cases) {
    it('frame 120 / node ' + node, () => {
      const { render, f, u } = buffer(samples[node]);
      expect(render(120)).toBe(count);
      for (let k = 0; k < 5; k++) expect(f[4 + k]).toBeCloseTo(first[k], 4);
      expect(u[9]).toBe(first[5]);
      for (let k = 0; k < 3; k++) {
        let lo = Infinity,
          hi = -Infinity;
        for (let j = 0; j < count; j++) {
          const v = f[4 + j * 6 + k];
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
        expect(lo).toBeCloseTo(bounds[2 * k], 4);
        expect(hi).toBeCloseTo(bounds[2 * k + 1], 4);
      }
    });
  }
  for (const [n, s] of Object.entries(samples)) {
    it('seek, reverse, reset / ' + n, () => {
      const a = buffer(s),
        b = buffer(s);
      for (let t = 0; t <= 120; t++) a.render(t);
      b.render(120.875);
      expect(Buffer.from(a.u.buffer).equals(Buffer.from(b.u.buffer))).toBe(true);
      a.render(1e8);
      a.render(120);
      expect(Buffer.from(a.u.buffer).equals(Buffer.from(b.u.buffer))).toBe(true);
      a.e.reset();
      a.render(120);
      expect(Buffer.from(a.u.buffer).equals(Buffer.from(b.u.buffer))).toBe(true);
    });
  }
  it('000001 preheat and strict interval', () => {
    const a = buffer(samples[8348]);
    expect(a.e.maxVertices).toBe(2400);
    expect([a.render(0), a.render(1), a.render(2)]).toEqual([306, 306, 312]);
    expect(samples[8348]).toMatchObject({
      width: [3, -1],
      height: [30, 60],
      lifetime: 200,
      motion: [{ a: [-1, -1, 7], b: [1, -0.1, 10] }],
    });
  });
  it('000002 belt and explicit UV, 000007 resampling, 005501 endpoints', () => {
    expect(samples[7912]).toMatchObject({ width: [2.4, 3], segments: 60 });
    expect(samples[17332]).toMatchObject({ mode: 1, history: 120, segments: 240 });
    const a = buffer(samples[27972]);
    a.render(120);
    expect([0, 1, 2, 5].map((i) => Array.from(a.f.slice(4 + i * 6, 9 + i * 6)))).toEqual([
      [50, 50, 0, 1, -1],
      [-50, 50, 0, 0, -1],
      [50, -50, 0, 1, 0],
      [-50, -50, 0, 0, 0],
    ]);
    for (const n of [6828, 7508]) {
      const b = buffer(samples[n]);
      b.render(120);
      expect(Math.hypot(b.f[4] - b.f[10], b.f[5] - b.f[11], b.f[6] - b.f[12])).toBeCloseTo(
        n === 6828 ? 0.565685 : 0.4,
        5,
      );
    }
  });
});

it('local centers follow the node, world births stay behind', () => {
  const s = samples[8348];
  if (s.kind !== 205) throw Error();
  const stationary = { ...s, warmup: 0, interval: [100, -1], motion: [], align: false };
  for (const space of [0, 2]) {
    const b = buffer({ ...stationary, space });
    expect(b.render(10)).toBe(6);
    expect((b.f[4] + b.f[16]) / 2).toBe(space === 0 ? -110 : -120);
  }
});
it('mode 6 accumulates short movements and distributes a batch', () => {
  const s = samples[8260];
  if (s.kind !== 205) throw Error();
  const a = buffer({ ...s, spacing: 2, motion: [], drift: [] });
  expect([a.render(0), a.render(1), a.render(2)]).toEqual([6, 6, 12]);
  const b = buffer({ ...s, spacing: 0.25, motion: [], drift: [] });
  expect(b.render(1)).toBe(30);
  const centers = Array.from({ length: 5 }, (_, j) => (b.f[4 + j * 36] + b.f[34 + j * 36]) / 2);
  expect(centers.sort((x, y) => x - y)).toEqual([-120, -119.75, -119.5, -119.25, -119]);
});
it('keeps path births fixed across the matrix history boundary and seeks', () => {
  const s = samples[8260];
  if (s.kind !== 205) throw Error();
  const spec = { ...s, spacing: 2, motion: [], drift: [], width: [0, -1] };
  const a = buffer(spec);
  for (const frame of [511, 512, 513, 1025, 14821, 17999, 18000, 18001, 513]) {
    a.render(frame);
    const x = frame - frame % 2 - 120;
    expect([a.f[4], a.f[40], a.f[76]]).toEqual([x, x - 2, x - 4]);
  }
});
it('visits only live batches after path preparation, even on a distant seek', () => {
  const s = samples[8260];
  if (s.kind !== 205) throw Error();
  const a = buffer({ ...s, spacing: 3, motion: [], drift: [], width: [0, -1] });
  let visits = 0;
  const path = { ...state, worldAt(t: number, m: Float64Array) {
    visits++;
    state.worldAt(t, m);
  } };
  a.e.preparePath(path);
  for (const frame of [15000, 1000000, 516]) {
    visits = 0;
    path.frame = frame;
    const n = a.e.write(path, a.f, a.u, 4);
    expect(a.f[4]).toBe(frame - frame % 3 - 120);
    expect(visits).toBeLessThanOrEqual(1 + 3 * (n / 6));
  }
});
it('replays the same path batches after a seek even when the pool was full', () => {
  const s = samples[8260];
  if (s.kind !== 205) throw Error();
  const spec = { ...s, spacing: 0.75, lifetime: 12, capacity: 5 };
  const a = buffer(spec), b = buffer(spec);
  for (let t = 0; t <= 1027; t++) a.render(t);
  b.render(1027);
  expect(b.u).toEqual(a.u);
  b.render(15000);
  b.render(1027);
  expect(b.u).toEqual(a.u);
});
it('zero-duration initial color fades to the next key without premultiplication', () => {
  const s = samples[3336];
  if (s.kind !== 209) throw Error();
  const a = buffer({ ...s, interval: [500, -1] });
  a.render(0);
  expect(a.u[9]).toBe(0xffffff);
  a.render(30);
  expect(a.u[9] >>> 24).toBe(127);
  a.render(60);
  expect(a.u[9]).toBe(0xff7bffff);
});
