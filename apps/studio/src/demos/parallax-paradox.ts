import type { BassSection, ChordSection, DemoMusicRecipe, SynthNoteEvent } from './dsp.js';

/**
 * Builds Demo 2 — Parallax Paradox (`.c2s`), 150 BPM with BPM shifts `75 -> 300 -> 120 -> 150`
 * (~57s). Proves BPM does NOT change visual scroll velocity while showcasing `SFL` step speedups,
 * `0.0x` freeze stops (`STP`/`SFL 0`), `-1.0x` reverse scroll, `SLP`+`SLA` split left/right
 * multi-timeline choreography, and `DCM` instantaneous Z-expansion/compression gates.
 */
function buildParallaxParadoxC2s(): string {
  const lines: string[] = [
    'VERSION\t1.11.00\t1.11.00',
    'MUSIC\t9002',
    'SEQUENCEID\t0',
    'DIFFICULT\t03',
    'LEVEL\t13.8',
    'CREATOR\tMuniPlay Studio',
    'BPM_DEF\t150.000\t150.000\t75.000\t300.000',
    'MET_DEF\t4\t4',
    'RESOLUTION\t384',
    'CLK_DEF\t384',
    'PROGJUDGE_BPM\t240.000',
    'PROGJUDGE_AER\t0.999',
    'TUTORIAL\t0',
    // Dramatic BPM shifts: 150 -> 75 -> 300 -> 120 -> 150
    'BPM\t0\t0\t150.000',
    'BPM\t8\t0\t75.000',
    'BPM\t12\t0\t300.000',
    'BPM\t20\t0\t120.000',
    'BPM\t26\t0\t150.000',
    'MET\t0\t0\t4\t4',
    'CLK\t0\t0',
    'CLK\t0\t96',
    'CLK\t0\t192',
    'CLK\t0\t288',

    // =========================================================================
    // Composition Events: SFL, STP, Reverse SFL, SLP+SLA Split, DCM Gates
    // =========================================================================

    // Act I (Bars 4–7, 150 BPM): SFL step speedups & slowdowns
    'SFL\t4\t0\t192\t1.500',
    'SFL\t4\t192\t192\t2.000',
    'SFL\t5\t192\t192\t0.500',
    'SFL\t6\t0\t192\t1.750',
    'SFL\t6\t192\t192\t0.650',
    'SFL\t7\t0\t192\t1.500',

    // Act II (Bars 8–11, 75 BPM):
    // Bars 8–9 intentionally have NO Soflan to prove BPM=75 does NOT slow visual scroll!
    // Bars 10–11 introduce 0.0x freeze stops (STP & SFL 0.0)
    'STP\t10\t0\t144',
    'SFL\t10\t192\t96\t2.000',
    'SFL\t11\t0\t96\t0.000',
    'SFL\t11\t144\t144\t1.600',

    // Act III (Bars 12–19, 300 BPM):
    // Bars 12–13 intentionally have NO Soflan to prove BPM=300 does NOT speed visual scroll!
    // Bars 14–15: -1.0x Reverse Scroll (tests triangle winding flip on holds/slides/ribbons!)
    'SFL\t14\t0\t384\t-1.000',
    'SFL\t15\t0\t192\t-1.000',
    'SFL\t15\t192\t192\t1.800',

    // Bars 16–19: SLP + SLA Split Left/Right Multi-Timeline Choreography!
    // Timeline 1 (Left lanes 0..8): 0.5x slow cruise (bar 16-17) then 0.0x freeze (bar 18)
    // Timeline 2 (Right lanes 8..16): 2.0x high-speed attack (bars 16-19)
    'SLA\t16\t0\t0\t8\t1536\t1',
    'SLA\t16\t0\t8\t8\t1536\t2',
    'SLP\t16\t0\t768\t0.500\t1',
    'SLP\t18\t0\t384\t0.000\t1',
    'SLP\t19\t0\t384\t1.500\t1',
    'SLP\t16\t0\t1536\t2.000\t2',

    // Act IV (Bars 20–25, 120 BPM):
    // Bars 20–23: Swapped Split Left/Right SLA (Left=2.0x on TL3, Right=0.5x on TL4)
    'SLA\t20\t0\t0\t8\t1536\t3',
    'SLA\t20\t0\t8\t8\t1536\t4',
    'SLP\t20\t0\t1536\t2.000\t3',
    'SLP\t20\t0\t1152\t0.500\t4',
    'SLP\t23\t0\t384\t0.000\t4',

    // Bars 24–25: DCM Instantaneous Z-Expansion & Z-Compression Gates!
    'DCM\t24\t0\t192\t2.000',
    'DCM\t24\t192\t192\t0.500',
    'DCM\t25\t0\t192\t1.750',
    'DCM\t25\t192\t192\t0.600',

    // Act V (Bars 26–33, 150 BPM):
    // Bar 26–27: Reverse Scroll drop (-1.0x) -> 0.0x freeze -> 2.0x burst
    'SFL\t26\t192\t192\t-1.000',
    'STP\t27\t96\t96',
    'SFL\t27\t192\t192\t2.000',
    // Bars 28–30: Simultaneous Split SLA + DCM Expansion Gate!
    'SLA\t28\t0\t0\t8\t1152\t5',
    'SLA\t28\t0\t8\t8\t1152\t6',
    'SLP\t28\t0\t1152\t0.500\t5',
    'SLP\t28\t0\t1152\t2.000\t6',
    'DCM\t29\t0\t384\t1.600',
  ];

  // =========================================================================
  // Act I (Bars 1–7, 150 BPM): Baseline groove -> SFL step choreography
  // =========================================================================
  for (let bar = 1; bar <= 3; bar++) {
    lines.push(`CHR\t${bar}\t0\t${(bar & 1) ? 0 : 12}\t4\t${(bar & 1) ? 'RS' : 'LS'}`);
    lines.push(`TAP\t${bar}\t96\t4\t4`);
    lines.push(`TAP\t${bar}\t144\t8\t4`);
    lines.push(`FLK\t${bar}\t192\t${(bar & 1) ? 12 : 0}\t4\t${(bar & 1) ? 'R' : 'L'}`);
    lines.push(`TAP\t${bar}\t240\t6\t4`);
    lines.push(`TAP\t${bar}\t288\t2\t4`);
    lines.push(`TAP\t${bar}\t336\t10\t4`);
  }

  // Bars 4–7: SFL step speedups with slides & air accents
  for (let bar = 4; bar <= 7; bar++) {
    const leftFirst = (bar & 1) === 0;
    lines.push(`HXD\t${bar}\t0\t${leftFirst ? 0 : 12}\t4\t192\tUP`);
    lines.push(`AIR\t${bar}\t192\t${leftFirst ? 0 : 12}\t4\tHLD\tCYN`);
    lines.push(`TAP\t${bar}\t48\t${leftFirst ? 8 : 4}\t4`);
    lines.push(`TAP\t${bar}\t96\t${leftFirst ? 10 : 2}\t4`);
    lines.push(`TAP\t${bar}\t144\t${leftFirst ? 12 : 0}\t4`);
    lines.push(`SLD\t${bar}\t192\t${leftFirst ? 12 : 0}\t4\t96\t6\t4\tSLD`);
    lines.push(`SLC\t${bar}\t288\t6\t4\t96\t${leftFirst ? 0 : 12}\t4\tSLD`);
    lines.push(`FLK\t${bar}\t288\t${leftFirst ? 12 : 0}\t4\t${leftFirst ? 'R' : 'L'}`);
  }

  // =========================================================================
  // Act II (Bars 8–11, 75 BPM): Half-time BPM (constant visual speed!) + Freeze Stops
  // =========================================================================
  for (let bar = 8; bar <= 9; bar++) {
    // 16th-note subdivisions at 75 BPM sound like 8th notes at 150 BPM!
    for (let k = 0; k < 8; k++) {
      const lane = (k * 2) % 14;
      lines.push(`TAP\t${bar}\t${k * 48}\t${lane}\t3`);
    }
    lines.push(`CHR\t${bar}\t0\t0\t16\tCE`);
    lines.push(`AIR\t${bar}\t0\t0\t16\tCHR\tYEL`);
    lines.push(`SLD\t${bar}\t192\t0\t4\t192\t12\t4\tSLD`);
  }

  // Bars 10–11: 0.0x Freeze Stops (STP & SFL 0.0)
  lines.push('CHR\t10\t0\t0\t8\tLC');
  lines.push('CHR\t10\t144\t8\t8\tRC');
  lines.push('AIR\t10\t144\t8\t8\tCHR\tORN');
  lines.push('TAP\t10\t192\t2\t4');
  lines.push('TAP\t10\t240\t6\t4');
  lines.push('TAP\t10\t288\t10\t4');
  lines.push('FLK\t10\t336\t12\t4\tR');

  lines.push('HLD\t11\t0\t4\t8\t144');
  lines.push('AIR\t11\t144\t4\t8\tHLD\tPNK');
  lines.push('TAP\t11\t192\t0\t4');
  lines.push('TAP\t11\t240\t12\t4');
  lines.push('TAP\t11\t288\t4\t4');
  lines.push('TAP\t11\t336\t8\t4');

  // =========================================================================
  // Act III (Bars 12–19, 300 BPM): Double-time BPM + Reverse Scroll + Split SLA
  // =========================================================================
  // Bars 12–13: Constant speed at 300 BPM (half-note & quarter-note phrasing)
  for (let bar = 12; bar <= 13; bar++) {
    lines.push(`TAP\t${bar}\t0\t${bar === 12 ? 0 : 12}\t4`);
    lines.push(`TAP\t${bar}\t96\t4\t4`);
    lines.push(`TAP\t${bar}\t192\t8\t4`);
    lines.push(`FLK\t${bar}\t288\t${bar === 12 ? 12 : 0}\t4\t${bar === 12 ? 'R' : 'L'}`);
  }

  // Bars 14–15: -1.0x Reverse Scroll with Holds, Slides, and AirSlide!
  lines.push('HLD\t14\t0\t0\t4\t384');
  lines.push('SLD\t14\t0\t12\t4\t192\t6\t4\tSLD');
  lines.push('SLC\t14\t192\t6\t4\t192\t12\t4\tSLD');
  lines.push('TAP\t14\t192\t4\t4');
  lines.push('CHR\t15\t0\t0\t16\tBS');
  lines.push('ASD\t15\t0\t0\t16\tCHR\t5.0\t384\t4\t8\t7.0\tVLT');
  lines.push('TAP\t15\t192\t0\t4');
  lines.push('FLK\t15\t288\t12\t4\tR');

  // Bars 16–19: Split Left/Right SLA Choreography (Left TL1 = 0.5x/0.0x vs Right TL2 = 2.0x!)
  for (let bar = 16; bar <= 19; bar++) {
    // Left half (lanes 0..8 -> timelineId 1): slow/frozen holds & slides
    lines.push(`HLD\t${bar}\t0\t0\t4\t288`);
    lines.push(`TAP\t${bar}\t192\t4\t4`);
    // Right half (lanes 8..16 -> timelineId 2): rapid 2.0x attacks!
    lines.push(`CHR\t${bar}\t0\t8\t4\tUP`);
    lines.push(`TAP\t${bar}\t96\t12\t4`);
    lines.push(`TAP\t${bar}\t192\t8\t4`);
    lines.push(`FLK\t${bar}\t288\t12\t4\tR`);
  }

  // =========================================================================
  // Act IV (Bars 20–25, 120 BPM): Swapped Split SLA + DCM Expansion/Compression
  // =========================================================================
  // Bars 20–23: Left TL3 = 2.0x rapid streams vs Right TL4 = 0.5x/0.0x smooth slides
  for (let bar = 20; bar <= 23; bar++) {
    // Left half (lanes 0..8 -> timelineId 3): 2.0x attack stream
    lines.push(`CHR\t${bar}\t0\t0\t4\tLS`);
    lines.push(`TAP\t${bar}\t48\t4\t4`);
    lines.push(`TAP\t${bar}\t96\t0\t4`);
    lines.push(`TAP\t${bar}\t144\t4\t4`);
    lines.push(`TAP\t${bar}\t192\t2\t4`);
    lines.push(`FLK\t${bar}\t288\t0\t4\tL`);
    // Right half (lanes 8..16 -> timelineId 4): 0.5x slow cruise slide
    lines.push(`SLD\t${bar}\t0\t8\t4\t192\t12\t4\tSLD`);
    lines.push(`SLC\t${bar}\t192\t12\t4\t192\t8\t4\tSLD`);
  }

  // Bars 24–25: DCM Instantaneous Z-Expansion (2.0x / 1.75x) & Z-Compression (0.5x / 0.6x)
  lines.push('CHR\t24\t0\t0\t8\tLC');
  lines.push('TAP\t24\t48\t8\t4');
  lines.push('TAP\t24\t96\t12\t4');
  lines.push('TAP\t24\t144\t8\t4');
  lines.push('CHR\t24\t192\t8\t8\tRC');
  lines.push('AIR\t24\t192\t8\t8\tCHR\tCYN');
  lines.push('TAP\t24\t240\t4\t4');
  lines.push('TAP\t24\t288\t0\t4');
  lines.push('FLK\t24\t336\t4\t4\tL');

  lines.push('SLD\t25\t0\t0\t4\t192\t12\t4\tSLD');
  lines.push('ALD\t25\t0\t4\t8\t48\t5.0\t192\t4\t8\t7.0\tCYN');
  lines.push('SLD\t25\t192\t12\t4\t192\t0\t4\tSLD');
  lines.push('ALD\t25\t192\t4\t8\t48\t7.0\t192\t4\t8\t5.0\tPNK');

  // =========================================================================
  // Act V (Bars 26–33, 150 BPM): Reverse Drop + Combined SLA/DCM Climax + Finale
  // =========================================================================
  // Bars 26–27: Reverse scroll + freeze + 2.0x sprint
  lines.push('HXD\t26\t0\t0\t6\t192\tUP');
  lines.push('HXD\t26\t0\t10\t6\t192\tUP');
  lines.push('SLD\t26\t192\t2\t4\t192\t10\t4\tSLD');
  lines.push('TAP\t26\t288\t0\t4');
  lines.push('CHR\t27\t0\t0\t16\tCE');
  lines.push('AIR\t27\t0\t0\t16\tCHR\tRED');
  lines.push('TAP\t27\t192\t0\t4');
  lines.push('TAP\t27\t240\t4\t4');
  lines.push('TAP\t27\t288\t8\t4');
  lines.push('FLK\t27\t336\t12\t4\tR');

  // Bars 28–30: Simultaneous Split SLA (TL5=0.5x vs TL6=2.0x) + DCM 1.6x!
  for (let bar = 28; bar <= 30; bar++) {
    lines.push(`SLD\t${bar}\t0\t0\t4\t192\t4\t4\tSLD`);
    lines.push(`SLC\t${bar}\t192\t4\t4\t192\t0\t4\tSLD`);
    lines.push(`TAP\t${bar}\t0\t8\t4`);
    lines.push(`TAP\t${bar}\t48\t12\t4`);
    lines.push(`TAP\t${bar}\t96\t8\t4`);
    lines.push(`TAP\t${bar}\t144\t12\t4`);
    lines.push(`CHR\t${bar}\t192\t8\t8\tRS`);
    lines.push(`FLK\t${bar}\t288\t12\t4\tR`);
  }

  // Bars 31–33: Grand Finale
  lines.push('ALD\t31\t0\t0\t6\t48\t5.0\t384\t10\t6\t7.0\tAQA');
  lines.push('ALD\t31\t0\t10\t6\t48\t7.0\t384\t0\t6\t5.0\tVLT');
  for (let k = 0; k < 8; k++) {
    lines.push(`TAP\t31\t${k * 48}\t${(k * 2) % 14}\t2`);
  }
  for (let k = 0; k < 8; k++) {
    lines.push(`TAP\t32\t${k * 24}\t${k * 2}\t2`);
  }
  lines.push('CHR\t32\t192\t0\t8\tLC');
  lines.push('CHR\t32\t240\t8\t8\tRC');
  lines.push('FLK\t32\t288\t0\t4\tL');
  lines.push('FLK\t32\t336\t12\t4\tR');
  lines.push('CHR\t33\t0\t0\t16\tBS');
  lines.push('AIR\t33\t0\t0\t16\tCHR\tDEF');

  return lines.join('\n');
}

