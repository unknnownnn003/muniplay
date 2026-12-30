import { clearanceLocks, hasSpare, movementRange, type NearbyHead, type WindowLocks } from './slide-plan-clearance.js';
import { sampleSlidePlanKeys, SLIDE_SAMPLE_MS, type SlideSearchTiming } from './slide-plan-search.js';
import { MS_PER_FRAME } from '../constants.js';
import { slideContactKeyMask, type SlideContactPoint, type SlideRoute } from './slide-route.js';

interface Grip {
  readonly lane: number;
  readonly width: number;
  readonly keys: number;
  readonly neighbors: readonly number[];
}

const posesByWidth = new Map<number, readonly Grip[]>();

function grips(cap: number): readonly Grip[] {
  const known = posesByWidth.get(cap);
  if (known) return known;
  const shapes: Grip[] = [];
  const indices = new Map<number, number>();
  for (let lane = 0; lane < 16; lane++) {
    for (let width = 1; width <= cap && lane + width <= 16; width++) {
      indices.set(lane * 17 + width, shapes.length);
      shapes.push({ lane, width, keys: slideContactKeyMask(lane, width), neighbors: [] });
    }
  }
  const result = shapes.map(g => {
    const neighbors: number[] = [];
    for (let left = -1; left <= 1; left++) {
      for (let right = -1; right <= 1; right++) {
        const lane = g.lane + left, width = g.width + right - left;
        if (lane < 0 || width <= 0 || width > cap) continue;
        const i = indices.get(lane * 17 + width);
        if (i !== undefined) neighbors.push(i);
      }
    }
    return { ...g, neighbors };
  });
  posesByWidth.set(cap, result);
  return result;
}

interface CoverageLocks {
  readonly first: number;
  readonly jc: WindowLocks;
  readonly outer: WindowLocks;
  readonly spare: Uint8Array;
}

export function coverageLocks(timing: SlideSearchTiming, heads: readonly NearbyHead[], width: number,
  contacts: readonly ContactWindow[], speed: number, from = 0, to = timing.end, nominal = false): CoverageLocks {
  const { first } = timing, poses = grips(width);
  const crossingOffset = 0.125 + (Math.ceil(2 / speed - 1e-9) % 2) * 0.5;
  const jc = clearanceLocks(heads, first + from, first + to, 'jc', contacts, crossingOffset, first, nominal);
  const outer = clearanceLocks(heads, first + from, first + to, 'outer', contacts, crossingOffset, first, nominal);
  const spare = new Uint8Array((to - from + 1) * poses.length);
  for (let t = 0; t <= to - from; t++) {
    for (let p = 0; p < poses.length; p++) {
      const keys = poses[p].keys;
      spare[t * poses.length + p] = Number(jc.spare[t].some(k => !hasSpare(k, keys))) +
        2 * Number(outer.spare[t].some(k => !hasSpare(k, keys)));
    }
  }
  return { first: from, jc, outer, spare };
}

interface Segment {
  readonly from: number;
  readonly to: number;
  readonly initial: SlideContactPoint;
  readonly terminal?: SlideContactPoint;
  readonly armed: number;
  readonly gap: number;
}

function sampleTime(timing: SlideSearchTiming, index: number): number {
  return (timing.first + index - 0.125) * SLIDE_SAMPLE_MS;
}

export function corridorSegment(timing: SlideSearchTiming, route: SlideRoute,
  window: readonly [number, number], shoulder = 10): Segment | undefined {
  if (route.length !== 1) return;
  const points = route[0].points;
  const start = (ms: number) => Math.ceil(ms / SLIDE_SAMPLE_MS - timing.first + 0.125);
  const end = (ms: number) => Math.floor(ms / SLIDE_SAMPLE_MS - timing.first + 0.125);
  let from = -1, to = timing.end, initial: SlideContactPoint | undefined, terminal: SlideContactPoint | undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.toNext !== 'hold' || !Number.isInteger(a.lane) || !Number.isInteger(a.width)) continue;
    const left = Math.min(end(b.ms - SLIDE_SAMPLE_MS), end(window[0]) - shoulder);
    if (left >= Math.max(start(a.ms), timing.starts[0] + 5)) {
      from = left;
      initial = a;
    }
    const right = Math.max(start(a.ms), start(window[1]) + shoulder - 1);
    if (!terminal && right <= Math.min(end(b.ms - SLIDE_SAMPLE_MS), timing.end - 2)) {
      to = right;
      terminal = a;
    }
  }
  if (!initial || from >= to || to - from > 170) return;
  let armed = 0, gap = 0;
  for (let i = 0; i <= from; i++) {
    const keys = sampleSlidePlanKeys(route, (timing.first + i) * SLIDE_SAMPLE_MS);
    armed = (armed | ~keys) & timing.trigger[i];
    gap = (armed & keys & timing.area[i]) || Number.isNaN(timing.body[i]) ? 0 : gap + 1;
  }
  return { from, to, initial, terminal, armed, gap };
}

