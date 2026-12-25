import { type PlayOptions, SE_VOLUME_CURVE } from '@muniplay/core';

export type SePresetId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';

export type SeCueSlot =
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
  | 'error';

export interface SePresetMetadata {
  readonly id: SePresetId;
  readonly name: string;
  readonly description: string;
}

export const SE_PRESETS: readonly SePresetMetadata[] = Object.freeze([
  { id: 'A', name: 'Metallic Click', description: 'Crisp arcade metallic transient with bright harmonic tail' },
  { id: 'B', name: 'Crystal Chime', description: 'Glassy FM chime with crystalline high overtones' },
  { id: 'C', name: 'Arcade Snap', description: 'Punchy percussive microswitch snap' },
  { id: 'D', name: 'Woodblock', description: 'Dry resonant wooden marimba/woodblock strike' },
  { id: 'E', name: 'Synth Drum', description: 'Tight pitch-swept electronic rim/tom percussion' },
  { id: 'F', name: 'Laser Tick', description: 'Fast downward FM zap transient' },
  { id: 'G', name: 'Bell', description: 'Inharmonic metallic bell partial cluster' },
  { id: 'H', name: 'Soft Thud', description: 'Warm low-mid muted pulse for fatigue-free play' },
  { id: 'I', name: 'Bubble', description: 'Upward resonant sine-chirp pop' },
  { id: 'J', name: 'Sharp Clack', description: 'High-definition dry mechanical clack' },
]);

export type CustomSePackSource = Partial<Record<SeCueSlot, AudioBuffer | ArrayBuffer | string>>;

interface PresetRecipe {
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
  // A: Metallic Click
  A: {
    baseFreq: 1680,
    overtoneRatio: 2.76,
    thirdRatio: 4.18,
    pitchDropRatio: 0.72,
    decayMs: 42,
    noiseMix: 0.35,
    bpFreq: 4200,
    bpQ: 2.2,
    waveform: 'triangle',
  },
  // B: Crystal Chime
  B: {
    baseFreq: 2093,
    overtoneRatio: 2.0,
    thirdRatio: 3.01,
    pitchDropRatio: 1.0,
    decayMs: 95,
    noiseMix: 0.08,
    bpFreq: 5600,
    bpQ: 3.5,
    waveform: 'sine',
  },
  // C: Arcade Snap
  C: {
    baseFreq: 980,
    overtoneRatio: 1.85,
    thirdRatio: 3.4,
    pitchDropRatio: 0.42,
    decayMs: 36,
    noiseMix: 0.55,
    bpFreq: 3100,
    bpQ: 1.4,
    waveform: 'square',
  },
  // D: Woodblock
  D: {
    baseFreq: 760,
    overtoneRatio: 1.48,
    thirdRatio: 2.86,
    pitchDropRatio: 0.88,
    decayMs: 48,
    noiseMix: 0.14,
    bpFreq: 1900,
    bpQ: 4.0,
    waveform: 'sine',
  },
  // E: Synth Drum
  E: {
    baseFreq: 520,
    overtoneRatio: 1.5,
    thirdRatio: 2.25,
    pitchDropRatio: 0.28,
    decayMs: 58,
    noiseMix: 0.32,
    bpFreq: 2400,
    bpQ: 1.8,
    waveform: 'triangle',
  },
  // F: Laser Tick
  F: {
    baseFreq: 2900,
    overtoneRatio: 1.5,
    thirdRatio: 2.5,
    pitchDropRatio: 0.18,
    decayMs: 46,
    noiseMix: 0.12,
    bpFreq: 3800,
    bpQ: 2.6,
    waveform: 'sawtooth',
  },
  // G: Bell
  G: {
    baseFreq: 1396,
    overtoneRatio: 2.41,
    thirdRatio: 3.92,
    pitchDropRatio: 0.99,
    decayMs: 110,
    noiseMix: 0.06,
    bpFreq: 4800,
    bpQ: 3.0,
    waveform: 'sine',
  },
  // H: Soft Thud
  H: {
    baseFreq: 310,
    overtoneRatio: 1.5,
    thirdRatio: 2.0,
    pitchDropRatio: 0.45,
    decayMs: 55,
    noiseMix: 0.18,
    bpFreq: 900,
    bpQ: 1.2,
    waveform: 'sine',
  },
  // I: Bubble
  I: {
    baseFreq: 620,
    overtoneRatio: 1.33,
    thirdRatio: 2.0,
    pitchDropRatio: 1.85, // upward chirp!
    decayMs: 54,
    noiseMix: 0.05,
    bpFreq: 2100,
    bpQ: 2.5,
    waveform: 'sine',
  },
  // J: Sharp Clack
  J: {
    baseFreq: 2250,
    overtoneRatio: 1.92,
    thirdRatio: 3.67,
    pitchDropRatio: 0.55,
    decayMs: 28,
    noiseMix: 0.65,
    bpFreq: 5200,
    bpQ: 1.6,
    waveform: 'square',
  },
});

