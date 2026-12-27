import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseC2s } from '@muniplay/core';

it('rebuilds heads from matching tails even if the footer declares more', () => {
  const records = [
    'RESOLUTION\t384',
    'BPM_DEF\t120\t120\t120\t120',
    'BPM\t0\t0\t120',
    'SLD\t1\t360\t0\t4\t24\t2\t4\tSLD',
    'SXD\t1\t360\t8\t4\t24\t2\t4\tSLD\tUP',
    'SXD\t2\t0\t2\t4\t24\t4\t4\tSLD\tUP',
    'SLD\t2\t0\t2\t4\t24\t6\t4\tSLD',
  ];
  const chart = parseC2s([...records, 'T_JUDGE_TAP\t4'].join('\n'));
  expect(chart.c2sFooter?.tJudgeTap).toBe(4);
  expect(chart.notes.map(n => [n.isEx, n.endLane])).toEqual([[false, 4], [true, 6]]);
  expect(chart.judgeCounts.tap).toBe(2);
  expect(chart.judgeCounts).toEqual(parseC2s(records.join('\n')).judgeCounts);
});

const file = new URL('../../../apps/studio/public/game-assets/charts/2477/2477_01.c2s', import.meta.url);
it.skipIf(!existsSync(file))('recounts the 308 slide records in 2477 ADVANCED', () => {
  const text = readFileSync(file, 'utf8');
  const chart = parseC2s(text);
  const slides = chart.notes.filter(n => n.noteType === 2);
  expect(slides.reduce((sum, n) => sum + n.slideNodes!.length - 1, 0)).toBe(308);
  expect(slides).toHaveLength(72);
  expect(slides.filter(n => n.isEx)).toHaveLength(37);
  expect(chart.c2sFooter).toMatchObject({ tJudgeTap: 456, tJudgeAll: 1205 });
  expect(chart.judgeCounts).toMatchObject({ tap: 452, hld: 84, sld: 611, air: 54, flk: 0, all: 1201 });
  expect(parseC2s(text.split('T_REC_TAP')[0]).judgeCounts).toEqual(chart.judgeCounts);
});
