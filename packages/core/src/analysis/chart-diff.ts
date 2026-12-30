import type { ChartData, NoteData } from '../types.js';
import { findChartShifts, type ChartShift } from './chart-diff-shifts.js';
import {
  normalizeChartControls, normalizeNotationNote, notationTime, notationTimelines,
  type MeterValue, type NotationEvent, type NotationNote, type NotationScroll, type ScrollValue,
} from './chart-notation.js';

export type { ChartShift } from './chart-diff-shifts.js';

export type NoteChangeKind =
  | 'added' | 'removed' | 'time' | 'lane' | 'width' | 'type' | 'direction' | 'height' | 'length' | 'shape' | 'timeline';
export type ChartChangeKind = NoteChangeKind | 'shift' | 'bpm' | 'meter' | 'scroll' | 'cues';

export interface ChartNoteRef {
  /** Index in ChartData.notes on the indicated side. */
  readonly index: number;
  readonly startMs: number;
  /** Includes an attached AIR body when present. */
  readonly endMs: number;
  readonly lane: number;
  readonly width: number;
  /** Ground tail footprint. */
  readonly endLane: number;
  readonly endWidth: number;
}

export interface ChartNoteChange {
  /** How far the surroundings of `before` moved. Its place on the newer chart is `before.startMs + shiftMs`. */
  readonly shiftMs: number;
  readonly before: ChartNoteRef | null;
  readonly after: ChartNoteRef | null;
  readonly changes: readonly NoteChangeKind[];
}

export interface ChartValueChange<T> {
  /** Half-open interval in the shared chart clock. */
  readonly startMs: number;
  readonly endMs: number;
  readonly before: T;
  readonly after: T;
}

/**
 * Navigation range on the after chart's clock. Before-side notes in shifted
 * segments are translated by that segment's offset.
 * Grouping uses note onsets and the starts of shifts and control intervals.
 * The bounds also cover the full extents of individual note edits in the group.
 */
export interface ChartChangeRegion {
  readonly startMs: number;
  readonly endMs: number;
  /** Number of note change records and shifted notes in this region, counted once. */
  readonly noteCount: number;
  readonly counts: Readonly<Partial<Record<ChartChangeKind, number>>>;
  /** The same place on the clock of the older chart. */
  readonly before: { readonly startMs: number; readonly endMs: number };
  /** Indices into `notes` and `shifts` of the difference. */
  readonly notes: readonly number[];
  readonly shifts: readonly number[];
}

export interface ChartCues {
  readonly clicks: readonly number[];
  readonly countIn: number;
  readonly audioOffsetMs: number;
}

export interface ChartDiff {
  readonly notes: readonly ChartNoteChange[];
  readonly shifts: readonly ChartShift[];
  readonly bpm: readonly ChartValueChange<number | null>[];
  readonly meter: readonly ChartValueChange<MeterValue | null>[];
  /** Active differing flow commands. Commands identical on both sides are omitted. */
  readonly scroll: readonly ChartValueChange<readonly ScrollValue[]>[];
  readonly cues: { readonly before: ChartCues; readonly after: ChartCues } | null;
  readonly regions: readonly ChartChangeRegion[];
  /** One count per record and kind. Categories absent from the result are omitted. */
  readonly summary: Readonly<Partial<Record<ChartChangeKind, number>>>;
}

interface IndexedNote {
  index: number;
  source: NoteData;
  content?: NotationNote;
  time: number;
  type: NotationNote['type'];
  shifted: boolean;
  body?: string;
}

