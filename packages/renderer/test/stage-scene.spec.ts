import { describe, expect, it, vi } from 'vitest';
import { parseC2s, SimulationEngine } from '@muniplay/core';
import { WebGL2FieldRenderer } from '../src/webgl2/renderer.js';
import { StageGraph, SLOT_TEXELS, lightBits, stageClipFrame } from '../src/webgl2/stage-graph.js';
import { StageSceneRenderer } from '../src/webgl2/stage-scene.js';
import { mlaaAreas } from '../src/webgl2/stage-post.js';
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
          if (prop.startsWith('create')) {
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
    version: 7,
    vertexCount: 3,
    indexCount: 3,
    textures: { small: ['a.png'], large: [], images: ['b.png'] },
    nodes: [...nodes, { parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 0, p: 0, v: [0, 0, 5] }] }, { parent: -1, color: [1, 1, 1, 1] }],
    poses: [{ node: 0 }],
    rigs: [],
    slots: [{ node: 0 }],
    sprites: [{ node: 0, slot: 0, image: 0, blend: 1, rect: [0, 0, 1920, 1080], uv: [1, 1], bucket: 0 }],
    buckets: [{ blend: 0, twoSided: false, start: 0, count: 3 }],
    camera: { eye, target: eye + 1, fov: 60 },
    ambient: null,
    lights: [],
    rims: [],
    fog: null,
    filter: [1, 0, 1, 1, 1],
    bloom: { range: 0.6, intensity: 1.5, last: true, star: { angle: 45, range: 1, intensity: 1, length: 1, sigma: 1.8 } },
    ...over,
  };
}

function tinyScene(over: Partial<StageSceneMetadata> = {}): StageSceneAsset {
  const meta = tinyMeta([{ parent: -1, color: [1, 1, 1, 1] }], over);
  return { meta, bin: new ArrayBuffer(3 * 52 + 12), textures: { small: [{} as never], large: [], images: [{} as never] } };
}

describe('stage material and filter tracks', () => {
  const node = { parent: -1, color: [1, 1, 1, 1] };

  it('interpolates towards each key from the previous one, including the loop seam', () => {
    const graph = new StageGraph(tinyMeta([node], {
      filterTrack: { loop: true, keys: [30, 0, -0.3, 1, 1, 1, 1, 0, 0, 60, 2, -0.1, 1, 1, 1, 0, 1, 1] },
    }));
    graph.evaluate(30);
    expect(graph.filter[0]).toBe(0);
    graph.evaluate(60);
    expect(graph.filter[0]).toBe(1);
    expect(graph.filter[1]).toBeCloseTo(-0.2);
    expect(Array.from(graph.filter.subarray(5))).toEqual([0.5, 0.5, 0.5]);
    graph.evaluate(90);
    expect(graph.filter[0]).toBe(2);
    graph.evaluate(105);
    expect(graph.filter[0]).toBe(1);
  });

  it('uses the last instantaneous key and keeps the monochrome tint', () => {
    const graph = new StageGraph(tinyMeta([node], {
      filterTrack: { loop: false, keys: [0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 2, 0, 1, 1, 1, 0, 1, 0] },
    }));
    graph.evaluate(0);
    expect(Array.from(graph.filter)).toEqual([2, 0, 1, 1, 1, 0, 1, 0]);
  });

  it('draws one inclusive RGBA endpoint per random colour key, preserving it through holds and seeks', () => {
    const graph = new StageGraph(tinyMeta([{ ...node, colors: [{
      s: -1, mask: 15, loop: true,
      keys: [0, 0, 0, 1, 0, 0, 1, 1, 1, 1, 10, 0],
      roll: [[255, 255, 255, 255], []],
    }] }]));
    const sample = (t: number) => [...graph.color(0, t)].map(c => Math.round(c * 255));
    expect(sample(0)).toEqual([43, 174, 172, 255]);
    expect(sample(8)).toEqual(sample(0));
    expect(sample(11)).toEqual([70, 19, 23, 255]);
    expect(sample(2)).toEqual([43, 174, 172, 255]);
  });

  it('steps between full images and can seek back through a random pattern', () => {
    const pattern = { first: 0, last: 0, roll: true, mode: 2, start: -1, loop: true };
    const graph = new StageGraph(tinyMeta([node], {
      slots: [{ node: 0, patternTextures: [2, 3, 4, 5], uv: [{ s: -1, k: 0, v: [1, 1, 1, 0, 0], pattern }] }],
    }));
    for (const [frame, image] of [[0, 5], [0.75, 5], [1, 2], [2, 3], [3, 5], [1, 2]]) {
      graph.evaluate(frame);
      expect(graph.images[0]).toBe(image);
    }
  });

  it('wraps the ordered texture list after all cells in each texture', () => {
    const pattern = { first: 0, last: 2, roll: false, mode: 0, start: 0, loop: true };
    const graph = new StageGraph(tinyMeta([node], {
      slots: [{ node: 0, patternTextures: [4, 5, 6], uv: [{ s: -1, k: 0, v: [1, 1, 4, 0, 0], pattern }] }],
    }));
    for (const [frame, image] of [[3, 4], [4, 5], [8, 6], [12, 4]]) {
      graph.evaluate(frame);
      expect(graph.images[0]).toBe(image);
    }
  });
});

