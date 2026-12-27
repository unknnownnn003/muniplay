import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseC2s } from '@muniplay/core';
import type { IFieldRenderer, RenderFrameState, RenderQuality } from '@muniplay/renderer';
import { MuniPlayer } from '../src/player.js';
import { QualityController } from '../src/quality.js';

describe('automatic quality', () => {
  it('starts from the device hint, waits for sustained headroom, then steps up', () => {
    const quality = new QualityController('auto');
    quality.set('auto', 'low');
    let now = 0;
    const sample = (frames: number, cpu: number, gpu: number | null) => {
      for (let i = 0; i < frames; i++) {
        now += 1000 / 165;
        quality.sample(now, 1000 / 165, cpu, gpu);
      }
    };
    sample(500, 1, 1.5);
    expect(quality.active).toBe('low');
    sample(300, 1, 1.5);
    expect(quality.active).toBe('medium');
    sample(180, 1, 9); // A new tier briefly overruns and is still cooling down.
    expect(quality.active).toBe('medium');
    sample(330, 1, 9);
    expect(quality.active).toBe('low');
    sample(1000, 1, 1.5);
    expect(quality.active).toBe('low');
    sample(1800, 1, 1.5);
    expect(quality.active).not.toBe('low');
  });

  it('waits longer after every failed step up', () => {
    const quality = new QualityController('auto');
    quality.set('auto', 'low');
    const drops: number[] = [];
    for (let now = 0; now < 300_000; now += 1000 / 60) {
      const before = quality.active;
      quality.sample(now, 1000 / 60, before === 'low' ? 16 : 3, null, 1);
      if (before === 'low' && quality.active === 'minimal') drops.push(now);
    }
    expect(drops.length).toBeGreaterThan(2);
    expect(drops.length).toBeLessThan(6);
    for (let i = 2; i < drops.length; i++) {
      expect(drops[i] - drops[i - 1]).toBeGreaterThan(1.5 * (drops[i - 1] - drops[i - 2]));
    }
  });

  it.each([5, 12, 30])('steps down within seconds on a device that only ever reaches %i fps', (fps) => {
    const quality = new QualityController('auto');
    let now = 0;
    const run = (ms: number) => { for (const end = now + ms; now < end;) quality.sample(now += 1000 / fps, 1000 / fps, 3, null); };
    run(2000);
    expect(quality.active).toBe('medium');
    run(2600);
    expect(quality.active).toBe('low');
    run(60000);
    expect(quality.active).toBe('minimal');
  });

  it('keeps a low tier that earned headroom while presenting on alternate callbacks', () => {
    const quality = new QualityController('auto');
    quality.set('auto', 'low');
    for (let i = 0; i < 2400; i++) quality.sample(i * 8.33, 8.33, 1, 1, 3, 0, true);
    expect(quality.active).toBe('low');
  });

  it('detects missed 120 Hz frames without GPU timing', () => {
    const quality = new QualityController('auto');
    let now = 5000;
    for (let i = 0; i < 16; i++) quality.sample(now += 1000 / 120, 1000 / 120, 1, null);
    quality.sample(now += 1000, 1000, 1, null);
    expect(quality.active).toBe('high');
    for (let i = 0; i < 16; i++) quality.sample(now += 1000 / 120, 1000 / 120, 1, null);
    for (let i = 0; i < 70; i++) quality.sample(now += 1000 / 60, 1000 / 60, 1, null);
    expect(quality.active).toBe('medium');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the audio-driven simulation and field unchanged across quality switches and missed rAFs', async () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nHLD\t2\t0\t4\t2\t192\nTAP\t3\t0\t6\t2');
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {});
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  async function run(stepMs: number, changeQuality: boolean) {
    const rendered: { time: number; quality: RenderQuality | undefined }[] = [];
    const renderer: IFieldRenderer = {
      backend: 'canvas2d',
      resize: vi.fn(), dispose() {}, setChart() {},
      render: f => rendered.push({ time: f.curMs, quality: f.quality }),
      unprojectPointer: () => ({ rawLane: 5, lane: 5, row: 0, airZone: 0 }),
      getTelemetry: () => ({ backend: 'canvas2d', drawCalls: 0, activeNotes: 0, activeRibbonQuads: 0, resourceAllocCount: 0 }),
      getInitialQuality: () => 'low',
    };
    const player = new MuniPlayer(new HTMLCanvasElement(), {
      renderer, quality: 'auto', mode: 'autoplay', enableCanvasPointer: false, enableKeyboard: false,
    });
    try {
      expect(player.getQuality()).toBe('auto');
      expect(player.getTelemetry().activeQuality).toBe('low');
      await player.load(chart);
      player.setQuality('high');
      expect(player.getState()).toBe('ready');
      rendered.length = 0;
      const resize = renderer.resize as ReturnType<typeof vi.fn>;
      resize.mockClear();
      player['state'] = 'playing';
      let mediaMs = 0;
      vi.spyOn(player.getAudioEngine(), 'update').mockImplementation(() => mediaMs);
      const times: number[] = [];
      for (mediaMs = 0; mediaMs < 6700; mediaMs += stepMs) {
        if (changeQuality && times.length === 7) player.setQuality('medium');
        if (changeQuality && times.length === 25) player.setQuality('low');
        times.push(mediaMs);
        player['tickFrame'](mediaMs);
        if (changeQuality && times.length === 36) mediaMs += 160;
      }
      expect(rendered.map(f => f.time)).toEqual(times);
      expect(resize).not.toHaveBeenCalled();
      if (changeQuality) expect(new Set(rendered.map(f => f.quality))).toEqual(new Set(['high', 'medium', 'low']));
      const snapshot = player.getSnapshot()!;
      return {
        score: snapshot.score, counts: snapshot.counts,
        timings: player.getJudgeHistory().map(j => [j.tickId, j.grade, j.deltaFrames]),
      };
    } finally {
      player.destroy();
    }
  }
  const fast = await run(1000 / 165, false);
  expect(fast.score).toBeGreaterThan(0);
  expect(await run(1000 / 30, true)).toEqual(fast);
});

