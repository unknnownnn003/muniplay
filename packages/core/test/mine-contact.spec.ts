import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

it('accumulates disjoint Mine contacts and waits while both outcomes are possible', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nMNE\t1\t0\t4\t4');
  const e = new SimulationEngine(chart, { mode: 'play', playOptions: { judgePreset: 'lv1' } });
  const sample = (d: number, lanesMask = 0) => {
    const frame = 120 + d;
    return e.step(frame, { frame, touch: { lanesMask, pressMask: 0 }, air: {} }).judgeEvents[0]?.grade;
  };
  expect(sample(-2.5)).toBeUndefined();
  expect(sample(-2, 16)).toBeUndefined();
  expect(sample(0, 16)).toBeUndefined(); // before +0.00001
  expect(sample(0.5, 16)).toBe(0);
  e.reset();
  sample(-2);
  sample(-1, 16);
  sample(-0.5);
  expect(sample(0.25, 16)).toBeUndefined(); // 1.75 frames, 0.75 left
  expect(sample(0.25, 16)).toBeUndefined();
  expect(sample(0.75, 16)).toBe(0);
  e.reset();
  sample(-1);
  expect(sample(-0.5, 16)).toBeUndefined();
  expect(sample(0.5)).toBe(4);
});