describe('light groups', () => {
  const node: StageSceneNode = { parent: -1, color: [1, 1, 1, 1] };
  const fog = { node: 0, params: [500, 1000, 0.2, 0.8], mode: 1 };
  const rims = [{ node: 0, power: 20, intensity: 0.1 }];

  it('gives each group only the lights whose mask names it (stage 000500)', () => {
    const masks = { ambient: 0x3ff, lights: [0x87], rims: [0x8a], points: [], fog: 0x84 };
    const meta = tinyMeta([node], { ambient: 0, lights: [0], rims, fog, masks });
    expect(lightBits(meta, 0)).toBe(256 | 1);
    expect(lightBits(meta, 1)).toBe(256 | 1 | 16);
    expect(lightBits(meta, 2)).toBe(256 | 1 | 512);
  });

  it('lets every light reach everything without masks, and leaves models without light white', () => {
    expect(lightBits(tinyMeta([node], { lights: [0], rims, fog }), 0)).toBe(1 | 16 | 512);
    expect(lightBits(tinyMeta([node], { fog }), 3)).toBe(512 | 1024);
  });
});

describe('StageSceneRenderer: live 3D stage draw path', () => {
  it('overlaps the opening skill window with the minimum setup wait', () => {
    const { gl } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 0);
    renderer.setScene(tinyScene());
    renderer.draw(0, 16 / 9);
    const base = renderer['frame'];
    renderer.draw(0, 16 / 9, undefined, true);
    expect(renderer['frame'] - base).toBe(30 + 200 + 30 - 20);
    renderer.draw(-485 / 0.06, 16 / 9, undefined, true);
    expect(renderer['frame']).toBeCloseTo(base + 240 - 485);
    renderer.draw(0, 16 / 9);
    expect(renderer['frame']).toBe(base);
    renderer.dispose();
  });

  it('maps the scene camera planes to the ends of the WebGL clip volume', () => {
    const { gl } = createMockGl();
    const viewProj = new Float32Array(16);
    gl.uniformMatrix4fv = (_, _transpose, values) => {
      if (values.length === 16 && values[11] === -1) viewProj.set(values);
    };
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 0);
    renderer.setScene(tinyScene({ camera: { eye: 1, target: 2, fov: 60, near: 2, far: 400 } }));
    renderer.draw(0, 16 / 9);
    const depth = (z: number) => (viewProj[10] * z + viewProj[14]) / (viewProj[11] * z + viewProj[15]);
    expect(depth(5 - 2)).toBeCloseTo(-1, 5);
    expect(depth(5 - 400)).toBeCloseTo(1, 5);
    expect(viewProj[5]).toBeCloseTo(1 / Math.tan(10922 * Math.PI / 65536), 6);
    renderer.dispose();
  });

  it('inherits the background camera on cold start, partial updates and scene changes', () => {
    const { gl } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 0);
    const draw = (camera: StageSceneMetadata['camera']) => {
      renderer.setScene(tinyScene({ camera }));
      renderer.draw(0, 16 / 9);
    };
    const none = { eye: 1, target: 2, fov: 45, inherit: true };
    draw(none);
    expect(renderer.view[14]).toBe(-30);
    expect(renderer.viewProj[5]).toBeCloseTo(1 / Math.tan(Math.PI / 8), 5);
    expect(renderer['proj'][14]).toBeCloseTo(-60000 / 29999, 5);
    draw({ eye: 1, target: 2, fov: 30, far: 800 });
    expect(renderer['proj'][14]).toBeCloseTo(-1600 / 799, 5);
    draw({ eye: 1, target: 2, fov: 60, near: 0.25, far: 200 });
    draw({ eye: 1, target: 2, fov: 30, near: -1, far: 800 });
    expect(renderer['proj'][14]).toBeCloseTo(-400 / 799.75, 5);
    const last = [...renderer.viewProj];
    draw(none);
    expect([...renderer.viewProj]).toEqual(last);
    renderer.dispose();
  });

  it('uploads once per stage and allocates nothing while drawing', () => {
    const { gl, counts } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 4);
    renderer.setScene(tinyScene());
    expect(renderer.hasScene()).toBe(true);
    expect(renderer.draw(1000, 16 / 9)).toBe(2); // one bucket, one sprite
    expect(renderer.applyFilter(null)).toBe(4); // three glow passes, colour filter
    const { createTexture, bufferData, texStorage2D, texStorage3D, createFramebuffer } = counts;
    expect(renderer.draw(1250, 16 / 9)).toBe(2);
    renderer.applyFilter(null);
    expect(counts).toMatchObject({ createTexture, bufferData, texStorage2D, texStorage3D, createFramebuffer });

    renderer.setScene(null);
    expect(renderer.draw(1500, 16 / 9)).toBe(0);
    expect(renderer.applyFilter(null)).toBe(0);
    renderer.dispose();
    expect(counts.deleteProgram).toBe(6);
    expect(counts.deleteFramebuffer).toBe(5);
  });

  it('limits array mip chains by source and restores full chains for old scenes', () => {
    const { gl } = createMockGl();
    const levels: number[] = [];
    gl.texStorage3D = (_, count) => { levels.push(count); };
    const renderer = new StageSceneRenderer(gl);
    const scene = tinyScene({
      sampling: {
        1: { width: 128, height: 64, levels: 1, lodBias: 0, wrapU: 0, wrapV: 0 },
        128: { width: 512, height: 512, levels: 3, lodBias: -1, wrapU: 0, wrapV: 0 },
      },
    });
    scene.textures.small.push({} as never);
    scene.textures.large.push({} as never);
    renderer.setScene(scene);
    expect(levels).toEqual([1, 3, 1]);
    renderer.setScene({ ...scene, meta: { ...scene.meta, sampling: undefined } });
    expect(levels.slice(3)).toEqual([9, 11, 1]);
    renderer.dispose();
  });

  it('shares a draw call between pictures of one image and leaves hidden ones out', () => {
    const { gl, counts } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 0);
    const picture = { node: 0, slot: 0, image: 0, blend: 1, rect: [0, 0, 100, 100], uv: [1, 1], bucket: 1 };
    const sprites = [...Array.from({ length: 20 }, () => picture), { ...picture, rect: [1920, 0, 100, 100] }, { ...picture, blend: 2 }];
    renderer.setScene(tinyScene({ sprites }));
    expect(renderer.draw(0, 16 / 9)).toBe(4); // one bucket, 16 + 4 pictures, one additive picture
    expect(counts.drawArraysInstanced).toBe(3);
  });

  it('keeps native image sizes and picture order across hidden layers', () => {
    const { gl, counts } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    const picture = { node: 0, slot: 0, image: 0, blend: 1, rect: [0, 0, 100, 100], uv: [1, 1], bucket: 0 };
    const scene = tinyScene({ buckets: [], sprites: [
      picture, { ...picture, image: 1, rect: [1920, 0, 100, 100] }, { ...picture, image: 2 },
      picture, { ...picture, image: 1 }, { ...picture, image: 2 }, { ...picture, blend: 2 },
    ] });
    scene.textures.images = [512, 256, 512].map((width) => ({ width, height: 512 } as ImageBitmap));
    const layers: number[] = [];
    gl.uniform1iv = (_, data) => { layers.push(...Array.from(data).slice(0, 3)); };
    renderer.setScene(scene);
    expect(renderer.draw(0, 16 / 9)).toBe(4);
    expect(counts.drawArraysInstanced).toBe(4);
    expect(layers.slice(0, 3)).toEqual([0, 1, 0]);
    renderer.dispose();
    expect(counts.deleteTexture).toBe(counts.createTexture);
  });

  it('makes the glow in three passes before the colour filter', () => {
    const renderer = new StageSceneRenderer(createMockGl().gl);
    renderer.resize(64, 36, 0);
    renderer.setScene(tinyScene());
    expect(renderer.applyFilter(null)).toBe(4);
    renderer.setScene(tinyScene({ bloom: null }));
    expect(renderer.applyFilter(null)).toBe(1);
  });

  it('draws neighbouring emitters of one look together and hidden ones not at all', () => {
    const { gl, counts } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    renderer.resize(64, 36, 0);
    const emitter = { kind: 106, blend: 4, baseColor: [255, 255, 255, 255], shape: 1, dimensions: [1, 1, 1], alpha: [255, 255], uvMode: 0, reverseLayer: false } as const;
    const place = { image: 0, blend: 2, rect: [0, 0, 0, 0], uv: [1, 1], bucket: 0, emitter: { ...emitter, baseColor: [], dimensions: [1, 1, 1], alpha: [255, 255] } };
    const nodes = [{ parent: -1, color: [1, 1, 1, 1] }, { parent: -1, color: [1, 1, 1, 0] }];
    const meta = tinyMeta(nodes, { buckets: [], slots: [{ node: 0 }, { node: 1 }], sprites: [{ ...place, node: 0, slot: 0 }, { ...place, node: 0, slot: 0 }] });
    const files = { bin: new ArrayBuffer(3 * 52 + 12), textures: { small: [{} as never], large: [], images: [{} as never] } };
    renderer.setScene({ meta, ...files });
    expect(renderer.draw(0, 16 / 9)).toBe(1);
    const buffers = counts.bufferData;
    expect(renderer.draw(16, 16 / 9)).toBe(1);
    expect(counts.bufferData).toBe(buffers);
    renderer.setScene({ meta: { ...meta, sprites: [{ ...place, node: 1, slot: 1 }] }, ...files });
    expect(renderer.draw(0, 16 / 9)).toBe(0);
  });

  it('batches adjacent emitter cells with distinct UV tracks and layers in vertex order', () => {
    const { gl } = createMockGl();
    const renderer = new StageSceneRenderer(gl);
    const emitter = { kind: 106 as const, blend: 4, baseColor: [], shape: 1, dimensions: [1, 1, 1], alpha: [255, 255], uvMode: 0, reverseLayer: false };
    const place = { node: 0, slot: 0, image: 0, blend: 2, rect: [], uv: [1, 1], bucket: 0, emitter };
    const scene = tinyScene({
      buckets: [],
      slots: [{ node: 0 }, { node: 0, uv: [{ s: -1, k: 1, v: [0.25, 0.5] }] }],
      sprites: [{ ...place, blend: 1 }, place, { ...place, slot: 1, image: 1, uv: [0.5, 1] }],
    });
    scene.textures.images = [0, 1].map(() => ({ width: 512, height: 512 } as ImageBitmap));
    const draws: number[][] = [];
    let cells: number[] = [], ranges: number[] = [];
    gl.uniform2iv = (_, data) => { ranges = Array.from(data).slice(0, 4); };
    gl.uniform4fv = (_, data) => { cells = Array.from(data).slice(0, 8); };
    gl.drawArrays = (_, first, count) => { draws.push([first, count]); };
    renderer.setScene(scene);
    expect(renderer.draw(0, 16 / 9)).toBe(2);
    expect(draws).toEqual([[0, 36], [36, 72]]);
    expect(ranges).toEqual([72, 0, 108, 1]);
    expect(cells).toEqual([1, 1, 0, 0, 0.5, 1, 0.25, 0.5]);
    renderer.dispose();
  });

  it('hands stages with a tone curve to their own five passes', () => {
    const renderer = new StageSceneRenderer(createMockGl().gl);
    renderer.resize(64, 36, 0);
    const tonemap = {
      bloomRetinaRatio: 0.1, bloomRange: 0.2, bloomLevelRange: 0, bloomIntensity: 0.7, bloomOffset: 0.1,
      starCount: 1, starAngle: 45, starLength: 0.35, starRetinaRatio: 0.1, starRange: 0.01, starIntensity: 0.5, starOffset: 0,
      toneRetinaRatio: 0.5, toneRetinaSpeed: 0.2, toneMiddleGray: 0.5, curve: [0.22, 0.3, 0.1, 0.2, 0.01, 0.3, 11.2],
    };
    renderer.setScene(tinyScene({ bloom: null, tonemap }));
    renderer.draw(0, 16 / 9);
    expect(renderer.applyFilter(null)).toBe(5);
  });
});

