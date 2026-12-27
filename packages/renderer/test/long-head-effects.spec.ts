import { expect, it, vi } from 'vitest';
import { parseC2s, SimulationEngine } from '@muniplay/core';
import { WebGL2FieldRenderer } from '../src/webgl2/renderer.js';

it.each([
  ['HXD\t1\t0\t4\t4\t96\tRC', true],
  ['SXD\t1\t0\t4\t4\t96\t8\t4\tSLD\tRC', true],
  ['HLD\t1\t0\t4\t4\t96', false],
  ['SLD\t1\t0\t4\t4\t96\t8\t4\tSLD', false],
] as const)('selects the head effect independently of keep ticks for %s', (line, ex) => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + line);
  const engine = new SimulationEngine(chart, { mode: 'autoplay' });
  const bomb = vi.fn();
  const reaction = vi.fn();
  const renderer = Object.assign(Object.create(WebGL2FieldRenderer.prototype), {
    chart, lastBackgroundFrame: -9999, effectPool: { spawn: bomb }, flipbookPool: { spawn: reaction },
  });
  const effects = { tap: ['tap'], exTap: 'ex', exTapBackground: { RC: 'rightClock' } };
  const events = engine.step(155).judgeEvents;
  expect(events[0].category).toMatch(/_HEAD$/);
  renderer.spawnHitEffects(events[0], effects, true);
  expect(bomb.mock.calls.map(c => c[0])).toEqual(ex ? ['rightClock', 'ex'] : ['tap']);
  expect(events[1].category).toMatch(/_TICK$/);
  renderer.spawnHitEffects(events[1], effects, true);
  expect(bomb.mock.calls.at(-1)?.[0]).toBe('tap');
  expect(reaction).toHaveBeenCalledTimes(1);
});