export const CLEARANCE_CORRIDOR_SAMPLES = 1024;

/** Advance through the AREA corridor while locking each protected key's coverage. */
export function quietSlideCorridor(
  timing: SlideSearchTiming, press: number, width: number, locks: CoverageLocks,
  speed: number, hard: 'all' | 'jc' | 'truth' | 'motion' | 'none', relaxed: boolean, margin = false, segment?: Segment, alternatives = 1,
): SlideRoute[] {
  const samples = (segment?.to ?? timing.end) - press + 1;
  if (samples < 2 || samples > CLEARANCE_CORRIDOR_SAMPLES) return [];
  const poses = grips(width), size = poses.length * 2;
  const stride = Math.max(1, Math.ceil(2 / speed - 1e-9)), ring = stride + 1;
  const maxGap = Math.floor(timing.limit * 2) + Number(relaxed);
  const cost = new Float64Array(ring * size).fill(Infinity);
  const travel = new Uint32Array(ring * size), age = new Uint8Array(ring * size);
  const armed = new Uint16Array(ring * size);
  const path = new Int16Array(samples * size);
  const { first, jc, outer, spare } = locks;
  const area = margin ? timing.area.map((mask, i) => mask & (timing.area[i - 2] ?? mask) & (timing.area[i + 2] ?? mask)) : timing.area;
  const base = samples + 1, outerCost = base * base, jcCost = outerCost * base;
  const hardSpare = hard === 'jc' ? 1 : hard === 'none' || hard === 'motion' ? 0 : 3;
  // Keep separate labels for the closest grip and for one with more recent contact.
  for (let k = 0; k < poses.length; k++) {
    const { keys, lane, width } = poses[k];
    if (segment ? lane !== segment.initial.lane || width !== segment.initial.width : !(keys & timing.headMask)) continue;
    if (spare[(press - first) * poses.length + k] & hardSpare) continue;
    for (let label = 0; label < 2; label++) {
      const at = k * 2 + label;
      cost[at] = 0;
      travel[at] = width - 1;
      armed[at] = segment?.armed ?? (timing.trigger[press - 1] | ~keys) & timing.trigger[press];
      age[at] = segment?.gap ?? 0;
    }
  }
  if (cost.every(value => value === Infinity)) return [];
  let lastReachable = 0;
  for (let step = 1; step < samples; step++) {
    const pos = (step % ring) * size, last = ((step - 1) % ring) * size, time = step + press;
    const canMove = step >= stride + (segment ? 0 : 3);
    const depart = canMove ? ((step - stride) % ring) * size : 0;
    const crossing = time - (stride >>> 1);
    cost.fill(Infinity, pos, pos + size);
    for (let k = 0; k < poses.length; k++) {
      const pose = poses[k], at = pos + k * 2;
      const blocked = spare[(time - first) * poses.length + k];
      if (blocked & hardSpare) continue;
      for (const p of pose.neighbors) {
        const still = p === k;
        if (!still && !canMove) continue;
        const before = (still ? last : depart) + p * 2;
        if (cost[before] === Infinity && cost[before + 1] === Infinity) continue;
        const from = still ? time : time - stride + 1;
        const previous = poses[p].keys, change = pose.keys ^ previous, added = pose.keys & change;
        const moveJC = change & jc.change[crossing - first], moveOuter = change & outer.change[crossing - first];
        const pressJC = added & jc.press[crossing - first], pressOuter = added & outer.press[crossing - first];
        if (hardSpare && (pressJC || hardSpare === 3 && pressOuter) ||
            hard !== 'none' && hard !== 'truth' && (moveJC || hard !== 'jc' && moveOuter)) continue;
        const risk = (blocked & 1 || pressJC ? jcCost : 0) + (blocked & 2 || pressOuter ? outerCost : 0) +
          (moveJC ? base : 0) + Number(Boolean(moveOuter));
        for (let label = 0; label < 2; label++) {
          const src = before + label;
          if (cost[src] === Infinity || label && cost[before] === cost[src] && age[before] === age[src] &&
              travel[before] === travel[src] && armed[before] === armed[src]) continue;
          const value = cost[src] + risk;
          if (value > cost[at] && value > cost[at + 1]) continue;
          let gap = age[src], sensors = armed[src];
          for (let i = from; i <= time; i++) {
            const index = i < crossing ? p : k, keys = poses[index].keys;
            if (spare[(i - first) * poses.length + index] & hardSpare) { gap = maxGap + 1; break; }
            sensors = (sensors | ~keys) & timing.trigger[i];
            gap = sensors & keys & area[i] || Number.isNaN(timing.body[i]) ? 0 : gap + 1;
            if (gap > maxGap) break;
          }
          if (gap > maxGap) continue;
          const distance = travel[src] + (still ? 0 : 8 * base) + Number(margin && gap > 0);
          for (let variant = 0; variant < 2; variant++) {
            const to = at + variant, old = cost[to];
            const costDiff = value - old, moveDiff = distance - travel[to], gapDiff = gap - age[to];
            if ((variant ? costDiff || gapDiff || moveDiff : costDiff || moveDiff || gapDiff) > 0) continue;
            if (value === old && distance === travel[to] && gap === age[to] && (sensors | armed[to]) !== sensors) continue;
            lastReachable = step;
            cost[to] = value;
            travel[to] = distance;
            age[to] = gap;
            armed[to] = sensors;
            const back = p * 2 + label;
            path[step * size + k * 2 + variant] = still ? back : -back - 1;
          }
        }
      }
    }
    if (step - lastReachable >= stride) return [];
  }
  const end = (samples - 1) % ring * size;
  const ends: number[] = [];
  for (let k = 0; k < poses.length; k++) {
    const p = poses[k];
    if (segment?.terminal && (p.lane !== segment.terminal.lane || p.width !== segment.terminal.width)) continue;
    for (let j = 0; j < 2; j++) {
      const at = k * 2 + j;
      if (cost[end + at] === Infinity || j && cost[end + at] === cost[end + at - 1] &&
          travel[end + at] === travel[end + at - 1] && age[end + at] === age[end + at - 1]) continue;
      ends.push(at);
    }
  }
  const anchor = (step: number, pose: Grip, toNext: SlideContactPoint['toNext']): SlideContactPoint => ({
    ms: sampleTime(timing, press + step), lane: pose.lane, width: pose.width, toNext,
  });
  ends.sort((a, b) => cost[end + a] - cost[end + b] || travel[end + a] - travel[end + b] ||
    age[end + a] - age[end + b]);
  return ends.slice(0, alternatives).map(state => {
    const finalPose = poses[state >>> 1], points: SlideContactPoint[] = [];
    for (let step = samples - 1; step > 0;) {
      const back = path[step * size + state];
      if (back >= 0) {
        state = back;
        step--;
      } else {
        points.push(anchor(step, poses[state >>> 1], 'hold'));
        state = -back - 1;
        step -= stride;
        points.push(anchor(step, poses[state >>> 1], 'slide'));
      }
    }
    points.push(anchor(0, poses[state >>> 1], 'hold'));
    points.reverse();
    const merged = points.filter((p, i) => p.ms !== points[i + 1]?.ms);
    merged.push({ ms: (timing.first + timing.release) * SLIDE_SAMPLE_MS, lane: finalPose.lane, width: finalPose.width, toNext: 'hold' });
    return [{ rows: 3, points: merged }];
  });
}

