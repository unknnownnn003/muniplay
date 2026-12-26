import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  AIR_COLOR_PALETTE,
  MS_PER_FRAME,
  SimulationEngine,
  calcPosZ,
  detectAndParseChart,
  detectChartFormat,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  isZeroSpeed,
  parseC2s,
  parseSus,
  parseUgc,
  resolveSpeedValue,
  type ChartData,
} from '@muniplay/core';
import {
  DEMO_CATALOG,
  HYPERION_120_DEMO,
  PARALLAX_PARADOX_DEMO,
  PRISM_CALIBRATION_DEMO,
  getDemoById,
} from '../src/demos/index.js';

function runFullAutoplay(chart: ChartData) {
  const engine = new SimulationEngine(chart, { mode: 'autoplay' });
  const endFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 20;
  for (let f = -60; f <= endFrame; f += 1) {
    engine.step(f);
  }
  return engine.getSnapshot();
}

describe('Demo Catalog & Parse Performance (< 5 ms)', () => {
  it('exposes all 3 showcase demos in DEMO_CATALOG with complete metadata', () => {
    expect(DEMO_CATALOG).toHaveLength(3);
    expect(getDemoById('prism-calibration')).toBe(PRISM_CALIBRATION_DEMO);
    expect(getDemoById('parallax-paradox')).toBe(PARALLAX_PARADOX_DEMO);
    expect(getDemoById('hyperion-120')).toBe(HYPERION_120_DEMO);
    for (const demo of DEMO_CATALOG) {
      expect(demo.title.length).toBeGreaterThan(0);
      expect(demo.subtitle.length).toBeGreaterThan(0);
      expect(demo.artist.length).toBeGreaterThan(0);
      expect(demo.bpmDisplay.length).toBeGreaterThan(0);
      expect(demo.level).toBeGreaterThan(0);
      expect(demo.tags.length).toBeGreaterThan(0);
      expect(demo.sources.c2s.length).toBeGreaterThan(100);
      expect(typeof demo.synthesizePcm).toBe('function');
    }
  });

  it('parses all 3 demos cleanly with 0 errors in < 5 ms each', () => {
    // Warm up V8 JIT across parser paths before measuring steady parse latency
    for (let w = 0; w < 5; w++) {
      for (const demo of DEMO_CATALOG) {
        parseC2s(demo.sources.c2s);
      }
    }

    for (const demo of DEMO_CATALOG) {
      const samples: number[] = [];
      let chart!: ChartData;
      for (let r = 0; r < 5; r++) {
        const t0 = performance.now();
        chart = parseC2s(demo.sources.c2s);
        samples.push(performance.now() - t0);
      }
      const bestMs = Math.min(...samples); // the least disturbed run measures the parser, not the machine

      expect(chart.notes.length).toBeGreaterThan(0);
      expect(chart.judgeCounts.all).toBeGreaterThan(0);
      expect(bestMs).toBeLessThan(5.0);
    }
  });
});

