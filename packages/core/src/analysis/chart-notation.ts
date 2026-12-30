import { AIR_COLOR_PALETTE } from '../constants.js';
import { quantizeHeight10 } from '../parsers/c2s.js';
import { resTickToMsec } from '../parsers/c2s-time.js';
import type { ChartData, NoteData } from '../types.js';

/** Media time is rounded to the nearest 0.1 ms, well below a judgement frame. */
export const CHART_TIME_QUANTUM_MS = 0.1;
const TIME_SCALE = 10;

export function notationTime(ms: number): number {
  return Math.round(ms * TIME_SCALE) / TIME_SCALE || 0;
}

export interface NotationNote {
  /** Absolute start in chart milliseconds. */
  readonly time: number;
  readonly lane: number;
  readonly width: number;
  readonly type: readonly [NoteData['kind'], boolean, number, number];
  readonly direction: readonly [string, string, string];
  readonly height: readonly number[];
  /** Assigned flow timelines for the head, tail and body nodes. */
  readonly timelines: readonly number[];
  /** Ground and attached-air durations in milliseconds. */
  readonly length: readonly [number, number | null];
  /** Body geometry and attachment roles, with interior times relative to the head. */
  readonly shape: readonly (number | boolean | string | readonly (readonly (number | boolean | null)[])[])[];
}

export type MeterValue = readonly [denominator: number, numerator: number, resetMs?: number];
export type ScrollValue =
  | readonly ['soflan', timelineId: number, rate: number]
  | readonly ['dcm', rate: number]
  | readonly ['area', timelineId: number, lane: number, width: number];

export interface NotationEvent<T> {
  readonly time: number;
  readonly value: T;
}

export interface NotationScroll {
  readonly startMs: number;
  readonly endMs: number;
  readonly value: ScrollValue;
}

export interface ChartNotation {
  /** Notes in canonical order, including duplicate notes. */
  readonly notes: readonly NotationNote[];
  readonly bpm: readonly NotationEvent<number>[];
  readonly meter: readonly NotationEvent<MeterValue>[];
  readonly scroll: readonly NotationScroll[];
  readonly clicks: readonly number[];
  readonly countIn: number;
  readonly audioOffsetMs: number;
}