describe('StageGraph', () => {
  const at = (graph: StageGraph, node: number) => [graph.world[node * 12 + 3], graph.world[node * 12 + 7], graph.world[node * 12 + 11]];

  it('evaluates nested joint locators in tree order and strips only the inherited basis', () => {
    const color = [1, 1, 1, 1];
    const play = { s: -1, speed: 1, from: 0, to: -1, loop: false };
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color, ops: [{ s: -1, k: 0, p: 0, v: [10, 0, 0] }] },
      { parent: 0, color, locator: { rig: 0, joint: 0, translate: false } },
      { parent: 1, color, locator: { rig: 1, joint: 0, translate: true },
        ops: [{ s: -1, k: 0, p: 0, v: [1, 0, 0] }] },
    ], { rigs: [
      { node: 0, plays: [play], length: 10, joints: [
        { parent: -1, rest: [3, 0, 0, 2, 2, 2, 0, 0, 0, 1] },
      ] },
      { node: 1, plays: [play], length: 10, joints: [
        { parent: -1, rest: [0, 0, 0, 3, 3, 3, 0, 0, 0, 1], curves: [[0, 0, 1, 10, 10, 1]] },
      ] },
    ] }));
    graph.evaluate(5);
    expect(at(graph, 2)).toEqual([24, 0, 0]);
    expect(graph.world[24]).toBe(1);
    const out = new Float64Array(12);
    graph.worldAt(graph.ancestry(2), 0, out, 0);
    expect(out[3]).toBe(14);
    expect(at(graph, 2)).toEqual([24, 0, 0]);
  });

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

  it('tells where a node was at another frame without moving the current one', () => {
    const nodes: StageSceneNode[] = [
      { parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 1, p: 1, v: [0, 0, 3, 0, 0, 0] }] },
      { parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 1, p: 0, v: [0, 1, 0, 0, 0, 0] }] },
      { parent: 0, follow: 1, turns: false, color: [1, 1, 1, 1], ops: [{ s: -1, k: 0, p: 0, v: [2, 0, 0] }] },
    ];
    const graph = new StageGraph(tinyMeta(nodes));
    const past = new StageGraph(tinyMeta(nodes));
    graph.evaluate(50);
    const now = at(graph, 2);
    past.evaluate(20);
    const out = new Float64Array(24);
    graph.worldAt(graph.ancestry(2), 20, out, 12);
    expect(Array.from(out.subarray(12))).toEqual(Array.from(past.world.subarray(24, 36)));
    expect(at(graph, 2)).toEqual(now);
  });

  it('swings between two ends on a cosine', () => {
    const graph = new StageGraph(tinyMeta([{ parent: -1, color: [1, 1, 1, 1], ops: [{ s: -1, k: 2, p: 0, v: [4, 0, 0, -2, 0, 0], period: 120 }] }]));
    for (const [frame, x] of [[0, 4], [30, 1], [60, -2], [120, 4]]) {
      graph.evaluate(frame);
      expect(at(graph, 0)[0]).toBeCloseTo(x, 9);
    }
  });

  it('rounds the mode-5 wave in float32 before truncating each masked byte', () => {
    const track = { s: -1, mask: 1, keys: [1, 1, 1, 1, 0, 300], pulseFrom: [114 / 255, 0, 0, 0] };
    const graph = new StageGraph(tinyMeta([{ parent: -1, color: [0, 1, 1, 1], colors: [track] }]));
    expect(graph.color(0, 113.78125)[0]).toBe(233 / 255);
    expect(graph.color(0, 263.78125)[0]).toBe(135 / 255);
    expect(graph.color(0, 225)[1]).toBe(1);
  });

  it('fades every colour key from the previous one and repeats from the last', () => {
    const keys = [1, 1, 1, 0, 100, 0, 1, 1, 1, 1, 100, 0];
    const graph = new StageGraph(tinyMeta([{ parent: -1, color: [1, 1, 1, 1], colors: [{ s: -1, mask: 15, keys, loop: true, init: [1, 1, 1, 0.5] }] }]));
    expect(graph.color(0, 50)[3]).toBeCloseTo(0.25, 9);
    expect(graph.color(0, 150)[3]).toBeCloseTo(0.5, 9);
    expect(graph.color(0, 250)[3]).toBeCloseTo(0.5, 9);
    expect(graph.color(0, 300)[3]).toBeCloseTo(0, 9);
  });

  it('repeats goals and carries nodes along with the one they follow', () => {
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color: [1, 1, 1, 1], ops: [
        { s: -1, k: 3, p: 0, v: [0, 0, 0, 0, 0, 1, 100, 0, 0, 100, 0, 1], loop: true },
        { s: -1, k: 0, p: 1, v: [0, 0, 90] },
      ] },
      { parent: -1, color: [1, 1, 1, 1], follow: 0, ops: [{ s: -1, k: 0, p: 0, v: [5, 0, 0] }] },
      { parent: -1, color: [1, 1, 1, 1], follow: 0, turns: true, ops: [{ s: -1, k: 0, p: 0, v: [5, 0, 0] }] },
    ]));
    graph.evaluate(130);
    expect(at(graph, 0)[0]).toBeCloseTo(30, 9);
    expect(at(graph, 1)[0]).toBeCloseTo(35, 9);
    expect(at(graph, 2)[0]).toBeCloseTo(30, 9);
    expect(at(graph, 2)[1]).toBeCloseTo(5, 9);
  });

  it('plays the cells of a sheet from the first to the last', () => {
    const graph = new StageGraph(tinyMeta(
      [{ parent: -1, color: [1, 1, 1, 1] }],
      { slots: [{ node: 0, uv: [{ s: -1, k: 0, v: [4, 2, 10, 5, 6] }] }] },
    ));
    const o = graph.slotBase * 4;
    for (const [frame, u] of [[0, 0.25], [10, 0.5], [20, 0.25]]) {
      graph.evaluate(frame);
      expect([...graph.data.slice(o + 4, o + 6)]).toEqual([u, 0.5]);
    }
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
    expect(SLOT_TEXELS).toBe(8);
    expect([...graph.data.slice(o, o + 8)].map((x) => +x.toFixed(5))).toEqual([0.5, 1, 1, 0.25, 0.25, 0, 0, 0.5]);
  });
});

