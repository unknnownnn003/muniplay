import { DEFAULT_PLAY_OPTIONS, MS_PER_FRAME, SE_VOLUME_CURVE } from '@muniplay/core';
import { describe, expect, it, vi } from 'vitest';
import {
  AudioEngine,
  type AudioClockSource,
  PllAudioClock,
  SE_PRESETS,
  SynthSeBank,
  getCueGainFromOptions,
  resolveSeVolumeGain,
} from '../src/audio/index.js';

describe('PllAudioClock', () => {
  it('advances monotonically in standalone wall-clock fallback mode and respects playbackRate', () => {
    let perf = 1000;
    const clock = new PllAudioClock({ now: () => perf });

    clock.startWallClock(0, perf);
    expect(clock.getMode()).toBe('wallclock');
    expect(clock.isRunning()).toBe(true);

    perf += 100;
    expect(clock.update(perf)).toBeCloseTo(100, 6);

    // Change playbackRate to 0.5x
    clock.setPlaybackRate(0.5, perf);
    perf += 200;
    expect(clock.update(perf)).toBeCloseTo(200, 6);

    // Pause and resume without jumping
    const pausedAt = clock.pause(perf);
    expect(pausedAt).toBeCloseTo(200, 6);
    perf += 500;
    expect(clock.getMediaMs(perf)).toBeCloseTo(200, 6);

    clock.resume(perf);
    perf += 100;
    expect(clock.update(perf)).toBeCloseTo(250, 6);
  });

  it('fuses AudioContext.getOutputTimestamp() and smoothly locks within +-0.5% skew clamp', () => {
    let perf = 5000;
    let ctxTimeSec = 10.0;
    // Simulate audio clock running +25ms ahead (sub-threshold < 80ms)
    const mockCtx: AudioClockSource = {
      get currentTime() {
        return ctxTimeSec;
      },
      getOutputTimestamp: () => ({
        contextTime: ctxTimeSec + 0.025,
        performanceTime: perf,
      }),
    };

    const clock = new PllAudioClock({ now: () => perf });
    clock.startAudioContext(0, mockCtx, 10.0, perf);

    let prev = clock.getMediaMs(perf);
    for (let step = 0; step < 300; step++) {
      perf += 16.6667;
      ctxTimeSec += 0.0166667;
      const cur = clock.update(perf);
      // Strictly monotonic
      expect(cur).toBeGreaterThanOrEqual(prev);
      // Skew strictly clamped within [0.995, 1.005] (+-0.5%)
      const skew = clock.getSkew();
      expect(skew).toBeGreaterThanOrEqual(0.995 - 1e-12);
      expect(skew).toBeLessThanOrEqual(1.005 + 1e-12);
      prev = cur;
    }

    // After ~5 seconds at max +0.5% slew (+5ms/sec = +25ms), phase error should have converged near 0
    const diag = clock.getDiagnostics();
    expect(Math.abs(diag.lastPhaseErrorMs)).toBeLessThan(3.0);
    expect(diag.hardSnapCount).toBe(0);
  });

  it('remains strictly monotonic under negative audio jitter (< 80ms)', () => {
    let perf = 2000;
    let ctxTimeSec = 5.0;
    let jitterSec = 0;

    const mockCtx: AudioClockSource = {
      get currentTime() {
        return ctxTimeSec;
      },
      getOutputTimestamp: () => ({
        contextTime: ctxTimeSec + jitterSec,
        performanceTime: perf,
      }),
    };

    const clock = new PllAudioClock({ now: () => perf });
    clock.startAudioContext(1000, mockCtx, 5.0, perf);

    let prev = 1000;
    for (let i = 0; i < 60; i++) {
      perf += 16;
      ctxTimeSec += 0.016;
      // Inject alternating -30ms / +10ms jitter
      jitterSec = i % 2 === 0 ? -0.03 : 0.01;
      const cur = clock.update(perf);
      expect(cur).toBeGreaterThanOrEqual(prev);
      expect(clock.getSkew()).toBeGreaterThanOrEqual(0.995 - 1e-12);
      expect(clock.getSkew()).toBeLessThanOrEqual(1.005 + 1e-12);
      prev = cur;
    }
    expect(clock.getDiagnostics().hardSnapCount).toBe(0);
  });

  it('falls back to currentTime - baseLatency - outputLatency when getOutputTimestamp is unavailable', () => {
    let perf = 1000;
    let ctxTimeSec = 2.0;

    const fallbackCtx: AudioClockSource = {
      get currentTime() {
        return ctxTimeSec;
      },
      baseLatency: 0.01,
      outputLatency: 0.02,
      // No getOutputTimestamp method
    };

    const clock = new PllAudioClock({ now: () => perf });
    // Anchor at effective output time 2.0 - 0.03 = 1.97s
    clock.startAudioContext(0, fallbackCtx, undefined, perf);

    perf += 500;
    ctxTimeSec += 0.5;
    const ms = clock.update(perf);
    expect(ms).toBeCloseTo(500, 1);
  });

  it('hard-snaps when phase divergence reaches >= 80ms (underrun / external seek)', () => {
    let perf = 1000;
    let ctxTimeSec = 1.0;

    const mockCtx: AudioClockSource = {
      get currentTime() {
        return ctxTimeSec;
      },
      getOutputTimestamp: () => ({
        contextTime: ctxTimeSec,
        performanceTime: perf,
      }),
    };

    const clock = new PllAudioClock({ now: () => perf });
    clock.startAudioContext(0, mockCtx, 1.0, perf);

    perf += 100;
    ctxTimeSec += 0.1;
    expect(clock.update(perf)).toBeCloseTo(100, 1);

    // Simulate a 150ms audio stall/jump
    perf += 16;
    ctxTimeSec += 0.016 + 0.15;
    const snapped = clock.update(perf);
    expect(snapped).toBeCloseTo(266, 1);
    expect(clock.getDiagnostics().hardSnapCount).toBe(1);
    expect(clock.getSkew()).toBe(1.0);
  });

  it('translates sub-frame DOM event.timeStamp via perfTimeToMediaMs and perfTimeToFrame', () => {
    let perf = 10_000;
    const clock = new PllAudioClock({ now: () => perf });
    clock.startWallClock(1000, perf);

    perf += 20;
    clock.update(perf); // estMediaMs = 1020 at perf = 10020

    // Event happened 5ms before rAF tick
    const mediaMs = clock.perfTimeToMediaMs(perf - 5);
    expect(mediaMs).toBeCloseTo(1015, 6);
    expect(clock.perfTimeToFrame(perf - 5)).toBeCloseTo(1015 / MS_PER_FRAME, 6);

    // Verify scaling at 0.5x playbackRate
    clock.setPlaybackRate(0.5, perf);
    expect(clock.perfTimeToMediaMs(perf - 10)).toBeCloseTo(1015, 6);
  });
});

