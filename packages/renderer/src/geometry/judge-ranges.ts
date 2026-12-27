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
const BANDS_OUTSIDE_IN = [0, 8, 1, 7, 2, 6, 3, 5, 4];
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
  private occlusionEnd = 0;
  private rangeMinZ = Infinity;
  private rangeMaxZ = -Infinity;
  private readonly laneReleaseMs = new Float64Array(SPACE.LANE_COUNT);
  private readonly groupReleaseMs = new Float64Array(SPACE.LANE_COUNT);
  private readonly groupOwner = new Int32Array(SPACE.LANE_COUNT);
  private readonly groupOpen = new Uint8Array(SPACE.LANE_COUNT);
  private rowLaneMask = new Uint16Array(0);
  private rowVisibility = new Float32Array(0);
  private priorityFirst = new Uint8Array(0);
  private priorityEnd = new Uint8Array(0);
  private groundRows = new Int32Array(0);
  private groundDepth = new Float32Array(0);
  private airRows = new Int32Array(0);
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
      this.rowLaneMask = new Uint16Array(count);
      this.rowVisibility = new Float32Array(count);
      this.airRows = new Int32Array(count);
      this.groundRows = new Int32Array(count);
      this.groundDepth = new Float32Array(count);
      this.priorityFirst = new Uint8Array(count);
      this.priorityEnd = new Uint8Array(count);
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
          if (isAir(table.kind[i])) {
            this.airFastMs = Math.min(this.airFastMs, fast);
          } else if (chart) {
            const tick = chart.judgeTicks[table.tickIndex[i]];
            const centre = tick.lane + tick.width * 0.5;
            const half = Math.min(tick.width * 0.2, 1);
            const first = Math.max(0, Math.min(SPACE.LANE_COUNT - 1, Math.floor(centre - half)));
            this.priorityFirst[i] = first;
            this.priorityEnd[i] = Math.max(first + 1, Math.min(SPACE.LANE_COUNT, Math.ceil(centre + half)));
          }
          this.lateMs = Math.max(this.lateMs, table.bounds[(i + 1) * JUDGE_RANGE_BOUNDS - 1]);
          this.minCentreShift = Math.min(this.minCentreShift, centreAt(table, i, 0) - table.targetMs[i]);
        }
      }
    }
  }

  clearChart(): void {
    if (this.chart) this.configure(null, null, this.config);
  }

  collect(state: RenderFrameState, visualFrame: number, speed: number, zMin: number): void {
    this.count = 0;
    this.occlusionEnd = 0;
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
    this.updateGroundVisibility(chart, table, state, start, end, playMs, centreOffset);
    const rows = this.groundRows;
    const depths = this.groundDepth;
    let groundCount = 0;
    for (let i = start; i < end; i++) {
      const kind = table.kind[i];
      if (isAir(kind) || this.rowVisibility[i] <= 0 || (kind !== JudgeRangeKind.MINE && !this.rowLaneMask[i])) continue;
      const depth = this.projectZ(chart, this.tickTimelines[table.tickIndex[i]], visualFrame,
        visualMs, table.targetMs[i], speed, useDcm);
      let at = groundCount++;
      while (at > 0 && depth > depths[at - 1]) {
        rows[at] = rows[at - 1];
        depths[at] = depths[at - 1];
        at--;
      }
      rows[at] = i;
      depths[at] = depth;
    }
    let previousTick = -1;
    for (let j = 0; j < groundCount && this.count < MAX_BANDS; j++) {
      const i = rows[j];
      if (table.tickIndex[i] !== previousTick) {
        this.occlusionEnd = this.count;
        previousTick = table.tickIndex[i];
      }
      this.collectGroundRange(chart, table, i, visualFrame, visualMs, speed, zMin, useDcm);
    }
    this.occlusionEnd = 0;
    if (config.air) {
      this.collectAir(chart, table, state, start, end, playMs, centreOffset, visualFrame, visualMs, speed, zMin, useDcm);
    }
  }

  private collectGroundRange(chart: ChartData, table: JudgeRangeTable, row: number,
    visualFrame: number, visualMs: number, speed: number, zMin: number, useDcm: boolean): void {
    const opacity = this.rowVisibility[row] * this.config.opacity;
    if (table.kind[row] === JudgeRangeKind.MINE) {
      this.collectRange(chart, table, row, calcPosXEdge(table.lane[row]), calcPosXEdge(table.lane[row] + table.width[row]),
        -1, -1, GROUND_RANGE_Y, opacity, visualFrame, visualMs, speed, zMin, useDcm);
      return;
    }
    const { rowLaneMask, rowVisibility } = this;
    const mask = rowLaneMask[row];
    const tick = table.tickIndex[row];
    const before = row - 1;
    const after = row + 1;
    const end = this.endLane[row];
    for (let lane = this.firstLane[row]; lane < end && this.count < MAX_BANDS;) {
      const first = lane++;
      if (!(mask & (1 << first))) continue;
      while (lane < end && (mask & (1 << lane))) lane++;
      const left = first > 0 && table.tickIndex[before] === tick && rowVisibility[before] > 0 &&
        (rowLaneMask[before] & (1 << (first - 1))) ? before : -1;
      const right = table.tickIndex[after] === tick && rowVisibility[after] > 0 &&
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
    const tl = this.tickTimelines[table.tickIndex[i]];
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
    for (let b = 0; b < (mine ? 1 : BANDS_OUTSIDE_IN.length); b++) {
      const band = BANDS_OUTSIDE_IN[b];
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
            this.pushBand(x0, x1, y, color, a, stop, rate, speed, zMin, part, opacity, sides,
              a === df ? fromEdge : a === nextDf ? toEdge : 0,
              stop === nextDf ? toEdge : stop === df ? fromEdge : 0);
            a = stop;
          } while (a < high && this.count < MAX_BANDS);
        } else {
          this.pushBand(x0, x1, y, color, df, nextDf, 1, speed, zMin, part, opacity, sides, fromEdge, toEdge);
        }
        df = nextDf;
        from = next;
      }
    }
    const z = this.rangeMinZ;
    if (z === this.rangeMaxZ && z >= zMin && z <= SPACE.RIBBON_CLIP_Z_MAX && this.count < MAX_BANDS) {
      const color = mine ? MINE_COLOR : 4;
      const prev = (this.count - 1) * JUDGE_BAND_FLOATS;
      const data = this.data;
      if (prev >= this.occlusionEnd * JUDGE_BAND_FLOATS && data[prev + 8] === JudgeBandEdge.COLLAPSED &&
          data[prev + 10] === x0 && data[prev + 2] === z && data[prev + 4] === Math.fround(y) &&
          data[prev + 5] === color && data[prev + 6] === part && data[prev + 7] === Math.fround(opacity)) {
        data[prev + 1] = data[prev + 10] = x1;
      } else {
        this.writeBand(x0, x1, y, color, z, z, part, opacity, JudgeBandEdge.COLLAPSED);
      }
    }
  }

  private updateGroundVisibility(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, centreOffset: number): void {
    const { config, laneReleaseMs, groupReleaseMs, groupOwner, groupOpen, rowLaneMask, rowVisibility } = this;
    const pending = state.judgeRangeState;
    laneReleaseMs.fill(-Infinity);
    rowLaneMask.fill(0, start, end);
    rowVisibility.fill(0, start, end);
    for (let i = start; i < end;) {
      const rank = Math.trunc(judgeTargetFrame(table.targetMs[i]));
      groupReleaseMs.fill(-Infinity);
      groupOwner.fill(-1);
      do {
        const row = i++;
        const tickIndex = table.tickIndex[row];
        while (i < end && table.tickIndex[i] === tickIndex) i++;
        const kind = table.kind[row];
        if (isAir(kind) || !(kind === JudgeRangeKind.GROUND ? config.ground
          : kind === JudgeRangeKind.FLICK ? config.flick : config.mine)) continue;

        const target = table.targetMs[row];
        const flickTapFrame = kind === JudgeRangeKind.FLICK ? pending?.getJudgeRangeFlickTapFrame?.(tickIndex) : undefined;
        const isPending = pending?.isJudgeRangePending(tickIndex);
        const judgedMs = flickTapFrame !== undefined ? getPlayFrame(flickTapFrame, state.options) * MS_PER_FRAME
          : isPending === true ? -Infinity : this.judgedAt(state, chart.judgeTicks[tickIndex].id);
        const live = isPending !== false && judgedMs === -Infinity;
        const fade = smoothUnit((FADE_START_MS - (centreAt(table, row, centreOffset) - playMs)) /
          (FADE_START_MS - FULL_RANGE_MS));
        let centreRelease = -Infinity;
        for (let lane = this.priorityFirst[row]; lane < this.priorityEnd[row]; lane++) {
          centreRelease = Math.max(centreRelease, laneReleaseMs[lane]);
        }
        const visibility = fade * smoothUnit((playMs - centreRelease) / HANDOFF_MS);
        for (let j = row; j < i; j++) {
          const base = j * JUDGE_RANGE_BOUNDS;
          const open = target + table.bounds[base];
          const close = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
          if (open >= close) continue;
          const active = live && playMs < close;
          if (active) rowVisibility[j] = visibility;
          const opened = playMs >= open;
          const release = active ? Infinity : judgedMs !== -Infinity ? Math.min(close, judgedMs)
            : live ? close : -Infinity;
          for (let lane = this.firstLane[j]; lane < this.endLane[j]; lane++) {
            groupReleaseMs[lane] = Math.max(groupReleaseMs[lane], release);
            if (active && kind !== JudgeRangeKind.MINE && (groupOwner[lane] < 0 || (!groupOpen[lane] && opened))) {
              groupOwner[lane] = j;
              groupOpen[lane] = opened ? 1 : 0;
            }
          }
        }
      } while (i < end && Math.trunc(judgeTargetFrame(table.targetMs[i])) === rank);
      // Equal-rank notes are evaluated against the same history before sharing it with later notes.
      for (let lane = 0; lane < SPACE.LANE_COUNT; lane++) {
        laneReleaseMs[lane] = Math.max(laneReleaseMs[lane], groupReleaseMs[lane]);
        const row = groupOwner[lane];
        if (row >= 0) rowLaneMask[row] |= 1 << lane;
      }
    }
  }

  private selectAirRows(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, centreOffset: number): number {
    const rows = this.airRows;
    const pending = state.judgeRangeState;
    let lastRelease = -Infinity;
    let handoffAt = -Infinity;
    let selected = -1;
    let selectedEnd = -1;
    let deadline = Infinity;
    for (let i = start; i < end;) {
      const first = i;
      const target = table.targetMs[i];
      let pendingClose = Infinity;
      let openClose = Infinity;
      let openAt = Infinity;
      let targetRelease = -Infinity;
      let releasedDeadline = Infinity;
      do {
        const row = i++;
        if (!isAir(table.kind[row])) continue;
        const base = row * JUDGE_RANGE_BOUNDS;
        const open = target + table.bounds[base];
        const close = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
        if (open >= close) continue;
        const tick = table.tickIndex[row];
        const isPending = pending?.isJudgeRangePending(tick);
        const judgedMs = isPending === true ? -Infinity : this.judgedAt(state, chart.judgeTicks[tick].id);
        if (isPending !== false && judgedMs === -Infinity && playMs < close) {
          this.rowVisibility[row] = 1;
          pendingClose = Math.min(pendingClose, close);
          if (playMs >= open && (close < openClose || (close === openClose && open < openAt))) {
            openClose = close;
            openAt = open;
          }
        } else {
          // Autoplay seeks clear the events but have a known resolution time.
          const resolved = judgedMs !== -Infinity ? judgedMs
            : isPending === false && state.snapshot.mode === 'autoplay' ? target + centreOffset
            : isPending !== false ? close : -Infinity;
          targetRelease = Math.max(targetRelease, Math.min(close, resolved));
          if (resolved >= open) releasedDeadline = Math.min(releasedDeadline, close);
        }
      } while (i < end && table.targetMs[i] === target);
      if (pendingClose === Infinity) {
        lastRelease = Math.max(lastRelease, targetRelease);
        if (releasedDeadline < deadline && selected >= 0) handoffAt = Math.max(handoffAt, targetRelease);
      } else if (selected < 0 || openClose < deadline) {
        // Only an open window with a strictly earlier deadline can preempt a pending group.
        handoffAt = selected < 0 ? lastRelease : Math.max(lastRelease, openAt);
        deadline = selected < 0 ? pendingClose : openClose;
        selected = first;
        selectedEnd = i;
      }
    }

    let count = 0;
    for (let row = selected; row >= 0 && row < selectedEnd; row++) {
      if (!isAir(table.kind[row]) || this.rowVisibility[row] === 0) continue;
      const target = table.targetMs[row];
      const base = row * JUDGE_RANGE_BOUNDS;
      const open = target + table.bounds[base];
      const close = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
      const handoff = Math.min(HANDOFF_MS, close - handoffAt);
      const visibility = smoothUnit((playMs - open + AIR_FADE_MS) / AIR_FADE_MS) *
        smoothUnit((playMs - handoffAt) / handoff);
      if (visibility <= 0) continue;
      this.rowVisibility[row] = visibility;
      let at = count++;
      while (at > 0) {
        const previous = rows[at - 1];
        const order = this.compareAirWindows(chart, table, previous, row);
        if (order < 0 || (order === 0 && table.lane[previous] <= table.lane[row])) break;
        rows[at] = previous;
        at--;
      }
      rows[at] = row;
    }
    return count;
  }

  private collectAir(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, centreOffset: number,
    visualFrame: number, visualMs: number, speed: number, zMin: number, useDcm: boolean): void {
    const count = this.selectAirRows(chart, table, state, start, end, playMs, centreOffset);
    const rows = this.airRows;
    for (let j = 0; j < count && this.count < MAX_BANDS;) {
      const left = rows[j++];
      let edge = table.lane[left] + table.width[left];
      let y = bandHeight(chart.judgeTicks[table.tickIndex[left]], chart.notes[table.noteId[left]]);
      while (j < count && table.lane[rows[j]] <= edge + 1e-5 &&
          this.compareAirWindows(chart, table, left, rows[j]) === 0) {
        const row = rows[j++];
        y = Math.min(y, bandHeight(chart.judgeTicks[table.tickIndex[row]], chart.notes[table.noteId[row]]));
        edge = Math.max(edge, table.lane[row] + table.width[row]);
      }
      this.collectRange(chart, table, left, calcPosXEdge(table.lane[left]), calcPosXEdge(edge),
        -1, -1, y, this.rowVisibility[left] * this.config.opacity, visualFrame, visualMs, speed, zMin, useDcm);
    }
  }

  private compareAirWindows(chart: ChartData, table: JudgeRangeTable, a: number, b: number): number {
    const tickA = table.tickIndex[a];
    const tickB = table.tickIndex[b];
    const kind = table.kind[a];
    // Stacked Crush lanes share one outline at the lowest member's height.
    const order = kind - table.kind[b] || this.tickTimelines[tickA] - this.tickTimelines[tickB] ||
      (kind === JudgeRangeKind.AIR_CRUSH ? 0 :
        bandHeight(chart.judgeTicks[tickA], chart.notes[table.noteId[a]]) -
        bandHeight(chart.judgeTicks[tickB], chart.notes[table.noteId[b]])) ||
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
    sides: number, aEdge: number, bEdge: number): void {
    const za = calcPosZ(a, speed, rate);
    const zb = calcPosZ(b, speed, rate);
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

  private writeBand(x0: number, x1: number, y: number, color: number, low: number, high: number,
    part: number, alpha: number, edges: number): void {
    const first = this.count * JUDGE_BAND_FLOATS;
    const data = this.data;
    data[first] = x0;
    data[first + 1] = x1;
    data[first + 2] = low;
    data[first + 3] = high;
    data[first + 4] = y;
    data[first + 5] = color;
    data[first + 6] = part;
    data[first + 7] = alpha;
    data[first + 8] = edges;
    this.writeClip(first, data[first], data[first + 1], data[first + 2], data[first + 3]);
    this.count++;
    this.clipBehind(first);
  }

  private clipBehind(first: number): void {
    // Subtract nearer ground coverage before blending either range with the stage.
    const data = this.data;
    for (let front = 0; front < this.occlusionEnd * JUDGE_BAND_FLOATS &&
        this.count * JUDGE_BAND_FLOATS > first; front += JUDGE_BAND_FLOATS) {
      for (let at = (this.count - 1) * JUDGE_BAND_FLOATS; at >= first; at -= JUDGE_BAND_FLOATS) {
        const x0 = data[at + 9], x1 = data[at + 10], z0 = data[at + 11], z1 = data[at + 12];
        const left = Math.max(x0, data[front + 9]);
        const right = Math.min(x1, data[front + 10]);
        const far = Math.max(z0, data[front + 11]);
        const near = Math.min(z1, data[front + 12]);
        if (left >= right || far >= near) continue;
        const last = (this.count - 1) * JUDGE_BAND_FLOATS;
        data.copyWithin(at, last, last + JUDGE_BAND_FLOATS);
        this.count--;
        this.appendClip(at, x0, left, z0, z1);
        this.appendClip(at, right, x1, z0, z1);
        this.appendClip(at, left, right, z0, far);
        this.appendClip(at, left, right, near, z1);
      }
    }
  }

  private appendClip(source: number, x0: number, x1: number, z0: number, z1: number): void {
    if (x0 >= x1 || z0 >= z1 || this.count >= MAX_BANDS) return;
    const at = this.count++ * JUDGE_BAND_FLOATS;
    this.data.copyWithin(at, source, source + 9);
    this.writeClip(at, x0, x1, z0, z1);
  }

  private writeClip(at: number, x0: number, x1: number, z0: number, z1: number): void {
    this.data[at + 9] = x0;
    this.data[at + 10] = x1;
    this.data[at + 11] = z0;
    this.data[at + 12] = z1;
  }
}