it('releases scene textures immediately on pack unload', () => {
  const { gl, counts } = createMockGl();
  const r = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement }, gl);
  const shared = counts.createTexture - (counts.deleteTexture ?? 0);
  r['stageSceneRenderer'].setScene(tinyScene());
  expect(counts.createTexture - (counts.deleteTexture ?? 0)).toBeGreaterThan(shared);
  r.setAssetPack(null);
  expect(counts.createTexture - (counts.deleteTexture ?? 0)).toBe(shared);
  r.dispose();
  expect(counts.deleteTexture).toBe(counts.createTexture);
});

it('uploads procedural notes without temporary Float32Array views', () => {
  const { gl, counts } = createMockGl();
  const r = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement }, gl);
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2');
  const e = new SimulationEngine(chart, { mode: 'play' });
  r.setChart(chart);
  const state = { curFrame: 117, curMs: 1950, options: e.getOptions(), snapshot: e.step(117).snapshot,
    recentJudges: [], input: { groundMask: 0, airMask: 0 } };
  const views = vi.spyOn(Float32Array.prototype, 'subarray');
  try {
    r.render(state);
    expect(counts.drawElementsInstanced).toBeGreaterThan(0);
    expect(views).not.toHaveBeenCalled();
  } finally {
    views.mockRestore();
    r.dispose();
  }
});

