import { MS_PER_FRAME, SimulationEngine, type ChartData, type PlayOptions, type SeEvent, type SeEventKind } from '@muniplay/core';
import type { OfflineTimeline } from './offline-timeline.js';
import { PllAudioClock, type PllAudioClockOptions, type PllDiagnostics } from './pll-clock.js';
import {
  type CustomSePackSource,
  type CustomSePresetSources,
  type SeCueBufferEntry,
  type SeCueSlot,
  type SePresetId,
  type SeSampleTrim,
  SynthSeBank,
  getCueGainFromOptions,
  getCueOptionGain,
} from './synth-se.js';

// Sample the existing autoplay rules four times per game frame to preserve
// subdivisions that would otherwise alternate between one and two frames.
const PREVIEW_STEP = 0.25;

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
  /** Schedule every sound here instead of playing it. */
  timeline?: OfflineTimeline;
}

export interface LoopRange {
  readonly startMs: number;
  readonly endMs: number;
}

export interface SePackManifestCueEntry extends SeSampleTrim {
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

// DspBusSetting_0, BusTable[4] Phone_1pass -> MasterOut, unity send.
// The player's volume controls scale the full headphone setting.
const PHONE_BUS_GAIN = 0.5;
/** Default BGM and SE volume; keep them equal to preserve the arcade balance. */
const DEFAULT_VOLUME = 0.85;

/** Movie-calibrated level for a raw system voice line relative to the song. */
export const SYSTEM_VOICE_GAIN = 0.985;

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
  taploopaction: 'tapLoopAction',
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
  flickjustice: 'flickJustice',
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
      // 98 and 99 use identical pitch and waveform but different cue limits.
      if (ev.grade === GRADE_JUSTICE) return 'flickJustice';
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
  startAt: number;
  endAt: number;
  tracks: number;
  preview: boolean;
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
  readonly airHoldLoopLevels?: ArrayLike<number>;
}

const HOLD_KEY_FALLBACK: ArrayLike<number> = [0];
const NO_KEYS: ArrayLike<number> = [];

/**
 * WebAudio BGM + CRI-model SE playback engine with PLL clock fusion, varispeed & pitch-preserved
 * practice modes, seamless A-B looping, monophonic cues, and procedural SE synthesis.
 */
// chu.acf Category 0 -> GlobalAisac 14 (MusicAttackTime), GraphType 41.
const MUSIC_ATTACK_SEC = 0.020;

// chu.acf ReactTable[2], Voice (3) -> SE (2). Music (0) has a separate path.
const VOICE_DUCK_SEC = 0.05;
const VOICE_DUCK_GAIN = 0.9;

export class AudioEngine {
  private readonly clock: PllAudioClock;
  private readonly seBank: SynthSeBank;
  private ctx: AudioContext | null = null;
  private bgmGainNode: GainNode | null = null;
  private seGainNode: GainNode | null = null;
  private duckNode: GainNode | null = null;
  private systemVoice: SeVoice | null = null;
  private voiceGeneration = 0;

  private bgmBuffer: AudioBuffer | null = null;
  private bgmSourceUrl: string | null = null;
  private bgmObjectUrlOwned = false;
  private bgmLoadId = 0;
  private bgmDurationMs = 0;

  // Varispeed AudioBufferSourceNode playback
  private bufferSource: AudioBufferSourceNode | null = null;

  // Pitch-preserved HTMLMediaElement playback
  private mediaEl: HTMLAudioElement | null = null;
  private mediaElNode: MediaElementAudioSourceNode | null = null;

  // Independent ground and AirHold loop owners.
  private readonly holdVoices: SeVoice[] = [];
  private readonly airHoldVoices: SeVoice[] = [];
  // Independent SequenceTable Type 6 cursors for 47, 48 and 85.
  private readonly loopLastUs = new Float64Array(3).fill(-Infinity);
  private readonly loopTrack = new Uint8Array(3);

  private preview?: { sim: SimulationEngine; options: PlayOptions; origin: number; frame: number };
  private previewTime?: number;
  private previewTimer?: ReturnType<typeof setInterval>;

