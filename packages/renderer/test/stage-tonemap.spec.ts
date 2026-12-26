import { describe, expect, it } from 'vitest';
import { StageTonemapPass, type StageTonemap } from '../src/webgl2/stage-tonemap.js';

interface Location {
  name: string;
}

function createMockGl() {
  const counts: Record<string, number> = {};
  const uniforms: Record<string, number[]> = {};
  const storage: number[][] = [];
  const gl = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      if (/^[A-Z][A-Z0-9_]*$/.test(prop)) return 1;
      const fn = (...args: unknown[]) => {
        counts[prop] = (counts[prop] ?? 0) + 1;
        if (/^create/.test(prop)) return {};
        if (prop === 'getUniformLocation') return { name: args[1] };
        if (/^get(Shader|Program)Parameter$/.test(prop)) return true;
        if (prop === 'texStorage2D') storage.push([args[1], args[3], args[4]] as number[]);
        if (/^uniform/.test(prop)) uniforms[(args[0] as Location).name] = args.slice(1) as number[];
        return undefined;
      };
      target[prop] = fn;
      return fn;
    },
  });
  return { gl: gl as unknown as WebGL2RenderingContext, counts, uniforms, storage };
}

const settings: StageTonemap = {
  bloomRetinaRatio: 0.1,
  bloomRange: 0.2,
  bloomLevelRange: 0,
  bloomIntensity: 0.7,
  bloomOffset: 0.1,
  starCount: 1,
  starAngle: 45,
  starLength: 0.35,
  starRetinaRatio: 0.1,
  starRange: 0.01,
  starIntensity: 0.5,
  starOffset: 0.1,
  toneRetinaRatio: 0.5,
  toneRetinaSpeed: 0.2,
  toneMiddleGray: 0.5,
  curve: [0.22, 0.3, 0.1, 0.2, 0.01, 0.3, 11.2],
};
const TONE = [1.12, 0, 1, 1.2, 1];

function setup() {
  const mock = createMockGl();
  const pass = new StageTonemapPass(mock.gl, 1);
  const render = (frame: number) => {
    const calls = pass.render({} as WebGLTexture, settings, frame, TONE, null, 1920, 1080);
    return { calls, adapt: mock.uniforms.uAdapt[0] };
  };
  return { ...mock, pass, render };
}

describe('StageTonemapPass', () => {
  it('draws nothing before its buffers exist', () => {
    const { pass, counts } = setup();
    expect(pass.render({} as WebGLTexture, settings, 0, TONE, null, 1920, 1080)).toBe(0);
    expect(counts.drawArrays).toBeUndefined();
  });

  it('uses the level sizes of a 1080p picture on every canvas', () => {
    for (const [width, height] of [[1920, 1080], [960, 540]]) {
      const { pass, storage } = setup();
      pass.resize(width, height);
      expect(storage).toEqual([[5, 480, 270], [1, 30, 18], [1, 30, 18], [1, 480, 338], [1, 480, 270], [1, 480, 270]]);
    }
  });

  it('takes five draw calls and creates no GPU objects while a stage plays', () => {
    const { pass, render, counts } = setup();
    pass.resize(1920, 1080);
    const created = { ...counts };
    for (let i = 0; i < 4; i++) expect(render(i).calls).toBe(5);
    expect(counts.drawArrays).toBe(20);
    for (const name of ['createTexture', 'createFramebuffer', 'createProgram', 'createVertexArray', 'texStorage2D', 'getUniformLocation']) {
      expect(counts[name]).toBe(created[name]);
    }
  });

  it('adapts the exposure by frames passed, whatever the display rate', () => {
    const { pass, render } = setup();
    pass.resize(1920, 1080);
    expect(render(100).adapt).toBe(1);
    expect(render(101).adapt).toBeCloseTo(0.2, 9);
    const half = render(101.5).adapt;
    expect(1 - (1 - half) * (1 - render(102).adapt)).toBeCloseTo(0.2, 9);
    expect(render(104).adapt).toBeCloseTo(0.36, 9);
  });

  it('holds on a repeated frame and settles at once after a seek, reset or resize', () => {
    const { pass, render } = setup();
    pass.resize(1920, 1080);
    render(500);
    expect(render(500).adapt).toBe(0);
    expect(render(499).adapt).toBe(0);
    expect(render(501).adapt).toBeCloseTo(0.2, 9);
    expect(render(5000).adapt).toBeCloseTo(1, 9);
    expect(render(10).adapt).toBe(1);
    pass.reset();
    expect(render(11).adapt).toBe(1);
    pass.resize(960, 540);
    expect(render(12).adapt).toBe(1);
  });

  it('frees every object it made', () => {
    const { pass, counts } = setup();
    pass.resize(1920, 1080);
    pass.resize(960, 540);
    pass.dispose();
    expect(counts.deleteTexture).toBe(counts.createTexture);
    expect(counts.deleteFramebuffer).toBe(counts.createFramebuffer);
    expect(counts.deleteProgram).toBe(counts.createProgram);
    expect(counts.deleteVertexArray).toBe(counts.createVertexArray);
  });
});
