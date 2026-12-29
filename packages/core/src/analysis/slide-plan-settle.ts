import { MS_PER_FRAME } from '../constants.js';
import { hasSpare, headRange, movementRange, type NearbyHead } from './slide-plan-clearance.js';
import type { ContactWindow } from './slide-plan-clearance-search.js';
import { slidePoseAt } from './slide-plan-gestures.js';
import { SLIDE_SAMPLE_MS } from './slide-plan-search.js';
import { slideContactKeyMask, type SlideContactPoint, type SlideRoute } from './slide-route.js';

const right = (p: SlideContactPoint) => p.lane + p.width;
const travel = (a: SlideContactPoint, b: SlideContactPoint) =>
  Math.max(Math.abs(a.lane - b.lane), Math.abs(right(a) - right(b)));

function withStroke(
  points: readonly SlideContactPoint[], i: number, j: number, from: number, to: number,
): SlideContactPoint[] {
  const a = points[i], b = points[j];
  const prefix = points.slice(0, i).filter(p => p.ms < from);
  const suffix = points.slice(j + 1);
  if (a.ms < from) prefix.push({ ...a, toNext: 'hold' });
  prefix.push({ ...a, ms: from, toNext: 'slide' });
  if (to < b.ms) return [...prefix, { ...b, ms: to, toNext: 'hold' }, b, ...suffix];
  return [...prefix, { ...b, ms: to }, ...suffix];
}

function edgeCrossings(a: SlideContactPoint, b: SlideContactPoint, keys: number): [number, number] {
  let earliest = Infinity, latest = -Infinity;
  for (const [from, to] of [[a.lane, b.lane], [right(a), right(b)]]) {
    if (from === to) continue;
    for (let k = Math.max(0, Math.round(Math.min(from, to) + 1e-9)); k < Math.min(16, Math.round(Math.max(from, to) + 1e-9)); k++) {
      if (!(keys & (1 << k))) continue;
      const fraction = (k + 0.5 - from) / (to - from);
      earliest = Math.min(earliest, fraction);
      latest = Math.max(latest, fraction);
    }
  }
  return [earliest, latest];
}

/** Schedule a compact stroke in the time available between adjacent motions. */
export function* settleStrokes(route: SlideRoute, heads: readonly NearbyHead[], speed: number): Iterable<SlideRoute> {
  for (let c = 0; c < route.length; c++) {
    const { points, rows } = route[c];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      if (a.toNext !== 'slide' || travel(a, points[i + 1]) === 0) continue;
      const dirs = [Math.sign(points[i + 1].lane - a.lane), Math.sign(right(points[i + 1]) - right(a))];
      let end = i + 1;
      for (let j = end; j + 1 < points.length; j++) {
        const p = points[j], q = points[j + 1];
        if (p.toNext === 'hold') {
          if (q.ms - p.ms > 6 * MS_PER_FRAME || travel(p, q)) break;
          continue;
        }
        if ([Math.sign(q.lane - p.lane), Math.sign(right(q) - right(p))].some((dir, edge) => dir !== dirs[edge])) break;
        end = j + 1;
      }
      for (const j of new Set([i + 1, end])) {
        const b = points[j];
        const relevant = heads.map(head => ({ head, crossing: edgeCrossings(a, b, head.keys) })).filter(({ head: h, crossing }) => {
          const [from, to] = movementRange(h, 'outer');
          return from < b.ms && a.ms < to && crossing[0] !== Infinity;
        });
        if (!relevant.length) continue;
        const prev = points[i - 1], next = points[j + 1];
        const lo = prev?.toNext === 'hold' && travel(prev, a) === 0 ? prev.ms + 0.001 : a.ms;
        const hi = b.toNext === 'hold' && next ? next.ms - 0.001 : b.ms;
        for (const duration of new Set([travel(a, b) * MS_PER_FRAME / speed, b.ms - a.ms])) {
          if (duration + 1e-6 < travel(a, b) * MS_PER_FRAME / speed || lo + duration > hi) continue;
          const starts = new Set([a.ms, b.ms - duration]);
          for (const { head, crossing: [first, last] } of relevant) {
            for (const level of ['outer', 'jc'] as const) {
              for (const [from, to] of [movementRange(head, level), headRange(head, level)]) {
                if (to <= lo || from >= hi || to <= from) continue;
                for (const guard of [SLIDE_SAMPLE_MS / 8, 1.375 * SLIDE_SAMPLE_MS, MS_PER_FRAME + SLIDE_SAMPLE_MS / 8]) {
                  starts.add(from - guard - last * duration);
                  starts.add(to + guard - first * duration);
                }
              }
            }
          }
          for (const start of starts) {
            const to = start + duration;
            if (start < lo - 1e-7 || to > hi + 1e-7 ||
                j === i + 1 && Math.abs(a.ms - start) < 1e-7 && Math.abs(b.ms - to) < 1e-7) continue;
            yield route.map((contact, index) => index === c ? { rows, points: withStroke(points, i, j, start, to) } : contact);
          }
        }
      }
    }
  }
}

