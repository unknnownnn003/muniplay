import { CHART_RESOLUTION, buildBpmTable, resTickToMsec } from '@muniplay/core';
import type { BpmChange, ChartData } from '@muniplay/core';

export interface DemoAudioPcm {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly durationMs: number;
}

export interface TempoSegment {
  readonly bar: number;
  readonly tick?: number;
  readonly bpm: number;
}

export interface BassSection {
  readonly bar: number;
  readonly lengthBars: number;
  readonly rootMidi: number;
  readonly pattern: 'eighth' | 'octave' | 'arp' | 'sustained';
  readonly velocity?: number;
}

export interface ChordSection {
  readonly bar: number;
  readonly lengthBars: number;
  readonly midis: readonly number[];
  readonly rhythm: 'pad' | 'stabs' | 'gate';
  readonly velocity?: number;
}

export interface SynthNoteEvent {
  readonly bar: number;
  readonly tick: number;
  readonly lengthTicks: number;
  readonly midi: number;
  readonly velocity?: number;
  readonly pan?: number;
}

export type DrumStyle = 'intro' | 'drive' | 'halftime' | 'break' | 'climax' | 'outro';

export interface DrumSection {
  readonly startBar: number;
  readonly endBar: number;
  readonly style: DrumStyle;
}

export interface DemoMusicRecipe {
  readonly seed: number;
  readonly totalBars: number;
  readonly tempoMap: readonly TempoSegment[];
  readonly bassSections: readonly BassSection[];
  readonly chordSections: readonly ChordSection[];
  readonly leadNotes: readonly SynthNoteEvent[];
  readonly bellNotes?: readonly SynthNoteEvent[];
  readonly drumSections: readonly DrumSection[];
  readonly leadFmRatio?: number;
  readonly leadFmIndex?: number;
  readonly bellFmRatio?: number;
  readonly bellFmIndex?: number;
  readonly filterCutoffHz?: number;
  readonly filterResonance?: number;
  readonly delayBeats?: number;
  readonly delayFeedback?: number;
  readonly delayMix?: number;
  readonly chorusMix?: number;
  readonly masterGain?: number;
}

// ============================================================================
// Precomputed 2048-point wavetables (Sine + band-limited Saw) for <100ms DSP
// ============================================================================
const SIN_TABLE_BITS = 11;
const SIN_TABLE_SIZE = 1 << SIN_TABLE_BITS;
const SIN_TABLE_MASK = SIN_TABLE_SIZE - 1;
const SIN_TABLE = new Float32Array(SIN_TABLE_SIZE);
const SAW_TABLE = new Float32Array(SIN_TABLE_SIZE);
for (let i = 0; i < SIN_TABLE_SIZE; i++) {
  const theta = (i * 2 * Math.PI) / SIN_TABLE_SIZE;
  SIN_TABLE[i] = Math.sin(theta);
  // Band-limited additive sawtooth (24 harmonics with Lanczos sigma damping)
  let s = 0;
  for (let h = 1; h <= 24; h++) {
    const x = (Math.PI * h) / 25;
    const sigma = Math.sin(x) / x;
    s += (sigma / h) * Math.sin(h * theta);
  }
  SAW_TABLE[i] = s * (2 / Math.PI);
}

/** Fast wavetable sine lookup for normalized phase `p >= 0` (1.0 = 2*PI). */
function fastSinPhase(p: number): number {
  return SIN_TABLE[((p * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK];
}

/** Deterministic seeded Mulberry32 PRNG returning floats in `[0, 1)`. */
export function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Converts MIDI note number (69 = A4 = 440 Hz) to frequency in Hz. */
export function midiToFreq(midi: number): number {
  return 440.0 * Math.pow(2.0, (midi - 69) / 12);
}

/**
 * PolyBLEP residual for anti-aliased saw/square oscillators.
 * `t` is normalized phase in `[0, 1)`, `dt` is normalized phase increment `freq / sampleRate`.
 */
export function polyBlep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1.0;
  }
  if (t > 1.0 - dt) {
    const x = (t - 1.0) / dt;
    return x * x + x + x + 1.0;
  }
  return 0.0;
}

// ============================================================================
// Precomputed One-Shot Synthesized Drums
// ============================================================================
interface DrumKitBuffers {
  kick: Float32Array;
  snare: Float32Array;
  hatClosed: Float32Array;
  hatOpen: Float32Array;
  clap: Float32Array;
}

function buildDrumKit(sampleRate: number, rng: () => number): DrumKitBuffers {
  // 1. Kick: punchy pitch sweep 168Hz -> 44Hz + click transient + soft drive
  const kickLen = Math.floor(sampleRate * 0.28);
  const kick = new Float32Array(kickLen);
  let kPhase = 0;
  for (let i = 0; i < kickLen; i++) {
    const t = i / sampleRate;
    const freq = 44.0 + 124.0 * Math.exp(-t * 36.0);
    kPhase += freq / sampleRate;
    if (kPhase >= 1.0) kPhase -= Math.floor(kPhase);
    const amp = Math.exp(-t * 13.5);
    const click = t < 0.004 ? (1.0 - t / 0.004) * 0.55 : 0.0;
    const raw = (fastSinPhase(kPhase) * amp + click) * 1.35;
    kick[i] = raw / (1.0 + 0.45 * Math.abs(raw));
  }

  // 2. Snare: 196Hz tone drop + high-passed seeded noise burst
  const snareLen = Math.floor(sampleRate * 0.2);
  const snare = new Float32Array(snareLen);
  let sPhase = 0;
  let lpPrev = 0;
  for (let i = 0; i < snareLen; i++) {
    const t = i / sampleRate;
    const freq = 148.0 + 95.0 * Math.exp(-t * 48.0);
    sPhase += freq / sampleRate;
    if (sPhase >= 1.0) sPhase -= Math.floor(sPhase);
    const body = fastSinPhase(sPhase) * Math.exp(-t * 28.0) * 0.55;
    const white = rng() * 2.0 - 1.0;
    lpPrev = lpPrev * 0.65 + white * 0.35;
    const hpNoise = white - lpPrev;
    const snap = hpNoise * Math.exp(-t * 19.0) * 0.72;
    snare[i] = body + snap;
  }

  // 3. Closed Hi-Hat: metallic inharmonic FM + crisp highpass noise
  const chLen = Math.floor(sampleRate * 0.055);
  const hatClosed = new Float32Array(chLen);
  let hLp = 0;
  for (let i = 0; i < chLen; i++) {
    const t = i / sampleRate;
    const white = rng() * 2.0 - 1.0;
    hLp = hLp * 0.78 + white * 0.22;
    const metal =
      (fastSinPhase(t * 6240) + fastSinPhase(t * 8731) + fastSinPhase(t * 10917)) * 0.14;
    hatClosed[i] = ((white - hLp) * 0.65 + metal) * Math.exp(-t * 72.0);
  }

  // 4. Open Hi-Hat
  const ohLen = Math.floor(sampleRate * 0.22);
  const hatOpen = new Float32Array(ohLen);
  hLp = 0;
  for (let i = 0; i < ohLen; i++) {
    const t = i / sampleRate;
    const white = rng() * 2.0 - 1.0;
    hLp = hLp * 0.78 + white * 0.22;
    const metal =
      (fastSinPhase(t * 5980) + fastSinPhase(t * 8419) + fastSinPhase(t * 11213)) * 0.14;
    hatOpen[i] = ((white - hLp) * 0.6 + metal) * Math.exp(-t * 16.5);
  }

  // 5. Layered Electronic Clap
  const clapLen = Math.floor(sampleRate * 0.17);
  const clap = new Float32Array(clapLen);
  let cLp = 0;
  for (let i = 0; i < clapLen; i++) {
    const t = i / sampleRate;
    const white = rng() * 2.0 - 1.0;
    cLp = cLp * 0.55 + white * 0.45;
    const bp = (white - cLp) * 0.9;
    const burst =
      (t < 0.011 ? Math.exp(-t * 150) : 0) +
      (t >= 0.011 && t < 0.023 ? Math.exp(-(t - 0.011) * 140) : 0) +
      (t >= 0.023 ? Math.exp(-(t - 0.023) * 24) : 0);
    clap[i] = bp * burst * 0.68;
  }

  return { kick, snare, hatClosed, hatOpen, clap };
}