function noteRef(notes: readonly NoteData[], index: number): ChartNoteRef {
  const n = notes[index];
  return { index, startMs: n.msec, endMs: Math.max(n.endMsec, n.airEndMsec ?? n.endMsec),
    lane: n.lane, width: n.width, endLane: n.endLane, endWidth: n.endWidth };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameType(a: NotationNote['type'], b: NotationNote['type']): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function chartNoteChanges(
  before: ChartData, after: ChartData, left: readonly IndexedNote[], right: readonly IndexedNote[],
  beforeIds: ReadonlyMap<number, number>, afterIds: ReadonlyMap<number, number>,
): Omit<ChartNoteChange, 'shiftMs'>[] {
  const result: Omit<ChartNoteChange, 'shiftMs'>[] = [];
  const takenA = new Uint8Array(left.length);
  const takenB = new Uint8Array(right.length);
  function pair(a: IndexedNote, b: IndexedNote) {
    takenA[a.index] = takenB[b.index] = 1;
    const x = a.content ??= normalizeNotationNote(a.source, beforeIds, before.header.format === 'c2s');
    const y = b.content ??= normalizeNotationNote(b.source, afterIds, after.header.format === 'c2s');
    const changes: NoteChangeKind[] = [];
    if (Math.abs(a.time - b.time) > (a.shifted ? 0.100001 : 0)) changes.push('time');
    if (x.lane !== y.lane) changes.push('lane');
    if (x.width !== y.width) changes.push('width');
    if (!sameType(x.type, y.type)) changes.push('type');
    for (const key of ['direction', 'height', 'length', 'shape'] as const) {
      if (!same(x[key], y[key])) changes.push(key);
    }
    if (!same(x.timelines, y.timelines)) changes.push('timeline');
    if (changes.length) result.push({ before: noteRef(before.notes, a.index), after: noteRef(after.notes, b.index), changes });
  }

  function match(key: (n: IndexedNote) => string, preferExact = false) {
    const buckets = new Map<string, { left: IndexedNote[]; right: IndexedNote[] }>();
    for (const n of right) {
      if (takenB[n.index]) continue;
      const k = key(n);
      const bucket = buckets.get(k);
      if (bucket) bucket.right.push(n);
      else buckets.set(k, { left: [], right: [n] });
    }
    for (const n of left) {
      if (!takenA[n.index]) buckets.get(key(n))?.left.push(n);
    }
    for (const { left: a, right: b } of buckets.values()) {
      if (!a.length) continue;
      if (preferExact && a.length + b.length > 2) {
        const exact = new Map<string, IndexedNote[]>();
        for (const n of b) {
          const content = n.content ??= normalizeNotationNote(n.source, afterIds, after.header.format === 'c2s');
          const k = JSON.stringify({ ...content, time: n.time });
          const bucket = exact.get(k);
          if (bucket) bucket.push(n);
          else exact.set(k, [n]);
        }
        for (const n of a) {
          const content = n.content ??= normalizeNotationNote(n.source, beforeIds, before.header.format === 'c2s');
          const k = JSON.stringify({ ...content, time: n.time });
          const m = exact.get(k)?.pop();
          if (m) pair(n, m);
        }
      }
      let j = 0;
      for (const n of a) {
        if (takenA[n.index]) continue;
        while (j < b.length && takenB[b[j].index]) j++;
        if (j === b.length) break;
        pair(n, b[j++]);
      }
    }
  }
  match(n => `${n.time}/${n.source.lane}/${n.source.width}/${n.type.join('/')}`, true);
  match(n => `${n.time}/${n.source.lane}`);
  match(n => `${n.time}/${n.source.width}/${n.type.join('/')}`);
  match(n => `${n.time}/${n.type.join('/')}`);
  match(n => String(n.time));

  const candidates = right.filter(n => !takenB[n.index]);
  for (const a of left) {
    if (takenA[a.index]) continue;
    let low = 0;
    let high = candidates.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (candidates[mid].time < a.time) low = mid + 1;
      else high = mid;
    }
    let best: IndexedNote | undefined;
    let cost = Infinity;
    // A fixed neighborhood keeps dense chords and unrelated rewrites bounded.
    for (let i = Math.max(0, low - 16); i < Math.min(candidates.length, low + 16); i++) {
      const b = candidates[i];
      if (takenB[b.index]) continue;
      const dt = Math.abs(a.time - b.time);
      const dl = Math.abs(a.source.lane - b.source.lane);
      if (dt > 125 || dt > 0.100001 && dl > 4) continue;
      const typeChanged = !sameType(a.type, b.type);
      if (dt > 0.100001 && typeChanged && dl !== 0) continue;
      const score = dt + dl * 12 + Math.abs(a.source.width - b.source.width) * 4 + (typeChanged ? 24 : 0);
      if (score < cost) { best = b; cost = score; }
    }
    if (best) pair(a, best);
  }

  const unpairedBefore = left.filter(n => !takenA[n.index]);
  const unpairedAfter = candidates.filter(n => !takenB[n.index]);
  if (unpairedBefore.length === 1 && unpairedAfter.length === 1) {
    const [a] = unpairedBefore;
    const [b] = unpairedAfter;
    if (a.source.lane === b.source.lane && a.source.width === b.source.width &&
        sameType(a.type, b.type) && same(normalizeNotationNote(a.source, beforeIds, before.header.format === 'c2s').shape, normalizeNotationNote(b.source, afterIds, after.header.format === 'c2s').shape)) pair(a, b);
  }
  for (const n of unpairedBefore) if (!takenA[n.index]) result.push({ before: noteRef(before.notes, n.index), after: null, changes: ['removed'] });
  for (const n of right) if (!takenB[n.index]) result.push({ before: null, after: noteRef(after.notes, n.index), changes: ['added'] });
  return result.sort((a, b) => noteStart(a) - noteStart(b) ||
    (a.before?.index ?? Infinity) - (b.before?.index ?? Infinity) || (a.after?.index ?? 0) - (b.after?.index ?? 0));
}

