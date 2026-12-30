import { MS_PER_FRAME, type SlideContact, type SlideContactPoint, type SlideRoute, type SlideRows, type PlayOptions } from '@muniplay/core';

export type Hand = 0 | 1;
export type Hands = readonly [SlideRoute, SlideRoute];
export const SLIDE_SAMPLE_MS = MS_PER_FRAME / 2;
export const slideMediaOffset = (play: PlayOptions) =>
  (Math.fround(play.offsetB) + (play.applyOffsetA ? Math.fround(play.offsetA) : 0)) * MS_PER_FRAME;

export const slideClamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const snapSlideTime = (ms: number) => Math.round(ms / SLIDE_SAMPLE_MS) * SLIDE_SAMPLE_MS;
const end = (contact: SlideContact) => contact.points[contact.points.length - 1].ms;

export function slideEdge(contact: SlideContact, ms: number, right = false): number {
  const { points } = contact;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (points[mid].ms <= ms) lo = mid;
    else hi = mid - 1;
  }
  const a = points[lo];
  const from = a.lane + (right ? a.width : 0);
  const b = points[lo + 1];
  if (!b || a.toNext === 'hold' || ms <= a.ms) return from;
  return from + (b.lane + (right ? b.width : 0) - from) * (ms - a.ms) / (b.ms - a.ms);
}

export function withHand(hands: Hands, hand: Hand, route: SlideRoute): Hands {
  return hand === 0 ? [route, hands[1]] : [hands[0], route];
}

export function joinHands(hands: Hands): SlideRoute {
  return [...hands[0], ...hands[1]].sort((a, b) => a.points[0].ms - b.points[0].ms);
}

function cutPoint(contact: SlideContact, ms: number): SlideContactPoint {
  let next = contact.points.findIndex(point => point.ms > ms);
  if (next < 0) next = contact.points.length;
  const lane = slideEdge(contact, ms);
  return { ms, lane, width: slideEdge(contact, ms, true) - lane, toNext: contact.points[next - 1].toNext };
}

export function replaceSlideContact(route: SlideRoute, contact: SlideContact): SlideRoute {
  const first = contact.points[0].ms;
  const last = end(contact);
  const result: SlideContact[] = [contact];
  for (const old of route) {
    if (end(old) <= first || old.points[0].ms >= last) {
      result.push(old);
      continue;
    }
    if (old.points[0].ms < first) result.push({
      rows: old.rows,
      points: [...old.points.filter(point => point.ms < first), cutPoint(old, first)],
    });
    if (end(old) > last) result.push({
      rows: old.rows,
      points: [cutPoint(old, last), ...old.points.filter(point => point.ms > last)],
    });
  }
  return result.sort((a, b) => a.points[0].ms - b.points[0].ms);
}

export interface SlideStrokePoint { ms: number; lane: number }

type StrokeTiming = { readonly startMs?: number; readonly endMs?: number };

export function drawSlideContact(stroke: readonly SlideStrokePoint[], width: number, rows: SlideRows = 3,
  timing?: StrokeTiming): SlideContact {
  const firstMs = stroke[0].ms;
  const lastMs = stroke[stroke.length - 1].ms;
  const reverse = lastMs < firstMs;
  const start = timing?.startMs ?? snapSlideTime(Math.min(firstMs, lastMs));
  const release = timing?.endMs ?? (firstMs === lastMs ? start + SLIDE_SAMPLE_MS : snapSlideTime(Math.max(firstMs, lastMs)));
  const end = release > start ? release : start + SLIDE_SAMPLE_MS;
  const samples: SlideStrokePoint[] = [];
  for (let i = 0; i < stroke.length; i++) {
    const point = stroke[reverse ? stroke.length - i - 1 : i];
    const ms = !i ? start : i === stroke.length - 1 ? end : slideClamp(snapSlideTime(point.ms), start, end);
    const lane = slideClamp(Math.round(point.lane - width / 2), 0, 16 - width);
    const previous = samples[samples.length - 1];
    if (!previous || ms > previous.ms) samples.push({ ms, lane });
    else if (ms === previous.ms && samples.length > 1) previous.lane = lane;
  }
  if (samples.length === 1) samples.push({ ...samples[0], ms: end });
  // Keep the ends of flat runs and lane changes that a straight segment would hide.
  const keep = new Uint8Array(samples.length);
  keep[0] = keep[samples.length - 1] = 1;
  for (let i = 1; i + 1 < samples.length; i++) {
    const previous = samples[i - 1];
    const sample = samples[i];
    const next = samples[i + 1];
    if (sample.lane === previous.lane && sample.lane !== next.lane && i >= 2 && samples[i - 2].lane === sample.lane ||
        sample.lane === next.lane && sample.lane !== previous.lane && samples[i + 2]?.lane === sample.lane) keep[i] = 1;
  }
  const pending: [number, number][] = [];
  let anchor = 0;
  for (let i = 1; i < keep.length; i++) if (keep[i]) {
    pending.push([anchor, i]);
    anchor = i;
  }
  while (pending.length) {
    const [from, to] = pending.pop()!;
    const a = samples[from], b = samples[to];
    let highest = 0.6;
    let peak = -1;
    for (let i = from + 1; i < to; i++) {
      const ratio = (samples[i].ms - a.ms) / (b.ms - a.ms);
      const error = Math.abs(samples[i].lane - a.lane - ratio * (b.lane - a.lane));
      if (error > highest) { highest = error; peak = i; }
    }
    if (peak < 0) continue;
    keep[peak] = 1;
    pending.push([from, peak], [peak, to]);
  }
  const points: SlideContactPoint[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (keep[i]) points.push({ ...samples[i], width, toNext: 'slide' });
  }
  return { rows, points: points.map((point, i) => ({
    ...point, toNext: points[i + 1]?.lane === point.lane || i === points.length - 1 ? 'hold' : 'slide',
  })) };
}

