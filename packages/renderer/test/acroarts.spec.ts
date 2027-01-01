import { describe, expect, it } from 'vitest';
import {
  EFFECT_VERTEX_FLOATS,
  EffectBatcher,
  EffectLayer,
  EffectLibrary,
  EffectPool,
  FlipbookPool,
  MAX_STAGE_PARTICLES,
  STAGE_PARTICLE_FLOATS,
  StageParticles,
  type EffectEmitterData,
  type EffectLeafData,
  type FlipbookSheetMeta,
  type FxSpritesMetadata,
} from '@muniplay/renderer';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** One baked frame: a translation, no uv offset, and a grey level. */
function record(x: number, y: number, z: number, grey: number): number[] {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, grey, grey, grey];
}

function emitter(overrides: Partial<EffectEmitterData> = {}): EffectEmitterData {
  return {
    colors: [[0, 1, 1, 1, 1, 1, 1, 1, 1]],
    sizes: [],
    velocity: [],
    drift: [],
    speed: [[0, 1]],
    shape: 2,
    extent: [0, 0, 0],
    max: 100,
    interval: 2,
    count: 1,
    emitFrames: -1,
    life: 10,
    size: [2, 2],
    height: null,
    rotation: [0, 0, 0, 0],
    local: true,
    ...overrides,
  };
}

function library(effects: Record<string, EffectLeafData[][]>): EffectLibrary {
  return new EffectLibrary({ effects } as unknown as FxSpritesMetadata);
}

const QUAD: EffectLeafData = {
  rect: [0, 0, 0.5, 0.5],
  start: 2,
  records: [...record(1, 0, 0, 1), ...record(3, 0, 0, 0.5)],
  verts: [-1, 1, 0, 0, 0, 1, 1, 0, 1, 0, -1, -1, 0, 0, 1, 1, -1, 0, 1, 1],
  indices: [0, 2, 1, 1, 2, 3],
};

