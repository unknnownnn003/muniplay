import { expect, it, vi } from 'vitest';
import {
  JUDGE_RANGE_BOUNDS, JUDGE_RANGE_TINTS, JudgeRangeKind, MS_PER_FRAME, SPACE, SimulationEngine,
  buildJudgeRanges, buildSoflanPrefixTable,
  calcPosXEdge, calcPosZ, getEffectiveDeltaFrame, getPlayFrame, parseC2s, resolveSpeedValue,
} from '@muniplay/core';
import { Canvas2DFallbackRenderer, DEFAULT_JUDGE_RANGE_CONFIG, WebGL2FieldRenderer, type RenderFrameState } from '../src/index.js';
import { JUDGE_BAND_FLOATS, JudgeBandPart, JudgeRangeGeometry } from '../src/geometry/judge-ranges.js';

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

function strongestFills(parts: number[][]): number[][] {
  const fills = parts.filter(b => b[6] === JudgeBandPart.FILL);
  const strongest = Math.max(...fills.map(b => b[7]));
  return fills.filter(b => b[7] === strongest);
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
  const visible = strongestFills(collect(batch, state));
  expect(visible).toHaveLength(3);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const speed = resolveSpeedValue(state.options.speed);
  const z = (t: number) => calcPosZ(getEffectiveDeltaFrame(mirrored, 3, nowMs, t), speed);
  const edges = [2000 + table.bounds[4], 1995, 2005, 2000 + table.bounds[5]];
  for (let i = 0; i < 3; i++) {
    const [x0, x1, z0, z1] = visible[i];
    expect(x0).toBeCloseTo(calcPosXEdge(8) + 0.28, 5);
    expect(x1).toBeCloseTo(calcPosXEdge(12) - 0.28, 5);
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
  const visible = strongestFills(collect(batch, state));
  expect(visible).toHaveLength(2);
  expect(visible[0][3]).toBeLessThan(SPACE.Z_JUDGE);
  expect(visible[1][2]).toBeGreaterThan(SPACE.Z_JUDGE);
  const clipped = strongestFills(collect(batch, state, SPACE.Z_JUDGE));
  expect(clipped).toEqual([visible[1]]);
});

it('keeps simultaneous neighbours distinct and draws only true outer edges and shifted centres above fills', () => {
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
  const centres = parts.filter(b => b[6] === JudgeBandPart.CENTRE);
  const fills = parts.filter(b => b[6] === JudgeBandPart.FILL);
  expect(parts.slice(0, fills.length)).toEqual(fills);
  expect(centres).toHaveLength(3);
  const [left, right] = centres.filter(b => b[4] < 1).sort((a, b) => a[0] - b[0]);
  expect(right[0] - left[1]).toBeGreaterThan(0.5);
  expect(right[7]).toBe(left[7]);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - nowMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  expect(left[2]).toBeCloseTo(zAt(2000 + 0.8 * MS_PER_FRAME), 3);
  expect(centres.find(b => b[4] > 1)?.[2]).toBeCloseTo(left[2], 5);

  const edges = parts.filter(b => b[6] === JudgeBandPart.EDGE && b[0] === left[0] && b[4] < 1);
  expect(edges).toHaveLength(2);
  for (const bound of [table.bounds[0], table.bounds[JUDGE_RANGE_BOUNDS - 1]]) {
    expect(edges.some(b => Math.abs(b[2] - zAt(2000 + bound)) < 1e-4)).toBe(true);
  }
  expect(edges[0][3]).toBe(edges[1][2]);
  expect(edges[1][3]).toBe(edges[0][2]);
  expect(edges[0][7]).toBeCloseTo(0.80, 2);
  const ground = fills.filter(b => b[0] === left[0] && b[4] < 1).sort((a, b) => b[2] - a[2]);
  const groundAlphas = ground.map(b => b[7]);
  expect(groundAlphas[0]).toBeCloseTo(0.072, 2);
  expect(groundAlphas[1]).toBeCloseTo(0.165, 2);
  expect(groundAlphas[2]).toBeCloseTo(0.308, 2);
  expect(groundAlphas[3]).toBeCloseTo(0.468, 2);
  expect(groundAlphas).toEqual(groundAlphas.slice().reverse());
  expect(Math.max(...ground.map(b => b[3]))).toBeCloseTo(zAt(2000 + table.bounds[1]), 4);
  expect(Math.min(...ground.map(b => b[2]))).toBeCloseTo(zAt(2000 + table.bounds[JUDGE_RANGE_BOUNDS - 2]), 4);
});

