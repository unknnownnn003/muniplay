import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

function play(notes: string) {
  const e = new SimulationEngine(parseC2s('BPM\t0\t0\t120\n' + notes), { mode: 'play', recordReplay: false });
  return (frame: number, pressMask: number) =>
    e.step(frame, { frame, touch: { lanesMask: pressMask, pressMask }, air: {} });
}

it('allows equal-frame ties but freezes priority across lanes of an earlier head', () => {
  const ties = play('TAP\t1\t0\t0\t2\nTAP\t1\t0\t0\t4');
  expect(ties(120, 1).judgeEvents).toHaveLength(2);
  const adjacent = play('TAP\t1\t0\t0\t2\nTAP\t1\t8\t0\t2');
  expect(adjacent(121, 3).judgeEvents).toHaveLength(1);
  expect(adjacent(122, 1).judgeEvents).toHaveLength(1);
});

it('cuts at the midpoint even after early hits and propagates MINIMALIZE across a wide head', () => {
  const press = play('TAP\t1\t0\t0\t2\nTAP\t1\t24\t0\t4');
  expect(press(120, 1).judgeEvents).toHaveLength(1);
  expect(press(123.5, 8).judgeEvents).toHaveLength(0);
  expect(press(123.75, 8).judgeEvents).toHaveLength(1);
});

it('expires the first head before the second hit at a shared cut', () => {
  const hit = play('TAP\t1\t0\t0\t2\nTAP\t1\t24\t0\t2');
  const r = hit(123.75, 1);
  expect(r.judgeEvents.map(x => x.grade)).toEqual([0, 2]);
  expect(r.snapshot.combo).toBe(1);
});

it('extends Heaven on just the clipped side when Justice and Critical coincide', () => {
  // 8 ticks at 120 BPM = 2.5 frames. FIX clamps the cut to two frames.
  const notes = 'TAP\t1\t0\t0\t4\nTAP\t1\t8\t0\t2';
  const late = play(notes);
  expect(late(121.5, 8).judgeEvents[0]).toMatchObject({ grade: 4, timingSide: 'NONE' });
  const fast = play(notes);
  expect(fast(118.5, 1).judgeEvents[0]).toMatchObject({ grade: 3, timingSide: 'FAST' });
  expect(fast(121, 1).judgeEvents[0]).toMatchObject({ grade: 4, timingSide: 'NONE' });
  const wider = play('TAP\t1\t0\t0\t4\nTAP\t1\t16\t0\t2');
  expect(wider(121.5, 1).judgeEvents[0]).toMatchObject({ grade: 3, timingSide: 'LATE' });
});
