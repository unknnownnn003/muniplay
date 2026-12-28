import { buildChartLayout, resTickToMsec, type ChartData } from '@muniplay/core';

export function playbackMeasureStarts(chart: ChartData): number[] {
  return buildChartLayout(chart).measures.map(({ startTick }) =>
    Math.max(0, resTickToMsec(chart.bpmTable, startTick, chart.header.resolution)));
}

export function playbackMeasureAt(starts: readonly number[], ms: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function stepPlaybackMeasure(starts: readonly number[], ms: number, direction: number): number {
  if (!starts.length) return 0;
  // A seek can round to either side of the same boundary.
  const index = playbackMeasureAt(starts, ms + 0.5);
  const step = direction < 0 && ms - starts[index] > 0.5 ? 0 : direction;
  return starts[Math.max(0, Math.min(starts.length - 1, index + step))];
}
