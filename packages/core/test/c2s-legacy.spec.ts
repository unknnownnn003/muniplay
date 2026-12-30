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

it.each(['SLD', 'SLC', 'SXD', 'SXC'])('distinguishes a missing %s end width from a blank or zero', (tag) => {
  const row = `${tag}\t1\t0\t1\t3\t96\t4`;

  expect(parseC2s(row).notes[0]).toMatchObject({ width: 3, endWidth: 3 });
  for (const field of ['', '  ', '0']) {
    expect(parseC2s(`${row}\t${field}\r\n`).notes[0].endWidth).toBe(1);
    expect(parseC2s(`${row}\t${field}\t NCL `).notes[0]).toMatchObject({ endWidth: 1, slideMode: 1 });
  }
});

it('limits note widths before matching parents and keeps air-slide end widths independent', () => {
  const chart = parseC2s([
    'SXD\t0\t0\t0\t17\t48\t4\t-2\t NCL \t CE ',
    'AIR\t0\t48\t4\t1\t SXD ',
    'TAP\t0\t96\t0\t-5',
    'ASD\t0\t96\t0\t1\t TAP \t1\t48\t4\t18\t1',
    'FLK\t0\t144\t0\t3\t R ',
  ].join('\n'));

  expect(chart.notes[0]).toMatchObject({ width: 16, endWidth: 1, slideMode: 1, exDirection: 'CE', airType: 3 });
  expect(chart.notes[1]).toMatchObject({ width: 1, airSlideNodes: [{ width: 1 }, { width: 16 }] });
  expect(chart.notes[2]).toMatchObject({ flickDirection: 'R' });
  const independent = parseC2s('TAP\t0\t0\t0\t3\nASD\t0\t0\t0\t3\tTAP\t1\t48\t4');
  expect(independent.notes[0].airSlideNodes?.[1].width).toBe(1);
});
