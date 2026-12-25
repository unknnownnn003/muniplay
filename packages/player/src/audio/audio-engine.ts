import { type PlayOptions, type SeEvent, type SeEventKind } from '@muniplay/core';
import { PllAudioClock, type PllAudioClockOptions, type PllDiagnostics } from './pll-clock.js';
import {
  type CustomSePackSource,
  type SeCueSlot,
  type SePresetId,
  SynthSeBank,
  getCueGainFromOptions,
} from './synth-se.js';

export type PitchMode = 'varispeed' | 'preserve-pitch';

export type AudioSourceInput = AudioBuffer | ArrayBuffer | Blob | string;

export interface AudioEngineOptions {
  sePreset?: SePresetId;
  playbackRate?: number;
  pitchMode?: PitchMode;
  bgmVolume?: number;
  masterSeVolume?: number;
  clockOptions?: PllAudioClockOptions;
  onLoopWrap?: (loopStartMs: number) => void;
}

export interface LoopRange {
  readonly startMs: number;
  readonly endMs: number;
}

const MIN_RATE = 0.25;
const MAX_RATE = 2.0;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function mapSeEventToCueSlot(ev: SeEvent): SeCueSlot | null {
  const kind: SeEventKind = ev.kind;
  switch (kind) {
    case 'GUIDE':
      return 'guideBeat';
    case 'TAP':
      return 'tap';
    case 'EXTAP':
      return 'extap';
    case 'FLICK':
      return 'flick';
    case 'AIR':
      return 'airUp';
    case 'AIR_ACTION':
      return 'airAction';
    case 'HOLD_TICK':
      return 'tap';
    case 'SLIDE_TICK':
      return 'tap';
    case 'MINE_HIT':
    case 'ERROR_APPEND':
      return 'error';
    default:
      return null;
  }
}

/**
 * Encodes a WebAudio `AudioBuffer` into a PCM16 WAV `Blob` so `HTMLMediaElement`
 * (`preservesPitch = true`) can play pitch-preserved practice audio even from
 * in-memory decoded or synthesized `AudioBuffer`s.
 */
function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const dataSize = numFrames * numChannels * bytesPerSample;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeStr = (off: number, str: string): void => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(off + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = clamp(channels[ch][i], -1, 1);
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([ab], { type: 'audio/wav' });
}

interface LoopVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  active: boolean;
}

/**
 * WebAudio BGM + SE playback engine with PLL clock fusion, varispeed & pitch-preserved
 * practice modes, seamless A-B looping, and zero-copyright procedural SE synthesis.
 */
export class AudioEngine {
  private readonly clock: PllAudioClock;
  private readonly seBank: SynthSeBank;
  private ctx: AudioContext | null = null;
  private bgmGainNode: GainNode | null = null;
  private seGainNode: GainNode | null = null;

  private bgmBuffer: AudioBuffer | null = null;
  private bgmSourceUrl: string | null = null;
  private bgmObjectUrlOwned = false;
  private bgmDurationMs = 0;

  // Varispeed AudioBufferSourceNode playback
  private bufferSource: AudioBufferSourceNode | null = null;

  // Pitch-preserved HTMLMediaElement playback
  private mediaEl: HTMLAudioElement | null = null;
  private mediaElNode: MediaElementAudioSourceNode | null = null;

  // Continuous gated Hold / Slide loop voices
  private holdVoice: LoopVoice | null = null;
  private slideVoice: LoopVoice | null = null;

  private playbackRate = 1.0;
  private pitchMode: PitchMode = 'varispeed';
  private bgmVolume = 0.85;
  private masterSeVolume = 1.0;
  private musicOffsetMs = 0;
  private loopRange: LoopRange | null = null;
  private onLoopWrap?: (loopStartMs: number) => void;

  private playing = false;
  private pausedMediaMs = 0;
  private playGeneration = 0;
  private disposed = false;

