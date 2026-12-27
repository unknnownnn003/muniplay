import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

it('reuses event buffers and snapshots mutable replay inputs even at identical timestamps', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t1\t0\t4\t2');
  const e = new SimulationEngine(chart, { mode: 'play' });
  const input = { frame: 120, touch: { lanesMask: 1, pressMask: 0 }, air: { irMask: 0 } };
  const first = e.step(120, input).judgeEvents;
  expect(first[0].lane).toBe(0);
  input.touch.lanesMask = 16;
  input.air.irMask = 2;
  expect(e.step(120, input).judgeEvents).toBe(first);
  expect(first[0].lane).toBe(4);
  const replay = e.exportReplay();
  expect(replay.inputs.map(x => x.touch.pressMask)).toEqual([1, 16]);
  expect(replay.inputs.map(x => x.air.irMask)).toEqual([0, 2]);
  expect(e.verifyReplay(replay).valid).toBe(true);
  e.reset();
  expect(e.exportReplay().inputs).toHaveLength(0);
  expect(replay.inputs).toHaveLength(2);
});

it('retains event storage across silent frames including the terminal tail', () => {
  const e = new SimulationEngine(parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t4\t2'),
    { mode: 'autoplay' });
  const active = e.step(120);
  const judges = active.judgeEvents;
  const sounds = active.seEvents;
  const gap = e.step(150);
  expect(gap.judgeEvents).toHaveLength(0);
  expect(gap.seEvents).toHaveLength(0);
  const next = e.step(240);
  expect(next.judgeEvents).toBe(judges);
  expect(next.seEvents).toBe(sounds);
  expect(e.step(250).judgeEvents).toHaveLength(0);
});

it.each(['play', 'autoplay'] as const)('does not scan distant notes per %s sample', mode => {
  const c = parseC2s('BPM\t0\t0\t120\n' +
    Array.from({ length: 256 }, (_, i) => 'HLD\t' + (i + 1) + '\t0\t0\t2\t192').join('\n'));
  let reads = 0;
  c.notes = new Proxy(c.notes, { get(target, key) {
    if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
    return Reflect.get(target, key);
  } });
  const e = new SimulationEngine(c, { mode });
  e.seek(5200);
  reads = 0;
  e.step(5200.5);
  expect(reads).toBeLessThan(c.notes.length);
});

it('preallocates the whole JudgeEvent shape before a burst of first-use judgements', () => {
  const e = new SimulationEngine(parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL\nTAP\t1\t0\t0\t2'));
  const pool = e['judgeEventPool'];
  const shapes = pool.map(event => Object.keys(event));
  expect(e.step(140).judgeEvents).toHaveLength(2);
  expect(pool.map(event => Object.keys(event))).toEqual(shapes);
});