export function slideDistance(route: SlideRoute): number {
  let distance = 0;
  let previous: SlideContactPoint | undefined;
  for (const contact of route) {
    const { points } = contact;
    const first = points[0];
    let left = first.lane;
    let right = first.lane + first.width;
    if (previous) distance += 2 + Math.max(Math.abs(left - previous.lane), Math.abs(right - previous.lane - previous.width));
    const last = points[points.length - 1];
    for (let sample = Math.floor(first.ms / SLIDE_SAMPLE_MS) + 1; ; sample++) {
      const ms = Math.min(last.ms, sample * SLIDE_SAMPLE_MS);
      const nextLeft = slideEdge(contact, ms);
      const nextRight = slideEdge(contact, ms, true);
      distance += Math.max(Math.abs(nextLeft - left), Math.abs(nextRight - right));
      left = nextLeft;
      right = nextRight;
      if (ms >= last.ms) break;
    }
    previous = last;
  }
  return distance;
}

// null permits helpers. A two-hand draft keeps its HOLD duties even after Clear.
type Revision = { hands: Hands; holdIds: readonly number[] | null };

export class SlideHistory {
  private readonly before: Revision[] = [];
  private readonly after: Revision[] = [];
  private current: Revision;
  constructor(hands: Hands, holdIds: readonly number[] | null = null) {
    this.current = { hands, holdIds };
  }
  get value(): Hands { return this.current.hands; }
  get holdIds(): readonly number[] | null { return this.current.holdIds; }
  get canUndo(): boolean { return !!this.before.length; }
  get canRedo(): boolean { return !!this.after.length; }
  commit(next: Hands, holdIds = this.holdIds): void {
    if (next === this.value && holdIds === this.holdIds) return;
    this.before.push(this.current);
    this.after.length = 0;
    this.current = { hands: next, holdIds };
  }
  shiftTime(deltaMs: number): void {
    if (!deltaMs) return;
    const shifted = new Map<SlideRoute, SlideRoute>();
    const shift = (route: SlideRoute): SlideRoute => {
      const cached = shifted.get(route);
      if (cached) return cached;
      const result = route.map(contact => ({
        ...contact, points: contact.points.map(point => ({ ...point, ms: point.ms + deltaMs })),
      }));
      shifted.set(route, result);
      return result;
    };
    const rebase = (entry: Revision) => { entry.hands = [shift(entry.hands[0]), shift(entry.hands[1])]; };
    rebase(this.current);
    this.before.forEach(rebase);
    this.after.forEach(rebase);
  }
  undo(): void {
    const next = this.before.pop();
    if (next) { this.after.push(this.current); this.current = next; }
  }
  redo(): void {
    const next = this.after.pop();
    if (next) { this.before.push(this.current); this.current = next; }
  }
}

export class SlideRevision {
  private value = 0;
  invalidate(): number { return ++this.value; }
  current(id: number): boolean { return id === this.value; }
}
