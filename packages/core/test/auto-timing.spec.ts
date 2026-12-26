import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

it('uses separate autoplay times for simultaneous Tap, AIR and Hold ticks, including seek', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t0\t4\t48\nTAP\t1\t48\t8\t4\nAIR\t1\t48\t8\t4\tTAP\tDEF');
  const e = new SimulationEngine(chart, { mode: 'autoplay', playOptions: { offsetA: 1, offsetB: -0.5 } });
  e.step(120);
  expect(e.step(135).judgeEvents.map(x => x.category)).toEqual(['TAP']);
  expect(e.step(135.5).judgeEvents.map(x => x.category)).toEqual(['HOLD_TICK', 'AIR']);
  expect(e.seek(135).judgedCount).toBe(2);
  expect(e.step(135.5).snapshot.judgedCount).toBe(4);
});
