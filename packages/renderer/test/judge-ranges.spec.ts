import { expect, it, vi } from 'vitest';
import {
  JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, MS_PER_FRAME, SPACE, SimulationEngine,
  buildJudgeRanges, buildSoflanPrefixTable,
  calcPosXEdge, calcPosZ, getEffectiveDeltaFrame, getPlayFrame, judgeTargetFrame, parseC2s, resolveSpeedValue,
} from '@muniplay/core';
import { Canvas2DFallbackRenderer, DEFAULT_JUDGE_RANGE_CONFIG, WebGL2FieldRenderer, type RenderFrameState } from '../src/index.js';
import { BAND_COLORS, JUDGE_BAND_FLOATS, JudgeBandEdge, JudgeBandPart, JudgeRangeGeometry } from '../src/geometry/judge-ranges.js';
import { airHeightToWorldYBar, createCameraMatrices, projectWorldToScreen } from '../src/math.js';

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

function heavenBands(parts: number[][]): number[][] {
  return parts.filter(b => b[6] === JudgeBandPart.GROUND && BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven);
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
  const visible = heavenBands(collect(batch, state));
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
  const visible = heavenBands(collect(batch, state));
  expect(visible).toHaveLength(2);
  expect(visible[0][3]).toBeLessThan(SPACE.Z_JUDGE);
  expect(visible[1][2]).toBeGreaterThan(SPACE.Z_JUDGE);
  const clipped = heavenBands(collect(batch, state, SPACE.Z_JUDGE));
  expect(clipped).toEqual([visible[1]]);
});

function caps(parts: number[][]): number[] {
  return parts.flatMap(b => [
    ...(b[8] & JudgeBandEdge.START_CAP ? [b[2]] : []),
    ...(b[8] & JudgeBandEdge.END_CAP ? [b[3]] : []),
  ]).sort((a, b) => a - b);
}

it('uses full judgement width, near-solid grade edges and matching end caps on neighbours', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t0\t8\t4');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 0.8, judgePreset: 'normal' } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  // Give MISS visible space on both sides of the first Ground window.
  table.bounds[0] -= 12;
  table.bounds[JUDGE_RANGE_BOUNDS - 1] += 12;
  const batch = new JudgeRangeGeometry();
  const state = frame(sim, 1880);
  batch.configure(chart, table, enabled);
  const fills = collect(batch, state);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - nowMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  for (let row = 0; row < table.count; row++) {
    const x0 = calcPosXEdge(table.lane[row]);
    const x1 = calcPosXEdge(table.lane[row] + table.width[row]);
    const bands = fills.filter(b => b[0] === x0);
    expect(bands.length).toBeGreaterThan(0);
    for (const b of bands) {
      expect(b[1]).toBe(x1);
      expect(b.slice(9)).toEqual(b.slice(0, 4));
      expect(b[7]).toBeCloseTo(0.9, 5);
      expect(b[8] & (JudgeBandEdge.LEFT | JudgeBandEdge.RIGHT)).toBe(3);
    }
    const base = row * JUDGE_RANGE_BOUNDS;
    const ends = caps(bands);
    expect(ends).toHaveLength(2);
    expect(ends[0]).toBeCloseTo(zAt(2000 + table.bounds[base + 9]), 4);
    expect(ends[1]).toBeCloseTo(zAt(2000 + table.bounds[base]), 4);
    const [heaven] = heavenBands(bands);
    expect(heaven[2]).toBeCloseTo(zAt(2000 + table.bounds[base + 5]), 4);
    expect(heaven[3]).toBeCloseTo(zAt(2000 + table.bounds[base + 4]), 4);
    expect(heaven[8] & (JudgeBandEdge.START | JudgeBandEdge.END)).toBe(12);
  }
  const ground = fills.filter(b => b[0] === calcPosXEdge(4)).sort((a, b) => b[2] - a[2]);
  const { miss, attack, justice, critical, heaven } = JUDGE_GRADE_COLORS;
  expect(ground.map(b => BAND_COLORS[b[5]])).toEqual([
    miss, attack, justice, critical, heaven, critical, justice, attack, miss,
  ]);
});