function noteStart(change: Pick<ChartNoteChange, 'before' | 'after'>): number {
  return Math.min(change.before?.startMs ?? Infinity, change.after?.startMs ?? Infinity);
}

function appendChange<T>(changes: ChartValueChange<T>[], startMs: number, endMs: number, before: T, after: T) {
  if (same(before, after)) return;
  const last = changes[changes.length - 1];
  if (last?.endMs === startMs && same(last.before, before) && same(last.after, after)) {
    changes[changes.length - 1] = { ...last, endMs };
  } else changes.push({ startMs, endMs, before, after });
}

function shiftOffsetAt(shifts: readonly ChartShift[], time: number): number {
  if (shifts[0]?.wholeChart) return shifts[0].offsetMs;
  let low = 0;
  let high = shifts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (shifts[mid].endMs < time) low = mid + 1;
    else high = mid;
  }
  const shift = shifts[low];
  return shift && time >= shift.startMs ? shift.offsetMs : 0;
}

function shiftTime(shifts: readonly ChartShift[], time: number): number {
  return notationTime(time + shiftOffsetAt(shifts, time));
}

function preserveStationaryNotes(
  left: readonly IndexedNote[], right: readonly IndexedNote[], shifts: readonly ChartShift[],
): Set<number> {
  const retained = new Set<number>();
  if (!shifts.length) return retained;
  const key = (n: IndexedNote, time: number) =>
    `${time}/${n.source.lane}/${n.source.width}/${n.type.join('/')}/${n.body ?? ''}`;
  const remaining = new Map<string, number>();
  for (const n of right) {
    const k = key(n, n.time);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
  }
  const claim = (n: IndexedNote, time: number) => {
    const k = key(n, time);
    const count = remaining.get(k) ?? 0;
    if (!count) return false;
    remaining.set(k, count - 1);
    return true;
  };
  const moved = left.map(n => {
    const offset = shiftOffsetAt(shifts, n.time);
    if (!offset) return false;
    const target = notationTime(n.time + offset);
    return claim(n, target) || claim(n, notationTime(target - 0.1)) || claim(n, notationTime(target + 0.1));
  });
  for (let i = 0; i < left.length; i++) {
    const n = left[i];
    if (!moved[i] && claim(n, n.time) && shiftOffsetAt(shifts, n.time)) retained.add(n.index);
  }
  return retained;
}