export function replaceCorridorSegment(
  timing: SlideSearchTiming, route: SlideRoute, replacement: SlideRoute, segment: Segment,
): SlideRoute {
  const points = route[0].points, splice = replacement[0].points;
  const from = sampleTime(timing, segment.from), to = sampleTime(timing, segment.to);
  const joined = [
    ...points.filter(p => p.ms < from),
    ...(segment.terminal ? splice.slice(0, -1) : splice),
    ...(segment.terminal ? points.filter(p => p.ms > to) : []),
  ];
  return [{ rows: route[0].rows, points: joined.filter((p, i) => {
    const prior = joined[i - 1];
    return i + 1 === joined.length || p.toNext !== 'hold' || prior?.toNext !== 'hold' ||
      p.lane !== prior.lane || p.width !== prior.width;
  }) }];
}

export function releaseEdits(route: SlideRoute, heads: readonly NearbyHead[]): SlideRoute[] {
  const lastContact = route[route.length - 1];
  const points = lastContact.points;
  const old = points[points.length - 1], prev = points[points.length - 2];
  if (prev.toNext !== 'hold') return [];
  const keys = slideContactKeyMask(prev.lane, prev.width);
  let early = old.ms, late = old.ms;
  for (const head of heads) {
    const [from, to] = movementRange(head, 'outer');
    if (!(keys & head.keys) || from > old.ms || to <= old.ms) continue;
    early = Math.min(early, from - SLIDE_SAMPLE_MS / 4);
    late = Math.max(late, to + SLIDE_SAMPLE_MS / 4);
  }
  return [early, late].filter(ms => ms !== old.ms && ms > prev.ms)
    .map(ms => [...route.slice(0, -1), {
      rows: lastContact.rows, points: [...points.slice(0, -1), { ...old, ms }],
    }]);
}