it('uses the whole Air span for the graded sides and caps and draws a full-width Mine frame', () => {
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
  const sides = parts.filter(b => b[6] === JudgeBandPart.AIR).sort((a, b) => b[2] - a[2]);
  const airEnds = caps(sides);
  expect(airEnds).toHaveLength(2);
  expect(airEnds[0]).toBeCloseTo(zBound(air, 9), 4);
  expect(airEnds[1]).toBeCloseTo(zBound(air, 0), 4);
  const airColors = [
    JUDGE_GRADE_COLORS.miss, JUDGE_GRADE_COLORS.attack, JUDGE_GRADE_COLORS.justice, JUDGE_GRADE_COLORS.critical,
    JUDGE_GRADE_COLORS.heaven, JUDGE_GRADE_COLORS.critical, JUDGE_GRADE_COLORS.justice, JUDGE_GRADE_COLORS.attack,
    JUDGE_GRADE_COLORS.miss,
  ];
  const strips = airColors.flatMap((color, i) => {
    const from = zBound(air, i);
    const to = zBound(air, i + 1);
    if (from <= to) return [];
    return [{ color, from, to }];
  });
  expect(sides.map(b => BAND_COLORS[b[5]])).toEqual(strips.map(strip => strip.color));
  sides.forEach((b, i) => {
    expect(b[0]).toBe(calcPosXEdge(4));
    expect(b[1]).toBe(calcPosXEdge(8));
    expect(b[2]).toBeCloseTo(strips[i].to, 4);
    expect(b[3]).toBeCloseTo(strips[i].from, 4);
    expect(b[8] & (JudgeBandEdge.LEFT | JudgeBandEdge.RIGHT)).toBe(3);
  });

  const mine = table.kind.indexOf(JudgeRangeKind.MINE);
  const red = parts.filter(b => BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.mine);
  expect(red).toHaveLength(1);
  expect(red[0].slice(0, 2)).toEqual([calcPosXEdge(10), calcPosXEdge(14)]);
  expect(red[0][2]).toBeCloseTo(zBound(mine, 9), 4);
  expect(red[0][3]).toBeCloseTo(zBound(mine, 0), 4);
  expect(red[0][7]).toBeCloseTo(0.90, 5);
  expect(caps(red)).toEqual(red[0].slice(2, 4));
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
  const bandAt = (geometry: JudgeRangeGeometry, sim: SimulationEngine, playMs: number) =>
    heavenBands(collect(geometry, frame(sim, playMs + sim.getOptions().offsetA * MS_PER_FRAME)))[0];
  const near = bandAt(batch, base, centre - 100)!;
  const mid = bandAt(batch, base, centre - 325)!;
  const far = bandAt(batch, base, centre - 445)!;
  expect(bandAt(batch, base, centre - 200)?.[7]).toBeCloseTo(near[7], 6);
  expect(mid[7]).toBeCloseTo(0.5 * near[7], 6);
  expect(mid[7]).toBeLessThan(near[7]);
  expect(far[7]).toBeGreaterThan(0);
  expect(far[7]).toBeLessThan(mid[7] * 0.01);
  expect(bandAt(batch, base, centre - 451)).toBeUndefined();
  const moved = bandAt(warpedBatch, altered, centre - 325)!;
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
  const before = heavenBands(collect(batch, frame(sim, 1940))).sort((a, b) => b[0] - a[0]);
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
  const sharedFills = (parts: number[][]) => parts.filter(b => b[6] === JudgeBandPart.GROUND && b[0] < 0);
  const independentFills = (parts: number[][]) => parts.filter(b => b[6] === JudgeBandPart.GROUND && b[0] >= 0);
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

it.each([[0, 0], [1, 2]])('shows overlapping taps at ticks %s and %s in the same judge rank', (firstTick, nextTick) => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t' + firstTick + '\t4\t4\nTAP\t1\t' + nextTick + '\t6\t4');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const batch = new JudgeRangeGeometry();
  const table = buildJudgeRanges(chart, sim.getOptions());
  const rank = (row: number) => Math.trunc(judgeTargetFrame(table.targetMs[row]));
  expect(rank(0)).toBe(rank(1));
  batch.configure(chart, table, enabled);
  const sample = Math.ceil(judgeTargetFrame(table.targetMs[1]));
  const bands = heavenBands(collect(batch, frame(sim, sample * MS_PER_FRAME))).sort((a, b) => a[0] - b[0]);
  expect(bands.map(b => b.slice(0, 2))).toEqual([
    [calcPosXEdge(4), calcPosXEdge(8)], [calcPosXEdge(8), calcPosXEdge(10)],
  ]);

  const press = 1 << 9;
  const hit = sim.step(sample, { frame: sample, touch: { lanesMask: press, pressMask: press }, air: {} });
  expect(hit.judgeEvents.map(event => event.lane)).toEqual([6]);
});

it.each([
  { width: 1, visible: true },
  { width: 4, visible: false },
])('uses the complete next frame when an earlier $width-lane tap partially overlaps it', ({ width, visible }) => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t' + width + '\nTAP\t1\t16\t4\t6');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const fullWidth = [calcPosXEdge(4), calcPosXEdge(10)];
  const spans = (parts: number[][]) => heavenBands(parts).map(b => b.slice(0, 2));
  const first = [calcPosXEdge(4), calcPosXEdge(4 + width)];
  const before = collect(batch, frame(sim, 1960));
  expect(spans(before)).toEqual(visible ? [first, fullWidth] : [first]);

  const tapFrame = 119;
  const hit = sim.step(tapFrame, { frame: tapFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} }).judgeEvents;
  expect(hit).toHaveLength(1);
  const at = (elapsed: number) => collect(batch, { ...frame(sim, tapFrame * MS_PER_FRAME + elapsed), recentJudges: hit });
  expect(spans(at(0))).toEqual(visible ? [fullWidth] : []);
  expect(spans(at(35))).toEqual([fullWidth]);
  expect(heavenBands(at(35))[0][7]).toBeCloseTo(visible ? 0.9 : 0.45, 5);
  expect(spans(at(70))).toEqual([fullWidth]);
  expect(heavenBands(at(70))[0][7]).toBeCloseTo(0.9, 5);
});

