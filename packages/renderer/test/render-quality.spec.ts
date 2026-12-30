import { expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, type JudgeEvent, type SimulationSnapshot } from '@muniplay/core';
import { Canvas2DFallbackRenderer, WebGL2FieldRenderer, type RenderFrameState } from '../src/index.js';
import { GpuTimer } from '../src/webgl2/gpu-timer.js';
import { StageSceneRenderer } from '../src/webgl2/stage-scene.js';

function mockGl(adapter = 'NVIDIA GeForce RTX 4060', timer = false) {
  const enums = new Map<string, number>();
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  const gl = new Proxy({}, {
    get(_, key) {
      if (key === 'getContextAttributes') return () => ({ alpha: true, antialias: false });
      if (key === 'getExtension') return (name: string) =>
        name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 42 } :
          timer && name === 'EXT_disjoint_timer_query_webgl2' ? { TIME_ELAPSED_EXT: 43, GPU_DISJOINT_EXT: 44 } : null;
      if (key === 'getParameter') return (value: number) => value === 42 ? adapter : value === 44 ? false : 4;
      if (key === 'getRenderbufferParameter') return () => 0;
      if (key === 'checkFramebufferStatus') return () => 1;
      if (key === 'FRAMEBUFFER_COMPLETE') return 1;
      if (typeof key === 'string' && /^[A-Z]/.test(key)) {
        if (!enums.has(key)) enums.set(key, enums.size + 100);
        return enums.get(key);
      }
      return calls[String(key)] ??= vi.fn(() => /^create/.test(String(key)) ? {} : true);
    },
  }) as WebGL2RenderingContext;
  return { gl, calls };
}

function frameAt(ms: number, quality: RenderFrameState['quality']): RenderFrameState {
  return {
    curFrame: ms * 0.06, curMs: ms, recentJudges: [], fieldInfoMode: 'OFF',
    snapshot: { combo: 0, mode: 'play' } as SimulationSnapshot,
    options: DEFAULT_PLAY_OPTIONS, input: { groundMask: 0, airMask: 0 }, quality,
  };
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
  const frame = frameAt(500, 'high');
  const depthTargets = new Set(calls.framebufferRenderbuffer.mock.calls.flatMap((args, i) => {
    if (args[1] !== gl.DEPTH_ATTACHMENT) return [];
    const order = calls.framebufferRenderbuffer.mock.invocationCallOrder[i];
    const bound = calls.bindFramebuffer.mock.invocationCallOrder.findLastIndex(n => n < order);
    return [calls.bindFramebuffer.mock.calls[bound][1]];
  }));
  const resources = renderer.getTelemetry().resourceAllocCount;
  for (const [quality, width, height, samples] of [
    ['high', 2560, 1440, 4], ['medium', 1920, 1080, 2], ['low', 1280, 720, 0],
    ['minimal', 960, 540, 0], ['high', 2560, 1440, 4],
  ] as const) {
    calls.bindFramebuffer.mockClear();
    calls.blitFramebuffer?.mockClear();
    frame.quality = quality;
    renderer.render(frame);
    expect(renderer.getTelemetry()).toMatchObject({ renderWidth: width, renderHeight: height,
      msaaSamples: samples, resourceAllocCount: resources });
    expect(renderer.getTelemetry().drawCalls).toBeLessThanOrEqual(25);
    expect(renderer.unprojectPointer(0.52, 0.69)).toEqual(pointer);
    expect(renderer.getViewportPixels()).toEqual(viewport);
    expect(depthTargets.has(calls.bindFramebuffer.mock.calls[0][1])).toBe(true);
    if (quality !== 'high') {
      expect(calls.blitFramebuffer).toHaveBeenCalledTimes(samples ? 2 : 1);
      expect(calls.blitFramebuffer).toHaveBeenLastCalledWith(0, 0, width, height, 0, 80, 2560, 1520, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }
  }
  renderer.dispose();
});

it.each([['Adreno (TM) 740', 'medium'], ['Mali-G715', 'medium'], ['Maleoon 910', 'medium'], ['NVIDIA GeForce RTX 4060', 'high']])(
  'starts %s at %s', (adapter, quality) => {
    const { gl } = mockGl(adapter);
    const r = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'auto' }, gl);
    expect(r.getInitialQuality()).toBe(quality);
    expect(r.getTelemetry().adapter).toBe(adapter);
    r.dispose();
  });

