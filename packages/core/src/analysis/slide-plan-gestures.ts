import { SLIDE_SAMPLE_MS } from './slide-plan-search.js';
import { slideContactKeyMask, type SlideContactPoint, type SlideRoute, type SlideRows } from './slide-route.js';

const edgeDistance = (left: number, right: number, nextLeft: number, nextRight: number) =>
  Math.max(Math.abs(left - nextLeft), Math.abs(right - nextRight));

export interface SlidePlanStep {
  readonly kind: 'hold' | 'slide' | 'lift';
  readonly fromMs: number;
  readonly toMs: number;
  readonly fromLane: number;
  readonly fromWidth: number;
  readonly toLane: number;
  readonly toWidth: number;
  readonly rows: SlideRows;
}

export function slidePlanDistance(route: SlideRoute): number {
  let distance = Math.max(0, route.length - 1) * 2;
  let previousLeft = 0;
  let previousRight = 0;
  let sampled = false;
  for (const { points } of route) {
    let current = 0;
    const end = points[points.length - 1].ms;
    for (let i = Math.ceil(points[0].ms / SLIDE_SAMPLE_MS - 1e-8); i * SLIDE_SAMPLE_MS < end - 1e-7; i++) {
      const ms = i * SLIDE_SAMPLE_MS;
      while (current + 1 < points.length - 1 && ms + 1e-7 >= points[current + 1].ms) current++;
      const a = points[current];
      const b = points[current + 1];
      const ratio = a.toNext === 'slide' ? (ms - a.ms) / (b.ms - a.ms) : 0;
      const left = a.lane + (b.lane - a.lane) * ratio;
      const right = left + a.width + (b.width - a.width) * ratio;
      if (sampled) distance += edgeDistance(previousLeft, previousRight, left, right);
      previousLeft = left;
      previousRight = right;
      sampled = true;
    }
  }
  return Math.round(distance * 1e6) / 1e6;
}

export function slidePlanSteps(route: SlideRoute): SlidePlanStep[] {
  const steps: SlidePlanStep[] = [];
  const step = (kind: SlidePlanStep['kind'], a: SlideContactPoint, b: SlideContactPoint, rows: SlideRows): SlidePlanStep => ({
    kind, fromMs: a.ms, toMs: b.ms, fromLane: a.lane, fromWidth: a.width, toLane: b.lane, toWidth: b.width, rows,
  });
  let release: SlideContactPoint | undefined;
  for (const { points, rows } of route) {
    if (release) steps.push(step('lift', release, points[0], rows));
    for (let i = 0; i + 1 < points.length; i++) {
      const from = points[i];
      let to = points[i + 1];
      const moves = from.toNext === 'slide' && (from.lane !== to.lane || from.width !== to.width);
      if (!moves) {
        if (to.ms - from.ms >= 4 * SLIDE_SAMPLE_MS || points.length === 2) steps.push(step('hold', from, to, rows));
        continue;
      }
      const left = Math.sign(to.lane - from.lane);
      const right = Math.sign(to.lane + to.width - from.lane - from.width);
      while (i + 2 < points.length) {
        let next = i + 1;
        if (points[next].toNext === 'hold' && i + 3 < points.length &&
            points[next + 1].ms - points[next].ms <= 4 * SLIDE_SAMPLE_MS) next++;
        if (points[next].toNext !== 'slide') break;
        const a = points[next];
        const b = points[next + 1];
        if (left !== Math.sign(b.lane - a.lane) || right !== Math.sign(b.lane + b.width - a.lane - a.width)) break;
        i = next;
        to = b;
      }
      steps.push(step('slide', from, to, rows));
    }
    release = points[points.length - 1];
  }
  return steps;
}

export function shiftSlideLanding(route: SlideRoute, shift: number): SlideRoute | null {
  const [first, ...remaining] = route;
  const [start, ...points] = first.points;
  const ms = start.ms + shift;
  if (ms >= points[0].ms) return null;
  return [{ rows: first.rows, points: [{ ...start, ms }, ...points] }, ...remaining];
}