it('joins lane-cut rows without an internal side, with a side at the step in the window', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nCHR\t1\t0\t4\t6\nTAP\t1\t16\t4\t1');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  expect(Array.from(table.lane.slice(0, 2))).toEqual([4, 5]);
  const lateCut = table.bounds[9];
  expect(lateCut).toBeLessThan(table.bounds[19]);
  const state = frame(sim, 1960);
  const parts = collect(batch, state);
  const left = parts.filter(b => b[0] === calcPosXEdge(4) && b[1] === calcPosXEdge(5));
  const right = parts.filter(b => b[0] === calcPosXEdge(5) && b[1] === calcPosXEdge(10));
  const cutZ = calcPosZ((2000 + lateCut - 1960) / MS_PER_FRAME, resolveSpeedValue(sim.getOptions().speed));
  const leftEnds = caps(left);
  const rightEnds = caps(right);
  expect(leftEnds).toHaveLength(2);
  expect(rightEnds).toHaveLength(2);
  expect(leftEnds[0]).toBeCloseTo(cutZ, 4);
  expect(rightEnds[0]).toBeLessThan(cutZ);
  expect(leftEnds[1]).toBe(rightEnds[1]);
  const shared = right.filter(b => b[2] >= leftEnds[0]);
  const exposed = right.filter(b => b[3] <= leftEnds[0]);
  expect(shared.length).toBeGreaterThan(0);
  expect(exposed.length).toBeGreaterThan(0);
  expect(shared.every(b => !(b[8] & JudgeBandEdge.LEFT))).toBe(true);
  expect(exposed.every(b => b[8] & JudgeBandEdge.LEFT)).toBe(true);
  expect(left.every(b => !(b[8] & JudgeBandEdge.RIGHT))).toBe(true);
});