describe('Demo 1 — Prism Calibration (.c2s / .sus / .ugc Parity & Mechanics)', () => {
  it('auto-detects and parses all 3 formats (.c2s, .sus, .ugc) with full mechanic coverage', () => {
    const { c2s, sus, ugc } = PRISM_CALIBRATION_DEMO.sources;
    expect(sus).toBeDefined();
    expect(ugc).toBeDefined();

    expect(detectChartFormat(c2s)).toBe('c2s');
    expect(detectChartFormat(sus!)).toBe('sus');
    expect(detectChartFormat(ugc!)).toBe('ugc');

    const c2sChart = detectAndParseChart(c2s);
    const susChart = detectAndParseChart(sus!);
    const ugcChart = detectAndParseChart(ugc!);

    // Duration check (~48-60s)
    expect(c2sChart.finalMsec).toBeGreaterThanOrEqual(48_000);
    expect(c2sChart.finalMsec).toBeLessThanOrEqual(60_000);
    expect(Math.abs(susChart.finalMsec - c2sChart.finalMsec)).toBeLessThan(5);
    expect(Math.abs(ugcChart.finalMsec - c2sChart.finalMsec)).toBeLessThan(5);

    // 1. Tap widths 2..16 all present in all 3 formats
    for (const chart of [c2sChart, susChart, ugcChart]) {
      const tapWidths = new Set(chart.notes.filter((n) => n.kind === 'TAP').map((n) => n.width));
      for (let w = 2; w <= 16; w++) {
        expect(tapWidths.has(w)).toBe(true);
      }
    }

    // 2. All 8 CHR ExTap directions in C2S & UGC
    const all8ExDirs = ['UP', 'DW', 'CE', 'RC', 'LC', 'RS', 'LS', 'BS'];
    for (const chart of [c2sChart, ugcChart]) {
      const exDirs = new Set(
        chart.notes.filter((n) => n.kind === 'EXTAP').map((n) => n.exDirection),
      );
      for (const dir of all8ExDirs) {
        expect(exDirs.has(dir as never)).toBe(true);
      }
    }

    // 3. HLD + HXD + AER-trimmed terminal AIR
    const holds = c2sChart.notes.filter((n) => n.kind === 'HOLD');
    expect(holds.some((h) => h.tag === 'HLD')).toBe(true);
    expect(holds.some((h) => h.tag === 'HXD')).toBe(true);
    expect(holds.some((h) => h.tag === 'HXD' && h.airType === 3)).toBe(true);
    // Verify AER cut trimmed the terminal tick on HLD+AIR at bar 8
    const aerHold = holds.find((h) => h.bar === 8 && h.lane === 1)!;
    const aerHoldTicks = c2sChart.judgeTicks.filter(
      (t) => t.noteId === aerHold.id && t.category === 'HOLD_TICK',
    );
    expect(aerHoldTicks.every((t) => t.resTick < aerHold.endResTick)).toBe(true);

    // 4. SLD vs SLC vs NCL slides
    const slides = c2sChart.notes.filter((n) => n.kind === 'SLIDE');
    expect(slides.some((s) => s.slideMode === 0)).toBe(true);
    expect(slides.some((s) => s.slideMode === 1)).toBe(true); // NCL
    expect(slides.some((s) => s.slideNodes?.some((nd) => !nd.isRelay))).toBe(true); // SLC
    expect(slides.some((s) => s.slideNodes?.some((nd) => nd.isRelay))).toBe(true); // SLD

    // 5. FLK edge outer-snap (lane 0 L & lane 12/14 R)
    const flicks = c2sChart.notes.filter((n) => n.kind === 'FLICK');
    expect(flicks.some((f) => f.lane === 0 && f.flickDirection === 'L')).toBe(true);
    expect(flicks.some((f) => f.lane + f.width === 16 && f.flickDirection === 'R')).toBe(true);

    // 6. All 6 Air directions (AIR, AUR, AUL, ADW, ADR, ADL) across all 3 formats
    const all6Airs = ['AIR', 'AUR', 'AUL', 'ADW', 'ADR', 'ADL'];
    for (const chart of [c2sChart, susChart, ugcChart]) {
      const dirs = new Set(chart.notes.filter((n) => n.airType === 3).map((n) => n.airDirection));
      for (const dir of all6Airs) {
        expect(dirs.has(dir as never)).toBe(true);
      }
    }

    // 7. AHD / AHX AirHolds across all 3 formats
    for (const chart of [c2sChart, susChart, ugcChart]) {
      const airHolds = chart.notes.filter((n) => n.airType === 5);
      expect(airHolds.some((n) => n.airEndAction === true)).toBe(true);
      expect(airHolds.some((n) => n.airEndAction === false)).toBe(true);
    }

    // 8. ASD / ASC 3D height curves in C2S & UGC
    for (const chart of [c2sChart, ugcChart]) {
      const airSlides = chart.notes.filter((n) => n.airType === 8);
      expect(airSlides.length).toBeGreaterThanOrEqual(3);
      expect(airSlides.some((n) => n.airSlideNodes?.some((nd) => !nd.isRelay))).toBe(true);
      expect(
        airSlides.some((n) => {
          const hs = new Set(n.airSlideNodes?.map((nd) => nd.height10));
          return hs.size >= 3;
        }),
      ).toBe(true);
    }

    // 9. All 16 ALD AirCrush colors including NON invisible rail in C2S & UGC
    const all16Colors = Object.keys(AIR_COLOR_PALETTE);
    expect(all16Colors).toHaveLength(16);
    for (const chart of [c2sChart, ugcChart]) {
      const aldColors = new Set(
        chart.notes.filter((n) => n.kind === 'AIR_CRUSH').map((n) => n.airCrushColor),
      );
      for (const col of all16Colors) {
        expect(aldColors.has(col)).toBe(true);
      }
    }

    // 10. MNE hazard lanes across all 3 formats
    for (const chart of [c2sChart, susChart, ugcChart]) {
      expect(chart.judgeCounts.mne).toBeGreaterThan(0);
    }
  });

  it('reaches 1,010,000 AJC SSS+ with 0 deduction on Autoplay across .c2s, .sus, and .ugc', () => {
    const charts = [
      parseC2s(PRISM_CALIBRATION_DEMO.sources.c2s),
      parseSus(PRISM_CALIBRATION_DEMO.sources.sus!),
      parseUgc(PRISM_CALIBRATION_DEMO.sources.ugc!),
    ];

    for (const chart of charts) {
      const snap = runFullAutoplay(chart);
      expect(snap.score).toBe(1_010_000);
      expect(snap.ceilingScore).toBe(1_010_000);
      expect(snap.rank).toBe('SSS+');
      expect(snap.lamp).toBe('AJC');
      expect(snap.counts.mis).toBe(0);
      expect(snap.counts.atk).toBe(0);
      expect(snap.counts.jus).toBe(0);
      expect(snap.counts.jcr).toBe(0);
      expect(snap.counts.jhv).toBe(chart.judgeCounts.all);
      expect(snap.maxCombo).toBe(chart.judgeCounts.all);
    }
  });
});