describe('AFNC node clocks and lifetime', () => {
  const color = [1, 1, 1, 1];

  it('integrates fast updates across the rate switch, including the last accelerated tick', () => {
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color, rate: [50, 41], states: [0, 0, 39, 1], ops: [
        { s: 1, k: 1, p: 0, v: [1, 0, 0, 0, 0, 0] },
      ] },
      { parent: -1, color, rate: [2, null] },
    ]));
    expect(graph.localFrame(1, 5)).toBe(10);
    expect(graph.localFrame(0, 42)).toBe(2051);
    expect(graph.stageFrame(0, 2051)).toBe(42);
    expect(graph.stageFrame(1, 10)).toBe(5);
    graph.evaluate(42);
    expect(graph.world[3]).toBe(101);
    graph.evaluate(40);
    expect(graph.world[3]).toBe(50);
  });

  it('starts each generation at zero with the remaining accelerated updates', () => {
    const graph = new StageGraph(tinyMeta([{ parent: -1, color, birth: 9, rate: [100, 11] }]));
    expect(graph.color(0, 8)[3]).toBeLessThan(0);
    expect(graph.color(0, 9)[3]).toBe(1);
    expect(graph.localFrame(0, 9)).toBe(0);
    expect(graph.localFrame(0, 12)).toBe(201);
    expect(graph.stageFrame(0, 201)).toBe(12);
    expect(graph.stageFrame(0, 0)).toBe(9);
  });

  it('removes stopped pictures on the command frame and restores them on seek', () => {
    const graph = new StageGraph(tinyMeta([{ parent: -1, color, stop: 831 }]));
    graph.evaluate(831);
    expect(graph.data[graph.slotBase * 4 + 3]).toBeLessThan(0);
    graph.evaluate(830);
    expect(graph.data[graph.slotBase * 4 + 3]).toBe(1);
  });

  it('clears the basis after placement and only the selected translation axis', () => {
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color, ops: [{ s: -1, k: 0, p: 2, v: [2, 3, 4] }] },
      { parent: 0, color, reset: 1, ops: [{ s: -1, k: 0, p: 0, v: [1, 2, 3] }] },
      { parent: 1, color, reset: 4 },
    ]));
    graph.evaluate(1);
    expect([...graph.world.slice(12, 24)]).toEqual([1, 0, 0, 2, 0, 1, 0, 6, 0, 0, 1, 12]);
    expect(graph.world[31]).toBe(0);
    expect(graph.world[35]).toBe(12);
  });

  it('reuses the next timer deadline and avoids action iterators past frame 36000', () => {
    const action: [number, number, number, number, number[]] = [0, 900, 0, 0, [0]];
    const iter = vi.spyOn(action, Symbol.iterator);
    let reads = 0;
    const actions = new Proxy([action], { get(target, key, receiver) {
      if (key === '0') reads++;
      return Reflect.get(target, key, receiver);
    } });
    const graph = new StageGraph(tinyMeta([{ parent: -1, color, states: [0, 0, 36000, 0],
      ops: [{ s: 0, k: 1, p: 0, v: [1, 0, 0, 0, 0, 0] }] }], {
      timers: { through: 36000, lo: 0, hi: 0, machines: {
        0: { node: 0, start: 36000, state: 0, valid: [0], fallback: -1, actions },
      } },
    }));
    graph.evaluate(36001);
    const first = reads;
    for (let f = 36002; f < 36900; f++) graph.evaluate(f);
    expect.soft(reads).toBe(first);
    expect.soft(iter.mock.calls.length).toBe(0);
    iter.mockRestore();
    graph.evaluate(36900);
    expect(graph.world[3]).toBe(900);
    graph.evaluate(36901);
    expect(graph.world[3]).toBe(0);
    graph.evaluate(36002);
    expect(graph.world[3]).toBe(2);
    graph.evaluate(37802);
    expect(graph.world[3]).toBe(0);
  });

  it('continues all same-update commands beyond the baked prefix, holding the prior colour', () => {
    const meta = tinyMeta([{ parent: -1, color, states: [0, 0], colors: [0, 1].map(s => ({
      s, mask: 1, hold: true, keys: [1, 1, 1, 1, 2, 0, s, 1, 1, 1, 4, 0],
    })) }], { timers: { through: 36000, lo: 0, hi: 0, machines: {
      0: { node: -1, start: 36000, state: 0, valid: [0, 1], fallback: -1,
        actions: [[0, 1, 1, 1, [0]], [0, 1, 1, 1, [1]]] },
      1: { node: 0, start: 0, state: 0, valid: [0, 1], fallback: -1, actions: [[1, 10, 0, 0, [1]]] },
    } } });
    const graph = new StageGraph(meta);
    expect(graph.color(0, 36005)[0]).toBe(0.5);
    expect(graph.color(0, 36012)[0]).toBe(1);
    expect(graph.color(0, 36001)[0]).toBe(0);
    expect(graph.color(0, 36016)[0]).toBe(0.5);
    expect(meta.nodes[0].states).toEqual([0, 0]);
  });

  it('replays recurring contacts after node traversal and waits for the next tick', () => {
    const graph = new StageGraph(tinyMeta([{ parent: -1, color, states: [0, 0], colors: [
      { s: 1, mask: 1, keys: [0, 0, 0, 0, 0, 0] },
    ] }], { timers: { through: 36000, lo: 0, hi: 0, machines: {
      0: { node: 0, start: 0, state: 0, valid: [0, 1], fallback: -1, actions: [[1, 1, 0, 0, [0]]] },
    }, contacts: [[36001, 10, 0, 0, 1, 1, [0]]] } }));
    expect(graph.color(0, 36001)[0]).toBe(1);
    expect(graph.color(0, 36002)[0]).toBe(0);
    expect(graph.color(0, 36004)[0]).toBe(1);
    expect(graph.color(0, 36012)[0]).toBe(0);
  });
});