/** Deterministic LCG PRNG for reproducible zero-copyright noise bursts. */
function makeNoiseBuffer(ctx: BaseAudioContext, sampleRate: number, durationSec: number, seed: number): AudioBuffer {
  const frames = Math.max(1, Math.ceil(sampleRate * durationSec));
  const buf = ctx.createBuffer(1, frames, sampleRate);
  const data = buf.getChannelData(0);
  let state = seed >>> 0;
  for (let i = 0; i < frames; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = (state / 0x80000000) - 1.0;
  }
  return buf;
}

/**
 * Resolves exact SDHD `SE_VOLUME_CURVE` gain from step `0..10`.
 */
export function resolveSeVolumeGain(step: number): number {
  const idx = Math.max(0, Math.min(SE_VOLUME_CURVE.length - 1, Math.round(step)));
  return SE_VOLUME_CURVE[idx] ?? 0;
}

/**
 * Resolves the effective gain for a given `SeCueSlot` from `PlayOptions`.
 */
export function getCueGainFromOptions(slot: SeCueSlot, options: PlayOptions, masterSeGain = 1.0): number {
  const isGuide = slot === 'guideBar' || slot === 'guideBeat';
  const baseCurve = isGuide
    ? resolveSeVolumeGain(options.guideSeVolume)
    : resolveSeVolumeGain(options.tapSeVolume);

  // Subtle per-cue balance matching arcade mix clarity
  let cueScale = 1.0;
  switch (slot) {
    case 'extap':
      cueScale = 1.15;
      break;
    case 'holdLoop':
      cueScale = 0.45;
      break;
    case 'slideLoop':
      cueScale = 0.5;
      break;
    case 'guideBeat':
      cueScale = 0.78;
      break;
    case 'error':
      cueScale = 0.85;
      break;
    default:
      cueScale = 1.0;
  }

  return baseCurve * cueScale * masterSeGain;
}

/**
 * Zero-copyright procedural WebAudio SE synthesizer bank with 10 distinct presets (`A..J`)
 * rendered via `OfflineAudioContext`, plus custom SE pack override support.
 */
