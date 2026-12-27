import {
  JUDGE_RANGE_BOUNDS, JudgeRangeKind, buildChartLayout, buildJudgeRanges, chartTickAtMs, findChartColumn, formatNoteFraction, layoutChartColumns, resTickToMsec,
  type AirDirection, type ChartColumn, type ChartData, type ChartLayout, type JudgeRangeTable, type NoteData,
  type PlayOptions,
} from '@muniplay/core';

export type MarkKind = 'TAP' | 'EXTAP' | 'FLICK' | 'HOLD' | 'SLIDE' | 'AIR' | 'AIR_HOLD' | 'AIR_SLIDE' | 'AIR_CRUSH' | 'MINE';
export const TICK_HEIGHT = 1.5;
export const LANE_WIDTH = 9;
export const AIR_ARROW_HEIGHT = 18;
export const OVERVIEW_MARK_REACH = 27;
const HEAD_HEIGHT = 16;
const MARK_GAP_FILL = 0.9;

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
  readonly color?: string;
  readonly firstCrush?: boolean;
  height: number;
  above?: number;
}

export interface OverviewRibbon {
  readonly kind: MarkKind;
  readonly points: readonly LanePoint[];
  readonly color?: string;
}

export function isAirMark(kind: MarkKind): boolean {
  return kind === 'AIR' || kind === 'AIR_HOLD' || kind === 'AIR_SLIDE' || kind === 'AIR_CRUSH';
}

export function nominalMarkHeight(kind: MarkKind, style: OverviewMark['style']): number {
  if (style === 'checkpoint') return 1.6;
  if (style === 'arrow') return AIR_ARROW_HEIGHT;
  if (kind === 'AIR_CRUSH') return 9;
  if (style === 'tail' || isAirMark(kind)) return 12;
  return HEAD_HEIGHT;
}

export const arrowSpan = (width: number) => Math.min(width, 3);

export function ribbonWidth(kind: MarkKind, width: number): number {
  if (kind === 'AIR_HOLD' || kind === 'AIR_SLIDE') return Math.min(0.85, width * 0.36);
  if (kind === 'AIR_CRUSH') return width * 0.7;
  return width;
}

export interface OverviewColumn extends ChartColumn {
  readonly marks: OverviewMark[];
  readonly ribbons: OverviewRibbon[];
  readonly soflan: number[];
  readonly ranges: number[];
  readonly tempoLabels: { resTick: number; text: string }[];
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

function fitMarks(marks: readonly OverviewMark[]): void {
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i];
    if (a.style === 'checkpoint' || a.style === 'arrow') continue;
    for (let j = i + 1; j < marks.length; j++) {
      const b = marks[j];
      const gap = (b.resTick - a.resTick) * TICK_HEIGHT;
      if (gap >= HEAD_HEIGHT / MARK_GAP_FILL) break;
      if (gap === 0 || b.style === 'checkpoint' || b.style === 'arrow' || isAirMark(a.kind) !== isAirMark(b.kind) ||
        a.lane >= b.lane + b.width || b.lane >= a.lane + a.width) continue;
      a.height = Math.min(a.height, gap * MARK_GAP_FILL);
      b.height = Math.min(b.height, gap * MARK_GAP_FILL);
    }
  }

  for (const arrow of marks) {
    if (arrow.style !== 'arrow') continue;
    const span = arrowSpan(arrow.width);
    const left = arrow.lane + (arrow.width - span) / 2;
    const right = left + span;
    let start = 0;
    let end = Infinity;
    for (let i = firstIndex(marks, arrow.resTick, atTick); i < marks.length; i++) {
      const mark = marks[i];
      const gap = (mark.resTick - arrow.resTick) * TICK_HEIGHT;
      if (gap > OVERVIEW_MARK_REACH + 7) break;
      if (mark.style === 'arrow' || mark.style === 'checkpoint' || mark.lane >= right || mark.lane + mark.width <= left) continue;
      if (gap === 0) start = Math.max(start, mark.height / 2);
      else end = Math.min(end, gap - mark.height / 2);
    }
    if (start === 0) start = 7;
    const space = Math.max(0, end - start);
    const gap = Math.min(0.5, space / 8);
    arrow.height = Math.min(AIR_ARROW_HEIGHT, space - 2 * gap);
    arrow.above = start + gap + arrow.height / 2;
  }
}