function alignShifted<T>(
  before: readonly T[], after: readonly T[], shifts: readonly ChartShift[], translate: (value: T) => T,
): readonly T[] {
  if (!shifts.length) return before;
  const available = new Map<string, number>();
  for (const value of after) {
    const key = JSON.stringify(value);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  const reserve = (key: string) => {
    const count = available.get(key) ?? 0;
    if (!count) return false;
    available.set(key, count - 1);
    return true;
  };
  const stationary = before.map(value => reserve(JSON.stringify(value)));
  return before.map((value, i) => {
    if (stationary[i]) return value;
    const shifted = translate(value);
    return reserve(JSON.stringify(shifted)) ? shifted : value;
  });
}

function alignShiftedScroll(
  before: readonly NotationScroll[], after: readonly NotationScroll[], shifts: readonly ChartShift[],
): readonly NotationScroll[] {
  if (!shifts.length) return before;
  const intervalKey = (iv: NotationScroll) => JSON.stringify(
    [iv.startMs, iv.endMs, iv.value[0], iv.value[0] === 'dcm' ? null : iv.value[1]],
  );
  const exact = new Map<string, number[]>();
  const positions = new Map<string, number[]>();
  const used = new Uint8Array(after.length);
  for (let i = 0; i < after.length; i++) {
    for (const [map, key] of [[exact, JSON.stringify(after[i])], [positions, intervalKey(after[i])]] as const) {
      const bucket = map.get(key) ?? [];
      bucket.push(i);
      map.set(key, bucket);
    }
  }
  const claim = (map: Map<string, number[]>, key: string) => {
    const bucket = map.get(key);
    while (bucket?.length) {
      const i = bucket.pop()!;
      if (!used[i]) { used[i] = 1; return true; }
    }
    return false;
  };
  const assigned = before.map(iv => claim(exact, JSON.stringify(iv)));
  const result = [...before];
  for (let i = 0; i < before.length; i++) {
    if (assigned[i]) continue;
    const iv = before[i];
    const startOffset = shiftOffsetAt(shifts, iv.startMs);
    const endOffset = shiftOffsetAt(shifts, iv.endMs);
    const offsets = [[startOffset, startOffset], [endOffset, endOffset], [startOffset, endOffset]];
    for (const [start, end] of offsets) {
      if (!start && !end) continue;
      const moved = { ...iv, startMs: notationTime(iv.startMs + start), endMs: notationTime(iv.endMs + end) };
      if (!claim(positions, intervalKey(moved))) continue;
      result[i] = moved;
      break;
    }
  }
  return result;
}

function diffEvents<T>(a: readonly NotationEvent<T>[], b: readonly NotationEvent<T>[], end: number): ChartValueChange<T | null>[] {
  const changes: ChartValueChange<T | null>[] = [];
  let i = 0;
  let j = 0;
  let x: T | null = null;
  let y: T | null = null;
  while (i < a.length || j < b.length) {
    const time = Math.min(a[i]?.time ?? Infinity, b[j]?.time ?? Infinity);
    while (a[i]?.time === time) x = a[i++].value;
    while (b[j]?.time === time) y = b[j++].value;
    appendChange(changes, time, Math.min(a[i]?.time ?? end, b[j]?.time ?? end), x, y);
  }
  return changes;
}

function diffScroll(a: readonly NotationScroll[], b: readonly NotationScroll[]): ChartValueChange<readonly ScrollValue[]>[] {
  const changes: ChartValueChange<readonly ScrollValue[]>[] = [];
  if (same(a, b)) return changes;
  const remaining = new Map<string, number>();
  for (const s of b) {
    const key = JSON.stringify(s);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const common = new Map<string, number>();
  const endpoints: { time: number; side: number; key: string; value: ScrollValue; delta: number }[] = [];
  const add = (s: NotationScroll, side: number) => {
    const key = JSON.stringify(s.value);
    endpoints.push({ time: s.startMs, side, key, value: s.value, delta: 1 },
      { time: s.endMs, side, key, value: s.value, delta: -1 });
  };
  for (const s of a) {
    const key = JSON.stringify(s);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
      common.set(key, (common.get(key) ?? 0) + 1);
    } else add(s, 0);
  }
  for (const s of b) {
    const key = JSON.stringify(s);
    const count = common.get(key) ?? 0;
    if (count > 0) common.set(key, count - 1);
    else add(s, 1);
  }
  const active = [new Map<string, { count: number; value: ScrollValue }>(), new Map<string, { count: number; value: ScrollValue }>()];
  endpoints.sort((x, y) => x.time - y.time);
  for (let i = 0; i < endpoints.length;) {
    const time = endpoints[i].time;
    do {
      const e = endpoints[i++];
      const set = active[e.side];
      const count = (set.get(e.key)?.count ?? 0) + e.delta;
      if (count) set.set(e.key, { count, value: e.value });
      else set.delete(e.key);
    } while (endpoints[i]?.time === time);
    if (i === endpoints.length) break;
    const [x, y] = active.map(set => [...set.keys()].sort().flatMap(key => {
      const { count, value } = set.get(key)!;
      return Array<ScrollValue>(count).fill(value);
    }));
    appendChange(changes, time, endpoints[i].time, x, y);
  }
  return changes;
}

interface RegionEntry {
  startMs: number;
  endMs: number;
  kinds: readonly ChartChangeKind[];
  noteIndices?: readonly number[];
  added?: boolean;
  /** Extent on the older chart, when something there takes part. */
  before?: readonly [number, number];
  note?: number;
  shift?: number;
}

/** The older time behind a newer one, for edits without anything on the older chart. */
function unshiftTime(shifts: readonly ChartShift[], time: number): number {
  for (const { startMs, endMs, offsetMs } of shifts) {
    if (time >= startMs + offsetMs && time <= endMs + offsetMs) return notationTime(time - offsetMs);
  }
  // Inserted time has no place of its own: use the seam.
  const seam = shifts.find(({ startMs, endMs }) => time >= startMs && time <= endMs);
  return seam ? seam.offsetMs > 0 ? seam.startMs : seam.endMs : time;
}

function groupRegions(entries: RegionEntry[], shifts: readonly ChartShift[]): Pick<ChartDiff, 'regions' | 'summary'> {
  entries.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const regions: ChartChangeRegion[] = [];
  const summary: Partial<Record<ChartChangeKind, number>> = {};
  for (let i = 0; i < entries.length;) {
    const startMs = entries[i].startMs;
    let endMs = entries[i].endMs;
    let added = 0;
    const affected = new Set<number>();
    const counts: Partial<Record<ChartChangeKind, number>> = {};
    const notes: number[] = [];
    const moved: number[] = [];
    let from = Infinity;
    let to = -Infinity;
    do {
      const e = entries[i++];
      endMs = Math.max(endMs, e.endMs);
      if (e.added) added++;
      if (e.note !== undefined) notes.push(e.note);
      if (e.shift !== undefined) moved.push(e.shift);
      if (e.before) {
        from = Math.min(from, e.before[0]);
        to = Math.max(to, e.before[1]);
      }
      for (const index of e.noteIndices ?? []) affected.add(index);
      for (const kind of e.kinds) {
        counts[kind] = (counts[kind] ?? 0) + 1;
        summary[kind] = (summary[kind] ?? 0) + 1;
      }
    } while (entries[i] && entries[i].startMs <= entries[i - 1].startMs + 500);
    if (from > to) {
      from = unshiftTime(shifts, startMs);
      to = Math.max(from, unshiftTime(shifts, endMs));
    }
    regions.push({
      startMs, endMs, noteCount: affected.size + added, counts, before: { startMs: from, endMs: to }, notes, shifts: moved,
    });
  }
  return { regions, summary };
}

/** Compare parsed charts. Pairing is deterministic and favors matching heads over nearby edits. */
export function diffCharts(before: ChartData, after: ChartData): ChartDiff {
  const beforeIds = notationTimelines(before);
  const afterIds = notationTimelines(after);
  const index = (notes: readonly NoteData[]): IndexedNote[] => notes.map((source, i): IndexedNote => ({
    index: i, source, time: notationTime(source.msec), shifted: false,
    type: [source.kind, source.isEx, source.slideMode ?? 0, source.airType],
  })).sort((a, b) => a.time - b.time || a.source.lane - b.source.lane || a.index - b.index);
  const left = index(before.notes);
  const right = index(after.notes);
  const onsets = (notes: IndexedNote[], resolution: number) => notes.map(n => {
    const s = n.source;
    const relative = (tick: number) => (tick - s.resTick) / resolution;
    if (s.endResTick !== s.resTick || s.airEndResTick !== undefined || s.slideNodes || s.airCrushNodes) {
      n.body = JSON.stringify([
        relative(s.endResTick), s.endLane, s.endWidth,
        s.airEndResTick === undefined ? null : relative(s.airEndResTick),
        s.slideNodes?.map(x => [relative(x.resTick), x.lane, x.width, x.isRelay]),
        s.airHoldNodes?.map(x => [relative(x.resTick), x.hasAction]),
        s.airSlideNodes?.map(x => [relative(x.resTick), x.lane, x.width, x.height10, x.isRelay]),
        s.airCrushNodes?.map(x => [relative(x.resTick), x.lane, x.width, x.height10]),
      ]);
    }
    return { time: n.time, lane: s.lane, width: s.width, type: n.type, body: n.body ?? '' };
  });
  const shifts = left.length === right.length && left.every((n, i) => n.time === right[i].time) ? [] :
    findChartShifts(onsets(left, before.header.resolution), onsets(right, after.header.resolution));
  const retained = preserveStationaryNotes(left, right, shifts);
  const entries: RegionEntry[] = [];
  const offsets = new Float64Array(left.length);
  let i = 0;
  for (let slot = 0; slot < shifts.length; slot++) {
    const shift = shifts[slot];
    while (i < left.length && left[i].time < shift.startMs) i++;
    const noteIndices: number[] = [];
    let first = Infinity;
    let last = -Infinity;
    while (i < left.length && left[i].time <= shift.endMs) {
      const note = left[i++];
      if (retained.has(note.index)) continue;
      first = Math.min(first, note.time);
      last = Math.max(last, note.time);
      note.time = notationTime(note.time + shift.offsetMs);
      note.shifted = true;
      offsets[note.index] = shift.offsetMs;
      noteIndices.push(note.index);
    }
    if (shift.wholeChart && noteIndices.length !== left.length) {
      shifts[slot] = { ...shift, startMs: first, endMs: last, wholeChart: false };
    }
    const startMs = notationTime(first + shift.offsetMs);
    entries.push({ startMs, endMs: startMs, kinds: ['shift'], noteIndices, before: [first, first], shift: slot });
  }
  const notes = chartNoteChanges(before, after, left, right, beforeIds, afterIds)
    .map((note): ChartNoteChange => ({ ...note, shiftMs: note.before ? offsets[note.before.index] : 0 }));
  const x = normalizeChartControls(before, beforeIds);
  const y = normalizeChartControls(after, afterIds);
  const end = Math.max(before.finalMsec, after.finalMsec, x.bpm.at(-1)?.time ?? 0, y.bpm.at(-1)?.time ?? 0,
    x.meter.at(-1)?.time ?? 0, y.meter.at(-1)?.time ?? 0);
  const alignEvents = <T>(a: readonly NotationEvent<T>[], b: readonly NotationEvent<T>[]) =>
    [...alignShifted(a, b, shifts, event => ({ ...event, time: shiftTime(shifts, event.time) }))]
      .sort((a, b) => a.time - b.time);
  const bpm = diffEvents(alignEvents(x.bpm, y.bpm), y.bpm, end);
  const meterBefore = [...alignShifted(x.meter, y.meter, shifts, ({ time, value }) => {
    const at = shiftTime(shifts, time);
    return { time: at, value: value.length === 3 ? [value[0], value[1], at] as const : value };
  })].sort((a, b) => a.time - b.time);
  const meter = diffEvents(meterBefore, y.meter, end);
  const scroll = diffScroll(alignShiftedScroll(x.scroll, y.scroll, shifts), y.scroll);
  const cue = ({ clicks, countIn, audioOffsetMs }: typeof x): ChartCues => ({ clicks, countIn, audioOffsetMs });
  const cueBefore = { ...cue(x), clicks: [...alignShifted(x.clicks, y.clicks, shifts, t => shiftTime(shifts, t))]
    .sort((a, b) => a - b) };
  const cues = same(cueBefore, cue(y)) ? null : { before: cue(x), after: cue(y) };

  for (const [slot, note] of notes.entries()) {
    const startMs = Math.min((note.before?.startMs ?? Infinity) + note.shiftMs, note.after?.startMs ?? Infinity);
    const endMs = Math.max((note.before?.endMs ?? -Infinity) + note.shiftMs, note.after?.endMs ?? -Infinity);
    entries.push({ startMs, endMs, kinds: note.changes,
      noteIndices: note.before ? [note.before.index] : undefined, added: note.before === null,
      before: note.before ? [note.before.startMs, note.before.endMs] : undefined, note: slot });
  }
  for (const [kind, intervals] of [['bpm', bpm], ['meter', meter], ['scroll', scroll]] as const) {
    for (const iv of intervals) entries.push({ startMs: iv.startMs, endMs: iv.startMs, kinds: [kind] });
  }
  if (cues) {
    const tally = new Map<number, number>();
    for (const t of cueBefore.clicks) tally.set(t, (tally.get(t) ?? 0) + 1);
    for (const t of cues.after.clicks) tally.set(t, (tally.get(t) ?? 0) - 1);
    const changed = [...tally].filter(([, count]) => count !== 0).map(([time]) => time);
    for (const time of changed.length ? changed : [0]) entries.push({ startMs: time, endMs: time, kinds: ['cues'] });
  }
  return { notes, shifts, bpm, meter, scroll, cues, ...groupRegions(entries, shifts) };
}