describe('SynthSeBank & AudioEngine', () => {
  it('exposes all 10 presets A..J and exact SE_VOLUME_CURVE gain resolution', async () => {
    expect(SE_PRESETS.map((p) => p.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
      'J',
    ]);

    for (let i = 0; i < SE_VOLUME_CURVE.length; i++) {
      expect(resolveSeVolumeGain(i)).toBe(SE_VOLUME_CURVE[i]);
    }
    expect(resolveSeVolumeGain(-5)).toBe(0);
    expect(resolveSeVolumeGain(99)).toBe(SE_VOLUME_CURVE[10]);

    const opts = { ...DEFAULT_PLAY_OPTIONS, guideSeVolume: 3, tapSeVolume: 8 };
    expect(getCueGainFromOptions('guideBar', opts)).toBeCloseTo(SE_VOLUME_CURVE[3], 6);
    expect(getCueGainFromOptions('tap', opts)).toBeCloseTo(SE_VOLUME_CURVE[8], 6);
    expect(getCueGainFromOptions('extap', opts)).toBeCloseTo(SE_VOLUME_CURVE[8] * 1.15, 6);

    const bank = new SynthSeBank();
    await bank.buildPreset('C');
    expect(bank.getPreset()).toBe('C');
    expect(bank.isReady()).toBe(true);
  });

  it('supports wall-clock playback, playbackRate clamping, and seamless A-B practice loops', async () => {
    let perf = 1000;
    const onLoopWrap = vi.fn();
    const engine = new AudioEngine({
      clockOptions: { now: () => perf },
      onLoopWrap,
    });

    engine.setPlaybackRate(5.0);
    expect(engine.getPlaybackRate()).toBe(2.0);
    engine.setPlaybackRate(0.05);
    expect(engine.getPlaybackRate()).toBe(0.25);
    engine.setPlaybackRate(1.0);

    engine.setLoopRange(500, 1500);
    await engine.play(500);
    expect(engine.isPlaying()).toBe(true);

    perf += 600;
    expect(engine.update(perf)).toBeCloseTo(1100, 3);
    expect(onLoopWrap).not.toHaveBeenCalled();

    // Advance past 1500ms loop end -> wraps seamlessly to 500ms
    perf += 500;
    const wrapped = engine.update(perf);
    expect(wrapped).toBeCloseTo(500, 3);
    expect(onLoopWrap).toHaveBeenCalledTimes(1);
    expect(onLoopWrap).toHaveBeenCalledWith(500);

    engine.dispose();
  });
});