it('clips the far frame under the near frame while preserving its exposed grade color', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nMNE\t1\t0\t4\t2\nTAP\t1\t2\t5\t6');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  const state = frame(sim, 1940);
  batch.configure(chart, table, { ...enabled, mine: false });
  const withoutMine = heavenBands(collect(batch, state));
  expect(withoutMine).toHaveLength(1);
  batch.configure(chart, table, enabled);
  const parts = collect(batch, state);
  const near = parts.filter(b => BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.mine);
  const overlap = (a: number[], b: number[]) => Math.min(a[10], b[10]) > Math.max(a[9], b[9]) &&
    Math.min(a[12], b[12]) > Math.max(a[11], b[11]);
  expect(near.some(b => overlap(b, withoutMine[0]))).toBe(true);
  const far = parts.filter(b => BAND_COLORS[b[5]] !== JUDGE_GRADE_COLORS.mine);
  expect(far.length).toBeGreaterThan(0);
  expect(far.some(b => b[9] === calcPosXEdge(6) && b[10] === calcPosXEdge(11))).toBe(true);
  expect(far.every(b => near.every(front => !overlap(front, b)))).toBe(true);
  const exposedHeaven = heavenBands(far).sort((a, b) => a[9] - b[9]);
  expect(exposedHeaven.map(b => b.slice(9))).toEqual([
    [calcPosXEdge(5), calcPosXEdge(6), withoutMine[0][2], near[0][2]],
    [calcPosXEdge(6), calcPosXEdge(11), withoutMine[0][2], withoutMine[0][3]],
  ]);
  expect(exposedHeaven.every(b => b[5] === withoutMine[0][5] && b[7] === withoutMine[0][7])).toBe(true);
});

it('hands off from the Flick press even without a slash and restores it on replay seek', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL\nTAP\t1\t16\t4\t4');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetA: 1 } });
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, buildJudgeRanges(chart, sim.getOptions()), enabled);
  const tapFrame = 120;
  const tapped = sim.step(tapFrame, { frame: tapFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} });
  expect(tapped.judgeEvents).toHaveLength(0);
  expect(collect(batch, frame(sim, tapFrame * MS_PER_FRAME))).toHaveLength(0);

  const holdFrame = tapFrame + 2.1;
  const held = sim.step(holdFrame, { frame: holdFrame, touch: { lanesMask: 16, pressMask: 0 }, air: {} });
  expect(held.judgeEvents).toHaveLength(0);
  const half = heavenBands(collect(batch, frame(sim, holdFrame * MS_PER_FRAME)));
  expect(half).toHaveLength(1);
  expect(half[0][7]).toBeCloseTo(0.45, 5);

  const replay = new SimulationEngine(chart, { mode: 'replay', replay: sim.exportReplay() });
  replay.seek(holdFrame);
  expect(heavenBands(collect(batch, frame(replay, holdFrame * MS_PER_FRAME)))).toEqual(half);
  sim.seek(tapFrame - 1);
  expect(sim.isJudgeRangePending(0)).toBe(true);
  expect(heavenBands(collect(batch, frame(sim, (tapFrame - 1) * MS_PER_FRAME)))).not.toHaveLength(0);
});

it('keeps the handoff from the Flick press when the slash judgement arrives', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL\nTAP\t1\t16\t4\t4');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, buildJudgeRanges(chart, sim.getOptions()), enabled);
  const tapFrame = 119;
  sim.step(tapFrame, { frame: tapFrame, touch: { lanesMask: 16, pressMask: 16 }, air: {} });

  const slashFrame = 120;
  const slashed = sim.step(slashFrame, { frame: slashFrame, touch: { lanesMask: 32, pressMask: 0 }, air: {} });
  expect(slashed.judgeEvents.map(event => event.flickMotion)).toEqual(['R']);
  const at = (elapsed: number) =>
    collect(batch, { ...frame(sim, tapFrame * MS_PER_FRAME + elapsed), recentJudges: slashed.judgeEvents });
  expect(heavenBands(at(35))[0][7]).toBeCloseTo(0.45, 5);
  expect(heavenBands(at(70))[0][7]).toBeCloseTo(0.9, 5);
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
  expect(heavenBands(after)[0][7]).toBeCloseTo(0.9, 5);
  expect(caps(after)[0]).toBeCloseTo(calcPosZ((table.targetMs[1] + table.bounds[19] - time) / MS_PER_FRAME,
    resolveSpeedValue(sim.getOptions().speed)), 4);
  sim.seek(1950 / MS_PER_FRAME);
  expect(collect(rendered, frame(sim, 1950))).toEqual(before);
});