  // Retriggers share a voice across aliases and limited ACF categories.
  // Pool ID 1 includes Voice_System and release tails. PlayMusic uses its own pools.
  private readonly sePool: SeVoice[] = [];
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
  private readonly timeline?: OfflineTimeline;

  constructor(options?: AudioEngineOptions) {
    const timeline = this.timeline = options?.timeline;
    this.clock = new PllAudioClock(timeline ? { now: () => timeline.currentTime * 1000 } : options?.clockOptions);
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
    this.configureAudioSession();
    const ctx = this.ensureAudioContext();
    if (!ctx) return null;
    if ((ctx.state as string) !== 'running' && (ctx.state as string) !== 'closed') {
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
      if (this.disposed) return false;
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
            originalSampleCount: entry.originalSampleCount,
            sourceSampleRate: entry.sourceSampleRate,
            encoderDelaySamples: entry.encoderDelaySamples,
            encoderPaddingSamples: entry.encoderPaddingSamples,
            loopPaddingSamples: entry.loopPaddingSamples,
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
      this.bgmGainNode.gain.setTargetAtTime(this.bgmVolume * PHONE_BUS_GAIN, this.ctx.currentTime, 0.01);
    }
    if (this.mediaEl && !this.mediaElNode) {
      this.mediaEl.volume = clamp(this.bgmVolume * PHONE_BUS_GAIN, 0, 1);
    }
  }

  setMasterSeVolume(volume: number): void {
    this.masterSeVolume = clamp(Number.isFinite(volume) ? volume : 1.0, 0, 1.5);
    if (this.masterSeVolume === 0) this.stopLoopVoices();
    if (this.seGainNode && this.ctx) {
      this.seGainNode.gain.setTargetAtTime(this.masterSeVolume * PHONE_BUS_GAIN, this.ctx.currentTime, 0.01);
    }
  }

  /**
   * Loads a BGM source (`AudioBuffer`, `ArrayBuffer`, `Blob`, URL string, or `null` for silent chart-only mode).
   */
  async loadBgm(source: AudioSourceInput | null, signal?: AbortSignal): Promise<void> {
    if (this.disposed || signal?.aborted) return;
    const id = ++this.bgmLoadId;
    if (!source) {
      this.stop();
      this.clearBgm();
      return;
    }

    let url = typeof source === 'string' ? source : null;
    let blob = typeof Blob !== 'undefined' && source instanceof Blob ? source : null;
    let buffer: AudioBuffer | null = null;
    if (typeof AudioBuffer !== 'undefined' && source instanceof AudioBuffer) {
      buffer = source;
    } else {
      const ctx = this.ensureAudioContext();
      if (ctx) {
        let bytes: ArrayBuffer | undefined;
        if (url && typeof fetch === 'function') {
          const resp = await fetch(url, { signal });
          if (!resp.ok) throw new Error(`Failed to fetch BGM from ${url}: ${resp.status}`);
          const rawMime = resp.headers?.get?.('content-type')?.split(';')[0]?.trim();
          const mime = rawMime && rawMime.startsWith('audio/') ? rawMime : 'audio/mpeg';
          bytes = await resp.arrayBuffer();
          if (this.disposed || id !== this.bgmLoadId || signal?.aborted) return;
          if (typeof Blob !== 'undefined') blob = new Blob([bytes], { type: mime });
        } else if (blob) {
          bytes = await blob.arrayBuffer();
        } else if (source instanceof ArrayBuffer) {
          bytes = source.slice(0);
        }
        if (this.disposed || id !== this.bgmLoadId || signal?.aborted) return;
        if (bytes) buffer = await ctx.decodeAudioData(bytes);
      }
    }
    // Keep the current source until its replacement is ready.
    if (this.disposed || id !== this.bgmLoadId || signal?.aborted) return;
    let ownsUrl = false;
    if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      url = URL.createObjectURL(blob);
      ownsUrl = true;
    }
    this.stop();
    this.clearBgm();
    this.bgmObjectUrlOwned = ownsUrl;
    this.bgmSourceUrl = url;
    this.bgmBuffer = buffer;
    this.bgmDurationMs = (buffer?.duration ?? 0) * 1000;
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

