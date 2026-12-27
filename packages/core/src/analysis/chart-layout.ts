import { CHART_RESOLUTION } from '../constants.js';
import { generateBarLines } from '../parsers/c2s.js';
import { resTickToMsec } from '../parsers/c2s-time.js';
import type { BpmChange, ChartData, JudgeTick } from '../types.js';

export interface NoteFraction {
  readonly numerator: number;
  readonly denominator: number;
  readonly approximate: boolean;
}

export interface ChartMoment {
  readonly resTick: number;
  readonly ticks: readonly JudgeTick[];
  readonly next: NoteFraction | null;
}

export interface ChartMeasure {
  readonly number: number;
  readonly startTick: number;
  readonly endTick: number;
  readonly numerator: number;
  readonly denominator: number;
  readonly count: number;
}

export interface ChartColumn {
  readonly startTick: number;
  readonly endTick: number;
  readonly firstMeasure: number;
  readonly endMeasure: number;
}

export interface ChartSoflan {
  readonly startTick: number;
  readonly endTick: number;
  readonly speedRate: number;
  readonly timelineId: number;
}

export interface ChartLayout {
  readonly measures: readonly ChartMeasure[];
  readonly moments: readonly ChartMoment[];
  readonly bpms: readonly BpmChange[];
  readonly soflan: readonly ChartSoflan[];
  readonly endTick: number;
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

export function formatNoteFraction(fraction: NoteFraction | null | undefined): string {
  if (!fraction) return '—';
  return `${fraction.approximate ? '≈' : ''}${fraction.numerator}/${fraction.denominator}`;
}

export function noteFraction(ticks: number, resolution = CHART_RESOLUTION): NoteFraction {
  if (Number.isInteger(ticks)) {
    const divisor = gcd(Math.abs(ticks), resolution);
    const denominator = resolution / divisor;
    if (denominator <= 96) return { numerator: ticks / divisor, denominator, approximate: false };
  }

  let numerator = 0;
  let denominator = 1;
  let error = Infinity;
  for (const candidate of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 128]) {
    const rounded = ticks > 0 ? Math.max(1, Math.round(ticks * candidate / resolution)) : Math.round(ticks * candidate / resolution);
    const difference = Math.abs(ticks - rounded * resolution / candidate);
    if (difference >= error) continue;
    numerator = rounded;
    denominator = candidate;
    error = difference;
  }
  return { numerator, denominator, approximate: error > 1e-6 };
}

function isStrike(tick: JudgeTick): boolean {
  switch (tick.category) {
    case 'MINE':
    case 'HOLD_TICK':
    case 'SLIDE_TICK':
    case 'AIR_HOLD_TICK':
    case 'AIR_SLIDE_TICK':
      return false;
    default:
      return true;
  }
}

