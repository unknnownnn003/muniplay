import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseC2s } from '@muniplay/core';
import type { IFieldRenderer, RenderQuality } from '@muniplay/renderer';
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

  it.each([5, 12, 30])('steps down within seconds on a device that only ever reaches %i fps', (fps) => {
    const quality = new QualityController('auto');
    let now = 0;
    const run = (ms: number) => { for (const end = now + ms; now < end;) quality.sample(now += 1000 / fps, 1000 / fps, 3, null); };
    run(2000);
    expect(quality.active).toBe('medium');
    run(4000);
    expect(quality.active).toBe('low');
    run(60000);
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

it('uses device pixels for high HUD and independently caps medium and low HUD', () => {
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
    for (const [tier, w, h] of [['high', 3840, 2160], ['medium', 1920, 1080], ['low', 1280, 720]] as const) {
      player.setQuality(tier);
      player.resize(1920, 1080, 2);
      expect([hud.width, hud.height]).toEqual([w, h]);
      expect([hud.style.width, hud.style.height]).toEqual(['1920px', '1080px']);
    }
  } finally {
    player.destroy();
  }
});
