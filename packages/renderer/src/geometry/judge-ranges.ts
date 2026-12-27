import {
  JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, MS_PER_FRAME, SPACE,
  calcPosXEdge, calcPosZ, getDcmMultiplier, getEffectiveDeltaFrame, getPlayFrame,
  type ChartData, type JudgeRangeTable, type JudgeTick, type NoteData,
} from '@muniplay/core';
import { STANDARD_AIR_WORLD_Y, airHeightToWorldYBar } from '../math.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';

export const DEFAULT_JUDGE_RANGE_CONFIG: JudgeRangeConfig = Object.freeze({
  enabled: false, ground: true, flick: true, air: true, mine: true, opacity: 0.9,
});

export function normalizeJudgeRangeConfig(config?: Partial<JudgeRangeConfig>): JudgeRangeConfig {
  const opacity = config?.opacity;
  return {
    enabled: config?.enabled === true,
    ground: config?.ground !== false,
    flick: config?.flick !== false,
    air: config?.air !== false,
    mine: config?.mine !== false,
    opacity: typeof opacity === 'number' && Number.isFinite(opacity)
      ? Math.max(0, Math.min(1, opacity)) : DEFAULT_JUDGE_RANGE_CONFIG.opacity,
  };
}

const { miss, attack, justice, critical, heaven, mine } = JUDGE_GRADE_COLORS;
export const BAND_COLORS = [
  miss, attack, justice, critical, heaven, mine, [1, 1, 1],
] as const;
const MINE_COLOR = 5;
const LINE_COLOR = 6;
export const JUDGE_BAND_FLOATS = 9;
export const JudgeBandPart = { FILL: 0, EDGE: 1, AIR: 2, AIR_CAP: 3 } as const;
export const JudgeBandGap = { START: 1, END: 2 } as const;
export const EDGE_WIDTH = 1;
export const COLUMN_FRACTION = 0.4;
export const COLUMN_MAX_WIDTH = 2 * SPACE.LANE_WIDTH;
export const COLUMN_MIN_HALF_PX = 2;
export const COLUMN_OUTLINE_PX = 1;
export const BAND_GAP_HALF = 0.5;
export const AIR_STRIP_FRACTION = 0.1;
export const AIR_STRIP_MIN = 3;
export const AIR_STRIP_MAX_WORLD = SPACE.LANE_WIDTH / 3;
const MAX_BANDS = 16384;
const BANDS_OUTSIDE_IN = [0, 8, 1, 7, 2, 6, 3, 5, 4];
const MISS_ALPHA_SCALE = 5 / 9;
const FULL_RANGE_MS = 200;
const FADE_START_MS = 450;
const AIR_FADE_MS = 80;
const HANDOFF_MS = 70;