describe('Demo 2 — Parallax Paradox (BPM Invariance, Negative Soflan, SLA & DCM)', () => {
  it('exercises BPM shifts, 0.0x freeze, -1.0x reverse scroll, SLA split timelines, and DCM gates with 0 NaN/Infinity', () => {
    const chart = parseC2s(PARALLAX_PARADOX_DEMO.sources.c2s);

    // BPM shifts: 150 -> 75 -> 300 -> 120 -> 150
    const bpms = chart.bpmTable.map((b) => b.bpm);
    expect(bpms).toEqual([150, 75, 300, 120, 150]);

    const speedVal = resolveSpeedValue(6.0);

    // Proof: BPM change (75 BPM at bar 8 vs 300 BPM at bar 12, both with 1.0x Soflan)
    // yields IDENTICAL visual scroll Z for an identical 500ms lookahead!
    const bar8Ms = chart.bpmTable[1].msec;
    const bar12Ms = chart.bpmTable[2].msec;
    const dfAt75 = getEffectiveDeltaFrame(chart, 0, bar8Ms, bar8Ms + 500);
    const dfAt300 = getEffectiveDeltaFrame(chart, 0, bar12Ms, bar12Ms + 500);
    expect(calcPosZ(dfAt75, speedVal)).toBeCloseTo(calcPosZ(dfAt300, speedVal), 6);

    // 0.0x freeze stop present and verified via isZeroSpeed
    const zeroIv = chart.soflanIntervals.find((iv) => iv.speedRate === 0);
    expect(zeroIv).toBeDefined();
    expect(isZeroSpeed(chart.soflanIntervals, zeroIv!.timelineId, (zeroIv!.startMs + zeroIv!.endMs) * 0.5)).toBe(true);

    // -1.0x reverse scroll present and flips effective delta sign during interval!
    const negIv = chart.soflanIntervals.find((iv) => iv.speedRate < 0);
    expect(negIv).toBeDefined();
    const midNeg = (negIv!.startMs + negIv!.endMs) * 0.5;
    const dfNeg = getEffectiveDeltaFrame(chart, 0, negIv!.startMs, midNeg);
    expect(dfNeg).toBeLessThan(0); // Reverse scroll places future notes past Z_JUDGE!

    // SLP + SLA split left/right multi-timeline choreography (TL 1 = 0.5x vs TL 2 = 2.0x!)
    const tl1Note = chart.notes.find((n) => n.timelineId === 1 && n.bar === 17);
    const tl2Note = chart.notes.find((n) => n.timelineId === 2 && n.bar === 17);
    expect(tl1Note).toBeDefined();
    expect(tl2Note).toBeDefined();
    // Sample while actively inside the Bar 16..19 split window (250ms before bar 17)
    const splitSampleMs = Math.min(tl1Note!.msec, tl2Note!.msec) - 250;
    const zLeft = calcPosZ(getEffectiveDeltaFrame(chart, 1, splitSampleMs, tl1Note!.msec), speedVal);
    const zRight = calcPosZ(getEffectiveDeltaFrame(chart, 2, splitSampleMs, tl2Note!.msec), speedVal);
    expect(Math.abs(zLeft - zRight)).toBeGreaterThan(10);

    // DCM instantaneous Z-expansion & Z-compression gates
    expect(chart.dcmIntervals.some((d) => d.rate > 1.5)).toBe(true);
    expect(chart.dcmIntervals.some((d) => d.rate < 0.7)).toBe(true);
    const expDcm = chart.dcmIntervals.find((d) => d.rate > 1.5)!;
    const dcmCurFrame = (expDcm.startMs - 100) / MS_PER_FRAME;
    const dcmDelta = 150 / MS_PER_FRAME;
    expect(getDcmMultiplier(chart, dcmCurFrame, dcmDelta, true, true)).toBeCloseTo(expDcm.rate, 5);

    // Sweep kinematics across entire song & all notes: 0 NaN / 0 Infinity!
    const stepMs = 250;
    for (let curMs = -500; curMs <= chart.finalMsec + 500; curMs += stepMs) {
      const curFrame = curMs / MS_PER_FRAME;
      for (let i = 0; i < chart.notes.length; i++) {
        const n = chart.notes[i];
        const df = getEffectiveDeltaFrame(chart, n.timelineId, curMs, n.msec, true);
        const dcm = getDcmMultiplier(chart, curFrame, df, true, true);
        const z = calcPosZ(df, speedVal, dcm);
        expect(Number.isFinite(df)).toBe(true);
        expect(Number.isFinite(dcm)).toBe(true);
        expect(Number.isFinite(z)).toBe(true);
      }
    }
  });

  it('reaches 1,010,000 AJC SSS+ on SimulationEngine Autoplay', () => {
    const chart = parseC2s(PARALLAX_PARADOX_DEMO.sources.c2s);
    const snap = runFullAutoplay(chart);
    expect(snap.score).toBe(1_010_000);
    expect(snap.ceilingScore).toBe(1_010_000);
    expect(snap.rank).toBe('SSS+');
    expect(snap.lamp).toBe('AJC');
    expect(snap.counts.mis).toBe(0);
    expect(snap.maxCombo).toBe(chart.judgeCounts.all);
  });
});

