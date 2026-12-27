import {
  JUDGE_RANGE_BOUNDS, JUDGE_RANGE_COLORS, JudgeRangeKind, MS_PER_FRAME, SPACE,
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

export const BAND_COLORS = [
  JUDGE_RANGE_COLORS.miss, JUDGE_RANGE_COLORS.attack, JUDGE_RANGE_COLORS.justice,
  JUDGE_RANGE_COLORS.critical, JUDGE_RANGE_COLORS.heaven,
] as const;
export const BAND_ALPHA = [0.81, 0.87, 0.94, 1, 1.16] as const;
export const AIR_FILL_FACTOR = 0.08;
export const JUDGE_BAND_FLOATS = 7;
export const JudgeBandPart = { FILL: 0, EDGE: 1, CENTRE: 2 } as const;
export const EDGE_WIDTH = 1.25;
export const CENTRE_WIDTH = 1.5;
const MAX_BANDS = 16384;
const BANDS_OUTSIDE_IN = [0, 8, 1, 7, 2, 6, 3, 5, 4];
const BAND_GRADES = [0, 1, 2, 3, 4, 3, 2, 1, 0];

export function judgeRangeInk(opacity: number, centre: boolean): number {
  const clear = 1 - opacity;
  return 1 - clear * clear * (centre ? clear : 1);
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
  private readonly edgeZ = new Float32Array(JUDGE_RANGE_BOUNDS);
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
      this.fastMs = this.lateMs = 0;
      if (table) {
        for (let i = 0; i < table.count; i++) {
          this.fastMs = Math.min(this.fastMs, table.bounds[i * JUDGE_RANGE_BOUNDS]);
          this.lateMs = Math.max(this.lateMs, table.bounds[(i + 1) * JUDGE_RANGE_BOUNDS - 1]);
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
    const useDcm = opts.applyOffsetA && opts.applyDcm;
    const reach = (SPACE.Z_JUDGE - SPACE.VISIBILITY_Z_MIN) * MS_PER_FRAME /
      (SPACE.SCROLL_BASE_FACTOR * speed * (useDcm ? this.minDcm : 1));
    const end = upperBound(table.targetMs, visualMs + reach + this.lostMs - this.fastMs + 1);
    const start = upperBound(table.targetMs, playMs - this.lateMs);
    const pending = state.judgeRangeState;
    for (let i = end - 1; i >= start && this.count < this.strokeStart; i--) {
      const kind = table.kind[i];
      const air = kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;
      if (!(air ? config.air : kind === JudgeRangeKind.GROUND ? config.ground
        : kind === JudgeRangeKind.FLICK ? config.flick : config.mine)) continue;
      const tickIndex = table.tickIndex[i];
      const target = table.targetMs[i];
      const base = i * JUDGE_RANGE_BOUNDS;
      if (target + table.bounds[base + JUDGE_RANGE_BOUNDS - 1] <= playMs) continue;
      const tick = chart.judgeTicks[tickIndex];
      if (pending ? !pending.isJudgeRangePending(tickIndex) : this.wasJudged(state, tick.id)) continue;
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

      const centre = table.centreMs?.[i] ?? target + opts.offsetB * MS_PER_FRAME;
      const centreZ = this.projectZ(chart, tl, visualFrame, visualMs, centre, speed, useDcm);
      this.pushStroke(x0, x1, y, 4, centreZ, centreZ, zMin, JudgeBandPart.CENTRE);
      for (let k = 0; k < JUDGE_RANGE_BOUNDS; k++) {
        this.edgeZ[k] = this.projectZ(chart, tl, visualFrame, visualMs, target + table.bounds[base + k], speed, useDcm);
      }
      for (let k = 0; k < JUDGE_RANGE_BOUNDS && this.count < this.strokeStart;) {
        let last = k;
        while (last < JUDGE_RANGE_BOUNDS - 1 && table.bounds[base + last + 1] === table.bounds[base + k]) last++;
        const grade = Math.max(BAND_GRADES[k - 1] ?? -1, BAND_GRADES[last] ?? -1);
        const z = this.edgeZ[k];
        const gap = Math.min(
          Math.abs(z - centreZ), Math.abs(z - (this.edgeZ[k - 1] ?? Infinity)),
          Math.abs(z - (this.edgeZ[last + 1] ?? Infinity)),
        );
        if (grade >= 0 && gap > 0) this.pushStroke(x0, x1, y, grade, z, z - gap, zMin, JudgeBandPart.EDGE);
        k = last + 1;
      }

      const cuts = this.timelines.get(tl);
      for (let b = 0; b < BANDS_OUTSIDE_IN.length; b++) {
        const band = BANDS_OUTSIDE_IN[b];
        let from = target + table.bounds[base + band];
        const to = target + table.bounds[base + band + 1];
        if (from >= to) continue;
        const grade = BAND_GRADES[band];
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
              this.push(x0, x1, y, grade, a, stop, rate, speed, zMin);
              a = stop;
            } while (a < high && this.count < this.strokeStart);
          } else {
            this.push(x0, x1, y, grade, low, high, 1, speed, zMin);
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

  private push(x0: number, x1: number, y: number, grade: number, a: number, b: number,
    rate: number, speed: number, zMin: number): void {
    const za = calcPosZ(a, speed, rate);
    const zb = calcPosZ(b, speed, rate);
    const z0 = Math.min(za, zb);
    const z1 = Math.max(za, zb);
    const low = Math.max(zMin, z0);
    const high = Math.min(SPACE.RIBBON_CLIP_Z_MAX, z1);
    if (low >= high) return;
    this.write(this.count++, x0, x1, y, grade, low, high, JudgeBandPart.FILL);
  }

  private pushStroke(x0: number, x1: number, y: number, grade: number, z: number, reference: number, zMin: number, part: number): void {
    if (z < zMin || z > SPACE.RIBBON_CLIP_Z_MAX) return;
    this.write(--this.strokeStart, x0, x1, y, grade, z, reference, part);
  }

  private write(index: number, x0: number, x1: number, y: number, grade: number, z0: number, z1: number, part: number): void {
    const at = index * JUDGE_BAND_FLOATS;
    this.data[at] = x0;
    this.data[at + 1] = x1;
    this.data[at + 2] = z0;
    this.data[at + 3] = z1;
    this.data[at + 4] = y;
    this.data[at + 5] = grade;
    this.data[at + 6] = part;
  }
}