export function buildChartLayout(chart: ChartData): ChartLayout {
  const resolution = chart.header.resolution;
  const toTick = (point: { bar: number; tick: number }) => point.bar * resolution + point.tick;
  const soflan = chart.soflanIntervals.map((interval) => {
    const startTick = interval.startBar * resolution + interval.startTick;
    return { startTick, endTick: startTick + interval.lengthTicks, speedRate: interval.speedRate, timelineId: interval.timelineId };
  }).sort((a, b) => a.startTick - b.startTick);

  let lastTick = chart.finalRes;
  for (const note of chart.notes) lastTick = Math.max(lastTick, note.airEndResTick ?? note.endResTick, note.endResTick);
  // A stray marker far behind the last note must not add thousands of empty measures.
  const limit = lastTick + 64 * resolution;
  for (const bpm of chart.bpmTable) lastTick = Math.max(lastTick, bpm.resTick);
  for (const meter of chart.meters) lastTick = Math.max(lastTick, toTick(meter));
  for (const speed of soflan) {
    lastTick = Math.max(lastTick, speed.startTick);
    // SUS and UGC give the last speed marker a synthetic trailing endpoint.
    if (chart.header.format === 'c2s') lastTick = Math.max(lastTick, Math.ceil(speed.endTick) - 1);
  }

  lastTick = Math.min(lastTick, limit);

  const lines = chart.barLines.length ? chart.barLines : generateBarLines(
    chart.meters, chart.header.metDef, chart.bpmTable, lastTick, resolution,
  );
  const starts = [...new Set([0, ...lines.filter((line) => line.isMajor && line.timelineId === 0).map(toTick)])]
    .filter((tick) => tick >= 0)
    .sort((a, b) => a - b);
  const meters = [...chart.meters].sort((a, b) => toTick(a) - toTick(b));
  let denominator = chart.header.metDef[0] || 4;
  let numerator = chart.header.metDef[1] || 4;
  let meterIndex = 0;
  let tickIndex = 0;
  const measures: ChartMeasure[] = [];
  for (let i = 0; starts[i] <= lastTick; i++) {
    const startTick = starts[i];
    while (meterIndex < meters.length && toTick(meters[meterIndex]) <= startTick) {
      ({ num: numerator, denom: denominator } = meters[meterIndex++]);
    }
    const endTick = starts[i + 1] ?? startTick + Math.max(1, Math.round(resolution * numerator / denominator));
    if (starts[i + 1] === undefined && endTick <= lastTick) starts.push(endTick);
    let count = 0;
    while (tickIndex < chart.judgeTicks.length && chart.judgeTicks[tickIndex].resTick < endTick) {
      const tick = chart.judgeTicks[tickIndex++];
      if (tick.resTick >= startTick && tick.countsInTotal) count++;
    }
    measures.push({ number: i, startTick, endTick, numerator, denominator, count });
  }

  const strikes = new Map<number, JudgeTick[]>();
  for (const tick of chart.judgeTicks) {
    if (!isStrike(tick)) continue;
    const group = strikes.get(tick.resTick);
    if (group) group.push(tick);
    else strikes.set(tick.resTick, [tick]);
  }
  const times = [...strikes.keys()].sort((a, b) => a - b);
  const moments = times.map((resTick, i) => ({
    resTick,
    ticks: strikes.get(resTick)!,
    next: i + 1 < times.length ? noteFraction(times[i + 1] - resTick, resolution) : null,
  }));

  return { measures, moments, bpms: chart.bpmTable, soflan, endTick: measures[measures.length - 1].endTick };
}

export function layoutChartColumns(layout: ChartLayout, measuresPerColumn: number): ChartColumn[] {
  const length = Math.max(1, Math.floor(measuresPerColumn) || 1);
  const result: ChartColumn[] = [];
  for (let start = 0; start < layout.measures.length; start += length) {
    const end = Math.min(layout.measures.length, start + length);
    result.push({
      startTick: layout.measures[start].startTick,
      endTick: layout.measures[end - 1].endTick,
      firstMeasure: start,
      endMeasure: end,
    });
  }
  return result;
}

export function findChartColumn(columns: readonly ChartColumn[], resTick: number): number {
  let lo = 0;
  let hi = columns.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (columns[mid].endTick <= resTick) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, columns.length - 1);
}

export function chartTickAtMs(chart: ChartData, ms: number): number {
  const bpms = chart.bpmTable;
  if (!bpms.length) return 0;
  let lo = 0;
  let hi = bpms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (bpms[mid].msec <= ms) lo = mid;
    else hi = mid - 1;
  }
  const current = bpms[lo];
  const next = bpms[lo + 1];
  const ticksPerMs = next && next.msec > current.msec && ms >= current.msec
    ? (next.resTick - current.resTick) / (next.msec - current.msec)
    : current.bpm * chart.header.resolution / 240_000;
  return current.resTick + (ms - current.msec) * ticksPerMs;
}

export function chartPositionAtTick(chart: ChartData, columns: readonly ChartColumn[], resTick: number) {
  const column = findChartColumn(columns, resTick);
  return {
    column,
    offsetTick: resTick - (columns[column]?.startTick ?? 0),
    ms: resTickToMsec(chart.bpmTable, resTick, chart.header.resolution),
  };
}
