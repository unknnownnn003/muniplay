import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

function flick(lane = 4, width = 4) {
  const chart = parseC2s(`BPM\t0\t0\t120\nFLK\t1\t0\t${lane}\t${width}\tL`);
  const e = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
  return (d: number, lanesMask: number, pressMask = lanesMask) => {
    const frame = 120 + d;
    return e.step(frame, { frame, touch: { lanesMask, pressMask }, air: {} }).judgeEvents[0]?.grade;
  };
}

it('accepts either direction and combines grades by sum', () => {
  const right = flick();
  right(-4, 16);
  expect(right(0, 32)).toBe(4);
  const left = flick();
  left(0, 32);
  expect(left(5, 16)).toBe(4);
  const late = flick();
  late(2, 32);
  expect(late(5, 16)).toBe(2);
});

it('uses the actual head span and times out before testing motion', () => {
  const sample = flick();
  sample(0, 8);
  expect(sample(1, 16)).toBeUndefined();
  expect(sample(10, 32)).toBe(1);
});

it('retains extrema across repeated samples and only snaps on release', () => {
  const sample = flick(0, 8);
  sample(0, 1);
  for (let i = 1; i <= 4; i++) expect(sample(i, 3)).toBeUndefined();
  expect(sample(4.5, 4)).toBe(4);
  const edge = flick(0, 4);
  edge(0, 3);
  expect(edge(1, 1)).toBeUndefined();
  expect(edge(2, 0)).toBe(4);
});
