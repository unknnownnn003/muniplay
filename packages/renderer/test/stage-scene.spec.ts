import { describe, expect, it } from 'vitest';
import { StageGraph, SLOT_TEXELS, stageClipFrame } from '../src/webgl2/stage-graph.js';
import { StageSceneRenderer } from '../src/webgl2/stage-scene.js';
import type { StageSceneAsset, StageSceneMetadata, StageSceneNode } from '../src/types.js';

function createMockGl() {
  const counts: Record<string, number> = {};
  const bump = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const gl = new Proxy(
    {},
    {
      get(target: Record<string | symbol, unknown>, prop: string | symbol) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string' && /^[A-Z][A-Z0-9_]*$/.test(prop)) {
          return 1;
        }
        if (typeof prop !== 'string') return undefined;
        const fn = (..._args: unknown[]) => {
          bump(prop);
          if (prop === 'createShader' || prop === 'createProgram' || prop === 'createVertexArray' || prop === 'createBuffer' || prop === 'createTexture' || prop === 'createFramebuffer') {
            return {};
          }
          if (prop === 'getUniformLocation') return {};
          if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return true;
          if (prop === 'getShaderInfoLog' || prop === 'getProgramInfoLog') return '';
          return undefined;
        };
        target[prop] = fn;
        return fn;
      },
    },
  );
  return { gl: gl as unknown as WebGL2RenderingContext, counts };
}

function tinyMeta(nodes: StageSceneNode[], over: Partial<StageSceneMetadata> = {}): StageSceneMetadata {
  const eye = nodes.length;
  return {
    version: 2,
    vertexCount: 3,
    indexCount: 3,
    textures: { small: ['a.png'], large: [], images: ['b.png'] },
    nodes: [...nodes, { parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 0, p: 0, v: [0, 0, 5] }] }, { parent: -1, color: [1, 1, 1, 1] }],
    poses: [{ node: 0 }],
    rigs: [],
    slots: [{ node: 0 }],
    sprites: [{ node: 0, slot: 0, image: 0, blend: 1, rect: [0, 0, 1920, 1080], front: false }],
    buckets: [{ blend: 0, twoSided: false, start: 0, count: 3 }],
    camera: { eye, target: eye + 1, fov: 60 },
    ambient: null,
    lights: [],
    rims: [],
    fog: null,
    filter: [1, 0, 1, 1, 1],
    bloom: [0.6, 1.5],
    ...over,
  };
}

function tinyScene(over: Partial<StageSceneMetadata> = {}): StageSceneAsset {
  const meta = tinyMeta([{ parent: -1, color: [1, 1, 1, 1] }], over);
  return { meta, bin: new ArrayBuffer(3 * 52 + 12), textures: { small: [{} as never], large: [], images: [{} as never] } };
}

describe('StageSceneRenderer: live 3D stage draw path', () => {
  it('uploads once per stage and allocates nothing while drawing', () => {
    const { gl, counts } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36);
    renderer.setScene(tinyScene());
    expect(renderer.hasScene()).toBe(true);
    expect(renderer.draw(1000, 16 / 9)).toBe(2); // one bucket, one sprite
    expect(renderer.applyFilter(null)).toBe(2); // glow, colour filter
    const { createTexture, bufferData, texStorage2D, texStorage3D, createFramebuffer } = counts;
    expect(renderer.draw(1250, 16 / 9)).toBe(2);
    renderer.applyFilter(null);
    expect(counts).toMatchObject({ createTexture, bufferData, texStorage2D, texStorage3D, createFramebuffer });

    renderer.setScene(null);
    expect(renderer.draw(1500, 16 / 9)).toBe(0);
    expect(renderer.applyFilter(null)).toBe(0);
    renderer.dispose();
    expect(counts.deleteProgram).toBe(4);
    expect(counts.deleteFramebuffer).toBe(2);
  });

  it('skips the glow pass when no 8-bit colour can reach the threshold', () => {
    const renderer = new StageSceneRenderer(createMockGl().gl);
    renderer.resize(64, 36);
    for (const bloom of [[1, 1], null] as const) {
      renderer.setScene(tinyScene({ bloom: bloom as [number, number] | null }));
      expect(renderer.applyFilter(null)).toBe(1);
    }
  });
});

describe('StageGraph', () => {
  const at = (graph: StageGraph, node: number) => [graph.world[node * 12 + 3], graph.world[node * 12 + 7], graph.world[node * 12 + 11]];

  it('runs a track only in its state, counted from the state change', () => {
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 0, p: 0, v: [10, 0, 0] }] },
      { parent: 0, color: [1, 1, 1, 1], states: [0, 1, 60, 2], ops: [
        { s: 1, k: 1, p: 0, v: [0, 1, 0, 0, 0, 0] },
        { s: 2, k: 1, p: 0, v: [0, 0, 2, 0, 0, 0] },
      ] },
    ]));
    graph.evaluate(30);
    expect(at(graph, 1)).toEqual([10, 30, 0]);
    graph.evaluate(90);
    expect(at(graph, 1)).toEqual([10, 0, 60]);
  });

  it('swings between two ends on a cosine', () => {
    const graph = new StageGraph(tinyMeta([{ parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 2, p: 0, v: [4, 0, 0, -2, 0, 0], period: 120 }] }]));
    for (const [frame, x] of [[0, 4], [30, 1], [60, -2], [120, 4]]) {
      graph.evaluate(frame);
      expect(at(graph, 0)[0]).toBeCloseTo(x, 9);
    }
  });

  it('fades every colour key from the previous one and repeats from the last', () => {
    const keys = [1, 1, 1, 0, 100, 0, 1, 1, 1, 1, 100, 0];
    const graph = new StageGraph(tinyMeta([{ parent: -1, color: [1, 1, 1, 1], colors: [{ s: -1, mask: 15, keys, loop: true, init: [1, 1, 1, 0.5] }] }]));
    expect(graph.color(0, 50)[3]).toBeCloseTo(0.25, 9);
    expect(graph.color(0, 150)[3]).toBeCloseTo(0.5, 9);
    expect(graph.color(0, 250)[3]).toBeCloseTo(0.5, 9);
    expect(graph.color(0, 300)[3]).toBeCloseTo(0, 9);
  });

  it('holds, loops and reverses clips', () => {
    const play = { s: -1, speed: 1, from: 10, to: 30, loop: false };
    expect(stageClipFrame(play, 100, 50)).toBe(30);
    expect(stageClipFrame({ ...play, loop: true }, 100, 50)).toBe(20);
    expect(stageClipFrame({ ...play, speed: -2, from: 30, to: 10 }, 100, 5)).toBe(20);
    expect(stageClipFrame({ ...play, to: -1 }, 40, 100)).toBe(40);
  });

  it('writes slot colours and texture offsets modulo a turn', () => {
    const graph = new StageGraph(tinyMeta(
      [{ parent: -1, color: [0.5, 1, 1, 0.25] }],
      { slots: [{ node: 0, uv: [{ s: -1, k: 2, layer: 0, v: [0.01, 0] }, { s: -1, k: 2, layer: 1, v: [0, 0.5] }] }] },
    ));
    graph.evaluate(125);
    const o = graph.slotBase * 4;
    expect(SLOT_TEXELS).toBe(2);
    expect([...graph.data.slice(o, o + 8)].map((x) => +x.toFixed(5))).toEqual([0.5, 1, 1, 0.25, 0.25, 0, 0, 0.5]);
  });
});