it('shows one timestamp in a dense Air run and hands off over 70 ms after judgement', () => {
  const lanes = [4, 7, 10, 13, 1];
  const chart = parseC2s('BPM\t0\t0\t120\n' + lanes.map((lane, i) =>
    'TAP\t1\t' + (i * 3) + '\t' + lane + '\t2\nAIR\t1\t' + (i * 3) + '\t' + lane + '\t2\tTAP\tDEF').join('\n'));
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, { ...enabled, ground: false });
  const before = collect(batch, frame(sim, 1950));
  expect(caps(before)).toHaveLength(2);
  expect(before.every(b => b[0] === calcPosXEdge(4) && b[1] === calcPosXEdge(6))).toBe(true);

  const lift = (frame: number) => sim.step(frame, {
    frame, touch: { lanesMask: 0, pressMask: 0 }, air: { height: 100 },
  }).judgeEvents;
  lift(117);
  lift(119.5);
  const judged = lift(120);
  expect(judged.map(event => [event.category, event.lane])).toEqual([['AIR', 4]]);
  const at = (elapsed: number) =>
    collect(batch, { ...frame(sim, judged[0].frame * MS_PER_FRAME + elapsed), recentJudges: judged });
  expect(at(0)).toHaveLength(0);
  for (const [elapsed, alpha] of [[1, 0.0005457726], [35, 0.45], [69, 0.899454], [70, 0.9]]) {
    const air = at(elapsed);
    expect(caps(air)).toHaveLength(2);
    expect(air.every(b => b[0] === calcPosXEdge(7) && b[1] === calcPosXEdge(9))).toBe(true);
    air.forEach(b => expect(b[7]).toBeCloseTo(alpha, 5));
  }
});

it('waits for the earliest pending Air even if a later Crush window fades in earlier', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF' +
    '\nALD\t1\t3\t10\t2\t24\t5.0\t96\t10\t2\t5.0\tCYN');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, { ...enabled, ground: false });
  const at = frame(sim, 1720);
  expect(collect(batch, at)).toHaveLength(0);
  const crush = collect(batch, {
    ...at, judgeRangeState: { isJudgeRangePending: i => chart.judgeTicks[i].category === 'AIR_CRUSH_TICK' },
  });
  expect(caps(crush)).toHaveLength(2);
  expect(crush.every(b => b[0] === calcPosXEdge(10))).toBe(true);
});

it('shows a later Tap down window that opens and expires while a Flick up is pending', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nFLK\t1\t0\t4\t4\tL\nAIR\t1\t0\t4\t4\tFLK\tDEF' +
    '\nTAP\t1\t12\t10\t2\nADW\t1\t12\t10\t2\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, { ...enabled, ground: false, flick: false });
  const up = table.kind.indexOf(JudgeRangeKind.AIR);
  const down = table.kind.indexOf(JudgeRangeKind.AIR, up + 1);
  const edge = (row: number, k: number) => table.targetMs[row] + table.bounds[row * JUDGE_RANGE_BOUNDS + k];
  const open = edge(down, 0);
  const close = edge(down, 9);
  expect(close).toBeLessThan(edge(up, 9));
  const at = (time: number) => collect(batch, frame(sim, time));
  const showsLane = (time: number, lane: number) => {
    const parts = at(time);
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every(b => b[0] === calcPosXEdge(lane))).toBe(true);
    return Math.max(...parts.map(b => b[7]));
  };
  showsLane(open - 1, 4);
  expect(showsLane(open + 35, 10)).toBeCloseTo(0.45, 5);
  expect(showsLane(open + 70, 10)).toBeCloseTo(0.9, 5);
  showsLane(close - 1, 10);
  expect(showsLane(close + 30, 4)).toBeGreaterThan(0.8);
  expect(sim.isJudgeRangePending(table.tickIndex[up])).toBe(true);
  showsLane(open + 35, 10);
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
  expect(merged[0][0]).toBeCloseTo(calcPosXEdge(4), 5);
  expect(merged[0][1]).toBeCloseTo(calcPosXEdge(10), 5);
  expect(caps(bars(1950))).toHaveLength(2);
  const shorter = best(bars(1950, 4));
  expect(shorter).toHaveLength(1);
  expect(shorter[0][0]).toBeCloseTo(calcPosXEdge(6), 5);
  expect(shorter[0][1]).toBe(merged[0][1]);
  const separated = bars(1950, 6);
  expect(caps(separated)).toHaveLength(4);
  expect(best(separated).map(b => b.slice(0, 2))).toEqual([
    [calcPosXEdge(4), calcPosXEdge(6)], [calcPosXEdge(8), calcPosXEdge(10)],
  ]);
  expect(best(bars(1950))).toEqual(merged);

  const right = table.lane.findIndex((lane, i) => lane === 8 && table.kind[i] === JudgeRangeKind.AIR);
  const middle = table.lane.findIndex((lane, i) => lane === 6 && table.kind[i] === JudgeRangeKind.AIR);
  table.lane[right] -= 0.5;
  table.width[right] += 0.5;
  table.width[middle] -= 0.5;
  batch.configure(chart, { ...table }, airOnly);
  expect(best(bars(1950))).toEqual(merged);

  table.bounds[right * JUDGE_RANGE_BOUNDS] -= 10;
  const distinctWindows = bars(1950);
  expect(caps(distinctWindows)).toHaveLength(4);
  expect(best(distinctWindows).map(b => b.slice(0, 2)).sort((a, b) => a[0] - b[0])).toEqual([
    [calcPosXEdge(4), calcPosXEdge(7.5)], [calcPosXEdge(7.5), calcPosXEdge(10)],
  ]);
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

