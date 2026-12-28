import {
  JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, MS_PER_FRAME, SPACE,
  calcPosXEdge, calcPosZ, getDcmMultiplier, getEffectiveDeltaFrame, getPlayFrame, judgeTargetFrame,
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
export const BAND_COLORS = [miss, attack, justice, critical, heaven, mine] as const;
const MINE_COLOR = 5;
// Source box, style, edge flags and clipped box.
export const JUDGE_BAND_FLOATS = 13;
export const JudgeBandPart = { GROUND: 0, AIR: 1 } as const;
export const JudgeBandEdge = {
  LEFT: 1, RIGHT: 2, START: 4, END: 8, START_CAP: 16, END_CAP: 32, COLLAPSED: 64,
} as const;
export const JUDGE_FRAME_INSET_PX = 1;
export const JUDGE_FRAME_SIDE_PX = 3.25;
export const JUDGE_FRAME_DIVIDER_HALF_PX = 0.75;
export const JUDGE_FRAME_CAP_PX = 2;
export const JUDGE_COLLAPSED_PX = 1.5;
export const JUDGE_FRAME_FILL_ALPHA = 0.25;
export const JUDGE_FRAME_SHADE_ALPHA = 0.12;
export const AIR_CAP_PX = 1;
export const AIR_CAP_MIN_PX = 0.65;
export const AIR_STRIP_FRACTION = 0.1;
export const AIR_STRIP_MIN = 3;
export const AIR_STRIP_MAX_WORLD = SPACE.LANE_WIDTH * (2 / 9);
const GROUND_RANGE_Y = 0.015;
const MAX_BANDS = 16384;
const OCCLUSION_BLOCK_SIZE = 16;
const OCCLUSION_BOX_FLOATS = 4;
const AIR_MIN_DEPTH_OPACITY = 0.32;
const BANDS_OUTSIDE_IN = [0, 8, 1, 7, 2, 6, 3, 5, 4];

function isAir(kind: number): boolean {
  return kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;
}

function bandHeight(tick: JudgeTick, note: NoteData): number {
  if (tick.category === 'AIR_ACTION' && note.airType === 5) return STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET;
  if (tick.category === 'AIR' && note.airType !== 8) return STANDARD_AIR_WORLD_Y;
  return Math.max(1, airHeightToWorldYBar(tick.height));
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

export class JudgeRangeGeometry {
  readonly data = new Float32Array(MAX_BANDS * JUDGE_BAND_FLOATS);
  count = 0;
  // Grow ground from the front and air from the back, so air draws far to near over ground.
  private readonly partCounts = new Int32Array(2);
  private readonly occlusionBoxes = new Float32Array(MAX_BANDS * OCCLUSION_BOX_FLOATS);
  private readonly blockFirst = new Int32Array(MAX_BANDS);
  private readonly blockLast = new Int32Array(MAX_BANDS);
  private readonly blockNext = new Int32Array(MAX_BANDS);
  private readonly blockSize = new Uint8Array(MAX_BANDS);
  private readonly bandNext = new Int32Array(MAX_BANDS);
  private bucketFirst = new Int32Array(0);
  private bucketLast = new Int32Array(0);
  private tickBucket = new Int32Array(0);
  private bucket = 0;
  private usedBlocks = 0;
  private occlusionEnd = 0;
  private rangeMinZ = Infinity;
  private rangeMaxZ = -Infinity;
  private laneOwner = new Int32Array(0);
  private laneOpened = new Uint8Array(0);
  private laneRank = new Int32Array(0);
  private rowLaneMask = new Uint16Array(0);
  private rowVisible = new Uint8Array(0);
  private rowPriority = new Float32Array(0);
  private airOrder = new Int32Array(0);
  private airRight = new Float32Array(0);
  private rows = new Int32Array(0);
  private firstLane = new Uint8Array(0);
  private endLane = new Uint8Array(0);
  config = DEFAULT_JUDGE_RANGE_CONFIG;
  private chart: ChartData | null = null;
  private table: JudgeRangeTable | null = null;
  private tickTimelines = new Int32Array(0);
  private tickVisualMs = new Float64Array(0);
  private tickHeights = new Float32Array(0);
  private tickLaneGroup = new Int32Array(0);
  private visualLeadMs = 0;
  private readonly timelines = new Map<number, Float64Array>();
  private dcmBreaks = new Float64Array(0);
  private slowDcm = new Float64Array(0);
  private lostMs = 0;
  private lateMs = 0;

  configure(chart: ChartData | null, table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.config = config;
    const chartChanged = chart !== this.chart;
    if (chartChanged) {
      this.chart = chart;
      this.timelines.clear();
      this.lostMs = 0;
      this.configureNotePositions(chart);
      const dcm = new Set<number>();
      const slowDcm: number[] = [];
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
          const rate = Math.abs(Math.fround(d.rate));
          if (rate < 1) slowDcm.push(d.startMs - 1, d.endMs - 1, rate);
          dcm.add((d.startMs - 1) / MS_PER_FRAME);
          dcm.add((d.endMs - 1) / MS_PER_FRAME);
        }
      }
      this.dcmBreaks = Float64Array.from(dcm).sort();
      this.slowDcm = Float64Array.from(slowDcm);
    }
    if (chartChanged || table !== this.table) {
      this.table = table;
      const count = table?.count ?? 0;
      this.rowLaneMask = new Uint16Array(count);
      this.rowVisible = new Uint8Array(count);
      this.rows = new Int32Array(count);
      this.rowPriority = new Float32Array(count);
      this.airOrder = new Int32Array(count);
      this.airRight = new Float32Array(count);
      this.firstLane = new Uint8Array(count);
      this.endLane = new Uint8Array(count);
      this.lateMs = 0;
      if (table) {
        for (let i = 0; i < table.count; i++) {
          const first = Math.max(0, Math.min(SPACE.LANE_COUNT - 1, Math.floor(table.lane[i])));
          this.firstLane[i] = first;
          this.endLane[i] = Math.max(first + 1, Math.min(SPACE.LANE_COUNT, Math.ceil(table.lane[i] + table.width[i])));
          this.lateMs = Math.max(this.lateMs, table.bounds[(i + 1) * JUDGE_RANGE_BOUNDS - 1]);
          this.airOrder[i] = i;
        }
        this.airOrder.sort((a, b) => table.targetMs[a] - table.targetMs[b] ||
          table.kind[a] - table.kind[b] ||
          (isAir(table.kind[a]) ? this.compareAirWindows(table, a, b) || table.lane[a] - table.lane[b] : 0));
      }
    }
  }

  private configureNotePositions(chart: ChartData | null): void {
    const count = chart?.judgeTicks.length ?? 0;
    this.tickTimelines = new Int32Array(count);
    this.tickVisualMs = new Float64Array(count);
    this.tickHeights = new Float32Array(count);
    this.tickLaneGroup = new Int32Array(count);
    this.tickBucket = new Int32Array(count);
    this.visualLeadMs = 0;
    const groups = new Map<number, number>();
    const heights = new Map<number, number>();
    for (let i = 0; chart && i < count; i++) {
      const tick = chart.judgeTicks[i];
      const note = chart.notes[tick.noteId];
      let tl = tick.timelineId;
      let ms = tick.msec;
      if (tick.category === 'AIR_CRUSH_TICK' && note.airCrushNodes && note.airCrushNodes.length > 1) {
        // Ladder bars use the preceding node's timeline and interpolate between node times.
        const nodes = note.airCrushNodes;
        let j = 0;
        while (j < nodes.length - 2 && tick.resTick > nodes[j + 1].resTick) j++;
        const a = nodes[j], b = nodes[j + 1];
        const t = Math.max(0, Math.min(1, (tick.resTick - a.resTick) / Math.max(1, b.resTick - a.resTick)));
        tl = a.timelineId;
        ms = a.msec + (b.msec - a.msec) * t;
      } else if (tick.category === 'AIR_ACTION') {
        if (note.airType === 5 && tick.resTick === note.airEndResTick) {
          tl = note.endTimelineId;
          ms = note.airEndMsec ?? ms;
        } else {
          const action = note.airType === 5 ? note.airHoldNodes?.find(node => node.resTick === tick.resTick)
            : note.airSlideNodes?.find(node => node.resTick === tick.resTick);
          if (action) {
            tl = action.timelineId;
            ms = action.msec;
          }
        }
      }
      this.tickTimelines[i] = tl;
      this.tickVisualMs[i] = ms;
      const y = Math.fround(bandHeight(tick, note));
      this.tickHeights[i] = y;
      if (tick.category === 'AIR' || tick.category === 'AIR_ACTION' || tick.category === 'AIR_CRUSH_TICK') {
        let bucket = heights.get(y);
        if (bucket === undefined) {
          bucket = heights.size + 1;
          heights.set(y, bucket);
        }
        this.tickBucket[i] = bucket;
      }
      this.visualLeadMs = Math.max(this.visualLeadMs, tick.msec - ms);
      let laneGroup = groups.get(tl);
      if (laneGroup === undefined) {
        laneGroup = groups.size * SPACE.LANE_COUNT;
        groups.set(tl, laneGroup);
      }
      this.tickLaneGroup[i] = laneGroup;
    }
    this.bucketFirst = new Int32Array(heights.size + 1);
    this.bucketLast = new Int32Array(heights.size + 1);
    const lanes = groups.size * SPACE.LANE_COUNT;
    this.laneOwner = new Int32Array(lanes);
    this.laneOpened = new Uint8Array(lanes);
    this.laneRank = new Int32Array(lanes);
  }

  clearChart(): void {
    if (this.chart) this.configure(null, null, this.config);
  }

  collect(state: RenderFrameState, visualFrame: number, speed: number, zMin: number,
    noteZMax: number = 20, arcadeNotes = false): void {
    this.count = 0;
    const { config, chart, table, partCounts } = this;
    if (!table || !chart || !config.enabled || config.opacity === 0) return;
    partCounts.fill(0);
    const opts = state.options;
    const visualMs = visualFrame * MS_PER_FRAME;
    const playMs = getPlayFrame(state.curFrame, opts) * MS_PER_FRAME;
    const useDcm = opts.applyOffsetA && opts.applyDcm;
    const normalReach = Math.max(SPACE.Z_JUDGE - zMin, noteZMax - SPACE.Z_JUDGE) * MS_PER_FRAME /
      (SPACE.SCROLL_BASE_FACTOR * speed);
    let reach = normalReach;
    if (useDcm) {
      // A slow interval can extend the search only as far as its own end.
      const slow = this.slowDcm;
      for (let i = 0; i < slow.length; i += 3) {
        const limit = normalReach / slow[i + 2];
        if (slow[i] - visualMs <= limit + 1) reach = Math.max(reach, Math.min(limit, slow[i + 1] - visualMs));
      }
    }
    const end = upperBound(table.targetMs, visualMs + reach + this.lostMs + this.visualLeadMs + 1);
    const start = upperBound(table.targetMs, playMs - this.lateMs - 1);
    if (start >= end) return;
    this.usedBlocks = 0;
    this.bucketFirst.fill(-1);
    this.updateVisibleRows(chart, table, state, start, end, playMs, visualFrame, visualMs, speed, zMin, noteZMax,
      useDcm, arcadeNotes);

    const rows = this.rows;
    let count = 0;
    for (let i = start; i < end; i++) {
      const kind = table.kind[i];
      if (this.rowVisible[i] && !isAir(kind) && (kind === JudgeRangeKind.MINE || this.rowLaneMask[i])) {
        rows[count++] = i;
      }
    }
    if (config.air) count = this.mergeAirRows(table, start, end, count);

    for (let i = (count >>> 1) - 1; i >= 0; i--) this.siftRows(i, count, rows[i]);
    let previousGroundTick = -1;
    let groundOcclusionEnd = 0;
    while (count > 0 && this.count < MAX_BANDS) {
      const row = rows[0];
      this.siftRows(0, --count, rows[count]);
      const tick = table.tickIndex[row];
      this.bucket = this.tickBucket[tick];
      if (isAir(table.kind[row])) {
        this.occlusionEnd = partCounts[JudgeBandPart.AIR];
        const distance = this.rowPriority[row];
        const strength = Math.max(AIR_MIN_DEPTH_OPACITY, 1 - Math.max(0, distance - 80) / 500);
        this.collectRange(chart, table, row, calcPosXEdge(table.lane[row]), calcPosXEdge(this.airRight[row]),
          -1, -1, this.tickHeights[tick], config.opacity * strength, visualFrame, visualMs, speed, zMin, useDcm);
      } else {
        if (tick !== previousGroundTick) {
          groundOcclusionEnd = partCounts[JudgeBandPart.GROUND];
          previousGroundTick = tick;
        }
        this.occlusionEnd = groundOcclusionEnd;
        this.collectGroundRange(chart, table, row, visualFrame, visualMs, speed, zMin, useDcm);
      }
    }
    const airCount = partCounts[JudgeBandPart.AIR];
    if (airCount) {
      this.data.copyWithin(partCounts[JudgeBandPart.GROUND] * JUDGE_BAND_FLOATS,
        (MAX_BANDS - airCount) * JUDGE_BAND_FLOATS);
    }
  }

  private siftRows(at: number, count: number, row: number): void {
    const { rows, rowPriority } = this;
    for (let child = at * 2 + 1; child < count; child = at * 2 + 1) {
      let next = rows[child];
      if (child + 1 < count) {
        const right = rows[child + 1];
        if (rowPriority[right] < rowPriority[next] || (rowPriority[right] === rowPriority[next] && right < next)) {
          child++;
          next = right;
        }
      }
      if (rowPriority[row] < rowPriority[next] || (rowPriority[row] === rowPriority[next] && row <= next)) break;
      rows[at] = next;
      at = child;
    }
    rows[at] = row;
  }

  private collectGroundRange(chart: ChartData, table: JudgeRangeTable, row: number,
    visualFrame: number, visualMs: number, speed: number, zMin: number, useDcm: boolean): void {
    const { opacity } = this.config;
    if (table.kind[row] === JudgeRangeKind.MINE) {
      this.collectRange(chart, table, row, calcPosXEdge(table.lane[row]), calcPosXEdge(table.lane[row] + table.width[row]),
        -1, -1, GROUND_RANGE_Y, opacity, visualFrame, visualMs, speed, zMin, useDcm);
      return;
    }
    const { rowLaneMask, rowVisible } = this;
    const mask = rowLaneMask[row];
    const tick = table.tickIndex[row];
    const before = row - 1;
    const after = row + 1;
    const end = this.endLane[row];
    for (let lane = this.firstLane[row]; lane < end && this.count < MAX_BANDS;) {
      const first = lane++;
      if (!(mask & (1 << first))) continue;
      while (lane < end && (mask & (1 << lane))) lane++;
      const left = first > 0 && table.tickIndex[before] === tick && rowVisible[before] &&
        (rowLaneMask[before] & (1 << (first - 1))) ? before : -1;
      const right = table.tickIndex[after] === tick && rowVisible[after] &&
        (rowLaneMask[after] & (1 << lane)) ? after : -1;
      const x0 = calcPosXEdge(Math.max(first, table.lane[row]));
      const x1 = calcPosXEdge(Math.min(lane, table.lane[row] + table.width[row]));
      this.collectRange(chart, table, row, x0, x1, left, right,
        GROUND_RANGE_Y, opacity, visualFrame, visualMs, speed, zMin, useDcm);
    }
  }

  private collectRange(chart: ChartData, table: JudgeRangeTable, i: number,
    x0: number, x1: number, leftRow: number, rightRow: number, y: number, opacity: number,
    visualFrame: number, visualMs: number, speed: number, zMin: number, useDcm: boolean): void {
    const kind = table.kind[i];
    const air = isAir(kind);
    const mine = kind === JudgeRangeKind.MINE;
    const target = table.targetMs[i];
    const bounds = table.bounds;
    const base = i * JUDGE_RANGE_BOUNDS;
    const tick = table.tickIndex[i];
    const tl = this.tickTimelines[tick];
    // Keep the projected window shape and translate it to the interpolated Crush bar.
    const visualTarget = this.tickVisualMs[tick];
    const shiftZ = kind === JudgeRangeKind.AIR_CRUSH && visualTarget !== target
      ? this.projectZ(chart, tl, visualFrame, visualMs, visualTarget, speed, useDcm) -
        this.projectZ(chart, tl, visualFrame, visualMs, target, speed, useDcm)
      : 0;
    const startMs = target + bounds[base];
    const endMs = target + bounds[base + JUDGE_RANGE_BOUNDS - 1];
    if (x1 <= x0 || startMs >= endMs) return;

    const leftStart = leftRow >= 0 ? target + bounds[leftRow * JUDGE_RANGE_BOUNDS] : Infinity;
    const leftEnd = leftRow >= 0 ? target + bounds[(leftRow + 1) * JUDGE_RANGE_BOUNDS - 1] : Infinity;
    const rightStart = rightRow >= 0 ? target + bounds[rightRow * JUDGE_RANGE_BOUNDS] : Infinity;
    const rightEnd = rightRow >= 0 ? target + bounds[(rightRow + 1) * JUDGE_RANGE_BOUNDS - 1] : Infinity;
    const cuts = this.timelines.get(tl);
    const part = air ? JudgeBandPart.AIR : JudgeBandPart.GROUND;
    this.rangeMinZ = Infinity;
    this.rangeMaxZ = -Infinity;
    const onlyHeaven = kind === JudgeRangeKind.AIR_CRUSH &&
      bounds[base] === bounds[base + 4] && bounds[base + 5] === bounds[base + JUDGE_RANGE_BOUNDS - 1];
    const bandCount = mine || onlyHeaven ? 1 : BANDS_OUTSIDE_IN.length;
    for (let b = 0; b < bandCount; b++) {
      const band = onlyHeaven ? 4 : BANDS_OUTSIDE_IN[b];
      const color = mine ? MINE_COLOR : Math.min(band, 8 - band);
      const start = mine ? startMs : target + bounds[base + band];
      const to = mine ? endMs : target + bounds[base + band + 1];
      if (start >= to) continue;
      let from = start;
      let cut = cuts ? upperBound(cuts, Math.max(from, visualMs)) : 0;
      let df = getEffectiveDeltaFrame(chart, tl, visualMs, from);
      // Draw the side only where the adjoining row has no window.
      while (from < to && this.count < MAX_BANDS) {
        const knot = cuts?.[cut] ?? Infinity;
        const next = Math.min(to, cuts?.length && from < visualMs ? visualMs : knot,
          from < leftStart ? leftStart : from < leftEnd ? leftEnd : Infinity,
          from < rightStart ? rightStart : from < rightEnd ? rightEnd : Infinity);
        if (next === knot) cut++;
        const nextDf = getEffectiveDeltaFrame(chart, tl, visualMs, next);
        const sides = (from < leftStart || from >= leftEnd ? JudgeBandEdge.LEFT : 0) |
          (from < rightStart || from >= rightEnd ? JudgeBandEdge.RIGHT : 0);
        const fromEdge = from !== start ? 0 : from === startMs ? JudgeBandEdge.START_CAP
          : air ? 0 : JudgeBandEdge.START;
        const toEdge = next !== to ? 0 : to === endMs ? JudgeBandEdge.START_CAP
          : air ? 0 : JudgeBandEdge.START;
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
            this.pushBand(x0, x1, y, color, a, stop, rate, speed, zMin, part, opacity, sides, shiftZ,
              a === df ? fromEdge : a === nextDf ? toEdge : 0,
              stop === nextDf ? toEdge : stop === df ? fromEdge : 0);
            a = stop;
          } while (a < high && this.count < MAX_BANDS);
        } else {
          this.pushBand(x0, x1, y, color, df, nextDf, 1, speed, zMin, part, opacity, sides, shiftZ, fromEdge, toEdge);
        }
        df = nextDf;
        from = next;
      }
    }
    const z = this.rangeMinZ;
    if (z === this.rangeMaxZ && z >= zMin && z <= SPACE.RIBBON_CLIP_Z_MAX && this.count < MAX_BANDS) {
      const color = mine ? MINE_COLOR : 4;
      const previous = this.partCounts[part] - 1;
      const prev = this.bandOffset(part, previous);
      const data = this.data;
      if (previous >= this.occlusionEnd && data[prev + 8] === JudgeBandEdge.COLLAPSED &&
          data[prev + 10] === x0 && data[prev + 2] === z && data[prev + 5] === color &&
          data[prev + 7] === Math.fround(opacity)) {
        data[prev + 1] = data[prev + 10] = x1;
        const box = this.bucketLast[this.bucket] * OCCLUSION_BOX_FLOATS;
        this.occlusionBoxes[box + 1] = Math.max(this.occlusionBoxes[box + 1], data[prev + 10]);
      } else {
        this.writeBand(x0, x1, y, color, z, z, part, opacity, JudgeBandEdge.COLLAPSED);
      }
    }
  }

  private updateVisibleRows(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, visualFrame: number, visualMs: number,
    speed: number, zMin: number, noteZMax: number, useDcm: boolean, arcadeNotes: boolean): void {
    const { config, laneOwner, laneRank, laneOpened, rowLaneMask, rowVisible } = this;
    const pending = state.judgeRangeState;
    const autoplay = state.snapshot.mode === 'autoplay';
    rowLaneMask.fill(0, start, end);
    rowVisible.fill(0, Math.max(0, start - 1), Math.min(table.count, end + 1));
    laneRank.fill(-2147483648);
    for (let i = start; i < end;) {
      const row = i++;
      const tickIndex = table.tickIndex[row];
      while (i < end && table.tickIndex[i] === tickIndex) i++;
      const kind = table.kind[row];
      if (!(isAir(kind) ? config.air : kind === JudgeRangeKind.GROUND ? config.ground
        : kind === JudgeRangeKind.FLICK ? config.flick : config.mine)) continue;
      if (kind === JudgeRangeKind.FLICK && pending?.getJudgeRangeFlickTapFrame?.(tickIndex) !== undefined) continue;
      const tick = chart.judgeTicks[tickIndex];
      const isPending = pending?.isJudgeRangePending(tickIndex);
      if (isPending === false || (isPending === undefined && this.isJudged(state, tick.id))) continue;

      const ms = this.tickVisualMs[tickIndex];
      if (autoplay && arcadeNotes && visualMs >= ms) continue;
      const note = chart.notes[tick.noteId];
      const pinned = !arcadeNotes && kind === JudgeRangeKind.GROUND && (note.noteType === 1 || note.noteType === 2) &&
        visualMs >= note.msec && visualMs <= note.endMsec;
      const z = pinned ? SPACE.Z_JUDGE : this.projectZ(chart, this.tickTimelines[tickIndex], visualFrame,
        visualMs, ms, speed, useDcm);
      // Manual play can still accept late inputs after the body leaves the track.
      if (z < zMin || (z > noteZMax && (autoplay || visualMs < ms))) continue;
      const target = table.targetMs[row];
      const sharesLanes = kind === JudgeRangeKind.GROUND || kind === JudgeRangeKind.FLICK;
      const rank = sharesLanes ? Math.trunc(judgeTargetFrame(target)) : 0;
      const priority = Math.abs(z - SPACE.Z_JUDGE);
      const group = this.tickLaneGroup[tickIndex];
      for (let j = row; j < i; j++) {
        const base = j * JUDGE_RANGE_BOUNDS;
        const open = target + table.bounds[base];
        const close = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
        if (open >= close || playMs >= close) continue;
        rowVisible[j] = 1;
        this.rowPriority[j] = priority;
        if (!sharesLanes) continue;
        // Equal-rank heads share lanes only when projected on the same timeline.
        const opened = playMs >= open;
        for (let lane = this.firstLane[j]; lane < this.endLane[j]; lane++) {
          const slot = group + lane;
          const bit = 1 << lane;
          if (laneRank[slot] !== rank) {
            laneRank[slot] = rank;
          } else if (laneOpened[slot] || !opened) {
            continue;
          } else {
            rowLaneMask[laneOwner[slot]] &= ~bit;
          }
          laneOwner[slot] = j;
          laneOpened[slot] = opened ? 1 : 0;
          rowLaneMask[j] |= bit;
        }
      }
    }
  }

  private mergeAirRows(table: JudgeRangeTable, start: number, end: number, count: number): number {
    let left = -1;
    let edge = 0;
    for (let i = start; i < end; i++) {
      const row = this.airOrder[i];
      if (!isAir(table.kind[row]) || !this.rowVisible[row]) continue;
      if (left >= 0 && table.targetMs[left] === table.targetMs[row] && table.lane[row] <= edge &&
          this.compareAirWindows(table, left, row) === 0) {
        edge = Math.max(edge, table.lane[row] + table.width[row]);
      } else {
        if (left >= 0) this.airRight[left] = edge;
        left = row;
        edge = table.lane[row] + table.width[row];
        this.rows[count++] = row;
      }
    }
    if (left >= 0) this.airRight[left] = edge;
    return count;
  }

  private compareAirWindows(table: JudgeRangeTable, a: number, b: number): number {
    const tickA = table.tickIndex[a];
    const tickB = table.tickIndex[b];
    const order = table.kind[a] - table.kind[b] || this.tickTimelines[tickA] - this.tickTimelines[tickB] ||
      this.tickHeights[tickA] - this.tickHeights[tickB] ||
      (table.kind[a] === JudgeRangeKind.AIR_CRUSH ? this.tickVisualMs[tickA] - this.tickVisualMs[tickB] : 0);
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

  private isJudged(state: RenderFrameState, tickId: number): boolean {
    const events = state.recentJudges;
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];
      if (event.tickId === tickId && event.frame <= state.curFrame) return true;
    }
    return false;
  }

  private pushBand(x0: number, x1: number, y: number, color: number, a: number, b: number,
    rate: number, speed: number, zMin: number, part: number, alpha: number,
    sides: number, shiftZ: number, aEdge: number, bEdge: number): void {
    const za = Math.fround(calcPosZ(a, speed, rate) + shiftZ);
    const zb = Math.fround(calcPosZ(b, speed, rate) + shiftZ);
    const reversed = za > zb;
    const z0 = Math.min(za, zb);
    const z1 = Math.max(za, zb);
    this.rangeMinZ = Math.min(this.rangeMinZ, z0);
    this.rangeMaxZ = Math.max(this.rangeMaxZ, z1);
    const low = Math.max(zMin, z0);
    const high = Math.min(SPACE.RIBBON_CLIP_Z_MAX, z1);
    if (low >= high) return;
    const start = low === z0 ? (reversed ? bEdge : aEdge) : 0;
    const end = high === z1 ? (reversed ? aEdge : bEdge) : 0;
    const edges = sides | start |
      (end === JudgeBandEdge.START_CAP ? JudgeBandEdge.END_CAP : end ? JudgeBandEdge.END : 0);
    this.writeBand(x0, x1, y, color, low, high, part, alpha, edges);
  }

  private bandOffset(part: number, index: number): number {
    return (part === JudgeBandPart.GROUND ? index : MAX_BANDS - 1 - index) * JUDGE_BAND_FLOATS;
  }

  private writeBand(x0: number, x1: number, y: number, color: number, low: number, high: number,
    part: number, alpha: number, edges: number): void {
    const index = this.partCounts[part]++;
    const at = this.bandOffset(part, index);
    const data = this.data;
    data[at] = x0;
    data[at + 1] = x1;
    data[at + 2] = low;
    data[at + 3] = high;
    data[at + 4] = y;
    data[at + 5] = color;
    data[at + 6] = part;
    data[at + 7] = alpha;
    data[at + 8] = edges;
    this.writeClip(at, data[at], data[at + 1], data[at + 2], data[at + 3]);
    this.count++;
    this.clipBehind(part, index, at);
    for (let i = index; i < this.partCounts[part]; i++) {
      this.includeInOcclusionBox(part, i, this.bandOffset(part, i));
    }
  }

  private includeInOcclusionBox(part: number, index: number, at: number): void {
    const { bucket, bucketFirst, bucketLast, blockSize, blockFirst, blockLast, blockNext, bandNext, data } = this;
    const boxes = this.occlusionBoxes;
    let block = bucketLast[bucket];
    const x0 = data[at + 9], x1 = data[at + 10], z0 = data[at + 11], z1 = data[at + 12];
    if (bucketFirst[bucket] < 0 || blockSize[block] === OCCLUSION_BLOCK_SIZE) {
      const next = this.usedBlocks++;
      if (bucketFirst[bucket] < 0) bucketFirst[bucket] = next;
      else blockNext[block] = next;
      block = bucketLast[bucket] = next;
      blockFirst[block] = index;
      blockSize[block] = 0;
      blockNext[block] = -1;
      const box = block * OCCLUSION_BOX_FLOATS;
      boxes[box] = x0;
      boxes[box + 1] = x1;
      boxes[box + 2] = z0;
      boxes[box + 3] = z1;
    } else {
      bandNext[this.bandOffset(part, blockLast[block]) / JUDGE_BAND_FLOATS] = index;
      const box = block * OCCLUSION_BOX_FLOATS;
      boxes[box] = Math.min(boxes[box], x0);
      boxes[box + 1] = Math.max(boxes[box + 1], x1);
      boxes[box + 2] = Math.min(boxes[box + 2], z0);
      boxes[box + 3] = Math.max(boxes[box + 3], z1);
    }
    blockLast[block] = index;
    blockSize[block]++;
    bandNext[at / JUDGE_BAND_FLOATS] = -1;
  }

  private clipBehind(part: number, first: number, source: number): void {
    const { data, partCounts, occlusionEnd, blockFirst, blockNext, bandNext, occlusionBoxes: boxes } = this;
    const sx0 = data[source], sx1 = data[source + 1], sz0 = data[source + 2], sz1 = data[source + 3];
    const collapsed = sz0 === sz1;
    // Exact-height buckets avoid scanning other bars while keeping occluders in paint order.
    for (let block = this.bucketFirst[this.bucket]; block >= 0 && blockFirst[block] < occlusionEnd &&
        partCounts[part] > first; block = blockNext[block]) {
      const box = block * OCCLUSION_BOX_FLOATS;
      if (sx1 <= boxes[box] || sx0 >= boxes[box + 1] || sz1 < boxes[box + 2] || sz0 > boxes[box + 3]) continue;
      for (let i = blockFirst[block]; i >= 0 && i < occlusionEnd && partCounts[part] > first;) {
        const front = this.bandOffset(part, i);
        i = bandNext[front / JUDGE_BAND_FLOATS];
        const fx0 = data[front + 9], fx1 = data[front + 10], fz0 = data[front + 11], fz1 = data[front + 12];
        if (sx1 <= fx0 || sx0 >= fx1 || (collapsed ? sz0 !== fz0 || fz0 !== fz1 : sz1 <= fz0 || sz0 >= fz1)) continue;
        if (sx0 >= fx0 && sx1 <= fx1 && sz0 >= fz0 && sz1 <= fz1) {
          this.count -= partCounts[part] - first;
          partCounts[part] = first;
          return;
        }
        for (let j = partCounts[part] - 1; j >= first; j--) {
          const at = this.bandOffset(part, j);
          const x0 = data[at + 9], x1 = data[at + 10], z0 = data[at + 11], z1 = data[at + 12];
          const left = Math.max(x0, fx0), right = Math.min(x1, fx1);
          const far = Math.max(z0, fz0), near = Math.min(z1, fz1);
          if (left >= right || (!collapsed && far >= near)) continue;
          const last = this.bandOffset(part, --partCounts[part]);
          if (at !== last) data.copyWithin(at, last, last + JUDGE_BAND_FLOATS);
          this.count--;
          this.appendClip(part, at, x0, left, z0, z1, collapsed);
          this.appendClip(part, at, right, x1, z0, z1, collapsed);
          if (!collapsed) {
            this.appendClip(part, at, left, right, z0, far, false);
            this.appendClip(part, at, left, right, near, z1, false);
          }
        }
      }
    }
  }

  private appendClip(part: number, source: number, x0: number, x1: number, z0: number, z1: number,
    collapsed: boolean): void {
    if (x0 >= x1 || (!collapsed && z0 >= z1) || this.count >= MAX_BANDS) return;
    const at = this.bandOffset(part, this.partCounts[part]++);
    this.count++;
    if (at !== source) this.data.copyWithin(at, source, source + 9);
    this.writeClip(at, x0, x1, z0, z1);
  }

  private writeClip(at: number, x0: number, x1: number, z0: number, z1: number): void {
    this.data[at + 9] = x0;
    this.data[at + 10] = x1;
    this.data[at + 11] = z0;
    this.data[at + 12] = z1;
  }
}
