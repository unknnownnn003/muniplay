import type { BassSection, ChordSection, DemoMusicRecipe, SynthNoteEvent } from './dsp.js';
import { HYPERION_120_C2S } from './hyperion-120-c2s.js';

export { HYPERION_120_C2S };

/**
 * Deterministic stereo DSP music recipe for Hyperion 120 (180 BPM, 52 bars, ~70s).
 * High-energy F# minor arcade speedcore/trance progression locked to every chart section.
 */
export const HYPERION_120_RECIPE: DemoMusicRecipe = (() => {
  // Dramatic F# minor anthem progression: F#m -> Dmaj7 -> E6 -> C#m7 / Bm7 -> C#7
  const progRoots = [42, 38, 40, 37, 42, 38, 35, 37]; // F#2, D2, E2, C#2, F#2, D2, B1, C#2
  const progChords: readonly (readonly number[])[] = [
    [54, 57, 61, 66], // F#m
    [50, 54, 57, 61], // Dmaj7
    [52, 56, 59, 64], // E
    [49, 52, 56, 61], // C#m
    [54, 57, 61, 66], // F#m
    [50, 54, 57, 61], // Dmaj7
    [47, 50, 54, 59], // Bm
    [49, 53, 56, 61], // C#
  ];

  const bassSections: BassSection[] = [];
  const chordSections: ChordSection[] = [];
  for (let bar = 1; bar <= 51; bar++) {
    const idx = (bar - 1) & 7;
    const isDrop = bar === 29;
    const isClimax = bar >= 30;
    bassSections.push({
      bar,
      lengthBars: 1,
      rootMidi: progRoots[idx],
      pattern: isDrop ? 'sustained' : isClimax ? 'arp' : bar >= 19 ? 'octave' : 'eighth',
      velocity: isClimax ? 0.36 : 0.32,
    });
    chordSections.push({
      bar,
      lengthBars: 1,
      midis: progChords[idx],
      rhythm: isDrop ? 'pad' : isClimax ? 'gate' : 'stabs',
      velocity: isClimax ? 0.24 : 0.19,
    });
  }
  chordSections.push({ bar: 52, lengthBars: 1, midis: [54, 57, 61, 66], rhythm: 'pad', velocity: 0.28 });

  const leadNotes: SynthNoteEvent[] = [];
  const bellNotes: SynthNoteEvent[] = [];

  // Soaring 180 BPM arcade trance lead motifs in F# minor
  const leadA = [
    [0, 48, 78],
    [48, 48, 81],
    [96, 48, 85],
    [144, 48, 83],
    [192, 48, 81],
    [240, 48, 78],
    [288, 48, 76],
    [336, 48, 78],
  ] as const;
  const leadB = [
    [0, 48, 74],
    [48, 48, 78],
    [96, 48, 81],
    [144, 48, 85],
    [192, 96, 88],
    [288, 48, 85],
    [336, 48, 83],
  ] as const;
  const leadClimax = [
    [0, 24, 85],
    [24, 24, 83],
    [48, 24, 81],
    [72, 24, 85],
    [96, 48, 88],
    [144, 48, 85],
    [192, 48, 90],
    [240, 48, 88],
    [288, 48, 85],
    [336, 48, 83],
  ] as const;

  for (let bar = 1; bar <= 51; bar++) {
    const motif = bar >= 37 ? leadClimax : (bar & 1) === 1 ? leadA : leadB;
    for (let i = 0; i < motif.length; i++) {
      const [tick, len, midi] = motif[i];
      leadNotes.push({
        bar,
        tick,
        lengthTicks: Math.max(18, len - 4),
        midi,
        velocity: bar >= 30 ? 0.34 : 0.29,
        pan: ((bar + i) & 1) === 0 ? -0.25 : 0.25,
      });
    }
    // High crystalline FM bells during AirWeave (9..18), AirCrush (19..28), and Finale (37..51)
    if ((bar >= 9 && bar <= 28) || bar >= 37) {
      const chord = progChords[(bar - 1) & 7];
      for (let b = 0; b < 4; b++) {
        bellNotes.push({
          bar,
          tick: b * 96,
          lengthTicks: 48,
          midi: chord[b % chord.length] + 24,
          velocity: 0.19,
          pan: (b & 1) === 0 ? -0.6 : 0.6,
        });
      }
    }
  }
  leadNotes.push({ bar: 52, tick: 0, lengthTicks: 320, midi: 90, velocity: 0.38, pan: 0 });
  bellNotes.push({ bar: 52, tick: 0, lengthTicks: 320, midi: 102, velocity: 0.26, pan: 0 });

  return {
    seed: 0x48595031, // "HYP1"
    totalBars: 53,
    tempoMap: [{ bar: 0, tick: 0, bpm: 180 }],
    bassSections,
    chordSections,
    leadNotes,
    bellNotes,
    drumSections: [
      { startBar: 0, endBar: 1, style: 'intro' },
      { startBar: 1, endBar: 9, style: 'drive' },
      { startBar: 9, endBar: 19, style: 'climax' },
      { startBar: 19, endBar: 29, style: 'climax' },
      { startBar: 29, endBar: 30, style: 'break' },
      { startBar: 30, endBar: 52, style: 'climax' },
      { startBar: 52, endBar: 53, style: 'outro' },
    ],
    leadFmRatio: 2.0,
    leadFmIndex: 3.0,
    bellFmRatio: 3.5,
    bellFmIndex: 4.5,
    filterCutoffHz: 5100,
    filterResonance: 1.65,
    delayBeats: 0.75,
    delayFeedback: 0.35,
    delayMix: 0.23,
    chorusMix: 0.18,
    masterGain: 1.0,
  };
})();
