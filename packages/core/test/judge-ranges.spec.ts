import { expect, it } from 'vitest';
import {
  JUDGE_RANGE_BOUNDS, JUDGE_TIMING_PRESETS, JudgeRangeKind, MS_PER_FRAME,
  SimulationEngine, buildJudgeRanges, getPlayFrame, parseC2s,
  type ChartData, type JudgeRangeTable, type JudgeTickCategory, type PlayOptions,
} from '@muniplay/core';

function step(engine: SimulationEngine, frame: number, mask: number, height = 65) {
  return engine.step(frame, { frame, touch: { lanesMask: mask, pressMask: mask }, air: { height } });
}

function predict(table: JudgeRangeTable, row: number, playMs: number): number | undefined {
  const offset = row * JUDGE_RANGE_BOUNDS;
  const delta = playMs - table.targetMs[row];
  for (let i = 0; i < 9; i++) {
    if (delta >= table.bounds[offset + i] && delta < table.bounds[offset + i + 1]) return Math.min(i, 8 - i);
  }
}

function samples(table: JudgeRangeTable, row: number, timingA: number): number[] {
  const target = table.targetMs[row];
  const offset = row * JUDGE_RANGE_BOUNDS;
  const out: number[] = [];
  for (let d = -26; d <= 26; d += 0.43) out.push(target / MS_PER_FRAME + timingA + d);
  for (let j = 0; j < JUDGE_RANGE_BOUNDS; j++) {
    const edge = (target + table.bounds[offset + j]) / MS_PER_FRAME + timingA;
    for (const d of [-0.008, -0.0004, 0, 0.0004, 0.008]) out.push(edge + d);
  }
  return out;
}

function compareGround(
  chart: ChartData, playOptions: Partial<PlayOptions>, category: JudgeTickCategory,
  prepare?: (engine: SimulationEngine, frame: number, target: number) => boolean,
): void {
  const engine = new SimulationEngine(chart, { mode: 'play', playOptions, recordReplay: false });
  const options = engine.getOptions();
  const table = buildJudgeRanges(engine.getChart(), options);
  const ticks = engine.getChart().judgeTicks;
  let compared = 0;
  for (let row = 0; row < table.count; row++) {
    const tick = ticks[table.tickIndex[row]];
    if (tick.category !== category) continue;
    for (let lane = table.lane[row]; lane < table.lane[row] + table.width[row]; lane++) {
      for (const frame of samples(table, row, options.applyOffsetA ? options.offsetA : 0)) {
        engine.reset();
        if (prepare && !prepare(engine, frame, table.targetMs[row] / MS_PER_FRAME)) continue;
        const pending = engine.isJudgeRangePending(tick.id);
        const playMs = getPlayFrame(frame, options) * MS_PER_FRAME;
        const predicted = predict(table, row, playMs);
        const result = step(engine, frame, 1 << lane);
        const event = result.judgeEvents.find(e => e.tickId === tick.id);
        const actual = category === 'FLICK' ? result.seEvents.find(e => e.kind === 'TAP' && e.lane === tick.lane)?.grade
          : event?.grade;
        if (predicted !== undefined) {
          expect(actual, `${category}, lane ${lane}, play ms ${playMs}, tick ${tick.id}`).toBe(predicted);
        } else if (pending) {
          expect(actual === undefined || event?.grade === 0).toBe(true);
        }
        compared++;
      }
    }
  }
  expect(compared).toBeGreaterThan(0);
}

it.each([
  ['TAP\t1\t0\t4\t2', 'TAP'],
  ['CHR\t1\t0\t4\t2\tUP', 'EXTAP'],
  ['HLD\t1\t0\t4\t2\t192', 'HOLD_HEAD'],
  ['SXD\t1\t0\t4\t2\t192\t8\t2\tSLD', 'SLIDE_HEAD'],
  ['FLK\t1\t0\t4\t2\tL', 'FLICK'],
] as const)('matches %s on both difficulties across presets and offsets', (note, category) => {
  for (const difficulty of [0, 3]) {
    const chart = parseC2s(`DIFFICULT\t${difficulty}\nBPM\t0\t0\t139.2\n${note}`);
    for (const [judgePreset, offsetB] of [['normal', 0.7], ['lv1', -0.9], ['lv2air', 1.2], ['lv3', 0]] as const) {
      compareGround(chart, { judgePreset, offsetB, offsetA: -0.6 }, category);
    }
    expect(buildJudgeRanges(chart, { judgePreset: 'normal', offsetB: 0 }).count).toBe(1);
  }
});

