import { describe, expect, it } from 'vitest';
import {
  MS_PER_FRAME,
  SPACE,
  buildSoflanPrefixTable,
  calcPosXCenter,
  calcPosXEdge,
  calcPosY,
  calcPosYBar,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  integrateSoflan,
  parseC2s,
  sampleAirSlideState,
  sampleSlideLaneWidth,
  transformChartMirror,
  type SoflanInterval,
} from '@muniplay/core';

function bruteForceIntegrateSoflan(
  intervals: readonly SoflanInterval[],
  curMs: number,
  noteMs: number,
  allowPast: boolean,
): number {
  if (curMs > noteMs && !allowPast) return noteMs;
  const lo = Math.min(curMs, noteMs);
  const hi = Math.max(curMs, noteMs);
  let delta = 0;
  for (const iv of intervals) {
    const oLo = Math.max(lo, iv.startMs);
    const oHi = Math.min(hi, iv.endMs);
    if (oHi > oLo) {
      delta += (oHi - oLo) * (iv.speedRate - 1.0);
    }
  }
  return curMs <= noteMs ? noteMs + delta : noteMs - delta;
}

describe('kinematics: O(log K) Soflan prefix-integral & DCM & 3D projection', () => {
  it('matches arcade runtime integrateSoflan identically across stops, slowdowns, negative speed, and overlaps', () => {
    const intervals: SoflanInterval[] = [
      { timelineId: 0, startBar: 0, startTick: 0, lengthTicks: 0, startMs: 1000, endMs: 2000, speedRate: 0.0 },
      { timelineId: 0, startBar: 0, startTick: 0, lengthTicks: 0, startMs: 1500, endMs: 3000, speedRate: 2.5 },
      { timelineId: 0, startBar: 0, startTick: 0, lengthTicks: 0, startMs: 4000, endMs: 4500, speedRate: -1.0 },
      { timelineId: 0, startBar: 0, startTick: 0, lengthTicks: 0, startMs: 5000, endMs: 6000, speedRate: 0.25 },
    ];
    const table = buildSoflanPrefixTable(0, intervals);

    const samplePoints = [0, 500, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4250, 5500, 7000];
    for (const curMs of samplePoints) {
      for (const noteMs of samplePoints) {
        for (const allowPast of [false, true]) {
          const fast = integrateSoflan(table, curMs, noteMs, allowPast);
          const ref = bruteForceIntegrateSoflan(intervals, curMs, noteMs, allowPast);
          expect(fast).toBeCloseTo(ref, 9);
        }
      }
    }
  });

  it('evaluates DCM strictly at (curFrame + deltaFrame)*MS_PER_FRAME + 1.0 and skips rate===0', () => {
    const chart = parseC2s(
      [
        'BPM_DEF\t120\t120\t120\t120',
        'BPM\t0\t0\t120',
        'DCM\t1\t0\t384\t2.0', // [2000, 4000) rate 2.0
        'DCM\t2\t0\t384\t0.0', // [4000, 6000) rate 0.0 (must be skipped!)
        'TAP\t1\t0\t0\t4',
      ].join('\n'),
    );

    const fAt2000 = 2000 / MS_PER_FRAME;
    // At curFrame = 100, deltaFrame = fAt2000 - 100 -> evalMs = 2000 + 1.0 = 2001 -> active!
    expect(getDcmMultiplier(chart, 100, fAt2000 - 100, true, true)).toBe(2.0);
    // Disabled when applyOffset=false or applyDcm=false or deltaFrame <= 0
    expect(getDcmMultiplier(chart, 100, fAt2000 - 100, false, true)).toBe(1.0);
    expect(getDcmMultiplier(chart, 100, fAt2000 - 100, true, false)).toBe(1.0);
    expect(getDcmMultiplier(chart, fAt2000, 0, true, true)).toBe(1.0);
    expect(getDcmMultiplier(chart, fAt2000 + 10, -10, true, true)).toBe(1.0);
    // Rate 0.0 interval at [4000, 6000) must be skipped -> returns 1.0!
    const fAt5000 = 5000 / MS_PER_FRAME;
    expect(getDcmMultiplier(chart, 100, fAt5000 - 100, true, true)).toBe(1.0);
  });

  it('projects 3D X/Y/Z coordinates and samples multi-timeline delta frames & slide paths', () => {
    expect(calcPosZ(0, 4.8)).toBe(SPACE.Z_JUDGE);
    expect(calcPosZ(60, 4.8, 1.0)).toBe(-497.0000305175781);
    expect(calcPosXEdge(0)).toBe(-32.0);
    expect(calcPosXEdge(16)).toBe(32.0);
    expect(calcPosXCenter(0, 16)).toBe(0.0);
    expect(calcPosXCenter(4, 4)).toBe(-8.0);
    expect(calcPosY(1)).toBe(0);
    expect(calcPosY(5)).toBeCloseTo(15.574, 4);
    expect(calcPosYBar(5)).toBeCloseTo(15.574 + 0.15, 4);

    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        'SFL\t0\t0\t384\t0.5', // timeline 0: [0, 2000) rate 0.5
        'SLP\t0\t0\t384\t2.0\t1', // timeline 1: [0, 2000) rate 2.0
        'TAP\t1\t0\t0\t4',
      ].join('\n'),
    );
    expect(getEffectiveDeltaFrame(chart, 0, 0, 2000)).toBeCloseTo(1000 / MS_PER_FRAME, 6);
    expect(getEffectiveDeltaFrame(chart, 1, 0, 2000)).toBeCloseTo(4000 / MS_PER_FRAME, 6);

    const slideSample = sampleSlideLaneWidth(
      [
        { bar: 0, tick: 0, resTick: 0, msec: 0, lane: 0, width: 4, isRelay: true, timelineId: 0 },
        { bar: 1, tick: 0, resTick: 384, msec: 2000, lane: 8, width: 8, isRelay: true, timelineId: 0 },
      ],
      1000,
    );
    expect(slideSample).toEqual({ lane: 4, width: 6 });

    const airSlideSample = sampleAirSlideState(
      [
        { bar: 0, tick: 0, resTick: 0, msec: 0, lane: 2, width: 4, height: 1, height10: 10, isRelay: true, timelineId: 0 },
        { bar: 1, tick: 0, resTick: 384, msec: 2000, lane: 10, width: 4, height: 5, height10: 50, isRelay: true, timelineId: 0 },
      ],
      500,
    );
    expect(airSlideSample).toEqual({ lane: 4, width: 4, height: 2 });
  });
});