  constructor(options?: AudioEngineOptions) {
    this.clock = new PllAudioClock(options?.clockOptions);
    this.seBank = new SynthSeBank();
    this.playbackRate = clamp(options?.playbackRate ?? 1.0, MIN_RATE, MAX_RATE);
    this.pitchMode = options?.pitchMode ?? 'varispeed';
    this.bgmVolume = clamp(options?.bgmVolume ?? 0.85, 0, 1.5);
    this.masterSeVolume = clamp(options?.masterSeVolume ?? 1.0, 0, 1.5);
    this.onLoopWrap = options?.onLoopWrap;
    this.clock.setPlaybackRate(this.playbackRate);

    if (options?.sePreset) {
      void this.seBank.buildPreset(options.sePreset);
    }
  }

  getClock(): PllAudioClock {
    return this.clock;
  }

  getSeBank(): SynthSeBank {
    return this.seBank;
  }

  getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  getDurationMs(): number {
    return this.bgmDurationMs;
  }

  hasBgm(): boolean {
    return this.bgmBuffer !== null || this.bgmSourceUrl !== null;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  getPitchMode(): PitchMode {
    return this.pitchMode;
  }

  getLoopRange(): LoopRange | null {
    return this.loopRange;
  }

  setOnLoopWrap(cb?: (loopStartMs: number) => void): void {
    this.onLoopWrap = cb;
  }

  /** Sets the chart audio alignment offset in milliseconds (`#WAVEOFFSET` / `@OFFSET`). */
  setMusicOffsetMs(ms: number): void {
    this.musicOffsetMs = Number.isFinite(ms) ? ms : 0;
  }

  getMusicOffsetMs(): number {
    return this.musicOffsetMs;
  }

  /**
   * Lazily initializes and resumes `AudioContext` (safe to call from user gestures).
   * Never deadlocks under browser autoplay policies: races `ctx.resume()` against a 50ms timeout
   * and seamlessly upgrades wall-clock playback to WebAudio if the context unlocks later.
   */
  async unlock(): Promise<AudioContext | null> {
    if (this.disposed) return null;
    const ctx = this.ensureAudioContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      try {
        const resumePromise = ctx.resume();
        void resumePromise
          .then(() => {
            if (
              !this.disposed &&
              this.playing &&
              ctx.state === 'running' &&
              !this.bufferSource &&
              !this.mediaEl &&
              this.bgmBuffer &&
              this.pitchMode !== 'preserve-pitch'
            ) {
              this.startBufferSourcePlayback(ctx, this.clock.getMediaMs());
            }
          })
          .catch(() => {
            // Autoplay policy rejected; wall-clock fallback stays active
          });
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          resumePromise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 50);
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
      } catch {
        // Autoplay policy may keep it suspended until gesture; wall-clock fallback stays active
      }
    }
    if (!this.seBank.isReady()) {
      await this.seBank.buildPreset(this.seBank.getPreset());
    }
    return ctx;
  }

  /** Selects one of the 10 procedural SE presets (`A..J`). */
  async setSePreset(preset: SePresetId): Promise<void> {
    await this.seBank.buildPreset(preset);
    this.stopLoopVoices();
  }

  /** Loads custom SE overrides onto the active `SynthSeBank`. */
  async loadCustomSePack(pack: CustomSePackSource): Promise<void> {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    await this.seBank.loadCustomSePack(pack, ctx);
    this.stopLoopVoices();
  }

  setBgmVolume(volume: number): void {
    this.bgmVolume = clamp(Number.isFinite(volume) ? volume : 0.85, 0, 1.5);
    if (this.bgmGainNode && this.ctx) {
      this.bgmGainNode.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.01);
    }
    if (this.mediaEl && !this.mediaElNode) {
      this.mediaEl.volume = clamp(this.bgmVolume, 0, 1);
    }
  }

  setMasterSeVolume(volume: number): void {
    this.masterSeVolume = clamp(Number.isFinite(volume) ? volume : 1.0, 0, 1.5);
    if (this.seGainNode && this.ctx) {
      this.seGainNode.gain.setTargetAtTime(this.masterSeVolume, this.ctx.currentTime, 0.01);
    }
  }

  /**
   * Loads a BGM source (`AudioBuffer`, `ArrayBuffer`, `Blob`, URL string, or `null` for silent chart-only mode).
   */
  async loadBgm(source: AudioSourceInput | null): Promise<void> {
    this.stop();
    this.clearBgm();

    if (!source) return;

    if (typeof AudioBuffer !== 'undefined' && source instanceof AudioBuffer) {
      this.bgmBuffer = source;
      this.bgmDurationMs = source.duration * 1000;
      return;
    }

    if (typeof Blob !== 'undefined' && source instanceof Blob) {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        this.bgmSourceUrl = URL.createObjectURL(source);
        this.bgmObjectUrlOwned = true;
      }
      const ctx = this.ensureAudioContext();
      if (ctx) {
        const ab = await source.arrayBuffer();
        this.bgmBuffer = await ctx.decodeAudioData(ab.slice(0));
        this.bgmDurationMs = this.bgmBuffer.duration * 1000;
      }
      return;
    }

    if (source instanceof ArrayBuffer) {
      const ctx = this.ensureAudioContext();
      if (ctx) {
        this.bgmBuffer = await ctx.decodeAudioData(source.slice(0));
        this.bgmDurationMs = this.bgmBuffer.duration * 1000;
      }
      return;
    }

    if (typeof source === 'string') {
      this.bgmSourceUrl = source;
      this.bgmObjectUrlOwned = false;
      const ctx = this.ensureAudioContext();
      if (ctx && typeof fetch === 'function') {
        const resp = await fetch(source);
        if (!resp.ok) {
          throw new Error(`Failed to fetch BGM from ${source}: ${resp.status}`);
        }
        const ab = await resp.arrayBuffer();
        this.bgmBuffer = await ctx.decodeAudioData(ab);
        this.bgmDurationMs = this.bgmBuffer.duration * 1000;
      }
    }
  }

  /** Starts or resumes playback from `startMs` (defaults to current paused position). */
  async play(startMs?: number): Promise<void> {
    if (this.disposed) return;
    const gen = ++this.playGeneration;
    const targetMs = startMs !== undefined ? startMs : this.pausedMediaMs;
    this.pausedMediaMs = targetMs;

    const ctx = await this.unlock();
    if (this.disposed || gen !== this.playGeneration) return;

    this.stopActiveBgmNodes();
    this.playing = true;

    // Preserve-pitch mode via HTMLMediaElement when rate != 1 or explicitly selected
    if (this.pitchMode === 'preserve-pitch' && this.hasBgm() && typeof Audio !== 'undefined') {
      const started = await this.startMediaElementPlayback(targetMs, gen);
      if (this.disposed || gen !== this.playGeneration) return;
      if (started) return;
    }

    // Varispeed WebAudio AudioBufferSourceNode playback
    if (ctx && ctx.state === 'running' && this.bgmBuffer) {
      this.startBufferSourcePlayback(ctx, targetMs);
      return;
    }

    // Standalone wall-clock fallback (no BGM or AudioContext still locked)
    this.clock.startWallClock(targetMs);
  }

  pause(): number {
    this.playGeneration++;
    if (!this.playing) return this.pausedMediaMs;
    const pos = this.clock.pause();
    this.pausedMediaMs = pos;
    this.playing = false;
    this.stopActiveBgmNodes();
    this.stopLoopVoices();
    return pos;
  }

  stop(): void {
    this.playGeneration++;
    this.playing = false;
    this.pausedMediaMs = 0;
    this.clock.stop();
    this.stopActiveBgmNodes();
    this.stopLoopVoices();
  }

  seek(mediaMs: number): void {
    const gen = ++this.playGeneration;
    const target = Number.isFinite(mediaMs) ? mediaMs : 0;
    this.pausedMediaMs = target;

    if (!this.playing) {
      this.clock.seek(target);
      return;
    }

    this.stopActiveBgmNodes();
    this.stopLoopVoices();

    if (this.pitchMode === 'preserve-pitch' && this.hasBgm() && typeof Audio !== 'undefined') {
      // Synchronously advance clock so A-B loop wrap checks never storm before el.play() resolves
      this.clock.seek(target);
      void this.startMediaElementPlayback(target, gen);
      return;
    }

    if (this.ctx && this.ctx.state === 'running' && this.bgmBuffer) {
      this.startBufferSourcePlayback(this.ctx, target);
      return;
    }

    this.clock.seek(target);
  }

  setPlaybackRate(rate: number): void {
    const next = clamp(Number.isFinite(rate) ? rate : 1.0, MIN_RATE, MAX_RATE);
    if (next === this.playbackRate) return;

    const curMs = this.playing ? this.clock.update() : this.pausedMediaMs;
    this.playbackRate = next;
    this.clock.setPlaybackRate(next);

    if (this.playing) {
      if (this.mediaEl) {
        this.mediaEl.playbackRate = next;
        this.applyPreservesPitch(this.mediaEl, this.pitchMode === 'preserve-pitch');
      } else if (this.bufferSource && this.ctx) {
        // Re-anchor buffer source cleanly so loop bounds & clock anchor stay exact
        this.stopActiveBgmNodes();
        this.startBufferSourcePlayback(this.ctx, curMs);
      }
    }
  }

  setPitchMode(mode: PitchMode): void {
    if (mode === this.pitchMode) return;
    const curMs = this.playing ? this.clock.update() : this.pausedMediaMs;
    this.pitchMode = mode;

    if (this.playing && this.hasBgm()) {
      this.seek(curMs);
    }
  }

  /**
   * Configures seamless A-B practice loop `[startMs, endMs]`.
   * Pass `null` for either bound (or `endMs <= startMs`) to disable looping.
   */
  setLoopRange(startMs: number | null, endMs: number | null): void {
    if (
      startMs === null ||
      endMs === null ||
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs <= startMs + 20
    ) {
      this.loopRange = null;
      if (this.bufferSource) {
        this.bufferSource.loop = false;
      }
      return;
    }

    this.loopRange = { startMs: Math.max(0, startMs), endMs };

    if (this.playing && this.bufferSource && this.bgmBuffer) {
      const startSec = this.loopRange.startMs / 1000;
      const endSec = Math.min(this.bgmBuffer.duration, this.loopRange.endMs / 1000);
      if (endSec > startSec + 0.02) {
        this.bufferSource.loop = true;
        this.bufferSource.loopStart = startSec;
        this.bufferSource.loopEnd = endSec;
      }
    }
  }

  /**
   * Advances the PLL clock to `nowPerfMs` and handles seamless A-B loop wrap.
   * Returns current media time in milliseconds.
   */
  update(nowPerfMs?: number): number {
    let mediaMs = this.clock.update(nowPerfMs);

    if (this.playing && this.loopRange && mediaMs >= this.loopRange.endMs) {
      const wrapStart = this.loopRange.startMs;
      this.seek(wrapStart);
      mediaMs = wrapStart;
      this.onLoopWrap?.(wrapStart);
    }

    return mediaMs;
  }

  getMediaMs(nowPerfMs?: number): number {
    return this.clock.getMediaMs(nowPerfMs);
  }

  getFrame(nowPerfMs?: number): number {
    return this.clock.getFrame(nowPerfMs);
  }

  perfTimeToMediaMs(eventTimeStamp: number): number {
    return this.clock.perfTimeToMediaMs(eventTimeStamp);
  }

  perfTimeToFrame(eventTimeStamp: number): number {
    return this.clock.perfTimeToFrame(eventTimeStamp);
  }

  getDiagnostics(): PllDiagnostics {
    return this.clock.getDiagnostics();
  }

  /**
   * Plays one-shot SE cues emitted by `SimulationEngine.step()`.
   */
  playSeEvents(events: readonly SeEvent[], options: PlayOptions): void {
    if (!events.length || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.seBank.isReady()) return;

    const now = this.ctx.currentTime;
    const dest = this.seGainNode ?? this.ctx.destination;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const slot = mapSeEventToCueSlot(ev);
      if (!slot) continue;

      const gainVal = getCueGainFromOptions(slot, options, 1.0);
      if (gainVal <= 0.0005) continue;

      const buf = this.seBank.getBuffer(slot);
      if (!buf) continue;

      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gainVal, now);

      // Subtle stereo placement across lanes 0..15
      if (typeof this.ctx.createStereoPanner === 'function') {
        const panner = this.ctx.createStereoPanner();
        const normLane = clamp((ev.lane - 7.5) / 7.5, -1, 1);
        panner.pan.setValueAtTime(normLane * 0.35, now);
        src.connect(g).connect(panner).connect(dest);
      } else {
        src.connect(g).connect(dest);
      }

      src.start(now);
    }
  }

  /**
   * Plays a single SE cue slot immediately (useful for UI preview / metronome).
   */
  playCue(slot: SeCueSlot, options: PlayOptions, lane = 7.5): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.seBank.isReady()) return;
    const gainVal = getCueGainFromOptions(slot, options, 1.0);
    if (gainVal <= 0.0005) return;
    const buf = this.seBank.getBuffer(slot);
    if (!buf) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainVal, now);

    const dest = this.seGainNode ?? this.ctx.destination;
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp((lane - 7.5) / 7.5, -1, 1) * 0.35, now);
      src.connect(g).connect(panner).connect(dest);
    } else {
      src.connect(g).connect(dest);
    }
    src.start(now);
  }

  /**
   * Cleanly gates seamless `holdLoop` and `slideLoop` continuous SE voices based on
   * `SimulationSnapshot.holdLoopActive` / `slideLoopActive` / `airHoldLoopActive`.
   */
  updateLoopVoices(
    holdActive: boolean,
    slideActive: boolean,
    options: PlayOptions,
    airHoldActive = false,
  ): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.seBank.isReady()) {
      return;
    }
    const holdGain = holdActive || airHoldActive ? getCueGainFromOptions('holdLoop', options, 1.0) : 0;
    const slideGain = slideActive ? getCueGainFromOptions('slideLoop', options, 1.0) : 0;

    this.holdVoice = this.syncLoopVoice(this.holdVoice, 'holdLoop', holdGain);
    this.slideVoice = this.syncLoopVoice(this.slideVoice, 'slideLoop', slideGain);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.clearBgm();
    if (this.mediaElNode) {
      try {
        this.mediaElNode.disconnect();
      } catch {
        // ignore
      }
      this.mediaElNode = null;
    }
    if (this.mediaEl) {
      this.mediaEl.pause();
      this.mediaEl.src = '';
      this.mediaEl = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.bgmGainNode = null;
    this.seGainNode = null;
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
    if (!Ctor) return null;

    const ctx = new Ctor({ latencyHint: 'interactive' });
    const bgmGain = ctx.createGain();
    bgmGain.gain.value = this.bgmVolume;
    bgmGain.connect(ctx.destination);

    const seGain = ctx.createGain();
    seGain.gain.value = this.masterSeVolume;
    seGain.connect(ctx.destination);

    this.ctx = ctx;
    this.bgmGainNode = bgmGain;
    this.seGainNode = seGain;
    return ctx;
  }

  private startBufferSourcePlayback(ctx: AudioContext, targetMs: number): void {
    if (!this.bgmBuffer) {
      this.clock.startWallClock(targetMs);
      return;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.bgmBuffer;
    src.playbackRate.value = this.playbackRate;

    if (this.loopRange) {
      const startSec = Math.max(0, (this.loopRange.startMs + this.musicOffsetMs) / 1000);
      const endSec = Math.min(
        this.bgmBuffer.duration,
        (this.loopRange.endMs + this.musicOffsetMs) / 1000,
      );
      if (endSec > startSec + 0.02) {
        src.loop = true;
        src.loopStart = startSec;
        src.loopEnd = endSec;
      }
    }

    src.connect(this.bgmGainNode ?? ctx.destination);

    const nowSec = ctx.currentTime;
    const leadInSec = 0.01;
    let startWhen = nowSec + leadInSec;
    let audioPosSec = (targetMs + this.musicOffsetMs) / 1000;

    if (audioPosSec < 0) {
      // Negative pre-roll or negative waveOffsetMs: schedule audio start in the future
      startWhen += (-audioPosSec) / this.playbackRate;
      audioPosSec = 0;
      src.start(startWhen, audioPosSec);
      this.bufferSource = src;
      this.clock.startAudioContext(targetMs, ctx, nowSec + leadInSec);
      return;
    }

    if (audioPosSec >= this.bgmBuffer.duration) {
      // Beyond BGM end: run on wall-clock
      this.clock.startWallClock(targetMs);
      return;
    }

    src.start(startWhen, audioPosSec);
    this.bufferSource = src;
    this.clock.startAudioContext(targetMs, ctx, startWhen);
  }

  private async startMediaElementPlayback(
    targetMs: number,
    gen: number = this.playGeneration,
  ): Promise<boolean> {
    const audioPosSec = (targetMs + this.musicOffsetMs) / 1000;
    if (audioPosSec < 0) {
      // Pre-roll before audio t=0 handled smoothly via varispeed/wallclock
      return false;
    }

    let url = this.bgmSourceUrl;
    if (!url && this.bgmBuffer && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const wavBlob = encodeAudioBufferToWavBlob(this.bgmBuffer);
      url = URL.createObjectURL(wavBlob);
      this.bgmSourceUrl = url;
      this.bgmObjectUrlOwned = true;
    }
    if (!url) return false;

    if (!this.mediaEl) {
      this.mediaEl = new Audio();
      this.mediaEl.crossOrigin = 'anonymous';
      this.mediaEl.preload = 'auto';
    }

    const el = this.mediaEl;
    if (el.src !== url) {
      el.src = url;
    }

    el.playbackRate = this.playbackRate;
    this.applyPreservesPitch(el, true);

    if (this.ctx && !this.mediaElNode) {
      try {
        this.mediaElNode = this.ctx.createMediaElementSource(el);
        this.mediaElNode.connect(this.bgmGainNode ?? this.ctx.destination);
      } catch {
        el.volume = clamp(this.bgmVolume, 0, 1);
      }
    } else if (!this.mediaElNode) {
      el.volume = clamp(this.bgmVolume, 0, 1);
    }

    el.currentTime = Math.max(0, audioPosSec);
    try {
      await el.play();
    } catch {
      return false;
    }

    // Abort if superseded by a newer seek/pause/stop/dispose while el.play() was pending
    if (this.disposed || !this.playing || gen !== this.playGeneration) {
      try {
        el.pause();
      } catch {
        // ignore
      }
      return false;
    }

    this.clock.startExternalMedia(targetMs, () => {
      if (!this.mediaEl || this.mediaEl.paused) return null;
      return {
        mediaMs: this.mediaEl.currentTime * 1000 - this.musicOffsetMs,
        performanceTimeMs:
          typeof performance !== 'undefined' ? performance.now() : Date.now(),
      };
    });

    return true;
  }

  private applyPreservesPitch(el: HTMLAudioElement, preserve: boolean): void {
    const ext = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    ext.preservesPitch = preserve;
    ext.mozPreservesPitch = preserve;
    ext.webkitPreservesPitch = preserve;
  }

  private stopActiveBgmNodes(): void {
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // already stopped
      }
      this.bufferSource = null;
    }
    if (this.mediaEl) {
      try {
        this.mediaEl.pause();
      } catch {
        // ignore
      }
    }
  }

  private syncLoopVoice(
    voice: LoopVoice | null,
    slot: 'holdLoop' | 'slideLoop',
    targetGain: number,
  ): LoopVoice | null {
    if (!this.ctx) return null;
    const now = this.ctx.currentTime;

    if (targetGain <= 0.0005) {
      if (voice && voice.active) {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setTargetAtTime(0, now, 0.006);
        voice.active = false;
      }
      return voice;
    }

    if (!voice) {
      const buf = this.seBank.getBuffer(slot);
      if (!buf) return null;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setTargetAtTime(targetGain, now, 0.008);
      src.connect(gain).connect(this.seGainNode ?? this.ctx.destination);
      src.start(now);
      return { source: src, gain, active: true };
    }

    if (!voice.active) {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(targetGain, now, 0.008);
      voice.active = true;
    } else {
      voice.gain.gain.setTargetAtTime(targetGain, now, 0.015);
    }
    return voice;
  }

  private stopLoopVoices(): void {
    const teardown = (v: LoopVoice | null): void => {
      if (!v) return;
      try {
        v.source.stop();
        v.source.disconnect();
        v.gain.disconnect();
      } catch {
        // ignore
      }
    };
    teardown(this.holdVoice);
    teardown(this.slideVoice);
    this.holdVoice = null;
    this.slideVoice = null;
  }

  private clearBgm(): void {
    this.bgmBuffer = null;
    this.bgmDurationMs = 0;
    if (this.bgmSourceUrl && this.bgmObjectUrlOwned) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(this.bgmSourceUrl);
      }
    }
    this.bgmSourceUrl = null;
    this.bgmObjectUrlOwned = false;
  }
}