    this.startWithoutMusic(targetMs);
  }

  pause(): number {
    this.playGeneration++;
    this.stopLoopVoices();
    this.stopResultVoices();
    if (!this.playing) return this.pausedMediaMs;
    const pos = this.clock.pause();
    this.pausedMediaMs = pos;
    this.playing = false;
    this.stopActiveBgmNodes();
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

    this.stopLoopVoices();
    this.stopResultVoices();
    if (!this.playing) {
      this.clock.seek(target);
      return;
    }

    this.stopActiveBgmNodes();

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

    this.startWithoutMusic(target);
  }

  setPlaybackRate(rate: number): void {
    const next = clamp(Number.isFinite(rate) ? rate : 1.0, MIN_RATE, MAX_RATE);
    if (next === this.playbackRate) return;

    this.playbackRate = next;
    this.clock.setPlaybackRate(next);

    if (this.playing) {
      if (this.schedulesPreview && !this.bufferSource) {
        this.seek(this.clock.getMediaMs());
      } else if (this.mediaEl && !this.bufferSource) {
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
      endMs <= Math.max(0, startMs) + 20
    ) {
      this.loopRange = null;
      if (this.bufferSource) {
        this.bufferSource.loop = false;
      }
      return;
    }

    this.loopRange = { startMs: Math.max(0, startMs), endMs };

    if (this.playing && this.bufferSource && this.bgmBuffer) {
      this.applyBufferLoop(this.bufferSource, this.bgmBuffer.duration);
    }
  }

  private applyBufferLoop(source: AudioBufferSourceNode, duration: number): void {
    const range = this.loopRange;
    if (!range) return;
    const start = Math.max(0, (range.startMs + this.musicOffsetMs) / 1000);
    const end = Math.min(duration, (range.endMs + this.musicOffsetMs) / 1000);
    source.loop = end > start + 0.02;
    if (source.loop) {
      source.loopStart = start;
      source.loopEnd = end;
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

  /** Only the chart viewer opts in. Human input and replays stay on the live judgement path. */
  setPreviewChart(chart: ChartData, options: PlayOptions): void {
    if (this.schedulesPreview) this.pause();
    this.preview = { sim: new SimulationEngine(chart, { mode: 'autoplay', playOptions: options }),
      options, origin: 0, frame: 0 };
  }

  setPreviewOptions(options: PlayOptions): void {
    if (this.preview) this.preview.options = options;
  }

  get schedulesPreview(): boolean {
    return this.previewTimer !== undefined;
  }

  private startWithoutMusic(targetMs: number): void {
    const ctx = this.ctx;
    if (this.preview && ctx?.state === 'running') this.startPreview(ctx, targetMs, ctx.currentTime + 0.01);
    else this.clock.startWallClock(targetMs);
  }

  private startPreview(ctx: AudioContext, targetMs: number, start: number): void {
    const preview = this.preview!;
    this.clock.startPreview(targetMs, ctx, start);
    preview.origin = start - targetMs / (1000 * this.playbackRate);
    preview.frame = Math.ceil(targetMs / (MS_PER_FRAME * PREVIEW_STEP)) * PREVIEW_STEP;
    preview.sim.seek(preview.frame - PREVIEW_STEP);
    // Keep sound preparation outside the render callback.
    this.schedulePreview();
    this.previewTimer = setInterval(() => this.schedulePreview(), 30);
  }

  private schedulePreview(): void {
    const preview = this.preview!, now = this.ctx!.currentTime;
    const seconds = MS_PER_FRAME / (1000 * this.playbackRate);
    // Keep the original BGM sample anchor. A stall beyond the window discards
    // missed attacks in one step instead of replaying the backlog on screen.
    const first = Math.ceil((now - preview.origin) / (seconds * PREVIEW_STEP)) * PREVIEW_STEP;
    if (preview.frame < first) {
      preview.sim.step(first - PREVIEW_STEP);
      preview.frame = first;
    }
    const last = (now + 0.12 - preview.origin) / seconds;
    try {
      for (; preview.frame <= last; preview.frame += PREVIEW_STEP) {
        const events = preview.sim.step(preview.frame).seEvents;
        if (!events.length) continue;
        this.previewTime = preview.origin + preview.frame * seconds;
        this.playSeEvents(events, preview.options);
      }
    } finally {
      this.previewTime = undefined;
    }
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
      // CueIds 50/59/60 also start cue 57. Long heads instead start 47/48.
      if ((events[i].kind === 'TAP' || events[i].kind === 'EXTAP') && !events[i].compoundHead &&
          this.seBank.getCueEntry('tapLoopAction')) this.queueSlot('tapLoopAction');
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
  playUiCue(slot: SeCueSlot, gain = 1): void {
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
    if (!source || this.disposed) return false;
    const generation = ++this.voiceGeneration;
    try {
      const ctx = this.ensureAudioContext();
      if (!ctx) return false;
      if (typeof ctx.resume === 'function' && (ctx.state as string) !== 'running' && (ctx.state as string) !== 'closed') {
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
          if (generation !== this.voiceGeneration) return false;
          this.voiceBufferCache.set(source, buffer);
        }
      }
      if (!buffer || generation !== this.voiceGeneration) return false;
      return this.startSystemVoice({ buffer }, clamp(volume, 0, 1.5), 0);
    } catch {
      return false;
    }
  }

  /**
   * Follow each loop owner independently. Older snapshots only expose activity flags.
   */
  updateLoopVoices(state: LoopVoiceState, options: PlayOptions): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.seBank.isReady()) return;
    if (this.masterSeVolume === 0) return;
    const holding = state.holdLoopActive || state.slideLoopActive;
    this.syncLoopVoices(
      this.holdVoices,
      state.holdLoopKeys ?? (holding ? HOLD_KEY_FALLBACK : NO_KEYS),
      options,
      state,
    );
    this.syncLoopVoices(this.airHoldVoices,
      state.airHoldLoopKeys ?? (state.airHoldLoopActive ? HOLD_KEY_FALLBACK : NO_KEYS),
      options, undefined, state.airHoldLoopLevels);
  }

  private syncLoopVoices(
    voices: SeVoice[],
    keys: ArrayLike<number>,
    options: PlayOptions,
    ground?: LoopVoiceState,
    levels = ground?.holdLoopLevels,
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
      const baseLevel = this.resolveCueLevel(slot, entry, options);
      const level = baseLevel * (levels?.[i] ?? 1);
      let v = 0;
      while (v < voices.length && voices[v].key !== key) v++;
      if (baseLevel <= 0) {
        if (v < voices.length) {
          this.releaseVoice(voices[v]);
          voices.splice(v, 1);
        }
        continue;
      }
      if (v === voices.length) {
        const delay = this.loopDelay(ground ? (slide ? 1 : 0) : 2);
        const voice = this.startVoice(entry, level, true, key, delay);
        if (voice) voices.push(voice);
      } else if (voices[v].level !== level) {
        voices[v].level = level;
        voices[v].gain.gain.setValueAtTime(level, this.ctx!.currentTime);
      }
    }
  }

  private loopDelay(index: number): number {
    // Seq command 94, 0x13799c3..0x1379a2a. The timeout measures starts,
    // including a silent AirHold owner, independently of chart playback speed.
    const nowUs = Math.round(this.ctx!.currentTime * 1_000_000);
    const track = nowUs - this.loopLastUs[index] > 30_000 ? 0 : (this.loopTrack[index] + 1) % 4;
    this.loopLastUs[index] = nowUs;
    this.loopTrack[index] = track;
    // Synth command 71 on tracks 1..3, 0x1359455 -> 0x1343ea9.
    return track === 0 ? 0 : (10 * track + 2 * Math.random() - 1) / 1000;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.clearBgm();
    this.preview = undefined;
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
    this.duckNode = null;
    this.sePool.length = 0;
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private configureAudioSession(): void {
    try {
      const nav = typeof navigator !== 'undefined'
        ? (navigator as Navigator & { audioSession?: { type?: string } })
        : undefined;
      if (nav?.audioSession && nav.audioSession.type !== 'playback' && nav.audioSession.type !== 'play-and-record') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Optional iOS 16.4+ WebAudio hardware mute-switch session override
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;
    this.configureAudioSession();
    const Ctor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
    if (!Ctor && !this.timeline) return null;

    const ctx = this.timeline?.context ?? new Ctor!({ latencyHint: 'interactive' });
    const bgmGain = ctx.createGain();
    bgmGain.gain.value = this.bgmVolume * PHONE_BUS_GAIN;
    bgmGain.connect(ctx.destination);

    const seGain = ctx.createGain();
    seGain.gain.value = this.masterSeVolume * PHONE_BUS_GAIN;
    seGain.connect(ctx.destination);
    this.duckNode = ctx.createGain();
    this.duckNode.connect(seGain);

    this.ctx = ctx;
    this.bgmGainNode = bgmGain;
    this.seGainNode = seGain;
    return ctx;
  }

  private startBufferSourcePlayback(ctx: AudioContext, targetMs: number): void {
    if (!this.bgmBuffer) {
      this.startWithoutMusic(targetMs);
      return;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.bgmBuffer;
    src.playbackRate.value = this.playbackRate;

    this.applyBufferLoop(src, this.bgmBuffer.duration);

    const clockStart = ctx.currentTime + (this.timeline ? 0 : 0.01);
    const position = (targetMs + this.musicOffsetMs) / 1000;
    const startWhen = clockStart + Math.max(0, -position) / this.playbackRate;
    const audioPosSec = Math.max(0, position);

    if (audioPosSec >= this.bgmBuffer.duration) {
      this.startWithoutMusic(targetMs);
      return;
    }

    const output = this.bgmGainNode ?? ctx.destination;
    if (audioPosSec === 0) {
      // Anchor the envelope to the first sample, independently of the PLL
      // origin, pre-roll and the user's volume automation.
      const attack = ctx.createGain();
      attack.gain.setValueAtTime(0, startWhen);
      attack.gain.linearRampToValueAtTime(1, startWhen + MUSIC_ATTACK_SEC);
      src.connect(attack);
      attack.connect(output);
    } else {
      src.connect(output);
    }
    src.start(startWhen, audioPosSec);
    this.bufferSource = src;
    if (this.preview) this.startPreview(ctx, targetMs, clockStart);
    else this.clock.startAudioContext(targetMs, ctx, clockStart);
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
        el.volume = clamp(this.bgmVolume * PHONE_BUS_GAIN, 0, 1);
      }
    } else if (!this.mediaElNode) {
      el.volume = clamp(this.bgmVolume * PHONE_BUS_GAIN, 0, 1);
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
    if (this.schedulesPreview) {
      clearInterval(this.previewTimer);
      this.previewTimer = undefined;
      for (const voice of this.sePool) {
        if (voice.preview && voice.endAt > this.ctx!.currentTime) this.releaseVoice(voice);
      }
      this.cueVoices.clear();
    }
    if (this.bufferSource) {
      try {
        if (this.timeline) {
          // The mix is rendered later and still needs the part that came before.
          this.bufferSource.stop(this.timeline.currentTime);
        } else {
          this.bufferSource.stop();
          this.bufferSource.disconnect();
        }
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
    if (slot === 'resultFullCombo' || slot === 'resultAllJustice') {
      this.startSystemVoice(entry, level, delaySec);
      return;
    }
    const group = voiceGroup(slot);
    // Cue 102 has no CueLimit or limited category. Channel 17 resets
    // controls, then starts another playback (0xb411da..0xb41202).
    if (slot === 'count') {
      this.startVoice(entry, level, false, -1, delaySec);
      return;
    }
    const previous = this.cueVoices.get(group);
    const voice = this.startVoice(entry, level, false, -1, delaySec);
    if (!voice) return;
    if (previous) this.releaseVoice(previous, this.previewTime);
    this.cueVoices.set(group, voice);
  }

  private holdDuck(now: number): void {
    const gain = this.duckNode?.gain;
    if (!gain) return;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else {
      const current = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(current, now);
    }
  }

  private startSystemVoice(entry: SeCueBufferEntry, level: number, delaySec: number): boolean {
    // Voice_System admits one cue, including the Studio preview.
    const voice = this.startVoice(entry, level, false, -1, delaySec, true);
    if (!voice) return false;
    ++this.voiceGeneration; // A result cue supersedes any preview still decoding.
    if (this.systemVoice) this.releaseVoice(this.systemVoice);
    this.systemVoice = voice;
    const gain = this.duckNode?.gain;
    if (gain) {
      const now = this.ctx!.currentTime;
      const start = now + delaySec;
      const end = start + entry.buffer.duration;
      this.holdDuck(now);
      if (delaySec > 0) {
        gain.linearRampToValueAtTime(1, Math.min(start, now + VOICE_DUCK_SEC));
        gain.setValueAtTime(1, start);
      }
      gain.linearRampToValueAtTime(VOICE_DUCK_GAIN, Math.min(start + VOICE_DUCK_SEC, end));
      gain.setValueAtTime(VOICE_DUCK_GAIN, end);
      gain.linearRampToValueAtTime(1, end + VOICE_DUCK_SEC);
    }
    voice.source.onended = () => {
      if (this.systemVoice === voice) this.systemVoice = null;
    };
    return true;
  }

  private stopResultVoices(): void {
    ++this.voiceGeneration;
    if (!this.systemVoice || !this.ctx) return;
    this.releaseVoice(this.systemVoice);
    this.systemVoice = null;
    const now = this.ctx.currentTime;
    this.holdDuck(now);
    this.duckNode?.gain.linearRampToValueAtTime(1, now + VOICE_DUCK_SEC);
  }

  private startVoice(
    entry: SeCueBufferEntry,
    level: number,
    loop: boolean,
    key: number,
    delaySec: number,
    systemVoice = false,
  ): SeVoice | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return null;
    const time = ctx.currentTime;
    const pool = this.sePool;
    let live = 0;
    let used = 0;
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (v.endAt <= time || !v.tracks) continue;
      pool[live++] = v;
      used += v.tracks;
    }
    pool.length = live;
    // 0xa9ac22, 0x12608ab..bc: check usage before Start, leaving one spare.
    // A rejected request must not release the current owner of its cue.
    const capacity = 153;
    if (used >= capacity - 1) return null;
    const tracks = entry.tracks ?? 1;
    const now = this.previewTime ?? time + delaySec;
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
    // A pending loop may change gain or be released before its delayed onset.
    gain.gain.setValueAtTime(level, loop ? ctx.currentTime : now);
    const bus = systemVoice ? this.seGainNode : this.duckNode ?? this.seGainNode;
    source.connect(gain).connect(bus ?? ctx.destination);
    source.start(now);
    // A multi-track start may still exhaust the pool. Ordinary SE share
    // priority. Reclaim oldest first (1376e4d..1376ef5, equal-priority mode).
    // A baked mix can stop only when its last represented track is stolen.
    let excess = used + tracks - capacity;
    for (let i = 0; excess > 0 && i < live; i++) {
      const old = pool[i];
      const take = Math.min(old.tracks, excess);
      old.tracks -= take;
      excess -= take;
      if (!old.tracks) old.source.stop(time);
    }
    const voice = { key, source, gain, level, startAt: now, releaseSec: entry.releaseSec ?? DEFAULT_RELEASE_SEC,
      tracks, preview: this.previewTime !== undefined, endAt: loop ? Infinity : now + entry.buffer.duration };
    pool.push(voice);
    return voice;
  }

  private releaseVoice(voice: SeVoice, at?: number): void {
    if (!this.ctx || !voice.tracks) return;
    const now = at ?? this.ctx.currentTime;
    if (voice.endAt <= now) return;
    // A release envelope belongs only to a voice that has actually started.
    const pending = now < voice.startAt;
    voice.endAt = Math.min(voice.endAt, pending ? now : now + voice.releaseSec);
    if (!pending) {
      voice.gain.gain.setValueAtTime(voice.level, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + voice.releaseSec);
    }
    try {
      voice.source.stop(pending ? now : now + voice.releaseSec);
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