describe('AFNC filters and interlocked tracks', () => {
  it('packs both sides and both channels of the MLAA area table', () => {
    const pixels = mlaaAreas(33);
    const at = (x: number, y: number) => (170 * y + x) * 2;
    expect(pixels.length).toBe(170 * 170 * 2);
    expect(pixels[at(1, 34) + 1]).toBe(64);
    expect(pixels[at(34, 1) + 1]).toBe(64);
    expect(pixels[at(34, 34) + 1]).toBe(64);
    expect(pixels[at(1, 102)]).toBe(64);
    expect(pixels[at(169, 169)]).toBe(0);
    expect(pixels[at(169, 169) + 1]).toBe(0);
  });

  it('keeps filter resources across draws, seeks and a joined back-effects pass', () => {
    const { gl, counts } = createMockGl();
    const r = new StageSceneRenderer(gl);
    r.resize(320, 180, 4);
    const cases: [StageSceneMetadata['post'], number][] = [
      [{ kind: 'mlaa', threshold: 0.1, size: 2, beforeGlow: false }, 5],
      [{ kind: 'mlaa', threshold: 0.1, size: 2, beforeGlow: true }, 6],
      [{ kind: 'fxaa' }, 5],
      [{ kind: 'dof', focus: null, nearRate: 1000, nearOffset: 0, farRate: 1000, farOffset: 0,
        divisor: 4, sky: 100000 }, 6],
      [undefined, 4],
    ];
    const back = { vao: {} as WebGLVertexArrayObject, count: 9, viewProj: new Float32Array(16),
      texture: {} as WebGLTexture, glowRect: new Float32Array(4) };
    for (const [post, draws] of cases) {
      r.setScene(tinyScene({ post }));
      const { createProgram, createTexture, createFramebuffer, bufferData } = counts;
      for (const time of [0, 40000, 1000]) {
        const before = (counts.drawArrays ?? 0) + (counts.drawElements ?? 0) + (counts.drawArraysInstanced ?? 0);
        expect(r.draw(time, 16 / 9)).toBe(2);
        expect(r.applyFilter(null, time === 0 ? back : undefined)).toBe(draws);
        expect(counts.drawArrays + counts.drawElements + counts.drawArraysInstanced - before).toBe(draws + 2);
        expect(counts).toMatchObject({ createProgram, createTexture, createFramebuffer, bufferData });
      }
    }
    r.dispose();
    expect(counts.deleteTexture).toBe(counts.createTexture);
    expect(counts.deleteProgram).toBe(counts.createProgram);
    expect(counts.deleteFramebuffer).toBe(counts.createFramebuffer);
  });

  it('turns local Z towards the eye after translation, preserving scale and placement order', () => {
    const color = [1, 1, 1, 1];
    const graph = new StageGraph(tinyMeta([
      { parent: -1, color, ops: [{ s: -1, k: 0, p: 0, v: [5, 0, 0] }] },
      { parent: -1, color, faceEye: 0, turnCamera: 0, ops: [{ s: -1, k: 0, p: 2, v: [2, 2, 2] }] },
      { parent: -1, color, faceEye: 0, turnCamera: 1 },
      { parent: -1, color, faceEye: 0, turnCamera: 0, turnAt: 0, ops: [{ s: -1, k: 0, p: 0, v: [0, 0, 3] }] },
    ]));
    graph.evaluate(0);
    expect(graph.world[14]).toBeCloseTo(2);
    expect(graph.world[26]).toBeCloseTo(1);
    expect(graph.world[39]).toBeCloseTo(3);
    const m = new Float64Array(12);
    graph.worldAt(graph.ancestry(3), 20, m, 0);
    expect(m[3]).toBeCloseTo(3);
  });

  it('reads world Z after the parent and truncates interpolated bytes', () => {
    const color = [1, 1, 1, 1];
    const graph = new StageGraph(tinyMeta([
      { color, parent: -1, ops: [{ s: -1, k: 0, p: 0, v: [0, 0, -60] }] },
      { color, parent: 0, zColor: { s: 0, keys: [-70, 255, 255, 255, 0, -50, 255, 255, 255, 255] },
        states: [0, 0, 10, 1] },
    ]));
    graph.evaluate(0);
    expect(graph.color(1, 0)[3]).toBe(127 / 255);
    expect(graph.color(1, 10)[3]).toBe(1);
  });

  it('replays a random UV start on state re-entry and seek', () => {
    const play = { s: 0, speed: 0, from: 5, to: 6, loop: false, seed: [0, 0],
      starts: [5, 15, 25, 35, 45, 55, 65, 75] };
    const graph = new StageGraph(tinyMeta([{ parent: -1, states: [0, 0, 10, 0], color: [1, 1, 1, 1] }], {
      slots: [{ node: 0, clip: { plays: [play], length: 100, layers: [[[0, 0, 0.01, 100, 1, 0.01], null], null] } }],
    }));
    const offset = graph.slotBase * 4 + 4;
    graph.evaluate(10);
    expect(graph.data[offset]).toBeCloseTo(0.65);
    graph.evaluate(0);
    expect(graph.data[offset]).toBeCloseTo(0.45);
    graph.evaluate(10);
    expect(graph.data[offset]).toBeCloseTo(0.65);
  });

  it('applies sine roll to the camera basis and returns to zero after half a turn', () => {
    const r = new StageSceneRenderer(createMockGl().gl);
    r.resize(320, 180, 4);
    r.setScene(tinyScene({ cameraRoll: [10, -10, 1600, 0, 20000] }));
    r.draw(-20 / 0.06, 16 / 9);
    expect(r['view'][1]).toBeCloseTo(-Math.sin(Math.PI / 18), 3);
    r.draw(380 / 0.06, 16 / 9);
    expect(r['view'][1]).toBeCloseTo(0);
    r.dispose();
  });
});