it('matches per-lane EX cuts after the competing head is hit and propagates regular promotions', () => {
  const options = { judgePreset: 'normal', offsetB: 0.7 } as const;
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t2\nCHR\t1\t8\t4\t4\tUP');
  const table = buildJudgeRanges(chart, options);
  expect(Array.from(table.tickIndex)).toEqual([0, 1, 1]);
  expect(Array.from(table.lane)).toEqual([4, 4, 6]);
  expect(table.bounds[10]).toBeGreaterThan(table.bounds[20]);
  compareGround(chart, options, 'TAP');
  compareGround(chart, options, 'EXTAP', (engine, frame, target) => {
    const first = target - 6.5;
    if (frame <= first) return false;
    step(engine, first, 1 << 4);
    return true;
  });
  const engine = new SimulationEngine(chart, { mode: 'play', playOptions: options });
  expect(step(engine, 121.5, 1 << 4).judgeEvents.map(e => [e.tickId, e.grade])).toEqual([[0, 4]]);
  expect(engine.isJudgeRangePending(1)).toBe(true);
});

it.each([
  ['TAP\t1\t0\t4\t4\nAIR\t1\t0\t4\t4\tTAP\tDEF', 'AIR'],
  ['FLK\t1\t0\t4\t4\tL\nADL\t1\t0\t4\t4\tFLK\tDEF', 'AIR'],
  ['HLD\t1\t0\t4\t4\t96\nAIR\t1\t96\t4\t4\tHLD\tDEF', 'AIR'],
  ['TAP\t1\t0\t4\t4\nAHD\t1\t0\t4\t4\tTAP\t192\tDEF\nAHX\t1\t192\t4\t4\tAHD\t192\tDEF', 'AIR_ACTION'],
  ['ALD\t1\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN', 'AIR_CRUSH_TICK'],
] as const)('matches isolated AIR motion on %s', (notes, category) => {
  const chart = parseC2s('BPM\t0\t0\t120\n' + notes);
  for (const judgePreset of ['normal', 'air'] as const) {
    const engine = new SimulationEngine(chart, { mode: 'play', playOptions: { judgePreset, offsetB: -0.7 } });
    const options = engine.getOptions();
    const table = buildJudgeRanges(chart, options);
    const tick = chart.judgeTicks.find(t => t.category === category)!;
    const row = table.tickIndex.indexOf(tick.id);
    expect(table.kind[row]).toBe(category === 'AIR_CRUSH_TICK' ? JudgeRangeKind.AIR_CRUSH : JudgeRangeKind.AIR);
    for (const frame of samples(table, row, 0)) {
      engine.reset();
      const predicted = predict(table, row, getPlayFrame(frame, options) * MS_PER_FRAME) ?? 0;
      let actual = step(engine, frame, 0, 100).judgeEvents.find(e => e.tickId === tick.id)?.grade;
      // Flush the motion log before allowing the pending fast grade to resolve.
      for (let k = 0; actual === undefined && k < 8; k++) {
        actual = step(engine, frame, 0, 100).judgeEvents.find(e => e.tickId === tick.id)?.grade;
      }
      for (let f = frame + 0.5; actual === undefined && f < frame + 60; f += 0.5) {
        actual = step(engine, f, 0, 100).judgeEvents.find(e => e.tickId === tick.id)?.grade;
      }
      expect(actual, `${judgePreset} at ${frame}`).toBe(predicted);
    }
  }
});

it('shows Mine contact exposure across IN and OUT while judging accumulated contact', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nMNE\t1\t0\t4\t4');
  const engine = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 1.1 } });
  const table = buildJudgeRanges(chart, engine.getOptions());
  const mine = JUDGE_TIMING_PRESETS.normal.MINE;
  const a = (table.targetMs[0] + table.bounds[0]) / MS_PER_FRAME;
  const b = (table.targetMs[0] + table.bounds[9]) / MS_PER_FRAME;
  expect(table.kind[0]).toBe(JudgeRangeKind.MINE);
  expect(a - 120).toBeCloseTo(mine.IN + mine.OFFSET + 1.1, 4);
  expect(b - 120).toBeCloseTo(mine.OUT + mine.OFFSET + 1.1, 4);
  expect(predict(table, 0, (a + b) * MS_PER_FRAME * 0.5)).toBe(0);
  step(engine, a - 1, 0);
  expect(step(engine, b + 1, 1 << 4).judgeEvents[0]?.grade).toBe(0);
  engine.reset();
  step(engine, b, 0);
  expect(engine.isJudgeRangePending(0)).toBe(false);
});