it('frames the Air motion window with a faint best window and gives Mine a uniform contact window', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nAIR\t1\t0\t4\t4\tTAP\tDEF\nMNE\t1\t0\t10\t4');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 0.5 } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const state = frame(sim, 1850);
  const parts = collect(batch, state);
  const playMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - playMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  const rows = [
    { kind: JudgeRangeKind.AIR, tint: 1, fast: 4, late: 5, alpha: 0.14, centreCount: 1 },
    { kind: JudgeRangeKind.MINE, tint: 2, fast: 0, late: 9, alpha: 0.28, centreCount: 0 },
  ];
  for (const { kind, tint, fast, late, alpha, centreCount } of rows) {
    const i = table.kind.indexOf(kind);
    const zBound = (k: number) => zAt(table.targetMs[i] + table.bounds[i * JUDGE_RANGE_BOUNDS + k]);
    const matching = parts.filter(b => b[5] === tint);
    const fills = matching.filter(b => b[6] === JudgeBandPart.FILL);
    const caps = matching.filter(b => b[6] === JudgeBandPart.EDGE).sort((a, b) => a[2] - b[2]);
    expect(fills).toHaveLength(1);
    expect(fills[0][2]).toBeCloseTo(zBound(late), 4);
    expect(fills[0][3]).toBeCloseTo(zBound(fast), 4);
    expect(fills[0][7]).toBeCloseTo(alpha, 2);
    expect(caps).toHaveLength(2);
    expect(caps[0][2]).toBeCloseTo(zBound(JUDGE_RANGE_BOUNDS - 1), 4);
    expect(caps[1][2]).toBeCloseTo(zBound(0), 4);
    const sides = matching.filter(b => b[6] === JudgeBandPart.SIDES);
    if (kind === JudgeRangeKind.AIR) {
      expect(caps[0][7]).toBeCloseTo(0.60, 2);
      expect(Math.min(...sides.map(b => b[2]))).toBeCloseTo(caps[0][2], 4);
      expect(Math.max(...sides.map(b => b[3]))).toBeCloseTo(caps[1][2], 4);
      expect(sides.every(b => b[7] > fills[0][7] && b[7] < caps[0][7])).toBe(true);
    } else {
      expect(sides).toHaveLength(0);
    }
    expect(matching.filter(b => b[6] === JudgeBandPart.CENTRE)).toHaveLength(centreCount);
  }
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
  const stroke = (geometry: JudgeRangeGeometry, sim: SimulationEngine, playMs: number) =>
    collect(geometry, frame(sim, playMs + sim.getOptions().offsetA * MS_PER_FRAME)).find(b => b[6] === JudgeBandPart.CENTRE);
  const near = stroke(batch, base, centre - 100)!;
  const mid = stroke(batch, base, centre - 410)!;
  const far = stroke(batch, base, centre - 685)!;
  expect(mid[7]).toBeGreaterThan(0);
  expect(mid[7]).toBeLessThan(near[7]);
  expect(far[7]).toBeGreaterThan(0);
  expect(far[7]).toBeLessThan(mid[7] * 0.01);
  expect(stroke(batch, base, centre - 710)).toBeUndefined();
  const moved = stroke(warpedBatch, altered, centre - 410)!;
  expect(moved[2]).not.toBeCloseTo(mid[2], 3);
  expect(moved[7]).toBeCloseTo(mid[7], 6);
});

it('softens later ranges on shared lanes and releases them as the earlier window ends', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t12\t4\t4\nTAP\t1\t12\t8\t4');
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  batch.configure(chart, table, enabled);
  const end = table.targetMs[0] + table.bounds[JUDGE_RANGE_BOUNDS - 1];
  const centresAt = (time: number) => collect(batch, frame(sim, time)).filter(b => b[6] === JudgeBandPart.CENTRE);
  const [next, neighbour] = centresAt(1940).filter(b => b[2] < calcPosZ(6, resolveSpeedValue(sim.getOptions().speed)))
    .sort((a, b) => a[0] - b[0]);
  expect(next[7]).toBeLessThan(0.35 * neighbour[7]);
  const earlyRelease = centresAt(end - 20).find(b => b[0] === next[0] && b[2] < SPACE.Z_JUDGE)!;
  const [after, afterNeighbour] = centresAt(end + 1).sort((a, b) => a[0] - b[0]);
  expect(earlyRelease[7]).toBeGreaterThan(next[7]);
  expect(earlyRelease[7]).toBeLessThan(after[7]);
  expect(after[7]).toBe(afterNeighbour[7]);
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
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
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
  renderer.setJudgeRanges(table, { ...enabled, ground: false });
  renderer.render(state);
  expect(renderer.getTelemetry().drawCalls).toBe(baseline.drawCalls);
  expect(renderer.getTelemetry().resourceAllocCount).toBe(baseline.resourceAllocCount);
  expect(createProgram).not.toHaveBeenCalled();
  expect(createVertexArray).not.toHaveBeenCalled();
  expect(createBuffer).not.toHaveBeenCalled();
  renderer.dispose();
});