it('appends a lone picture and an emitter to adjacent depth-read-only stage buckets', () => {
  const { gl, counts } = createMockGl();
  const r = new StageSceneRenderer(gl);
  const picture = { node: 0, slot: 0, image: 0, blend: 1, rect: [0, 0, 100, 100], uv: [1, 1], bucket: 1 };
  const emitter = { kind: 106 as const, blend: 4, baseColor: [], shape: 1, dimensions: [1, 1, 1],
    alpha: [255, 255], uvMode: 0, reverseLayer: false };
  const buckets = Array.from({ length: 9 }, (_, i) => ({ blend: 1, twoSided: true, start: 3 * i, count: 3 }));
  const scene = tinyScene({ buckets, sprites: [picture, { ...picture, bucket: 2, emitter }] });
  scene.meta.indexCount = 27;
  scene.bin = new ArrayBuffer(3 * 52 + 27 * 4);
  const elements: number[] = [];
  gl.drawElements = (_, n) => { elements.push(n); };
  r.resize(320, 180, 4);
  r.setScene(scene);
  const { createBuffer, bufferData } = counts;
  expect(r.draw(100, 16 / 9)).toBe(9);
  expect(elements.slice(0, 3)).toEqual([9, 39, 3]);
  expect(counts).toMatchObject({ createBuffer, bufferData });
  r.dispose();
});

