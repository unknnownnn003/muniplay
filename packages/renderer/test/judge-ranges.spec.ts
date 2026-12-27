import { expect, it, vi } from 'vitest';
import {
  JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, MS_PER_FRAME, SPACE, SimulationEngine,
  buildJudgeRanges, buildSoflanPrefixTable,
  calcPosXEdge, calcPosZ, getEffectiveDeltaFrame, getPlayFrame, parseC2s, resolveSpeedValue,
} from '@muniplay/core';
import { Canvas2DFallbackRenderer, DEFAULT_JUDGE_RANGE_CONFIG, WebGL2FieldRenderer, type RenderFrameState } from '../src/index.js';
import { BAND_COLORS, JUDGE_BAND_FLOATS, JudgeBandGap, JudgeBandPart, JudgeRangeGeometry } from '../src/geometry/judge-ranges.js';
import { createCameraMatrices, projectWorldToScreen } from '../src/math.js';

const enabled = { ...DEFAULT_JUDGE_RANGE_CONFIG, enabled: true };
const tap = 'TAP\t1\t0\t4\t4';

function frame(engine: SimulationEngine, curMs: number): RenderFrameState {
  return {
    curMs, curFrame: curMs / MS_PER_FRAME, options: engine.getOptions(),
    snapshot: engine.getSnapshot(), recentJudges: [], fieldInfoMode: 'OFF',
    input: { groundMask: 0, airMask: 0 }, judgeRangeState: engine,
  };
}

function collect(bands: JudgeRangeGeometry, f: RenderFrameState, zMin: number = SPACE.VISIBILITY_Z_MIN): number[][] {
  bands.collect(f, getPlayFrame(f.curFrame, f.options), resolveSpeedValue(f.options.speed), zMin);
  return Array.from({ length: bands.count }, (_, i) =>
    Array.from(bands.data.subarray(i * JUDGE_BAND_FLOATS, (i + 1) * JUDGE_BAND_FLOATS)));
}

function heavenColumns(parts: number[][]): number[][] {
  return parts.filter(b => b[6] === JudgeBandPart.FILL && BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven);
}

it('tracks the mirrored note timeline and splits a band at the soflan reversal', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
  const tick = chart.judgeTicks[0];
  chart.notes[0].timelineId = tick.timelineId = 3;
  chart.soflanTimelines.set(3, buildSoflanPrefixTable(3, [{
    timelineId: 3, startBar: 1, startTick: 0, lengthTicks: 4, startMs: 1995, endMs: 2005, speedRate: -2,
  }]));
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { mirror: true, offsetA: 0.8, speed: 7 } });
  const mirrored = sim.getChart();
  const table = buildJudgeRanges(mirrored, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(mirrored, table, enabled);
  const state = frame(sim, 1940);
  const visible = heavenColumns(collect(batch, state));
  expect(visible).toHaveLength(3);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const speed = resolveSpeedValue(state.options.speed);
  const z = (t: number) => calcPosZ(getEffectiveDeltaFrame(mirrored, 3, nowMs, t), speed);
  const edges = [2000 + table.bounds[4], 1995, 2005, 2000 + table.bounds[5]];
  for (let i = 0; i < 3; i++) {
    const [x0, x1, z0, z1] = visible[i];
    expect(x0).toBeCloseTo(calcPosXEdge(8), 5);
    expect(x1).toBeCloseTo(calcPosXEdge(12), 5);
    expect(z0).toBeCloseTo(Math.min(z(edges[i]), z(edges[i + 1])), 4);
    expect(z1).toBeCloseTo(Math.max(z(edges[i]), z(edges[i + 1])), 4);
  }
});

it('does not bridge a discontinuous DCM reversal and clips the bands at the wall', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
  chart.dcmIntervals.push({ startBar: 1, startTick: 0, lengthTicks: 16, startMs: 2001, endMs: 2050, rate: -1 });
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const state = frame(sim, 1930);
  const visible = heavenColumns(collect(batch, state));
  expect(visible).toHaveLength(2);
  expect(visible[0][3]).toBeLessThan(SPACE.Z_JUDGE);
  expect(visible[1][2]).toBeGreaterThan(SPACE.Z_JUDGE);
  const clipped = heavenColumns(collect(batch, state, SPACE.Z_JUDGE));
  expect(clipped).toEqual([visible[1]]);
});

