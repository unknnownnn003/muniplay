import { JUDGE_TIMING_PRESETS, type TapJudgeWindow } from '../constants.js';
import { buildSlideContactAreas } from '../kinematics.js';
import { transformChartMirror } from '../mirror.js';
import { normalizePlayOptions, type PlayOptions } from '../options.js';
import { judgeTargetFrame, LaneArbiter, selectHeadWindow } from '../simulation/arbiter.js';
import { getExpandedFlickBounds, type ExpandedFlickBounds } from '../simulation/judge.js';
import { SimulationEngine } from '../simulation/engine.js';
import { isAirHoldNote } from '../simulation/keep-checkpoints.js';
import type { ChartData, JudgeTick, NoteData } from '../types.js';

export interface GroundTick {
  tick: JudgeTick;
  index: number;
  target: number;
  from: number;
  to: number;
  keys: number;
  window: TapJudgeWindow | null;
  firstKeep: boolean;
  flick?: ExpandedFlickBounds;
}

export interface GroundNote {
  note: NoteData;
  ticks: GroundTick[];
  start: number;
  end: number;
  from: number;
  to: number;
  keys: number;
  area?: Float32Array;
  trigger?: Float32Array;
  checkpoints?: Float64Array;
  settleBy?: Float64Array;
}

export function keySpan(left: number, right: number): number {
  const lo = Math.max(0, Math.floor(left));
  const hi = Math.min(16, Math.ceil(right));
  return hi > lo ? (1 << hi) - (1 << lo) : 0;
}

export function areaAt(triples: Float32Array | undefined, play: number, fallback: number): number {
  if (!triples) return fallback;
  let keys = 0;
  for (let i = 0; i < triples.length; i += 3) {
    if (play >= triples[i + 1] && play <= triples[i + 2]) keys |= triples[i];
  }
  return keys;
}

export function isKeep(tick: GroundTick): boolean {
  return tick.tick.category === 'HOLD_TICK' || tick.tick.category === 'SLIDE_TICK';
}

export const PRE_ROLL = 20;
const BUCKET = 64;
const MAX_BUCKET_SPAN = 160;

