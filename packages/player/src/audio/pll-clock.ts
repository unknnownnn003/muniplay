import { MS_PER_FRAME } from '@muniplay/core';

export interface AudioTimestampSample {
  /** AudioContext output timestamp in seconds. */
  contextTime: number;
  /** Corresponding DOMHighResTimeStamp (`performance.now()` domain) in milliseconds. */
  performanceTime: number;
}

export interface AudioClockSource {
  readonly currentTime: number;
  readonly baseLatency?: number;
  readonly outputLatency?: number;
  getOutputTimestamp?: () => AudioTimestamp;
}

export interface ExternalMediaClockSample {
  /** Observed media playback position in milliseconds. */
  mediaMs: number;
  /** Corresponding `performance.now()` timestamp in milliseconds. */
  performanceTimeMs: number;
}

export type ExternalMediaClockProvider = () => ExternalMediaClockSample | null;

export interface PllAudioClockOptions {
  /** Custom monotonic clock in ms (defaults to `performance.now()`). */
  now?: () => number;
  /** Maximum fractional skew after acquisition (default `0.005` = +-0.5%). */
  maxSkew?: number;
  /** Hard-snap threshold in milliseconds for seek/underrun recovery (default `80`). */
  hardSnapMs?: number;
  /** Proportional gain (rad/s, default `3.2`). */
  kp?: number;
  /** Integral gain ((rad/s)^2, default `1.8`). */
  ki?: number;
}

export interface PllDiagnostics {
  readonly mode: 'wallclock' | 'audiocontext' | 'media-element';
  readonly running: boolean;
  readonly mediaMs: number;
  readonly playbackRate: number;
  readonly skew: number;
  readonly lastPhaseErrorMs: number;
  readonly hardSnapCount: number;
}

const DEFAULT_MAX_SKEW = 0.005; // +-0.5%
const DEFAULT_HARD_SNAP_MS = 80;
/** Until the clock has met the sound once it may run this much off, or the output latency would take ten seconds to close. */
const ACQUIRE_SKEW = 0.1;
const ACQUIRED_MS = 2;
const MIN_PLAYBACK_RATE = 0.25;
const MAX_PLAYBACK_RATE = 2.0;

function defaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * 2nd-order PI Phase-Locked Loop (PLL) media clock.
 *
 * - Fuses `AudioContext.getOutputTimestamp()` (with fallback to
 *   `currentTime - baseLatency - outputLatency`) and `performance.now()`.
 * - Guarantees strictly monotonic output during normal playback (no backward jitter).
 * - Acquires within ±10% skew, then tracks within ±0.5% by default.
 * - After acquisition, hard-snaps when phase error >= 80 ms (seek or audio underrun).
 * - Translates DOM event timestamps (`performance.now()`) to sub-frame media ms/frames.
 * - Falls back seamlessly to standalone wall-clock mode when playing without BGM
 *   or before `AudioContext` unlock.
 */
export class PllAudioClock {
  private readonly nowFn: () => number;
  private readonly maxSkew: number;
  private readonly hardSnapMs: number;
  private readonly kp: number;
  private readonly ki: number;

  private running = false;
  private mode: 'wallclock' | 'audiocontext' | 'media-element' = 'wallclock';
  private playbackRate = 1.0;

  private estMediaMs = 0;
  private lastPerfMs = 0;
  private skew = 1.0;
  private integrator = 0;
  private acquiring = false;
  private preview = false;
  private acquireSamples = 0;
  private acquireErrorMs = 0;
  private previousSkew = 1;
  private lastPhaseErrorMs = 0;
  private hardSnapCount = 0;

  // AudioContext reference anchor
  private audioCtx: AudioClockSource | null = null;
  private anchorContextTimeSec = 0;
  private anchorMediaMs = 0;

  // Optional external media element clock provider (e.g. HTMLMediaElement pitch-preserved mode)
  private externalProvider: ExternalMediaClockProvider | null = null;

  constructor(options?: PllAudioClockOptions) {
    this.nowFn = options?.now ?? defaultNow;
    this.maxSkew = options?.maxSkew ?? DEFAULT_MAX_SKEW;
    this.hardSnapMs = options?.hardSnapMs ?? DEFAULT_HARD_SNAP_MS;
    this.kp = options?.kp ?? 3.2;
    this.ki = options?.ki ?? 1.8;
    this.lastPerfMs = this.nowFn();
  }