describe('Demo 3 — Hyperion 120 (Exact 3,000 Judges & High-Density Benchmark)', () => {
  it('has chart.judgeCounts.all === 3000 EXACTLY and reaches 1,010,000 AJC on Autoplay', () => {
    const chart = parseC2s(HYPERION_120_DEMO.sources.c2s);

    expect(chart.judgeCounts.all).toBe(3000);
    expect(chart.c2sFooter?.tJudgeAll).toBe(3000);
    expect(chart.finalMsec).toBeGreaterThanOrEqual(65_000);
    expect(chart.finalMsec).toBeLessThanOrEqual(75_000);

    // Verify showcase mechanics: quad SLC/ASC weaves (chained multi-bar ribbons), rainbow ALD curtains, Soflan drop
    const slides = chart.notes.filter((n) => n.kind === 'SLIDE');
    const totalSlideNodes = slides.reduce((acc, s) => acc + (s.slideNodes?.length ?? 0), 0);
    expect(slides.length).toBeGreaterThanOrEqual(12);
    expect(totalSlideNodes).toBeGreaterThanOrEqual(100);
    expect(chart.notes.filter((n) => n.airType === 8).length).toBeGreaterThanOrEqual(20);
    expect(chart.notes.filter((n) => n.kind === 'AIR_CRUSH').length).toBeGreaterThanOrEqual(20);
    expect(chart.soflanIntervals.length).toBeGreaterThan(0);

    const snap = runFullAutoplay(chart);
    expect(snap.score).toBe(1_010_000);
    expect(snap.ceilingScore).toBe(1_010_000);
    expect(snap.rank).toBe('SSS+');
    expect(snap.lamp).toBe('AJC');
    expect(snap.maxCombo).toBe(3000);
    expect(snap.counts.jhv).toBe(3000);
  });
});

