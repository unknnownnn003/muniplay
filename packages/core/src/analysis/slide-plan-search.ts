import { JUDGE_TIMING_PRESETS, MS_PER_FRAME } from '../constants.js';
import { buildSlideContactAreas } from '../kinematics.js';
import { getPlayFrame, type PlayOptions } from '../options.js';
import { judgeTargetFrame, selectHeadWindow } from '../simulation/arbiter.js';
import { JudgeGrade, type ChartData, type JudgeTick, type NoteData } from '../types.js';
import type { SlideJudgeConstraints } from './slide-judge.js';
import { slideContactKeyMask, type SlideContactPoint, type SlideRoute, type SlideRows } from './slide-route.js';

export const SLIDE_SAMPLE_MS = MS_PER_FRAME / 2;
const f32 = Math.fround;

export interface Grip {
  readonly left: number;
  readonly right: number;
}

export interface SlideSearchTiming {
  readonly first: number;
  readonly end: number;
  readonly release: number;
  readonly starts: readonly number[];
  readonly headMask: number;
  readonly body: Float32Array;
  readonly area: Uint16Array;
  readonly trigger: Uint16Array;
  readonly grids: readonly Uint8Array[];
  readonly limit: number;
  readonly lower: number;
}

export function slideKeyMask(left: number, right: number): number {
  return slideContactKeyMask(left, right - left);
}

function intervalsOnGrid(intervals: Float32Array, frames: Float32Array): Uint16Array {
  const result = new Uint16Array(frames.length);
  for (let i = 0; i < intervals.length; i += 3) {
    let lo = 0;
    let hi = frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid] < intervals[i + 1]) lo = mid + 1;
      else hi = mid;
    }
    for (let j = lo; j < frames.length && frames[j] <= intervals[i + 2]; j++) result[j] |= intervals[i];
  }
  return result;
}

export function slidePlanTicks(chart: ChartData, note: NoteData): JudgeTick[] {
  const ticks = chart.judgeTicks;
  let lo = 0;
  let hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ticks[mid].resTick < note.resTick) lo = mid + 1;
    else hi = mid;
  }
  const result: JudgeTick[] = [];
  for (let i = lo; i < ticks.length && ticks[i].resTick <= note.endResTick; i++) {
    const tick = ticks[i];
    if (tick.noteId === note.id && (tick.category === 'SLIDE_HEAD' || tick.category === 'SLIDE_TICK')) result.push(tick);
  }
  return result;
}