interface Reach {
  readonly first: number;
  readonly last: number;
  readonly lo: number;
  readonly hi: number;
}

function reach(first: number, last: number, keys: number): Reach {
  return { first, last, lo: 31 - Math.clz32(keys & -keys), hi: 31 - Math.clz32(keys) };
}

export interface ContactWindow {
  readonly first: number;
  readonly last: number;
  readonly keys: number;
}

export function mandatoryContactWindows(timing: SlideSearchTiming): ContactWindow[] {
  const checkpoints = timing.grids[0];
  const windows: ContactWindow[] = [];
  let oldest = 0;
  let next = 0;
  for (let i = 0; i <= timing.end; i++) {
    if (next < i || !checkpoints[next]) {
      next = i;
      while (next <= timing.end && !checkpoints[next]) next++;
    }
    if (checkpoints[next] !== 2 || !(timing.body[i] > timing.limit)) continue;
    while (oldest < i && (Number.isNaN(timing.body[oldest]) ||
        Math.fround(timing.body[i] - Math.max(timing.lower, timing.body[oldest])) > timing.limit)) oldest++;
    let keys = 0;
    for (let j = oldest; j <= i; j++) if (!Number.isNaN(timing.body[j])) keys |= timing.area[j];
    if (keys) windows.push({ first: oldest, last: i, keys });
  }
  return windows;
}

// Round the corpus P99.99 bound (0.364 keys/frame) upward to a whole-key
// stride on the input grid, one key per two frames.
export const HAND_SPEED = 0.5;

/** A necessary speed from disjoint contact windows, allowing all their AREA keys. */
export function requiredSlideSpeed(
  timing: SlideSearchTiming, width: number, headFirst: number, headLast: number,
  contacts = mandatoryContactWindows(timing),
): number {
  const windows: Reach[] = timing.headMask ? [reach(headFirst, headLast, timing.headMask)] : [];
  let fastest = 0;
  for (const contact of contacts) {
    const window = reach(contact.first, contact.last, contact.keys);
    // Considering only the nearest windows still gives a lower bound.
    for (let j = windows.length - 1; j >= Math.max(0, windows.length - 32); j--) {
      const prior = windows[j];
      if (prior.last >= window.first) continue;
      const gap = Math.max(window.lo - prior.hi - width, prior.lo - window.hi - width);
      if (gap > 0) fastest = Math.max(fastest, gap * 2 / (window.last - prior.first));
    }
    windows.push(window);
  }
  return fastest;
}

function travel(a: SlideContactPoint, b: SlideContactPoint): number {
  return Math.max(Math.abs(a.lane - b.lane), Math.abs(a.lane + a.width - b.lane - b.width));
}

function strokeKey(a: SlideContactPoint, b: SlideContactPoint): string {
  return [a.ms, a.lane, a.width, b.ms, b.lane, b.width].join('/');
}

function strokes(route: SlideRoute, visit: (a: SlideContactPoint, b: SlideContactPoint, lifting: boolean) => void): void {
  for (let c = 0; c < route.length; c++) {
    const { points } = route[c];
    if (c) {
      const prior = route[c - 1].points, end = prior[prior.length - 1], prev = prior[prior.length - 2];
      visit(prev.toNext === 'hold' ? { ...prev, ms: end.ms } : end, points[0], true);
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (a.toNext === 'slide' || i + 1 < points.length && travel(a, b) > 0) visit(a, b, false);
    }
  }
}

export function slideSpeedCheck(reference: SlideRoute, limit: number): (route: SlideRoute) => boolean {
  const existing = new Set<string>();
  const speed = (a: SlideContactPoint, b: SlideContactPoint, lifting: boolean) =>
    a.toNext === 'slide' || lifting ? travel(a, b) * MS_PER_FRAME / (b.ms - a.ms) : Infinity;
  strokes(reference, (a, b, lifting) => {
    if (speed(a, b, lifting) > limit + 1e-6) existing.add(strokeKey(a, b));
  });
  return route => {
    let fits = true;
    strokes(route, (a, b, lifting) => {
      if (speed(a, b, lifting) > limit + 1e-6 && !existing.has(strokeKey(a, b))) fits = false;
    });
    return fits;
  };
}