it('keeps integrated auto within its prepared tiers and releases unused target classes when idle', () => {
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

it('defaults to medium on Android when the adapter is unavailable', () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 12)' });
  try {
    const { gl } = mockGl('');
    const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'auto' }, gl);
    expect(renderer.getInitialQuality()).toBe('medium');
    renderer.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([['low', 1280, 720], ['minimal', 960, 540]] as const)(
  'draws %s into the capped default framebuffer with opaque alpha', (quality, capW, capH) => {
    const { gl, calls } = mockGl();
    const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality }, gl);
    const render = (hasPack: boolean, width: number, height: number) => {
      renderer.resize(width, height, 1);
      // Exercise the arcade passes without depending on installed textures.
      Object.assign(renderer, { assetPack: hasPack ? { arcadeGlyphs: { glyphs: {} } } : null });
      renderer.render(frameAt(500, quality));
      expect(calls.createFramebuffer).toBeUndefined();
      expect(calls.renderbufferStorageMultisample).toBeUndefined();
      expect(calls.blitFramebuffer).toBeUndefined();
      expect(calls.invalidateFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, [gl.DEPTH]);
      expect(calls.colorMask.mock.calls.slice(-2)).toEqual([[false, false, false, true], [true, true, true, true]]);
      expect(calls.clear).toHaveBeenLastCalledWith(gl.COLOR_BUFFER_BIT);
      expect(renderer.getTelemetry()).toMatchObject({ canvasHeight: capH, msaaSamples: 0 });
      expect(renderer.getTelemetry().canvasWidth).toBeLessThanOrEqual(capW);
      expect(renderer.getTelemetry().drawCalls).toBeLessThanOrEqual(25);
    };
    render(true, 2560, 1440);
    expect(renderer.getViewportPixels()).toMatchObject({ x: 0, y: 0, width: capW, height: capH });
    render(false, 1800, 1440);
    expect(renderer.getViewportPixels().y).toBeGreaterThan(0);
    renderer.dispose();
  });

it('ingests a skipped frame at its own time and keeps its sparks and popup after the recent list changes', () => {
  const { gl, calls } = mockGl();
  const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'minimal' }, gl);
  const judge: JudgeEvent = {
    tickId: 0, noteId: 0, category: 'TAP', grade: 4, timingSide: 'NONE', frame: 30,
    deltaFrame: 0, lane: 2, width: 4, height: 0,
  };
  const skipped = frameAt(500, 'minimal');
  skipped.recentJudges = [judge];
  renderer.advanceEffects(skipped);
  expect(calls.drawArrays).toBeUndefined();
  const popups = renderer['judgePopupBatcher'].popups;
  expect(popups.find(popup => popup.active)).toMatchObject({ tickId: 0, startMs: 500 });
  renderer.render(frameAt(508, 'minimal'));
  expect(renderer['liveSparks']).toBeGreaterThan(0);
  expect(renderer['judgePopupBatcher'].quadCount).toBeGreaterThan(0);
  renderer.dispose();
});

it('only times manual tiers with diagnostics and drops pending samples when reenabled', () => {
  const { gl, calls } = mockGl('NVIDIA', true);
  const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'low' }, gl);
  const frame = frameAt(500, 'low');
  for (let i = 0; i < 8; i++) renderer.render(frame);
  expect(calls.beginQuery).toBeUndefined();
  renderer.setGpuTiming(true);
  for (let i = 0; i < 8; i++) renderer.render(frame);
  expect(calls.beginQuery).toHaveBeenCalledTimes(2);
  expect(renderer.getTelemetry().gpuRenderId).toBe(12);
  renderer.setGpuTiming(false);
  renderer.render(frame);
  expect(calls.beginQuery).toHaveBeenCalledTimes(2);
  renderer.setGpuTiming(true);
  renderer.render(frame);
  expect(renderer.getTelemetry().gpuFrameMs).toBeNull();
  for (let i = 0; i < 4; i++) renderer.render(frame);
  expect(renderer.getTelemetry().gpuRenderId).toBe(21);
  renderer.dispose();
});

it('draws no backdrop for a pack that says it has no stage', () => {
  const { gl, calls } = mockGl();
  const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement, quality: 'high' }, gl);
  renderer.resize(1280, 720, 1);
  const backdrops = (manifest: object) => {
    Object.assign(renderer, { assetPack: { arcadeGlyphs: { glyphs: {} }, manifest } });
    calls.useProgram?.mockClear();
    renderer.render(frameAt(500, 'high'));
    return calls.useProgram.mock.calls.filter(([program]) => program === renderer['backdropProg']).length;
  };
  expect(backdrops({})).toBe(1);
  expect(backdrops({ noStage: { notesFieldLine: 'white' } })).toBe(0);
  renderer.dispose();
});

it('draws no backdrop without a stage in the Canvas2D fallback either', () => {
  const createLinearGradient = vi.fn(() => ({ addColorStop: () => {} }));
  const ctx = new Proxy({ createLinearGradient }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    set: () => true,
  });
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Canvas2DFallbackRenderer({ canvas });
  const gradients = (manifest: object) => {
    Object.assign(renderer, { assetPack: { manifest } });
    createLinearGradient.mockClear();
    renderer.render(frameAt(500, 'high'));
    return createLinearGradient.mock.calls.length;
  };
  expect(gradients({}) - gradients({ noStage: { notesFieldLine: 'white' } })).toBe(1);
  renderer.dispose();
});