export function slideSearchTiming(
  note: NoteData, ticks: readonly JudgeTick[], difficulty: number, options: PlayOptions,
  grade: JudgeGrade.JUSTICE | JudgeGrade.JUSTICE_HEAVEN = JudgeGrade.JUSTICE_HEAVEN,
): SlideSearchTiming {
  const preset = JUDGE_TIMING_PRESETS[options.judgePreset];
  const head = ticks[0];
  const window = selectHeadWindow(head, difficulty, preset)!;
  const justice = grade === JudgeGrade.JUSTICE;
  const offset = f32(options.offsetB);
  const mediaOffset = options.applyOffsetA ? f32(options.offsetA) : 0;
  const target = judgeTargetFrame(head.msec);
  const start = judgeTargetFrame(note.msec);
  const end = judgeTargetFrame(note.endMsec);
  const origin = f32(start + offset);
  const duration = f32(f32(end - start) + preset.KEEP.OFFSET);
  const first = Math.floor(2 * (origin + mediaOffset + Math.min(-14, window.FAST_MIS - 3))) & ~1;
  const deadlines = ticks.slice(1).map(tick => ({ frame: f32(judgeTargetFrame(tick.msec) + offset), scored: true }));
  for (const ms of note.disabledKeepMsec ?? []) deadlines.push({ frame: f32(judgeTargetFrame(ms) + offset), scored: false });
  deadlines.sort((a, b) => a.frame - b.frame || Number(a.scored) - Number(b.scored));
  const latest = Math.max(f32(target + offset + (justice ? window.LATE_JUS : window.LATE_JHV)), deadlines[deadlines.length - 1]?.frame ?? -Infinity);
  const size = Math.ceil(2 * (latest + mediaOffset)) - first + deadlines.length * 2 + 8;
  const frames = new Float32Array(size);
  const body = new Float32Array(size);
  const headEligible = new Uint8Array(size);
  const starts: number[] = [];
  const early = f32((justice ? window.FAST_JUS : window.FAST_JHV) + offset);
  const late = f32((justice ? window.LATE_JUS : window.LATE_JHV) + offset);
  for (let i = 0; i < size; i++) {
    const play = frames[i] = getPlayFrame((first + i) / 2, options);
    const relative = f32(play - origin);
    body[i] = relative < f32(window.FAST_MIS + offset + preset.KEEP.OFFSET) ? NaN : Math.min(relative, duration);
    const delta = f32(play - target);
    headEligible[i] = delta >= early && delta < late ? 1 : 0;
    if (headEligible[i] && headEligible[i - 1]) starts.push(i - 1);
  }
  const headCenter = f32(target + offset) * 2 + mediaOffset * 2 - first;
  if (!starts.length) starts.push(Math.round(headCenter - 0.5));
  starts.sort((a, b) => Math.abs(a + 0.5 - headCenter) - Math.abs(b + 0.5 - headCenter));
  let last = Math.max(Math.ceil(headCenter), ...starts) + 1;
  const grids = [1, 2, 2].map((stride, grid) => {
    const due = new Uint8Array(size);
    let checkpoint = 0;
    let lastScored = -1;
    for (let i = grid === 2 ? 1 : 0; i < size && checkpoint < deadlines.length; i += stride) {
      if (frames[i] < deadlines[checkpoint].frame) continue;
      if (deadlines[checkpoint++].scored) {
        due[i] = 2;
        lastScored = i;
      } else due[i] = 1;
    }
    due.fill(0, lastScored + 1);
    last = Math.max(last, lastScored);
    return due;
  });
  const area = intervalsOnGrid(buildSlideContactAreas(note.slideNodes!, preset, offset), frames);
  const trigger = intervalsOnGrid(buildSlideContactAreas(note.slideNodes!, preset, offset, true), frames);
  return {
    first, end: last, release: last + 2.25, starts,
    headMask: slideKeyMask(head.lane, head.lane + head.width), body, area, trigger, grids, limit: justice ? preset.KEEP.KEEP_JUS : preset.KEEP.KEEP_JHV, lower: preset.KEEP.OFFSET,
  };
}

export function sampleSlidePlanKeys(route: SlideRoute, ms: number): number {
  let mask = 0;
  for (const contact of route) {
    const points = contact.points;
    if (ms < points[0].ms || ms >= points[points.length - 1].ms) continue;
    let lo = 0;
    let hi = points.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (points[mid].ms <= ms) lo = mid;
      else hi = mid;
    }
    const a = points[lo];
    const b = points[hi];
    const p = a.toNext === 'slide' ? (ms - a.ms) / (b.ms - a.ms) : 0;
    mask |= slideKeyMask(a.lane + (b.lane - a.lane) * p, a.lane + a.width + (b.lane + b.width - a.lane - a.width) * p);
  }
  return mask;
}

export function passesSlideBody(timing: SlideSearchTiming, route: SlideRoute): boolean {
  return missedSlideCheckpoints(timing, route, 1) === 0;
}

