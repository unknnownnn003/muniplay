import { MS_PER_FRAME, SPACE } from './constants.js';
import type {
  AirSlideNode,
  ChartData,
  SlideNode,
  SoflanInterval,
  SoflanPrefixTable,
} from './types.js';

/**
 * Builds an O(log K) prefix-integral table for piecewise-constant speed intervals
 * matching arcade runtime `integrateSoflan` semantics identically,
 * including exact additive behavior if two intervals overlap.
 */
export function buildSoflanPrefixTable(
  timelineId: number,
  intervals: readonly SoflanInterval[],
): SoflanPrefixTable {
  // Filter valid positive-duration intervals with non-trivial deltaRate
  const events: Array<{ t: number; delta: number }> = [];
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i];
    if (iv.endMs <= iv.startMs) continue;
    const dr = iv.speedRate - 1.0;
    if (dr === 0) continue;
    events.push({ t: iv.startMs, delta: dr });
    events.push({ t: iv.endMs, delta: -dr });
  }

  if (events.length === 0) {
    return {
      timelineId,
      count: 0,
      startMs: new Float64Array(0),
      endMs: new Float64Array(0),
      deltaRate: new Float64Array(0),
      prefix: new Float64Array(1),
    };
  }

  events.sort((a, b) => a.t - b.t);

  // Sweep-line partition into disjoint elementary segments
  const segStart: number[] = [];
  const segEnd: number[] = [];
  const segDelta: number[] = [];

  let activeDelta = 0;
  let i = 0;
  while (i < events.length) {
    const t = events[i].t;
    while (i < events.length && events[i].t === t) {
      activeDelta += events[i].delta;
      i++;
    }
    if (i < events.length) {
      const nextT = events[i].t;
      if (nextT > t && Math.abs(activeDelta) > 1e-12) {
        segStart.push(t);
        segEnd.push(nextT);
        segDelta.push(activeDelta);
      }
    }
  }

  const count = segStart.length;
  const startMs = new Float64Array(count);
  const endMs = new Float64Array(count);
  const deltaRate = new Float64Array(count);
  const prefix = new Float64Array(count + 1);

  let acc = 0;
  for (let k = 0; k < count; k++) {
    startMs[k] = segStart[k];
    endMs[k] = segEnd[k];
    deltaRate[k] = segDelta[k];
    prefix[k] = acc;
    acc += (segEnd[k] - segStart[k]) * segDelta[k];
  }
  prefix[count] = acc;

  return { timelineId, count, startMs, endMs, deltaRate, prefix };
}

/**
 * Evaluates cumulative speed-offset integral F(t) = integral_{-inf}^{t} (speedRate(u) - 1) du
 * in O(log K) with zero heap allocations.
 */
export function evalSoflanPrefix(table: SoflanPrefixTable, t: number): number {
  const n = table.count;
  if (n === 0) return 0;

  const starts = table.startMs;
  if (t <= starts[0]) return 0;

  const ends = table.endMs;
  if (t >= ends[n - 1]) return table.prefix[n];

  // Binary search: largest index lo such that starts[lo] <= t
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid] <= t) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  if (t >= ends[lo]) {
    return table.prefix[lo + 1];
  }
  return table.prefix[lo] + (t - starts[lo]) * table.deltaRate[lo];
}

/**
 * Exact O(log K) equivalent of arcade runtime `integrateSoflan`:
 * Returns effective note timestamp `effNoteMs` (or equivalently `curMs + effDeltaMs`).
 * - When `curMs <= noteMs`: `noteMs + sum overlap([curMs, noteMs], iv) * (rate - 1)`
 * - When `curMs > noteMs && allowPast`: `noteMs - sum overlap([noteMs, curMs], iv) * (rate - 1)`
 * - When `curMs > noteMs && !allowPast`: `noteMs` (unmodified past delta `noteMs - curMs`)
 */
export function integrateSoflan(
  table: SoflanPrefixTable | undefined,
  curMs: number,
  noteMs: number,
  allowPast = false,
): number {
  if (!table || table.count === 0) return noteMs;
  if (curMs > noteMs && !allowPast) return noteMs;
  return noteMs + (evalSoflanPrefix(table, noteMs) - evalSoflanPrefix(table, curMs));
}

/**
 * Computes effective delta frames `(effNoteMs - curMs) / MS_PER_FRAME` for a given timelineId.
 * Zero heap allocations, O(log K).
 */
export function getEffectiveDeltaFrame(
  chart: ChartData,
  timelineId: number,
  curMs: number,
  noteMs: number,
  allowPast = false,
): number {
  const table = chart.soflanTimelines.get(timelineId);
  const effNoteMs = integrateSoflan(table, curMs, noteMs, allowPast);
  return (effNoteMs - curMs) / MS_PER_FRAME;
}

/**
 * Evaluates the DCM speed multiplier.
 * Matches SDHD verified rule: evaluated at `(curFrame + deltaFrame) * MS_PER_FRAME + 1.0`
 * ONLY when `applyOffset && applyDcm && deltaFrame > 0`, skipping intervals with `rate === 0`.
 */