it('uses the grade palette and full-width end caps on simultaneous neighbours', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t0\t8\t4\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 0.8, judgePreset: 'normal' } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  // Give MISS visible space on both sides of the first Ground window.
  table.bounds[0] -= 12;
  table.bounds[JUDGE_RANGE_BOUNDS - 1] += 12;
  const batch = new JudgeRangeGeometry();
  const state = frame(sim, 1880);
  batch.configure(chart, table, enabled);
  const parts = collect(batch, state);
  const fills = parts.filter(b => b[6] === JudgeBandPart.FILL);
  const surfaces = parts.filter(b => b[6] === JudgeBandPart.FILL || b[6] === JudgeBandPart.AIR);
  expect(parts.slice(0, surfaces.length)).toEqual(surfaces);
  const [right, left] = heavenColumns(parts);
  expect(right[0]).toBe(left[1]);
  expect(right[7]).toBe(left[7]);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - nowMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  expect(left[2]).toBeCloseTo(zAt(2000 + table.bounds[5]), 4);
  expect(left[3]).toBeCloseTo(zAt(2000 + table.bounds[4]), 4);
  const edges = parts.filter(b => b[6] === JudgeBandPart.EDGE && b[0] === left[0] && b[4] < 1);
  expect(edges).toHaveLength(2);
  for (const bound of [table.bounds[0], table.bounds[JUDGE_RANGE_BOUNDS - 1]]) {
    expect(edges.some(b => Math.abs(b[2] - zAt(2000 + bound)) < 1e-4)).toBe(true);
  }
  expect(edges.every(b => b[2] === b[3])).toBe(true);
  const [farCap, nearCap] = edges.sort((a, b) => a[2] - b[2]);
  expect(nearCap[7]).toBeCloseTo(0.495, 5);
  expect(farCap[7]).toBeCloseTo(0.378, 5);
  expect(edges.every(b => b[0] === calcPosXEdge(4) && b[1] === calcPosXEdge(8))).toBe(true);
  const ground = fills.filter(b => b[0] === left[0] && b[4] < 1).sort((a, b) => b[2] - a[2]);
  const { miss, attack, justice, critical, heaven } = JUDGE_GRADE_COLORS;
  expect(ground.map(b => BAND_COLORS[b[5]])).toEqual([
    miss, attack, justice, critical, heaven, critical, justice, attack, miss,
  ]);
  const alphas = [0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.5];
  ground.forEach((b, i) => expect(b[7]).toBeCloseTo(alphas[i], 5));
  expect(ground.map(b => b[8])).toEqual([
    JudgeBandGap.START, 3, 3, 3, 3, 3, 3, 3, JudgeBandGap.END,
  ]);
  expect(ground[0][3]).toBeCloseTo(zAt(2000 + table.bounds[0]), 4);
  expect(ground[8][2]).toBeCloseTo(zAt(2000 + table.bounds[JUDGE_RANGE_BOUNDS - 1]), 4);
});

it('segments the Air strip by grade, caps its ends, and draws a red Mine column', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF\nMNE\t1\t0\t10\t4');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 0.5 } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const state = frame(sim, 1850);
  const parts = collect(batch, state);
  const playMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - playMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  const zBound = (i: number, k: number) => zAt(table.targetMs[i] + table.bounds[i * JUDGE_RANGE_BOUNDS + k]);
  const air = table.kind.indexOf(JudgeRangeKind.AIR);
  const airParts = parts.filter(b => b[4] > 1);
  const sides = airParts.filter(b => b[6] === JudgeBandPart.AIR).sort((a, b) => b[2] - a[2]);
  const airCaps = airParts.filter(b => b[6] === JudgeBandPart.AIR_CAP).sort((a, b) => a[2] - b[2]);
  expect(airCaps).toHaveLength(2);
  expect(airCaps[0][2]).toBeCloseTo(zBound(air, 9), 4);
  expect(airCaps[1][2]).toBeCloseTo(zBound(air, 0), 4);
  const airColors = [
    JUDGE_GRADE_COLORS.miss, JUDGE_GRADE_COLORS.attack, JUDGE_GRADE_COLORS.justice, JUDGE_GRADE_COLORS.critical,
    JUDGE_GRADE_COLORS.heaven, JUDGE_GRADE_COLORS.critical, JUDGE_GRADE_COLORS.justice, JUDGE_GRADE_COLORS.attack,
    JUDGE_GRADE_COLORS.miss,
  ];
  const strips = airColors.flatMap((color, i) => {
    const from = zBound(air, i);
    const to = zBound(air, i + 1);
    if (from <= to) return [];
    if (from > SPACE.Z_JUDGE && to < SPACE.Z_JUDGE) {
      return [{ color, from, to: SPACE.Z_JUDGE }, { color, from: SPACE.Z_JUDGE, to }];
    }
    return [{ color, from, to }];
  });
  expect(sides.map(b => BAND_COLORS[b[5]])).toEqual(strips.map(strip => strip.color));
  sides.forEach((b, i) => {
    expect(b[2]).toBeCloseTo(strips[i].to, 4);
    expect(b[3]).toBeCloseTo(strips[i].from, 4);
  });

  const mine = table.kind.indexOf(JudgeRangeKind.MINE);
  const mineParts = parts.filter(b => b[0] > 0);
  const red = mineParts.filter(b => b[6] === JudgeBandPart.FILL);
  expect(red).toHaveLength(1);
  expect(BAND_COLORS[red[0][5]]).toBe(JUDGE_GRADE_COLORS.mine);
  expect(red[0][2]).toBeCloseTo(zBound(mine, 9), 4);
  expect(red[0][3]).toBeCloseTo(zBound(mine, 0), 4);
  expect(red[0][7]).toBeCloseTo(0.90, 5);
  const caps = mineParts.filter(b => b[6] === JudgeBandPart.EDGE).sort((a, b) => a[2] - b[2]);
  expect(caps).toHaveLength(2);
  expect(caps[0][2]).toBeCloseTo(zBound(mine, 9), 4);
  expect(caps[1][2]).toBeCloseTo(zBound(mine, 0), 4);
});