  private resetLoop(): void {
    this.preview = false;
    this.acquiring = true;
    this.acquireSamples = 0;
    this.acquireErrorMs = 0;
    this.skew = this.previousSkew = 1;
    this.integrator = 0;
    this.lastPhaseErrorMs = 0;
  }

  /** Starts or restarts the clock at `mediaMs` in standalone wall-clock mode. */
  startWallClock(mediaMs = 0, nowPerfMs = this.nowFn()): void {
    this.audioCtx = null;
    this.externalProvider = null;
    this.mode = 'wallclock';
    this.estMediaMs = mediaMs;
    this.lastPerfMs = nowPerfMs;
    this.resetLoop();
    this.running = true;
  }

  /**
   * Starts or re-locks the clock to an `AudioContext` starting at `(mediaMs, audioStartTimeSec)`.
   * If `audioCtx` is null/undefined, automatically falls back to standalone wall-clock mode.
   */
  startAudioContext(
    mediaMs: number,
    audioCtx: AudioClockSource | null | undefined,
    audioStartTimeSec?: number,
    nowPerfMs = this.nowFn(),
  ): void {
    if (!audioCtx) {
      this.startWallClock(mediaMs, nowPerfMs);
      return;
    }
    this.audioCtx = audioCtx;
    this.externalProvider = null;
    this.mode = 'audiocontext';
    this.anchorMediaMs = mediaMs;
    this.anchorContextTimeSec =
      audioStartTimeSec !== undefined && Number.isFinite(audioStartTimeSec)
        ? audioStartTimeSec
        : this.outputTimeSec(audioCtx, nowPerfMs);
    this.estMediaMs = mediaMs;
    this.lastPerfMs = nowPerfMs;
    this.resetLoop();
    this.running = true;
  }

  /** Hold the opening frame until the scheduled sample reaches the device.
   * Preview can wait once instead of spending the first beats at up to 10% reduced speed. */
  startPreview(mediaMs: number, ctx: AudioClockSource, start: number): void {
    this.startAudioContext(mediaMs, ctx, start);
    this.preview = true;
    const delay = start - this.outputTimeSec(ctx, this.lastPerfMs);
    this.lastPerfMs += Math.max(0, delay * 1000);
    this.acquiring = false;
  }

  /**
   * Starts or re-locks the clock to an external media time source (e.g. `HTMLMediaElement`).
   */
  startExternalMedia(
    mediaMs: number,
    provider: ExternalMediaClockProvider,
    nowPerfMs = this.nowFn(),
  ): void {
    this.audioCtx = null;
    this.externalProvider = provider;
    this.mode = 'media-element';
    this.estMediaMs = mediaMs;
    this.lastPerfMs = nowPerfMs;
    this.resetLoop();
    this.running = true;
  }

  /**
   * Upgrades an already running wall-clock session to `AudioContext` lock seamlessly
   * once AudioContext unlocks.
   */
  attachAudioContext(
    audioCtx: AudioClockSource,
    audioStartTimeSec: number,
    anchorMediaMs: number,
    nowPerfMs = this.nowFn(),
  ): void {
    this.update(nowPerfMs);
    this.audioCtx = audioCtx;
    this.externalProvider = null;
    this.mode = 'audiocontext';
    this.anchorContextTimeSec = audioStartTimeSec;
    this.anchorMediaMs = anchorMediaMs;
    this.resetLoop();
  }

  /** Detaches external audio source and continues smoothly on wall-clock. */
  detachAudioSource(nowPerfMs = this.nowFn()): void {
    this.update(nowPerfMs);
    this.audioCtx = null;
    this.externalProvider = null;
    this.mode = 'wallclock';
    this.resetLoop();
  }

  pause(nowPerfMs = this.nowFn()): number {
    if (this.running) {
      this.update(nowPerfMs);
      this.running = false;
    }
    return this.estMediaMs;
  }

  resume(nowPerfMs = this.nowFn()): void {
    if (this.running) return;
    this.lastPerfMs = nowPerfMs;
    this.resetLoop();
    if (this.mode === 'audiocontext' && this.audioCtx) {
      this.anchorContextTimeSec = this.outputTimeSec(this.audioCtx, nowPerfMs);
      this.anchorMediaMs = this.estMediaMs;
    }
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.estMediaMs = 0;
    this.anchorMediaMs = 0;
    this.resetLoop();
  }