export const PARALLAX_PARADOX_C2S = buildParallaxParadoxC2s();

/**
 * Deterministic stereo DSP music recipe for Parallax Paradox (150 -> 75 -> 300 -> 120 -> 150 BPM).
 * Uses the exact same tempoMap as the `.c2s` chart so every BPM transition is sample-locked!
 */
export const PARALLAX_PARADOX_RECIPE: DemoMusicRecipe = (() => {
  // Futuristic D minor / Phrygian sci-fi progression: Dm -> Bb -> C -> A7
  const progRoots = [38, 46, 48, 45]; // D2, Bb2, C3, A2
  const progChords: readonly (readonly number[])[] = [
    [50, 53, 57, 62], // Dm
    [46, 50, 53, 58], // Bb
    [48, 52, 55, 60], // C
    [45, 49, 52, 57], // A
  ];

  const bassSections: BassSection[] = [];
  const chordSections: ChordSection[] = [];
  for (let bar = 1; bar <= 32; bar++) {
    const idx = (bar - 1) & 3;
    const isHalf = bar >= 8 && bar <= 11;
    const isDouble = bar >= 12 && bar <= 19;
    bassSections.push({
      bar,
      lengthBars: 1,
      rootMidi: progRoots[idx],
      pattern: isHalf ? 'sustained' : isDouble ? 'eighth' : bar >= 24 ? 'arp' : 'octave',
      velocity: isHalf ? 0.36 : 0.33,
    });
    chordSections.push({
      bar,
      lengthBars: 1,
      midis: progChords[idx],
      rhythm: isHalf ? 'pad' : bar >= 24 ? 'gate' : 'stabs',
      velocity: 0.21,
    });
  }
  chordSections.push({ bar: 33, lengthBars: 1, midis: [50, 53, 57, 62], rhythm: 'pad', velocity: 0.28 });

  const leadNotes: SynthNoteEvent[] = [];
  const bellNotes: SynthNoteEvent[] = [];
  const motifA = [
    [0, 48, 74],
    [48, 48, 77],
    [96, 48, 81],
    [144, 48, 79],
    [192, 96, 77],
    [288, 48, 76],
    [336, 48, 74],
  ] as const;
  const motifB = [
    [0, 96, 74],
    [96, 96, 77],
    [192, 96, 81],
    [288, 96, 82],
  ] as const;

  for (let bar = 1; bar <= 32; bar++) {
    const isDouble = bar >= 12 && bar <= 19;
    const motif = isDouble ? motifB : motifA;
    for (let i = 0; i < motif.length; i++) {
      const [tick, len, midi] = motif[i];
      leadNotes.push({
        bar,
        tick,
        lengthTicks: Math.max(24, len - 8),
        midi,
        velocity: bar >= 26 ? 0.34 : 0.28,
        pan: ((bar + i) & 1) === 0 ? -0.3 : 0.3,
      });
    }
    if (bar >= 14) {
      const chord = progChords[(bar - 1) & 3];
      bellNotes.push({
        bar,
        tick: 0,
        lengthTicks: 96,
        midi: chord[2] + 24,
        velocity: 0.22,
        pan: (bar & 1) === 0 ? -0.5 : 0.5,
      });
      bellNotes.push({
        bar,
        tick: 192,
        lengthTicks: 96,
        midi: chord[3] + 24,
        velocity: 0.2,
        pan: (bar & 1) === 0 ? 0.5 : -0.5,
      });
    }
  }
  leadNotes.push({ bar: 33, tick: 0, lengthTicks: 288, midi: 74, velocity: 0.36, pan: 0 });
  bellNotes.push({ bar: 33, tick: 0, lengthTicks: 288, midi: 86, velocity: 0.25, pan: 0 });

  return {
    seed: 0x50415241, // "PARA"
    totalBars: 34,
    tempoMap: [
      { bar: 0, tick: 0, bpm: 150 },
      { bar: 8, tick: 0, bpm: 75 },
      { bar: 12, tick: 0, bpm: 300 },
      { bar: 20, tick: 0, bpm: 120 },
      { bar: 26, tick: 0, bpm: 150 },
    ],
    bassSections,
    chordSections,
    leadNotes,
    bellNotes,
    drumSections: [
      { startBar: 0, endBar: 1, style: 'intro' },
      { startBar: 1, endBar: 8, style: 'drive' },
      { startBar: 8, endBar: 12, style: 'halftime' },
      { startBar: 12, endBar: 20, style: 'climax' },
      { startBar: 20, endBar: 26, style: 'drive' },
      { startBar: 26, endBar: 33, style: 'climax' },
      { startBar: 33, endBar: 34, style: 'outro' },
    ],
    leadFmRatio: 3.0,
    leadFmIndex: 3.1,
    bellFmRatio: 4.5,
    bellFmIndex: 4.4,
    filterCutoffHz: 3900,
    filterResonance: 1.8,
    delayBeats: 0.75,
    delayFeedback: 0.36,
    delayMix: 0.25,
    chorusMix: 0.22,
    masterGain: 1.0,
  };
})();
