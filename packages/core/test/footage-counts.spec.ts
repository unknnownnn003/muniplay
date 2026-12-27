import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS, JudgeGrade, ScoreTracker, SimulationEngine, buildSkillRuntime, detectAndParseChart } from '@muniplay/core';

const CHART = fileURLToPath(
  new URL('../../../apps/studio/public/game-assets/charts/2999/2999_04.c2s', import.meta.url),
);

/**
 * No-input 2999 ULTIMA, v1.mp4. Zero-based frame n has PTS n * 256 / 15360 s.
 * The original 3000, 56400, 65000, 127500 and 175000 ms captures are frames
 * 406, 3610, 4126, 7876 and 10726 (nearest PTS after adding 3726.2 + 38.5 ms).
 * Columns are n, JUSTICE CRITICAL, MISS, MAX COMBO and SCORE.
 */
const HUD = [
  [307, 1, 1, 1, 176],
  [308, 2, 1, 1, 353], // avoided Mine
  [310, 2, 1, 1, 353],
  [311, 2, 2, 1, 353], // Hold tick
  [328, 5, 3, 2, 883],
  [329, 5, 4, 2, 883], // Hold target 102.591, before rounding up to 103
  [406, 17, 24, 2, 3003],
  [604, 48, 78, 2, 8481],
  [605, 48, 79, 2, 8481], // Tap timeout
  [757, 48, 107, 2, 8481],
  [758, 48, 109, 2, 8481], // Slide target 531.606, before rounding up to 532
  [767, 48, 109, 2, 8481],
  [768, 48, 111, 2, 8481], // Slide ticks
  [1167, 48, 399, 2, 8481],
  [1168, 48, 407, 2, 8481], // Air Slide ticks
  [1536, 48, 713, 2, 8481],
  [1537, 48, 714, 2, 8481], // shortened Tap window
  [3610, 69, 1502, 2, 12192],
  [4126, 117, 1617, 2, 20673],
  [6799, 148, 2643, 2, 26151],
  [6800, 148, 2644, 2, 26151], // Air Crush timeout
  [7876, 385, 3124, 20, 68028],
  [10636, 814, 4879, 23, 143831],
  [10637, 814, 4880, 23, 143831],
  [10715, 814, 4896, 23, 143831],
  [10716, 814, 4897, 23, 143831],
  [10725, 814, 4897, 23, 143831],
  [10726, 814, 4899, 23, 143831], // Hold ticks at 10500.2465625
] as const;

// For a Tap first missed at n with deadline d, n - 1 - d < offset <= n - d.
// Midpoints from observed Tap brackets in 60 Hz units. Keep the chart targets
// fixed here so changes to the parser or judge cannot move the reference.
// The Mine pair at 10070 already shows the earlier HUD phase seen in late Taps.
const EARLY = ((4779 - 1 - (4546.6321875 + 5)) + (735 - (503.6269921875 + 5))) / 2;
const LATE = ((10106 - 1 - (9875.865 + 3.75)) + (10637 - (10406.4965625 + 5))) / 2;

describe('Judge counts against real footage', () => {
  // Integer 60 Hz simulation. The last MISS reaches the captured HUD
  // within one frame of these samples for Tap, Hold and AIR respectively.
  for (const [name, terminal, misses] of [
    ['2999_04', 10521, 4902], ['3078_04', 9200, 2500], ['3030_03', 9135, 2356],
  ] as const) {
    const file = new URL(`../../../apps/studio/public/game-assets/charts/${name.slice(0, 4)}/${name}.c2s`, import.meta.url);
    it.skipIf(!existsSync(file))(`keeps the no-input end of ${name} across a tail seek`, () => {
      const chart = detectAndParseChart(readFileSync(file, 'utf8'), { filename: name + '.c2s' });
      const engine = new SimulationEngine(chart, { mode: 'play' });
      for (let f = 0; f < terminal; f++) engine.step(f);
      expect(engine.getSnapshot().finished).toBe(false);
      expect(engine.step(terminal).snapshot).toMatchObject({ finishFrame: terminal, counts: { mis: misses } });
      expect(engine.seek(terminal + 66)).toMatchObject({ finished: true, finishFrame: terminal, judgedCount: 0 });
      expect(engine.step(terminal + 67).judgeEvents).toHaveLength(0);
    });
  }

  it.skipIf(!existsSync(CHART))('matches the HUD of an untouched 2999 ULTIMA run', () => {
    const chart = detectAndParseChart(readFileSync(CHART, 'utf8'), { filename: '2999_04.c2s' });
    const engine = new SimulationEngine(chart, { mode: 'play' });
    let n = Math.ceil(EARLY);
    for (const [at, critical, miss, maxCombo, score] of HUD) {
      for (; n <= at; n++) engine.step(n - (n < 10070 ? EARLY : LATE));
      const s = engine.getSnapshot();
      expect([s.counts.jhv + s.counts.jcr, s.counts.mis, s.maxCombo, s.score], `video frame ${at}`)
        .toEqual([critical, miss, maxCombo, score]);
    }
  });
});

