import {
  JUDGE_RANGE_BOUNDS, buildChartLayout, buildJudgeRanges, chartTickAtMs, findChartColumn, layoutChartColumns, resTickToMsec,
  type AirDirection, type ChartColumn, type ChartData, type ChartLayout, type JudgeRangeTable, type NoteData,
  type PlayOptions,
} from '@muniplay/core';

export type MarkKind = 'TAP' | 'EXTAP' | 'FLICK' | 'HOLD' | 'SLIDE' | 'AIR' | 'AIR_HOLD' | 'AIR_SLIDE' | 'AIR_CRUSH' | 'MINE';

interface LanePoint {
  readonly resTick: number;
  readonly lane: number;
  readonly width: number;
}

export interface OverviewMark extends LanePoint {
  readonly kind: MarkKind;
  readonly tickIndex: number;
  readonly direction?: AirDirection | 'L' | 'R';
  readonly style: 'head' | 'arrow' | 'checkpoint' | 'tail';
}

export interface OverviewRibbon {
  readonly kind: MarkKind;
  readonly points: readonly LanePoint[];
}

export interface OverviewColumn extends ChartColumn {
  readonly marks: OverviewMark[];
  readonly ribbons: OverviewRibbon[];
  readonly soflan: number[];
  readonly ranges: number[];
}

