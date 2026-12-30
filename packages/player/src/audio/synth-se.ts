import { type PlayOptions, SE_VOLUME_GAIN, TAP_VOLUME_GAIN } from '@muniplay/core';

export type SePresetId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';

export type SeCueSlot =
  // Core slots
  | 'tap'
  | 'extap'
  | 'flick'
  | 'holdLoop'
  | 'slideLoop'
  | 'airUp'
  | 'airDown'
  | 'airAction'
  | 'guideBar'
  | 'guideBeat'
  | 'error'
  // Extended arcade slots (cleanly fall back to core slots when omitted by custom packs)
  | 'airHoldIn'
  | 'airHoldLoop'
  | 'airCrush'
  | 'flickAttack'
  | 'flickJustice'
  | 'count'
  | 'holdHit'
  | 'slideHit'
  | 'holdAttack'
  | 'slideAttack'
  | 'damageHit'
  | 'tapJustice'
  | 'tapAttack'
  | 'tapLoopAction'
  | 'resultFullCombo'
  | 'resultAllJustice'
  // Opening / skill / result UI cues (extracted from chu.acb; fall back silently when absent)
  | 'skillStart'
  | 'skillStartDanger'
  | 'skillStartDefence'
  | 'skillStartSupport'
  | 'trackSkip'
  | 'skillIn'
  | 'skillAfter'
  | 'resultSuccess'
  | 'skillAction'
  | 'skillActionDanger'
  | 'skillPenalty'
  | 'resultFailed'
  | 'resultScore'
  | 'resultRank'
  | 'resultRating'
  | 'transition';

export interface SePresetMetadata {
  readonly id: SePresetId;
  readonly name: string;
  readonly description: string;
}

/**
 * 10 SE presets (`A..J`) aligned with CHUNITHM `chu_acf.h` `Options_Tap_Inst`.
 */
export const SE_PRESETS: readonly SePresetMetadata[] = Object.freeze([
  { id: 'A', name: 'Arcade Default', description: 'Punchy metallic-crystal CHUNITHM arcade JCR tap' },
  { id: 'B', name: 'Clap', description: 'Crisp multi-transient stereo handclap strike' },
  { id: 'C', name: 'Pop', description: 'Snappy bubbly synth-pop percussive chirp' },
  { id: 'D', name: 'Woodblock', description: 'Dry resonant wooden marimba/woodblock knock' },
  { id: 'E', name: 'Bell', description: 'Bright inharmonic metallic bell chime cluster' },
  { id: 'F', name: 'Kick', description: 'Tight punchy low-end sub-kick with click transient' },
  { id: 'G', name: 'Slap', description: 'Sharp percussive whip-slap microswitch snap' },
  { id: 'H', name: 'Taiko', description: 'Resonant Japanese taiko drum strike' },
  { id: 'I', name: 'maimai', description: 'Bright arcade button-click and tambourine shimmer' },
  { id: 'J', name: 'Ongeki', description: 'Crisp glassy crystalline arcade lever/button tap' },
]);

export type SeCueRawSource = AudioBuffer | ArrayBuffer | string;

export interface SeSampleTrim {
  /** Original PCM frames per channel, measured at sourceSampleRate. */
  originalSampleCount?: number;
  sourceSampleRate?: number;
  /** Leading MP3 padding, including decoder latency, in source frames. */
  encoderDelaySamples?: number;
  /** End padding left by an MP3 decoder that does not trim. */
  encoderPaddingSamples?: number;
  /** PCM frames added on each side of a loop before encoding. */
  loopPaddingSamples?: number;
}

export interface StructuredSeCueSource extends SeSampleTrim {
  source: SeCueRawSource;
  loopStartSec?: number;
  loopEndSec?: number;
  /** Amplitude relative to the song at equal volume settings (default: procedural cue scale). */
  gain?: number;
  /** Linear fade applied when the voice is stopped or retriggered. */
  releaseSec?: number;
}

export type SeCueSourceEntry = SeCueRawSource | StructuredSeCueSource;

export type CustomSePackSource = Partial<Record<SeCueSlot, SeCueSourceEntry>>;

/** Per tap-timbre cue overrides (`tap`, `tapJustice`, `tapAttack`) of a custom pack. */
export type CustomSePresetSources = Partial<Record<SePresetId, CustomSePackSource>>;

export interface SeCueBufferEntry {
  readonly buffer: AudioBuffer;
  /** Simultaneous wave tracks represented by an extracted cue. */
  readonly tracks?: number;
  readonly loopStartSec?: number;
  readonly loopEndSec?: number;
  readonly gain?: number;
  readonly releaseSec?: number;
}

/** Fallback mapping when an extended arcade cue slot is absent from a custom SE pack. */
export const CUE_SLOT_FALLBACK: Readonly<Partial<Record<SeCueSlot, SeCueSlot>>> = Object.freeze({
  airHoldIn: 'airUp',
  airHoldLoop: 'holdLoop',
  airCrush: 'airAction',
  flickAttack: 'flick',
  flickJustice: 'flick',
  count: 'guideBar',
  holdHit: 'tap',
  slideHit: 'tap',
  holdAttack: 'holdHit',
  slideAttack: 'slideHit',
  damageHit: 'error',
  tapJustice: 'tap',
  tapAttack: 'tap',
});

interface PresetRecipe {
  readonly style: 'default' | 'clap' | 'pop' | 'woodblock' | 'bell' | 'kick' | 'slap' | 'taiko' | 'maimai' | 'ongeki';
  readonly baseFreq: number;
  readonly overtoneRatio: number;
  readonly thirdRatio: number;
  readonly pitchDropRatio: number;
  readonly decayMs: number;
  readonly noiseMix: number;
  readonly bpFreq: number;
  readonly bpQ: number;
  readonly waveform: OscillatorType;
}