describe('acroarts effect runtime', () => {
  it('plays baked mesh frames at the spawn point and frees finished effects', () => {
    const fx = library({ mine: [[QUAD]] });
    const pool = new EffectPool();
    const batcher = new EffectBatcher(64);
    const view = Float32Array.from(IDENTITY);
    pool.spawn(fx.mine, EffectLayer.FRONT, 100, 0, 10, 20, 30);

    const draw = (frame: number, layer: number = EffectLayer.FRONT) => {
      batcher.begin(view);
      pool.emit(batcher, layer, frame);
      return batcher.vertexCount;
    };
    expect(draw(101)).toBe(0); // the leaf starts two frames in
    expect(draw(102, EffectLayer.BACK)).toBe(0);
    expect(draw(102)).toBe(4);
    expect(Array.from(batcher.vertices.slice(0, 3))).toEqual([10, 21, 30]);
    expect(draw(103)).toBe(4);
    expect(batcher.vertices[0]).toBe(12);
    expect(batcher.vertices[9]).toBeCloseTo(0.5, 6);
    expect(draw(104)).toBe(0);
    expect(draw(103)).toBe(0); // expired effects do not come back
  });

  it('stretches, mirrors and dims an effect about its spawn point', () => {
    const batcher = new EffectBatcher(64);
    const effect = library({ mine: [[QUAD]] }).mine!;
    const cornerAndGrey = (scaleX: number, gain: number) => {
      batcher.begin(Float32Array.from(IDENTITY));
      batcher.emit(effect, 0, 2, 10, 0, 0, scaleX, gain);
      return [batcher.vertices[0], batcher.vertices[EFFECT_VERTEX_FLOATS], batcher.vertices[9]];
    };
    expect(cornerAndGrey(1, 1)).toEqual([10, 12, 1]);
    expect(cornerAndGrey(0.5, 0.25)).toEqual([10, 11, 0.25]);
    expect(cornerAndGrey(-1, 1)).toEqual([10, 8, 1]);
  });

  it('fades a mesh by its vertex colours', () => {
    const batcher = new EffectBatcher(64);
    const colors = [0, 0, 0, 1, 1, 1, 0.5, 0.25, 0, 1, 1, 1];
    batcher.begin(Float32Array.from(IDENTITY));
    batcher.emit(library({ mine: [[{ ...QUAD, colors }]] }).mine!, 0, 2, 0, 0, 0, 1, 0.5);
    const rgb = [0, 1, 2, 3].flatMap((i) => Array.from(batcher.vertices.slice(i * EFFECT_VERTEX_FLOATS + 9, (i + 1) * EFFECT_VERTEX_FLOATS)));
    expect(rgb).toEqual(colors.map((c) => c * 0.5));
  });

  it('fits the width-bucketed Air effects to the note', () => {
    const fx = library({ air_critical_16: [[QUAD]], air_section_06: [[QUAD]] });
    expect(fx.air(false, 0, 8)).toBeNull();
    expect(fx.air(false, 0, 12)).not.toBeNull();
    expect(fx.airScale(12)).toBe(0.75);
    expect(fx.airScale(4)).toBe(1);
    expect(fx.airSection(5)).not.toBeNull();
    expect(fx.airSectionScale(5)).toBe(0.8333333134651184);
    expect(fx.airSectionScale(16)).toBe(1);
  });

  it('evaluates particles as a pure function of the frame', () => {
    const leaf: EffectLeafData = {
      rect: [0, 0, 1, 1],
      start: 0,
      records: Array.from({ length: 20 }, () => record(0, 0, 0, 1)).flat(),
      emitter: emitter({ extent: [8, 8, 8], drift: [[-1, 0, 0, 1, 2, 0]], rotation: [0, 6, 0, 0.2] }),
    };
    const effect = library({ mine: [[leaf]] }).mine!;
    const view = Float32Array.from(IDENTITY);
    const at = (frame: number) => {
      const batcher = new EffectBatcher(256);
      batcher.begin(view);
      batcher.emit(effect, 7, frame, 0, 0, 0);
      return Array.from(batcher.vertices.slice(0, batcher.vertexCount * EFFECT_VERTEX_FLOATS));
    };
    const first = at(9);
    expect(first.length).toBe(5 * 4 * EFFECT_VERTEX_FLOATS); // born at 0, 2, 4, 6, 8
    at(15);
    expect(at(9)).toEqual(first);
    expect(at(10)).not.toEqual(first);

    const burst = library({ mine: [[{ ...leaf, emitter: emitter({ interval: 1, count: 6, emitFrames: 2 }) }]] }).mine!;
    const batcher = new EffectBatcher(256);
    batcher.begin(view);
    batcher.emit(burst, 7, 5, 0, 0, 0);
    expect(batcher.vertexCount).toBe(6 * 4);
  });

  it('steps flipbook cells along the sheet sequence and expires them', () => {
    const sheet = { cols: 5, sequence: [0, 0, 7, -1, 8], worldSize: 20, yOffset: 4 } as FlipbookSheetMeta;
    const pool = new FlipbookPool([sheet]);
    pool.spawn(0, 100, 1, 2, -65);
    expect(pool.update(100)).toBe(1);
    expect(Array.from(pool.instanceData.slice(0, 7))).toEqual([1, 6, -65, 20, 0, 0, 0]);
    expect(pool.update(102)).toBe(1);
    expect(Array.from(pool.instanceData.slice(5, 7))).toEqual([2, 1]);
    expect(pool.update(103)).toBe(0); // blank cell
    expect(pool.update(105)).toBe(0);
    expect(pool.update(104)).toBe(0);
    pool.spawn(0, 200, 1, 2, -65, true);
    pool.update(200);
    expect(pool.instanceData[7]).toBe(1);
  });

  it('addresses native flipbook frames by layer across repeated and blank frames', () => {
    const sheet = { file: '', firstLayer: 12, width: 512, height: 1024, cols: 1, sequence: [1, 1, -1, 0], worldSize: 20, yOffset: 4 };
    const pool = new FlipbookPool([sheet]);
    pool.spawn(0, 0, 1, 2, -65, true);
    expect(pool.update(1)).toBe(1);
    expect(Array.from(pool.instanceData.slice(4, 8))).toEqual([13, 0, 0, 1]);
    expect(pool.update(2)).toBe(0);
    expect(pool.update(3)).toBe(1);
    expect(pool.instanceData[4]).toBe(12);
  });

  it('keeps endless stage emitters populated, projected and within their budget', () => {
    const projection = [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0];
    const make = (data: EffectEmitterData, z: number) =>
      new StageParticles({
        image: '',
        view: IDENTITY,
        projection,
        emitters: [
          { rect: [0, 0, 1, 1], record: record(3, 5, z, 1), opacity: 0.5, additive: true, emitter: data },
        ],
      });
    const out = new Float32Array(MAX_STAGE_PARTICLES * STAGE_PARTICLE_FLOATS);

    const small = make(emitter(), -10);
    for (const t of [-3, 0, 0.51, 600]) expect(small.pack(t, out)).toBe(5);
    expect(out[0]).toBeCloseTo(0.3, 5);
    expect(out[1]).toBeCloseTo(1, 5);
    expect(out[2]).toBeCloseTo(0.1, 5);
    expect(out[3]).toBeCloseTo(0.2, 5);
    expect(out[5]).toBe(1);
    expect(out[15]).toBeCloseTo(0.5, 5);

    const count = make(emitter({ life: 60, cells: [3, 3, 9, 1e5, 1] }), -10).pack(0, out);
    const cells = new Set<string>();
    for (let p = 0; p < count; p++) {
      const [u0, v0, u1, v1] = out.subarray(p * STAGE_PARTICLE_FLOATS + 8, p * STAGE_PARTICLE_FLOATS + 12);
      expect(u1 - u0).toBeCloseTo(1 / 3, 5);
      expect(v1 - v0).toBeCloseTo(1 / 3, 5);
      cells.add(`${Math.round(u0 * 3)},${Math.round(v0 * 3)}`);
    }
    expect(cells.size).toBeGreaterThan(4); // each particle picks its own cell of the sheet

    expect(make(emitter(), 10).pack(0, out)).toBe(0); // behind the camera
    const dense = make(emitter({ interval: 1, count: 120, life: 60, max: 10000 }), -10).pack(1, out);
    expect(dense).toBeGreaterThan(MAX_STAGE_PARTICLES * 0.9);
    expect(dense).toBeLessThanOrEqual(MAX_STAGE_PARTICLES);
  });
});

