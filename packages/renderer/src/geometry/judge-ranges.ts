import {
  JUDGE_RANGE_BOUNDS, JUDGE_RANGE_STRENGTH, JUDGE_RANGE_TINTS, JudgeRangeKind, MS_PER_FRAME, SPACE,
  calcPosXEdge, calcPosZ, getDcmMultiplier, getEffectiveDeltaFrame, getPlayFrame,
  type ChartData, type JudgeRangeTable, type JudgeTick, type NoteData,
} from '@muniplay/core';
import { STANDARD_AIR_WORLD_Y, airHeightToWorldYBar } from '../math.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';

export const DEFAULT_JUDGE_RANGE_CONFIG: JudgeRangeConfig = Object.freeze({
  enabled: false, ground: true, flick: true, air: true, mine: true, opacity: 0.55,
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

export const BAND_TINTS = [
  JUDGE_RANGE_TINTS.ground, JUDGE_RANGE_TINTS.air, JUDGE_RANGE_TINTS.mine,
] as const;
const BandTint = { GROUND: 0, AIR: 1, MINE: 2 } as const;
export const JUDGE_BAND_FLOATS = 8;
export const JudgeBandPart = { FILL: 0, EDGE: 1, CENTRE: 2, SIDES: 3 } as const;
export const EDGE_WIDTH = 1.6;
export const CENTRE_WIDTH = 1.5;
export const SIDE_WIDTH = 1.15;
export const CORNER_HEIGHT_FRACTION = 0.25;
export const MAX_CORNER_LENGTH = 14;
const MAX_BANDS = 16384;
const BANDS_OUTSIDE_IN = [1, 7, 2, 6, 3, 5, 4];
const { heaven, critical, justice, attack } = JUDGE_RANGE_STRENGTH;
const BAND_STRENGTH = [0, attack, justice, critical, heaven, critical, justice, attack];
const EDGE_STRENGTH = [1, 0.75, 0.60] as const;
const AIR_CENTRE_STRENGTH = 0.82;
const AIR_SIDE_STRENGTH = 0.72;
const AIR_FILL_SCALE = 0.30;
const MINE_FILL_STRENGTH = 0.51;
const FULL_RANGE_MS = 180;
const FADE_END_MS = 700;
const DENSE_GAP_MS = 65;
const DENSE_RELEASE_MS = 45;
const DENSE_DIMMING = 0.78;

function smoothUnit(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function isAir(kind: number): boolean {
  return kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;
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
  private readonly earlierEnds = new Float64Array(2 * SPACE.LANE_COUNT);
  private readonly simultaneousEnds = new Float64Array(2 * SPACE.LANE_COUNT);
  private rowVisibility = new Float32Array(0);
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

  configure(chart: ChartData | null, table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.config = config;
    if (chart !== this.chart) {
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
    if (table !== this.table) {
      this.table = table;
      this.rowVisibility = new Float32Array(table?.count ?? 0);
      this.fastMs = this.lateMs = this.minCentreShift = 0;
      if (table) {
        for (let i = 0; i < table.count; i++) {
          this.fastMs = Math.min(this.fastMs, table.bounds[i * JUDGE_RANGE_BOUNDS]);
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
    const end = upperBound(table.targetMs, Math.min(
      visualMs + reach + this.lostMs - this.fastMs + 1, playMs + FADE_END_MS - minCentreShift,
    ));
    const start = upperBound(table.targetMs, playMs - this.lateMs);
    if (start >= end) return;
    this.updateVisibility(chart, table, state, start, end, playMs, centreOffset);
    const clear = 1 - config.opacity;
    const edgeOpacity = 1 - clear * clear;
    const centreOpacity = 1 - clear * clear * clear;
    for (let i = end - 1; i >= start && this.count < this.strokeStart; i--) {
      const visibility = this.rowVisibility[i];
      if (visibility <= 0) continue;
      const kind = table.kind[i];
      const air = isAir(kind);
      const mine = kind === JudgeRangeKind.MINE;
      const tint = air ? BandTint.AIR : mine ? BandTint.MINE : BandTint.GROUND;
      const tickIndex = table.tickIndex[i];
      const target = table.targetMs[i];
      const base = i * JUDGE_RANGE_BOUNDS;
      const tick = chart.judgeTicks[tickIndex];
      const tl = this.tickTimelines[tickIndex];
      const note = chart.notes[table.noteId[i]];
      const y = !air ? 0.015 : tick.category === 'AIR_ACTION' && note.airType === 5
        ? STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET
        : tick.category === 'AIR' && note.airType !== 8 ? STANDARD_AIR_WORLD_Y
          : Math.max(1, airHeightToWorldYBar(tick.height));
      const inset = Math.min(air ? 0.45 : 0.28, table.width[i] * SPACE.LANE_WIDTH * 0.15);
      const x0 = calcPosXEdge(table.lane[i]) + inset;
      const x1 = calcPosXEdge(table.lane[i] + table.width[i]) - inset;
      if (x1 <= x0) continue;

      const startMs = target + table.bounds[base];
      const endMs = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
      const startZ = this.projectZ(chart, tl, visualFrame, visualMs, startMs, speed, useDcm);
      const endZ = this.projectZ(chart, tl, visualFrame, visualMs, endMs, speed, useDcm);
      const edgeAlpha = visibility * edgeOpacity * EDGE_STRENGTH[tint];
      const centre = centreAt(table, i, centreOffset);
      if (!mine && centre >= startMs && centre <= endMs) {
        const centreZ = this.projectZ(chart, tl, visualFrame, visualMs, centre, speed, useDcm);
        const centreAlpha = visibility * centreOpacity * (air ? AIR_CENTRE_STRENGTH : 1);
        this.pushStroke(x0, x1, y, tint, centreZ, centreZ, zMin, JudgeBandPart.CENTRE, centreAlpha);
      }
      this.pushStroke(x0, x1, y, tint, startZ, air ? startZ : endZ, zMin, JudgeBandPart.EDGE, edgeAlpha);
      if (endZ !== startZ) {
        this.pushStroke(x0, x1, y, tint, endZ, air ? endZ : startZ, zMin, JudgeBandPart.EDGE, edgeAlpha);
      }

      const cuts = this.timelines.get(tl);
      const bandCount = air ? 2 : mine ? 1 : BANDS_OUTSIDE_IN.length;
      const fillOpacity = visibility * config.opacity;
      for (let b = 0; b < bandCount; b++) {
        const sides = air && b === 1;
        const wholeWindow = mine || sides;
        const part = sides ? JudgeBandPart.SIDES : JudgeBandPart.FILL;
        const band = air ? 4 : BANDS_OUTSIDE_IN[b];
        let from = wholeWindow ? startMs : target + table.bounds[base + band];
        const to = wholeWindow ? endMs : target + table.bounds[base + band + 1];
        if (from >= to) continue;
        const strength = mine ? MINE_FILL_STRENGTH : BAND_STRENGTH[band] * (air ? AIR_FILL_SCALE : 1);
        const bandAlpha = sides ? edgeAlpha * AIR_SIDE_STRENGTH : fillOpacity * strength;
        let cut = cuts ? upperBound(cuts, Math.max(from, visualMs)) : 0;
        let df = getEffectiveDeltaFrame(chart, tl, visualMs, from);
        // Map each linear piece separately so a reversal draws its turn, not a quad across it.
        while (from < to && this.count < this.strokeStart) {
          const knot = cuts?.[cut] ?? Infinity;
          const next = from < visualMs ? Math.min(visualMs, to) : Math.min(knot, to);
          if (next === knot) cut++;
          const nextDf = getEffectiveDeltaFrame(chart, tl, visualMs, next);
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
              this.push(x0, x1, y, tint, a, stop, rate, speed, zMin, part, bandAlpha);
              a = stop;
            } while (a < high && this.count < this.strokeStart);
          } else {
            this.push(x0, x1, y, tint, low, high, 1, speed, zMin, part, bandAlpha);
          }
          df = nextDf;
          from = next;
        }
      }
    }
    // Keep strokes above every fill in the same instance stream.
    this.data.copyWithin(this.count * JUDGE_BAND_FLOATS, this.strokeStart * JUDGE_BAND_FLOATS);
    this.count += MAX_BANDS - this.strokeStart;
  }

  private updateVisibility(chart: ChartData, table: JudgeRangeTable, state: RenderFrameState,
    start: number, end: number, playMs: number, centreOffset: number): void {
    const { config, earlierEnds, simultaneousEnds, rowVisibility } = this;
    const pending = state.judgeRangeState;
    earlierEnds.fill(-Infinity);
    simultaneousEnds.fill(-Infinity);
    let group = -Infinity;
    // Read priorities in time order, leaving the draw order far to near.
    for (let i = start; i < end; i++) {
      rowVisibility[i] = 0;
      const kind = table.kind[i];
      const air = isAir(kind);
      if (!(air ? config.air : kind === JudgeRangeKind.GROUND ? config.ground
        : kind === JudgeRangeKind.FLICK ? config.flick : config.mine)) continue;
      const target = table.targetMs[i];
      const base = i * JUDGE_RANGE_BOUNDS;
      const endMs = target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1];
      if (endMs <= playMs) continue;
      const fade = smoothUnit((FADE_END_MS - (centreAt(table, i, centreOffset) - playMs)) / (FADE_END_MS - FULL_RANGE_MS));
      if (fade <= 0) continue;
      const tickIndex = table.tickIndex[i];
      if (pending ? !pending.isJudgeRangePending(tickIndex) : this.wasJudged(state, chart.judgeTicks[tickIndex].id)) continue;
      if (target !== group) {
        for (let lane = 0; lane < earlierEnds.length; lane++) {
          earlierEnds[lane] = Math.max(earlierEnds[lane], simultaneousEnds[lane]);
        }
        simultaneousEnds.fill(-Infinity);
        group = target;
      }
      const lane = table.lane[i];
      const layer = air ? SPACE.LANE_COUNT : 0;
      const first = Math.max(0, Math.floor(lane));
      const limit = Math.min(SPACE.LANE_COUNT, Math.ceil(lane + table.width[i]));
      let prevEnd = -Infinity;
      for (let l = first + layer; l < limit + layer; l++) {
        prevEnd = Math.max(prevEnd, earlierEnds[l]);
        simultaneousEnds[l] = Math.max(simultaneousEnds[l], endMs);
      }
      const gap = target + table.bounds[base] - prevEnd;
      const crowding = (1 - smoothUnit(gap / DENSE_GAP_MS)) * smoothUnit((prevEnd - playMs) / DENSE_RELEASE_MS);
      rowVisibility[i] = fade * (1 - DENSE_DIMMING * crowding);
    }
  }

  private projectZ(chart: ChartData, tl: number, frame: number, now: number, ms: number, speed: number, dcm: boolean): number {
    const delta = getEffectiveDeltaFrame(chart, tl, now, ms);
    return calcPosZ(delta, speed, getDcmMultiplier(chart, frame, delta, dcm, dcm));
  }

  private wasJudged(state: RenderFrameState, tickId: number): boolean {
    const events = state.recentJudges;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].tickId === tickId) return true;
    }
    return false;
  }

  private push(x0: number, x1: number, y: number, tint: number, a: number, b: number,
    rate: number, speed: number, zMin: number, part: number, alpha: number): void {
    const za = calcPosZ(a, speed, rate);
    const zb = calcPosZ(b, speed, rate);
    const z0 = Math.min(za, zb);
    const z1 = Math.max(za, zb);
    const low = Math.max(zMin, z0);
    const high = Math.min(SPACE.RIBBON_CLIP_Z_MAX, z1);
    if (low >= high) return;
    const index = part === JudgeBandPart.FILL ? this.count++ : --this.strokeStart;
    this.write(index, x0, x1, y, tint, low, high, part, alpha);
  }

  private pushStroke(x0: number, x1: number, y: number, tint: number, z: number, reference: number,
    zMin: number, part: number, alpha: number): void {
    if (this.count >= this.strokeStart || z < zMin || z > SPACE.RIBBON_CLIP_Z_MAX) return;
    this.write(--this.strokeStart, x0, x1, y, tint, z, reference, part, alpha);
  }

  private write(index: number, x0: number, x1: number, y: number, tint: number,
    z0: number, z1: number, part: number, alpha: number): void {
    const at = index * JUDGE_BAND_FLOATS;
    this.data[at] = x0;
    this.data[at + 1] = x1;
    this.data[at + 2] = z0;
    this.data[at + 3] = z1;
    this.data[at + 4] = y;
    this.data[at + 5] = tint;
    this.data[at + 6] = part;
    this.data[at + 7] = alpha;
  }
}