function pauseAt(route: SlideRoute, stop: SlideContactPoint, until: number, speed: number): SlideRoute | undefined {
  const { rows, points } = route[0], first = points[0].ms, end = points[points.length - 1].ms;
  if (stop.ms >= end || until <= first) return;
  let from = stop.ms - 2 * SLIDE_SAMPLE_MS, to = until + 2 * SLIDE_SAMPLE_MS;
  for (let i = 0; i < 4; i++) {
    from = Math.min(from, stop.ms - travel(slidePoseAt(points, from), stop) * MS_PER_FRAME / speed);
    to = Math.max(to, until + travel(slidePoseAt(points, to), stop) * MS_PER_FRAME / speed);
  }
  return [{ rows, points: [
    ...(from <= first + SLIDE_SAMPLE_MS ? [{ ...stop, ms: first }] : [
      ...points.filter(p => p.ms < from), { ...slidePoseAt(points, from), toNext: 'slide' as const }, stop,
    ]),
    ...(to >= end ? [{ ...stop, ms: end }] : [
      { ...stop, ms: until, toNext: 'slide' as const }, slidePoseAt(points, to), ...points.filter(p => p.ms > to),
    ]),
  ] }];
}

/** Search grips that can stay put during one judging window. */
export function* settleGrips(
  route: SlideRoute, head: NearbyHead, width: number, speed: number,
  contacts: readonly ContactWindow[], origin: number,
): Iterable<SlideRoute> {
  const outer = headRange(head, 'outer');
  const guarded: [number, number] = [head.open - MS_PER_FRAME, head.close + MS_PER_FRAME];
  for (const range of [movementRange(head, 'outer'), outer, guarded, headRange(head, 'jc')]) {
    yield* settleAcross(route, [head], range, width, speed, contacts, origin);
  }
}

export function* settleAcross(
  route: SlideRoute, heads: readonly NearbyHead[], range: readonly [number, number], width: number, speed: number,
  contacts: readonly ContactWindow[], origin: number,
): Iterable<SlideRoute> {
  if (route.length !== 1) return;
  const { points } = route[0], [a, b] = range;
  if (a >= b || b < points[0].ms || a > points[points.length - 1].ms) return;
  const from = a - SLIDE_SAMPLE_MS / 4, to = b + SLIDE_SAMPLE_MS / 4;
  const before = slidePoseAt(points, from), after = slidePoseAt(points, to);
  const necessary = contacts.filter(w => (origin + w.first) * SLIDE_SAMPLE_MS >= from &&
    (origin + w.last) * SLIDE_SAMPLE_MS <= to);
  const poses: SlideContactPoint[] = [];
  for (let lane = 0; lane < 16; lane++) {
    for (let w = 1; w <= width && lane + w <= 16; w++) {
      const keys = slideContactKeyMask(lane, w);
      if (heads.some(h => !hasSpare(h.tapKeys, keys)) || necessary.some(p => !(p.keys & keys))) continue;
      poses.push({ ms: from, lane, width: w, toNext: 'hold' });
    }
  }
  const nearest = (x: SlideContactPoint, y: SlideContactPoint) =>
    travel(x, before) + travel(x, after) - travel(y, before) - travel(y, after);
  const closest = poses.sort(nearest).slice(0, 8);
  const outside = poses.filter(p => heads.every(h => !(slideContactKeyMask(p.lane, p.width) & h.keys))).slice(0, 4);
  for (const pose of new Set([...closest, ...outside])) {
    const candidate = pauseAt(route, pose, to, speed);
    if (candidate) yield candidate;
  }
}

export function movingDuration(route: SlideRoute): number {
  let sum = 0;
  for (const { points } of route) for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.toNext === 'slide' && travel(a, b)) sum += b.ms - a.ms;
  }
  return sum;
}

export function strokeTravel(route: SlideRoute): number {
  let sum = Math.max(0, route.length - 1) * 2;
  for (const { points } of route) for (let i = 1; i < points.length; i++) {
    if (points[i - 1].toNext === 'slide') sum += travel(points[i - 1], points[i]);
  }
  return sum;
}
