import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MS_PER_FRAME, SimulationEngine, detectAndParseChart } from '@muniplay/core';

const CHART = fileURLToPath(
  new URL('../../../apps/studio/public/game-assets/charts/2999/2999_04.c2s', import.meta.url),
);

/** Song ms, JUSTICE CRITICAL, MISS, MAX COMBO and SCORE read off the HUD of a real 2.50 recording without any input. */
const HUD = [
  [3000, 17, 24, 2, 3003],
  [56400, 69, 1502, 2, 12192],
  [65000, 117, 1617, 2, 20673],
  [127500, 385, 3124, 20, 68028],
  [175000, 814, 4899, 23, 143831],
] as const;

describe('Judge counts against real footage', () => {
  it.skipIf(!existsSync(CHART))('matches the HUD of an untouched 2999 ULTIMA run', () => {
    const chart = detectAndParseChart(readFileSync(CHART, 'utf8'), { filename: '2999_04.c2s' });
    const engine = new SimulationEngine(chart, { mode: 'play' });
    let frame = 0;
    for (const [ms, critical, miss, maxCombo, score] of HUD) {
      for (; frame * MS_PER_FRAME <= ms + 1; frame++) engine.step(frame);
      const s = engine.getSnapshot();
      expect([ms, s.counts.jhv + s.counts.jcr, s.counts.mis, s.maxCombo, s.score]).toEqual([
        ms, critical, miss, maxCombo, score,
      ]);
    }
  });
});