it('fades on the offset play clock independently of scroll speed, soflan and DCM', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
  const warped = parseC2s('BPM\t0\t0\t120\n' + tap);
  warped.notes[0].timelineId = warped.judgeTicks[0].timelineId = 3;
  warped.soflanTimelines.set(3, buildSoflanPrefixTable(3, [{
    timelineId: 3, startBar: 0, startTick: 288, lengthTicks: 160, startMs: 1500, endMs: 2300, speedRate: 0.5,
  }]));
  warped.dcmIntervals.push({ startBar: 0, startTick: 192, lengthTicks: 256, startMs: 1000, endMs: 2300, rate: 1.6 });
  const base = new SimulationEngine(chart, { mode: 'play', playOptions: { speed: 4, offsetB: 1 } });
  const altered = new SimulationEngine(warped, { mode: 'play', playOptions: { speed: 7, offsetA: 2, offsetB: 1 } });
  const batch = new JudgeRangeGeometry();
  const warpedBatch = new JudgeRangeGeometry();
  const table = buildJudgeRanges(chart, base.getOptions());
  batch.configure(chart, table, enabled);
  warpedBatch.configure(warped, buildJudgeRanges(warped, altered.getOptions()), enabled);
  const centre = table.centreMs![0];
  const column = (geometry: JudgeRangeGeometry, sim: SimulationEngine, playMs: number) =>
    heavenColumns(collect(geometry, frame(sim, playMs + sim.getOptions().offsetA * MS_PER_FRAME)))[0];
  const near = column(batch, base, centre - 100)!;
  const mid = column(batch, base, centre - 325)!;
  const far = column(batch, base, centre - 445)!;
  expect(column(batch, base, centre - 200)?.[7]).toBeCloseTo(near[7], 6);
  expect(mid[7]).toBeCloseTo(0.5 * near[7], 6);
  expect(mid[7]).toBeLessThan(near[7]);
  expect(far[7]).toBeGreaterThan(0);
  expect(far[7]).toBeLessThan(mid[7] * 0.01);
  expect(column(batch, base, centre - 451)).toBeUndefined();
  const moved = column(warpedBatch, altered, centre - 325)!;
  expect(moved[2]).not.toBeCloseTo(mid[2], 3);
  expect(moved[7]).toBeCloseTo(mid[7], 6);
});

