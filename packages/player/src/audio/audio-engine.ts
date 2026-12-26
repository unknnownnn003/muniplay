import { type PlayOptions, type SeEvent, type SeEventKind } from '@muniplay/core';
import { PllAudioClock, type PllAudioClockOptions, type PllDiagnostics } from './pll-clock.js';
import {
  type CustomSePackSource,
  type CustomSePresetSources,
  type SeCueBufferEntry,
  type SeCueSlot,
  type SePresetId,
  SynthSeBank,
  getCueGainFromOptions,
  getCueOptionGain,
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

export interface SePackManifestCueEntry {
  file?: string;
  url?: string;
  source?: string;
  loopStartSec?: number;
  loopEndSec?: number;
  gain?: number;
  releaseSec?: number;
}

type SePackManifestCues = Record<string, string | SePackManifestCueEntry>;

export interface SePackManifest {
  baseUrl?: string;
  files?: Record<string, string | SePackManifestCueEntry>;
  cues?: Record<string, string | SePackManifestCueEntry>;
  /** Tap cues per timbre option `A..J`. */
  presets?: Partial<Record<SePresetId, SePackManifestCues>>;
}

const MIN_RATE = 0.25;
const MAX_RATE = 2.0;

/**
 * Shared attenuation of BGM and SE. At equal volume settings an SE sounds as loud against the song
 * as on the arcade headphone output, where song, guide tone and hits add up to more than full scale.
 */
const MIX_HEADROOM = 0.6;
/** Default BGM and SE volume; keep them equal to preserve the arcade balance. */
const DEFAULT_VOLUME = 0.85;

/** Amplitude of a raw system voice line against the song (arcade cue volume after its limiter). */
export const SYSTEM_VOICE_GAIN = 0.59;

const DEFAULT_RELEASE_SEC = 0.005;

// Numeric grade constants matching @muniplay/core JudgeGrade (avoids ambient const-enum access under isolatedModules)
const GRADE_ATTACK = 1;
const GRADE_JUSTICE = 2;

const MANIFEST_KEY_TO_SLOT: Readonly<Record<string, SeCueSlot>> = Object.freeze({
  tap: 'tap',
  tapjcr: 'tap',
  tapcritical: 'tap',
  tapjustice: 'tapJustice',
  justice: 'tapJustice',
  tapattack: 'tapAttack',
  attack: 'tapAttack',
  extap: 'extap',
  flick: 'flick',
  holdloop: 'holdLoop',
  segamehold: 'holdLoop',
  slideloop: 'slideLoop',
  segameslide: 'slideLoop',
  airholdloop: 'airHoldLoop',
  segameairhold: 'airHoldLoop',
  airholdin: 'airHoldIn',
  aircrush: 'airCrush',
  flickattack: 'flickAttack',
  count: 'count',
  skillstart: 'skillStart',
  skillstartdanger: 'skillStartDanger',
  skillstartdefence: 'skillStartDefence',
  skillstartsupport: 'skillStartSupport',
  trackskip: 'trackSkip',
  skillin: 'skillIn',
  skillafter: 'skillAfter',
  resultsuccess: 'resultSuccess',
  skillaction: 'skillAction',
  skillactiondanger: 'skillActionDanger',
  skillpenalty: 'skillPenalty',
  resultfailed: 'resultFailed',
  resultscore: 'resultScore',
  resultrank: 'resultRank',
  resultrating: 'resultRating',
  transition: 'transition',
  holdhit: 'holdHit',
  holdtick: 'holdHit',
  slidehit: 'slideHit',
  slidetick: 'slideHit',
  holdattack: 'holdAttack',
  slideattack: 'slideAttack',
  airup: 'airUp',
  air: 'airUp',
  airdown: 'airDown',
  airaction: 'airAction',
  guidebar: 'guideBar',
  guidebeat: 'guideBeat',
  damagehit: 'damageHit',
  damage: 'damageHit',
  mine: 'damageHit',
  minehit: 'damageHit',
  error: 'error',
  errorappend: 'error',
  resultfullcombo: 'resultFullCombo',
  fullcombo: 'resultFullCombo',
  resultalljustice: 'resultAllJustice',
  alljustice: 'resultAllJustice',
});

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeManifestSlotKey(key: string): SeCueSlot | null {
  const compact = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return MANIFEST_KEY_TO_SLOT[compact] ?? null;
}

function resolveManifestAssetUrl(manifestUrl: string, assetPath: string, explicitBaseUrl?: string): string {
  const trimmed = assetPath.trim();
  if (/^(https?:\/\/|blob:|data:|\/)/i.test(trimmed)) {
    return trimmed;
  }

  if (explicitBaseUrl) {
    const base = explicitBaseUrl.endsWith('/') ? explicitBaseUrl : `${explicitBaseUrl}/`;
    return `${base}${trimmed.replace(/^\.\//, '')}`;
  }

  // Handle the asset pack convention: manifest at ".../audio/se-manifest.json"
  // with relative paths like "audio/se/tap.wav" rooted at parent asset pack directory.
  const cleanManifest = manifestUrl.split(/[?#]/)[0];
  if (/\/audio\/[^/]+$/i.test(cleanManifest) && /^audio\//i.test(trimmed)) {
    const rootDir = cleanManifest.replace(/\/audio\/[^/]+$/i, '');
    return `${rootDir}/${trimmed}`;
  }

  const slashIdx = cleanManifest.lastIndexOf('/');
  if (slashIdx >= 0) {
    const dir = cleanManifest.slice(0, slashIdx + 1);
    return `${dir}${trimmed.replace(/^\.\//, '')}`;
  }
  return trimmed;
}

// ACF categories 10, 22 and 20 each admit one cue. The answer tone has one cue ID.
function voiceGroup(slot: SeCueSlot): SeCueSlot {
  switch (slot) {
    case 'tapJustice': return 'tap';
    case 'slideHit': return 'holdHit';
    case 'slideAttack': return 'holdAttack';
    case 'guideBar': return 'guideBeat';
    default: return slot;
  }
}

function tapSlot(ev: SeEvent): SeCueSlot {
  if (ev.grade === GRADE_JUSTICE) return 'tapJustice';
  return ev.grade === GRADE_ATTACK ? 'tapAttack' : 'tap';
}

/**
 * Maps a simulation `SeEvent` to its arcade-authentic `SeCueSlot`.
 * Extended slots cleanly fall back to core slots inside `SynthSeBank.getCueEntry()`
 * when omitted by a custom SE pack.
 */
export function mapSeEventToCueSlot(ev: SeEvent): SeCueSlot | null {
  const kind: SeEventKind = ev.kind;
  switch (kind) {
    case 'GUIDE':
      return ev.isBarDownbeat === true ? 'guideBar' : 'guideBeat';
    case 'TAP':
      return tapSlot(ev);
    case 'EXTAP':
      return 'extap';
    case 'FLICK':
      return ev.grade === GRADE_ATTACK ? 'flickAttack' : 'flick';
    case 'AIR':
      if (
        ev.airDirection === 'ADW' ||
        ev.airDirection === 'ADL' ||
        ev.airDirection === 'ADR'
      ) {
        return 'airDown';
      }
      return 'airUp';
    case 'AIR_ACTION':
      return 'airAction';
    case 'AIR_HOLD_IN':
      return 'airHoldIn';
    case 'AIR_CRUSH':
      return 'airCrush';
    case 'HOLD_END':
      return ev.grade === GRADE_ATTACK ? 'holdAttack' : 'holdHit';
    case 'SLIDE_END':
      return ev.grade === GRADE_ATTACK ? 'slideAttack' : 'slideHit';
    case 'COUNT_IN':
      return 'count';
    case 'TAP_MISS':
      return 'error';
    case 'MINE_HIT':
      return 'damageHit';
    case 'SKILL_PENALTY':
      return 'skillPenalty';
    case 'ERROR_APPEND':
      return 'skillActionDanger';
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

interface SeVoice {
  /** Loop owner (`SimulationSnapshot.holdLoopKeys`), `-1` for one-shots. */
  key: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
  releaseSec: number;
}

/** Loop state of `SimulationSnapshot` that drives the continuous voices. */
export interface LoopVoiceState {
  readonly holdLoopActive: boolean;
  readonly slideLoopActive: boolean;
  readonly airHoldLoopActive: boolean;
  readonly holdLoopKeys?: ArrayLike<number>;
  readonly holdLoopSlides?: ArrayLike<number>;
  readonly holdLoopLevels?: ArrayLike<number>;
  readonly airHoldLoopKeys?: ArrayLike<number>;
}

const HOLD_KEY_FALLBACK: ArrayLike<number> = [0];
const NO_KEYS: ArrayLike<number> = [];

/**
 * WebAudio BGM + CRI-model SE playback engine with PLL clock fusion, varispeed & pitch-preserved
 * practice modes, seamless A-B looping, monophonic cues, and procedural SE synthesis.
 */
const RESULT_VOICE_SLOTS = ['resultFullCombo', 'resultAllJustice'] as const;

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

  // Independent ground and AirHold loop owners.
  private readonly holdVoices: SeVoice[] = [];
  private readonly airHoldVoices: SeVoice[] = [];

  // Retriggers share a voice across aliases and limited ACF categories.
  private readonly cueVoices = new Map<SeCueSlot, SeVoice>();
  private readonly batchSlots: SeCueSlot[] = [];

  private playbackRate = 1.0;
  private pitchMode: PitchMode = 'varispeed';
  private bgmVolume = DEFAULT_VOLUME;
  private readonly voiceBufferCache = new Map<string, AudioBuffer>();
  private masterSeVolume = DEFAULT_VOLUME;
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
    this.bgmVolume = clamp(options?.bgmVolume ?? DEFAULT_VOLUME, 0, 1.5);
    this.masterSeVolume = clamp(options?.masterSeVolume ?? DEFAULT_VOLUME, 0, 1.5);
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

  /** Selects the tap timbre `A..J`: the extracted one when the SE pack has it, else procedural. */
  async setSePreset(preset: SePresetId): Promise<void> {
    await this.seBank.buildPreset(preset);
    await this.seBank.loadPresetOverrides(this.ensureAudioContext());
    this.stopLoopVoices();
  }

  /** Loads custom SE overrides onto the active `SynthSeBank`. */
  async loadCustomSePack(pack: CustomSePackSource): Promise<void> {
    const ctx = this.ensureAudioContext();
    await this.seBank.loadCustomSePack(pack, ctx);
    this.stopLoopVoices();
  }

  /**
   * Fetches a JSON SE pack manifest (`se-manifest.json`), maps file/cue entries (including
   * optional CRI `loopStartSec` / `loopEndSec`), and loads them into the active `SynthSeBank`.
   * Gracefully returns `false` on 404, offline, or malformed responses.
   */
  async loadSePackManifest(manifestUrl: string): Promise<boolean> {
    if (typeof fetch !== 'function' || !manifestUrl) return false;
    try {
      const resp = await fetch(manifestUrl);
      if (!resp.ok) return false;
      const data = (await resp.json()) as SePackManifest | null;
      if (!data || typeof data !== 'object') return false;

      const toPack = (cues: SePackManifestCues): CustomSePackSource => {
        const pack: CustomSePackSource = {};
        for (const [key, val] of Object.entries(cues)) {
          const slot = normalizeManifestSlotKey(key);
          if (!slot || !val) continue;
          const entry: SePackManifestCueEntry = typeof val === 'string' ? { file: val } : val;
          const path = entry.source ?? entry.url ?? entry.file;
          if (!path) continue;
          pack[slot] = {
            source: resolveManifestAssetUrl(manifestUrl, path, data.baseUrl),
            loopStartSec: entry.loopStartSec,
            loopEndSec: entry.loopEndSec,
            gain: entry.gain,
            releaseSec: entry.releaseSec,
          };
        }
        return pack;
      };

      const pack = toPack({ ...(data.files ?? {}), ...(data.cues ?? {}) });
      if (Object.keys(pack).length === 0) return false;
      const presets: CustomSePresetSources = {};
      for (const [id, cues] of Object.entries(data.presets ?? {})) {
        presets[id as SePresetId] = toPack(cues);
      }
      await this.loadCustomSePack(pack);
      await this.seBank.setPresetSources(presets, this.ensureAudioContext());
      return true;
    } catch {
      return false;
    }
  }

  setBgmVolume(volume: number): void {
    this.bgmVolume = clamp(Number.isFinite(volume) ? volume : DEFAULT_VOLUME, 0, 1.5);
    if (this.bgmGainNode && this.ctx) {
      this.bgmGainNode.gain.setTargetAtTime(this.bgmVolume * MIX_HEADROOM, this.ctx.currentTime, 0.01);
    }
    if (this.mediaEl && !this.mediaElNode) {
      this.mediaEl.volume = clamp(this.bgmVolume * MIX_HEADROOM, 0, 1);
    }
  }

  setMasterSeVolume(volume: number): void {
    this.masterSeVolume = clamp(Number.isFinite(volume) ? volume : 1.0, 0, 1.5);
    if (this.seGainNode && this.ctx) {
      this.seGainNode.gain.setTargetAtTime(this.masterSeVolume * MIX_HEADROOM, this.ctx.currentTime, 0.01);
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
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          // The media element plays these bytes instead of requesting the address again.
          this.bgmSourceUrl = URL.createObjectURL(new Blob([ab], { type: 'audio/mpeg' }));
          this.bgmObjectUrlOwned = true;
        }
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
    this.stopResultVoices();
    return pos;
  }

  stop(): void {
    this.playGeneration++;
    this.playing = false;
    this.pausedMediaMs = 0;
    this.clock.stop();
    this.stopActiveBgmNodes();
    this.stopLoopVoices();
    this.stopResultVoices();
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
    this.stopResultVoices();

    if (this.pitchMode === 'preserve-pitch' && this.hasBgm() && typeof Audio !== 'undefined') {
      // Hold the seek target until play() resolves. The old provider is paused and
      // free-running here would make the clock jump backwards when the new one starts.
      this.clock.pause();
      this.clock.seek(target);
      void this.startMediaElementPlayback(target, gen).then((started) => {
        if (started || this.disposed || !this.playing || gen !== this.playGeneration) return;
        const now = this.clock.getMediaMs();
        if (this.ctx?.state === 'running' && this.bgmBuffer) this.startBufferSourcePlayback(this.ctx, now);
        else this.clock.startWallClock(now);
      });
      return;
    }

    if (this.ctx && this.ctx.state === 'running' && this.bgmBuffer) {
      this.startBufferSourcePlayback(this.ctx, target);
      return;
    }

    this.clock.startWallClock(target);
  }

  setPlaybackRate(rate: number): void {
    const next = clamp(Number.isFinite(rate) ? rate : 1.0, MIN_RATE, MAX_RATE);
    if (next === this.playbackRate) return;

    this.playbackRate = next;
    this.clock.setPlaybackRate(next);

    if (this.playing) {
      if (this.mediaEl && !this.bufferSource) {
        this.mediaEl.playbackRate = next;
        this.applyPreservesPitch(this.mediaEl, this.pitchMode === 'preserve-pitch');
      } else if (this.bufferSource && this.ctx) {
        // Re-anchor buffer source cleanly so loop bounds & clock anchor stay exact
        this.stopActiveBgmNodes();
        this.startBufferSourcePlayback(this.ctx, this.clock.getMediaMs());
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

  /** Plays the one-shot SE cues emitted by `SimulationEngine.step()`, each cue once per step. */
  playSeEvents(events: readonly SeEvent[], options: PlayOptions): void {
    if (!events.length || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.seBank.isReady()) return;

    const slots = this.batchSlots;
    slots.length = 0;
    for (let i = 0; i < events.length; i++) {
      const slot = mapSeEventToCueSlot(events[i]);
      if (!slot) continue;
      this.queueSlot(slot);
      // The ExTap cue is an accent on top of the tap cue.
      if (slot === 'extap') {
        this.queueSlot(tapSlot(events[i]));
      }
    }
    // Keep one start per group. The last requested slot wins ties within the batch.
    for (let i = 0; i < slots.length; i++) this.playCue(slots[i], options);
  }

  private queueSlot(slot: SeCueSlot): void {
    const slots = this.batchSlots;
    const group = voiceGroup(slot);
    for (let i = 0; i < slots.length; i++) {
      if (voiceGroup(slots[i]) !== group) continue;
      slots[i] = slot;
      return;
    }
    slots.push(slot);
  }

  /** Plays a single SE cue at the volume of its option (also UI preview and result voice). */
  playCue(slot: SeCueSlot, options: PlayOptions, delaySec = 0): void {
    const entry = this.seBank.getCueEntry(slot);
    if (!entry) return;
    this.startCueVoice(slot, entry, this.resolveCueLevel(slot, entry, options), delaySec);
  }

  /**
   * Plays a UI / opening / result cue from the loaded custom SE pack (independent of the
   * player's tap/guide volume options). Silently no-ops when the cue is not in the pack.
   */
  playUiCue(slot: SeCueSlot, gain = 0.9): void {
    const entry = this.seBank.getCueEntry(slot);
    if (entry) this.startCueVoice(slot, entry, Math.max(0, gain) * (entry.gain ?? 1), 0);
  }

  /**
   * Fetches, decodes (cached by URL) and plays a system voice audio file (`.mp3`/`.ogg`/`.wav`)
   * extracted from the official `cueFile0100xx` system voice packs.
   */
  async playSystemVoice(
    source: string | ArrayBuffer,
    volume = SYSTEM_VOICE_GAIN,
  ): Promise<boolean> {
    if (!source) return false;
    try {
      const ctx = this.ensureAudioContext();
      if (!ctx) return false;
      if (typeof ctx.resume === 'function' && ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      let buffer: AudioBuffer | null = null;
      if (source instanceof ArrayBuffer) {
        buffer = await ctx.decodeAudioData(source.slice(0));
      } else {
        const cached = this.voiceBufferCache.get(source);
        if (cached) {
          buffer = cached;
        } else {
          const resp = await fetch(source);
          if (!resp.ok) return false;
          const ab = await resp.arrayBuffer();
          buffer = await ctx.decodeAudioData(ab);
          this.voiceBufferCache.set(source, buffer);
        }
      }
      if (!buffer) return false;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const g = ctx.createGain();
      g.gain.setValueAtTime(clamp(volume, 0, 1.5), now);
      src.connect(g).connect(this.seGainNode ?? ctx.destination);
      src.start(now);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Follow each loop owner independently. Older snapshots only expose activity flags.
   */
  updateLoopVoices(state: LoopVoiceState, options: PlayOptions): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.seBank.isReady()) return;
    const holding = state.holdLoopActive || state.slideLoopActive;
    this.syncLoopVoices(
      this.holdVoices,
      state.holdLoopKeys ?? (holding ? HOLD_KEY_FALLBACK : NO_KEYS),
      options,
      state,
    );
    this.syncLoopVoices(this.airHoldVoices,
      state.airHoldLoopActive ? state.airHoldLoopKeys ?? HOLD_KEY_FALLBACK : NO_KEYS, options);
  }

  private syncLoopVoices(
    voices: SeVoice[],
    keys: ArrayLike<number>,
    options: PlayOptions,
    ground?: LoopVoiceState,
  ): void {
    for (let v = voices.length - 1; v >= 0; v--) {
      let i = 0;
      while (i < keys.length && keys[i] !== voices[v].key) i++;
      if (i < keys.length) continue;
      this.releaseVoice(voices[v]);
      voices.splice(v, 1);
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key < 0) continue;
      const slide = ground?.holdLoopSlides ? ground.holdLoopSlides[i] !== 0 : !ground?.holdLoopActive;
      const slot = !ground ? 'airHoldLoop' : slide ? 'slideLoop' : 'holdLoop';
      const entry = this.seBank.getCueEntry(slot);
      if (!entry) continue;
      const level = this.resolveCueLevel(slot, entry, options) * (ground?.holdLoopLevels?.[i] ?? 1);
      let v = 0;
      while (v < voices.length && voices[v].key !== key) v++;
      if (v === voices.length) {
        const voice = this.startVoice(entry, level, true, key, 0);
        if (voice) voices.push(voice);
      } else if (voices[v].level !== level) {
        voices[v].level = level;
        voices[v].gain.gain.setValueAtTime(level, this.ctx!.currentTime);
      }
    }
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
    bgmGain.gain.value = this.bgmVolume * MIX_HEADROOM;
    bgmGain.connect(ctx.destination);

    const seGain = ctx.createGain();
    seGain.gain.value = this.masterSeVolume * MIX_HEADROOM;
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
      startWhen += -audioPosSec / this.playbackRate;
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
        el.volume = clamp(this.bgmVolume * MIX_HEADROOM, 0, 1);
      }
    } else if (!this.mediaElNode) {
      el.volume = clamp(this.bgmVolume * MIX_HEADROOM, 0, 1);
    }

    el.currentTime = Math.max(0, audioPosSec);
    try {
      await el.play();
    } catch {
      return false;
    }

    // A later seek may already be playing the same element.
    if (this.disposed || !this.playing || gen !== this.playGeneration) return false;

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

  private resolveCueLevel(slot: SeCueSlot, entry: SeCueBufferEntry, options: PlayOptions): number {
    return entry.gain !== undefined
      ? entry.gain * getCueOptionGain(slot, options)
      : getCueGainFromOptions(slot, options, 1.0);
  }

  private startCueVoice(
    slot: SeCueSlot,
    entry: SeCueBufferEntry,
    level: number,
    delaySec: number,
  ): void {
    if (!this.seBank.isReady() || level <= 0.0005) return;
    const group = voiceGroup(slot);
    const previous = this.cueVoices.get(group);
    const voice = this.startVoice(entry, level, false, -1, delaySec);
    if (!voice) return;
    if (previous) this.releaseVoice(previous);
    this.cueVoices.set(group, voice);
  }

  private stopResultVoices(): void {
    for (const slot of RESULT_VOICE_SLOTS) {
      const voice = this.cueVoices.get(slot);
      if (voice) this.releaseVoice(voice);
      this.cueVoices.delete(slot);
    }
  }

  private startVoice(
    entry: SeCueBufferEntry,
    level: number,
    loop: boolean,
    key: number,
    delaySec: number,
  ): SeVoice | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return null;
    const now = ctx.currentTime + delaySec;
    const source = ctx.createBufferSource();
    source.buffer = entry.buffer;
    if (loop) {
      source.loop = true;
      if (entry.loopStartSec !== undefined && entry.loopStartSec < entry.buffer.duration) {
        source.loopStart = entry.loopStartSec;
        source.loopEnd = Math.min(entry.buffer.duration, entry.loopEndSec ?? entry.buffer.duration);
      }
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, now);
    source.connect(gain).connect(this.seGainNode ?? ctx.destination);
    source.start(now);
    return { key, source, gain, level, releaseSec: entry.releaseSec ?? DEFAULT_RELEASE_SEC };
  }

  private releaseVoice(voice: SeVoice): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    voice.gain.gain.setValueAtTime(voice.level, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + voice.releaseSec);
    try {
      voice.source.stop(now + voice.releaseSec);
    } catch {
      // already stopped
    }
  }

  private stopLoopVoices(): void {
    for (const voice of this.holdVoices) this.releaseVoice(voice);
    this.holdVoices.length = 0;
    for (const voice of this.airHoldVoices) this.releaseVoice(voice);
    this.airHoldVoices.length = 0;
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