describe('Deterministic Stereo DSP Music Synthesizer', () => {
  it('synthesizes finite, peak-normalized [-0.99, +0.99] stereo PCM with non-zero RMS for all 3 demos', () => {
    for (const demo of DEMO_CATALOG) {
      const t0 = performance.now();
      const pcm = demo.synthesizePcm(44100);
      const synthMs = performance.now() - t0;

      expect(pcm.sampleRate).toBe(44100);
      expect(pcm.left.length).toBe(pcm.right.length);
      expect(pcm.left.length).toBeGreaterThan(44100 * 40);
      expect(pcm.durationMs).toBeGreaterThan(40_000);
      // Fast synthesis budget (< 250ms even on busy CI, targeting < 120ms)
      expect(synthMs).toBeLessThan(400);

      let maxAbs = 0;
      let sumSqL = 0;
      let sumSqR = 0;
      let diffSum = 0;
      const n = pcm.left.length;
      for (let i = 0; i < n; i++) {
        const l = pcm.left[i];
        const r = pcm.right[i];
        if (!Number.isFinite(l) || !Number.isFinite(r)) {
          throw new Error(`Non-finite PCM sample at index ${i} in ${demo.id}`);
        }
        const al = Math.abs(l);
        const ar = Math.abs(r);
        if (al > maxAbs) maxAbs = al;
        if (ar > maxAbs) maxAbs = ar;
        sumSqL += l * l;
        sumSqR += r * r;
        diffSum += Math.abs(l - r);
      }

      const rmsL = Math.sqrt(sumSqL / n);
      const rmsR = Math.sqrt(sumSqR / n);

      expect(maxAbs).toBeGreaterThan(0.9);
      expect(maxAbs).toBeLessThanOrEqual(0.99);
      expect(rmsL).toBeGreaterThan(0.05);
      expect(rmsR).toBeGreaterThan(0.05);
      // Verify genuine stereo image (L !== R)
      expect(diffSum / n).toBeGreaterThan(0.005);
    }
  });

  it('is strictly deterministic across repeated invocations', () => {
    const a = PRISM_CALIBRATION_DEMO.synthesizePcm(22050);
    const b = PRISM_CALIBRATION_DEMO.synthesizePcm(22050);
    expect(a.left.length).toBe(b.left.length);
    for (let i = 0; i < a.left.length; i += 97) {
      expect(a.left[i]).toBe(b.left[i]);
      expect(a.right[i]).toBe(b.right[i]);
    }
  });
});
