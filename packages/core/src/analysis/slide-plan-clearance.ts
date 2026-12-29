import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, type JudgeTimingPreset } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { judgeTargetFrame, LaneArbiter, selectHeadWindow } from '../simulation/arbiter.js';
import { getExpandedFlickBounds } from '../simulation/judge.js';
import type { ChartData, NoteData } from '../types.js';
import { sampleSlidePlanKeys, SLIDE_SAMPLE_MS } from './slide-plan-search.js';
import type { ContactWindow } from './slide-plan-clearance-search.js';
import { slideContactKeyMask, type SlideContactPoint, type SlideRoute } from './slide-route.js';

interface Band {
  readonly keys: number;
  readonly jcFrom: number;
  readonly jcTo: number;
  readonly from: number;
  readonly to: number;
}

export interface NearbyHead {
  readonly keys: number;
  readonly tapKeys: number;
  readonly simultaneous?: boolean;
  readonly center: number;
  readonly bands: readonly Band[];
  readonly open: number;
  readonly close: number;
  readonly actualJC: [number, number];
  readonly actualOuter: [number, number];
  readonly moveJC: [number, number];
  readonly moveOuter: [number, number];
}

interface HeadIndex {
  readonly preset: JudgeTimingPreset;
  readonly offset: number;
  readonly media: number;
  readonly frames: readonly number[];
  readonly indices: readonly number[];
  readonly arbiter: LaneArbiter;
  readonly heads: Map<number, NearbyHead>;
}

const headIndices = new WeakMap<ChartData, HeadIndex>();

function headIndex(chart: ChartData, play: PlayOptions): HeadIndex {
  const preset = JUDGE_TIMING_PRESETS[play.judgePreset];
  const offset = Math.fround(play.offsetB);
  const media = play.applyOffsetA ? Math.fround(play.offsetA) : 0;
  const cached = headIndices.get(chart);
  if (cached?.preset === preset && cached.offset === offset && cached.media === media) return cached;
  const arbiter = new LaneArbiter();
  arbiter.configure(chart.judgeTicks, chart.header.difficulty, preset, offset);
  const indices: number[] = [], frames: number[] = [];
  for (let i = 0; i < chart.judgeTicks.length; i++) {
    if (!selectHeadWindow(chart.judgeTicks[i], chart.header.difficulty, preset)) continue;
    indices.push(i);
    frames.push((arbiter.targetFrame(i) + offset + media) * MS_PER_FRAME);
  }
  const field: HeadIndex = { preset, offset, media, frames, indices, arbiter, heads: new Map() };
  headIndices.set(chart, field);
  return field;
}

function makeHead(chart: ChartData, field: HeadIndex, index: number): NearbyHead {
  const known = field.heads.get(index);
  if (known) return known;
  const tick = chart.judgeTicks[index];
  const { preset, arbiter, offset, media } = field;
  const window = selectHeadWindow(tick, chart.header.difficulty, preset)!;
  const at = (delta: number) => (arbiter.targetFrame(index) + delta + media) * MS_PER_FRAME;
  const criticalStart = Math.fround(Math.min(window.FAST_JHV, window.FAST_JCR) + offset);
  const criticalEnd = Math.fround(Math.max(window.LATE_JHV, window.LATE_JCR) + offset);
  const bands: Band[] = [];
  let keys = 0;
  for (let lane = Math.max(0, tick.lane); lane < Math.min(16, tick.lane + tick.width); lane++) {
    const earliest = arbiter.fastBoundary(index, lane), latest = arbiter.lateBoundary(index, lane);
    const jcFrom = at(Math.max(earliest, criticalStart)), jcTo = at(Math.min(latest, criticalEnd));
    const from = at(earliest), to = at(latest);
    const prev = bands[bands.length - 1];
    const key = 1 << lane;
    keys |= key;
    if (prev && prev.from === from && prev.to === to && prev.jcFrom === jcFrom && prev.jcTo === jcTo) {
      bands[bands.length - 1] = { ...prev, keys: prev.keys | key };
    } else bands.push({ keys: key, from, to, jcFrom, jcTo });
  }
  const tapKeys = keys;
  let close = at(Math.fround(offset + window.LATE_MIS));
  if (tick.category === 'FLICK' && bands.length) {
    const slash = preset.FLICK.SLASH;
    const bounds = getExpandedFlickBounds(preset, tick.lane, tick.width);
    keys |= slideContactKeyMask(bounds.left, bounds.right - bounds.left);
    const lastSweep = at(Math.fround(offset + slash.LATE_MIS));
    close = Math.max(close, lastSweep);
    // The sweep uses expanded keys after the cut tap window has opened.
    bands.push({
      keys, from: Math.min(...bands.map(b => b.from)), to: lastSweep,
      jcFrom: Math.min(...bands.map(b => b.jcFrom)),
      jcTo: Math.max(...bands.map(b => b.jcTo), at(Math.fround(offset + slash.LATE_JCR))),
    });
  }
  const center = at(offset), actualJC = bandRange(bands, 'jc'), actualOuter = bandRange(bands, 'outer');
  const head: NearbyHead = {
    keys, tapKeys, center, bands, open: at(Math.fround(offset + window.FAST_MIS)), close,
    actualJC, actualOuter, moveJC: padded(actualJC, center, 2), moveOuter: padded(actualOuter, center, 6),
  };
  field.heads.set(index, head);
  return head;
}