it('uses device pixels for high HUD and independently caps the other HUD tiers', () => {
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {
    width = 3840;
    height = 2160;
    style = {};
    getContext() { return null; }
  });
  const canvas = new HTMLCanvasElement();
  const hud = new HTMLCanvasElement();
  const renderer: IFieldRenderer = {
    backend: 'webgl2', resize() {}, setChart() {}, render() {}, dispose() {},
    unprojectPointer: () => ({ rawLane: 2, lane: 2, row: 0, airZone: 0 }),
    getViewportPixels: () => ({ x: 0, y: 0, width: 3840, height: 2160, aspect: 16 / 9 }),
    getTelemetry: () => ({ backend: 'webgl2', drawCalls: 0, activeNotes: 0, activeRibbonQuads: 0, resourceAllocCount: 0 }),
  };
  const player = new MuniPlayer(canvas, {
    renderer, hudCanvas: hud, arcadeHudVisible: true, enableCanvasPointer: false, enableKeyboard: false,
  });
  try {
    for (const [tier, w, h] of [['high', 3840, 2160], ['medium', 1920, 1080], ['low', 1280, 720], ['minimal', 960, 540]] as const) {
      player.setQuality(tier);
      player.resize(1920, 1080, 2);
      expect([hud.width, hud.height]).toEqual([w, h]);
      expect([hud.style.width, hud.style.height]).toEqual(['1920px', '1080px']);
    }
  } finally {
    player.destroy();
  }
});

function recordingRenderer(): IFieldRenderer {
  return {
    backend: 'webgl2', resize: vi.fn(), setChart() {}, dispose() {},
    render: vi.fn(), advanceEffects: vi.fn(),
    unprojectPointer: () => ({ rawLane: 0, lane: 0, row: 0, airZone: 0 }),
    getTelemetry: () => ({ backend: 'webgl2', drawCalls: 0, activeNotes: 0, activeRibbonQuads: 0, resourceAllocCount: 0 }),
  };
}