export function missedSlideCheckpoints(
  timing: SlideSearchTiming, route: SlideRoute, stopAt = Infinity, support?: Uint16Array,
): number {
  const { area, trigger, body, grids, end, limit, lower, first } = timing;
  const masks = new Uint16Array(end + 1);
  for (const { points } of route) {
    const start = points[0].ms, release = points[points.length - 1].ms;
    let point = 0;
    for (let i = Math.max(0, Math.floor(start / SLIDE_SAMPLE_MS) - first); i <= end; i++) {
      const ms = (first + i) * SLIDE_SAMPLE_MS;
      if (ms < start) continue;
      if (ms >= release) break;
      while (points[point + 1].ms <= ms) point++;
      const a = points[point], b = points[point + 1];
      const p = a.toNext === 'slide' ? (ms - a.ms) / (b.ms - a.ms) : 0;
      masks[i] |= slideKeyMask(a.lane + (b.lane - a.lane) * p, a.lane + a.width + (b.lane + b.width - a.lane - a.width) * p);
    }
  }
  let missed = 0;
  for (let g = 0; g < grids.length; g++) {
    const stride = g ? 2 : 1;
    let armed = 0;
    let seen = false;
    let last = 0;
    let gap = 0;
    let peak = 0;
    for (let i = g === 2 ? 1 : 0; i <= end; i += stride) {
      armed = (armed | ~masks[i]) & trigger[i];
      if (!Number.isNaN(body[i])) {
        // Assume every held support key is armed until replay proves otherwise.
        if (((armed & masks[i]) | (support?.[i] ?? 0)) & area[i]) {
          seen = true;
          last = body[i];
        }
        gap = f32(body[i] - Math.max(lower, last));
        peak = Math.max(peak, gap);
      }
      if (grids[g][i]) {
        if (grids[g][i] === 2 && (!seen || peak > limit) && ++missed >= stopAt) return missed;
        peak = gap;
      }
    }
  }
  return missed;
}

function point(timing: SlideSearchTiming, index: number, left: number, width: number, toNext: SlideContactPoint['toNext']): SlideContactPoint {
  return { ms: (timing.first + index) * SLIDE_SAMPLE_MS, lane: left, width, toNext };
}

export function holdSlideGrip(timing: SlideSearchTiming, press: number, grip: Grip, rows: SlideRows = 3): SlideRoute {
  const width = grip.right - grip.left;
  return [{ rows, points: [
    point(timing, press - 0.125, grip.left, width, 'hold'),
    point(timing, timing.release, grip.left, width, 'hold'),
  ] }];
}

export function staticSlideGrips(timing: SlideSearchTiming, width: number, center: number): Grip[] {
  const grips: Grip[] = [];
  for (let left = 0; left <= 16 - width; left++) {
    if (slideKeyMask(left, left + width) & timing.headMask) grips.push({ left, right: left + width });
  }
  return grips.sort((a, b) => Math.abs(a.left + width / 2 - center) - Math.abs(b.left + width / 2 - center));
}

/** The corridor proposes motions. All recommendations still go through the judgement replay. */
export function followSlideCorridor(
  timing: SlideSearchTiming, press: number, width: number, center: number, reachWeight: number,
  forbidden?: Uint16Array, anticipation = 0, restrictions?: SlideJudgeConstraints, bridgeGap = 0, speedLimit?: number,
): SlideRoute | undefined {
  const { area, end, headMask, release } = timing;
  const count = 17 - width;
  const segmentSize = 512;
  const lookahead = 32 + anticipation + bridgeGap;
  const stops = new Int32Array(Math.min(end + 1 - press, segmentSize + lookahead) * count);
  const masks = new Uint16Array(count);
  for (let k = 0; k < count; k++) masks[k] = slideKeyMask(k, k + width);
  const points: SlideContactPoint[] = [];
  let left = -1;
  let settledAt = press - 0.125;
  for (let first = press; first <= end; first += segmentSize) {
    const nextSegment = Math.min(end + 1, first + segmentSize);
    const lookUntil = Math.min(end + 1, nextSegment + lookahead);
    for (let k = 0; k < count; k++) {
      const mask = masks[k];
      let stop = lookUntil;
      let nextTouch = lookUntil === end + 1 ? lookUntil : Infinity;
      for (let i = lookUntil - 1; i >= first; i--) {
        if (mask & (forbidden?.[i] ?? 0)) {
          stop = i;
          nextTouch = Infinity;
        } else if (mask & area[i]) {
          nextTouch = i;
        } else if (!bridgeGap || nextTouch - i > bridgeGap) {
          stop = i;
        }
        stops[(i - first) * count + k] = stop;
      }
    }
    // Keep the grip and the in-progress gesture at each seam.
    for (let i = first; i < nextSegment; i++) {
      const row = (i - first) * count;
      const allowed = i === press ? headMask : area[i];
      const noRise = restrictions?.noRise[timing.first + i - restrictions.firstSample] ?? 0;
      if (left >= 0 && ((stops[row + left] - anticipation > i) || !allowed && !(masks[left] & (forbidden?.[i] ?? 0)))) continue;
      let next = left;
      let score = -Infinity;
      for (let k = 0; k < count; k++) {
        const canStay = bridgeGap && i !== press ? stops[row + k] > i : masks[k] & allowed;
        if (!canStay || (masks[k] & (forbidden?.[i] ?? 0)) || (masks[k] & ~(masks[left] ?? 0) & noRise)) continue;
        const stable = Math.min(32, Math.max(0, stops[row + k] - i));
        const effort = left < 0 ? Math.abs(k + width / 2 - center) : Math.abs(left - k);
        const value = stable * reachWeight - effort + (k === left ? 0.01 : 0);
        if (value > score) { next = k; score = value; }
      }
      if (next < 0) return undefined;
      if (next === left) continue;
      if (left >= 0) {
        const distance = Math.abs(next - left);
        const duration = speedLimit ? 0.125 + 2 * distance / speedLimit : Math.max(6, Math.min(16, 2 * distance));
        const depart = Math.max(settledAt, i - duration);
        if (depart > settledAt) points.push(point(timing, depart, left, width, 'slide'));
        else points[points.length - 1] = { ...points[points.length - 1], toNext: 'slide' };
        settledAt = i - 0.125;
      }
      left = next;
      points.push(point(timing, settledAt, left, width, 'hold'));
    }
  }
  points.push(point(timing, release, left, width, 'hold'));
  return [{ rows: 3, points }];
}

