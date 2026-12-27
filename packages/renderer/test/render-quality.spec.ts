import { expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, type SimulationSnapshot } from '@muniplay/core';
import { WebGL2FieldRenderer, type RenderFrameState } from '../src/index.js';
import { GpuTimer } from '../src/webgl2/gpu-timer.js';
import { StageSceneRenderer } from '../src/webgl2/stage-scene.js';

function mockGl(adapter = 'NVIDIA GeForce RTX 4060') {
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  const gl = new Proxy({}, {
    get(_, key) {
      if (key === 'getContextAttributes') return () => ({ alpha: true, antialias: false });
      if (key === 'getExtension') return (name: string) =>
        name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 42 } : null;
      if (key === 'getParameter') return (value: number) => value === 42 ? adapter : 4;
      if (key === 'getRenderbufferParameter') return () => 0;
      if (key === 'checkFramebufferStatus') return () => 1;
      if (/^[A-Z]/.test(String(key))) return 1;
      return calls[String(key)] ??= vi.fn(() => /^create/.test(String(key)) ? {} : true);
    },
  }) as WebGL2RenderingContext;
  return { gl, calls };
}

it('presents reduced field pixels into the original viewport without allocating on a tier switch', () => {
  const { gl, calls } = mockGl();
  const canvas = {} as HTMLCanvasElement;
  const renderer = new WebGL2FieldRenderer({ canvas, quality: 'auto' }, gl);
  renderer.resize(1280, 800, 2);
  expect(renderer.getInitialQuality()).toBe('high');
  const viewport = renderer.getViewportPixels();
  expect(viewport).toMatchObject({ x: 0, y: 80, width: 2560, height: 1440 });
  const pointer = renderer.unprojectPointer(0.52, 0.69);
  const frame: RenderFrameState = {
    curFrame: 30, curMs: 500, recentJudges: [], snapshot: { combo: 0, mode: 'play' } as SimulationSnapshot,
    options: DEFAULT_PLAY_OPTIONS, input: { groundMask: 0, airMask: 0 }, quality: 'high',
  };
  const resources = renderer.getTelemetry().resourceAllocCount;
  for (const [quality, width, height, samples] of [
    ['high', 2560, 1440, 4], ['medium', 1920, 1080, 2], ['low', 1280, 720, 2], ['high', 2560, 1440, 4],
  ] as const) {
    frame.quality = quality;
    renderer.render(frame);
    expect(renderer.getTelemetry()).toMatchObject({ renderWidth: width, renderHeight: height,
      msaaSamples: samples, resourceAllocCount: resources });
    expect(renderer.getTelemetry().drawCalls).toBeLessThanOrEqual(25);
    expect(renderer.unprojectPointer(0.52, 0.69)).toEqual(pointer);
    expect(renderer.getViewportPixels()).toEqual(viewport);
    if (samples === 2) {
      expect(calls.blitFramebuffer).toHaveBeenLastCalledWith(0, 0, width, height, 0, 80, 2560, 1520, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }
  }
  renderer.dispose();
});

it.each([['Adreno (TM) 740', 'medium'], ['Mali-G715', 'medium'], ['NVIDIA GeForce RTX 4060', 'high']])(
  'starts %s at %s', (adapter, quality) => {
    const { gl } = mockGl(adapter);
    const r = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'auto' }, gl);
    expect(r.getInitialQuality()).toBe(quality);
    r.dispose();
  });

it('keeps integrated auto within its two prepared tiers and releases unused target classes when idle', () => {
  const { gl, calls } = mockGl('Intel(R) UHD Graphics 630');
  const canvas = {} as HTMLCanvasElement;
  const r = new WebGL2FieldRenderer({ canvas, quality: 'auto' }, gl);
  r.resize(1920, 1080, 2);
  expect(r.getInitialQuality()).toBe('low');
  expect(r.supportsQuality('high')).toBe(false);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(1920 * 1080);
  expect(calls.renderbufferStorageMultisample.mock.calls.every(([, samples]) => samples <= 2)).toBe(true);
  r.prepareQuality('low');
  expect(r.supportsQuality('medium')).toBe(false);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(1280 * 720);
  expect(calls.deleteTexture).toHaveBeenCalled();
  r.prepareQuality('high');
  expect(r.supportsQuality('medium')).toBe(false);
  expect(canvas.width * canvas.height).toBe(3840 * 2160);
  r.dispose();
});

it('reuses the medium stage picture and refreshes after a seek, opening phase change or resize', () => {
  const { gl } = mockGl();
  const stage = new StageSceneRenderer(gl);
  stage.resizeReduced(1280, 720);
  Object.assign(stage, { scene: {} });
  const draw = vi.spyOn(stage, 'draw').mockReturnValue(3);
  const pixels = { width: 1280, height: 720 };
  for (const ms of [100, 108, 116, 125]) expect(stage.drawReduced(ms, 16 / 9, pixels, false, false)).toBe(true);
  expect(draw).toHaveBeenCalledTimes(1);
  expect(stage.updatedDrawCalls).toBe(0);
  stage.drawReduced(126, 16 / 9, pixels, false, true);
  stage.drawReduced(104, 16 / 9, pixels, false, false);
  stage.drawReduced(110, 16 / 9, pixels, true, false);
  stage.resizeReduced(960, 540);
  stage.drawReduced(120, 16 / 9, pixels, true, false);
  expect(draw).toHaveBeenCalledTimes(5);
  expect(stage.updatedDrawCalls).toBe(3);
  stage.invalidateReducedFrame();
  stage.drawReduced(200, 16 / 9, pixels, false, false, 100);
  stage.drawReduced(250, 16 / 9, pixels, false, false, 125);
  expect(stage.updatedDrawCalls).toBe(0);
});

it('reads GPU queries asynchronously and discards results from another tier or a disjoint clock', () => {
  let available = false;
  let disjoint = false;
  const read = vi.fn(() => 3e6);
  const gl = {
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
    getExtension: () => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }),
    getParameter: () => disjoint,
    createQuery: () => ({}),
    beginQuery: vi.fn(),
    endQuery: vi.fn(),
    deleteQuery: vi.fn(),
    getQueryParameter: (_query: WebGLQuery, value: number) => value === 1 ? available : read(),
  } as unknown as WebGL2RenderingContext;
  const timer = new GpuTimer(gl);
  for (let i = 0; i < 6; i++) { timer.begin(); timer.end(); }
  expect(read).not.toHaveBeenCalled();
  timer.invalidate();
  available = true;
  for (let i = 0; i < 5; i++) { timer.begin(); timer.end(); }
  expect(timer.ms).toBe(3);
  expect(read).toHaveBeenCalledTimes(1);
  disjoint = true;
  for (let i = 0; i < 4; i++) { timer.begin(); timer.end(); }
  expect(timer.ms).toBeNull();
  timer.dispose();
});