it('only colors the first pending window per lane and hands off smoothly after a real hit', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t16\t4\t4\nTAP\t1\t16\t8\t4');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const left = calcPosXEdge(4);
  const right = calcPosXEdge(8);
  const before = heavenColumns(collect(batch, frame(sim, 1940))).sort((a, b) => b[0] - a[0]);
  expect(before).toHaveLength(2);
  const [other, first] = before;
  expect(first[0]).toBeCloseTo(left, 5);
  expect(other[0]).toBeCloseTo(right, 5);
  expect(first[7]).toBe(other[7]);
  expect(first[2]).toBeCloseTo(calcPosZ((2000 + table.bounds[5] - 1940) / MS_PER_FRAME, resolveSpeedValue(sim.getOptions().speed)), 4);

  const hitFrame = 119;
  const event = sim.step(hitFrame, { frame: hitFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} }).judgeEvents;
  expect(event.map(e => e.tickId)).toEqual([chart.judgeTicks[0].id]);
  const hitMs = event[0].frame * MS_PER_FRAME;
  const at = (elapsed: number) => collect(batch, { ...frame(sim, hitMs + elapsed), recentJudges: event });
  const sharedFills = (parts: number[][]) => parts.filter(b => b[6] === JudgeBandPart.FILL && b[0] < 0);
  const independentFills = (parts: number[][]) => parts.filter(b => b[6] === JudgeBandPart.FILL && b[0] >= 0);
  const peak = (fills: number[][]) => Math.max(...fills.map(b => b[7]));
  expect(sharedFills(at(0))).toHaveLength(0);
  expect(peak(sharedFills(at(1)))).toBeGreaterThan(0);
  expect(peak(sharedFills(at(1)))).toBeLessThan(0.002);
  expect(peak(sharedFills(at(35)))).toBeCloseTo(0.45, 5);
  expect(peak(sharedFills(at(69)))).toBeCloseTo(0.899454, 5);
  expect(peak(sharedFills(at(70)))).toBeCloseTo(0.9, 5);
  for (const sample of [0, 1, 35, 70]) {
    expect(peak(independentFills(at(sample)))).toBeCloseTo(0.9, 5);
  }
  const middle = at(35);
  at(70);
  expect(at(35)).toEqual(middle);
});

it.each([1, 4])('keeps the whole column centered when an earlier %s-lane note overlaps', width => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t' + width + '\nTAP\t1\t16\t4\t6');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const wide = (parts: number[][]) => parts.filter(b => b[1] === calcPosXEdge(10));
  const initial = collect(batch, frame(sim, 1960));
  if (width === 1) {
    expect(heavenColumns(wide(initial))[0][7]).toBeCloseTo(0.9, 5);
    expect(wide(initial).every(b => b[0] === calcPosXEdge(4))).toBe(true);
  } else {
    expect(wide(initial)).toHaveLength(0);
    expect(initial.every(b => b[0] === calcPosXEdge(4) && b[1] === calcPosXEdge(8))).toBe(true);
    expect(initial.length).toBeGreaterThan(0);
  }
  const hitFrame = 119;
  const hit = sim.step(hitFrame, { frame: hitFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} }).judgeEvents;
  expect(hit).toHaveLength(1);
  const handoff = collect(batch, { ...frame(sim, hitFrame * MS_PER_FRAME + 35), recentJudges: hit });
  expect(handoff.every(b => b[0] === calcPosXEdge(4) && b[1] === calcPosXEdge(10))).toBe(true);
  expect(heavenColumns(handoff)[0][7]).toBeCloseTo(width === 1 ? 0.9 : 0.45, 5);
});

it('keeps a tapped Flick from flashing the next same-lane range before the slash judges', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL\nTAP\t1\t16\t4\t4');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, buildJudgeRanges(chart, sim.getOptions()), enabled);
  const tapFrame = 119;
  const tapped = sim.step(tapFrame, { frame: tapFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} });
  expect(tapped.judgeEvents).toHaveLength(0);
  expect(sim.isJudgeRangePending(0)).toBe(false);
  expect(collect(batch, frame(sim, tapFrame * MS_PER_FRAME))).toHaveLength(0);

  const slashFrame = 120;
  const slashed = sim.step(slashFrame, { frame: slashFrame, touch: { lanesMask: 32, pressMask: 0 }, air: {} });
  expect(slashed.judgeEvents.map(event => event.flickMotion)).toEqual(['R']);
  const at = (elapsed: number) =>
    collect(batch, { ...frame(sim, slashFrame * MS_PER_FRAME + elapsed), recentJudges: slashed.judgeEvents });
  expect(at(0)).toHaveLength(0);
  expect(heavenColumns(at(35))[0][7]).toBeCloseTo(0.45, 5);
  expect(heavenColumns(at(70))[0][7]).toBeCloseTo(0.9, 5);
});

