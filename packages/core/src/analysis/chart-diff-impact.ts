import { JUDGE_TIMING_PRESETS, type JudgeTimingPreset } from '../constants.js';
import { buildSlideContactAreas } from '../kinematics.js';
import { calcInterval, getBpmAtMsec, resTickToMsec } from '../parsers/c2s-time.js';
import { judgeTargetFrame, LaneArbiter, selectHeadWindow } from '../simulation/arbiter.js';
import type { ChartData, JudgeTick, NoteData, SlideNode } from '../types.js';
import { diffCharts, type ChartDiff } from './chart-diff.js';
import { normalizeDcm, notationTimelines } from './chart-notation.js';

export type ChartImpact = 'none' | 'visual' | 'gameplay';
export type ChartImpactReason =
  | 'combo-count' | 'judge-events' | 'judge-context' | 'keep-contact' | 'keep-checkpoints'
  | 'audio-offset' | 'timing-shift' | 'note-appearance' | 'beat-grid' | 'scroll' | 'guide-cues'
  | 'unsupported-records' | 'missing-bpm' | 'legacy-parent-unverified'
  | 'same-frame-order-unverified' | 'scroll-entry-unverified' | 'slide-offset-unverified';

/** Source-only evidence that cannot be recovered from ChartData. */
export interface ChartDiffSourceEvidence {
  readonly unsupportedRecordsChanged?: boolean;
  readonly missingBpmChanged?: boolean;
  readonly legacyParentUnverified?: boolean;
}

export interface ChartDiffImpact {
  readonly impact: ChartImpact;
  readonly reasons: readonly ChartImpactReason[];
}

const PRESETS = Object.values(JUDGE_TIMING_PRESETS);

function sortedKeys(rows: readonly unknown[]): string[] {
  return rows.map(row => JSON.stringify(row)).sort();
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

function isHead(t: JudgeTick): boolean {
  return t.category === 'TAP' || t.category === 'EXTAP' || t.category === 'HOLD_HEAD' ||
    t.category === 'SLIDE_HEAD' || t.category === 'FLICK';
}

function footprint(t: JudgeTick): [number, number] {
  return [Math.max(0, t.lane), Math.min(16, t.lane + t.width)];
}

function eventKey(t: JudgeTick, parent?: NoteData): unknown[] {
  const direction = t.airDirection;
  return [judgeTargetFrame(t.msec), t.category, t.judgeGroup, t.isEx,
    t.countsInTotal, t.gaugeWeight, t.isEndTick,
    isHead(t) || t.category === 'MINE' ? footprint(t) : null,
    t.category === 'AIR' ? [direction === 'ADW' || direction === 'ADL' || direction === 'ADR', parent?.noteType] : null];
}

function judgeEvents(chart: ChartData): string[] {
  const byOwner = chart.notes.map((): unknown[] => []);
  const orphaned: unknown[] = [];
  for (const t of chart.judgeTicks) {
    (byOwner[t.noteId] ?? orphaned).push(eventKey(t, chart.notes[t.noteId]));
  }
  return sortedKeys([...byOwner.filter(rows => rows.length).map(sortedKeys), sortedKeys(orphaned)]);
}

function frameOrder(chart: ChartData): Map<number, string[]> {
  const groups = new Map<number, string[]>();
  for (const t of chart.judgeTicks) {
    const frame = Math.trunc(judgeTargetFrame(t.msec));
    const n = chart.notes[t.noteId];
    const key = JSON.stringify([eventKey(t, n),
      n && [judgeTargetFrame(n.msec), n.lane, n.width, n.kind, n.airType]]);
    const group = groups.get(frame);
    if (group) group.push(key);
    else groups.set(frame, [key]);
  }
  return groups;
}

function sameFrameOrderChanged(before: ChartData, after: ChartData): boolean {
  const a = frameOrder(before);
  const b = frameOrder(after);
  for (const [frame, x] of a) {
    const y = b.get(frame);
    if (x.length > 1 && y && !sameKeys(x, y) && sameKeys([...x].sort(), [...y].sort())) return true;
  }
  return false;
}

function headSourceKeys(chart: ChartData): string[] {
  return sortedKeys(chart.judgeTicks.filter(isHead).map(t => [eventKey(t), t.resTick]));
}

function headCuts(chart: ChartData, preset: JudgeTimingPreset): string[] {
  const heads = chart.judgeTicks.filter(isHead);
  const arbiter = new LaneArbiter();
  arbiter.configure(heads, chart.header.difficulty, preset);
  return sortedKeys(heads.flatMap((t, i) => {
    const win = selectHeadWindow(t, chart.header.difficulty, preset);
    if (!win?.CUT) return [];
    const [lo, hi] = footprint(t);
    const cuts: number[][] = [];
    for (let lane = lo; lane < hi; lane++) {
      const fast = arbiter.fastBoundary(i, lane);
      const late = arbiter.lateBoundary(i, lane);
      if (fast !== Math.fround(win.FAST_MIS) || late !== Math.fround(win.LATE_MIS)) cuts.push([lane, fast, late]);
    }
    return cuts.length ? [[eventKey(t), cuts]] : [];
  }));
}

function contactIntervals(nodes: readonly SlideNode[], preset: JudgeTimingPreset, trigger: boolean): unknown[] {
  const triples = buildSlideContactAreas(nodes, preset, 0, trigger);
  const lanes = Array.from({ length: 16 }, (): [number, number][] => []);
  for (let i = 0; i < triples.length; i += 3) {
    const start = triples[i + 1];
    const end = triples[i + 2];
    if (start <= end) lanes[31 - Math.clz32(triples[i])].push([start, end]);
  }
  return lanes.map(intervals => {
    const merged: [number, number][] = [];
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [start, end] of intervals) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  });
}