export function shiftSlideBody(route: SlideRoute, shift: number): SlideRoute | null {
  const first = route[0].points;
  if (first[1].ms + shift <= first[0].ms) return null;
  return route.map(({ rows, points }, contact) => ({
    rows, points: points.map((point, i) => contact || i ? { ...point, ms: point.ms + shift } : point),
  }));
}

export function slidePoseAt(points: readonly SlideContactPoint[], ms: number): SlideContactPoint {
  let index = 0;
  while (index + 1 < points.length && points[index + 1].ms <= ms) index++;
  const a = points[index];
  const b = points[index + 1];
  const p = b && a.toNext === 'slide' ? (ms - a.ms) / (b.ms - a.ms) : 0;
  return {
    ms, lane: a.lane + (b ? p * (b.lane - a.lane) : 0),
    width: a.width + (b ? p * (b.width - a.width) : 0), toNext: a.toNext,
  };
}

export function allowSlideRoom(
  route: SlideRoute, from: number, to: number, lane: number, width: number,
): SlideRoute | null {
  if (route.length !== 1) return null;
  const contact = route[0];
  const points = contact.points;
  const depart = from - 4 * SLIDE_SAMPLE_MS;
  const returnAt = to + 4 * SLIDE_SAMPLE_MS;
  if (depart <= points[0].ms || returnAt >= points[points.length - 1].ms || to <= from) return null;
  const before = slidePoseAt(points, depart);
  const after = slidePoseAt(points, returnAt);
  return [{ rows: contact.rows, points: [
    ...points.filter(point => point.ms < depart),
    { ...before, toNext: 'slide' },
    { ms: from, lane, width, toNext: 'hold' },
    { ms: to, lane, width, toNext: 'slide' },
    after,
    ...points.filter(point => point.ms > returnAt),
  ] }];
}

export function liftSlideContact(route: SlideRoute, from: number, to: number): SlideRoute | null {
  if (route.length !== 1) return null;
  const { points, rows } = route[0];
  if (from <= points[0].ms + 2 * SLIDE_SAMPLE_MS || to >= points[points.length - 1].ms - SLIDE_SAMPLE_MS) return null;
  return [
    { rows, points: [...points.filter(point => point.ms < from), { ...slidePoseAt(points, from), toNext: 'hold' }] },
    { rows, points: [slidePoseAt(points, to), ...points.filter(point => point.ms > to)] },
  ];
}

/** Tries one direct stroke for each run of same-direction shifts. */
export function smoothSlideMotion(route: SlideRoute): SlideRoute | null {
  let reduced = false;
  const result = route.map(contact => {
    const { points } = contact;
    const smooth: SlideContactPoint[] = [];
    let i = 0;
    while (i < points.length) {
      const a = points[i];
      smooth.push(a);
      if (a.toNext !== 'slide' || i + 1 >= points.length) {
        i++;
        continue;
      }
      const b = points[i + 1];
      const left = Math.sign(b.lane - a.lane);
      const right = Math.sign(b.lane + b.width - a.lane - a.width);
      let end = i + 1;
      for (let j = end; j + 1 < points.length; j++) {
        if (points[j].toNext === 'hold') continue;
        const p = points[j];
        const q = points[j + 1];
        if (left !== Math.sign(q.lane - p.lane) || right !== Math.sign(q.lane + q.width - p.lane - p.width)) break;
        end = j + 1;
      }
      reduced ||= end > i + 1;
      i = end;
    }
    return { rows: contact.rows, points: smooth };
  });
  return reduced ? result : null;
}

/** Describes changes of contacted keys rather than sub-key movement. */
export function describeSlidePlanSteps(route: SlideRoute): SlidePlanStep[] {
  return slidePlanSteps(route.map(({ rows, points }) => ({
    rows,
    points: points.map(p => {
      const keys = slideContactKeyMask(p.lane, p.width);
      if (!keys) return { ...p, width: 0 };
      const lane = 31 - Math.clz32(keys & -keys);
      return { ...p, lane, width: 32 - Math.clz32(keys) - lane };
    }),
  })));
}
