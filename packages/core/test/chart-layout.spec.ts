import { describe, expect, it } from 'vitest';
import {
  buildChartLayout, chartPositionAtTick, chartTickAtMs, formatNoteFraction, layoutChartColumns, parseC2s, parseSus, parseUgc,
} from '@muniplay/core';

describe('chart overview layout', () => {
  it('numbers actual measures from zero and groups chords and standalone AIR actions', () => {
    const chart = parseC2s([
      'BPM\t0\t0\t120', 'BPM\t0\t288\t240',
      'MET\t0\t0\t4\t3', 'MET\t0\t288\t8\t5',
      'TAP\t0\t0\t0\t4', 'TAP\t0\t0\t8\t4',
      'TAP\t0\t48\t4\t4', 'TAP\t0\t72\t4\t4', 'TAP\t0\t88\t4\t4',
      'MNE\t0\t96\t12\t4',
      'HLD\t0\t192\t0\t4\t144', 'AUL\t0\t336\t0\t4\tHLD\tDEF',
      'FLK\t1\t144\t8\t4\tR',
      'SFL\t0\t288\t48\t0.5',
    ].join('\n'));
    const layout = buildChartLayout(chart);
    expect(layout.measures.map(({ number, startTick, endTick }) => [number, startTick, endTick])).toEqual([
      [0, 0, 288], [1, 288, 528], [2, 528, 768],
    ]);
    expect(layout.measures[1]).toMatchObject({ numerator: 5, denominator: 8, count: 1 });
    expect(layout.measures[0].count).toBeGreaterThan(6);
    expect(layout.moments.map(({ resTick }) => resTick)).toEqual([0, 48, 72, 88, 192, 336, 528]);
    expect(layout.moments[0].ticks).toHaveLength(2);
    expect(layout.moments[5].ticks.map(({ category }) => category)).toEqual(['AIR']);
    expect(layout.moments.map(({ next }) => formatNoteFraction(next))).toEqual(
      ['1/8', '1/16', '1/24', '13/48', '3/8', '1/2', '—'],
    );
    expect(layout.soflan).toMatchObject([{ startTick: 288, endTick: 336, speedRate: 0.5 }]);

    const columns = layoutChartColumns(layout, 1);
    expect(chartPositionAtTick(chart, columns, 288)).toEqual({ column: 1, offsetTick: 0, ms: 1500 });
    expect(chartPositionAtTick(chart, columns, 336)).toEqual({ column: 1, offsetTick: 48, ms: 1625 });
    expect(chartTickAtMs(chart, 1450)).toBeCloseTo(278.4);
    expect(chartTickAtMs(chart, 1550)).toBeCloseTo(307.2);
  });

  it('keeps SUS source measure lengths and marks a rounded quintuplet interval', () => {
    const chart = parseSus([
      '#00002: 3', '#00010: 1414141414', '#00110: 1400',
      '#TIL00: "0\'0:1.0,1\'0:2.0"',
    ].join('\n'));
    const layout = buildChartLayout(chart);
    expect(layout.measures.map(({ startTick, endTick }) => [startTick, endTick])).toEqual([[0, 288], [288, 672]]);
    expect(formatNoteFraction(layout.moments[0].next)).toBe('≈3/20');
  });

  it('uses UGC source beats without adding the parser’s trailing speed padding', () => {
    const chart = parseUgc([
      '@VER 8', '@TICKS 480', "@BPM 0'0:120", '@BEAT 0:3/4', '@BEAT 1:5/8',
      "@TIL 1:0'0:1.0,1'0:2.0", '@USETIL 1', "#t 0'0:0,4", "#t 1'480:5,3", "#t 2'0:8,4",
    ].join('\n'));
    const layout = buildChartLayout(chart);
    expect(layout.measures.map(({ startTick, endTick, numerator, denominator }) =>
      [startTick, endTick, numerator, denominator])).toEqual([[0, 288, 3, 4], [288, 528, 5, 8], [528, 768, 5, 8]]);
    expect(layout.moments.map(({ resTick }) => resTick)).toEqual([0, 384, 528]);
    expect(layout.soflan.map(({ startTick, speedRate }) => [startTick, speedRate])).toEqual([[0, 1], [288, 2]]);
  });

  it('keeps a stray speed marker from adding thousands of empty measures', () => {
    const layout = buildChartLayout(parseC2s('BPM\t0\t0\t120\nTAP\t0\t0\t4\t4\nSFL\t0\t0\t38400000\t2'));
    expect(layout.measures.length).toBeLessThan(80);
  });
});