it('draws tinted Canvas2D fills and thin caps under the field foreground, and skips opacity zero', () => {
  const operations: { css: string; alpha: number; stroke: boolean; strokeYs?: number[] }[] = [];
  let pathYs: number[] = [];
  const groundTint = `rgb(${JUDGE_RANGE_TINTS.ground.map(c => Math.round(c * 255)).join(',')})`;
  const ctx = new Proxy({
    fillStyle: '', strokeStyle: '', globalAlpha: 1,
    save() { savedAlpha = this.globalAlpha; },
    restore() { this.globalAlpha = savedAlpha; },
    beginPath() { pathYs = []; },
    moveTo(_x: number, y: number) { pathYs.push(y); },
    lineTo(_x: number, y: number) { pathYs.push(y); },
    fill() { operations.push({ css: this.fillStyle, alpha: this.globalAlpha, stroke: false }); },
    stroke() { operations.push({ css: this.strokeStyle, alpha: this.globalAlpha, stroke: true, strokeYs: pathYs }); },
  }, { get: (target, prop: keyof typeof target) => target[prop] ?? (() => {}) });
  let savedAlpha = 1;
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Canvas2DFallbackRenderer({ canvas, quality: 'minimal' });
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const state = frame(sim, 1940);
  renderer.setChart(chart);
  const table = buildJudgeRanges(chart, sim.getOptions());
  renderer.setJudgeRanges(table, { ...enabled, opacity: 0 });
  renderer.render(state);
  const baseline = operations.splice(0);
  expect(baseline.some(op => op.css === groundTint)).toBe(false);
  renderer.setJudgeRanges(table, { ...enabled, opacity: 1 });
  renderer.render(state);
  const rangeStart = operations.findIndex(op => op.css === groundTint);
  const ranges = operations.filter(op => op.css === groundTint);
  const fills = ranges.filter(op => !op.stroke);
  const strokes = ranges.filter(op => op.stroke);
  expect(fills.length).toBeGreaterThan(0);
  expect(Math.max(...fills.map(op => op.alpha))).toBeCloseTo(0.85, 5);
  expect(strokes).toHaveLength(3);
  expect(strokes[0].alpha).toBe(1);
  expect(operations.slice(rangeStart, rangeStart + ranges.length)).toEqual([...fills, ...strokes]);
  expect(rangeStart).toBe(2);
  expect(operations.filter(op => op.css !== groundTint)).toEqual(baseline);
  const [tip, end] = strokes[0].strokeYs!;
  expect(Math.abs(tip - end)).toBeCloseTo(14, 5);
  renderer.resize(320, 180, 1);
  renderer.setJudgeRanges(table, enabled);
  operations.length = 0;
  renderer.render({ ...state, options: { ...state.options, speed: 1 } });
  const resizedStrokes = operations.filter(op => op.css === groundTint && op.stroke);
  expect(resizedStrokes[2].alpha).toBeGreaterThan(resizedStrokes[0].alpha);
  const [farCap, nearCap] = resizedStrokes.map(op => op.strokeYs!);
  const capHeight = Math.abs(farCap[1] - nearCap[1]);
  expect(capHeight).toBeGreaterThan(0);
  expect(capHeight).toBeLessThan(56);
  expect(farCap[0] - farCap[1]).toBeCloseTo((nearCap[1] - farCap[1]) * 0.25, 5);
  expect(nearCap[0] - nearCap[1]).toBeCloseTo((farCap[1] - nearCap[1]) * 0.25, 5);
  renderer.setChart(null);
  operations.length = 0;
  renderer.render(state);
  expect(operations.some(op => op.css === groundTint)).toBe(false);
  renderer.dispose();
});