function stampMono(
  left: Float32Array,
  right: Float32Array,
  buf: Float32Array,
  startSample: number,
  gainL: number,
  gainR: number,
): void {
  const total = left.length;
  if (startSample < 0 || startSample >= total) return;
  const end = Math.min(total, startSample + buf.length);
  const len = end - startSample;
  for (let i = 0; i < len; i++) {
    const s = buf[i];
    left[startSample + i] += s * gainL;
    right[startSample + i] += s * gainR;
  }
}

// ============================================================================
// PolyBLEP Saw/Square & 2-Op FM Synth Renderers (zero per-sample Math.exp!)
// ============================================================================
function renderPolyBlepBassNote(
  left: Float32Array,
  right: Float32Array,
  startSample: number,
  lengthSamples: number,
  freq: number,
  sampleRate: number,
  gain: number,
): void {
  const total = left.length;
  if (startSample >= total || lengthSamples <= 0) return;
  const releaseSamples = Math.min(Math.floor(sampleRate * 0.025), total - startSample);
  const end = Math.min(total, startSample + lengthSamples + releaseSamples);
  const dt = freq / sampleRate;
  const invDt = 1.0 / dt;
  const subDt = dt * 0.5;
  const attackSamples = Math.max(1, (sampleRate * 0.004) | 0);
  const invAttack = 1.0 / attackSamples;
  const invRelease = 1.0 / Math.max(1, releaseSamples);
  const decayStep = Math.exp(-1.0 / (sampleRate * 0.14));

  let phase = 0;
  let subPhase = 0;
  let lp = 0;
  let decay = 1.0;

  for (let idx = startSample; idx < end; idx++) {
    const i = idx - startSample;
    let env: number;
    if (i < lengthSamples) {
      env = i < attackSamples ? i * invAttack : 1.0;
      env *= 0.65 + 0.35 * decay;
      decay *= decayStep;
    } else {
      env = 0.65 * (1.0 - (i - lengthSamples) * invRelease);
      if (env < 0) env = 0;
    }

    // Inline PolyBLEP saw + square blend + sine sub
    let blep = 0.0;
    if (phase < dt) {
      const x = phase * invDt;
      blep = x + x - x * x - 1.0;
    } else if (phase > 1.0 - dt) {
      const x = (phase - 1.0) * invDt;
      blep = x * x + x + x + 1.0;
    }
    const saw = 2.0 * phase - 1.0 - blep;

    let pHalf = phase + 0.5;
    if (pHalf >= 1.0) pHalf -= 1.0;
    let blep2 = 0.0;
    if (pHalf < dt) {
      const x = pHalf * invDt;
      blep2 = x + x - x * x - 1.0;
    } else if (pHalf > 1.0 - dt) {
      const x = (pHalf - 1.0) * invDt;
      blep2 = x * x + x + x + 1.0;
    }
    const sq = (phase < 0.5 ? 1.0 : -1.0) + blep - blep2;
    const sub = SIN_TABLE[((subPhase * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK];

    phase += dt;
    if (phase >= 1.0) phase -= 1.0;
    subPhase += subDt;
    if (subPhase >= 1.0) subPhase -= 1.0;

    // Warm 1-pole bass smoothing
    const raw = saw * 0.45 + sq * 0.25 + sub * 0.5;
    lp += (raw - lp) * 0.24;
    const out = lp * env * gain;
    left[idx] += out;
    right[idx] += out;
  }
}

function renderPolyBlepChordNote(
  left: Float32Array,
  right: Float32Array,
  startSample: number,
  lengthSamples: number,
  freq: number,
  sampleRate: number,
  gain: number,
  pan: number,
  isStab: boolean,
): void {
  const total = left.length;
  if (startSample >= total || lengthSamples <= 0) return;
  const releaseSamples = (sampleRate * (isStab ? 0.08 : 0.14)) | 0;
  const end = Math.min(total, startSample + lengthSamples + releaseSamples);
  const inc1 = ((freq * 0.9965) / sampleRate) * SIN_TABLE_SIZE;
  const inc2 = ((freq * 1.0035) / sampleRate) * SIN_TABLE_SIZE;
  const attackSamples = Math.max(1, (sampleRate * (isStab ? 0.006 : 0.045)) | 0);
  const invAttack = 1.0 / attackSamples;
  const invRelease = 1.0 / Math.max(1, releaseSamples);
  const decayStep = isStab ? Math.exp(-1.0 / (sampleRate * 0.12)) : 1.0;

  const gL = gain * (0.5 - pan * 0.35) * 0.5;
  const gR = gain * (0.5 + pan * 0.35) * 0.5;

  let p1 = 0.13 * SIN_TABLE_SIZE;
  let p2 = 0.61 * SIN_TABLE_SIZE;
  let decay = 1.0;

  const sustainEnd = Math.min(end, startSample + lengthSamples);
  const attackEnd = Math.min(sustainEnd, startSample + attackSamples);

  // Split into branchless attack / sustain / release segments!
  for (let idx = startSample; idx < attackEnd; idx++) {
    const env = (idx - startSample) * invAttack;
    const val = (SAW_TABLE[(p1 | 0) & SIN_TABLE_MASK] + SAW_TABLE[(p2 | 0) & SIN_TABLE_MASK]) * env;
    p1 += inc1;
    p2 += inc2;
    left[idx] += val * gL;
    right[idx] += val * gR;
  }

  if (isStab) {
    for (let idx = attackEnd; idx < sustainEnd; idx++) {
      const env = 0.35 + 0.65 * decay;
      decay *= decayStep;
      const val = (SAW_TABLE[(p1 | 0) & SIN_TABLE_MASK] + SAW_TABLE[(p2 | 0) & SIN_TABLE_MASK]) * env;
      p1 += inc1;
      p2 += inc2;
      left[idx] += val * gL;
      right[idx] += val * gR;
    }
  } else {
    for (let idx = attackEnd; idx < sustainEnd; idx++) {
      const val = (SAW_TABLE[(p1 | 0) & SIN_TABLE_MASK] + SAW_TABLE[(p2 | 0) & SIN_TABLE_MASK]) * 0.85;
      p1 += inc1;
      p2 += inc2;
      left[idx] += val * gL;
      right[idx] += val * gR;
    }
  }

  const relBase = isStab ? 0.35 : 0.85;
  for (let idx = sustainEnd; idx < end; idx++) {
    const env = relBase * (1.0 - (idx - sustainEnd) * invRelease);
    const val = (SAW_TABLE[(p1 | 0) & SIN_TABLE_MASK] + SAW_TABLE[(p2 | 0) & SIN_TABLE_MASK]) * env;
    p1 += inc1;
    p2 += inc2;
    left[idx] += val * gL;
    right[idx] += val * gR;
  }
}

function renderFm2OpNote(
  left: Float32Array,
  right: Float32Array,
  startSample: number,
  lengthSamples: number,
  freq: number,
  sampleRate: number,
  gain: number,
  pan: number,
  fmRatio: number,
  fmIndex: number,
  bellMode: boolean,
): void {
  const total = left.length;
  if (startSample >= total || lengthSamples <= 0) return;
  const releaseSamples = (sampleRate * (bellMode ? 0.22 : 0.075)) | 0;
  const end = Math.min(total, startSample + lengthSamples + releaseSamples);
  const cInc = freq / sampleRate;
  const mInc = (freq * fmRatio) / sampleRate;
  const attackSamples = Math.max(1, (sampleRate * (bellMode ? 0.002 : 0.005)) | 0);
  const invAttack = 1.0 / attackSamples;
  const invRelease = 1.0 / Math.max(1, releaseSamples);
  const modStep = Math.exp(-1.0 / (sampleRate * (bellMode ? 0.16 : 0.11)));
  const ampStep = Math.exp(-1.0 / (sampleRate * (bellMode ? 0.28 : 0.42)));
  const scaledIndex = fmIndex / (2 * Math.PI);

  const gL = gain * Math.cos(((pan + 1.0) * 0.25) * Math.PI);
  const gR = gain * Math.sin(((pan + 1.0) * 0.25) * Math.PI);

  let cPhase = 0;
  let mPhase = 0;
  let modDecay = 1.0;
  let ampDecay = 1.0;

  for (let idx = startSample; idx < end; idx++) {
    const i = idx - startSample;
    let env: number;
    if (i < attackSamples) {
      env = i * invAttack;
    } else if (i < lengthSamples) {
      env = bellMode ? ampDecay : 0.55 + 0.45 * ampDecay;
    } else {
      const base = bellMode ? ampDecay : 0.55 + 0.45 * ampDecay;
      env = base * (1.0 - (i - lengthSamples) * invRelease);
      if (env < 0) env = 0;
    }

    const modSig =
      SIN_TABLE[((mPhase * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK] *
      (scaledIndex * (0.22 + 0.78 * modDecay));
    const sample =
      SIN_TABLE[(((cPhase + modSig + 4.0) * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK] * env;

    cPhase += cInc;
    if (cPhase >= 1.0) cPhase -= 1.0;
    mPhase += mInc;
    if (mPhase >= 1.0) mPhase -= 1.0;
    modDecay *= modStep;
    ampDecay *= ampStep;

    left[idx] += sample * gL;
    right[idx] += sample * gR;
  }
}

// ============================================================================
// Fused Single-Pass Resonant SVF + Stereo Chorus/Delay + Drum Mix + Soft-Clip
// ============================================================================
function processMasterBusFused(
  synthL: Float32Array,
  synthR: Float32Array,
  masterL: Float32Array,
  masterR: Float32Array,
  sampleRate: number,
  baseCutoffHz: number,
  resonance: number,
  delaySamplesL: number,
  delaySamplesR: number,
  feedback: number,
  delayMix: number,
  chorusMix: number,
  masterGain: number,
): number {
  const n = synthL.length;
  const q = Math.max(0.55, Math.min(4.5, resonance));
  const k = 1.0 / q;
  const lfoInc = (0.35 * 2 * Math.PI) / sampleRate;

  const maxDelay = Math.max(delaySamplesL, delaySamplesR, 2048) + 64;
  let bufSize = 1;
  while (bufSize < maxDelay) bufSize <<= 1;
  const bufMask = bufSize - 1;
  const delBufL = new Float32Array(bufSize);
  const delBufR = new Float32Array(bufSize);

  const chBase = (sampleRate * 0.011) | 0;
  const chDepth = (sampleRate * 0.0045) | 0;
  const chLfoInc = (0.65 / sampleRate) * 64;

  let chPhase = 0;
  let modL = chBase;
  let modR = chBase;
  let ic1L = 0;
  let ic2L = 0;
  let ic1R = 0;
  let ic2R = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let lpDelL = 0;
  let lpDelR = 0;
  let peak = 0;

  for (let i = 0; i < n; i++) {
    if ((i & 63) === 0) {
      const sweep = 1.0 + 0.26 * Math.sin(i * lfoInc);
      const fc = Math.max(350, Math.min(sampleRate * 0.42, baseCutoffHz * sweep));
      const g = Math.tan((Math.PI * fc) / sampleRate);
      a1 = 1.0 / (1.0 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;

      const idxL = ((chPhase * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK;
      const idxR = (idxL + (SIN_TABLE_SIZE >> 2)) & SIN_TABLE_MASK;
      modL = (chBase + chDepth * SIN_TABLE[idxL]) | 0;
      modR = (chBase + chDepth * SIN_TABLE[idxR]) | 0;
      chPhase += chLfoInc;
      if (chPhase >= 1.0) chPhase -= 1.0;
    }

    // 1. Resonant 2-pole SVF lowpass on synth bus
    const v0L = synthL[i];
    const v3L = v0L - ic2L;
    const v1L = a1 * ic1L + a2 * v3L;
    const v2L = ic2L + a2 * ic1L + a3 * v3L;
    ic1L = 2.0 * v1L - ic1L;
    ic2L = 2.0 * v2L - ic2L;

    const v0R = synthR[i];
    const v3R = v0R - ic2R;
    const v1R = a1 * ic1R + a2 * v3R;
    const v2R = ic2R + a2 * ic1R + a3 * v3R;
    ic1R = 2.0 * v1R - ic1R;
    ic2R = 2.0 * v2R - ic2R;

    // 2. Dual-tap stereo chorus + tempo ping-pong delay
    const writeIdx = i & bufMask;
    const chSampleL = delBufL[(i - modL) & bufMask];
    const chSampleR = delBufR[(i - modR) & bufMask];
    const tapL = delBufL[(i - delaySamplesL) & bufMask];
    const tapR = delBufR[(i - delaySamplesR) & bufMask];
    lpDelL = lpDelL * 0.45 + tapL * 0.55;
    lpDelR = lpDelR * 0.45 + tapR * 0.55;
    delBufL[writeIdx] = v2L + lpDelR * feedback;
    delBufR[writeIdx] = v2R + lpDelL * feedback;

    const fxL = v2L + chSampleL * chorusMix + lpDelL * delayMix;
    const fxR = v2R + chSampleR * chorusMix + lpDelR * delayMix;

    // 3. Sum with drum bus + gentle rational soft saturation + peak tracking
    let l = (masterL[i] + fxL) * masterGain;
    let r = (masterR[i] + fxR) * masterGain;
    l = l / (1.0 + 0.18 * (l < 0 ? -l : l));
    r = r / (1.0 + 0.18 * (r < 0 ? -r : r));
    masterL[i] = l;
    masterR[i] = r;

    const al = l < 0 ? -l : l;
    const ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }

  return peak;
}

function getDrumStyleAtBar(sections: readonly DrumSection[], bar: number): DrumStyle | null {
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (bar >= s.startBar && bar < s.endBar) return s.style;
  }
  return null;
}

// ============================================================================
// Main Deterministic Stereo PCM Renderer
// ============================================================================
export function renderDemoAudioPcm(
  recipe: DemoMusicRecipe,
  sampleRate = 44100,
): DemoAudioPcm {
  const safeRate = Math.max(8000, Math.round(sampleRate));
  const rng = createMulberry32(recipe.seed);

  // Exact SSOT BPM timeline matching @muniplay/core c2s-time
  const rawBpms = recipe.tempoMap.map((t) => ({
    bar: t.bar,
    tick: t.tick ?? 0,
    bpm: t.bpm,
  }));
  const defaultBpm = rawBpms.length > 0 ? rawBpms[0].bpm : 120;
  const bpmTable: BpmChange[] = buildBpmTable(rawBpms, defaultBpm, CHART_RESOLUTION, false);

  const tickToSample = (bar: number, tick: number): number => {
    const ms = resTickToMsec(bpmTable, bar * CHART_RESOLUTION + tick, CHART_RESOLUTION, false);
    return Math.round((ms * safeRate) / 1000.0);
  };

  const endMs = resTickToMsec(bpmTable, recipe.totalBars * CHART_RESOLUTION, CHART_RESOLUTION, false);
  const tailMs = 950;
  const durationMs = endMs + tailMs;
  const totalSamples = Math.max(1, Math.ceil((durationMs * safeRate) / 1000.0));

  const synthL = new Float32Array(totalSamples);
  const synthR = new Float32Array(totalSamples);
  const masterL = new Float32Array(totalSamples);
  const masterR = new Float32Array(totalSamples);

  // 1. Render Bass Sections (PolyBLEP saw/square + sine sub)
  for (let s = 0; s < recipe.bassSections.length; s++) {
    const sec = recipe.bassSections[s];
    const vel = sec.velocity ?? 0.34;
    for (let b = 0; b < sec.lengthBars; b++) {
      const bar = sec.bar + b;
      if (sec.pattern === 'sustained') {
        const s0 = tickToSample(bar, 0);
        const s1 = tickToSample(bar, 360);
        renderPolyBlepBassNote(synthL, synthR, s0, s1 - s0, midiToFreq(sec.rootMidi), safeRate, vel);
      } else if (sec.pattern === 'eighth') {
        for (let step = 0; step < 8; step++) {
          const tick = step * 48;
          const s0 = tickToSample(bar, tick);
          const s1 = tickToSample(bar, tick + 34);
          const midi = step === 7 ? sec.rootMidi + 2 : sec.rootMidi;
          renderPolyBlepBassNote(synthL, synthR, s0, s1 - s0, midiToFreq(midi), safeRate, vel);
        }
      } else if (sec.pattern === 'octave') {
        for (let step = 0; step < 8; step++) {
          const tick = step * 48;
          const s0 = tickToSample(bar, tick);
          const s1 = tickToSample(bar, tick + 32);
          const midi = (step & 1) === 0 ? sec.rootMidi : sec.rootMidi + 12;
          renderPolyBlepBassNote(synthL, synthR, s0, s1 - s0, midiToFreq(midi), safeRate, vel);
        }
      } else {
        // 'arp' 16th energetic pulse
        const arpOffsets = [0, 12, 7, 12, 0, 12, 10, 12];
        for (let step = 0; step < 8; step++) {
          const tick = step * 48;
          const s0 = tickToSample(bar, tick);
          const s1 = tickToSample(bar, tick + 30);
          renderPolyBlepBassNote(
            synthL,
            synthR,
            s0,
            s1 - s0,
            midiToFreq(sec.rootMidi + arpOffsets[step]),
            safeRate,
            vel * 0.95,
          );
        }
      }
    }
  }

  // 2. Render Chord Sections (detuned PolyBLEP saw stacks)
  for (let s = 0; s < recipe.chordSections.length; s++) {
    const sec = recipe.chordSections[s];
    const baseVel = (sec.velocity ?? 0.22) / Math.max(1, Math.sqrt(sec.midis.length));
    for (let b = 0; b < sec.lengthBars; b++) {
      const bar = sec.bar + b;
      if (sec.rhythm === 'pad') {
        const s0 = tickToSample(bar, 0);
        const s1 = tickToSample(bar, 368);
        for (let m = 0; m < sec.midis.length; m++) {
          const pan = sec.midis.length > 1 ? (m / (sec.midis.length - 1)) * 1.1 - 0.55 : 0;
          renderPolyBlepChordNote(
            synthL,
            synthR,
            s0,
            s1 - s0,
            midiToFreq(sec.midis[m]),
            safeRate,
            baseVel,
            pan,
            false,
          );
        }
      } else if (sec.rhythm === 'stabs') {
        const stabTicks = [0, 72, 144, 240, 312];
        for (let st = 0; st < stabTicks.length; st++) {
          const tick = stabTicks[st];
          const s0 = tickToSample(bar, tick);
          const s1 = tickToSample(bar, tick + 42);
          for (let m = 0; m < sec.midis.length; m++) {
            const pan = sec.midis.length > 1 ? (m / (sec.midis.length - 1)) * 1.2 - 0.6 : 0;
            renderPolyBlepChordNote(
              synthL,
              synthR,
              s0,
              s1 - s0,
              midiToFreq(sec.midis[m]),
              safeRate,
              baseVel * 1.05,
              pan,
              true,
            );
          }
        }
      } else {
        // 'gate' rhythmic trance-gate 8ths
        for (let step = 0; step < 8; step++) {
          if (step === 2 || step === 5) continue;
          const tick = step * 48;
          const s0 = tickToSample(bar, tick);
          const s1 = tickToSample(bar, tick + 34);
          for (let m = 0; m < sec.midis.length; m++) {
            const pan = sec.midis.length > 1 ? (m / (sec.midis.length - 1)) * 1.3 - 0.65 : 0;
            renderPolyBlepChordNote(
              synthL,
              synthR,
              s0,
              s1 - s0,
              midiToFreq(sec.midis[m]),
              safeRate,
              baseVel * 0.95,
              pan,
              true,
            );
          }
        }
      }
    }
  }

  // 3. Render 2-Op FM Lead Melody
  const leadFmRatio = recipe.leadFmRatio ?? 2.0;
  const leadFmIndex = recipe.leadFmIndex ?? 2.6;
  for (let i = 0; i < recipe.leadNotes.length; i++) {
    const n = recipe.leadNotes[i];
    const s0 = tickToSample(n.bar, n.tick);
    const s1 = tickToSample(n.bar, n.tick + n.lengthTicks);
    renderFm2OpNote(
      synthL,
      synthR,
      s0,
      Math.max(64, s1 - s0),
      midiToFreq(n.midi),
      safeRate,
      (n.velocity ?? 0.32),
      n.pan ?? 0.0,
      leadFmRatio,
      leadFmIndex,
      false,
    );
  }

  // 4. Render 2-Op FM Bell/Sparkle Counter-Melody
  if (recipe.bellNotes) {
    const bellFmRatio = recipe.bellFmRatio ?? 3.5;
    const bellFmIndex = recipe.bellFmIndex ?? 4.2;
    for (let i = 0; i < recipe.bellNotes.length; i++) {
      const n = recipe.bellNotes[i];
      const s0 = tickToSample(n.bar, n.tick);
      const s1 = tickToSample(n.bar, n.tick + n.lengthTicks);
      renderFm2OpNote(
        synthL,
        synthR,
        s0,
        Math.max(64, s1 - s0),
        midiToFreq(n.midi),
        safeRate,
        (n.velocity ?? 0.2),
        n.pan ?? ((i & 1) === 0 ? -0.45 : 0.45),
        bellFmRatio,
        bellFmIndex,
        true,
      );
    }
  }

  // 5. Stamp Synthesized Drum Kit Directly onto Master Bus (keeps kick/snare transients razor sharp!)
  const drums = buildDrumKit(safeRate, rng);
  for (let bar = 0; bar < recipe.totalBars; bar++) {
    const style = getDrumStyleAtBar(recipe.drumSections, bar);
    if (!style) continue;

    if (style === 'intro') {
      // Four-on-the-floor pulse + light closed hats
      for (let b = 0; b < 4; b++) {
        stampMono(masterL, masterR, drums.kick, tickToSample(bar, b * 96), 0.56, 0.56);
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, b * 96 + 48), 0.2, 0.24);
      }
      if ((bar & 3) === 3) {
        stampMono(masterL, masterR, drums.snare, tickToSample(bar, 288), 0.42, 0.42);
        stampMono(masterL, masterR, drums.snare, tickToSample(bar, 336), 0.48, 0.48);
      }
    } else if (style === 'drive') {
      for (let b = 0; b < 4; b++) {
        stampMono(masterL, masterR, drums.kick, tickToSample(bar, b * 96), 0.68, 0.68);
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, b * 96 + 24), 0.14, 0.18);
        stampMono(masterL, masterR, drums.hatOpen, tickToSample(bar, b * 96 + 48), 0.24, 0.2);
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, b * 96 + 72), 0.18, 0.14);
      }
      stampMono(masterL, masterR, drums.snare, tickToSample(bar, 96), 0.56, 0.52);
      stampMono(masterL, masterR, drums.clap, tickToSample(bar, 96), 0.25, 0.32);
      stampMono(masterL, masterR, drums.snare, tickToSample(bar, 288), 0.56, 0.52);
      stampMono(masterL, masterR, drums.clap, tickToSample(bar, 288), 0.25, 0.32);
    } else if (style === 'halftime') {
      stampMono(masterL, masterR, drums.kick, tickToSample(bar, 0), 0.72, 0.72);
      stampMono(masterL, masterR, drums.kick, tickToSample(bar, 144), 0.58, 0.58);
      stampMono(masterL, masterR, drums.snare, tickToSample(bar, 192), 0.62, 0.62);
      stampMono(masterL, masterR, drums.clap, tickToSample(bar, 192), 0.32, 0.28);
      for (let step = 0; step < 8; step++) {
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, step * 48), 0.16, 0.2);
      }
    } else if (style === 'break') {
      // Sparse atmospheric pulses + snare build on last bar
      stampMono(masterL, masterR, drums.kick, tickToSample(bar, 0), 0.52, 0.52);
      stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, 96), 0.18, 0.18);
      stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, 288), 0.18, 0.18);
      if ((bar & 1) === 1) {
        stampMono(masterL, masterR, drums.clap, tickToSample(bar, 192), 0.34, 0.34);
        stampMono(masterL, masterR, drums.snare, tickToSample(bar, 336), 0.4, 0.4);
      }
    } else if (style === 'climax') {
      // High-energy 16th-driven drum & bass / hardcore arcade kick-snare
      for (let b = 0; b < 4; b++) {
        stampMono(masterL, masterR, drums.kick, tickToSample(bar, b * 96), 0.76, 0.76);
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, b * 96 + 24), 0.17, 0.21);
        stampMono(masterL, masterR, drums.hatOpen, tickToSample(bar, b * 96 + 48), 0.28, 0.24);
        stampMono(masterL, masterR, drums.hatClosed, tickToSample(bar, b * 96 + 72), 0.21, 0.17);
      }
      stampMono(masterL, masterR, drums.snare, tickToSample(bar, 96), 0.62, 0.58);
      stampMono(masterL, masterR, drums.clap, tickToSample(bar, 96), 0.34, 0.38);
      stampMono(masterL, masterR, drums.snare, tickToSample(bar, 288), 0.62, 0.58);
      stampMono(masterL, masterR, drums.clap, tickToSample(bar, 288), 0.34, 0.38);
      if ((bar & 3) === 3) {
        // Energetic 16th fill at end of 4-bar phrase
        stampMono(masterL, masterR, drums.snare, tickToSample(bar, 312), 0.46, 0.5);
        stampMono(masterL, masterR, drums.snare, tickToSample(bar, 336), 0.54, 0.5);
        stampMono(masterL, masterR, drums.kick, tickToSample(bar, 360), 0.65, 0.65);
      }
    } else if (style === 'outro') {
      stampMono(masterL, masterR, drums.kick, tickToSample(bar, 0), 0.65, 0.65);
      stampMono(masterL, masterR, drums.hatOpen, tickToSample(bar, 0), 0.3, 0.3);
    }
  }

  // 6. Fused SVF + Stereo Chorus + Ping-Pong Delay + Drum Sum + Soft Saturation
  const beatMs = 60000 / defaultBpm;
  const delayBeats = recipe.delayBeats ?? 0.75;
  const delaySamplesL = Math.max(256, Math.round(((beatMs * delayBeats) / 1000) * safeRate));
  const delaySamplesR = Math.max(256, Math.round(((beatMs * (delayBeats * 0.6667)) / 1000) * safeRate));
  const peak = processMasterBusFused(
    synthL,
    synthR,
    masterL,
    masterR,
    safeRate,
    recipe.filterCutoffHz ?? 4200,
    recipe.filterResonance ?? 1.45,
    delaySamplesL,
    delaySamplesR,
    recipe.delayFeedback ?? 0.34,
    recipe.delayMix ?? 0.24,
    recipe.chorusMix ?? 0.18,
    recipe.masterGain ?? 1.0,
  );

  // 7. Peak-Normalize to [-0.96, +0.96]
  const targetPeak = 0.96;
  if (peak > 1e-6) {
    const scale = targetPeak / peak;
    for (let i = 0; i < totalSamples; i++) {
      masterL[i] *= scale;
      masterR[i] *= scale;
    }
  }

  return {
    left: masterL,
    right: masterR,
    sampleRate: safeRate,
    durationMs,
  };
}