export function nearbySlideHeads(chart: ChartData, note: NoteData, play: PlayOptions): NearbyHead[] {
  const field = headIndex(chart, play);
  const leading = note.msec + (field.offset + field.media) * MS_PER_FRAME;
  const tail = note.endMsec + (field.offset + field.media) * MS_PER_FRAME;
  // Include early landings, late releases and the longest supported ground windows.
  const pad = 48 * MS_PER_FRAME;
  const frames = field.frames;
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid] < leading - pad) lo = mid + 1;
    else hi = mid;
  }
  let left = note.lane, right = left + note.width;
  for (const node of note.slideNodes ?? []) {
    left = Math.min(left, node.lane);
    right = Math.max(right, node.lane + node.width);
  }
  const possible = slideContactKeyMask(left - 5, right - left + 10);
  const result: NearbyHead[] = [];
  for (let i = lo; i < frames.length && frames[i] <= tail + pad; i++) {
    const idx = field.indices[i], tick = chart.judgeTicks[idx];
    if (tick.noteId === note.id) continue;
    const head = makeHead(chart, field, idx);
    if (head.keys & possible) result.push(tick.resTick === note.resTick ? { ...head, simultaneous: true } : head);
  }
  return result;
}

interface Change {
  readonly ms: number;
  readonly keys: number;
  readonly added: number;
  readonly exempt?: boolean;
}

function poseKeys(point: SlideContactPoint): number {
  return slideContactKeyMask(point.lane, point.width);
}

function changes(route: SlideRoute): Change[] {
  const result: Change[] = [];
  for (let c = 0; c < route.length; c++) {
    const points = route[c].points;
    const landing = poseKeys(points[0]);
    result.push({ ms: points[0].ms, keys: landing, added: landing, exempt: c === 0 });
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i], b = points[i + 1];
      if (a.toNext === 'hold') {
        const keys = poseKeys(a) ^ poseKeys(b);
        if (keys && i + 2 < points.length) result.push({ ms: b.ms, keys, added: poseKeys(b) & ~poseKeys(a) });
        continue;
      }
      const cross = (from: number, to: number, right: boolean) => {
        if (from === to) return;
        const lo = Math.max(0, Math.min(16, Math.round(Math.min(from, to) + 1e-9)));
        const hi = Math.min(16, Math.round(Math.max(from, to) + 1e-9));
        for (let lane = lo; lane < hi; lane++) {
          const phase = (lane + 0.5 - 1e-9 - from) / (to - from);
          const ms = a.ms + phase * (b.ms - a.ms);
          result.push({ ms, keys: 1 << lane, added: (to > from) === right ? 1 << lane : 0 });
        }
      };
      cross(a.lane, b.lane, false);
      cross(a.lane + a.width, b.lane + b.width, true);
    }
    if (c + 1 < route.length) {
      const end = points[points.length - 1], prev = points[points.length - 2];
      result.push({ ms: end.ms, keys: poseKeys(prev.toNext === 'hold' ? prev : end), added: 0 });
    }
  }
  return result.sort((a, b) => a.ms - b.ms);
}

function popcount(mask: number): number {
  let n = 0;
  for (; mask; mask &= mask - 1) n++;
  return n;
}

export interface Clearance {
  readonly jc: number;
  readonly outer: number;
  readonly movingJC: number;
  readonly movingOuter: number;
  readonly regularJC: number;
  readonly regularOuter: number;
  readonly covered: number;
  readonly oneFree: number;
  readonly release: number;
}