  /**
   * Hard-seeks the clock to `targetMediaMs`.
   */
  seek(
    targetMediaMs: number,
    audioStartTimeSec?: number,
    nowPerfMs = this.nowFn(),
  ): void {
    this.estMediaMs = targetMediaMs;
    this.lastPerfMs = nowPerfMs;
    this.anchorMediaMs = targetMediaMs;
    this.resetLoop();
    if (this.mode === 'audiocontext' && this.audioCtx) {
      if (audioStartTimeSec !== undefined && Number.isFinite(audioStartTimeSec)) {
        this.anchorContextTimeSec = audioStartTimeSec;
      } else {
        this.anchorContextTimeSec = this.outputTimeSec(this.audioCtx, nowPerfMs);
      }
    }
  }

  setPlaybackRate(rate: number, nowPerfMs = this.nowFn()): void {
    const clamped = clamp(Number.isFinite(rate) ? rate : 1.0, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE);
    if (this.running) {
      this.update(nowPerfMs);
    }
    this.playbackRate = clamped;
    if (this.mode === 'audiocontext' && this.audioCtx) {
      this.anchorContextTimeSec = this.outputTimeSec(this.audioCtx, nowPerfMs);
      this.anchorMediaMs = this.estMediaMs;
    }
    this.resetLoop();
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  isRunning(): boolean {
    return this.running;
  }

  getMode(): 'wallclock' | 'audiocontext' | 'media-element' {
    return this.mode;
  }

  getSkew(): number {
    return this.skew;
  }

  /**
   * Steps the 2nd-order PI phase-locked loop to `nowPerfMs` and returns current media ms.
   * Monotonic during normal running updates; hard-snaps only if `|phaseErrorMs| >= hardSnapMs`.
   */
  update(nowPerfMs = this.nowFn()): number {
    if (!this.running) {
      this.lastPerfMs = nowPerfMs;
      return this.estMediaMs;
    }

    // An rAF timestamp can precede a play or rate change in the same frame.
    const dtMs = nowPerfMs - this.lastPerfMs;
    if (dtMs <= 0) return this.estMediaMs;
    this.previousSkew = this.skew;
    this.lastPerfMs = nowPerfMs;

    // 1. Free-running prediction using current skew (guaranteed >= estMediaMs)
    // Events have already been timestamped on this slope. Change only the next interval.
    const elapsed = dtMs * this.playbackRate;
    const predictedMs = this.estMediaMs + elapsed * this.skew;

    // 2. Observe reference media time (if locked to AudioContext or MediaElement)
    const observedMs = this.sampleObservedMediaMs(nowPerfMs);
    if (observedMs === null) {
      this.estMediaMs = predictedMs;
      // A paused or exhausted media element has no reference to chase.
      if (this.acquiring) {
        this.skew = 1;
        this.acquireSamples = 0;
        this.acquireErrorMs = 0;
      }
      this.lastPhaseErrorMs = 0;
      return this.estMediaMs;
    }

    const phaseErrorMs = observedMs - predictedMs;
    this.lastPhaseErrorMs = phaseErrorMs;

    if (this.acquiring) {
      // Average observations at a common time, accounting for the skew already applied.
      // Alternating timestamp jitter need not ever produce a single sample within 2 ms.
      this.acquireErrorMs += elapsed * (1 - this.skew);
      this.acquireErrorMs += (phaseErrorMs - this.acquireErrorMs) / ++this.acquireSamples;
      if (Math.abs(phaseErrorMs) > ACQUIRED_MS && Math.abs(this.acquireErrorMs) > ACQUIRED_MS) {
        const correction = this.acquireErrorMs / Math.max(100, elapsed);
        this.skew = 1 + clamp(correction, -ACQUIRE_SKEW, ACQUIRE_SKEW);
        this.estMediaMs = predictedMs;
        return predictedMs;
      }
      this.acquiring = false;
    } else if (Math.abs(phaseErrorMs) >= this.hardSnapMs) {
      // A newly scheduled source may still be in the output queue. Only snap once locked.
      // A stale device timestamp must never rewind autoplay or re-emit a judgement.
      this.estMediaMs = this.preview ? Math.max(this.estMediaMs, observedMs) : observedMs;
      this.integrator = 0;
      this.skew = this.previousSkew = 1;
      this.hardSnapCount++;
      return this.estMediaMs;
    }

    const dtSec = clamp(dtMs * 0.001, 0.001, 0.1);
    const errorSec = phaseErrorMs * 0.001;
    this.integrator = clamp(
      this.integrator + this.ki * errorSec * dtSec,
      -this.maxSkew,
      this.maxSkew,
    );
    const skewOffset = clamp(this.kp * errorSec + this.integrator, -this.maxSkew, this.maxSkew);
    this.skew = Math.max(0, 1.0 + skewOffset);

    this.estMediaMs = predictedMs;
    return predictedMs;
  }

  /**
   * Returns estimated media time in milliseconds without mutating loop integrator state.
   */
  getMediaMs(nowPerfMs = this.nowFn()): number {
    if (!this.running) return this.estMediaMs;
    const dtMs = nowPerfMs - this.lastPerfMs;
    if (dtMs <= 0) return this.estMediaMs;
    return this.estMediaMs + dtMs * this.playbackRate * this.skew;
  }

  /** Returns current estimated media position in 60fps chart frames. */
  getFrame(nowPerfMs = this.nowFn()): number {
    return this.getMediaMs(nowPerfMs) / MS_PER_FRAME;
  }

  /**
   * Translates a high-resolution DOM event timestamp (`event.timeStamp`, `performance.now()` domain)
   * into exact sub-frame media milliseconds.
   */
  perfTimeToMediaMs(eventTimeStamp: number): number {
    if (!this.running || !Number.isFinite(eventTimeStamp)) {
      return this.estMediaMs;
    }
    const deltaPerfMs = eventTimeStamp - this.lastPerfMs;
    const skew = deltaPerfMs < 0 ? this.previousSkew : this.skew;
    return this.estMediaMs + deltaPerfMs * this.playbackRate * skew;
  }

  /**
   * Translates a high-resolution DOM event timestamp into exact 60fps chart frames.
   */
  perfTimeToFrame(eventTimeStamp: number): number {
    return this.perfTimeToMediaMs(eventTimeStamp) / MS_PER_FRAME;
  }

  getDiagnostics(): PllDiagnostics {
    return {
      mode: this.mode,
      running: this.running,
      mediaMs: this.estMediaMs,
      playbackRate: this.playbackRate,
      skew: this.skew,
      lastPhaseErrorMs: this.lastPhaseErrorMs,
      hardSnapCount: this.hardSnapCount,
    };
  }

  private sampleObservedMediaMs(nowPerfMs: number): number | null {
    if (this.mode === 'audiocontext' && this.audioCtx) {
      const output = this.outputTimeSec(this.audioCtx, nowPerfMs);
      if (!Number.isFinite(output)) return null;
      return this.anchorMediaMs + (output - this.anchorContextTimeSec) * 1000 * this.playbackRate;
    }

    if (this.mode === 'media-element' && this.externalProvider) {
      const sample = this.externalProvider();
      if (!sample || !Number.isFinite(sample.mediaMs) || !Number.isFinite(sample.performanceTimeMs)) return null;
      const dtSinceSampleMs = clamp(nowPerfMs - sample.performanceTimeMs, -50, 50);
      return sample.mediaMs + dtSinceSampleMs * this.playbackRate;
    }

    return null;
  }

  private outputTimeSec(ctx: AudioClockSource, nowPerfMs: number): number {
    if (typeof ctx.getOutputTimestamp === 'function') {
      try {
        const ts = ctx.getOutputTimestamp();
        if (
          ts &&
          typeof ts.contextTime === 'number' &&
          typeof ts.performanceTime === 'number' &&
          Number.isFinite(ts.contextTime) &&
          Number.isFinite(ts.performanceTime) &&
          ts.performanceTime > 0
        ) {
          return ts.contextTime + clamp(nowPerfMs - ts.performanceTime, -50, 50) * 0.001;
        }
      } catch {
        // Fallback below
      }
    }

    const baseLat = typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
    const outLat = typeof ctx.outputLatency === 'number' && Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
    // Negative while a fresh context is filling the device queue.
    return ctx.currentTime - baseLat - outLat;
  }
}