it('shows the transport state on a seek or repeated paused frame without a previous draw', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t16\t4\t4');
  const sim = new SimulationEngine(chart, { mode: 'autoplay' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const rendered = new JudgeRangeGeometry();
  const fresh = new JudgeRangeGeometry();
  for (const batch of [rendered, fresh]) batch.configure(chart, table, enabled);
  sim.seek(1950 / MS_PER_FRAME);
  const before = collect(rendered, frame(sim, 1950));
  const time = 2010;
  sim.seek(time / MS_PER_FRAME);
  expect(sim.isJudgeRangePending(0)).toBe(false);
  expect(sim.isJudgeRangePending(1)).toBe(true);
  const after = collect(fresh, frame(sim, time));
  expect(after).toEqual(collect(rendered, frame(sim, time)));
  expect(after).toEqual(collect(rendered, frame(sim, time)));
  expect(heavenColumns(after)[0][7]).toBeCloseTo(0.9, 5);
  const cap = after.filter(b => b[6] === JudgeBandPart.EDGE).sort((a, b) => a[2] - b[2])[0];
  expect(cap[2]).toBeCloseTo(calcPosZ((table.targetMs[1] + table.bounds[19] - time) / MS_PER_FRAME,
    resolveSpeedValue(sim.getOptions().speed)), 4);
  sim.seek(1950 / MS_PER_FRAME);
  expect(collect(rendered, frame(sim, 1950))).toEqual(before);
});

it('only colors the first Air on shared lanes and keeps a parallel Air visible', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF' +
    '\nTAP\t1\t16\t4\t4\nAIR\t1\t16\t4\t4\tTAP\tDEF\nTAP\t1\t16\t8\t4\nAIR\t1\t16\t8\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const air = collect(batch, frame(sim, 1950))
    .filter(b => b[6] === JudgeBandPart.AIR && BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven);
  expect(air).toHaveLength(2);
  const [first, parallel] = air.sort((a, b) => a[0] - b[0]);
  expect(first[2]).toBeGreaterThan(parallel[2]);
  expect(first[7]).toBeCloseTo(0.9, 5);
  expect(parallel[7]).toBe(first[7]);
});

it('merges adjacent equal Air windows and updates the outer edges as members resolve', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t8\t2\nAIR\t1\t0\t8\t2\tTAP\tDEF' +
    '\nTAP\t1\t0\t4\t2\nAIR\t1\t0\t4\t2\tTAP\tDEF' +
    '\nTAP\t1\t0\t6\t2\nAIR\t1\t0\t6\t2\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  const airOnly = { ...enabled, ground: false };
  batch.configure(chart, table, airOnly);
  const bars = (time: number, resolveLane = -1) => collect(batch, {
    ...frame(sim, time),
    judgeRangeState: { isJudgeRangePending: tick => chart.judgeTicks[tick].lane !== resolveLane },
  });
  const best = (parts: number[][]) => parts.filter(b => BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven);
  const merged = best(bars(1950));
  expect(merged).toHaveLength(1);
  expect(merged[0][0]).toBeCloseTo(calcPosXEdge(4) + 0.45, 5);
  expect(merged[0][1]).toBeCloseTo(calcPosXEdge(10) - 0.45, 5);
  expect(bars(1950).filter(b => b[6] === JudgeBandPart.AIR_CAP)).toHaveLength(2);
  const shorter = best(bars(1950, 4));
  expect(shorter).toHaveLength(1);
  expect(shorter[0][0]).toBeCloseTo(calcPosXEdge(6) + 0.45, 5);
  expect(shorter[0][1]).toBe(merged[0][1]);
  expect(best(bars(1950, 6))).toHaveLength(2);
  expect(best(bars(1950))).toEqual(merged);

  const right = table.lane.findIndex((lane, i) => lane === 8 && table.kind[i] === JudgeRangeKind.AIR);
  const middle = table.lane.findIndex((lane, i) => lane === 6 && table.kind[i] === JudgeRangeKind.AIR);
  table.lane[right] -= 0.5;
  table.width[right] += 0.5;
  table.width[middle] -= 0.5;
  batch.configure(chart, { ...table }, airOnly);
  expect(best(bars(1950))).toEqual(merged);

  table.bounds[right * JUDGE_RANGE_BOUNDS] -= 10;
  expect(best(bars(1950))).toHaveLength(2);
});

