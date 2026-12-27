import { DEFAULT_PLAY_OPTIONS, MS_PER_FRAME, SE_VOLUME_GAIN, type SeEvent } from '@muniplay/core';
import { describe, expect, it, vi } from 'vitest';
import {
  AudioEngine,
  type AudioClockSource,
  PllAudioClock,
  SE_PRESETS,
  SynthSeBank,
  getCueOptionGain,
  mapSeEventToCueSlot,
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

  it('fuses AudioContext.getOutputTimestamp() and closes the start-up gap quickly, then stays within +-0.5% skew', () => {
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
      const most = step < 60 ? 0.1 : 0.005;
      expect(Math.abs(clock.getSkew() - 1)).toBeLessThanOrEqual(most + 1e-12);
      if (step === 60) expect(Math.abs(clock.getDiagnostics().lastPhaseErrorMs)).toBeLessThan(3.0);
      prev = cur;
    }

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
      prev = cur;
    }
    expect(Math.abs(clock.getSkew() - 1)).toBeLessThanOrEqual(0.005 + 1e-12);
    expect(clock.getDiagnostics().hardSnapCount).toBe(0);
  });

  it.each([0.25, 1, 2])('keeps queued output and input on one timeline at %sx', (rate) => {
    let now = 1000;
    const clock = new PllAudioClock({ now: () => now });
    const ctx = { get currentTime() { return (now - 1000) / 1000; }, outputLatency: 0.2 };
    clock.setPlaybackRate(rate);
    clock.startAudioContext(1000, ctx, 0.01);
    for (let i = 0; i < 240; i++) {
      const previous = clock.getMediaMs();
      now += 16;
      const event = clock.perfTimeToMediaMs(now - 1);
      const predicted = clock.getMediaMs();
      const current = clock.update();
      expect(current).toBeCloseTo(predicted, 8);
      expect(current - previous).toBeGreaterThanOrEqual(16 * rate * 0.9 - 1e-8);
      expect(clock.perfTimeToMediaMs(now - 1)).toBeCloseTo(event, 8);
    }
    expect(clock.getDiagnostics().hardSnapCount).toBe(0);
    expect(Math.abs(clock.getDiagnostics().lastPhaseErrorMs)).toBeLessThan(2);
  });

  it('uses the timestamp age exactly once when re-anchoring and ignores stale rAF times', () => {
    let now = 5000;
    const ctx = {
      get currentTime() { return now / 1000; },
      getOutputTimestamp: () => ({ contextTime: (now - 30) / 1000, performanceTime: now - 20 }),
    };
    const clock = new PllAudioClock({ now: () => now });
    clock.startAudioContext(500, ctx);
    clock.pause();
    now += 100;
    clock.resume();
    clock.update(now - 5);
    now += 16;
    expect(clock.update()).toBeCloseTo(516, 8);
    expect(clock.getDiagnostics().lastPhaseErrorMs).toBeCloseTo(0, 8);
    clock.setPlaybackRate(2);
    clock.seek(1000);
    now += 16;
    expect(clock.update()).toBeCloseTo(1032, 8);
    expect(clock.getSkew()).toBeCloseTo(1, 8);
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
  it('exposes all 10 presets A..J and exact SE_VOLUME_GAIN gain resolution', async () => {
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

    for (let i = 0; i < SE_VOLUME_GAIN.length; i++) {
      expect(resolveSeVolumeGain(i)).toBe(SE_VOLUME_GAIN[i]);
    }
    expect(resolveSeVolumeGain(-5)).toBe(0);
    expect(resolveSeVolumeGain(99)).toBe(SE_VOLUME_GAIN[10]);

    const opts = { ...DEFAULT_PLAY_OPTIONS, guideSeVolume: 3, tapSeVolume: 8 };
    expect(getCueOptionGain('guideBar', opts)).toBeCloseTo(0.7, 6);
    expect(getCueOptionGain('tap', opts)).toBeCloseTo(1.35, 6);
    expect(getCueOptionGain('extap', opts)).toBe(1);
    expect(getCueOptionGain('airUp', { ...opts, airSeVolume: 0 })).toBe(0);
    for (const slot of ['tap', 'tapJustice', 'tapAttack', 'damageHit', 'error'] as const) {
      expect(getCueOptionGain(slot, DEFAULT_PLAY_OPTIONS)).toBeCloseTo(0.996, 6);
      expect(getCueOptionGain(slot, { ...opts, tapSeVolume: 6 })).toBeCloseTo(1.0975, 6);
      expect(getCueOptionGain(slot, { ...opts, tapSeVolume: 7 })).toBeCloseTo(1.199, 6);
    }
    expect(getCueOptionGain('count', opts)).toBe(1);

    const bank = new SynthSeBank();
    await bank.buildPreset('C');
    expect(bank.getPreset()).toBe('C');
    expect(bank.isReady()).toBe(true);
  });

  it('mutes ground misses and avoided mine taps together while keeping guides audible', () => {
    const opts = { ...DEFAULT_PLAY_OPTIONS, tapSeVolume: 0, guideSeVolume: 5 };
    const gain = (event: SeEvent) => {
      const slot = mapSeEventToCueSlot(event);
      if (!slot) throw new Error(`Missing cue for ${event.kind}`);
      return getCueOptionGain(slot, opts);
    };
    expect(gain({ kind: 'TAP_MISS', frame: 0, lane: 0, grade: 0 })).toBe(0);
    expect(gain({ kind: 'TAP', frame: 0, lane: 0, grade: 4 })).toBe(0);
    expect(gain({ kind: 'GUIDE', frame: 0, lane: 0 })).toBe(1);
  });

  it('routes error append through the skill action volume independently of ordinary misses', () => {
    const muted = { ...DEFAULT_PLAY_OPTIONS, skillSeVolume: 0 };
    const event: SeEvent = { kind: 'ERROR_APPEND', frame: 0, grade: 2, lane: 0 };
    expect(mapSeEventToCueSlot({ ...event, kind: 'SKILL_PENALTY' })).toBe('skillPenalty');
    expect(mapSeEventToCueSlot(event)).toBe('skillActionDanger');
    expect(getCueOptionGain('skillActionDanger', muted)).toBe(0);
    expect(getCueOptionGain('skillAction', muted)).toBe(0);
    expect(getCueOptionGain('skillPenalty', muted)).toBe(1);
    expect(getCueOptionGain('error', muted)).toBeGreaterThan(0);
    expect(getCueOptionGain('skillActionDanger', { ...muted, skillSeVolume: 10 })).toBe(1.55);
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

  it('waits for the latest media seek and retimes the active buffer after a pitch-mode switch', async () => {
    let now = 1000;
    const pending: (() => void)[] = [];
    const rates: number[] = [];
    let paused = true;
    vi.stubGlobal('Audio', class {
      get paused() { return paused; }
      pause() { paused = true; }
      play() {
        paused = false;
        return new Promise<void>((resolve) => pending.push(resolve));
      }
    });
    vi.stubGlobal('AudioContext', class {
      state = 'running';
      get currentTime() { return now / 1000; }
      createGain() { return { gain: { value: 1 }, connect() {} }; }
      createBufferSource() {
        const playbackRate = { value: 1 };
        return { playbackRate, connect() {}, start() { rates.push(playbackRate.value); }, stop() {}, disconnect() {} };
      }
      async decodeAudioData() { return { duration: 100 }; }
      async close() {}
    });
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
    const engine = new AudioEngine({ pitchMode: 'preserve-pitch', clockOptions: { now: () => now } });
    try {
      await engine.loadBgm('stub');
      await engine.unlock();
      const playing = engine.play(1000);
      await Promise.resolve();
      pending.shift()!();
      await playing;
      engine.seek(3000);
      now += 120;
      expect(engine.update()).toBe(3000);
      engine.seek(4000);
      pending.shift()!();
      pending.shift()!();
      await Promise.resolve();
      expect(paused).toBe(false);
      engine.setPitchMode('varispeed');
      engine.setPlaybackRate(2);
      expect(rates).toEqual([1, 2]);
    } finally {
      engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('aligns SE_PRESETS A..J with chu_acf.h Options_Tap_Inst and routes airUp/airDown, guideBar/guideBeat, damageHit, and TAP grades accurately', () => {
    expect(SE_PRESETS.map((p) => p.name)).toEqual([
      'Arcade Default',
      'Clap',
      'Pop',
      'Woodblock',
      'Bell',
      'Kick',
      'Slap',
      'Taiko',
      'maimai',
      'Ongeki',
    ]);

    // AIR routing: ADW/ADL/ADR -> airDown, AIR/AUR/AUL -> airUp
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'ADW' })).toBe('airDown');
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'ADL' })).toBe('airDown');
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'ADR' })).toBe('airDown');
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'AIR' })).toBe('airUp');
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'AUR' })).toBe('airUp');
    expect(mapSeEventToCueSlot({ kind: 'AIR', frame: 10, lane: 4, airDirection: 'AUL' })).toBe('airUp');

    // GUIDE routing: isBarDownbeat === true -> guideBar, else guideBeat
    expect(mapSeEventToCueSlot({ kind: 'GUIDE', frame: 0, lane: 0, isBarDownbeat: true })).toBe('guideBar');
    expect(mapSeEventToCueSlot({ kind: 'GUIDE', frame: 30, lane: 0, isBarDownbeat: false })).toBe('guideBeat');
    expect(mapSeEventToCueSlot({ kind: 'GUIDE', frame: 60, lane: 0 })).toBe('guideBeat');

    expect(mapSeEventToCueSlot({ kind: 'TAP_MISS', frame: 0, lane: 1, grade: 0 })).toBe('error');
    // MINE_HIT -> damageHit; TAP grades JUSTICE(2) -> tapJustice, ATTACK(1) -> tapAttack, JCR(3)/JHV(4) -> tap
    expect(mapSeEventToCueSlot({ kind: 'MINE_HIT', frame: 10, lane: 2 })).toBe('damageHit');
    expect(mapSeEventToCueSlot({ kind: 'TAP', frame: 10, lane: 2, grade: 2 })).toBe('tapJustice');
    expect(mapSeEventToCueSlot({ kind: 'TAP', frame: 10, lane: 2, grade: 1 })).toBe('tapAttack');
    expect(mapSeEventToCueSlot({ kind: 'TAP', frame: 10, lane: 2, grade: 3 })).toBe('tap');
    expect(mapSeEventToCueSlot({ kind: 'TAP', frame: 10, lane: 2, grade: 4 })).toBe('tap');
    expect(mapSeEventToCueSlot({ kind: 'HOLD_END', frame: 10, lane: 2 })).toBe('holdHit');
    expect(mapSeEventToCueSlot({ kind: 'SLIDE_END', frame: 10, lane: 2 })).toBe('slideHit');
    expect(mapSeEventToCueSlot({ kind: 'HOLD_END', frame: 10, lane: 2, grade: 1 })).toBe('holdAttack');
    expect(mapSeEventToCueSlot({ kind: 'SLIDE_END', frame: 10, lane: 2, grade: 1 })).toBe('slideAttack');
    expect(mapSeEventToCueSlot({ kind: 'AIR_HOLD_IN', frame: 10, lane: 2 })).toBe('airHoldIn');
    expect(mapSeEventToCueSlot({ kind: 'COUNT_IN', frame: 0, lane: 0 })).toBe('count');
  });

  it('decouples airHoldLoop, configures loopStartSec/loopEndSec on loop voices, falls back extended slots cleanly, and plays every cue monophonically at its pack gain', async () => {
    const makeMockBuffer = (tag: string, duration = 4.0): AudioBuffer & { tag: string } =>
      ({
        tag,
        duration,
        length: Math.round(duration * 48000),
        sampleRate: 48000,
        numberOfChannels: 2,
        getChannelData: () => new Float32Array(16),
      }) as unknown as AudioBuffer & { tag: string };

    interface MockSourceNode {
      buffer: (AudioBuffer & { tag?: string }) | null;
      loop: boolean;
      loopStart: number;
      loopEnd: number;
      startedAt: number | null;
      stopped: boolean;
      connect: (node: unknown) => unknown;
      disconnect: () => void;
      start: (when?: number) => void;
      stop: () => void;
    }

    interface MockGainNode {
      gain: {
        value: number;
        values: number[];
        targets: number[];
        setValueAtTime: (v: number) => void;
        setTargetAtTime: (v: number) => void;
        linearRampToValueAtTime: (v: number) => void;
        cancelScheduledValues: () => void;
      };
      connect: (node: unknown) => unknown;
      disconnect: () => void;
    }

    const createdSources: MockSourceNode[] = [];
    const createdGains: MockGainNode[] = [];
    let mockTimeSec = 1.0;

    class MockAudioContext {
      state = 'running';
      destination = {};
      get currentTime() {
        return mockTimeSec;
      }
      createGain() {
        const g: MockGainNode = {
          gain: {
            value: 1,
            values: [],
            targets: [],
            setValueAtTime(v: number) {
              this.value = v;
              this.values.push(v);
            },
            linearRampToValueAtTime(v: number) {
              this.targets.push(v);
            },
            setTargetAtTime(v: number) {
              this.value = v;
              this.targets.push(v);
            },
            cancelScheduledValues() {},
          },
          connect(node: unknown) {
            return node;
          },
          disconnect() {},
        };
        createdGains.push(g);
        return g;
      }
      createBufferSource() {
        const s: MockSourceNode = {
          buffer: null,
          loop: false,
          loopStart: 0,
          loopEnd: 0,
          startedAt: null,
          stopped: false,
          connect(node: unknown) {
            return node;
          },
          disconnect() {},
          start(when = 0) {
            this.startedAt = when;
          },
          stop() {
            this.stopped = true;
          },
        };
        createdSources.push(s);
        return s;
      }
      createStereoPanner() {
        return {
          pan: { setValueAtTime() {} },
          connect(node: unknown) {
            return node;
          },
          disconnect() {},
        };
      }
      decodeAudioData() {
        return Promise.resolve(makeMockBuffer('decoded', 4.0));
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    }

    const origAC = globalThis.AudioContext;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;

    try {
      const engine = new AudioEngine();
      await engine.unlock();

      const bufTap = makeMockBuffer('tap', 0.2);
      const bufError = makeMockBuffer('error', 0.2);
      const bufAirUp = makeMockBuffer('airUp', 0.3);
      const bufAirDown = makeMockBuffer('airDown', 0.3);
      const bufGuideBar = makeMockBuffer('guideBar', 0.1);
      const bufGuideBeat = makeMockBuffer('guideBeat', 0.1);
      const bufHoldLoop = makeMockBuffer('holdLoop', 3.2);
      const bufSlideLoop = makeMockBuffer('slideLoop', 3.2);
      const bufAirHoldLoop = makeMockBuffer('airHoldLoop', 4.0);

      await engine.loadCustomSePack({
        tap: { source: bufTap, gain: 0.5, releaseSec: 0.5 },
        holdHit: bufTap,
        slideHit: bufTap,
        error: bufError,
        airUp: bufAirUp,
        airDown: bufAirDown,
        guideBar: bufGuideBar,
        guideBeat: bufGuideBeat,
        holdLoop: { source: bufHoldLoop, loopStartSec: 2.0475, loopEndSec: 2.9044 },
        slideLoop: { source: bufSlideLoop, loopStartSec: 2.0475, loopEndSec: 2.9044 },
        airHoldLoop: { source: bufAirHoldLoop, loopStartSec: 1.9568, loopEndSec: 3.7134 },
      });

      // Extended slots omitted from custom pack cleanly fall back to core custom overrides
      expect(engine.getSeBank().getBuffer('tapJustice')).toBe(bufTap);
      expect(engine.getSeBank().getBuffer('tapAttack')).toBe(bufTap);
      expect(engine.getSeBank().getBuffer('damageHit')).toBe(bufError);

      // Activate ONLY airHoldLoop -> must spawn dedicated airHoldLoop voice with chu.acb loop points (not holdLoop!)
      createdSources.length = 0;
      const loops = { holdLoopActive: false, slideLoopActive: false, airHoldLoopActive: true };
      engine.updateLoopVoices(loops, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.length).toBe(1);
      expect(createdSources[0].buffer?.tag).toBe('airHoldLoop');
      expect(createdSources[0].loop).toBe(true);
      expect(createdSources[0].loopStart).toBeCloseTo(1.9568, 4);
      expect(createdSources[0].loopEnd).toBeCloseTo(3.7134, 4);

      // Now also activate ground holdLoop -> spawns independent holdLoop voice with 2.0475..2.9044
      const holding = { ...loops, holdLoopActive: true, holdLoopKeys: [3, -1, -1, -1] };
      engine.updateLoopVoices(holding, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.length).toBe(2);
      expect(createdSources[1].buffer?.tag).toBe('holdLoop');
      expect(createdSources[1].loopStart).toBeCloseTo(2.0475, 4);
      expect(createdSources[1].loopEnd).toBeCloseTo(2.9044, 4);

      // Dense 8-lane simultaneous TAP chord -> gated to 1 voice (no phase-locked clipping!)
      createdSources.length = 0;
      const chord: SeEvent[] = Array.from({ length: 8 }, (_, lane) => ({
        kind: 'TAP',
        frame: 60,
        lane: lane * 2,
        grade: 3,
      }));
      engine.playSeEvents(chord, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.length).toBe(1);
      expect(createdSources[0].buffer?.tag).toBe('tap');

      expect(createdSources[0].stopped).toBe(false);

      // A retrigger releases the sounding voice (cue limit 1); an ExTap layers the accent on a tap
      mockTimeSec += 0.1;
      createdGains.length = 0;
      engine.playSeEvents([{ kind: 'EXTAP', frame: 66, lane: 4, grade: 3 }], {
        ...DEFAULT_PLAY_OPTIONS,
        tapSeVolume: 7,
        exTapSeVolume: 0,
      });
      expect(createdSources.length).toBe(2);
      expect(createdSources[0].stopped).toBe(true);
      expect(createdSources[1].buffer?.tag).toBe('tap');
      expect(createdGains[0].gain.values[0]).toBeCloseTo(0.5 * 1.199, 6);

      // Simultaneous distinct cues keep their full level
      mockTimeSec += 0.1;
      createdSources.length = 0;
      createdGains.length = 0;
      const mixedChord: SeEvent[] = [
        { kind: 'TAP', frame: 61, lane: 2, grade: 3 },
        { kind: 'AIR', frame: 61, lane: 6, airDirection: 'ADW' },
        { kind: 'AIR', frame: 61, lane: 10, airDirection: 'AIR' },
        { kind: 'GUIDE', frame: 61, lane: 0, isBarDownbeat: true },
      ];
      engine.playSeEvents(mixedChord, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.map((s) => s.buffer?.tag)).toEqual([
        'tap',
        'airDown',
        'airUp',
        'guideBar',
      ]);
      expect(createdGains[0].gain.values[0]).toBeCloseTo(0.5 * 0.996, 6);

      // ACF shared limits operate across slots, including on the next step.
      createdSources.length = 0;
      engine.playSeEvents([
        { kind: 'TAP', grade: 2, frame: 62, lane: 0 },
        { kind: 'TAP', grade: 4, frame: 62, lane: 1 },
        { kind: 'TAP', grade: 1, frame: 62, lane: 2 },
        { kind: 'GUIDE', frame: 62, lane: 0 },
        { kind: 'GUIDE', frame: 62, lane: 1, isBarDownbeat: true },
      ], DEFAULT_PLAY_OPTIONS);
      expect(createdSources).toHaveLength(3);
      engine.playCue('tapJustice', DEFAULT_PLAY_OPTIONS);
      expect(createdSources[0].stopped).toBe(true);
      expect(createdSources[1].stopped).toBe(false);
      createdSources.length = 0;
      engine.playSeEvents([
        { kind: 'HOLD_END', grade: 2, frame: 63, lane: 1 },
        { kind: 'SLIDE_END', grade: 3, frame: 63, lane: 2 },
        { kind: 'HOLD_END', grade: 1, frame: 63, lane: 3 },
        { kind: 'SLIDE_END', grade: 1, frame: 63, lane: 4 },
      ], DEFAULT_PLAY_OPTIONS);
      expect(createdSources).toHaveLength(2);

      // A second hold adds a voice, a released one fades out, both stop on pause
      createdSources.length = 0;
      engine.updateLoopVoices({ ...holding, holdLoopKeys: [3, 5, -1, -1] }, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.length).toBe(1);
      engine.updateLoopVoices({ ...holding, holdLoopKeys: [3, -1, -1, -1] }, DEFAULT_PLAY_OPTIONS);
      expect(createdSources[0].stopped).toBe(true);

      createdSources.length = 0;
      engine.updateLoopVoices({
        ...holding, slideLoopActive: true, holdLoopKeys: [3, 7], holdLoopSlides: [0, 1],
        airHoldLoopKeys: [0, 1],
      }, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.map(s => s.buffer?.tag)).toEqual(['slideLoop', 'airHoldLoop']);
      engine.updateLoopVoices(holding, DEFAULT_PLAY_OPTIONS);
      expect(createdSources.every(s => s.stopped)).toBe(true);

      // loadSePackManifest handles 404 gracefully and parses structured cue loop points
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('missing.json')) {
          return { ok: false, status: 404 } as Response;
        }
        if (url.endsWith('se-manifest.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              cues: {
                trackskip: 'audio/se/se_trackskip.audio.json',
                skillin: 'audio/se/se_skill_in.audio.json',
                skillafter: 'audio/se/se_skill_after.audio.json',
                resultsuccess: 'audio/se/se_result_success.audio.json',
                skillactiondanger: 'audio/se/se_skill_action_danger.audio.json',
                hold_loop: {
                  file: 'audio/se/hold.wav',
                  loopStartSec: 2.0475,
                  loopEndSec: 2.9044,
                  gain: 0.3,
                },
              },
              presets: {
                A: { tap: { file: 'audio/se/a.audio.json', gain: 0.6 } },
                B: { tap: { file: 'audio/se/b.audio.json', gain: 0.7 } },
              },
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(16),
        } as Response;
      }) as typeof fetch;

      try {
        expect(await engine.loadSePackManifest('/game-assets/missing.json')).toBe(false);
        expect(await engine.loadSePackManifest('/game-assets/audio/se-manifest.json')).toBe(true);
        for (const slot of ['trackSkip', 'skillIn', 'skillAfter', 'resultSuccess', 'skillActionDanger'] as const) {
          expect(engine.getSeBank().getCueEntry(slot)?.buffer != null).toBe(true);
        }
        const holdEntry = engine.getSeBank().getCueEntry('holdLoop');
        expect(holdEntry?.loopStartSec).toBeCloseTo(2.0475, 4);
        expect(holdEntry?.loopEndSec).toBeCloseTo(2.9044, 4);
        expect(holdEntry?.gain).toBe(0.3);

        // The pack's timbre wins over the plain tap and follows the option
        expect(engine.getSeBank().getCueEntry('tap')?.gain).toBe(0.6);
        await engine.setSePreset('B');
        expect(engine.getSeBank().getCueEntry('tap')?.gain).toBe(0.7);
        await engine.setSePreset('C');
        expect(engine.getSeBank().getCueEntry('tap')?.gain).toBe(0.5);
      } finally {
        globalThis.fetch = origFetch;
      }

      engine.dispose();
    } finally {
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = origAC;
    }
  });
});