it('evicts the oldest Bomb and Reaction independently on the 25th hit', () => {
  const sheet = { cols: 1, sequence: [0], worldSize: 20, yOffset: 0 } as FlipbookSheetMeta;
  const reactions = new FlipbookPool([sheet]);
  const fx = library({ tap_critical: [[QUAD]], extap: [[QUAD]] });
  const pool = new EffectPool();
  const batcher = new EffectBatcher(256);
  pool.spawn(fx.exTap, EffectLayer.FRONT, 0, 0, 100, 0, -65);
  for (let x = 0; x < 25; x++) {
    reactions.spawn(0, 0, x, 0, -65);
    pool.spawn(fx.tap[0], EffectLayer.FRONT, 0, 0, x, 0, -65);
  }
  expect(reactions.update(0)).toBe(24);
  expect(reactions.instanceData[0]).toBe(24);
  batcher.begin(Float32Array.from(IDENTITY));
  pool.emit(batcher, EffectLayer.FRONT, 2);
  expect(batcher.vertexCount).toBe(25 * 4);
  expect(batcher.vertices[0]).toBe(24);
  pool.reset();
  const air = library({ air_section_04: [[QUAD]], air_keybeam: [[QUAD]] });
  for (let x = 0; x < 20; x++) {
    pool.spawn(air.airSection(4), EffectLayer.FRONT, 0, 0, x, 0, -65);
    pool.spawn(air.airKeyBeam, EffectLayer.FRONT, 0, 0, x, 0, -65);
  }
  batcher.begin(Float32Array.from(IDENTITY));
  pool.emit(batcher, EffectLayer.FRONT, 2);
  expect(batcher.vertexCount).toBe(32 * 4);
});

it('uses the hole after a shorter Bomb or Reaction expires in the middle of a full list', () => {
  const sheet = { cols: 1, sequence: [0, 0, 0, 0], worldSize: 20, yOffset: 0 } as FlipbookSheetMeta;
  const reactions = new FlipbookPool([sheet, { ...sheet, sequence: [0] }]);
  const fx = library({ tap_critical: [[QUAD]], tap_justice: [[{ ...QUAD, start: 0 }]] });
  const pool = new EffectPool();
  const batcher = new EffectBatcher(256);
  for (let x = 0; x < 25; x++) {
    const f = x === 24 ? 2 : 0;
    const key = x === 1 ? 1 : 0;
    reactions.spawn(key, f, x, 0, -65);
    pool.spawn(fx.tap[key], EffectLayer.FRONT, f, 0, x, 0, -65);
  }
  expect(reactions.update(2)).toBe(24);
  expect(reactions.instanceData[0]).toBe(0);
  batcher.begin(Float32Array.from(IDENTITY));
  pool.emit(batcher, EffectLayer.FRONT, 2);
  expect(batcher.vertexCount).toBe(23 * 4);
  expect(batcher.vertices[0]).toBe(0);
});