it('fades Air on the play clock over the 80 ms before the offset window opens', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetA: 1, offsetB: -1.5 } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const air = table.kind.indexOf(JudgeRangeKind.AIR);
  const open = table.targetMs[air] + table.bounds[air * JUDGE_RANGE_BOUNDS];
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, { ...enabled, ground: false });
  const mediaTime = (delta: number) => open + delta + sim.getOptions().offsetA * MS_PER_FRAME;
  const at = (delta: number) => collect(batch, frame(sim, mediaTime(delta)));
  const heaven = (parts: number[][]) => parts.find(b => b[6] === JudgeBandPart.AIR && BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven);
  expect(at(-81)).toHaveLength(0);
  const half = at(-40);
  expect(heaven(half)?.[7]).toBeCloseTo(0.45, 5);
  expect(heaven(at(0))?.[7]).toBeCloseTo(0.9, 5);
  const far = at(-79);
  expect(heaven(far)?.[7]).toBeGreaterThan(0);
  expect(heaven(far)?.[7]).toBeLessThan(0.002);
  sim.seek(mediaTime(-40) / MS_PER_FRAME);
  expect(at(-40)).toEqual(half);
});

it('only displays the next pending tick on each Air Crush, even when its ticks move to different lanes', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nALD\t1\t0\t0\t1\t24\t5.0\t96\t12\t1\t5.0\tCYN' +
    '\nALD\t1\t0\t15\t1\t24\t6.0\t96\t15\t1\t6.0\tCYN');
  const sim = new SimulationEngine(chart, { mode: 'autoplay' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const moving = Array.from(table.lane.keys()).filter(i => table.noteId[i] === table.noteId[0]);
  const [first, next] = moving;
  expect(table.kind[first]).toBe(JudgeRangeKind.AIR_CRUSH);
  expect(table.lane[next]).toBeGreaterThan(table.lane[first] + table.width[first]);
  const beforeTime = table.targetMs[first] - 10;
  expect(table.targetMs[next] + table.bounds[next * JUDGE_RANGE_BOUNDS]).toBeLessThan(beforeTime);

  const capsAt = (time: number) => {
    sim.seek(time / MS_PER_FRAME);
    return collect(batch, frame(sim, time)).filter(b => b[6] === JudgeBandPart.AIR_CAP);
  };
  const before = capsAt(beforeTime);
  expect(before).toHaveLength(4);
  const movingCaps = (parts: number[][]) => parts.filter(b => b[0] < calcPosXEdge(15));
  const rightEdge = (i: number) => calcPosXEdge(table.lane[i] + table.width[i]) - 0.45;
  expect(movingCaps(before)).toHaveLength(2);
  expect(movingCaps(before)[0][1]).toBeCloseTo(rightEdge(first), 5);
  const after = capsAt(table.targetMs[first] + 10);
  expect(after).toHaveLength(4);
  expect(movingCaps(after)).toHaveLength(2);
  expect(movingCaps(after)[0][1]).toBeCloseTo(rightEdge(next), 5);
  expect(capsAt(beforeTime)).toEqual(before);
});

it('filters coincident Air independently and removes resolved/expired bands across seeks', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  const airOnly = { ...enabled, ground: false, flick: false, mine: false };
  batch.configure(chart, table, airOnly);
  expect(collect(batch, frame(sim, 1970)).every(b => b[4] > 1)).toBe(true);
  batch.configure(chart, table, enabled);
  expect(collect(batch, frame(sim, 1970)).some(b => b[4] < 1)).toBe(true);
  const hitFrame = 119;
  sim.step(hitFrame, { frame: hitFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} });
  const pending = collect(batch, frame(sim, hitFrame * MS_PER_FRAME));
  expect(pending.length).toBeGreaterThan(0);
  expect(pending.every(b => b[4] > 1)).toBe(true);
  expect(collect(batch, frame(sim, 2400))).toHaveLength(0);
  sim.seek(1970 / MS_PER_FRAME);
  expect(collect(batch, frame(sim, 1970)).some(b => b[4] < 1)).toBe(true);
});

