import { layoutChartColumns, type ChartColumn, type ChartLayout } from '@muniplay/core';
import type { OverviewAxis } from './chart-overview-axis.js';

export interface OverviewColumnSpan extends ChartColumn {
  readonly contextStart: number;
  readonly contextEnd: number;
  readonly continuation: string;
}

/** Far above any real chart, and low enough that a broken meter cannot exhaust memory. */
export const MAX_COLUMNS = 1000;

export function layoutOverviewColumns(columns: readonly ChartColumn[], measures: ChartLayout['measures']): OverviewColumnSpan[] {
  let longest = 0;
  for (const column of columns) longest = Math.max(longest, column.endTick - column.startTick);
  const context = Math.min(48, longest * 0.08);
  return columns.map((column) => {
    const first = measures[column.firstMeasure];
    const last = measures[column.endMeasure - 1];
    const continued = first.startTick < column.startTick;
    const before = continued ? first : measures[column.firstMeasure - 1];
    const after = column.endTick < last.endTick ? last : measures[column.endMeasure];
    return {
      ...column,
      contextStart: Math.max(column.startTick - context, before?.startTick ?? column.startTick),
      contextEnd: Math.min(column.endTick + context, after?.endTick ?? column.endTick),
      continuation: continued ? `${first.number}↳` : '',
    };
  });
}

export class OverviewColumnLayout {
  readonly adaptive: boolean;
  readonly typical: number;
  readonly showBar: readonly boolean[];
  private readonly starts: number[];

  constructor(
    private readonly axis: OverviewAxis,
    private readonly source: ChartLayout,
    private readonly layout: ChartLayout,
    private readonly resolution: number,
  ) {
    const lengths = layout.measures.map(({ startTick, endTick }) => endTick - startTick);
    const sorted = [...lengths].sort((a, b) => a - b);
    const median = sorted[Math.floor((sorted.length - 1) / 2)];
    this.adaptive = sorted[0] < median * (2 / 3) - 1e-6 || sorted[sorted.length - 1] > median * 1.5 + 1e-6;
    this.showBar = lengths.map((length, i) => length > resolution / 32 + 1e-6 &&
      source.measures[i].endTick - source.measures[i].startTick > resolution / 32);
    // Extreme BPM and meters can turn most written bars into subdivisions of a beat.
    const readable = this.adaptive ? lengths.filter((_, i) => this.showBar[i]).sort((a, b) => a - b) : sorted;
    this.typical = this.adaptive ? Math.max(readable[Math.floor((readable.length - 1) / 2)] ?? median, resolution / 2) : median;
    this.starts = layout.measures.map(({ startTick }) => startTick);
  }

  forMeasures(count: number): OverviewColumnSpan[] {
    if (!this.adaptive && this.layout.measures.length <= MAX_COLUMNS) return layoutOverviewColumns(layoutChartColumns(this.layout, count), this.layout.measures);
    const target = this.typical * Math.max(1, Math.floor(count) || 1);
    return this.forCount(Math.min(MAX_COLUMNS, Math.max(1, Math.round(this.layout.endTick / target))));
  }

  forCount(count: number): OverviewColumnSpan[] {
    const { measures, endTick } = this.layout;
    const average = endTick / count;
    const columns: ChartColumn[] = [];
    let startTick = 0;
    let firstMeasure = 0;
    for (let i = 1; i < count; i++) {
      const ideal = i * average;
      const nextBar = this.firstBarAt(ideal, firstMeasure + 1);
      const previous = this.starts[nextBar - 1];
      const next = this.starts[nextBar] ?? Infinity;
      const tolerance = average * 0.16;
      let end = Math.abs(ideal - previous) <= next - ideal ? previous : next;
      if (Math.abs(end - ideal) > tolerance) {
        const bar = this.source.measures[nextBar - 1];
        const step = this.resolution / bar.denominator;
        const beat = (this.axis.toTick(ideal) - bar.startTick) / step;
        const before = bar.startTick + Math.floor(beat) * step;
        const after = bar.startTick + Math.ceil(beat) * step;
        const lo = before > bar.startTick ? this.axis.toPosition(before) : -Infinity;
        const hi = after < bar.endTick ? this.axis.toPosition(after) : Infinity;
        end = ideal - lo <= hi - ideal ? lo : hi;
        if (Math.abs(end - ideal) > tolerance) end = ideal;
      }
      const boundary = this.firstBarAt(end, firstMeasure + 1);
      columns.push({ startTick, endTick: end, firstMeasure, endMeasure: boundary });
      startTick = end;
      firstMeasure = this.starts[boundary] === end ? boundary : boundary - 1;
    }
    columns.push({ startTick, endTick, firstMeasure, endMeasure: measures.length });
    return layoutOverviewColumns(columns, measures);
  }

  private firstBarAt(position: number, from: number): number {
    let lo = from;
    let hi = this.starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.starts[mid] < position) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}