export function firstIndex<T>(items: ArrayLike<T>, value: number, key: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(items[mid]) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Lanes move linearly in time, so a segment that crosses tempo changes bends in tick space. */
function bendAtTempo(points: readonly LanePoint[], chart: ChartData): readonly LanePoint[] {
  const { bpmTable, header } = chart;
  const result: LanePoint[] = [];
  let k = 0;
  points.forEach((b, i) => {
    const a = points[i - 1];
    if (a) {
      while (k < bpmTable.length && bpmTable[k].resTick <= a.resTick) k++;
      const from = resTickToMsec(bpmTable, a.resTick, header.resolution);
      const span = resTickToMsec(bpmTable, b.resTick, header.resolution) - from;
      for (; k < bpmTable.length && bpmTable[k].resTick < b.resTick; k++) {
        const f = span > 0 ? (bpmTable[k].msec - from) / span : 0;
        result.push({
          resTick: bpmTable[k].resTick,
          lane: a.lane + (b.lane - a.lane) * f,
          width: a.width + (b.width - a.width) * f,
        });
      }
    }
    result.push(b);
  });
  return result.length === points.length ? points : result;
}

export const atTick = (item: { resTick: number }) => item.resTick;
export const atMeasureEnd = (item: { endTick: number }) => item.endTick;

export class OverviewModel {
  readonly layout: ChartLayout;
  readonly notesById = new Map<number, NoteData>();
  readonly marks: OverviewMark[] = [];
  private readonly ribbons: OverviewRibbon[] = [];
  private readonly rangesForTick = new Map<number, number[]>();
  private options: Pick<PlayOptions, 'judgePreset' | 'offsetB'> | null = null;
  columns: OverviewColumn[] = [];
  ranges: JudgeRangeTable | null = null;
  rangeTicks = new Float64Array(0);

  constructor(readonly chart: ChartData, measuresPerColumn: number) {
    const { notes, judgeTicks } = chart;
    this.layout = buildChartLayout(chart);
    for (const note of notes) this.notesById.set(note.id, note);
    for (let i = 0; i < judgeTicks.length; i++) {
      const tick = judgeTicks[i];
      const note = this.notesById.get(tick.noteId);
      if (!note) continue;
      let kind: MarkKind;
      let direction: OverviewMark['direction'];
      let style: OverviewMark['style'] = 'head';
      switch (tick.category) {
        case 'HOLD_HEAD': kind = tick.isEx ? 'EXTAP' : 'HOLD'; break;
        case 'SLIDE_HEAD': kind = tick.isEx ? 'EXTAP' : 'SLIDE'; break;
        case 'HOLD_TICK': kind = 'HOLD'; style = tick.isEndTick ? 'tail' : 'checkpoint'; break;
        case 'SLIDE_TICK': kind = 'SLIDE'; style = tick.isEndTick ? 'tail' : 'checkpoint'; break;
        case 'AIR': {
          kind = note.airType === 5 ? 'AIR_HOLD' : note.airType === 8 ? 'AIR_SLIDE' : 'AIR';
          direction = tick.airDirection ?? 'AIR';
          style = 'arrow';
          break;
        }
        case 'AIR_ACTION':
          kind = note.airType === 8 ? 'AIR_SLIDE' : 'AIR_HOLD';
          break;
        case 'AIR_HOLD_TICK': kind = 'AIR_HOLD'; style = 'checkpoint'; break;
        case 'AIR_SLIDE_TICK': kind = 'AIR_SLIDE'; style = 'checkpoint'; break;
        case 'AIR_CRUSH_TICK': kind = 'AIR_CRUSH'; break;
        case 'FLICK': kind = 'FLICK'; direction = note.flickDirection; break;
        default: kind = tick.category;
      }
      this.marks.push({ resTick: tick.resTick, lane: tick.lane, width: tick.width, tickIndex: i, kind, style, direction });
    }
    this.marks.sort((a, b) => a.resTick - b.resTick);

    for (const note of notes) {
      const tail = { resTick: note.endResTick, lane: note.endLane, width: note.endWidth };
      if (note.kind === 'HOLD') this.ribbons.push({ kind: 'HOLD', points: [note, tail] });
      // SUS curve controls are already sampled into canonical slide nodes.
      if (note.slideNodes) this.ribbons.push({ kind: 'SLIDE', points: bendAtTempo(note.slideNodes, chart) });
      if (note.airSlideNodes) this.ribbons.push({ kind: 'AIR_SLIDE', points: bendAtTempo(note.airSlideNodes, chart) });
      if (note.airCrushNodes) this.ribbons.push({ kind: 'AIR_CRUSH', points: bendAtTempo(note.airCrushNodes, chart) });
      if (note.airType === 5 && note.airEndResTick !== undefined) {
        this.ribbons.push({ kind: 'AIR_HOLD', points: [tail, { ...tail, resTick: note.airEndResTick }] });
      }
    }
    this.setColumns(measuresPerColumn);
  }

  setColumns(measuresPerColumn: number): void {
    this.columns = layoutChartColumns(this.layout, measuresPerColumn).map((column) => ({
      ...column, marks: [], ribbons: [], soflan: [], ranges: [],
    }));
    for (const mark of this.marks) this.columns[findChartColumn(this.columns, mark.resTick)].marks.push(mark);
    for (const ribbon of this.ribbons) {
      const { points } = ribbon;
      if (points.length < 2) continue;
      this.indexSpan(points[0].resTick, points[points.length - 1].resTick, (column) => column.ribbons.push(ribbon));
    }
    this.layout.soflan.forEach((interval, i) =>
      this.indexSpan(interval.startTick, interval.endTick, (column) => column.soflan.push(i)));
    this.indexRanges();
  }

  setRanges(options: Pick<PlayOptions, 'judgePreset' | 'offsetB'>): void {
    if (this.options?.judgePreset === options.judgePreset && this.options.offsetB === options.offsetB) return;
    this.options = { judgePreset: options.judgePreset, offsetB: options.offsetB };
    const table = buildJudgeRanges(this.chart, options);
    this.ranges = table;
    this.rangesForTick.clear();
    this.rangeTicks = new Float64Array(table.bounds.length);
    for (let i = 0; i < table.count; i++) {
      const base = i * JUDGE_RANGE_BOUNDS;
      for (let j = 0; j < JUDGE_RANGE_BOUNDS; j++) {
        this.rangeTicks[base + j] = chartTickAtMs(this.chart, table.targetMs[i] + table.bounds[base + j]);
      }
      const rows = this.rangesForTick.get(table.tickIndex[i]);
      if (rows) rows.push(i);
      else this.rangesForTick.set(table.tickIndex[i], [i]);
    }
    this.indexRanges();
  }

  rowsForMark(mark: OverviewMark): readonly number[] | undefined {
    return this.rangesForTick.get(mark.tickIndex);
  }

  private indexRanges(): void {
    for (const column of this.columns) column.ranges.length = 0;
    const ticks = this.rangeTicks;
    for (let i = 0; i < ticks.length; i += JUDGE_RANGE_BOUNDS) {
      this.indexSpan(ticks[i], ticks[i + JUDGE_RANGE_BOUNDS - 1], (column) => column.ranges.push(i / JUDGE_RANGE_BOUNDS));
    }
  }

  private indexSpan(start: number, end: number, add: (column: OverviewColumn) => void): void {
    for (let i = findChartColumn(this.columns, start); i < this.columns.length && this.columns[i].startTick < end; i++) {
      add(this.columns[i]);
    }
  }
}