// ============================================================================
// Fast BPM-Timeline-Locked Stereo DSP Rhythmic Guide Track (< 60ms for 160s)
// ============================================================================
interface GuideVoiceBank {
  readonly sampleRate: number;
  readonly drums: DrumKitBuffers;
  readonly bassLow: readonly Float32Array[]; // 4 progression roots
  readonly bassHigh: readonly Float32Array[]; // +12 octave roots
  readonly chordL: readonly Float32Array[]; // 4 stereo chord stabs (L)
  readonly chordR: readonly Float32Array[]; // 4 stereo chord stabs (R)
  readonly barPing: Float32Array;
}

const GUIDE_PROGRESSIONS: ReadonlyArray<{
  readonly bassMidis: readonly [number, number, number, number];
  readonly chords: readonly [
    readonly number[],
    readonly number[],
    readonly number[],
    readonly number[],
  ];
}> = [
  // D minor (energetic arcade)
  {
    bassMidis: [38, 34, 36, 33],
    chords: [
      [62, 65, 69, 72],
      [58, 62, 65, 69],
      [60, 64, 67, 72],
      [57, 60, 64, 69],
    ],
  },
  // F# minor (trance / cyber)
  {
    bassMidis: [42, 38, 40, 37],
    chords: [
      [66, 69, 73, 76],
      [62, 66, 69, 73],
      [64, 68, 71, 76],
      [61, 64, 68, 73],
    ],
  },
  // C minor (dramatic boss)
  {
    bassMidis: [36, 32, 34, 31],
    chords: [
      [60, 63, 67, 70],
      [56, 60, 63, 67],
      [58, 62, 65, 70],
      [55, 58, 62, 67],
    ],
  },
  // A minor (bright uplifting)
  {
    bassMidis: [33, 41, 36, 43],
    chords: [
      [57, 60, 64, 69],
      [60, 65, 69, 72],
      [60, 64, 67, 72],
      [59, 62, 67, 71],
    ],
  },
];

