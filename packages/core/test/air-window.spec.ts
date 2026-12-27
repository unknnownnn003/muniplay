import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

function samples(tag: string) {
  const chart = parseC2s('BPM\t0\t0\t120\n' + (tag === 'ALD'
    ? 'ALD\t1\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN'
    : `TAP\t1\t0\t0\t4\n${tag}\t1\t0\t0\t4\tTAP\tDEF`));
  const e = new SimulationEngine(chart, { mode: 'play' });
  return (d: number, height = 65) => {
    const frame = 120 + d;
    return e.step(frame, { frame, touch: { lanesMask: 0, pressMask: 0 }, air: { height } })
      .judgeEvents.find(x => x.category !== 'TAP');
  };
}

it('buffers early motion through the centre and allows a better grade', () => {
  const s = samples('AIR');
  expect(s(-3, 100)).toBeUndefined();
  expect(s(-0.5, 100)).toBeUndefined();
  expect(s(0, 100)?.grade).toBe(4);
});

it('returns the saved fast grade when the late priority drops below it', () => {
  const s = samples('AIR');
  for (let i = -6; i < 9; i++) expect(s(i, 100)).toBeUndefined();
  expect(s(9, 100)).toMatchObject({ grade: 2, timingSide: 'FAST' });
});

it('expires at the right edge even with motion and ignores static height on Ladder', () => {
  expect(samples('ADL')(16, 100)?.grade).toBe(0);
  const s = samples('ALD');
  expect(s(0, 150)).toBeUndefined();
  expect(s(16, 150)?.grade).toBe(0);
  const hit = samples('ALD');
  expect(hit(0, 65)).toBeUndefined();
  expect(hit(12, 100)?.grade).toBe(4);
});