const PRESET_RECIPES: Readonly<Record<SePresetId, PresetRecipe>> = Object.freeze({
  // A: Arcade Default (punchy metallic-crystal JCR tap)
  A: {
    style: 'default',
    baseFreq: 1760,
    overtoneRatio: 2.52,
    thirdRatio: 4.12,
    pitchDropRatio: 0.68,
    decayMs: 46,
    noiseMix: 0.42,
    bpFreq: 4600,
    bpQ: 2.0,
    waveform: 'triangle',
  },
  // B: Clap (multi-burst stereo handclap)
  B: {
    style: 'clap',
    baseFreq: 1180,
    overtoneRatio: 1.92,
    thirdRatio: 3.15,
    pitchDropRatio: 0.75,
    decayMs: 72,
    noiseMix: 0.85,
    bpFreq: 2100,
    bpQ: 1.35,
    waveform: 'triangle',
  },
  // C: Pop (snappy upward-tilted bubbly pop)
  C: {
    style: 'pop',
    baseFreq: 680,
    overtoneRatio: 1.5,
    thirdRatio: 2.0,
    pitchDropRatio: 1.72,
    decayMs: 52,
    noiseMix: 0.14,
    bpFreq: 2400,
    bpQ: 2.4,
    waveform: 'sine',
  },
  // D: Woodblock (dry resonant hollow woodblock)
  D: {
    style: 'woodblock',
    baseFreq: 815,
    overtoneRatio: 1.49,
    thirdRatio: 2.86,
    pitchDropRatio: 0.91,
    decayMs: 48,
    noiseMix: 0.16,
    bpFreq: 1850,
    bpQ: 4.5,
    waveform: 'sine',
  },
  // E: Bell (inharmonic metallic bell partial cluster)
  E: {
    style: 'bell',
    baseFreq: 1568,
    overtoneRatio: 2.41,
    thirdRatio: 3.92,
    pitchDropRatio: 0.995,
    decayMs: 118,
    noiseMix: 0.08,
    bpFreq: 5200,
    bpQ: 3.2,
    waveform: 'sine',
  },
  // F: Kick (punchy low-end sub thump + click transient)
  F: {
    style: 'kick',
    baseFreq: 185,
    overtoneRatio: 2.2,
    thirdRatio: 8.5,
    pitchDropRatio: 0.28,
    decayMs: 85,
    noiseMix: 0.26,
    bpFreq: 2800,
    bpQ: 1.6,
    waveform: 'sine',
  },
  // G: Slap (sharp whip-slap percussive snap)
  G: {
    style: 'slap',
    baseFreq: 1240,
    overtoneRatio: 1.88,
    thirdRatio: 3.65,
    pitchDropRatio: 0.36,
    decayMs: 38,
    noiseMix: 0.68,
    bpFreq: 3600,
    bpQ: 1.45,
    waveform: 'square',
  },
  // H: Taiko (resonant Japanese taiko drum)
  H: {
    style: 'taiko',
    baseFreq: 265,
    overtoneRatio: 1.58,
    thirdRatio: 2.42,
    pitchDropRatio: 0.56,
    decayMs: 92,
    noiseMix: 0.32,
    bpFreq: 1450,
    bpQ: 1.8,
    waveform: 'triangle',
  },
  // I: maimai (bright arcade button click + tambourine shimmer)
  I: {
    style: 'maimai',
    baseFreq: 2180,
    overtoneRatio: 1.98,
    thirdRatio: 3.45,
    pitchDropRatio: 0.62,
    decayMs: 56,
    noiseMix: 0.58,
    bpFreq: 6200,
    bpQ: 2.2,
    waveform: 'triangle',
  },
  // J: Ongeki (crisp glassy crystalline tap)
  J: {
    style: 'ongeki',
    baseFreq: 2093,
    overtoneRatio: 2.0,
    thirdRatio: 3.01,
    pitchDropRatio: 0.94,
    decayMs: 82,
    noiseMix: 0.22,
    bpFreq: 5600,
    bpQ: 3.0,
    waveform: 'sine',
  },
});

function isAudioBufferLike(val: unknown): val is AudioBuffer {
  if (typeof AudioBuffer !== 'undefined' && val instanceof AudioBuffer) {
    return true;
  }
  return (
    typeof val === 'object' &&
    val !== null &&
    'duration' in val &&
    'length' in val &&
    'sampleRate' in val &&
    'numberOfChannels' in val &&
    typeof (val as AudioBuffer).getChannelData === 'function'
  );
}

function isStructuredSeCueSource(val: SeCueSourceEntry): val is StructuredSeCueSource {
  return (
    typeof val === 'object' &&
    val !== null &&
    'source' in val &&
    !(val instanceof ArrayBuffer) &&
    !isAudioBufferLike(val)
  );
}

// The SDHD pack bakes cue 47 using WaveformTable[46]. Cue 57 has the same
// filter and sends. Exchange the baked AISAC 1 for AISAC 10 before playback.
function tapLoopAction(ctx: BaseAudioContext, hold: AudioBuffer, gain: number): SeCueBufferEntry {
  const rate = hold.sampleRate;
  const frames = Math.min(hold.length, Math.ceil(0.55 * rate));
  const buffer = ctx.createBuffer(hold.numberOfChannels, frames, rate);
  const times = [0, 33, 57, 83, 101];
  const levels = [0.13, 0.14, 0.28, 0.51, 1];
  for (let ch = 0; ch < hold.numberOfChannels; ch++) {
    const input = hold.getChannelData(ch);
    const output = buffer.getChannelData(ch);
    let k = 1;
    for (let i = 0; i < frames; i++) {
      const ms = i * 1000 / rate;
      while (k < times.length && ms >= times[k]) k++;
      const baked = k === times.length ? 1 : levels[k - 1] +
        (levels[k] - levels[k - 1]) * (ms - times[k - 1]) / (times[k] - times[k - 1]);
      // Graph 11 curve 1, then ActionTrack stop at 50 ms and EG 40 curve 2.
      const attack = 0.05 + 0.95 * Math.min(ms / 100, 1) ** 2;
      const release = Math.min(1, (550 - ms) / 500) ** 2;
      output[i] = input[i] * attack * release / baked;
    }
  }
  return { buffer, gain: gain * (30 / 90), releaseSec: 0.5 };
}

