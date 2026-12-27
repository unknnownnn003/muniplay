import { expect, it } from 'vitest';
import { parseC2s, SimulationEngine } from '@muniplay/core';

const prefix = 'BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\n';
const ground = 'HLD\t1\t0\t4\t1\t192\nSLD\t1\t0\t6\t1\t192\t6\t1\tSLD';
const stop = 'SFL\t1\t48\t96\t0\n';
const zone = 'SLA\t1\t0\t0\t16\t384\t2\n';

it('drops only interior tutorial ticks on timeline 0, retaining stop boundaries', () => {
  const ticks = (mode: number, s: string) => parseC2s(prefix + 'TUTORIAL\t' + mode + '\n' + zone + s + ground)
    .judgeTicks.filter(t => t.category.endsWith('_TICK')).map(t => t.tick);
  expect(ticks(1, stop)).toEqual([48, 48, 144, 144, 192, 192]);
  const all = [48, 48, 96, 96, 144, 144, 192, 192];
  expect(ticks(1, 'SLP\t1\t48\t96\t0\t2\n')).toEqual(all);
  expect(ticks(1, 'SFL\t1\t48\t96\t-1\n')).toEqual(all);
  expect(ticks(0, stop)).toEqual(all);
  expect(ticks(-1, stop)).toEqual(all);
});

it('suppresses Air Hold and Air Slide keeps on a stop without deleting Actions', () => {
  const notes = 'TAP\t1\t0\t4\t1\nAHD\t1\t0\t4\t1\tTAP\t192\tDEF\n' +
    'CHR\t1\t0\t6\t4\tUP\nASD\t1\t0\t6\t4\tCHR\t5.0\t192\t8\t4\t6.0\tDEF';
  const c = parseC2s(prefix + 'TUTORIAL\t1\n' + zone + 'SFL\t1\t48\t192\t0\n' + notes);
  expect(c.judgeTicks.filter(t => t.category.endsWith('_TICK'))).toHaveLength(0);
  expect(c.judgeTicks.filter(t => t.category === 'AIR_ACTION')).toHaveLength(2);
  expect(c.judgeCounts.all).toBe(6);
});

it('clears the old release peak at a disabled keep without awarding it', () => {
  const c = parseC2s(prefix + 'TUTORIAL\t1\n' + stop + 'HLD\t1\t0\t4\t1\t192');
  const e = new SimulationEngine(c, { mode: 'play' });
  for (let frame = 0; frame <= 165; frame++) {
    const lanesMask = frame >= 120 && (frame <= 135 || frame >= 149) ? 16 : 0;
    const r = e.step(frame, { frame, touch: { lanesMask, pressMask: 0 }, air: {} });
    if (frame === 150) expect(r.judgeEvents).toHaveLength(0);
    if (frame === 165) expect(r.judgeEvents[0]?.grade).toBe(4);
  }
});
