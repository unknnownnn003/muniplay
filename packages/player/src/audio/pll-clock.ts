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
  /** Maximum fractional skew clamp (default `0.005` = +-0.5%). */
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
 * - Clamps clock skew to +-0.5% (`[0.995, 1.005]`).
 * - Hard-snaps when phase error >= 80 ms (seek or audio underrun).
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

  /** Starts or restarts the clock at `mediaMs` in standalone wall-clock mode. */
  startWallClock(mediaMs = 0, nowPerfMs = this.nowFn()): void {
    this.audioCtx = null;
    this.externalProvider = null;
    this.mode = 'wallclock';
    this.estMediaMs = mediaMs;
    this.lastPerfMs = nowPerfMs;
    this.skew = 1.0;
    this.integrator = 0;
    this.lastPhaseErrorMs = 0;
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
    const sample = this.readAudioTimestamp(audioCtx, nowPerfMs);
    this.anchorContextTimeSec =
      audioStartTimeSec !== undefined && Number.isFinite(audioStartTimeSec)
        ? audioStartTimeSec
        : sample.contextTime;
    this.estMediaMs = mediaMs;
    this.lastPerfMs = nowPerfMs;
    this.skew = 1.0;
    this.integrator = 0;
    this.lastPhaseErrorMs = 0;
    this.running = true;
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
    this.skew = 1.0;
    this.integrator = 0;
    this.lastPhaseErrorMs = 0;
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
    this.integrator = 0;
    this.skew = 1.0;
  }

  /** Detaches external audio source and continues smoothly on wall-clock. */
  detachAudioSource(nowPerfMs = this.nowFn()): void {
    this.update(nowPerfMs);
    this.audioCtx = null;
    this.externalProvider = null;
    this.mode = 'wallclock';
    this.integrator = 0;
    this.skew = 1.0;
    this.lastPhaseErrorMs = 0;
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
    this.integrator = 0;
    this.skew = 1.0;
    if (this.mode === 'audiocontext' && this.audioCtx) {
      const sample = this.readAudioTimestamp(this.audioCtx, nowPerfMs);
      this.anchorContextTimeSec = sample.contextTime;
      this.anchorMediaMs = this.estMediaMs;
    }
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.estMediaMs = 0;
    this.anchorMediaMs = 0;
    this.skew = 1.0;
    this.integrator = 0;
    this.lastPhaseErrorMs = 0;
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
    this.integrator = 0;
    this.skew = 1.0;
    this.lastPhaseErrorMs = 0;
    if (this.mode === 'audiocontext' && this.audioCtx) {
      if (audioStartTimeSec !== undefined && Number.isFinite(audioStartTimeSec)) {
        this.anchorContextTimeSec = audioStartTimeSec;
      } else {
        const sample = this.readAudioTimestamp(this.audioCtx, nowPerfMs);
        this.anchorContextTimeSec = sample.contextTime;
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
      const sample = this.readAudioTimestamp(this.audioCtx, nowPerfMs);
      this.anchorContextTimeSec = sample.contextTime;
      this.anchorMediaMs = this.estMediaMs;
    }
    this.integrator = 0;
    this.skew = 1.0;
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

    const rawDtMs = nowPerfMs - this.lastPerfMs;
    const dtMs = rawDtMs > 0 ? rawDtMs : 0;
    this.lastPerfMs = nowPerfMs;

    // 1. Free-running prediction using current skew (guaranteed >= estMediaMs)
    const predictedMs = this.estMediaMs + dtMs * this.playbackRate * this.skew;

    // 2. Observe reference media time (if locked to AudioContext or MediaElement)
    const observedMs = this.sampleObservedMediaMs(nowPerfMs);
    if (observedMs === null) {
      this.estMediaMs = predictedMs;
      this.lastPhaseErrorMs = 0;
      return this.estMediaMs;
    }

    const phaseErrorMs = observedMs - predictedMs;
    this.lastPhaseErrorMs = phaseErrorMs;

    // 3. Hard-snap on seek/underrun (>= 80 ms divergence)
    if (Math.abs(phaseErrorMs) >= this.hardSnapMs) {
      this.estMediaMs = observedMs;
      this.integrator = 0;
      this.skew = 1.0;
      this.hardSnapCount++;
      return this.estMediaMs;
    }

    // 4. 2nd-order PI controller updating fractional skew offset within [-maxSkew, +maxSkew]
    const dtSec = clamp(dtMs * 0.001, 0.001, 0.1);
    const errorSec = phaseErrorMs * 0.001;

    this.integrator = clamp(
      this.integrator + this.ki * errorSec * dtSec,
      -this.maxSkew,
      this.maxSkew,
    );
    const skewOffset = clamp(this.kp * errorSec + this.integrator, -this.maxSkew, this.maxSkew);
    this.skew = 1.0 + skewOffset;

    // Advance monotonically using the updated bounded skew
    const nextMs = this.estMediaMs + dtMs * this.playbackRate * this.skew;
    this.estMediaMs = nextMs >= this.estMediaMs ? nextMs : this.estMediaMs;
    return this.estMediaMs;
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
    return this.estMediaMs + deltaPerfMs * this.playbackRate * this.skew;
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
      const sample = this.readAudioTimestamp(this.audioCtx, nowPerfMs);
      if (!Number.isFinite(sample.contextTime)) return null;
      // Extrapolate sample forward/backward to nowPerfMs
      const dtSinceSampleMs = nowPerfMs - sample.performanceTime;
      const clampedExtMs = clamp(dtSinceSampleMs, -50, 50);
      return (
        this.anchorMediaMs +
        (sample.contextTime - this.anchorContextTimeSec) * 1000 * this.playbackRate +
        clampedExtMs * this.playbackRate
      );
    }

    if (this.mode === 'media-element' && this.externalProvider) {
      const sample = this.externalProvider();
      if (!sample || !Number.isFinite(sample.mediaMs)) return null;
      const dtSinceSampleMs = clamp(nowPerfMs - sample.performanceTimeMs, -50, 50);
      return sample.mediaMs + dtSinceSampleMs * this.playbackRate;
    }

    return null;
  }

  private readAudioTimestamp(ctx: AudioClockSource, nowPerfMs: number): AudioTimestampSample {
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
          return {
            contextTime: ts.contextTime,
            performanceTime: ts.performanceTime,
          };
        }
      } catch {
        // Fallback below
      }
    }

    const baseLat = typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
    const outLat = typeof ctx.outputLatency === 'number' && Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
    return {
      contextTime: Math.max(0, ctx.currentTime - baseLat - outLat),
      performanceTime: nowPerfMs,
    };
  }
}