it.each([90, 100, 120, 144])('presents at the expected rate on a %i Hz display and consumes every judgement on time', async hz => {
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {});
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const renderer = recordingRenderer();
  const judgedAt = new Map<number, number>();
  const consume = (f: RenderFrameState) => {
    for (const judge of f.recentJudges) {
      if (!judgedAt.has(judge.tickId)) judgedAt.set(judge.tickId, f.curMs);
    }
  };
  const presented: number[] = [];
  const skipped: number[] = [];
  renderer.render = f => { presented.push(f.curMs); consume(f); };
  renderer.advanceEffects = f => { skipped.push(f.curMs); consume(f); };
  const hudFrames: { time: number; score: number }[] = [];
  const setReduced = vi.fn();
  const player = new MuniPlayer(new HTMLCanvasElement(), {
    renderer, quality: 'low', mode: 'autoplay', arcadeHudVisible: true, enableCanvasPointer: false, enableKeyboard: false,
    hudRenderer: {
      resize() {}, dispose() {}, reset() {}, setAssetPack() {}, setVisible() {}, isVisible: () => true, setReduced,
      render: f => hudFrames.push({ time: f.curMs, score: f.snapshot.score }),
    },
  });
  try {
    const notes = Array.from({ length: 48 }, (_, i) => `TAP\t0\t${24 + i * 4}\t${i % 16}\t1`);
    await player.load(['BPM\t0\t0\t120', ...notes, 'TAP\t4\t0\t0\t1'].join('\n'));
    const audio = player.getAudioEngine();
    let now = 0;
    vi.spyOn(audio, 'update').mockImplementation(() => now);
    player['state'] = 'playing';
    presented.length = hudFrames.length = 0;
    const count = 3 * hz;
    for (let i = 0; i < count; i++) {
      now = 1000 * i / hz;
      player['tickFrame'](now);
    }
    expect(audio.update).toHaveBeenCalledTimes(count);
    expect(presented.length + skipped.length).toBe(count);
    expect(player.getTelemetry().rafHz).toBeCloseTo(hz, 5);
    expect(player.getTelemetry().frameP95Ms).toBeCloseTo(1000 / hz, 5);
    expect(player.getTelemetry().longFrameRatio).toBe(0);
    expect(player.getTelemetry().presentHz).toBeCloseTo(hz >= 100 ? hz / 2 : hz, 5);
    expect(player.getJudgeHistory()).toHaveLength(48);
    for (const event of player.getJudgeHistory()) {
      expect(judgedAt.get(event.tickId)).toBeCloseTo(event.curMs, 8);
    }
    expect(skipped.length > 0).toBe(hz >= 100);
    if (hz >= 100) expect(skipped.some(time => [...judgedAt.values()].includes(time))).toBe(true);
    expect(hudFrames.at(-1)!.score).toBeGreaterThan(hudFrames[0].score);
    for (let i = 1; i < hudFrames.length; i++) {
      expect(hudFrames[i].time - hudFrames[i - 1].time).toBeGreaterThanOrEqual(1000 / 30 - 1e-6);
    }
    expect(setReduced).toHaveBeenLastCalledWith(true);

    if (hz === 120) {
      // A device that only reaches every other callback must not lose half of those as well.
      const before = presented.length;
      for (let i = 0; i < 30; i++) player['tickFrame'](now += 1000 / 60);
      expect(presented.length - before).toBe(30);
    }

    now += 35;
    player['tickFrame'](now);
    expect(player.getTelemetry().longFrameRatio).toBeGreaterThan(0);
    player.seek(-100);
    expect(presented.at(-1)).toBe(-100);
    now = -50;
    player['tickFrame'](2000 + 50);
    expect(hudFrames.at(-1)!.time).toBeCloseTo(-50);
  } finally {
    player.destroy();
  }
});

