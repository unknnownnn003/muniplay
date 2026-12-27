import { expect, it, vi } from 'vitest';
import { parseC2s, SimulationEngine, type JudgeEvent } from '@muniplay/core';
import { WebGL2FieldRenderer } from '../src/webgl2/renderer.js';

function flickEffects() {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL');
  const engine = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
  const step = (frame: number, mask: number) => engine.step(frame, {
    frame, touch: { lanesMask: mask, pressMask: mask }, air: {},
  }).judgeEvents[0];
  const bomb = vi.fn();
  const reaction = vi.fn();
  const renderer = Object.assign(Object.create(WebGL2FieldRenderer.prototype), {
    chart, flickMirrored: false, effectPool: { spawn: bomb }, flipbookPool: { spawn: reaction },
  });
  const spawn = (ev: JudgeEvent, auto = false) => renderer.spawnHitEffects(ev, {
    flick: ['flick', 'flick', 'flick'], tap: ['tap', 'tap', 'tap'],
  }, auto);
  return { step, bomb, reaction, spawn };
}

it.each([[16, 32, 'R', -1], [32, 16, 'L', 1]] as const)(
  'uses the measured slash from mask %i to %i for both effects', (start, end, direction, scale) => {
    const { step, bomb, reaction, spawn } = flickEffects();
    step(120, start);
    const ev = step(121, end);
    expect(ev.flickMotion).toBe(direction);
    spawn(ev);
    expect(bomb.mock.calls[0][0]).toBe('flick');
    expect(bomb.mock.calls[0][7]).toBe(scale);
    expect(reaction.mock.calls[0][5]).toBe(scale < 0);
  },
);

it('uses row 16 on timeout and leaves the autoplay sequence alone', () => {
  const { step, bomb, reaction, spawn } = flickEffects();
  step(120, 16);
  const ev = step(130, 16);
  expect(ev.flickMotion).toBe('NONE');
  expect(ev.grade).toBe(1);
  spawn(ev);
  expect(bomb.mock.calls[0][0]).toBe('tap');
  expect(reaction).not.toHaveBeenCalled();
  spawn({ ...ev, grade: 4, flickMotion: undefined }, true);
  spawn({ ...ev, grade: 4, flickMotion: undefined }, true);
  expect(reaction.mock.calls.map(call => call[5])).toEqual([false, true]);
});

it('uses the first qualifying sensor row when the union stays stationary', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL');
  const engine = new SimulationEngine(chart, { mode: 'play' });
  const sample = (frame: number, groundMask: number) => engine.step(frame, {
    frame, touch: { groundMask, lanesMask: 48, pressMask: frame === 120 ? 48 : 0 }, air: {},
  });
  sample(120, 0x900);
  expect(sample(121, 0x600).judgeEvents[0]?.flickMotion).toBe('R');
});