export function notationTimelines(chart: ChartData): ReadonlyMap<number, number> {
  const ids = new Map<number, number>();
  if (chart.header.format !== 'sus') return ids;
  // SUS assigns numeric IDs in definition order, regardless of the source timeline name.
  const definitions = new Map<number, [number, number, number][]>();
  for (const iv of chart.soflanIntervals) {
    if (!iv.timelineId || iv.speedRate === 1) continue;
    const rows = definitions.get(iv.timelineId) ?? [];
    rows.push([notationTime(iv.startMs), notationTime(iv.endMs), iv.speedRate]);
    definitions.set(iv.timelineId, rows);
  }
  const sorted = [...definitions].map(([id, rows]) => ({ id, key: JSON.stringify(byKey(rows)) }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  let index = 1;
  let prior: string | undefined;
  for (const { id, key } of sorted) {
    if (key !== prior) index++;
    ids.set(id, index);
    prior = key;
  }
  const defaultId = chart.soflanIntervals.some(iv => iv.timelineId === 0 && iv.speedRate !== 1) ? 1 : 0;
  for (const n of chart.notes) {
    const ensure = (id: number) => { if (id !== 0 && !ids.has(id)) ids.set(id, defaultId); };
    ensure(n.timelineId);
    ensure(n.endTimelineId);
    for (const nodes of [n.slideNodes, n.airHoldNodes, n.airSlideNodes, n.airCrushNodes]) {
      for (const node of nodes ?? []) ensure(node.timelineId);
    }
  }
  return ids;
}

/** Decode the chart color before comparing AIR and ALD geometry or attachment keys. */
export function decodeChartAirColor(color: string | undefined, ladder = false): string {
  if (!color) return 'DEF';
  if (ladder) return Object.hasOwn(AIR_COLOR_PALETTE, color) ? color : 'DEF';
  return color === 'GRN' || color === 'PNK' ? color : 'DEF';
}

function arcadeHeight(height: number): number {
  const value = quantizeHeight10(height);
  return value >= -2147483648 && value <= 2147483647 ? value : -2147483648;
}

export function normalizeNotationNote(note: NoteData, ids?: ReadonlyMap<number, number>, c2s = false): NotationNote {
  const relative = (time: number) => notationTime(time - note.msec);
  const slide = note.slideNodes?.slice(1);
  const airHold = note.airHoldNodes;
  const airSlide = note.airSlideNodes;
  const crush = note.airCrushNodes;
  const timeline = (id: number) => ids?.get(id) ?? id;
  const timelines = [timeline(note.timelineId), timeline(note.endTimelineId)];
  for (const nodes of [slide, airHold, airSlide, crush]) {
    if (!nodes) continue;
    let prior = timeline(note.timelineId);
    for (const node of nodes) {
      const id = timeline(node.timelineId);
      if (id === prior) continue;
      timelines.push(relative(node.msec), id);
      prior = id;
    }
  }
  return {
    time: notationTime(note.msec),
    lane: note.lane,
    width: note.width,
    type: [note.kind, note.isEx, note.slideMode ?? 0, note.airType],
    direction: [note.airDirection ?? (note.airType ? 'AIR' : ''),
      c2s ? '' : note.flickDirection ?? '', note.isEx ? note.exDirection ?? 'UP' : ''],
    height: [...(airSlide?.map(node => c2s ? arcadeHeight(node.height) : node.height) ?? []),
      ...(crush?.map(node => c2s ? arcadeHeight(node.height) : node.height) ?? [])],
    timelines,
    length: [relative(note.endMsec), note.airEndMsec === undefined ? null : relative(note.airEndMsec)],
    shape: [
      note.endLane - note.lane, note.endWidth - note.width, note.airEndAction ?? false,
      note.airType ? (c2s ? decodeChartAirColor(note.airColor) : note.airColor ?? 'DEF') : '',
      crush ? (c2s ? decodeChartAirColor(note.airCrushColor, true) : note.airCrushColor ?? 'DEF') : '',
      note.airCrushDensity ?? 0,
      slide?.map((n, i) => [i === slide.length - 1 ? null : relative(n.msec),
        n.lane - note.lane, n.width - note.width, n.isRelay]) ?? [],
      airHold?.map((n, i) => [i === airHold.length - 1 ? null : relative(n.msec), n.hasAction]) ?? [],
      airSlide?.map((n, i) => [i === airSlide.length - 1 ? null : relative(n.msec),
        n.lane - note.lane, n.width - note.width, n.isRelay]) ?? [],
      crush?.map((n, i) => [i === crush.length - 1 ? null : relative(n.msec),
        n.lane - note.lane, n.width - note.width]) ?? [],
    ],
  };
}

function byKey<T>(values: readonly T[]): T[] {
  return values.map(value => ({ value, key: JSON.stringify(value) }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map(entry => entry.value);
}

function compactEvents<T>(events: NotationEvent<T>[]): NotationEvent<T>[] {
  return events.sort((a, b) => a.time - b.time)
    .filter((event, i) => event.time !== events[i + 1]?.time)
    .filter((event, i, all) => i === 0 || JSON.stringify(all[i - 1].value) !== JSON.stringify(event.value));
}

function normalizeMeter(chart: ChartData, time: (tick: number) => number): NotationEvent<MeterValue>[] {
  const res = chart.header.resolution;
  const [denom, num] = chart.header.metDef;
  const marks = [
    { resTick: 0, denom, num, barTicks: Math.round(res * num / denom) },
    ...chart.meters.map(m => ({ ...m, resTick: m.bar * res + m.tick })),
  ].sort((a, b) => a.resTick - b.resTick);
  const result: NotationEvent<MeterValue>[] = [];
  let prior: typeof marks[number] | undefined;
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (m.resTick === marks[i + 1]?.resTick) continue;
    const repeated = prior && m.denom === prior.denom && m.num === prior.num;
    if (prior && repeated && (m.resTick - prior.resTick) % Math.max(1, prior.barTicks) === 0) continue;
    const at = time(m.resTick);
    result.push({ time: at, value: repeated ? [m.denom, m.num, at] : [m.denom, m.num] });
    prior = m;
  }
  return result;
}

export function normalizeDcm(chart: ChartData, time = notationTime): NotationScroll[] {
  const intervals = chart.dcmIntervals.filter(iv => iv.rate !== 0)
    .map(iv => ({ start: time(iv.startMs), end: time(iv.endMs), rate: Math.fround(iv.rate) }))
    .filter(iv => iv.start < iv.end);
  if (!intervals.length) return [];
  const times = [...new Set(intervals.flatMap(iv => [iv.start, iv.end]))].sort((a, b) => a - b);
  const indices = new Map(times.map((time, i) => [time, i]));
  const next = Int32Array.from(times, (_, i) => i);
  const rates = new Float32Array(times.length - 1).fill(1);
  function firstFree(i: number): number {
    while (next[i] !== i) {
      next[i] = next[next[i]];
      i = next[i];
    }
    return i;
  }
  // The engine uses the first nonzero DCM. Assign each elementary span once in that order.
  for (const iv of intervals) {
    const end = indices.get(iv.end)!;
    for (let i = firstFree(indices.get(iv.start)!); i < end; i = next[i]) {
      rates[i] = iv.rate;
      next[i] = firstFree(i + 1);
    }
  }
  const result: NotationScroll[] = [];
  for (let i = 0; i < rates.length;) {
    const start = i++;
    while (i < rates.length && rates[i] === rates[start]) i++;
    if (rates[start] !== 1) result.push({ startMs: times[start], endMs: times[i], value: ['dcm', rates[start]] });
  }
  return result;
}

export function normalizeChartControls(chart: ChartData, ids = notationTimelines(chart)): Omit<ChartNotation, 'notes'> {
  const time = (tick: number) => notationTime(resTickToMsec(chart.bpmTable, tick, chart.header.resolution));
  const bpm = compactEvents(chart.bpmTable.map(b => ({ time: notationTime(b.msec), value: b.bpm })));
  const meter = normalizeMeter(chart, time);
  const timelineOwners = new Map<number, number>();
  const scroll: NotationScroll[] = [];
  for (const s of chart.soflanIntervals) {
    if (s.speedRate === 1) continue;
    const id = ids.get(s.timelineId) ?? s.timelineId;
    const owner = timelineOwners.get(id);
    if (owner !== undefined && owner !== s.timelineId) continue;
    timelineOwners.set(id, s.timelineId);
    scroll.push({ startMs: notationTime(s.startMs), endMs: notationTime(s.endMs), value: ['soflan', id, s.speedRate] });
  }
  scroll.push(
    ...normalizeDcm(chart),
    ...chart.slideAreas.map((s): NotationScroll => ({
      startMs: time(s.startBeat), endMs: time(s.endBeat), value: ['area', s.patternId, s.lane, s.width],
    })),
  );
  return {
    bpm, meter, scroll: byKey(scroll),
    clicks: chart.clicks.map(notationTime).sort((a, b) => a - b),
    countIn: chart.header.clkDef,
    audioOffsetMs: notationTime(chart.header.waveOffsetMs ?? 0),
  };
}

/** Canonical parsed notation without file metadata, source ticks, record IDs or authoring resolution. */
export function normalizeChartNotation(chart: ChartData): ChartNotation {
  const ids = notationTimelines(chart);
  const notes = byKey(chart.notes.map(note => normalizeNotationNote(note, ids, chart.header.format === 'c2s')))
    .sort((a, b) => a.time - b.time || a.lane - b.lane || a.width - b.width);
  return { notes, ...normalizeChartControls(chart, ids) };
}

export interface ChartFingerprints {
  readonly time: string;
  readonly lane: string;
  readonly width: string;
  readonly type: string;
  readonly direction: string;
  readonly height: string;
  readonly length: string;
  readonly shape: string;
  readonly bpm: string;
  readonly meter: string;
  readonly scroll: string;
  readonly cues: string;
  readonly total: string;
}

function fingerprint(value: unknown): string {
  const input = JSON.stringify(value);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Diagnostic fingerprints. Each note field is a multiset; total also preserves field association. */
export function fingerprintChartNotation(notation: ChartNotation): ChartFingerprints {
  const field = (key: keyof NotationNote) => fingerprint(byKey(notation.notes.map(note => note[key])));
  return {
    time: field('time'), lane: field('lane'), width: field('width'), type: field('type'),
    direction: field('direction'), height: field('height'), length: field('length'), shape: field('shape'),
    bpm: fingerprint(notation.bpm), meter: fingerprint(notation.meter), scroll: fingerprint([notation.scroll, byKey(notation.notes.map(n => n.timelines))]),
    cues: fingerprint([notation.clicks, notation.countIn, notation.audioOffsetMs]),
    total: fingerprint(notation),
  };
}
