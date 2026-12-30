import { expect, it } from 'vitest';
import { parseC2s } from '@muniplay/core';

it('uses the start width for short SLD and SLC rows before chaining and AIR attachment', () => {
  const header = ['\uFEFFVERSION\t0.00.00\t1.00.14', 'BPM_DEF\t120\t120\t 120\t120'];
  const legacy = ['SLD\t1\t0\t1\t3\t96\t4', 'SLC\t1\t96\t4\t3\t96\t8'];
  const air = 'AIR\t1\t192\t8\t3\tSLD';
  const chart = parseC2s([...header, ...legacy, air].join('\r\n'));
  const explicit = parseC2s([...header, ...legacy.map(row => row + '\t3'), air].join('\n'));

  expect(chart).toEqual(explicit);
  expect(chart.notes).toHaveLength(1);
  const [slide] = chart.notes;
  expect(slide.slideNodes?.map(({ lane, width, isRelay }) => [lane, width, isRelay])).toEqual([
    [1, 3, true],
    [4, 3, true],
    [8, 3, false],
  ]);
  expect(slide.airDirection).toBe('AIR');
  expect(chart.judgeCounts).toMatchObject({ tap: 1, air: 1 });
});

it('preserves explicit end widths on modern slide rows', () => {
  const chart = parseC2s('SLD\t1\t0\t1\t3\t96\t4\t1\tNCL');

  expect(chart.notes[0]).toMatchObject({ width: 3, endWidth: 1, slideMode: 1 });
});