it('only displays the earliest pending Crush timestamp across multiple moving ladders', () => {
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
    return collect(batch, frame(sim, time)).filter(b => (b[8] & (JudgeBandEdge.START_CAP | JudgeBandEdge.END_CAP)) !== 0);
  };
  const before = capsAt(beforeTime);
  expect(caps(before)).toHaveLength(4);
  const movingCaps = (parts: number[][]) => parts.filter(b => b[0] < calcPosXEdge(15));
  const rightEdge = (i: number) => calcPosXEdge(table.lane[i] + table.width[i]);
  expect(caps(movingCaps(before))).toHaveLength(2);
  expect(movingCaps(before)[0][1]).toBeCloseTo(rightEdge(first), 5);
  const after = capsAt(table.targetMs[first] + 10);
  expect(caps(after)).toHaveLength(4);
  expect(caps(movingCaps(after))).toHaveLength(2);
  expect(movingCaps(after)[0][1]).toBeCloseTo(rightEdge(next), 5);
  expect(capsAt(beforeTime)).toEqual(before);
});

it('merges overlapping and adjoining Crush lanes at the lowest height and preserves disjoint lanes', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nALD\t1\t0\t2\t2\t24\t6.0\t96\t2\t2\t6.0\tCYN' +
    '\nALD\t1\t0\t3\t3\t24\t5.0\t96\t3\t3\t5.0\tCYN' +
    '\nALD\t1\t0\t6\t2\t24\t7.0\t96\t6\t2\t7.0\tCYN' +
    '\nALD\t1\t0\t14\t2\t24\t5.0\t96\t14\t2\t5.0\tCYN');
  const sim = new SimulationEngine(chart, { mode: 'autoplay' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, { ...enabled, ground: false });
  const at = 1950;
  sim.seek(at / MS_PER_FRAME);
  const crush = collect(batch, frame(sim, at));
  expect(caps(crush)).toHaveLength(4);
  const spans = [[calcPosXEdge(2), calcPosXEdge(8)], [calcPosXEdge(14), calcPosXEdge(16)]];
  for (const [left, right] of spans) {
    const bands = crush.filter(b => b[0] === left);
    expect(caps(bands)).toHaveLength(2);
    const speed = resolveSpeedValue(sim.getOptions().speed);
    expect(caps(bands)[0]).toBeCloseTo(calcPosZ((2000 + table.bounds[9] - at) / MS_PER_FRAME, speed), 4);
    expect(caps(bands)[1]).toBeCloseTo(calcPosZ((2000 + table.bounds[0] - at) / MS_PER_FRAME, speed), 4);
    for (const b of bands) {
      expect(b[1]).toBe(right);
      expect(b[4]).toBeCloseTo(airHeightToWorldYBar(5), 5);
    }
  }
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

it('draws a stopped judgement window as one visible centre-grade line in the same batch', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSTP\t0\t336\t96\n' + tap);
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const state = frame(sim, 1700);
  const fills: { color: string; rect: number[] }[] = [];
  const ctx = new Proxy({
    fillStyle: '',
    fillRect(...rect: number[]) { fills.push({ color: this.fillStyle, rect }); },
  }, { get: (target, prop: keyof typeof target) => target[prop] ?? (() => {}) });
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const canvas2d = new Canvas2DFallbackRenderer({ canvas, quality: 'minimal' });
  canvas2d.resize(1280, 720, 1);
  canvas2d.setChart(chart);
  canvas2d.setJudgeRanges(table, enabled);
  canvas2d.render(state);
  const palette = BAND_COLORS.map(rgb => 'rgb(' + rgb.map(c => Math.round(c * 255)).join(',') + ')');
  const strokes = fills.filter(fill => palette.includes(fill.color));
  expect(strokes).toHaveLength(1);
  const [{ color, rect: [x, y, w, h] }] = strokes;
  expect(color).toBe(palette[BAND_COLORS.indexOf(JUDGE_GRADE_COLORS.heaven)]);
  expect(h).toBeGreaterThanOrEqual(1);
  expect(h).toBeLessThanOrEqual(2);
  const view = canvas2d.getViewportPixels();
  const camera = createCameraMatrices(view.aspect);
  const z = calcPosZ(getEffectiveDeltaFrame(chart, 0, 1700, 2000), resolveSpeedValue(sim.getOptions().speed));
  const left = projectWorldToScreen(calcPosXEdge(4), 0.015, z, view.width, view.height, camera.viewProj);
  const right = projectWorldToScreen(calcPosXEdge(8), 0.015, z, view.width, view.height, camera.viewProj);
  expect(x).toBeCloseTo(left.x + view.x, 4);
  expect(y + h / 2).toBeCloseTo(left.y + view.y, 4);
  expect(w).toBeCloseTo(right.x - left.x, 4);
  canvas2d.dispose();

  const drawArraysInstanced = vi.fn();
  const gl = new Proxy({ drawArraysInstanced }, {
    get: (target, prop: keyof typeof target) => target[prop] ?? (/^[A-Z]/.test(prop) ? 1 : () => true),
  });
  const renderer = new WebGL2FieldRenderer({ canvas }, gl as unknown as WebGL2RenderingContext);
  renderer.setChart(chart);
  renderer.render(state);
  const baseline = drawArraysInstanced.mock.calls.length;
  drawArraysInstanced.mockClear();
  renderer.setJudgeRanges(table, enabled);
  renderer.render(state);
  expect(drawArraysInstanced.mock.calls).toHaveLength(baseline + 1);
  renderer.dispose();
});