// chu.acb parallel sequences. A selector (Tap A..J) and a Type 6
// sequence (Hold/Slide/Air loops) each start only one waveform.
export function cueTracks(raw: SeCueRawSource): number {
  if (typeof raw !== 'string') return 1;
  switch (raw.split(/[?#]/, 1)[0].split('/').pop()) {
    case 'se_air_cut_up.audio.json': // 58, tracks 92..94
    case 'se_touch_answer.audio.json': return 3; // 44, tracks 44..46
    case 'se_touch_hold_jcritical.audio.json':
    case 'se_touch_slide_jcritical.audio.json':
    case 'se_air_cut_break.audio.json': return 2; // 578, tracks 537..538
    case 'se_skill_action_danger.audio.json': return 5; // 482
    default: return 1;
  }
}

function trimDecodedCue(ctx: BaseAudioContext, buffer: AudioBuffer, cue: SeSampleTrim): AudioBuffer {
  const { originalSampleCount = 0, sourceSampleRate = 0, encoderDelaySamples = 0,
    encoderPaddingSamples = 0, loopPaddingSamples = 0 } = cue;
  if (!Number.isSafeInteger(originalSampleCount) || originalSampleCount <= 0 ||
      !Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0) return buffer;

  const ratio = buffer.sampleRate / sourceSampleRate;
  const frames = Math.round(originalSampleCount * ratio);
  if (buffer.length <= frames) return buffer;

  const loopPad = Math.round(loopPaddingSamples * ratio);
  // Decoders cut both ends, the start alone, or nothing. The closest expected length tells which,
  // however the browser rounded while resampling.
  const whole = originalSampleCount + 2 * loopPaddingSamples;
  const miss = (padding: number) => Math.abs(buffer.length - (whole + padding) * ratio);
  const cut = Math.min(miss(0), miss(encoderPaddingSamples));
  const kept = Math.min(miss(encoderDelaySamples + encoderPaddingSamples), miss(encoderDelaySamples));
  const start = loopPad + (kept < cut ? Math.round(encoderDelaySamples * ratio) : 0);
  if (!Number.isSafeInteger(start) || start < 0 || frames < 1 || start + frames > buffer.length) return buffer;

  const trimmed = ctx.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    trimmed.getChannelData(ch).set(buffer.getChannelData(ch).subarray(start, start + frames));
  }
  return trimmed;
}

async function decodeSePack(
  pack: CustomSePackSource,
  ctx?: BaseAudioContext | null,
): Promise<Map<SeCueSlot, SeCueBufferEntry>> {
  const loaded = new Map<SeCueSlot, SeCueBufferEntry>();
  // Several slots can share one file (e.g. both guide tones).
  const urlBuffers = new Map<string, Promise<AudioBuffer>>();
  const fetchBuffer = async (slot: SeCueSlot, url: string): Promise<AudioBuffer> => {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch custom SE "${slot}" from ${url}: ${resp.status}`);
    }
    return ctx!.decodeAudioData(await resp.arrayBuffer());
  };

  await Promise.all(
    (Object.keys(pack) as SeCueSlot[]).map(async (slot) => {
      const entry = pack[slot];
      if (!entry) return;
      const cue: StructuredSeCueSource = isStructuredSeCueSource(entry) ? entry : { source: entry };
      const raw = cue.source;

      let buffer: AudioBuffer;
      if (isAudioBufferLike(raw)) {
        buffer = raw;
      } else if (!ctx) {
        return;
      } else if (raw instanceof ArrayBuffer) {
        buffer = await ctx.decodeAudioData(raw.slice(0));
      } else {
        if (typeof fetch !== 'function') return;
        let pending = urlBuffers.get(raw);
        if (!pending) {
          pending = fetchBuffer(slot, raw);
          urlBuffers.set(raw, pending);
        }
        buffer = await pending;
      }
      if (ctx) buffer = trimDecodedCue(ctx, buffer, cue);
      if (slot === 'holdLoop' && !pack.tapLoopAction && ctx && cue.gain !== undefined &&
          typeof raw === 'string' && /(?:^|\/)se_touch_hold_loop\.audio\.json(?:[?#]|$)/.test(raw)) {
        loaded.set('tapLoopAction', tapLoopAction(ctx, buffer, cue.gain));
      }
      loaded.set(slot, {
        buffer,
        tracks: cueTracks(raw),
        loopStartSec: cue.loopStartSec,
        loopEndSec: cue.loopEndSec,
        gain: cue.gain,
        releaseSec: cue.releaseSec,
      });
    }),
  );
  return loaded;
}

/** Deterministic LCG PRNG for reproducible zero-copyright noise bursts. */
function makeNoiseBuffer(
  ctx: BaseAudioContext,
  sampleRate: number,
  durationSec: number,
  seed: number,
): AudioBuffer {
  const frames = Math.max(1, Math.ceil(sampleRate * durationSec));
  const buf = ctx.createBuffer(1, frames, sampleRate);
  const data = buf.getChannelData(0);
  let state = seed >>> 0;
  for (let i = 0; i < frames; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = state / 0x80000000 - 1.0;
  }
  return buf;
}

/** Amplitude for an SE volume option step `0..10`. */
export function resolveSeVolumeGain(step: number): number {
  const idx = Math.max(0, Math.min(SE_VOLUME_GAIN.length - 1, Math.round(step)));
  return SE_VOLUME_GAIN[idx] ?? 0;
}

/** Gain of the volume option that owns `slot` (`VolumeOptions_*` categories of `chu.acf`). */
export function getCueOptionGain(slot: SeCueSlot, options: PlayOptions): number {
  switch (slot) {
    case 'guideBar':
    case 'guideBeat':
      return resolveSeVolumeGain(options.guideSeVolume);
    case 'extap':
      return resolveSeVolumeGain(options.exTapSeVolume);
    case 'tapLoopAction':
    case 'holdLoop':
    case 'slideLoop':
    case 'holdHit':
    case 'slideHit':
    case 'holdAttack':
    case 'slideAttack':
      return resolveSeVolumeGain(options.slideHoldSeVolume);
    case 'airUp':
    case 'airDown':
    case 'airAction':
    case 'airHoldIn':
    case 'airHoldLoop':
    case 'airCrush':
      return resolveSeVolumeGain(options.airSeVolume);
    case 'skillAction':
    case 'skillActionDanger':
      return resolveSeVolumeGain(options.skillSeVolume ?? 5);
    case 'flick':
    case 'flickJustice':
    case 'flickAttack':
      return resolveSeVolumeGain(options.flickSeVolume);
    case 'tap':
    case 'tapJustice':
    case 'tapAttack':
    case 'damageHit':
    case 'error':
      return TAP_VOLUME_GAIN[Math.max(0, Math.min(10, Math.round(options.tapSeVolume)))] ?? 0;
    default:
      return 1;
  }
}

/** Overall level of the procedural cues, close to the extracted arcade cues. */
const SYNTH_LEVEL = 0.45;

/**
 * Resolves the effective gain of a procedural cue from `PlayOptions`.
 */
export function getCueGainFromOptions(
  slot: SeCueSlot,
  options: PlayOptions,
  masterSeGain = 1.0,
): number {
  let cueScale = 1.0;
  switch (slot) {
    case 'extap':
      cueScale = 1.15;
      break;
    case 'tapJustice':
      cueScale = 0.9;
      break;
    case 'tapAttack':
      cueScale = 0.8;
      break;
    case 'holdHit':
    case 'slideHit':
    case 'holdAttack':
    case 'slideAttack':
      cueScale = 0.78;
      break;
    case 'holdLoop':
      cueScale = 0.45;
      break;
    case 'slideLoop':
      cueScale = 0.5;
      break;
    case 'airHoldLoop':
      cueScale = 0.48;
      break;
    case 'guideBeat':
      cueScale = 0.78;
      break;
    case 'damageHit':
      cueScale = 0.95;
      break;
    case 'error':
      cueScale = 0.85;
      break;
    case 'resultAllJustice':
      cueScale = 1.05;
      break;
    case 'resultFullCombo':
      cueScale = 1.0;
      break;
    default:
      cueScale = 1.0;
  }

  return getCueOptionGain(slot, options) * cueScale * SYNTH_LEVEL * masterSeGain;
}

/**
 * Zero-copyright procedural WebAudio SE synthesizer bank (v2) with 10 distinct presets (`A..J`)
 * aligned with CHUNITHM `Options_Tap_Inst`, rendered via `OfflineAudioContext`, plus structured
 * custom SE pack override support with CRI-style loop points (`loopStartSec` / `loopEndSec`).
 */
export class SynthSeBank {
  private readonly sampleRate: number;
  private preset: SePresetId = 'A';
  private readonly buffers = new Map<SeCueSlot, SeCueBufferEntry>();
  private readonly customOverrides = new Map<SeCueSlot, SeCueBufferEntry>();
  private presetSources: CustomSePresetSources = {};
  private presetOverrides: ReadonlyMap<SeCueSlot, SeCueBufferEntry> | null = null;
  private ready = false;

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
  }

  getPreset(): SePresetId {
    return this.preset;
  }

  isReady(): boolean {
    return this.ready;
  }

  /**
   * Renders all 19 SE cue slots for the chosen preset (`A..J`) via `OfflineAudioContext`.
   */
  async buildPreset(preset: SePresetId = this.preset): Promise<void> {
    this.preset = preset in PRESET_RECIPES ? preset : 'A';
    const recipe = PRESET_RECIPES[this.preset];

    if (typeof OfflineAudioContext === 'undefined') {
      // Headless / jsdom fallback: mark ready with empty buffer map
      this.buffers.clear();
      this.ready = true;
      return;
    }

    const entries: Array<[SeCueSlot, Promise<AudioBuffer>]> = [
      ['tap', this.synthTapVariant(recipe, 'jcr')],
      ['tapJustice', this.synthTapVariant(recipe, 'justice')],
      ['tapAttack', this.synthTapVariant(recipe, 'attack')],
      ['extap', this.synthExTap(recipe)],
      ['flick', this.synthFlick(recipe)],
      ['holdHit', this.synthKeepHit(recipe, false)],
      ['slideHit', this.synthKeepHit(recipe, true)],
      ['holdLoop', this.synthHoldLoop(recipe)],
      ['slideLoop', this.synthSlideLoop(recipe)],
      ['airHoldLoop', this.synthAirHoldLoop(recipe)],
      ['airUp', this.synthAirSweep(true)],
      ['airDown', this.synthAirSweep(false)],
      ['airAction', this.synthAirAction(recipe)],
      ['guideBar', this.synthGuide(true)],
      ['guideBeat', this.synthGuide(false)],
      ['damageHit', this.synthDamageHit()],
      ['error', this.synthError()],
      ['resultFullCombo', this.synthResultFanfare(false)],
      ['resultAllJustice', this.synthResultFanfare(true)],
    ];

    const resolved = await Promise.all(
      entries.map(async ([slot, p]) => [slot, await p] as const),
    );

    this.buffers.clear();
    for (const [slot, buf] of resolved) {
      this.buffers.set(slot, { buffer: buf });
    }
    this.ready = true;
  }

  /**
   * Loads custom SE buffers (plain `AudioBuffer | ArrayBuffer | string` or structured
   * `{ source, loopStartSec?, loopEndSec? }`) overriding specific cue slots while keeping
   * clean fallback to core custom slots or synthesized defaults for omitted slots.
   */
  async loadCustomSePack(
    pack: CustomSePackSource,
    ctx?: BaseAudioContext | null,
  ): Promise<void> {
    const loaded = await decodeSePack(pack, ctx);
    if (loaded.has('holdLoop')) this.customOverrides.delete('tapLoopAction');
    for (const [slot, entry] of loaded) this.customOverrides.set(slot, entry);
    if (loaded.size > 0) this.ready = true;
  }

  /** Registers the tap timbres of a pack; only the active one is decoded. */
  async setPresetSources(
    sources: CustomSePresetSources,
    ctx?: BaseAudioContext | null,
  ): Promise<void> {
    this.presetSources = sources;
    await this.loadPresetOverrides(ctx);
  }

  /** Decodes the extracted tap timbre for the active preset, if the pack has one. */
  async loadPresetOverrides(ctx?: BaseAudioContext | null): Promise<void> {
    const preset = this.preset;
    const source = this.presetSources[preset];
    const loaded = source ? await decodeSePack(source, ctx) : null;
    if (preset === this.preset) this.presetOverrides = loaded;
  }

  clearCustomSePack(): void {
    this.customOverrides.clear();
    this.presetSources = {};
    this.presetOverrides = null;
  }

  /**
   * Resolves a cue slot to its `SeCueBufferEntry` (buffer + optional CRI loop points).
   * Priority:
   * 1. Exact custom override for `slot`
   * 2. Custom override for core fallback slot (when a custom pack omits an extended slot)
   * 3. Synthesized buffer for `slot`
   * 4. Synthesized buffer for core fallback slot
   */
  getCueEntry(slot: SeCueSlot): SeCueBufferEntry | null {
    const exactCustom = this.presetOverrides?.get(slot) ?? this.customOverrides.get(slot);
    if (exactCustom) return exactCustom;

    const fallback = CUE_SLOT_FALLBACK[slot];
    if (fallback) {
      const fallbackCustom =
        this.presetOverrides?.get(fallback) ?? this.customOverrides.get(fallback);
      if (fallbackCustom) return fallbackCustom;
    }

    const exactSynth = this.buffers.get(slot);
    if (exactSynth) return exactSynth;

    if (fallback) {
      const fallbackSynth = this.buffers.get(fallback);
      if (fallbackSynth) return fallbackSynth;
    }

    return null;
  }

  getBuffer(slot: SeCueSlot): AudioBuffer | null {
    return this.getCueEntry(slot)?.buffer ?? null;
  }

  // ---------------------------------------------------------------------------
  // OfflineAudioContext Procedural Cue Synthesizers (v2)
  // ---------------------------------------------------------------------------

  private createOffline(durationSec: number): OfflineAudioContext {
    const frames = Math.max(128, Math.ceil(this.sampleRate * durationSec));
    return new OfflineAudioContext(2, frames, this.sampleRate);
  }

  private async synthTapVariant(
    r: PresetRecipe,
    tier: 'jcr' | 'justice' | 'attack',
  ): Promise<AudioBuffer> {
    const pitchMult = tier === 'jcr' ? 1.0 : tier === 'justice' ? 0.88 : 0.68;
    const decayMult = tier === 'jcr' ? 1.0 : tier === 'justice' ? 0.9 : 0.72;
    const dur = Math.max(0.085, (r.decayMs * decayMult * 2.3) / 1000);
    const ctx = this.createOffline(dur);
    const decaySec = (r.decayMs * decayMult) / 1000;

    // Optional output tone shaper for JUSTICE / ATTACK distinction
    let masterDest: AudioNode = ctx.destination;
    if (tier === 'attack') {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1750, 0);
      lp.connect(ctx.destination);
      masterDest = lp;
    } else if (tier === 'justice') {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(4800, 0);
      lp.connect(ctx.destination);
      masterDest = lp;
    }

    // Fundamental + pitch envelope
    const f0 = Math.max(45, r.baseFreq * pitchMult);
    const osc1 = ctx.createOscillator();
    osc1.type = r.waveform;
    osc1.frequency.setValueAtTime(f0, 0);
    osc1.frequency.exponentialRampToValueAtTime(
      Math.max(38, f0 * r.pitchDropRatio),
      decaySec,
    );

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, 0);
    g1.gain.linearRampToValueAtTime(r.style === 'kick' ? 0.78 : 0.62, 0.001);
    g1.gain.exponentialRampToValueAtTime(0.0001, decaySec);
    osc1.connect(g1).connect(masterDest);
    osc1.start(0);
    osc1.stop(dur);

    // Second crystalline harmonic partial
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(Math.min(15000, f0 * r.overtoneRatio), 0);
    osc2.frequency.exponentialRampToValueAtTime(
      Math.max(60, f0 * r.overtoneRatio * (0.65 + 0.35 * r.pitchDropRatio)),
      decaySec * 0.72,
    );
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, 0);
    g2.gain.linearRampToValueAtTime(tier === 'attack' ? 0.16 : 0.34, 0.0007);
    g2.gain.exponentialRampToValueAtTime(0.0001, decaySec * 0.65);
    osc2.connect(g2).connect(masterDest);
    osc2.start(0);
    osc2.stop(dur);

    // Metallic-crystal upper partial (brighter on JCR, subtle on JUSTICE)
    if (tier !== 'attack') {
      const osc3 = ctx.createOscillator();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(Math.min(16500, f0 * r.thirdRatio), 0);
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.0001, 0);
      g3.gain.linearRampToValueAtTime(tier === 'jcr' ? 0.22 : 0.1, 0.0005);
      g3.gain.exponentialRampToValueAtTime(0.0001, decaySec * 0.45);
      osc3.connect(g3).connect(masterDest);
      osc3.start(0);
      osc3.stop(dur);
    }

    // Style-specific transient shaping
    if (r.style === 'clap') {
      // 3 staggered micro-bursts for crisp arcade handclap
      const offsets = [0, 0.007, 0.015];
      for (let i = 0; i < offsets.length; i++) {
        const t0 = offsets[i];
        const noise = ctx.createBufferSource();
        noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.05, 0x10203040 + i * 97);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(r.bpFreq * (0.92 + i * 0.12), t0);
        bp.Q.setValueAtTime(r.bpQ, t0);
        const gn = ctx.createGain();
        const peak = (i === 2 ? 0.62 : 0.42) * (tier === 'attack' ? 0.6 : 1.0);
        gn.gain.setValueAtTime(0.0001, t0);
        gn.gain.linearRampToValueAtTime(peak, t0 + 0.001);
        gn.gain.exponentialRampToValueAtTime(0.0001, t0 + (i === 2 ? 0.048 : 0.012));
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime((i - 1) * 0.22, t0);
        noise.connect(bp).connect(gn).connect(pan).connect(masterDest);
        noise.start(t0);
      }
    } else if (r.noiseMix > 0) {
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.045, 0x12345678);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(r.bpFreq * (tier === 'jcr' ? 1.0 : 0.8), 0);
      bp.Q.setValueAtTime(r.bpQ, 0);
      const gn = ctx.createGain();
      const nGain = r.noiseMix * (tier === 'jcr' ? 0.68 : tier === 'justice' ? 0.48 : 0.3);
      gn.gain.setValueAtTime(0.0001, 0);
      gn.gain.linearRampToValueAtTime(nGain, 0.0006);
      gn.gain.exponentialRampToValueAtTime(0.0001, Math.min(0.036, decaySec * 0.55));
      noise.connect(bp).connect(gn).connect(masterDest);
      noise.start(0);
    }

    // Extra crisp crystal ping for Arcade Default / maimai / Ongeki JCR
    if (
      tier === 'jcr' &&
      (r.style === 'default' || r.style === 'maimai' || r.style === 'ongeki')
    ) {
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(r.style === 'maimai' ? 4978 : 3520, 0);
      const gp = ctx.createGain();
      gp.gain.setValueAtTime(0.0001, 0);
      gp.gain.linearRampToValueAtTime(0.18, 0.0006);
      gp.gain.exponentialRampToValueAtTime(0.0001, 0.034);
      ping.connect(gp).connect(masterDest);
      ping.start(0);
      ping.stop(dur);
    }

    return ctx.startRendering();
  }

  /** Layered rich multi-harmonic stereo shimmer for Golden ExTap notes. */
  private async synthExTap(r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.28;
    const ctx = this.createOffline(dur);

    // Punchy preset-aligned core transient
    const core = ctx.createOscillator();
    core.type = r.waveform;
    core.frequency.setValueAtTime(Math.max(220, r.baseFreq * 1.06), 0);
    core.frequency.exponentialRampToValueAtTime(Math.max(85, r.baseFreq * 0.58), 0.065);
    const gc = ctx.createGain();
    gc.gain.setValueAtTime(0.0001, 0);
    gc.gain.linearRampToValueAtTime(0.56, 0.001);
    gc.gain.exponentialRampToValueAtTime(0.0001, 0.08);
    core.connect(gc).connect(ctx.destination);
    core.start(0);
    core.stop(dur);

    // Rich golden major-9th stereo crystalline shimmer chord
    const freqs = [1046.5, 1318.51, 1567.98, 2093.0, 2349.32, 3135.96, 4186.01];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i < 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], 0);
      osc.detune.setValueAtTime((i % 2 === 0 ? -8 : 8) * (1 + i * 0.14), 0);

      const g = ctx.createGain();
      const peak = 0.21 / (1 + i * 0.3);
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(peak, 0.0015 + i * 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.16 + i * 0.014);

      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime((i % 2 === 0 ? -1 : 1) * Math.min(0.65, 0.18 + i * 0.08), 0);

      osc.connect(g).connect(pan).connect(ctx.destination);
      osc.start(0);
      osc.stop(dur);
    }

    // Sparkling high-passed metallic burst
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.11, 0x9e3779b9);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(5800, 0);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.32, 0.001);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.095);
    noise.connect(hp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  /** Crisp high-frequency air-swoosh + snap for Flick notes. */
  private async synthFlick(r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.17;
    const ctx = this.createOffline(dur);

    // High-frequency sweeping air-whoosh
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, dur, 0x517cc1b7);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.4, 0);
    bp.frequency.setValueAtTime(1400, 0);
    bp.frequency.exponentialRampToValueAtTime(9800, 0.085);

    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.68, 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.135);
    noise.connect(bp).connect(gn).connect(ctx.destination);
    noise.start(0);

    // Crisp upward pitch-snap accent
    const base = Math.max(480, r.baseFreq * 0.6);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(base, 0);
    osc.frequency.exponentialRampToValueAtTime(Math.min(7200, base * 3.8), 0.065);
    const go = ctx.createGain();
    go.gain.setValueAtTime(0.0001, 0);
    go.gain.linearRampToValueAtTime(0.44, 0.0015);
    go.gain.exponentialRampToValueAtTime(0.0001, 0.08);
    osc.connect(go).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);

    return ctx.startRendering();
  }

  /** Crisp light tick for Hold / Slide keep-ticks. */
  private async synthKeepHit(_r: PresetRecipe, isSlide: boolean): Promise<AudioBuffer> {
    const dur = 0.055;
    const ctx = this.createOffline(dur);

    const osc = ctx.createOscillator();
    osc.type = isSlide ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(isSlide ? 2637 : 1975, 0);
    osc.frequency.exponentialRampToValueAtTime(isSlide ? 1975 : 1318, 0.032);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(0.36, 0.0008);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.038);

    osc.connect(g).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);

    return ctx.startRendering();
  }

  /**
   * Shimmering stereo chorus Hold loop buffer (exact integer cycles over 0.5s -> zero-click loop).
   */
  private async synthHoldLoop(_r: PresetRecipe): Promise<AudioBuffer> {
    // 0.5s = exact integer cycles for any multiple of 2 Hz -> click-free loop wrap
    const dur = 0.5;
    const ctx = this.createOffline(dur);

    const baseFreqs = [220, 440, 660, 880]; // All multiples of 2 Hz
    const amps = [0.16, 0.14, 0.09, 0.05];

    for (let i = 0; i < baseFreqs.length; i++) {
      // Stereo chorus pair detuned by exact +/-2 Hz so both channels complete exact integer cycles!
      const detuneHz = i === 0 ? 0 : 2;
      for (const side of [-1, 1] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(baseFreqs[i] + side * detuneHz, 0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(amps[i] * 0.65, 0);
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(side * 0.35, 0);
        osc.connect(g).connect(pan).connect(ctx.destination);
        osc.start(0);
        osc.stop(dur);
      }
    }

    // 8 Hz gentle stereo shimmer AM (exact 4 cycles per 0.5s)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(8, 0);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.045, 0);
    const highOsc = ctx.createOscillator();
    highOsc.type = 'sine';
    highOsc.frequency.setValueAtTime(1320, 0);
    const highGain = ctx.createGain();
    highGain.gain.setValueAtTime(0.065, 0);
    lfo.connect(lfoGain).connect(highGain.gain);
    highOsc.connect(highGain).connect(ctx.destination);
    lfo.start(0);
    highOsc.start(0);
    lfo.stop(dur);
    highOsc.stop(dur);

    return ctx.startRendering();
  }

  /**
   * Bright swirling stereo chorus Slide loop buffer (exact periodic 0.5s).
   */
  private async synthSlideLoop(_r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.5;
    const ctx = this.createOffline(dur);

    const freqs = [332, 664, 996, 1328, 1992]; // Exact multiples of 2 Hz
    const amps = [0.13, 0.14, 0.11, 0.08, 0.05];

    for (let i = 0; i < freqs.length; i++) {
      const detuneHz = i === 0 ? 0 : 2;
      for (const side of [-1, 1] as const) {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freqs[i] + side * detuneHz, 0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(amps[i] * 0.65, 0);
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(side * 0.48, 0);
        osc.connect(g).connect(pan).connect(ctx.destination);
        osc.start(0);
        osc.stop(dur);
      }
    }

    // 12 Hz resonant pulse (exact 6 cycles per 0.5s)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(12, 0);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.055, 0);
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(2656, 0);
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.075, 0);
    lfo.connect(lfoGain).connect(shimmerGain.gain);
    shimmer.connect(shimmerGain).connect(ctx.destination);
    lfo.start(0);
    shimmer.start(0);
    lfo.stop(dur);
    shimmer.stop(dur);

    return ctx.startRendering();
  }

  /**
   * Airy ethereal stereo chorus AirHold loop buffer (elevated octave harmonic pad, click-free 0.5s).
   */
  private async synthAirHoldLoop(_r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.5;
    const ctx = this.createOffline(dur);

    const freqs = [524, 786, 1048, 1572, 2096]; // Exact multiples of 2 Hz
    const amps = [0.12, 0.11, 0.1, 0.07, 0.045];

    for (let i = 0; i < freqs.length; i++) {
      for (const side of [-1, 1] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freqs[i] + side * 2, 0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(amps[i] * 0.65, 0);
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(side * 0.58, 0);
        osc.connect(g).connect(pan).connect(ctx.destination);
        osc.start(0);
        osc.stop(dur);
      }
    }

    // 6 Hz ethereal breath shimmer (exact 3 cycles per 0.5s)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(6, 0);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.045, 0);
    const sparkle = ctx.createOscillator();
    sparkle.type = 'sine';
    sparkle.frequency.setValueAtTime(3144, 0);
    const sparkleGain = ctx.createGain();
    sparkleGain.gain.setValueAtTime(0.06, 0);
    lfo.connect(lfoGain).connect(sparkleGain.gain);
    sparkle.connect(sparkleGain).connect(ctx.destination);
    lfo.start(0);
    sparkle.start(0);
    lfo.stop(dur);
    sparkle.stop(dur);

    return ctx.startRendering();
  }

  /** Upward / downward resonant Air slash with stereo breath swoosh. */
  private async synthAirSweep(up: boolean): Promise<AudioBuffer> {
    const dur = 0.19;
    const ctx = this.createOffline(dur);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(up ? 620 : 2300, 0);
    osc.frequency.exponentialRampToValueAtTime(up ? 2480 : 440, 0.13);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(up ? 930 : 3450, 0);
    osc2.frequency.exponentialRampToValueAtTime(up ? 3720 : 660, 0.13);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(0.46, 0.007);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.165);

    osc.connect(g).connect(ctx.destination);
    osc2.connect(g);
    osc.start(0);
    osc2.start(0);
    osc.stop(dur);
    osc2.stop(dur);

    // Resonant stereo air-slash swoosh
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, dur, up ? 0x243f6a88 : 0x85a308d3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.6, 0);
    bp.frequency.setValueAtTime(up ? 1500 : 5800, 0);
    bp.frequency.exponentialRampToValueAtTime(up ? 7200 : 1050, 0.12);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.36, 0.008);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.145);
    noise.connect(bp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  private async synthAirAction(_r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.15;
    const ctx = this.createOffline(dur);

    // Bright resonant aerial laser / clap accent
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1860, 0);
    osc.frequency.exponentialRampToValueAtTime(880, 0.07);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, 0);
    g1.gain.linearRampToValueAtTime(0.48, 0.0012);
    g1.gain.exponentialRampToValueAtTime(0.0001, 0.115);
    osc.connect(g1).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);

    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(2637.02, 0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, 0);
    g2.gain.linearRampToValueAtTime(0.3, 0.001);
    g2.gain.exponentialRampToValueAtTime(0.0001, 0.125);
    chime.connect(g2).connect(ctx.destination);
    chime.start(0);
    chime.stop(dur);

    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.035, 0x31415926);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(4200, 0);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.24, 0.001);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.03);
    noise.connect(hp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  /** Crisp woodblock/tick guide metronome (`guideBar` high downbeat accent, `guideBeat` crisp tick). */
  private async synthGuide(isBar: boolean): Promise<AudioBuffer> {
    const dur = 0.06;
    const ctx = this.createOffline(dur);

    const f0 = isBar ? 1568 : 1046.5;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(f0, 0);
    osc1.frequency.exponentialRampToValueAtTime(f0 * 0.94, 0.035);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, 0);
    g1.gain.linearRampToValueAtTime(isBar ? 0.54 : 0.38, 0.0008);
    g1.gain.exponentialRampToValueAtTime(0.0001, 0.042);
    osc1.connect(g1).connect(ctx.destination);
    osc1.start(0);
    osc1.stop(dur);

    // Resonant woodblock overtone
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(f0 * 1.495, 0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, 0);
    g2.gain.linearRampToValueAtTime(isBar ? 0.24 : 0.16, 0.0006);
    g2.gain.exponentialRampToValueAtTime(0.0001, 0.022);
    osc2.connect(g2).connect(ctx.destination);
    osc2.start(0);
    osc2.stop(dur);

    return ctx.startRendering();
  }

  /** Electric zap / spark transient for MINE (`damageHit`) notes. */
  private async synthDamageHit(): Promise<AudioBuffer> {
    const dur = 0.16;
    const ctx = this.createOffline(dur);

    // Sawtooth electric buzz sweep
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(480, 0);
    osc1.frequency.exponentialRampToValueAtTime(110, 0.13);

    // FM/detuned dissonant square layer
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(341, 0);
    osc2.frequency.exponentialRampToValueAtTime(79, 0.13);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, 0);
    bp.frequency.exponentialRampToValueAtTime(420, 0.13);
    bp.Q.setValueAtTime(1.5, 0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(0.48, 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.145);

    osc1.connect(bp);
    osc2.connect(bp);
    bp.connect(g).connect(ctx.destination);
    osc1.start(0);
    osc2.start(0);
    osc1.stop(dur);
    osc2.stop(dur);

    // High-voltage spark crackle
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.1, 0xdeadbeef);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3800, 0);
    hp.Q.setValueAtTime(2.8, 0);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.42, 0.001);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.09);
    noise.connect(hp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  /** Distinct low-mid muted error append SE (non-harsh, instantly recognizable). */
  private async synthError(): Promise<AudioBuffer> {
    const dur = 0.12;
    const ctx = this.createOffline(dur);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(290, 0);
    osc1.frequency.exponentialRampToValueAtTime(145, 0.09);

    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(218, 0);
    osc2.frequency.exponentialRampToValueAtTime(112, 0.09);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, 0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(0.38, 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.1);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(g).connect(ctx.destination);
    osc1.start(0);
    osc2.start(0);
    osc1.stop(dur);
    osc2.stop(dur);

    return ctx.startRendering();
  }

  /** Triumphant stereo arpeggio fanfare for Full Combo / All Justice. */
  private async synthResultFanfare(isAllJustice: boolean): Promise<AudioBuffer> {
    const dur = isAllJustice ? 1.15 : 0.85;
    const ctx = this.createOffline(dur);

    const notes = isAllJustice
      ? [523.25, 659.25, 783.99, 987.77, 1174.66, 1318.51, 1567.98, 2093.0]
      : [523.25, 659.25, 783.99, 987.77, 1046.5];
    const stepSec = isAllJustice ? 0.055 : 0.065;

    for (let i = 0; i < notes.length; i++) {
      const t0 = i * stepSec;
      const isLast = i === notes.length - 1;
      const tail = isLast ? (isAllJustice ? 0.65 : 0.48) : 0.34;
      const f = notes[i];

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t0);

      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(f * 2, t0);
      overtone.detune.setValueAtTime(isAllJustice ? 6 : 4, t0);

      const g = ctx.createGain();
      const peak = isLast ? 0.28 : 0.2;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, Math.min(dur - 0.01, t0 + tail));

      const gOver = ctx.createGain();
      gOver.gain.setValueAtTime(0.0001, t0);
      gOver.gain.linearRampToValueAtTime(peak * 0.55, t0 + 0.006);
      gOver.gain.exponentialRampToValueAtTime(0.0001, Math.min(dur - 0.01, t0 + tail * 0.8));

      const pan = ctx.createStereoPanner();
      const spread = notes.length > 1 ? (i / (notes.length - 1)) * 0.8 - 0.4 : 0;
      pan.pan.setValueAtTime(spread, t0);

      osc.connect(g).connect(pan).connect(ctx.destination);
      overtone.connect(gOver).connect(pan);
      osc.start(t0);
      overtone.start(t0);
      osc.stop(dur);
      overtone.stop(dur);
    }

    return ctx.startRendering();
  }
}