export function compareClearance(a: Clearance, b: Clearance): number {
  return a.jc - b.jc || a.outer - b.outer || a.movingJC - b.movingJC || a.movingOuter - b.movingOuter;
}

export function compareWindowMotion(a: Clearance, b: Clearance): number {
  return compareClearance(a, b) || a.regularJC - b.regularJC || a.regularOuter - b.regularOuter;
}

export type ClearanceWindow = 'outer' | 'jc';

function bandRange(bands: readonly Band[], level: ClearanceWindow): [number, number] {
  let from = Infinity, to = -Infinity;
  for (const band of bands) {
    const start = level === 'jc' ? band.jcFrom : band.from;
    const end = level === 'jc' ? band.jcTo : band.to;
    if (end <= start) continue;
    from = Math.min(from, start);
    to = Math.max(to, end);
  }
  return [from, to];
}

export function headRange(head: NearbyHead, level: ClearanceWindow): [number, number] {
  return level === 'jc' ? head.actualJC : head.actualOuter;
}

// Leave room for the usual uncut playing windows even on keys shortened by CUT.
function padded([from, to]: [number, number], center: number, frames: number): [number, number] {
  const pad = frames * MS_PER_FRAME;
  return [Math.min(from, center - pad), Math.max(to, center + pad)];
}

export function movementRange(head: NearbyHead, level: ClearanceWindow): [number, number] {
  return level === 'jc' ? head.moveJC : head.moveOuter;
}

export function sparePairs(keys: number): number[] {
  if (keys && !(keys & (keys - 1))) return [keys];
  const result: number[] = [];
  for (let i = 0; i < 15; i++) if ((keys & (3 << i)) === (3 << i)) result.push(3 << i);
  return result;
}

export function hasSpare(keys: number, occupied: number): boolean {
  const free = keys & ~occupied;
  return keys && !(keys & (keys - 1)) ? free !== 0 : (free & (free >>> 1)) !== 0;
}