export function prepareSlideContext(baseChart: ChartData, playOptions?: Partial<PlayOptions>) {
  const options = normalizePlayOptions(playOptions);
  const chart = options.mirror ? transformChartMirror(baseChart) : baseChart;
  options.mirror = false;
  options.trackSkip = 'OFF';
  const preset = JUDGE_TIMING_PRESETS[options.judgePreset];
  const offset = Math.fround(options.offsetB);
  const media = options.applyOffsetA ? Math.fround(options.offsetA) : 0;
  const arbiter = new LaneArbiter();
  arbiter.configure(chart.judgeTicks, chart.header.difficulty, preset, offset);
  const notes = new Map<number, GroundNote>();
  const buckets = new Map<number, GroundNote[]>();
  const long: GroundNote[] = [];
  let firstFrame = Infinity;
  let lastFrame = -Infinity;
  for (let index = 0; index < chart.judgeTicks.length; index++) {
    const tick = chart.judgeTicks[index];
    if (tick.category.startsWith('AIR')) continue;
    const note = chart.notes[tick.noteId];
    let body = notes.get(tick.noteId);
    if (!body) {
      const start = Math.fround(judgeTargetFrame(note.msec) + offset) + media;
      const end = Math.fround(judgeTargetFrame(note.endMsec) + offset) + media;
      body = { note, start, end, ticks: [], from: Infinity, to: -Infinity, keys: 0 };
      if (note.noteType === 1 || note.noteType === 2) {
        body.from = start - 9;
        body.to = end + 1;
        body.keys = keySpan(note.lane, note.lane + note.width);
        if (note.slideNodes?.length && note.slideNodes.length > 1) {
          body.area = buildSlideContactAreas(note.slideNodes, preset, offset);
          body.trigger = buildSlideContactAreas(note.slideNodes, preset, offset, true);
          for (let i = 0; i < body.trigger.length; i += 3) body.keys |= body.trigger[i];
        }
      }
      notes.set(tick.noteId, body);
    }
    const target = judgeTargetFrame(tick.msec);
    const center = Math.fround(target + offset) + media;
    const keys = keySpan(tick.lane, tick.lane + tick.width);
    const window = selectHeadWindow(tick, chart.header.difficulty, preset);
    const flick = tick.category === 'FLICK' ? getExpandedFlickBounds(preset, tick.lane, tick.width) : undefined;
    let firstKeep = false;
    let from = center;
    let to = center + 1;
    if (window) {
      from = Infinity;
      to = -Infinity;
      for (let lane = Math.max(0, tick.lane); lane < Math.min(16, tick.lane + tick.width); lane++) {
        from = Math.min(from, target + arbiter.fastBoundary(index, lane) + media);
        to = Math.max(to, target + arbiter.lateBoundary(index, lane) + media);
      }
      if (flick) to = Math.max(to, center + preset.FLICK.SLASH.LATE_MIS);
    } else if (tick.category === 'MINE') {
      from = center + preset.MINE.OFFSET + preset.MINE.IN;
      to = center + preset.MINE.OFFSET + preset.MINE.OUT + 1;
    } else {
      const prior = body.ticks[body.ticks.length - 1];
      firstKeep = prior === undefined || !isKeep(prior);
      from = prior ? Math.fround(prior.target + offset) + media : body.start;
    }
    body.from = Math.min(body.from, from);
    body.to = Math.max(body.to, to);
    body.keys |= flick ? keySpan(flick.left, flick.right) : keys;
    body.ticks.push({ tick, index, target, from, to, keys, window, firstKeep, flick });
  }
  for (const note of notes.values()) {
    firstFrame = Math.min(firstFrame, note.from);
    lastFrame = Math.max(lastFrame, note.to);
    if (note.note.noteType === 1 || note.note.noteType === 2) {
      const scored = note.ticks.filter(isKeep).map(t => Math.fround(t.target + offset) + media);
      const splitsAir = isAirHoldNote(note.note) && note.note.airEndResTick !== undefined;
      for (const ms of note.note.disabledKeepMsec ?? []) {
        if (!splitsAir || ms <= note.note.endMsec) {
          scored.push(Math.fround(judgeTargetFrame(ms) + offset) + media);
        }
      }
      note.checkpoints = Float64Array.from(scored.sort((a, b) => a - b));
      // At 60 Hz a note can consume at most one checkpoint per frame.
      let previous = -Infinity;
      note.settleBy = Float64Array.from(scored, frame => previous = Math.max(previous, frame) + 1);
    }
    const first = Math.floor(note.from / BUCKET);
    const last = Math.floor(note.to / BUCKET);
    if (last - first > MAX_BUCKET_SPAN) {
      long.push(note);
      continue;
    }
    for (let i = first; i <= last; i++) {
      let bucket = buckets.get(i);
      if (!bucket) buckets.set(i, bucket = []);
      bucket.push(note);
    }
  }

  function query(from: number, to: number): GroundNote[] {
    const found = new Set<GroundNote>();
    for (let i = Math.floor(from / BUCKET); i <= Math.floor(to / BUCKET); i++) {
      const bucket = buckets.get(i);
      if (!bucket) continue;
      for (const note of bucket) if (note.from <= to && note.to >= from) found.add(note);
    }
    for (const note of long) if (note.from <= to && note.to >= from) found.add(note);
    return [...found].sort((a, b) => a.note.id - b.note.id);
  }

  function makeEngine(context: GroundNote[], ticks: GroundTick[]) {
    const ids = new Map(context.map(({ note }, id) => [note.id, id]));
    const localNotes = context.map(({ note }, id) => ({ ...note, id }));
    const localTicks = ticks.map(({ tick }, id) => ({ ...tick, id, noteId: ids.get(tick.noteId)! }));
    return new SimulationEngine({ ...chart, notes: localNotes, judgeTicks: localTicks, clicks: [] },
      { mode: 'play', recordReplay: false, playOptions: options });
  }

  return { options, chart, preset, offset, media, arbiter, notes, firstFrame, lastFrame, query, makeEngine };
}

export type SlideContext = ReturnType<typeof prepareSlideContext>;

function keepBefore(note: GroundNote, frame: number): number {
  const checkpoints = note.checkpoints;
  if (!checkpoints) return -1;
  let lo = 0;
  let hi = checkpoints.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (checkpoints[mid] < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Last scored or hidden keep checkpoint strictly before a media frame. */
export function precedingKeep(note: GroundNote, frame: number): number {
  return note.checkpoints?.[keepBefore(note, frame)] ?? -Infinity;
}

export function keepDeadline(note: GroundNote, frame: number): number {
  return note.settleBy?.[keepBefore(note, frame)] ?? -Infinity;
}
