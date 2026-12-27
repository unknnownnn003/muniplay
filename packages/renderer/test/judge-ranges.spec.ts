import { expect, it, vi } from 'vitest';
import {
  MS_PER_FRAME, SPACE, SimulationEngine, buildJudgeRanges, buildSoflanPrefixTable,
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
  const visible = collect(batch, state).filter(b => b[5] === 4 && b[6] === JudgeBandPart.FILL);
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
  const isHeavenFill = (b: number[]) => b[5] === 4 && b[6] === JudgeBandPart.FILL;
  const visible = collect(batch, state).filter(isHeavenFill);
  expect(visible).toHaveLength(2);
  expect(visible[0][3]).toBeLessThan(SPACE.Z_JUDGE);
  expect(visible[1][2]).toBeGreaterThan(SPACE.Z_JUDGE);
  const clipped = collect(batch, state, SPACE.Z_JUDGE).filter(isHeavenFill);
  expect(clipped).toEqual([visible[1]]);
});

it('keeps a gap between adjacent notes and emits true grade boundaries and the shifted centre above every fill', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap + '\nTAP\t1\t0\t8\t4\nAIR\t1\t0\t4\t4\tTAP\tDEF');
  const sim = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 0.8, judgePreset: 'normal' } });
  const table = buildJudgeRanges(chart, sim.getOptions());
  const batch = new JudgeRangeGeometry();
  const state = frame(sim, 1940);
  batch.configure(chart, table, enabled);
  const parts = collect(batch, state);
  const centres = parts.filter(b => b[6] === JudgeBandPart.CENTRE);
  const fills = parts.filter(b => b[6] === JudgeBandPart.FILL);
  expect(parts.slice(0, fills.length)).toEqual(fills);
  expect(centres).toHaveLength(3);
  const [left, right] = centres.filter(b => b[4] < 1).sort((a, b) => a[0] - b[0]);
  expect(right[0] - left[1]).toBeGreaterThan(0.5);
  const nowMs = getPlayFrame(state.curFrame, state.options) * MS_PER_FRAME;
  const zAt = (time: number) => calcPosZ((time - nowMs) / MS_PER_FRAME, resolveSpeedValue(state.options.speed));
  expect(left[2]).toBeCloseTo(zAt(2000 + 0.8 * MS_PER_FRAME), 3);
  expect(centres.find(b => b[4] > 1)?.[2]).toBeCloseTo(left[2], 5);

  const edges = parts.filter(b => b[6] === JudgeBandPart.EDGE && b[0] === left[0] && b[4] < 1);
  const distinct = Array.from(new Set(table.bounds.slice(0, 10)));
  expect(edges).toHaveLength(distinct.length);
  for (const bound of distinct) {
    expect(edges.some(b => Math.abs(b[2] - zAt(2000 + bound)) < 1e-4)).toBe(true);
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
  renderer.setJudgeRanges(table, { ...enabled, ground: false });
  renderer.render(state);
  expect(renderer.getTelemetry().drawCalls).toBe(baseline.drawCalls);
  expect(renderer.getTelemetry().resourceAllocCount).toBe(baseline.resourceAllocCount);
  expect(createProgram).not.toHaveBeenCalled();
  expect(createVertexArray).not.toHaveBeenCalled();
  expect(createBuffer).not.toHaveBeenCalled();
  renderer.dispose();
});

it('projects coloured bands and boundary strokes in the Canvas2D fallback', () => {
  const fills: string[] = [];
  const strokes: string[] = [];
  const ctx = new Proxy({
    fillStyle: '', strokeStyle: '',
    fill() { fills.push(this.fillStyle); },
    stroke() { strokes.push(this.strokeStyle); },
  }, { get: (target, prop: 'fillStyle' | 'strokeStyle' | 'fill' | 'stroke') => target[prop] ?? (() => {}) });
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Canvas2DFallbackRenderer({ canvas, quality: 'minimal' });
  const chart = parseC2s('BPM\t0\t0\t120\n' + tap);
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const state = frame(sim, 1940);
  renderer.setChart(chart);
  renderer.setJudgeRanges(buildJudgeRanges(chart, sim.getOptions()), enabled);
  renderer.render(state);
  expect(fills).toContain('rgb(255,255,240)');
  expect(strokes).toContain('rgb(255,255,240)');
  renderer.setChart(null);
  fills.length = strokes.length = 0;
  renderer.render(state);
  expect(fills).not.toContain('rgb(255,255,240)');
  expect(strokes).not.toContain('rgb(255,255,240)');
  renderer.dispose();
});