describe('mirror transform involution', () => {
  it('reflects lanes, SLA areas, air directions, ExTap directions, and restores original on double application', () => {
    const chart = parseC2s(
      [
        'BPM\t0\t0\t160',
        'SLA\t1\t0\t0\t6\t384\t1',
        'CHR\t1\t0\t0\t4\tRC',
        'AUR\t1\t0\t0\t4\tCHR\tDEF',
        'CHR\t1\t96\t2\t4\tLS',
        'ADL\t1\t96\t2\t4\tCHR\tDEF',
        'FLK\t1\t192\t1\t3\tL',
        'SLD\t2\t0\t0\t4\t192\t10\t2\tSLD',
        'ALD\t3\t0\t0\t4\t48\t5.0\t96\t12\t4\t6.0\tCYN',
      ].join('\n'),
    );

    const mirrored = transformChartMirror(chart);
    expect(mirrored.slideAreas[0].lane).toBe(10); // 16 - 0 - 6
    expect(mirrored.notes[0].lane).toBe(12); // 16 - 0 - 4
    expect(mirrored.notes[0].exDirection).toBe('LC');
    expect(mirrored.notes[0].airDirection).toBe('AUL');
    expect(mirrored.notes[1].lane).toBe(10); // 16 - 2 - 4
    expect(mirrored.notes[1].exDirection).toBe('RS');
    expect(mirrored.notes[1].airDirection).toBe('ADR');
    expect(mirrored.notes[2].lane).toBe(12); // 16 - 1 - 3
    expect(mirrored.notes[2].flickDirection).toBe('R');
    expect(mirrored.notes[3].slideNodes![0].lane).toBe(12);
    expect(mirrored.notes[3].slideNodes![1].lane).toBe(4); // 16 - 10 - 2

    const restored = transformChartMirror(mirrored);
    expect(restored.notes).toEqual(chart.notes);
    expect(restored.slideAreas).toEqual(chart.slideAreas);
    expect(restored.judgeTicks).toEqual(chart.judgeTicks);
  });
});