const STAB_FRACS_TIER3 = [0, 0.375, 0.75] as const;
const STAB_FRACS_TIER2 = [0, 0.5] as const;

const guideBankCache = new Map<string, GuideVoiceBank>();
const guideDrumCache = new Map<number, DrumKitBuffers>();

function getOrBuildGuideDrums(sampleRate: number): DrumKitBuffers {
  const cached = guideDrumCache.get(sampleRate);
  if (cached) return cached;
  const rng = createMulberry32(0x51a7c0de);
  const full = buildDrumKit(sampleRate, rng);
  // Trim tails cleanly for tight punchy rhythmic guide stamping (< 25ms synthesis)
  const trimmed: DrumKitBuffers = {
    kick: full.kick.subarray(0, Math.min(full.kick.length, Math.floor(sampleRate * 0.16))),
    snare: full.snare.subarray(0, Math.min(full.snare.length, Math.floor(sampleRate * 0.12))),
    hatClosed: full.hatClosed.subarray(0, Math.min(full.hatClosed.length, Math.floor(sampleRate * 0.038))),
    hatOpen: full.hatOpen.subarray(0, Math.min(full.hatOpen.length, Math.floor(sampleRate * 0.095))),
    clap: full.clap.subarray(0, Math.min(full.clap.length, Math.floor(sampleRate * 0.11))),
  };
  guideDrumCache.set(sampleRate, trimmed);
  return trimmed;
}