export class SynthSeBank {
  private readonly sampleRate: number;
  private preset: SePresetId = 'A';
  private readonly buffers = new Map<SeCueSlot, AudioBuffer>();
  private readonly customOverrides = new Map<SeCueSlot, AudioBuffer>();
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
   * Renders all 11 SE cue slots for the chosen preset (`A..J`) via `OfflineAudioContext`.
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
      ['tap', this.synthTap(recipe)],
      ['extap', this.synthExTap(recipe)],
      ['flick', this.synthFlick(recipe)],
      ['holdLoop', this.synthHoldLoop(recipe)],
      ['slideLoop', this.synthSlideLoop(recipe)],
      ['airUp', this.synthAirSweep(true)],
      ['airDown', this.synthAirSweep(false)],
      ['airAction', this.synthAirAction(recipe)],
      ['guideBar', this.synthGuide(true)],
      ['guideBeat', this.synthGuide(false)],
      ['error', this.synthError()],
    ];

    const resolved = await Promise.all(
      entries.map(async ([slot, p]) => [slot, await p] as const),
    );

    this.buffers.clear();
    for (const [slot, buf] of resolved) {
      this.buffers.set(slot, buf);
    }
    this.ready = true;
  }

  /**
   * Loads custom SE buffers (from decoded `AudioBuffer`, raw `ArrayBuffer`, or URL)
   * overriding specific cue slots while keeping synthesized defaults for omitted slots.
   */
  async loadCustomSePack(
    pack: CustomSePackSource,
    ctx: BaseAudioContext,
  ): Promise<void> {
    const slots = Object.keys(pack) as SeCueSlot[];
    await Promise.all(
      slots.map(async (slot) => {
        const src = pack[slot];
        if (!src) return;
        if (typeof AudioBuffer !== 'undefined' && src instanceof AudioBuffer) {
          this.customOverrides.set(slot, src);
          return;
        }
        if (src instanceof ArrayBuffer) {
          const decoded = await ctx.decodeAudioData(src.slice(0));
          this.customOverrides.set(slot, decoded);
          return;
        }
        if (typeof src === 'string') {
          const resp = await fetch(src);
          if (!resp.ok) {
            throw new Error(`Failed to fetch custom SE "${slot}" from ${src}: ${resp.status}`);
          }
          const ab = await resp.arrayBuffer();
          const decoded = await ctx.decodeAudioData(ab);
          this.customOverrides.set(slot, decoded);
        }
      }),
    );
  }

  clearCustomSePack(): void {
    this.customOverrides.clear();
  }

  getBuffer(slot: SeCueSlot): AudioBuffer | null {
    return this.customOverrides.get(slot) ?? this.buffers.get(slot) ?? null;
  }

  // ---------------------------------------------------------------------------
  // OfflineAudioContext Procedural Cue Synthesizers
  // ---------------------------------------------------------------------------

  private createOffline(durationSec: number): OfflineAudioContext {
    const frames = Math.max(128, Math.ceil(this.sampleRate * durationSec));
    return new OfflineAudioContext(2, frames, this.sampleRate);
  }

  private async synthTap(r: PresetRecipe): Promise<AudioBuffer> {
    const dur = Math.max(0.08, (r.decayMs * 2.2) / 1000);
    const ctx = this.createOffline(dur);
    const decaySec = r.decayMs / 1000;

    // Fundamental + pitch envelope
    const osc1 = ctx.createOscillator();
    osc1.type = r.waveform;
    osc1.frequency.setValueAtTime(r.baseFreq, 0);
    osc1.frequency.exponentialRampToValueAtTime(
      Math.max(40, r.baseFreq * r.pitchDropRatio),
      decaySec,
    );

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, 0);
    g1.gain.linearRampToValueAtTime(0.62, 0.0012);
    g1.gain.exponentialRampToValueAtTime(0.0001, decaySec);
    osc1.connect(g1).connect(ctx.destination);
    osc1.start(0);
    osc1.stop(dur);

    // Overtone pair for crisp attack definition
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(r.baseFreq * r.overtoneRatio, 0);
    osc2.frequency.exponentialRampToValueAtTime(
      Math.max(60, r.baseFreq * r.overtoneRatio * (0.65 + 0.35 * r.pitchDropRatio)),
      decaySec * 0.7,
    );
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, 0);
    g2.gain.linearRampToValueAtTime(0.32, 0.0008);
    g2.gain.exponentialRampToValueAtTime(0.0001, decaySec * 0.65);
    osc2.connect(g2).connect(ctx.destination);
    osc2.start(0);
    osc2.stop(dur);

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(Math.min(16000, r.baseFreq * r.thirdRatio), 0);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0.0001, 0);
    g3.gain.linearRampToValueAtTime(0.16, 0.0006);
    g3.gain.exponentialRampToValueAtTime(0.0001, decaySec * 0.45);
    osc3.connect(g3).connect(ctx.destination);
    osc3.start(0);
    osc3.stop(dur);

    // Filtered click transient noise
    if (r.noiseMix > 0) {
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.04, 0x12345678);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(r.bpFreq, 0);
      bp.Q.setValueAtTime(r.bpQ, 0);
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(0.0001, 0);
      gn.gain.linearRampToValueAtTime(r.noiseMix * 0.65, 0.0006);
      gn.gain.exponentialRampToValueAtTime(0.0001, Math.min(0.032, decaySec * 0.55));
      noise.connect(bp).connect(gn).connect(ctx.destination);
      noise.start(0);
    }

    return ctx.startRendering();
  }

  /** Layered rich harmonic shimmer for Golden ExTap notes. */
  private async synthExTap(r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.24;
    const ctx = this.createOffline(dur);

    // Punchy core transient
    const core = ctx.createOscillator();
    core.type = r.waveform;
    core.frequency.setValueAtTime(r.baseFreq * 1.05, 0);
    core.frequency.exponentialRampToValueAtTime(Math.max(80, r.baseFreq * 0.6), 0.06);
    const gc = ctx.createGain();
    gc.gain.setValueAtTime(0.0001, 0);
    gc.gain.linearRampToValueAtTime(0.55, 0.001);
    gc.gain.exponentialRampToValueAtTime(0.0001, 0.075);
    core.connect(gc).connect(ctx.destination);
    core.start(0);
    core.stop(dur);

    // Rich major-9th stereo shimmer triad (detuned left/right)
    const freqs = [1046.5, 1318.5, 1567.98, 2093.0, 2349.32, 3135.96];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i < 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], 0);
      osc.detune.setValueAtTime((i % 2 === 0 ? -7 : 7) * (1 + i * 0.15), 0);

      const g = ctx.createGain();
      const peak = 0.22 / (1 + i * 0.35);
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(peak, 0.002 + i * 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.14 + i * 0.015);

      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime(((i % 2 === 0 ? -1 : 1) * (0.2 + i * 0.1)), 0);

      osc.connect(g).connect(pan).connect(ctx.destination);
      osc.start(0);
      osc.stop(dur);
    }

    // Sparkling high-passed metallic burst
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, 0.09, 0x9e3779b9);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(5500, 0);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.28, 0.001);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.08);
    noise.connect(hp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  /** Crisp upward air-whoosh + snap for Flick notes. */
  private async synthFlick(r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.16;
    const ctx = this.createOffline(dur);

    // Upward filtered noise whoosh
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, dur, 0x517cc1b7);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.6, 0);
    bp.frequency.setValueAtTime(900, 0);
    bp.frequency.exponentialRampToValueAtTime(7800, 0.085);

    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.65, 0.012);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.13);
    noise.connect(bp).connect(gn).connect(ctx.destination);
    noise.start(0);

    // Crisp upward pitch-snap accent
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(Math.max(400, r.baseFreq * 0.55), 0);
    osc.frequency.exponentialRampToValueAtTime(Math.min(6000, r.baseFreq * 2.1), 0.065);
    const go = ctx.createGain();
    go.gain.setValueAtTime(0.0001, 0);
    go.gain.linearRampToValueAtTime(0.42, 0.002);
    go.gain.exponentialRampToValueAtTime(0.0001, 0.08);
    osc.connect(go).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);

    return ctx.startRendering();
  }

  /**
   * Seamless zero-crossing periodic Hold loop buffer (exact integer cycles at 48kHz -> click-free loop).
   */
  private async synthHoldLoop(_r: PresetRecipe): Promise<AudioBuffer> {
    // 0.25s = exact integer cycles for any multiple of 4 Hz
    const dur = 0.25;
    const ctx = this.createOffline(dur);

    const freqs = [220, 440, 660, 880]; // All multiples of 4 Hz -> exact periodic loop!
    const amps = [0.22, 0.18, 0.1, 0.06];

    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], 0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amps[i], 0);
      osc.connect(g).connect(ctx.destination);
      osc.start(0);
      osc.stop(dur);
    }

    // Gentle 8 Hz shimmer AM (exact 2 cycles per 0.25s)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(8, 0);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.05, 0);
    const highOsc = ctx.createOscillator();
    highOsc.type = 'sine';
    highOsc.frequency.setValueAtTime(1320, 0);
    const highGain = ctx.createGain();
    highGain.gain.setValueAtTime(0.07, 0);
    lfo.connect(lfoGain).connect(highGain.gain);
    highOsc.connect(highGain).connect(ctx.destination);
    lfo.start(0);
    highOsc.start(0);
    lfo.stop(dur);
    highOsc.stop(dur);

    return ctx.startRendering();
  }

  /**
   * Seamless periodic Slide loop buffer (brighter harmonic swirl).
   */
  private async synthSlideLoop(_r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.25;
    const ctx = this.createOffline(dur);

    const freqs = [332, 664, 996, 1328, 1992]; // Exact multiples of 4 Hz
    const amps = [0.16, 0.18, 0.14, 0.1, 0.06];

    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], 0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amps[i], 0);
      osc.connect(g).connect(ctx.destination);
      osc.start(0);
      osc.stop(dur);
    }

    // 12 Hz resonant pulse (exact 3 cycles per 0.25s)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(12, 0);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.06, 0);
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(2656, 0);
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.08, 0);
    lfo.connect(lfoGain).connect(shimmerGain.gain);
    shimmer.connect(shimmerGain).connect(ctx.destination);
    lfo.start(0);
    shimmer.start(0);
    lfo.stop(dur);
    shimmer.stop(dur);

    return ctx.startRendering();
  }

  private async synthAirSweep(up: boolean): Promise<AudioBuffer> {
    const dur = 0.18;
    const ctx = this.createOffline(dur);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(up ? 580 : 1960, 0);
    osc.frequency.exponentialRampToValueAtTime(up ? 2150 : 480, 0.13);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(up ? 870 : 2940, 0);
    osc2.frequency.exponentialRampToValueAtTime(up ? 3225 : 720, 0.13);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(0.45, 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.16);

    osc.connect(g).connect(ctx.destination);
    osc2.connect(g);
    osc.start(0);
    osc2.start(0);
    osc.stop(dur);
    osc2.stop(dur);

    // Airy breath swoosh
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer(ctx, this.sampleRate, dur, up ? 0x243f6a88 : 0x85a308d3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.0, 0);
    bp.frequency.setValueAtTime(up ? 1400 : 5200, 0);
    bp.frequency.exponentialRampToValueAtTime(up ? 6400 : 1100, 0.12);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, 0);
    gn.gain.linearRampToValueAtTime(0.32, 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, 0.14);
    noise.connect(bp).connect(gn).connect(ctx.destination);
    noise.start(0);

    return ctx.startRendering();
  }

  private async synthAirAction(_r: PresetRecipe): Promise<AudioBuffer> {
    const dur = 0.14;
    const ctx = this.createOffline(dur);

    // Bright resonant hand-clap / laser accent
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1760, 0);
    osc.frequency.exponentialRampToValueAtTime(880, 0.07);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, 0);
    g1.gain.linearRampToValueAtTime(0.48, 0.0012);
    g1.gain.exponentialRampToValueAtTime(0.0001, 0.11);
    osc.connect(g1).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);

    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(2637.02, 0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, 0);
    g2.gain.linearRampToValueAtTime(0.28, 0.001);
    g2.gain.exponentialRampToValueAtTime(0.0001, 0.12);
    chime.connect(g2).connect(ctx.destination);
    chime.start(0);
    chime.stop(dur);

    return ctx.startRendering();
  }

  private async synthGuide(isBar: boolean): Promise<AudioBuffer> {
    const dur = 0.055;
    const ctx = this.createOffline(dur);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isBar ? 1568 : 1046.5, 0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.linearRampToValueAtTime(isBar ? 0.52 : 0.36, 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, 0.038);
    osc.connect(g).connect(ctx.destination);
    osc.start(0);
    osc.stop(dur);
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
}