function firstChange(edges: readonly Change[], ms: number): number {
  let lo = 0, hi = edges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (edges[mid].ms < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function inspectWindow(
  head: NearbyHead, level: ClearanceWindow, route: SlideRoute, edges: readonly Change[],
): { occupied: number; violation: boolean; moving: boolean; regular: boolean } {
  const [from, to] = headRange(head, level);
  const [moveFrom, moveTo] = movementRange(head, level);
  let occupied = from < to ? sampleSlidePlanKeys(route, from) : 0;
  const pad = (level === 'jc' ? 2 : 6) * MS_PER_FRAME;
  let moving = false, press = false, regular = false;
  for (let i = firstChange(edges, moveFrom); i < edges.length && edges[i].ms < moveTo; i++) {
    const edge = edges[i];
    if (edge.ms >= from && edge.ms < to) occupied |= edge.added;
    if (edge.exempt || !(edge.keys & head.keys)) continue;
    moving = true;
    regular ||= Boolean(edge.keys & head.tapKeys) && Math.abs(edge.ms - head.center) < pad;
    if (edge.added) press ||= head.bands.some(b =>
      (edge.added & b.keys) && (level === 'jc' ? edge.ms >= b.jcFrom && edge.ms < b.jcTo : edge.ms >= b.from && edge.ms < b.to));
  }
  return { occupied, violation: !head.simultaneous && from < to && (press || !hasSpare(head.tapKeys, occupied)), moving, regular };
}

export function slideClearance(route: SlideRoute, heads: readonly NearbyHead[]): Clearance {
  const edges = changes(route);
  let jc = 0, outer = 0, movingJC = 0, movingOuter = 0, covered = 0, oneFree = 0, release = 0;
  let regularJC = 0, regularOuter = 0;
  const last = route[route.length - 1].points, end = last[last.length - 1];
  const before = last[last.length - 2];
  const released = poseKeys(before.toNext === 'hold' ? before : end);
  const start = route[0].points[0].ms;
  for (const head of heads) {
    const [from, to] = movementRange(head, 'outer');
    if (to <= start || from >= end.ms) continue;
    const whole = inspectWindow(head, 'outer', route, edges);
    const critical = inspectWindow(head, 'jc', route, edges);
    jc += Number(critical.violation);
    outer += Number(whole.violation);
    movingJC += Number(critical.moving);
    movingOuter += Number(whole.moving);
    regularJC += Number(critical.regular);
    regularOuter += Number(whole.regular);
    const busy = whole.occupied;
    covered += popcount(head.tapKeys & busy);
    if (!hasSpare(head.tapKeys, busy | (busy << 1) | (busy >>> 1)) && hasSpare(head.tapKeys, busy)) oneFree++;
    if (released & head.keys && end.ms >= from && end.ms < to) release++;
  }
  return { jc, outer, movingJC, movingOuter, regularJC, regularOuter, covered, oneFree, release };
}

export function settlingWindows(route: SlideRoute, heads: readonly NearbyHead[], regular = false) {
  const edges = changes(route);
  const windows: { head: NearbyHead; range: [number, number]; rank: number }[] = [];
  for (const head of heads) {
    const jc = inspectWindow(head, 'jc', route, edges), outer = inspectWindow(head, 'outer', route, edges);
    const rank = 4 * (jc.violation ? 3 : outer.violation ? 2 : jc.moving ? 1 : 0) +
      (regular ? (jc.regular ? 2 : outer.regular ? 1 : 0) : 0);
    if (rank || outer.moving) windows.push({ head, range: movementRange(head, 'outer'), rank });
  }
  return windows.sort((a, b) => b.rank - a.rank);
}

export function slideSettlingShifts(route: SlideRoute, heads: readonly NearbyHead[]): number[] {
  const shifts = new Set<number>();
  const edges = changes(route);
  for (const head of heads) {
    for (const level of ['outer', 'jc'] as const) {
      const [from, to] = movementRange(head, level);
      for (let i = firstChange(edges, from); i < edges.length && edges[i].ms < to; i++) {
        const e = edges[i];
        if (e.exempt || !(e.keys & head.keys)) continue;
        shifts.add(Math.floor((from - e.ms) / SLIDE_SAMPLE_MS - 0.25) * SLIDE_SAMPLE_MS);
        shifts.add(Math.ceil((to - e.ms) / SLIDE_SAMPLE_MS + 0.25) * SLIDE_SAMPLE_MS);
      }
    }
  }
  return [...shifts];
}

export interface WindowLocks {
  readonly change: Uint16Array;
  readonly press: Uint16Array;
  readonly spare: readonly number[][];
}

export function clearanceLocks(
  heads: readonly NearbyHead[], first: number, last: number, mode: ClearanceWindow,
  contacts: readonly ContactWindow[], crossingOffset: number, origin: number, nominal = false,
): WindowLocks {
  const size = last - first + 1;
  const change = new Uint16Array(size), press = new Uint16Array(size);
  const spare: number[][] = Array.from({ length: size }, () => []);
  const mark = (out: Uint16Array, from: number, to: number, keys: number) => {
    for (let i = Math.max(first, Math.ceil(from / SLIDE_SAMPLE_MS + crossingOffset)); i < Math.min(last + 1, Math.ceil(to / SLIDE_SAMPLE_MS + crossingOffset)); i++) {
      out[i - first] |= keys;
    }
  };
  for (const head of heads) {
    const [moveFrom, moveTo] = movementRange(head, mode);
    if (moveTo < first * SLIDE_SAMPLE_MS || moveFrom > last * SLIDE_SAMPLE_MS) continue;
    const pad = (mode === 'jc' ? 2 : 6) * MS_PER_FRAME;
    if (nominal) mark(change, head.center - pad, head.center + pad, head.tapKeys);
    else mark(change, moveFrom, moveTo, head.keys);
    if (head.simultaneous) continue;
    const [from, to] = headRange(head, mode);
    if (to <= from) continue;
    const ways = sparePairs(head.tapKeys);
    if (ways.some(pair => !contacts.some(w =>
      !(w.keys & ~pair) && (origin + w.first) * SLIDE_SAMPLE_MS >= from && (origin + w.last) * SLIDE_SAMPLE_MS < to))) {
      for (let i = Math.max(first, Math.floor(from / SLIDE_SAMPLE_MS)); i <= Math.min(last, Math.ceil(to / SLIDE_SAMPLE_MS)); i++) {
        spare[i - first].push(head.tapKeys);
      }
    }
    for (const b of head.bands) {
      const a = mode === 'jc' ? b.jcFrom : b.from, z = mode === 'jc' ? b.jcTo : b.to;
      if (a < z) mark(press, a, z, b.keys);
    }
  }
  return { change, press, spare };
}