function airKeepSegments(n: NoteData): number[] {
  return (n.airHoldNodes?.filter(node => node.hasAction) ?? n.airSlideNodes?.filter(node => node.isRelay) ?? [])
    .map(node => node.resTick);
}

function disabledForOwner(chart: ChartData, n: NoteData): [number[], number[]] {
  const ground: number[] = [];
  const air: number[] = [];
  const end = n.airEndResTick;
  const hasAirKeep = end !== undefined && (n.airType === 5 || n.airType === 8);
  for (const ms of n.disabledKeepMsec ?? []) (hasAirKeep && ms > n.endMsec ? air : ground).push(ms);
  if (hasAirKeep) {
    const time = (tick: number) => resTickToMsec(chart.bpmTable, tick, chart.header.resolution);
    let start = n.endResTick;
    // Match the disabled air spans consumed with the scored keep list.
    for (const stop of [...airKeepSegments(n), end]) {
      if (stop <= start) continue;
      const bpm = getBpmAtMsec(chart.bpmTable, time(start));
      const first = start + calcInterval(bpm, chart.header.progJudgeBpm, chart.header.resolution);
      if (first < stop) air.push(time(first));
      if (stop < end) air.push(time(stop));
      start = stop;
    }
  }
  return [ground.sort((a, b) => a - b), air.sort((a, b) => a - b)];
}

function keepCheckpoints(chart: ChartData): string[] {
  const scored = chart.notes.map((): [JudgeTick[], JudgeTick[]] => [[], []]);
  for (const t of chart.judgeTicks) {
    if (t.category === 'HOLD_TICK' || t.category === 'SLIDE_TICK') scored[t.noteId]?.[0].push(t);
    if (t.category === 'AIR_HOLD_TICK' || t.category === 'AIR_SLIDE_TICK') scored[t.noteId]?.[1].push(t);
  }
  function schedule(enabled: readonly JudgeTick[], disabled: readonly number[]): unknown[] {
    const sequence: unknown[] = [];
    let i = 0;
    for (const t of enabled) {
      while (i < disabled.length && disabled[i] <= t.msec) sequence.push([judgeTargetFrame(disabled[i++]), false]);
      sequence.push([judgeTargetFrame(t.msec), true, t.category, t.isEndTick, t.countsInTotal, t.gaugeWeight]);
    }
    while (i < disabled.length) sequence.push([judgeTargetFrame(disabled[i++]), false]);
    return sequence;
  }
  return sortedKeys(chart.notes.flatMap((n, i) => {
    const [ground, air] = disabledForOwner(chart, n);
    const [groundTicks, airTicks] = scored[i];
    if (!ground.length && !air.length && !groundTicks.length && !airTicks.length) return [];
    return [[judgeTargetFrame(n.msec), n.lane, n.width, n.noteType, n.airType,
      schedule(groundTicks, ground), schedule(airTicks, air)]];
  }));
}

function keepNotes(chart: ChartData, projectSlide: (nodes: readonly SlideNode[]) => unknown): string[] {
  return sortedKeys(chart.notes.filter(n => n.noteType === 1 || n.noteType === 2 || n.airType === 5 || n.airType === 8)
    .map(n => [
      judgeTargetFrame(n.msec), judgeTargetFrame(n.endMsec), n.lane, n.width, n.isEx,
      n.airEndMsec === undefined ? null : judgeTargetFrame(n.airEndMsec),
      n.airType, n.slideNodes ? projectSlide(n.slideNodes) : null,
      airKeepSegments(n).map(tick => judgeTargetFrame(resTickToMsec(chart.bpmTable, tick, chart.header.resolution))),
    ]));
}

function effectiveFlow(chart: ChartData): string[] {
  const ids = notationTimelines(chart);
  const rows = new Set<string>();
  for (const [id, table] of chart.soflanTimelines) {
    for (let i = 0; i < table.count; i++) {
      if (table.deltaRate[i] !== 0) rows.add(JSON.stringify([ids.get(id) ?? id, table.startMs[i], table.endMs[i], table.deltaRate[i]]));
    }
  }
  return [...rows].sort();
}

function dcmFlow(chart: ChartData): string {
  return JSON.stringify(normalizeDcm(chart, ms => ms));
}