it('submits one GPU batch with reusable storage only while enabled', () => {
  const drawArraysInstanced = vi.fn();
  const createBuffer = vi.fn(() => ({}));
  const createProgram = vi.fn(() => ({}));
  const createVertexArray = vi.fn(() => ({}));
  const calls = { drawArraysInstanced, createBuffer, createProgram, createVertexArray };
  const gl = new Proxy(calls, {
    get: (target, prop: keyof typeof calls) => target[prop] ?? (/^[A-Z]/.test(prop) ? 1 : () => true),
  });
  const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement }, gl as unknown as WebGL2RenderingContext);
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  renderer.setChart(chart);
  const state = frame(sim, 1940);
  renderer.render(state);
  const baseline = renderer.getTelemetry();
  const instancedBefore = drawArraysInstanced.mock.calls.length;
  createProgram.mockClear();
  createVertexArray.mockClear();
  createBuffer.mockClear();
  renderer.setJudgeRanges(table, enabled);
  renderer.render(state);
  expect(drawArraysInstanced.mock.calls.length).toBe(instancedBefore * 2 + 1);
  expect(renderer.getTelemetry().drawCalls).toBe(baseline.drawCalls + 1);
  expect(renderer.getTelemetry().drawCalls).toBeLessThanOrEqual(25);
  renderer.setJudgeRanges(table, { ...enabled, opacity: 0 });
  renderer.render(state);
  expect(renderer.getTelemetry().drawCalls).toBe(baseline.drawCalls);
  expect(drawArraysInstanced.mock.calls.length).toBe(instancedBefore * 3 + 1);
  renderer.setJudgeRanges(table, { ...enabled, ground: false, air: false });
  renderer.render(state);
  expect(renderer.getTelemetry().drawCalls).toBe(baseline.drawCalls);
  expect(renderer.getTelemetry().resourceAllocCount).toBe(baseline.resourceAllocCount);
  expect(createProgram).not.toHaveBeenCalled();
  expect(createVertexArray).not.toHaveBeenCalled();
  expect(createBuffer).not.toHaveBeenCalled();
  renderer.dispose();
});