function setTempoLabels(column: OverviewColumn, layout: ChartLayout): void {
  let bpmIndex = firstIndex(layout.bpms, column.startTick, atTick);
  let speedIndex = 0;
  let measureIndex = column.firstMeasure;
  while (measureIndex < column.endMeasure || bpmIndex < layout.bpms.length || speedIndex < column.soflan.length) {
    const bpm = layout.bpms[bpmIndex];
    const speed = layout.soflan[column.soflan[speedIndex]];
    const bar = layout.measures[measureIndex];
    const bpmTick = bpm?.resTick ?? Infinity;
    const speedTick = speed ? Math.max(column.startTick, speed.startTick) : Infinity;
    const meterTick = measureIndex < column.endMeasure ? bar.startTick : Infinity;
    const resTick = Math.min(bpmTick, speedTick, meterTick);
    if (resTick >= column.endTick) break;
    const parts: string[] = [];
    if (bpmTick === resTick) {
      parts.push(`♩ ${+bpm.bpm.toFixed(2)}`);
      bpmIndex++;
    }
    if (meterTick === resTick) {
      const prev = layout.measures[measureIndex - 1];
      if (!prev || prev.numerator !== bar.numerator || prev.denominator !== bar.denominator) {
        parts.push(`${bar.numerator}/${bar.denominator}`);
      }
      measureIndex++;
    }
    if (speedTick === resTick) {
      parts.push(`×${+speed.speedRate.toFixed(3)}`);
      speedIndex++;
    }
    if (parts.length) column.tempoLabels.push({ resTick, text: parts.join(' · ') });
  }
}

export class OverviewModel {
  readonly layout: ChartLayout;
  readonly notesById = new Map<number, NoteData>();
  readonly marks: OverviewMark[] = [];
  readonly measureLabels: readonly string[];
  readonly densityLabels: readonly string[];
  readonly rhythmLabels: readonly string[];
  readonly ribbons: OverviewRibbon[] = [];
  private readonly rangesForTick = new Map<number, number[]>();
  private readonly drawableRanges: number[] = [];
  private options: Pick<PlayOptions, 'judgePreset' | 'offsetB'> | null = null;
  columns: OverviewColumn[] = [];
  ranges: JudgeRangeTable | null = null;
  rangeTicks = new Float64Array(0);
  visibleRangeStarts = new Float64Array(0);
  visibleRangeEnds = new Float64Array(0);