function holdEntryFlow(chart: ChartData): string[] {
  const lastHold = new Map<number, number>();
  for (const n of chart.notes) {
    if (n.noteType === 1) lastHold.set(n.timelineId, Math.max(lastHold.get(n.timelineId) ?? -Infinity, n.msec));
  }
  const ids = notationTimelines(chart);
  const rows: unknown[] = [];
  for (const [id, end] of lastHold) {
    const table = chart.soflanTimelines.get(id);
    if (!table) continue;
    for (let i = 0; i < table.count && table.startMs[i] < end; i++) {
      if (table.deltaRate[i] !== 0) rows.push([ids.get(id) ?? id, table.startMs[i], Math.min(end, table.endMs[i]), table.deltaRate[i]]);
    }
  }
  return sortedKeys(rows);
}

function holdHasEntryFlow(chart: ChartData, n: NoteData): boolean {
  if (n.noteType !== 1) return false;
  const table = chart.soflanTimelines.get(n.timelineId);
  if (!table) return false;
  for (let i = 0; i < table.count && table.startMs[i] < n.msec; i++) {
    if (table.deltaRate[i] !== 0) return true;
  }
  return false;
}

function bpmChanges(chart: ChartData): string {
  return JSON.stringify(chart.bpmTable.filter((b, i, all) => i === 0 || b.bpm !== all[i - 1].bpm)
    .map(b => [b.msec, b.bpm]));
}

/** Classify effective arcade inputs and conservatively flag behavior not verified by the executable. */
export function classifyChartDiff(
  before: ChartData, after: ChartData, diff: ChartDiff = diffCharts(before, after), source: ChartDiffSourceEvidence = {},
): ChartDiffImpact {
  const reasons: ChartImpactReason[] = [];
  if (source.unsupportedRecordsChanged) reasons.push('unsupported-records');
  if (source.missingBpmChanged) reasons.push('missing-bpm');
  if (source.legacyParentUnverified) reasons.push('legacy-parent-unverified');
  if (before.judgeCounts.all !== after.judgeCounts.all) reasons.push('combo-count');
  const judgeChanged = !sameKeys(judgeEvents(before), judgeEvents(after));
  if (judgeChanged) reasons.push('judge-events');
  if ((before.header.difficulty < 2) !== (after.header.difficulty < 2) || before.header.tutorial !== after.header.tutorial ||
      !judgeChanged && !sameKeys(headSourceKeys(before), headSourceKeys(after)) &&
      PRESETS.some(preset => !sameKeys(headCuts(before, preset), headCuts(after, preset)))) reasons.push('judge-context');
  if ((before.header.waveOffsetMs ?? 0) !== (after.header.waveOffsetMs ?? 0)) reasons.push('audio-offset');
  if (diff.shifts.length && judgeChanged) reasons.push('timing-shift');
  if (!sameKeys(keepCheckpoints(before), keepCheckpoints(after))) reasons.push('keep-checkpoints');
  if (sameFrameOrderChanged(before, after)) reasons.push('same-frame-order-unverified');

  const rawSlide = (nodes: readonly SlideNode[]) => nodes.map(n => [n.msec, n.lane, n.width]);
  if (!sameKeys(keepNotes(before, rawSlide), keepNotes(after, rawSlide))) {
    const contact = (nodes: readonly SlideNode[]) => PRESETS
      .map(preset => [contactIntervals(nodes, preset, false), contactIntervals(nodes, preset, true)]);
    if (!sameKeys(keepNotes(before, contact), keepNotes(after, contact))) reasons.push('keep-contact');
    else reasons.push('slide-offset-unverified');
  }

  const exactFlowChanged = !sameKeys(effectiveFlow(before), effectiveFlow(after));
  const dcmChanged = dcmFlow(before) !== dcmFlow(after);
  const holdExists = (chart: ChartData) => chart.notes.some(n => n.noteType === 1);
  if ((exactFlowChanged || diff.summary.timeline) && (!sameKeys(holdEntryFlow(before), holdEntryFlow(after)) ||
      diff.notes.some(change => change.changes.includes('timeline') && (
        change.before && holdHasEntryFlow(before, before.notes[change.before.index]) ||
        change.after && holdHasEntryFlow(after, after.notes[change.after.index])
      ))) || dcmChanged && (holdExists(before) || holdExists(after))) reasons.push('scroll-entry-unverified');

  if (reasons.length) return { impact: 'gameplay', reasons };
  if (diff.notes.some(n => n.changes.some(kind => kind !== 'timeline'))) reasons.push('note-appearance');
  if (diff.bpm.length || diff.meter.length || bpmChanges(before) !== bpmChanges(after)) reasons.push('beat-grid');
  if (diff.scroll.length || diff.summary.timeline || exactFlowChanged || dcmChanged) reasons.push('scroll');
  if (diff.cues) reasons.push('guide-cues');
  return { impact: reasons.length ? 'visual' : 'none', reasons };
}