it('paints projected Canvas2D grade gaps and Air strips under the field foreground', () => {
  const operations: { css: string; alpha: number; stroke: boolean; points: number[][]; width?: number }[] = [];
  let points: number[][] = [];
  const css = (rgb: readonly number[]) => 'rgb(' + rgb.map(c => Math.round(c * 255)).join(',') + ')';
  const palette = BAND_COLORS.map(css);
  const heaven = css(JUDGE_GRADE_COLORS.heaven);
  const ctx = new Proxy({
    fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1,
    save() { savedAlpha = this.globalAlpha; },
    restore() { this.globalAlpha = savedAlpha; },
    beginPath() { points = []; },
    moveTo(x: number, y: number) { points.push([x, y]); },
    lineTo(x: number, y: number) { points.push([x, y]); },
    fill() { operations.push({ css: this.fillStyle, alpha: this.globalAlpha, stroke: false, points }); },
    stroke() { operations.push({ css: this.strokeStyle, alpha: this.globalAlpha, stroke: true, points, width: this.lineWidth }); },
  }, { get: (target, prop: keyof typeof target) => target[prop] ?? (() => {}) });
  let savedAlpha = 1;
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Canvas2DFallbackRenderer({ canvas, quality: 'minimal' });
  renderer.resize(1280, 720, 1);
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const state = frame(sim, 1900);
  renderer.setChart(chart);
  const table = buildJudgeRanges(chart, sim.getOptions());
  renderer.setJudgeRanges(table, { ...enabled, opacity: 0 });
  renderer.render(state);
  const baseline = operations.splice(0);
  expect(baseline.some(op => op.css === heaven)).toBe(false);

  renderer.setJudgeRanges(table, { ...enabled, air: false, opacity: 1 });
  renderer.render(state);
  const rangeStart = 2;
  const ground = operations.slice(rangeStart, operations.length - baseline.length + rangeStart);
  expect(operations.slice(0, rangeStart).concat(operations.slice(rangeStart + ground.length))).toEqual(baseline);
  const fills = ground.filter(op => !op.stroke && op.css !== '#000').sort((a, b) => a.points[0][1] - b.points[0][1]);
  const strokes = ground.filter(op => op.stroke);
  expect(ground.slice(-2)).toEqual(strokes);
  expect(strokes.map(op => op.width)).toEqual([1, 1]);
  expect(strokes.every(op => op.points.length === 2 && op.points[0][1] === op.points[1][1])).toBe(true);
  expect(strokes.map(op => op.css)).toEqual(Array(2).fill(palette[6]));
  expect(fills.find(op => op.css === heaven)?.alpha).toBeCloseTo(1, 5);
  expect(new Set(fills.map(op => op.css)).size).toBeGreaterThan(2);
  for (let i = 1; i < fills.length; i++) {
    const gap = fills[i].css === fills[i - 1].css ? 0 : 1;
    expect(fills[i].points[0][1] - fills[i - 1].points[2][1]).toBeCloseTo(gap, 4);
  }

  const farCap = strokes.reduce((a, b) => a.points[0][1] < b.points[0][1] ? a : b);
  const widthOf = (points: number[][]) => points[1][0] - points[0][0];
  expect(widthOf(fills[0].points)).toBeCloseTo(widthOf(farCap.points) * 0.4, 5);
  expect((fills[0].points[0][0] + fills[0].points[1][0]) * 0.5)
    .toBeCloseTo((farCap.points[0][0] + farCap.points[1][0]) * 0.5, 5);
  const outlines = ground.filter(op => op.css === '#000');
  expect(outlines).toHaveLength(fills.length);
  for (const outline of outlines) {
    expect(outline.points).toHaveLength(8);
    expect(widthOf(outline.points)).toBeCloseTo(1, 5);
    expect(widthOf(outline.points.slice(4))).toBeCloseTo(1, 5);
  }

  operations.length = 0;
  renderer.setJudgeRanges(table, { ...enabled, ground: false });
  renderer.render(state);
  const airFills = operations.filter(op => op.css === heaven && !op.stroke);
  expect(airFills).toHaveLength(1);
  const [strip] = airFills;
  expect(strip.alpha).toBeCloseTo(0.9, 5);
  expect(strip.points).toHaveLength(4);
  const caps = operations.filter(op => op.stroke && op.css === palette[6]);
  expect(caps).toHaveLength(2);
  const [farAir, nearAir] = caps.sort((a, b) => a.points[0][1] - b.points[0][1]);
  const bands = operations.filter(op => !op.stroke && palette.slice(0, 5).includes(op.css))
    .sort((a, b) => a.points[0][1] - b.points[0][1]);
  expect(farAir.points[0]).toEqual(bands[0].points[0]);
  expect(farAir.points[1]).toEqual(bands[0].points[1]);
  expect(nearAir.points[0]).toEqual(bands.at(-1)!.points[3]);
  expect(nearAir.points[1]).toEqual(bands.at(-1)!.points[2]);

  const geometry = new JudgeRangeGeometry();
  geometry.configure(chart, table, { ...enabled, ground: false });
  const airEnd = collect(geometry, state).filter(b => b[6] === JudgeBandPart.AIR_CAP).sort((a, b) => a[2] - b[2])[0];
  const vp = renderer.getViewportPixels();
  const camera = createCameraMatrices(vp.aspect);
  const [airLeft, airRight, z, , y] = airEnd;
  const projectX = (x: number) => vp.x + projectWorldToScreen(x, y, z, vp.width, vp.height, camera.viewProj).x;
  expect(farAir.points[1][0]).toBeCloseTo(projectX(airRight), 4);
  const projectedLaneThird = projectX(airRight) - projectX(airRight - SPACE.LANE_WIDTH / 3);
  expect(projectedLaneThird).toBeLessThan((projectX(airRight) - projectX(airLeft)) * 0.1);
  expect(widthOf(farAir.points)).toBeCloseTo(projectedLaneThird, 4);
  const originalWidth = vp.width;
  renderer.resize(320, 180, 1);
  operations.length = 0;
  renderer.render(state);
  const smallCaps = operations.filter(op => op.stroke && op.css === palette[6])
    .sort((a, b) => a.points[0][1] - b.points[0][1]);
  expect(smallCaps).toHaveLength(2);
  expect(widthOf(smallCaps[0].points)).toBeCloseTo(3, 5);
  expect(widthOf(smallCaps[1].points)).toBeCloseTo(widthOf(nearAir.points) * vp.width / originalWidth, 5);

  for (const [noteWidth, viewWidth] of [[12, 1280], [1, 320]]) {
    const sizedChart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t' + noteWidth);
    const sizedSim = new SimulationEngine(sizedChart, { mode: 'play' });
    renderer.resize(viewWidth, viewWidth * 9 / 16, 1);
    renderer.setChart(sizedChart);
    renderer.setJudgeRanges(buildJudgeRanges(sizedChart, sizedSim.getOptions()), enabled);
    operations.length = 0;
    renderer.render(frame(sizedSim, 1900));
    const colors = operations.filter(op => !op.stroke && palette.slice(0, 5).includes(op.css));
    const far = colors.sort((a, b) => a.points[0][1] - b.points[0][1])[0];
    const cap = operations.filter(op => op.stroke && op.css === palette[6])
      .sort((a, b) => a.points[0][1] - b.points[0][1])[0];
    const width = widthOf(cap.points);
    const expected = noteWidth === 12 ? width * (2 / 12) : Math.min(4, width - 2);
    expect(widthOf(far.points)).toBeCloseTo(expected, 5);
  }
  renderer.setChart(null);
  operations.length = 0;
  renderer.render(state);
  expect(operations.some(op => palette.slice(0, 6).includes(op.css))).toBe(false);
  renderer.dispose();
});