  constructor(readonly chart: ChartData, measuresPerColumn: number) {
    const { notes, judgeTicks } = chart;
    this.layout = buildChartLayout(chart);
    this.measureLabels = this.layout.measures.map(({ number }) => String(number));
    this.densityLabels = this.layout.measures.map(({ count }) => String(count));
    this.rhythmLabels = this.layout.moments.map(({ next }) => formatNoteFraction(next));
    for (const note of notes) this.notesById.set(note.id, note);
    const startedCrushes = new Set<number>();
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
          direction = tick.airDirection ?? note.airDirection ?? 'AIR';
          style = 'arrow';
          break;
        }
        case 'AIR_ACTION':
          kind = note.airType === 8 ? 'AIR_SLIDE' : 'AIR_HOLD';
          if (tick.isEndTick) style = 'tail';
          break;
        case 'AIR_HOLD_TICK': kind = 'AIR_HOLD'; style = 'checkpoint'; break;
        case 'AIR_SLIDE_TICK': kind = 'AIR_SLIDE'; style = 'checkpoint'; break;
        case 'AIR_CRUSH_TICK': kind = 'AIR_CRUSH'; break;
        case 'FLICK': kind = 'FLICK'; direction = note.flickDirection; break;
        default: kind = tick.category;
      }
      const crush = kind === 'AIR_CRUSH';
      const firstCrush = crush && !startedCrushes.has(note.id);
      if (firstCrush) startedCrushes.add(note.id);
      this.marks.push({
        resTick: tick.resTick, lane: tick.lane, width: tick.width, tickIndex: i, kind, style, direction,
        color: crush ? note.airCrushColor : isAirMark(kind) ? note.airColor : undefined,
        firstCrush,
        height: nominalMarkHeight(kind, style),
      });
    }
    this.marks.sort((a, b) => a.resTick - b.resTick);
    fitMarks(this.marks);

    for (const note of notes) {
      const tail = { resTick: note.endResTick, lane: note.endLane, width: note.endWidth };
      if (note.kind === 'HOLD') this.ribbons.push({ kind: 'HOLD', points: [note, tail] });
      // SUS curve controls are already sampled into canonical slide nodes.
      if (note.slideNodes) this.ribbons.push({ kind: 'SLIDE', points: bendAtTempo(note.slideNodes, chart) });
      if (note.airSlideNodes) this.ribbons.push({ kind: 'AIR_SLIDE', points: bendAtTempo(note.airSlideNodes, chart) });
      if (note.airCrushNodes && note.airCrushColor !== 'NON') {
        this.ribbons.push({ kind: 'AIR_CRUSH', points: bendAtTempo(note.airCrushNodes, chart), color: note.airCrushColor });
      }
      if (note.airType === 5 && note.airEndResTick !== undefined) {
        this.ribbons.push({ kind: 'AIR_HOLD', points: [tail, { ...tail, resTick: note.airEndResTick }] });
      }
    }
    this.setColumns(measuresPerColumn);
  }

  setColumns(measuresPerColumn: number): void {
    this.columns = layoutChartColumns(this.layout, measuresPerColumn).map((column) => ({
      ...column, marks: [], ribbons: [], soflan: [], ranges: [], tempoLabels: [],
    }));
    for (const mark of this.marks) this.columns[findChartColumn(this.columns, mark.resTick)].marks.push(mark);
    for (const ribbon of this.ribbons) {
      const { points } = ribbon;
      if (points.length < 2) continue;
      this.indexSpan(points[0].resTick, points[points.length - 1].resTick, (column) => column.ribbons.push(ribbon));
    }
    this.layout.soflan.forEach((interval, i) =>
      this.indexSpan(interval.startTick, interval.endTick, (column) => column.soflan.push(i)));
    for (const column of this.columns) setTempoLabels(column, this.layout);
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
    this.visibleRangeStarts = new Float64Array(table.count);
    this.visibleRangeEnds = new Float64Array(table.count);
    this.drawableRanges.length = 0;
    this.layoutPillars(table);
    this.layoutAirBands(table);
    this.drawableRanges.sort((a, b) => a - b);
    this.indexRanges();
  }

  rowsForMark(mark: OverviewMark): readonly number[] | undefined {
    return this.rangesForTick.get(mark.tickIndex);
  }

  private layoutAirBands(table: JudgeRangeTable): void {
    const groups = new Map<string, number[]>();
    const centres = new Float64Array(table.count);
    for (let row = 0; row < table.count; row++) {
      if (table.kind[row] !== JudgeRangeKind.AIR && table.kind[row] !== JudgeRangeKind.AIR_CRUSH) continue;
      const tick = this.chart.judgeTicks[table.tickIndex[row]].resTick;
      const centreMs = table.centreMs?.[row] ?? table.targetMs[row];
      const bounds = table.bounds.subarray(row * JUDGE_RANGE_BOUNDS, (row + 1) * JUDGE_RANGE_BOUNDS);
      const key = `${tick}/${table.targetMs[row]}/${centreMs}/${bounds.join(',')}`;
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
      centres[row] = chartTickAtMs(this.chart, centreMs);
    }
    const air: number[] = [];
    for (const group of groups.values()) {
      const leftEdges = new Set(group.map(row => table.lane[row]));
      const rightEdges = new Set<number>();
      for (const row of group) {
        const right = table.lane[row] + table.width[row];
        // An adjoining note extends the group past this edge.
        if (leftEdges.has(right) || rightEdges.has(right)) continue;
        rightEdges.add(right);
        air.push(row);
      }
    }

    air.sort((a, b) => centres[a] - centres[b] || a - b);
    const starts = this.visibleRangeStarts;
    const ends = this.visibleRangeEnds;
    const previousAtEdge = new Map<number, number>();
    for (const row of air) {
      const right = table.lane[row] + table.width[row];
      const start = this.rangeTicks[row * JUDGE_RANGE_BOUNDS];
      const end = this.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1];
      starts[row] = start;
      ends[row] = end;
      const previous = previousAtEdge.get(right);
      if (previous !== undefined && ends[previous] > start) {
        const midpoint = (centres[previous] + centres[row]) / 2;
        const cut = Math.max(start, Math.min(midpoint, ends[previous], end));
        ends[previous] = starts[row] = cut;
      }
      previousAtEdge.set(right, row);
      this.drawableRanges.push(row);
    }
  }

  private layoutPillars(table: JudgeRangeTable): void {
    const starts = this.visibleRangeStarts;
    const ends = this.visibleRangeEnds;
    const previousAtCenter = new Map<number, number>();
    for (const [tickIndex, rows] of this.rangesForTick) {
      if (table.kind[rows[0]] === JudgeRangeKind.AIR || table.kind[rows[0]] === JudgeRangeKind.AIR_CRUSH) continue;
      const tick = this.chart.judgeTicks[tickIndex];
      const center = tick.lane + tick.width / 2;
      let row = rows[0];
      if (rows.length > 1) {
        // Use the centre lane's window when the arbiter splits a note across lanes.
        const lane = Math.floor(center);
        let nearest = Infinity;
        for (const candidate of rows) {
          const left = table.lane[candidate];
          const distance = Math.max(0, left - lane, lane - (left + table.width[candidate] - 1));
          if (distance >= nearest) continue;
          row = candidate;
          nearest = distance;
          if (nearest === 0) break;
        }
      }
      this.drawableRanges.push(row);
      const start = this.rangeTicks[row * JUDGE_RANGE_BOUNDS];
      const end = this.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1];
      starts[row] = start;
      ends[row] = end;
      const previous = previousAtCenter.get(center);
      if (previous !== undefined && starts[previous] < start && start < ends[previous] && ends[previous] < end) {
        // Give touching pillars a shared seam even when the actual windows overlap.
        starts[row] = ends[previous] = (start + ends[previous]) / 2;
      }
      previousAtCenter.set(center, row);
    }
  }

  private indexRanges(): void {
    for (const column of this.columns) column.ranges.length = 0;
    const ticks = this.rangeTicks;
    for (const row of this.drawableRanges) {
      const i = row * JUDGE_RANGE_BOUNDS;
      this.indexSpan(ticks[i], ticks[i + JUDGE_RANGE_BOUNDS - 1], (column) => column.ranges.push(row));
    }
  }

  private indexSpan(start: number, end: number, add: (column: OverviewColumn) => void): void {
    for (let i = findChartColumn(this.columns, start); i < this.columns.length && this.columns[i].startTick < end; i++) {
      add(this.columns[i]);
    }
  }
}