function smoothUnit(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function isAir(kind: number): boolean {
  return kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;
}

function bandHeight(tick: JudgeTick, note: NoteData): number {
  if (tick.category === 'AIR_ACTION' && note.airType === 5) return STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET;
  if (tick.category === 'AIR' && note.airType !== 8) return STANDARD_AIR_WORLD_Y;
  return Math.max(1, airHeightToWorldYBar(tick.height));
}

function columnHalfWidth(tick: JudgeTick): number {
  return 0.5 * Math.min(tick.width * SPACE.LANE_WIDTH * COLUMN_FRACTION, COLUMN_MAX_WIDTH);
}

function centreAt(table: JudgeRangeTable, i: number, offset: number): number {
  return table.centreMs?.[i] ?? table.targetMs[i] + offset;
}

function upperBound(values: Float64Array, value: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function bandTimeline(tick: JudgeTick, note: NoteData): number {
  if (tick.category === 'AIR_CRUSH_TICK' && note.airCrushNodes && note.airCrushNodes.length > 1) {
    // Ladder bars scroll on their preceding node's timeline, even at a joint.
    const nodes = note.airCrushNodes;
    let j = 0;
    while (j < nodes.length - 2 && tick.resTick > nodes[j + 1].resTick) j++;
    return nodes[j].timelineId;
  }
  if (tick.category === 'AIR_ACTION' && note.airType === 5 && tick.resTick === note.airEndResTick) {
    return note.endTimelineId;
  }
  return tick.timelineId;
}

export class JudgeRangeGeometry {
  readonly data = new Float32Array(MAX_BANDS * JUDGE_BAND_FLOATS);
  count = 0;
  private strokeStart = MAX_BANDS;
  private readonly laneReleaseMs = new Float64Array(2 * SPACE.LANE_COUNT);
  private readonly simultaneousAir = new Float64Array(SPACE.LANE_COUNT);
  private rowVisibility = new Float32Array(0);
  private columnBounds = new Float32Array(0);
  private columnFirst = new Uint8Array(0);
  private columnEnd = new Uint8Array(0);
  private airRightRow = new Int32Array(0);
  private airRows = new Int32Array(0);
  private airCrushPending = new Uint8Array(0);
  private firstLane = new Uint8Array(0);
  private endLane = new Uint8Array(0);
  config = DEFAULT_JUDGE_RANGE_CONFIG;
  private chart: ChartData | null = null;
  private table: JudgeRangeTable | null = null;
  private tickTimelines = new Int32Array(0);
  private readonly timelines = new Map<number, Float64Array>();
  private dcmBreaks = new Float64Array(0);
  private minDcm = 1;
  private lostMs = 0;
  private fastMs = 0;
  private lateMs = 0;
  private minCentreShift = 0;
  private airFastMs = Infinity;

  configure(chart: ChartData | null, table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.config = config;
    const chartChanged = chart !== this.chart;
    if (chartChanged) {
      this.chart = chart;
      this.timelines.clear();
      this.lostMs = 0;
      this.minDcm = 1;
      this.airCrushPending = new Uint8Array(chart?.notes.length ?? 0);
      this.tickTimelines = chart ? Int32Array.from(chart.judgeTicks, t => bandTimeline(t, chart.notes[t.noteId]))
        : new Int32Array(0);
      const dcm = new Set<number>();
      if (chart) {
        for (const [id, tl] of chart.soflanTimelines) {
          const cuts = new Set<number>();
          let lost = 0;
          for (let i = 0; i < tl.count; i++) {
            cuts.add(tl.startMs[i]);
            cuts.add(tl.endMs[i]);
            lost += Math.max(0, -tl.deltaRate[i]) * (tl.endMs[i] - tl.startMs[i]);
          }
          this.timelines.set(id, Float64Array.from(cuts).sort());
          this.lostMs = Math.max(this.lostMs, lost);
        }
        for (const d of chart.dcmIntervals) {
          if (!d.rate) continue;
          this.minDcm = Math.min(this.minDcm, Math.abs(d.rate));
          dcm.add((d.startMs - 1) / MS_PER_FRAME);
          dcm.add((d.endMs - 1) / MS_PER_FRAME);
        }
      }
      this.dcmBreaks = Float64Array.from(dcm).sort();
    }
    if (chartChanged || table !== this.table) {
      this.table = table;
      const count = table?.count ?? 0;
      this.rowVisibility = new Float32Array(count);
      this.airRightRow = new Int32Array(count);
      this.airRows = new Int32Array(count);
      this.columnFirst = new Uint8Array(count);
      this.columnEnd = new Uint8Array(count);
      this.columnBounds = table ? new Float32Array(table.bounds) : new Float32Array(0);
      this.firstLane = new Uint8Array(count);
      this.endLane = new Uint8Array(count);
      this.fastMs = this.lateMs = this.minCentreShift = 0;
      this.airFastMs = Infinity;
      if (table) {
        for (let i = 0; i < table.count; i++) {
          const first = Math.max(0, Math.min(SPACE.LANE_COUNT - 1, Math.floor(table.lane[i])));
          this.firstLane[i] = first;
          this.endLane[i] = Math.max(first + 1, Math.min(SPACE.LANE_COUNT, Math.ceil(table.lane[i] + table.width[i])));
          const fast = table.bounds[i * JUDGE_RANGE_BOUNDS];
          this.fastMs = Math.min(this.fastMs, fast);
          if (isAir(table.kind[i])) this.airFastMs = Math.min(this.airFastMs, fast);
          this.lateMs = Math.max(this.lateMs, table.bounds[(i + 1) * JUDGE_RANGE_BOUNDS - 1]);
          this.minCentreShift = Math.min(this.minCentreShift, centreAt(table, i, 0) - table.targetMs[i]);
        }
      }
      if (table && chart) this.prepareColumns(chart, table);
    }
  }

  private prepareColumns(chart: ChartData, table: JudgeRangeTable): void {
    for (let i = 0; i < table.count;) {
      const start = i++;
      const tickIndex = table.tickIndex[start];
      while (i < table.count && table.tickIndex[i] === tickIndex) i++;
      if (isAir(table.kind[start])) continue;
      const tick = chart.judgeTicks[tickIndex];
      const centre = tick.lane + tick.width * 0.5;
      const half = columnHalfWidth(tick) / SPACE.LANE_WIDTH;
      const first = Math.max(0, Math.min(SPACE.LANE_COUNT - 1, Math.floor(centre - half)));
      const limit = Math.max(first + 1, Math.min(SPACE.LANE_COUNT, Math.ceil(centre + half)));
      this.columnFirst[start] = first;
      this.columnEnd[start] = limit;
      let fast = -Infinity;
      let late = Infinity;
      let covered = 0;
      let source = start;
      for (let row = start; row < i; row++) {
        const overlap = Math.min(limit, this.endLane[row]) - Math.max(first, this.firstLane[row]);
        if (overlap <= 0) continue;
        source = row;
        covered += overlap;
        fast = Math.max(fast, table.bounds[row * JUDGE_RANGE_BOUNDS]);
        late = Math.min(late, table.bounds[(row + 1) * JUDGE_RANGE_BOUNDS - 1]);
      }
      // A column spanning a lane cut shows the window common to its entire footprint.
      if (covered < limit - first || fast >= late) fast = late = 0;
      for (let b = 0; b < JUDGE_RANGE_BOUNDS; b++) {
        this.columnBounds[start * JUDGE_RANGE_BOUNDS + b] =
          Math.max(fast, Math.min(late, table.bounds[source * JUDGE_RANGE_BOUNDS + b]));
      }
    }
  }

  clearChart(): void {
    if (this.chart) this.configure(null, null, this.config);
  }

  collect(state: RenderFrameState, visualFrame: number, speed: number, zMin: number): void {
    this.count = 0;
    this.strokeStart = MAX_BANDS;
    const { config, chart, table } = this;
    if (!table || !chart || !config.enabled || config.opacity === 0) return;
    const opts = state.options;
    const visualMs = visualFrame * MS_PER_FRAME;
    const playMs = getPlayFrame(state.curFrame, opts) * MS_PER_FRAME;
    const centreOffset = opts.offsetB * MS_PER_FRAME;
    const useDcm = opts.applyOffsetA && opts.applyDcm;
    const reach = (SPACE.Z_JUDGE - SPACE.VISIBILITY_Z_MIN) * MS_PER_FRAME /
      (SPACE.SCROLL_BASE_FACTOR * speed * (useDcm ? this.minDcm : 1));
    const minCentreShift = table.centreMs ? this.minCentreShift : centreOffset;
    const fadeReach = Math.max(FADE_START_MS - minCentreShift, config.air ? AIR_FADE_MS - this.airFastMs : -Infinity);
    const end = upperBound(table.targetMs, Math.min(
      visualMs + reach + this.lostMs - this.fastMs + 1, playMs + fadeReach,
    ));
    const start = upperBound(table.targetMs, playMs - this.lateMs - HANDOFF_MS);
    if (start >= end) return;
    this.updateVisibility(chart, table, state, start, end, playMs, centreOffset);
    this.groupAir(chart, table, start, end);
    for (let i = end - 1; i >= start && this.count < this.strokeStart; i--) {
      const air = isAir(table.kind[i]);
      const rightRow = this.airRightRow[i];
      if (air && rightRow < 0) continue;
      const visibility = this.rowVisibility[air ? rightRow : i];
      if (visibility <= 0) continue;
      this.collectRange(chart, table, i, rightRow, visibility * config.opacity,
        visualFrame, visualMs, speed, zMin, useDcm);
    }
    // Keep strokes above every fill in the same instance stream.
    this.data.copyWithin(this.count * JUDGE_BAND_FLOATS, this.strokeStart * JUDGE_BAND_FLOATS);
    this.count += MAX_BANDS - this.strokeStart;
  }

  private collectRange(chart: ChartData, table: JudgeRangeTable, i: number, rightRow: number,
    opacity: number, visualFrame: number, visualMs: number, speed: number, zMin: number, useDcm: boolean): void {
    const kind = table.kind[i];
    const air = isAir(kind);
    const mine = kind === JudgeRangeKind.MINE;
    const target = table.targetMs[i];
    const bounds = air ? table.bounds : this.columnBounds;
    const base = i * JUDGE_RANGE_BOUNDS;
    const tickIndex = table.tickIndex[i];
    const tl = this.tickTimelines[tickIndex];
    const tick = chart.judgeTicks[tickIndex];
    const y = air ? bandHeight(tick, chart.notes[table.noteId[i]]) : 0.015;
    const x0 = air ? calcPosXEdge(table.lane[i]) + Math.min(0.45, table.width[i] * SPACE.LANE_WIDTH * 0.15)
      : calcPosXEdge(tick.lane);
    const x1 = air ? calcPosXEdge(table.lane[rightRow] + table.width[rightRow]) -
      Math.min(0.45, table.width[rightRow] * SPACE.LANE_WIDTH * 0.15)
      : calcPosXEdge(tick.lane + tick.width);
    const startMs = target + bounds[base];
    const endMs = target + bounds[base + JUDGE_RANGE_BOUNDS - 1];
    if (x1 <= x0 || startMs >= endMs) return;

    const startZ = this.projectZ(chart, tl, visualFrame, visualMs, startMs, speed, useDcm);
    const endZ = this.projectZ(chart, tl, visualFrame, visualMs, endMs, speed, useDcm);
    const cap = air ? JudgeBandPart.AIR_CAP : JudgeBandPart.EDGE;
    this.pushStroke(x0, x1, y, Math.max(startZ, endZ), zMin, opacity * 0.55, cap);
    if (endZ !== startZ) {
      this.pushStroke(x0, x1, y, Math.min(startZ, endZ), zMin, opacity * 0.42, cap);
    }

    const cuts = this.timelines.get(tl);
    const part = air ? JudgeBandPart.AIR : JudgeBandPart.FILL;
    for (let b = 0; b < (mine ? 1 : BANDS_OUTSIDE_IN.length); b++) {
      const band = BANDS_OUTSIDE_IN[b];
      const color = mine ? MINE_COLOR : Math.min(band, 8 - band);
      const start = mine ? startMs : target + bounds[base + band];
      const to = mine ? endMs : target + bounds[base + band + 1];
      if (start >= to) continue;
      const scale = color === 0 ? MISS_ALPHA_SCALE : 1;
      const alpha = opacity * scale;
      let from = start;
      let cut = cuts ? upperBound(cuts, Math.max(from, visualMs)) : 0;
      let df = getEffectiveDeltaFrame(chart, tl, visualMs, from);
      // Split at scroll knots, keeping gaps only at the actual grade boundaries.
      while (from < to && this.count < this.strokeStart) {
        const knot = cuts?.[cut] ?? Infinity;
        const next = from < visualMs ? Math.min(visualMs, to) : Math.min(knot, to);
        if (next === knot) cut++;
        const nextDf = getEffectiveDeltaFrame(chart, tl, visualMs, next);
        const gapFrom = from === start && start > startMs ? df : NaN;
        const gapTo = next === to && to < endMs ? nextDf : NaN;
        const low = Math.min(df, nextDf);
        const high = Math.max(df, nextDf);
        if (useDcm && this.dcmBreaks.length !== 0 && high > 0) {
          let a = low;
          let edge = upperBound(this.dcmBreaks, visualFrame + Math.max(0, a));
          do {
            const split = a < 0 ? 0 : (this.dcmBreaks[edge++] ?? Infinity) - visualFrame;
            const stop = Math.min(high, split);
            if (stop < a) continue;
            const rate = getDcmMultiplier(chart, visualFrame, (a + stop) * 0.5, true, true);
            this.pushBand(x0, x1, y, color, a, stop, rate, speed, zMin, part, alpha, gapFrom, gapTo);
            a = stop;
          } while (a < high && this.count < this.strokeStart);
        } else {
          this.pushBand(x0, x1, y, color, low, high, 1, speed, zMin, part, alpha, gapFrom, gapTo);
        }
        df = nextDf;
        from = next;
      }
    }
  }

  private updateVisibility(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, centreOffset: number): void {
    const { config, laneReleaseMs, rowVisibility, simultaneousAir, airCrushPending } = this;
    const pending = state.judgeRangeState;
    laneReleaseMs.fill(-Infinity);
    simultaneousAir.fill(-Infinity);
    airCrushPending.fill(0);
    let airTarget = -Infinity;
    rowVisibility.fill(0, start, end);
    for (let i = start; i < end;) {
      const row = i++;
      const tickIndex = table.tickIndex[row];
      while (i < end && table.tickIndex[i] === tickIndex) i++;
      const kind = table.kind[row];
      const air = isAir(kind);
      if (!(air ? config.air : kind === JudgeRangeKind.GROUND ? config.ground
        : kind === JudgeRangeKind.FLICK ? config.flick : config.mine)) continue;
      const target = table.targetMs[row];
      const layer = air ? SPACE.LANE_COUNT : 0;
      if (air && airTarget !== target) {
        // Fractional Air spans at the same time may share one lane and still form a group.
        for (let lane = 0; lane < SPACE.LANE_COUNT; lane++) {
          laneReleaseMs[layer + lane] = Math.max(laneReleaseMs[layer + lane], simultaneousAir[lane]);
        }
        simultaneousAir.fill(-Infinity);
        airTarget = target;
      }
      const isPending = pending?.isJudgeRangePending(tickIndex);
      const judgedMs = isPending === true ? -Infinity : this.judgedAt(state, chart.judgeTicks[tickIndex].id);
      if (isPending !== false && judgedMs === -Infinity) {
        const bounds = air ? table.bounds : this.columnBounds;
        const base = row * JUDGE_RANGE_BOUNDS;
        if (bounds[base] < bounds[base + JUDGE_RANGE_BOUNDS - 1] &&
            playMs < target + bounds[base + JUDGE_RANGE_BOUNDS - 1]) {
          const first = air ? this.firstLane[row] : this.columnFirst[row];
          const limit = air ? this.endLane[row] : this.columnEnd[row];
          if (kind === JudgeRangeKind.AIR_CRUSH) {
            const note = table.noteId[row];
            if (airCrushPending[note]) continue;
            airCrushPending[note] = 1;
          }
          let release = -Infinity;
          for (let lane = first; lane < limit; lane++) release = Math.max(release, laneReleaseMs[layer + lane]);
          if (air) {
            const open = target + bounds[base];
            if (release !== Infinity) rowVisibility[row] = smoothUnit((playMs - open + AIR_FADE_MS) / AIR_FADE_MS);
          } else {
            const fade = smoothUnit((FADE_START_MS - (centreAt(table, row, centreOffset) - playMs)) /
              (FADE_START_MS - FULL_RANGE_MS));
            rowVisibility[row] = fade * smoothUnit((playMs - release) / HANDOFF_MS);
          }
        }
      }
      // A manual Flick tap closes its window before the slash emits a judgement event.
      const useDeadline = isPending !== false || (kind === JudgeRangeKind.FLICK && state.snapshot.mode !== 'autoplay');
      for (let j = row; j < i; j++) {
        const endMs = target + table.bounds[(j + 1) * JUDGE_RANGE_BOUNDS - 1];
        const release = judgedMs !== -Infinity ? Math.min(endMs, judgedMs)
          : isPending !== false && playMs < endMs ? Infinity : useDeadline ? endMs : -Infinity;
        const occupied = air ? simultaneousAir : laneReleaseMs;
        for (let lane = this.firstLane[j]; lane < this.endLane[j]; lane++) occupied[lane] = Math.max(occupied[lane], release);
      }
    }
  }

  private groupAir(chart: ChartData, table: JudgeRangeTable, start: number, end: number): void {
    this.airRightRow.fill(-1, start, end);
    const rows = this.airRows;
    for (let i = start; i < end;) {
      const target = table.targetMs[i];
      let count = 0;
      do {
        if (isAir(table.kind[i]) && this.rowVisibility[i] > 0) {
          let at = count++;
          while (at > 0) {
            const previous = rows[at - 1];
            const order = this.compareAirWindows(chart, table, previous, i);
            if (order < 0 || (order === 0 && table.lane[previous] <= table.lane[i])) break;
            rows[at] = previous;
            at--;
          }
          rows[at] = i;
        }
        i++;
      } while (i < end && table.targetMs[i] === target);
      for (let j = 0; j < count;) {
        const left = rows[j++];
        let right = left;
        let edge = table.lane[left] + table.width[left];
        while (j < count && table.lane[rows[j]] <= edge + 1e-5 &&
            this.compareAirWindows(chart, table, left, rows[j]) === 0) {
          const row = rows[j++];
          const rowEdge = table.lane[row] + table.width[row];
          if (rowEdge > edge) {
            right = row;
            edge = rowEdge;
          }
        }
        this.airRightRow[left] = right;
      }
    }
  }

  private compareAirWindows(chart: ChartData, table: JudgeRangeTable, a: number, b: number): number {
    const tickA = table.tickIndex[a];
    const tickB = table.tickIndex[b];
    const order = this.tickTimelines[tickA] - this.tickTimelines[tickB] ||
      bandHeight(chart.judgeTicks[tickA], chart.notes[table.noteId[a]]) -
      bandHeight(chart.judgeTicks[tickB], chart.notes[table.noteId[b]]) ||
      ((table.centreMs?.[a] ?? 0) - (table.centreMs?.[b] ?? 0));
    if (order) return order;
    for (let k = 0; k < JUDGE_RANGE_BOUNDS; k++) {
      const difference = table.bounds[a * JUDGE_RANGE_BOUNDS + k] - table.bounds[b * JUDGE_RANGE_BOUNDS + k];
      if (difference) return difference;
    }
    return 0;
  }

  private projectZ(chart: ChartData, tl: number, frame: number, now: number, ms: number, speed: number, dcm: boolean): number {
    const delta = getEffectiveDeltaFrame(chart, tl, now, ms);
    return calcPosZ(delta, speed, getDcmMultiplier(chart, frame, delta, dcm, dcm));
  }

  private judgedAt(state: RenderFrameState, tickId: number): number {
    const events = state.recentJudges;
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];
      if (event.tickId === tickId) return getPlayFrame(event.frame, state.options) * MS_PER_FRAME;
    }
    return -Infinity;
  }

  private pushBand(x0: number, x1: number, y: number, color: number, a: number, b: number,
    rate: number, speed: number, zMin: number, part: number, alpha: number,
    gapFrom: number, gapTo: number): void {
    const za = calcPosZ(a, speed, rate);
    const zb = calcPosZ(b, speed, rate);
    const reversed = za > zb;
    const z0 = Math.min(za, zb);
    const z1 = Math.max(za, zb);
    const low = Math.max(zMin, z0);
    const high = Math.min(SPACE.RIBBON_CLIP_Z_MAX, z1);
    if (low >= high) return;
    const start = reversed ? b : a;
    const end = reversed ? a : b;
    const gap = (low === z0 && (start === gapFrom || start === gapTo) ? JudgeBandGap.START : 0) |
      (high === z1 && (end === gapFrom || end === gapTo) ? JudgeBandGap.END : 0);
    this.write(this.count++, x0, x1, y, color, low, high, part, alpha, gap);
  }

  private pushStroke(x0: number, x1: number, y: number, z: number, zMin: number, alpha: number, part: number): void {
    if (this.count >= this.strokeStart || z < zMin || z > SPACE.RIBBON_CLIP_Z_MAX) return;
    this.write(--this.strokeStart, x0, x1, y, LINE_COLOR, z, z, part, alpha, 0);
  }

  private write(index: number, x0: number, x1: number, y: number, color: number,
    z0: number, z1: number, part: number, alpha: number, gap: number): void {
    const at = index * JUDGE_BAND_FLOATS;
    this.data[at] = x0;
    this.data[at + 1] = x1;
    this.data[at + 2] = z0;
    this.data[at + 3] = z1;
    this.data[at + 4] = y;
    this.data[at + 5] = color;
    this.data[at + 6] = part;
    this.data[at + 7] = alpha;
    this.data[at + 8] = gap;
  }
}