export function traceSlideNodes(
  timing: SlideSearchTiming, note: NoteData, press: number, width: number, startLeft: number, bias: number,
): SlideRoute {
  let index = press - 0.125;
  let left = startLeft;
  const points: SlideContactPoint[] = [point(timing, index, left, width, 'hold')];
  const nodes = note.slideNodes!;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const at = Math.max(index + 0.5, press + 2 * (judgeTargetFrame(n.msec) - judgeTargetFrame(nodes[0].msec)));
    const next = Math.max(0, Math.min(16 - width, Math.round(n.lane + (n.width - width) / 2 + bias)));
    if (next === left) continue;
    const land = Math.min(timing.release - 0.5, at);
    if (land <= index) break;
    const leave = Math.max(index, Math.min(land - 0.5,
      press + 2 * (judgeTargetFrame(nodes[i - 1].msec) - judgeTargetFrame(nodes[0].msec))));
    if (leave > index) points.push(point(timing, leave, left, width, 'slide'));
    else points[points.length - 1] = { ...points[points.length - 1], toNext: 'slide' };
    left = next;
    index = land;
    points.push(point(timing, index, left, width, 'hold'));
  }
  points.push(point(timing, timing.release, left, width, 'hold'));
  return [{ rows: 3, points }];
}

export function stationarySlideContact(timing: SlideSearchTiming, press: number): (mask: number) => boolean {
  const { area, trigger, body, grids, end, limit } = timing;
  const clauses = new Set<number>();
  for (let grid = 0; grid < grids.length; grid++) {
    const stride = grid ? 2 : 1;
    const phase = grid === 2 ? 1 : 0;
    const from = press + (stride === 2 && (press & 1) !== phase ? 1 : 0);
    const checkpoints = grids[grid];
    const last = checkpoints.lastIndexOf(2);
    if (last < 0) continue;
    const eligible = new Uint16Array(end + 1);
    let armed = trigger[from - stride];
    let seen = 0;
    let next = from;
    while (next <= last && !checkpoints[next]) next += stride;
    for (let i = from; i <= last; i += stride) {
      armed &= trigger[i];
      if (!Number.isNaN(body[i])) seen |= eligible[i] = armed & area[i];
      if (checkpoints[next] === 2 && body[i] > limit) {
        let available = 0;
        for (let j = i; j >= from && f32(body[i] - body[j]) <= limit; j -= stride) available |= eligible[j];
        if (!available) return () => false;
        clauses.add(available);
      }
      if (!checkpoints[i]) continue;
      if (checkpoints[i] === 2) {
        if (!seen) return () => false;
        clauses.add(seen);
      }
      next = i + stride;
      while (next <= last && !checkpoints[next]) next += stride;
    }
  }
  return mask => {
    for (const clause of clauses) if (!(mask & clause)) return false;
    return true;
  };
}