function getOrBuildGuideBank(sampleRate: number, keyIdx: number): GuideVoiceBank {
  const safeKey = ((keyIdx % GUIDE_PROGRESSIONS.length) + GUIDE_PROGRESSIONS.length) % GUIDE_PROGRESSIONS.length;
  const cacheKey = `${sampleRate}:${safeKey}`;
  const cached = guideBankCache.get(cacheKey);
  if (cached) return cached;

  const prog = GUIDE_PROGRESSIONS[safeKey];
  const drums = getOrBuildGuideDrums(sampleRate);

  // Pre-render 4 bass root pulses + 4 octave pulses (~120ms each)
  const bassSamples = Math.max(256, Math.floor(sampleRate * 0.12));
  const bassLow: Float32Array[] = [];
  const bassHigh: Float32Array[] = [];
  for (let p = 0; p < 4; p++) {
    const lowL = new Float32Array(bassSamples);
    const lowR = new Float32Array(bassSamples);
    renderPolyBlepBassNote(
      lowL,
      lowR,
      0,
      Math.floor(bassSamples * 0.78),
      midiToFreq(prog.bassMidis[p]),
      sampleRate,
      0.42,
    );
    bassLow.push(lowL);

    const hiL = new Float32Array(bassSamples);
    const hiR = new Float32Array(bassSamples);
    renderPolyBlepBassNote(
      hiL,
      hiR,
      0,
      Math.floor(bassSamples * 0.7),
      midiToFreq(prog.bassMidis[p] + 12),
      sampleRate,
      0.34,
    );
    bassHigh.push(hiL);
  }

  // Pre-render 4 stereo chord stabs (~155ms each, warm low-passed detuned saw stack)
  const chordSamples = Math.max(512, Math.floor(sampleRate * 0.155));
  const chordL: Float32Array[] = [];
  const chordR: Float32Array[] = [];
  for (let p = 0; p < 4; p++) {
    const cL = new Float32Array(chordSamples);
    const cR = new Float32Array(chordSamples);
    const midis = prog.chords[p];
    const gain = 0.28 / Math.sqrt(midis.length);
    for (let m = 0; m < midis.length; m++) {
      const pan = midis.length > 1 ? (m / (midis.length - 1)) * 1.8 - 0.9 : 0;
      renderPolyBlepChordNote(
        cL,
        cR,
        0,
        Math.floor(chordSamples * 0.56),
        midiToFreq(midis[m]),
        sampleRate,
        gain,
        pan,
        true,
      );
    }
    // Warm 1-pole smoothing + subtle 6ms Haas stereo widening on chord stab
    const haas = Math.max(16, Math.floor(sampleRate * 0.006));
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < chordSamples; i++) {
      lpL += (cL[i] - lpL) * 0.38;
      lpR += (cR[i] - lpR) * 0.38;
      cL[i] = lpL;
      cR[i] = lpR;
    }
    for (let i = chordSamples - 1; i >= haas; i--) {
      cR[i] = cR[i - haas];
    }
    for (let i = 0; i < haas; i++) {
      cR[i] = 0;
    }
    chordL.push(cL);
    chordR.push(cR);
  }

  // Crisp downbeat bell ping (~90ms)
  const pingLen = Math.max(128, Math.floor(sampleRate * 0.09));
  const barPing = new Float32Array(pingLen);
  const pingFreq = midiToFreq(prog.chords[0][0] + 12);
  let pPhase = 0;
  let mPhase = 0;
  const pInc = pingFreq / sampleRate;
  const mInc = (pingFreq * 2.0) / sampleRate;
  for (let i = 0; i < pingLen; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 32.0);
    const mod = fastSinPhase(mPhase) * 0.35 * Math.exp(-t * 48.0);
    barPing[i] = fastSinPhase(pPhase + mod + 4.0) * env * 0.24;
    pPhase += pInc;
    mPhase += mInc;
  }

  const bank: GuideVoiceBank = {
    sampleRate,
    drums,
    bassLow,
    bassHigh,
    chordL,
    chordR,
    barPing,
  };
  guideBankCache.set(cacheKey, bank);
  return bank;
}