it('paints full-width Canvas2D frames with faint ground fill and a hollow Air span', () => {
  const operations: { css: string; alpha: number; quads: number[][][] }[] = [];
  let quads: number[][][] = [];
  let savedAlpha = 1;
  const css = (rgb: readonly number[]) => 'rgb(' + rgb.map(c => Math.round(c * 255)).join(',') + ')';
  const palette = BAND_COLORS.map(css);
  const heaven = css(JUDGE_GRADE_COLORS.heaven);
  const ctx = new Proxy({
    fillStyle: '', globalAlpha: 1,
    save() { savedAlpha = this.globalAlpha; },
    restore() { this.globalAlpha = savedAlpha; },
    beginPath() { quads = []; },
    moveTo(x: number, y: number) { quads.push([[x, y]]); },
    lineTo(x: number, y: number) { quads.at(-1)!.push([x, y]); },
    fill() { operations.push({ css: this.fillStyle, alpha: this.globalAlpha, quads }); },
  }, { get: (target, prop: keyof typeof target) => target[prop] ?? (() => {}) });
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
  expect(baseline.some(op => palette.includes(op.css))).toBe(false);

  const widthOf = (q: number[][]) => q[1][0] - q[0][0];
  const project = (x: number, y: number, z: number) => {
    const vp = renderer.getViewportPixels();
    const camera = createCameraMatrices(vp.aspect);
    const p = projectWorldToScreen(x, y, z, vp.width, vp.height, camera.viewProj);
    return { x: p.x + vp.x, y: p.y + vp.y, w: p.w };
  };
  const batch = new JudgeRangeGeometry();
  const groundOnly = { ...enabled, air: false, opacity: 1 };
  batch.configure(chart, table, groundOnly);
  renderer.setJudgeRanges(table, groundOnly);
  renderer.render(state);
  const rangeStart = 2;
  const ground = operations.slice(rangeStart, operations.length - baseline.length + rangeStart);
  expect(operations.slice(0, rangeStart).concat(operations.slice(rangeStart + ground.length))).toEqual(baseline);
  const fill = ground.find(op => op.css === heaven && op.alpha < 0.5)!;
  const shade = ground[ground.indexOf(fill) - 1];
  expect(fill.alpha).toBeCloseTo(0.25, 5);
  expect(shade.css).toBe('#000');
  expect(shade.alpha).toBeCloseTo(0.12, 5);
  expect(fill.quads).toEqual(shade.quads);
  const [leftSide, rightSide] = ground.find(op => op.css === heaven && op.alpha === 1)!.quads.slice(1, 3);
  expect(widthOf(leftSide)).toBeCloseTo(widthOf(rightSide), 4);
  expect(widthOf(leftSide)).toBeGreaterThan(2);
  expect(widthOf(leftSide)).toBeLessThanOrEqual(3.25);
  const groundBands = collect(batch, state);
  const nearEnd = groundBands.find(b => b[8] & JudgeBandEdge.END_CAP)!;
  const [x0, x1, , z1, y] = nearEnd;
  const left = project(x0, y, z1), right = project(x1, y, z1);
  const scale = Math.min(1, project(0, y, SPACE.Z_JUDGE).w / left.w);
  const cap = ground.filter(op => op.alpha === 1).flatMap(op => op.quads)
    .find(q => Math.abs(q[2][1] - left.y) < 1e-4 && Math.abs(q[2][0] - q[3][0]) > 10)!;
  expect(cap[3][0]).toBeCloseTo(left.x + scale, 4);
  expect(cap[2][0]).toBeCloseTo(right.x - scale, 4);
  expect(Math.abs(cap[0][1] - cap[3][1])).toBeCloseTo(2 * scale, 4);

  operations.length = 0;
  const airOnly = { ...enabled, ground: false };
  batch.configure(chart, table, airOnly);
  renderer.setJudgeRanges(table, airOnly);
  renderer.render(state);
  const air = operations.slice(rangeStart, operations.length - baseline.length + rangeStart);
  expect(air.every(op => palette.includes(op.css))).toBe(true);
  const [airHeaven] = air.filter(op => op.css === heaven);
  expect(airHeaven.alpha).toBeCloseTo(0.9, 5);
  expect(airHeaven.quads).toHaveLength(2);
  expect(widthOf(airHeaven.quads[0])).toBeCloseTo(widthOf(airHeaven.quads[1]) * 0.5, 4);
  expect(airHeaven.quads[0][1][0]).toBeLessThan(airHeaven.quads[1][0][0]);
  const airBand = collect(batch, state).find(b => b[8] & JudgeBandEdge.START_CAP)!;
  const [airX0, airX1, airZ, , airY] = airBand;
  const airLeft = project(airX0, airY, airZ), airRight = project(airX1, airY, airZ);
  const airCap = air.flatMap(op => op.quads).find(q => Math.abs(q[0][1] - airLeft.y) < 1e-4 &&
    Math.abs(q[1][0] - airRight.x) < 1e-4)!;
  expect(airCap[0][0]).toBeCloseTo(airLeft.x, 4);
  expect(widthOf(airCap)).toBeCloseTo(airRight.x - airLeft.x, 4);
  const airRightStrip = airHeaven.quads[1];
  const [,, airHeavenZ0] = collect(batch, state)
    .find(b => BAND_COLORS[b[5]] === JUDGE_GRADE_COLORS.heaven)!;
  const expectedStripMax = project(airX1, airY, airHeavenZ0).x -
    project(airX1 - SPACE.LANE_WIDTH * (2 / 9), airY, airHeavenZ0).x;
  expect(widthOf(airRightStrip)).toBeCloseTo(expectedStripMax, 4);

  renderer.resize(320, 180, 1);
  operations.length = 0;
  renderer.render(state);
  const [smallLeft, smallRight] = operations.find(op => op.css === heaven)!.quads;
  expect(widthOf(smallRight)).toBeCloseTo(3, 5);
  expect(widthOf(smallLeft)).toBeCloseTo(1.5, 5);
  renderer.setChart(null);
  operations.length = 0;
  renderer.render(state);
  expect(operations.some(op => palette.includes(op.css))).toBe(false);
  renderer.dispose();
});