it('retains the last translation on a cumulative 106 cycle and on seek', () => {
  const graph = new StageGraph(tinyMeta([{
    parent: -1, color: [1, 1, 1, 1],
    ops: [{ k: 3, s: -1, p: 0, loop: true, accumulate: true, v: [
      0, 0, -5, 120, 3, 0.5, 0, 0, -3000, 120, 3, 0.5, 0, 0, -100, 120, 3, 0.5,
    ] }],
  }]));
  for (const [tick, length] of [[240, 3000], [360, 100], [361, 100], [481, 105], [601, 3100],
    [722, 200], [4020, 1100 + 5 * Math.sqrt(49 / 120)], [360, 100], [0, 0]]) {
    graph.evaluate(tick);
    expect(graph.world[11]).toBeCloseTo(-length, 5);
  }
});

it.each(['mlaa', 'dof'] as const)('releases unfinished %s programs and allows retry of the same scene', kind => {
  const { gl, counts } = createMockGl();
  const r = new StageSceneRenderer(gl);
  r.resize(320, 180, 4);
  const scene = tinyScene({ post: kind === 'mlaa' ? { kind, size: 2, threshold: 0.1, beforeGlow: false }
    : { kind, focus: null, nearRate: 1000, nearOffset: 0, farRate: 1000, farOffset: 0, divisor: 4, sky: 100000 } });
  const base = counts.createProgram;
  const failure = base + (kind === 'mlaa' ? 2 : 3);
  gl.getProgramParameter = () => counts.createProgram !== failure;
  expect(() => r.setScene(scene)).toThrow(/link error/);
  expect.soft(counts.createProgram - counts.deleteProgram).toBe(base);
  gl.getProgramParameter = () => true;
  r.setScene(scene);
  expect.soft(r['post']?.config.kind).toBe(kind);
  r.dispose();
  expect(counts.deleteProgram).toBe(counts.createProgram);
  expect(counts.deleteTexture).toBe(counts.createTexture);
});

it('passes the perspective depth coefficients and signed near/far equations to DoF', () => {
  const { gl } = createMockGl();
  const r = new StageSceneRenderer(gl);
  r.resize(320, 180, 4);
  r.setScene(tinyScene({
    camera: { eye: 1, target: 2, fov: 45, near: 1, far: 3000 },
    post: { kind: 'dof', focus: null, nearRate: 1000, nearOffset: 0, farRate: 1000,
      farOffset: 0, divisor: 4, sky: 100000 },
  }));
  r.draw(0, 16 / 9);
  const post = r['post']!;
  const [z, w, sky] = post['planes'];
  const [a, b, c, d] = post['coc'];
  expect(w / (1 + z)).toBeCloseTo(3000.145, 2);
  expect(w / (1 + z)).toBeLessThan(sky);
  expect(a * 5 + b).toBeCloseTo(0, 6);
  expect(c * 5 + d).toBeCloseTo(0, 6);
  expect(a).toBeLessThan(0);
  expect(c).toBeGreaterThan(0);
  r.dispose();
});

it('keeps the legacy particle strip for v7 scenes without a live BasicParticle', () => {
  const { gl } = createMockGl();
  const field = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement }, gl);
  const scene = tinyScene();
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const particles = { image: 'strip', view: identity, projection: identity, emitters: [{
    rect: [0, 0, 1, 1], opacity: 1, additive: true,
    record: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1],
    emitter: { colors: [[0,1,1,1,1,1,1,1,1]], sizes: [[0,1,1]], velocity: [], drift: [], speed: [[0,1]],
      shape: 2, extent: [0,0,0], max: 1, interval: 1, count: 1, emitFrames: -1, life: 1,
      size: [1,1], height: null, rotation: [0,0,0,0], local: false },
  }] };
  const pack = { stages: { '000001': { particles } }, ribbons: { byName: {} },
    stageImages: { strip: {} }, stageScenes: { '000001': scene } };
  field['assetPack'] = pack as unknown as import('../src/types.js').GameAssetPack;
  field.setStageId('1');
  const strip = field['stageParticles'];
  expect(strip).toBeTruthy();
  expect(strip!.pack(0, new Float32Array(16))).toBe(1);
  // A newer scene already owns the particles, including during hidden intervals.
  scene.meta.sprites[0].emitter = { kind: 6001008 } as never;
  field.setStageId('1');
  expect(field['stageParticles']).toBeNull();
  field.dispose();
});