const master = (id: number) => new URL(
  `../../../apps/studio/public/game-assets/charts/${id}/${id}_03.c2s`, import.meta.url,
);

it.skipIf(!existsSync(master(3025)))('reaches CLEAR at combo 720 with the recorded 405% boost', () => {
  const chart = detectAndParseChart(readFileSync(master(3025), 'utf8'), { filename: '3025_03.c2s' });
  const sim = new SimulationEngine(chart, { mode: 'autoplay', skill: '104007', skillGrade: 6 });
  expect(sim.step(0).snapshot.gaugeSpec).toEqual({ norm: 4, max: 12 });
  // v3 at 60 s and the first CLEAR, matched by MAX COMBO rather than the video clock.
  for (const [combo, score, boxes] of [[599, 212277, 3], [720, 255157, 4], [2850, 1010000, 12]]) {
    const s = sim.step(Math.ceil(chart.judgeTicks[combo - 1].frame)).snapshot;
    expect(s).toMatchObject({ maxCombo: combo, score, gaugeStockBoxes: boxes, skillRemaining: 10 });
    expect(s.cleared).toBe(boxes >= 4);
  }
  expect(sim.getSnapshot().lamp).toBe('AJC');
});

it.skipIf(!existsSync(master(2891)))('matches BRAVE counters, stocks and ceiling at recorded AJ checkpoints', () => {
  const chart = detectAndParseChart(readFileSync(master(2891), 'utf8'), { filename: '2891_03.c2s' });
  const ticks = chart.judgeTicks.filter(t => t.countsInTotal);
  // v4 detail screen puts every Justice in TAP. The exact lanes are unknown.
  // The MATE equivalent of the observed gain is +48.45 per Critical.
  const score = new ScoreTracker(ticks.length, ticks.reduce((w, t) => w + t.gaugeWeight, 0),
    buildSkillRuntime(BUILTIN_SKILLS['104005'], 221));
  let i = 0;
  for (const [combo, justice, points, stocks, remaining, ceiling] of [
    [1014, 0, 204828, 4, 150, 1010000],
    [1932, 5, 390254, 7, 145, 1009990],
    [2570, 9, 519122, 8, 141, 1009982],
    [2973, 9, 600528, 9, 141, 1009982],
    [3409, 14, 688590, 10, 136, 1009972],
    [5000, 34, 1009932, 12, 116, 1009932],
  ]) {
    // Only the grade totals by weight matter for these two positive deltas.
    let needed = justice - score.cloneCounts().jus;
    while (i < combo) {
      const t = ticks[i++];
      const lower = needed > 0 && t.category === 'TAP';
      if (lower) needed--;
      score.record(lower ? JudgeGrade.JUSTICE : JudgeGrade.JUSTICE_CRITICAL, 'NONE', t.category, t.gaugeWeight);
    }
    expect([score.getMaxCombo(), score.getScore(), score.getStockBoxes(), score.getSkillRemaining(), score.getCeilingScore()])
      .toEqual([combo, points, stocks, remaining, ceiling]);
  }
  expect(score.getLamp()).toBe('AJ');
});