function stampStereo(
  left: Float32Array,
  right: Float32Array,
  bufL: Float32Array,
  bufR: Float32Array,
  startSample: number,
  gain: number,
): void {
  const total = left.length;
  if (startSample < 0 || startSample >= total) return;
  const end = Math.min(total, startSample + bufL.length);
  const len = end - startSample;
  for (let i = 0; i < len; i++) {
    left[startSample + i] += bufL[i] * gain;
    right[startSample + i] += bufR[i] * gain;
  }
}

/**
 * Synthesizes a fast, BPM-timeline-locked Stereo DSP Rhythmic Guide Track directly from
 * a parsed `ChartData` (following its exact `bpmTable`, `barLines`, and local note density).
 * Designed to complete in < 60ms even for full 150s+ official charts.
 */
export function synthesizeChartGuidePcm(chart: ChartData, sampleRate = 22050): DemoAudioPcm {
  const safeRate = Math.max(8000, Math.round(sampleRate));
  const finalMs = Math.max(4000, Number.isFinite(chart.finalMsec) ? chart.finalMsec : 12000);
  // Cap guide synthesis length safely at 240s to stay fast and memory-bounded
  const cappedFinalMs = Math.min(240_000, finalMs);
  const durationMs = cappedFinalMs + 1200;
  const totalSamples = Math.max(1, Math.ceil((durationMs * safeRate) / 1000.0));

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Choose deterministic musical key from chart metadata / BPM
  const titleStr = chart.header.title || chart.header.creator || '';
  let keyHash = Math.round(chart.bpmTable[0]?.bpm ?? 140) * 31 + chart.notes.length;
  for (let i = 0; i < titleStr.length; i++) {
    keyHash = (keyHash * 33 + titleStr.charCodeAt(i)) | 0;
  }
  const bank = getOrBuildGuideBank(safeRate, Math.abs(keyHash));
  const { drums } = bank;

  // Build ordered measure boundaries from chart.barLines (major timeline-0 bars) or bpmTable
  const barStartsMs: number[] = [];
  if (chart.barLines && chart.barLines.length >= 2) {
    for (let i = 0; i < chart.barLines.length; i++) {
      const bl = chart.barLines[i];
      if (bl.isMajor && bl.timelineId === 0 && bl.msec >= 0 && bl.msec <= cappedFinalMs + 2000) {
        if (barStartsMs.length === 0 || bl.msec - barStartsMs[barStartsMs.length - 1] > 50) {
          barStartsMs.push(bl.msec);
        }
      }
    }
  }

  if (barStartsMs.length < 2) {
    barStartsMs.length = 0;
    const bpmTable =
      chart.bpmTable.length > 0
        ? chart.bpmTable
        : buildBpmTable([{ bar: 0, tick: 0, bpm: 140 }], 140, CHART_RESOLUTION, false);
    for (let bar = 0; bar < 600; bar++) {
      const ms = resTickToMsec(bpmTable, bar * CHART_RESOLUTION, CHART_RESOLUTION, false);
      barStartsMs.push(ms);
      if (ms > cappedFinalMs + 500) break;
    }
  }

  // Ensure terminal boundary covers cappedFinalMs
  const lastBarMs = barStartsMs[barStartsMs.length - 1] ?? 0;
  if (lastBarMs < cappedFinalMs) {
    const prevSpan =
      barStartsMs.length >= 2
        ? Math.max(400, barStartsMs[barStartsMs.length - 1] - barStartsMs[barStartsMs.length - 2])
        : 1600;
    let cursor = lastBarMs + prevSpan;
    while (cursor <= cappedFinalMs + prevSpan && barStartsMs.length < 700) {
      barStartsMs.push(cursor);
      cursor += prevSpan;
    }
  }

  const notes = chart.notes;
  const firstNoteMs = chart.firstMsec > 0 ? chart.firstMsec : (notes[0]?.msec ?? 0);
  const msToSample = (ms: number): number => Math.round((ms * safeRate) / 1000.0);

  let noteCursor = 0;
  const numBars = Math.max(0, barStartsMs.length - 1);

  for (let b = 0; b < numBars; b++) {
    const barStart = barStartsMs[b];
    const barEnd = barStartsMs[b + 1];
    const barDur = barEnd - barStart;
    if (barDur < 120 || barStart > cappedFinalMs + 300) continue;

    while (noteCursor < notes.length && notes[noteCursor].msec < barStart) {
      noteCursor++;
    }
    let notesInBar = 0;
    let scan = noteCursor;
    while (scan < notes.length && notes[scan].msec < barEnd) {
      notesInBar++;
      scan++;
    }

    const chordIdx = b & 3;
    const isPreRoll = barEnd <= firstNoteMs && firstNoteMs - barStart <= barDur * 2.5;

    if (notesInBar === 0 && !isPreRoll) {
      // Quiet atmospheric pulse during empty breaks inside the song (after first note, before end)
      if (barStart > firstNoteMs && barStart < cappedFinalMs) {
        stampMono(left, right, drums.hatClosed, msToSample(barStart), 0.16, 0.16);
        stampMono(left, right, drums.hatClosed, msToSample(barStart + barDur * 0.5), 0.14, 0.14);
      }
      continue;
    }

    if (isPreRoll) {
      // Crisp 4-beat count-in click/hat before first note
      for (let beat = 0; beat < 4; beat++) {
        const s = msToSample(barStart + barDur * (beat * 0.25));
        stampMono(left, right, beat === 0 ? bank.barPing : drums.hatClosed, s, 0.45, 0.45);
      }
      continue;
    }

    // Energy tier: 1 = light, 2 = medium groove, 3 = high-density climax
    const tier = notesInBar >= 14 ? 3 : notesInBar >= 5 ? 2 : 1;

    // Bar downbeat shimmer every 4-bar phrase
    if ((b & 3) === 0) {
      stampMono(left, right, bank.barPing, msToSample(barStart), 0.36, 0.42);
    }

    // 4-on-the-floor Kick + Backbeat Snare/Clap + Hi-Hats
    for (let beat = 0; beat < 4; beat++) {
      const beatMs = barStart + barDur * (beat * 0.25);
      const beatSample = msToSample(beatMs);
      const kickGain = tier === 3 ? 0.68 : tier === 2 ? 0.58 : 0.46;
      stampMono(left, right, drums.kick, beatSample, kickGain, kickGain);

      // Offbeat 8th hi-hat (alternating stereo width)
      const eighthSample = msToSample(beatMs + barDur * 0.125);
      if (tier === 3) {
        stampMono(left, right, drums.hatOpen, eighthSample, 0.28, 0.16);
        stampMono(left, right, drums.hatClosed, msToSample(beatMs + barDur * 0.0625), 0.11, 0.22);
        stampMono(left, right, drums.hatClosed, msToSample(beatMs + barDur * 0.1875), 0.22, 0.11);
      } else if (tier === 2) {
        stampMono(left, right, drums.hatClosed, eighthSample, 0.16, 0.28);
      } else {
        stampMono(left, right, drums.hatClosed, eighthSample, 0.13, 0.2);
      }

      // Snare / clap on beats 2 and 4
      if ((beat === 1 || beat === 3) && tier >= 2) {
        const snGain = tier === 3 ? 0.52 : 0.42;
        stampMono(left, right, drums.snare, beatSample, snGain, snGain * 0.94);
        if (tier === 3) {
          stampMono(left, right, drums.clap, beatSample, 0.26, 0.32);
        }
      }
    }

    // Bass pulse locked to 4ths/8ths
    if (tier === 1) {
      stampMono(left, right, bank.bassLow[chordIdx], msToSample(barStart), 0.42, 0.42);
      stampMono(left, right, bank.bassLow[chordIdx], msToSample(barStart + barDur * 0.5), 0.38, 0.38);
    } else {
      const bassSteps = tier === 3 ? 8 : 4;
      const stepFrac = 1.0 / bassSteps;
      const g = tier === 3 ? 0.5 : 0.44;
      for (let step = 0; step < bassSteps; step++) {
        const s = msToSample(barStart + barDur * (step * stepFrac));
        const buf = (step & 1) === 0 ? bank.bassLow[chordIdx] : bank.bassHigh[chordIdx];
        stampMono(left, right, buf, s, g, g);
      }
    }

    // Stereo Synth Chord Stabs on rhythmic syncopation
    if (tier >= 2) {
      const stabFracs = tier === 3 ? STAB_FRACS_TIER3 : STAB_FRACS_TIER2;
      const stabGain = tier === 3 ? 0.68 : 0.52;
      for (let st = 0; st < stabFracs.length; st++) {
        stampStereo(
          left,
          right,
          bank.chordL[chordIdx],
          bank.chordR[chordIdx],
          msToSample(barStart + barDur * stabFracs[st]),
          stabGain,
        );
      }
    } else {
      stampStereo(left, right, bank.chordL[chordIdx], bank.chordR[chordIdx], msToSample(barStart), 0.42);
    }
  }

  // Single-pass soft-clip + peak measurement + normalization
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    let l = left[i];
    let r = right[i];
    l = l / (1.0 + 0.22 * (l < 0 ? -l : l));
    r = r / (1.0 + 0.22 * (r < 0 ? -r : r));
    left[i] = l;
    right[i] = r;
    const al = l < 0 ? -l : l;
    const ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }

  if (peak > 1e-6) {
    const scale = 0.88 / peak;
    for (let i = 0; i < totalSamples; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  return {
    left,
    right,
    sampleRate: safeRate,
    durationMs,
  };
}

/**
 * Generates a browser `AudioBuffer` containing a BPM-timeline-locked stereo DSP rhythmic
 * guide track for any parsed `ChartData`. Returns `null` cleanly if `AudioBuffer` is
 * unavailable in the runtime environment.
 */
export function synthesizeChartGuideAudio(chart: ChartData, sampleRate = 22050): AudioBuffer | null {
  if (typeof AudioBuffer !== 'function') {
    return null;
  }
  const pcm = synthesizeChartGuidePcm(chart, sampleRate);
  try {
    const buf = new AudioBuffer({
      length: pcm.left.length,
      numberOfChannels: 2,
      sampleRate: pcm.sampleRate,
    });
    buf.getChannelData(0).set(pcm.left);
    buf.getChannelData(1).set(pcm.right);
    return buf;
  } catch {
    return null;
  }
}