export function getDcmMultiplier(
  chart: ChartData,
  curFrame: number,
  deltaFrame: number,
  applyOffset: boolean,
  applyDcm: boolean,
): number {
  if (!applyOffset || !applyDcm || deltaFrame <= 0) return 1.0;
  const dcms = chart.dcmIntervals;
  if (dcms.length === 0) return 1.0;

  const evalMs = (curFrame + deltaFrame) * MS_PER_FRAME + 1.0;
  let mult = 1.0;
  for (let i = 0; i < dcms.length; i++) {
    const d = dcms[i];
    if (d.rate === 0) continue;
    if (evalMs >= d.startMs && evalMs < d.endMs) {
      mult *= d.rate;
    }
  }
  return mult;
}

/**
 * Projects effective deltaFrame into 3D lane Z coordinate.
 * At `deltaFrame = 0`, returns `zJudge` (-65.0). Future notes (`deltaFrame > 0`) are at Z < -65.0.
 */
export function calcPosZ(
  deltaFrame: number,
  speedValue: number,
  dcmMultiplier = 1.0,
  zJudge: number = SPACE.Z_JUDGE,
): number {
  return zJudge - deltaFrame * speedValue * SPACE.SCROLL_BASE_FACTOR * dcmMultiplier;
}

/** Center X coordinate in 3D space for a note spanning [lane, lane + width]. */
export function calcPosXCenter(lane: number, width: number): number {
  return SPACE.FIELD_X_MIN + (lane + width * 0.5) * SPACE.LANE_WIDTH;
}

/** Left/right edge X coordinate in 3D space for a lane boundary (0..16). */
export function calcPosXEdge(lane: number): number {
  return SPACE.FIELD_X_MIN + lane * SPACE.LANE_WIDTH;
}

/** Y coordinate in 3D space for an air height unit. */
export function calcPosY(height: number): number {
  return height * SPACE.AIR_HEIGHT_UNIT;
}

/** Y coordinate in 3D space for an AirAction / AirCrush bar (+0.15 offset). */
export function calcPosYBar(height: number): number {
  return height * SPACE.AIR_HEIGHT_UNIT + SPACE.AIR_BAR_Y_OFFSET;
}

export interface SlideSample {
  lane: number;
  width: number;
}

export interface AirSlideSample {
  lane: number;
  width: number;
  height: number;
}

/**
 * Zero-allocation variant of `sampleSlideLaneWidth` that writes `[lane, width]` into `out`.
 */
export function sampleSlideLaneWidthInto(
  nodes: readonly SlideNode[],
  targetMs: number,
  out: SlideSample,
): void {
  const n = nodes.length;
  if (n === 0) {
    out.lane = 0;
    out.width = 1;
    return;
  }
  if (n === 1 || targetMs <= nodes[0].msec) {
    out.lane = nodes[0].lane;
    out.width = nodes[0].width;
    return;
  }
  const last = nodes[n - 1];
  if (targetMs >= last.msec) {
    out.lane = last.lane;
    out.width = last.width;
    return;
  }
  for (let i = 0; i < n - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (targetMs <= b.msec) {
      const span = b.msec - a.msec;
      const t = span > 0 ? (targetMs - a.msec) / span : 0;
      out.lane = a.lane + (b.lane - a.lane) * t;
      out.width = a.width + (b.width - a.width) * t;
      return;
    }
  }
  out.lane = last.lane;
  out.width = last.width;
}

/**
 * Linearly samples slide [lane, width] at `targetMs` across ordered `SlideNode[]`.
 * Zero-allocation output helper variant also available.
 */
export function sampleSlideLaneWidth(
  nodes: readonly SlideNode[],
  targetMs: number,
): SlideSample {
  const out: SlideSample = { lane: 0, width: 1 };
  sampleSlideLaneWidthInto(nodes, targetMs, out);
  return out;
}

/**
 * Zero-allocation variant of `sampleAirSlideState` that writes `[lane, width, height]` into `out`.
 */
export function sampleAirSlideStateInto(
  nodes: readonly AirSlideNode[],
  targetMs: number,
  out: AirSlideSample,
): void {
  const n = nodes.length;
  if (n === 0) {
    out.lane = 0;
    out.width = 1;
    out.height = 1;
    return;
  }
  if (n === 1 || targetMs <= nodes[0].msec) {
    out.lane = nodes[0].lane;
    out.width = nodes[0].width;
    out.height = nodes[0].height;
    return;
  }
  const last = nodes[n - 1];
  if (targetMs >= last.msec) {
    out.lane = last.lane;
    out.width = last.width;
    out.height = last.height;
    return;
  }
  for (let i = 0; i < n - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (targetMs <= b.msec) {
      const span = b.msec - a.msec;
      const t = span > 0 ? (targetMs - a.msec) / span : 0;
      out.lane = a.lane + (b.lane - a.lane) * t;
      out.width = a.width + (b.width - a.width) * t;
      out.height = a.height + (b.height - a.height) * t;
      return;
    }
  }
  out.lane = last.lane;
  out.width = last.width;
  out.height = last.height;
}

/**
 * Linearly samples AirSlide [lane, width, height] at `targetMs`.
 */
export function sampleAirSlideState(
  nodes: readonly AirSlideNode[],
  targetMs: number,
): AirSlideSample {
  const out: AirSlideSample = { lane: 0, width: 1, height: 1 };
  sampleAirSlideStateInto(nodes, targetMs, out);
  return out;
}