it('switches prepared tiers at a frame boundary and defers new targets until pause while resizing at once', () => {
  const measure = vi.fn(() => ({ width: 640, height: 360 }));
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget { getBoundingClientRect = measure; });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const renderer = recordingRenderer();
  let prepared: RenderQuality | 'auto' = 'auto';
  renderer.getInitialQuality = () => 'medium';
  renderer.prepareQuality = vi.fn(quality => { prepared = quality; });
  renderer.supportsQuality = quality => prepared === 'auto' ? quality !== 'high' : prepared === quality;
  renderer.setGpuTiming = vi.fn();
  const player = new MuniPlayer(new HTMLCanvasElement(), {
    renderer, quality: 'auto', enableCanvasPointer: false, enableKeyboard: false,
  });
  try {
    vi.mocked(renderer.prepareQuality).mockClear();
    vi.mocked(renderer.resize).mockClear();
    measure.mockClear();
    player['state'] = 'playing';
    player.setQuality('minimal');
    expect(player.getTelemetry()).toMatchObject({ qualityPending: true, activeQuality: 'medium' });
    player['tickFrame'](50);
    expect(player.getTelemetry()).toMatchObject({ qualityPending: false, activeQuality: 'minimal' });
    expect(renderer.setGpuTiming).toHaveBeenLastCalledWith(false);
    player.setDiagnostics(true);
    expect(renderer.setGpuTiming).toHaveBeenLastCalledWith(true);
    player.setDiagnostics(false);
    expect(renderer.setGpuTiming).toHaveBeenLastCalledWith(false);

    player.setQuality('high');
    player.resize(900, 600, 1);
    player['tickFrame'](66);
    expect(player.getTelemetry()).toMatchObject({ quality: 'high', qualityPending: true, activeQuality: 'minimal' });
    expect(measure).not.toHaveBeenCalled();
    expect(renderer.prepareQuality).not.toHaveBeenCalled();
    expect(renderer.resize).toHaveBeenLastCalledWith(900, 600, 1);
    player.pause();
    expect(player.getTelemetry()).toMatchObject({ qualityPending: false, activeQuality: 'high' });
    expect(renderer.prepareQuality).toHaveBeenCalledWith('high');
    expect(renderer.resize).toHaveBeenLastCalledWith(900, 600, 1);
    expect(measure).not.toHaveBeenCalled();
  } finally {
    player.destroy();
  }
});

it('reports very slow frames and limits costly HUD draws while the field and clock keep updating', async () => {
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {});
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 12; wv) Chrome/99.0.4844.88' });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let now = 0;
  let cpuNow = 0;
  let cost = 1398;
  const render = vi.fn(() => { cpuNow += cost; });
  const renderer = recordingRenderer();
  const player = new MuniPlayer(new HTMLCanvasElement(), {
    renderer, quality: 'high', mode: 'autoplay', arcadeHudVisible: true,
    enableCanvasPointer: false, enableKeyboard: false,
    hudRenderer: {
      render, resize() {}, dispose() {}, reset() {}, setAssetPack() {}, setVisible() {}, isVisible: () => true,
    },
  });
  try {
    await player.load('BPM\t0\t0\t120\nTAP\t1\t0\t4\t1\nTAP\t60\t0\t2\t1');
    const update = vi.spyOn(player.getAudioEngine(), 'update').mockImplementation(() => now);
    vi.spyOn(performance, 'now').mockImplementation(() => cpuNow);
    player['state'] = 'playing';
    const tick = (ms: number) => {
      now += ms;
      cpuNow = now;
      player['tickFrame'](now);
    };
    render.mockClear();
    vi.mocked(renderer.render).mockClear();
    for (let i = 0; i < 3; i++) tick(1400);
    expect(render).toHaveBeenCalledTimes(3);
    expect(player.getTelemetry()).toMatchObject({
      chromiumMajor: 99, rafHz: 1000 / 1400, presentHz: 1000 / 1400, frameP95Ms: 1400, hudCpuMs: 1398,
    });

    for (let i = 0; i < 3; i++) tick(1400);
    expect(render).toHaveBeenCalledTimes(3);
    tick(1400);
    expect(render).toHaveBeenCalledTimes(4);
    expect(player.getTelemetry().hudHz).toBeCloseTo(1000 / 5600);
    expect(renderer.render).toHaveBeenCalledTimes(7);
    expect(update).toHaveBeenCalledTimes(7);
    expect(player.getJudgeHistory()).toHaveLength(1);

    player.seek(now);
    expect(render).toHaveBeenCalledTimes(5);
    const beforePause = render.mock.calls.length;
    player.pause();
    expect(render).toHaveBeenCalledTimes(beforePause + 1);
    player['state'] = 'playing';
    cost = 1;
    for (let i = 0; i < 1200; i++) tick(1000 / 60);
    expect(player.getTelemetry().hudHz).toBeCloseTo(60);
    expect(player.getTelemetry().activeQuality).toBe('high');
  } finally {
    player.destroy();
  }
});
