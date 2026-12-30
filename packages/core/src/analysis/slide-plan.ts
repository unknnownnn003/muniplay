import { JUDGE_TIMING_PRESETS, MS_PER_FRAME } from '../constants.js';
import { normalizePlayOptions, type PlayOptions } from '../options.js';
import { judgeTargetFrame, selectHeadWindow } from '../simulation/arbiter.js';
import { getExpandedFlickBounds } from '../simulation/judge.js';
import { JudgeGrade, type ChartData, type NoteData } from '../types.js';
import { createSlideJudge, type SlideJudge } from './slide-judge.js';
import { borrowSlideHolds, type SlideHoldPlan } from './slide-plan-hold.js';
import { createSlideSoloReplay } from './slide-plan-alone.js';
import { chooseClearerPlan, hasSlideInterference, improveSlideClearance, type SlideReplayContext } from './slide-plan-avoid.js';
import { nearbySlideHeads, slideClearance, type NearbyHead } from './slide-plan-clearance.js';
import { allowSlideRoom, describeSlidePlanSteps, liftSlideContact, shiftSlideBody, shiftSlideLanding, slidePlanDistance, slidePlanSteps, slidePoseAt, smoothSlideMotion, type SlidePlanStep } from './slide-plan-gestures.js';
import { followSlideCorridor, holdSlideGrip, missedSlideCheckpoints, passesSlideBody, SLIDE_SAMPLE_MS, slideKeyMask, slidePlanTicks,
  slideSearchTiming, staticSlideGrips, stationarySlideContact, traceSlideNodes } from './slide-plan-search.js';
import type { SlideContact, SlideRoute, SlideRows, SlideTickResult, SlideVerdict } from './slide-route.js';

export type { SlideHoldPlan } from './slide-plan-hold.js';
export type { SlidePlanStep } from './slide-plan-gestures.js';

export type SlidePlanTarget = JudgeGrade.JUSTICE | JudgeGrade.JUSTICE_HEAVEN;

export interface SlidePlan {
  readonly status: 'ready' | 'partial' | 'impossible' | 'unresolved';
  /** An unchanged Justice request returns the original JHV plan. */
  readonly target: SlidePlanTarget;
  readonly route: SlideRoute;
  /** An unverified fallback route has no verdict. */
  readonly verdict: SlideVerdict | null;
  /** Whole keys that can be added throughout each contact. */
  readonly spare: readonly { left: number; right: number }[];
  /** A separate full-row hint replaces per-contact extensions. */
  readonly fullCover?: boolean;
  readonly borrow?: SlideHoldPlan;
  /** Left and right hands in display coordinates. */
  readonly hands?: readonly [SlideRoute, SlideRoute];
  readonly headHand?: 0 | 1;
  readonly holdIds?: readonly number[];
  readonly steps: readonly SlidePlanStep[];
  readonly distance: number;
  readonly tight: boolean;
}

export interface SlidePlanOptions {
  /** Pass the displayed chart when mirrored. */
  readonly playOptions?: Partial<PlayOptions>;
  /** A judge created for the same displayed chart and timing options. */
  readonly judge?: Pick<SlideJudge, 'judge'> & Partial<Pick<SlideJudge, 'constraints'>>;
  readonly maxWidth?: number;
  readonly target?: SlidePlanTarget;
}

interface Candidate {
  readonly route: SlideRoute;
  readonly distance: number;
  readonly moves: number;
  readonly width: number;
}

interface JudgedCandidate extends Candidate {
  readonly verdict: SlideVerdict;
  readonly tight: boolean;
}

const MAX_CHECKS = 43;
const LONG_SLIDE_SAMPLES = 2400;
const REPLAY_WORK = 280_000;
const SPARE_WORK = 48_000;
const MIN_REPAIR_WINDOW_MS = 2 * SLIDE_SAMPLE_MS;

const defaultJudges = new WeakMap<ChartData, ReturnType<typeof createSlideJudge>>();
function judgeFor(chart: ChartData, options: SlidePlanOptions): NonNullable<SlidePlanOptions['judge']> {
  if (options.judge) return options.judge;
  if (options.playOptions) return createSlideJudge(chart, { ...options.playOptions, mirror: false });
  let judge = defaultJudges.get(chart);
  if (!judge) {
    judge = createSlideJudge(chart);
    defaultJudges.set(chart, judge);
  }
  return judge;
}

interface GroundRange {
  start: number;
  end: number;
  noteId: number;
  keys: number;
}

interface GroundRanges {
  readonly preset: PlayOptions['judgePreset'];
  readonly ranges: readonly GroundRange[];
  readonly latestEnds: Float64Array;
}

const releaseRanges = new WeakMap<ChartData, GroundRanges>();

function groundRanges(chart: ChartData, play: PlayOptions): GroundRanges {
  const cached = releaseRanges.get(chart);
  if (cached?.preset === play.judgePreset) return cached;
  const preset = JUDGE_TIMING_PRESETS[play.judgePreset];
  const byNote = new Map<number, GroundRange>();
  for (const tick of chart.judgeTicks) {
    const note = chart.notes[tick.noteId];
    if (!note || byNote.has(note.id)) continue;
    const window = selectHeadWindow(tick, chart.header.difficulty, preset);
    if (!window && tick.category !== 'MINE') continue;
    let left = note.lane;
    let right = left + note.width;
    let early = window?.FAST_MIS ?? preset.MINE.IN + preset.MINE.OFFSET;
    let late = window?.LATE_MIS ?? preset.MINE.OUT + preset.MINE.OFFSET;
    if (note.noteType === 1 || note.noteType === 2) {
      early = Math.min(early, -preset.KEEP.KEEP_ATK - 3);
      late = Math.max(late, preset.KEEP.KEEP_ATK + 2);
      for (const node of note.slideNodes ?? []) {
        left = Math.min(left, node.lane);
        right = Math.max(right, node.lane + node.width);
      }
    } else if (tick.category === 'FLICK') {
      const flick = getExpandedFlickBounds(preset, tick.lane, tick.width);
      left = Math.min(left, flick.left);
      right = Math.max(right, flick.right);
      late = Math.max(late, preset.FLICK.SLASH.LATE_MIS);
    }
    byNote.set(note.id, { start: judgeTargetFrame(tick.msec) + early - 2,
      end: judgeTargetFrame(Math.max(tick.msec, note.endMsec)) + late + 2, noteId: note.id,
      keys: slideKeyMask(Math.floor(left), Math.ceil(right)) });
  }
  const ranges = [...byNote.values()].sort((a, b) => a.start - b.start);
  const latestEnds = new Float64Array(ranges.length);
  let end = -Infinity;
  for (let i = 0; i < ranges.length; i++) latestEnds[i] = end = Math.max(end, ranges[i].end);
  const result = { preset: play.judgePreset, ranges, latestEnds };
  releaseRanges.set(chart, result);
  return result;
}

function stationaryReleaseIsIndependent(
  chart: ChartData, noteId: number, route: SlideRoute, play: PlayOptions, lastSample: number,
): boolean {
  if (route.length !== 1 || route[0].points.length !== 2 || route[0].points[0].toNext !== 'hold') return false;
  const { lane, width } = route[0].points[0];
  const release = route[0].points[1].ms / MS_PER_FRAME;
  if (release - 1 <= lastSample) return false;
  const shift = play.offsetB + (play.applyOffsetA ? play.offsetA : 0);
  const from = release - shift - 1;
  const to = release - shift + 2;
  const keys = slideKeyMask(lane, lane + width);
  // The variants differ only in samples after the last selected checkpoint.
  return !overlapsGround(chart, play, from, to, range => range.noteId !== noteId && Boolean(range.keys & keys));
}

function overlapsGround(chart: ChartData, play: PlayOptions, from: number, to: number, matches: (range: GroundRange) => boolean): boolean {
  const { ranges, latestEnds } = groundRanges(chart, play);
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid].start <= to) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0 && latestEnds[i] >= from; i--) {
    const range = ranges[i];
    if (range.end >= from && matches(range)) return true;
  }
  return false;
}

function impossible(target: SlidePlanTarget): SlidePlan {
  return { status: 'impossible', target, route: [], verdict: null, spare: [], steps: [], distance: 0, tight: true };
}

function candidate(route: SlideRoute): Candidate {
  let width = 0;
  for (const contact of route) for (const point of contact.points) width = Math.max(width, point.width);
  return { route, distance: slidePlanDistance(route), moves: slidePlanSteps(route).filter(step => step.kind !== 'hold').length, width };
}

function compare(a: Candidate, b: Candidate): number {
  return a.distance - b.distance || a.moves - b.moves || a.width - b.width;
}

function nearbyLoss(verdict: SlideVerdict): number {
  let loss = 0;
  for (const tick of verdict.nearby) loss += JudgeGrade.JUSTICE_HEAVEN - tick.grade;
  return loss;
}

function compareGrades(a: JudgedCandidate, b: JudgedCandidate): number {
  const missed = (v: SlideVerdict) => v.slide.filter(tick => tick.grade < JudgeGrade.JUSTICE_HEAVEN).length;
  const loss = (v: SlideVerdict) => v.slide.reduce((total, tick) => total + JudgeGrade.JUSTICE_HEAVEN - tick.grade, 0);
  return b.verdict.slide.length - a.verdict.slide.length || missed(a.verdict) - missed(b.verdict) ||
    loss(a.verdict) - loss(b.verdict) || nearbyLoss(a.verdict) - nearbyLoss(b.verdict) || compare(a, b);
}

function replaySize(chart: ChartData, note: NoteData, samples: number): number {
  const ticks = chart.judgeTicks;
  const first = (ms: number) => {
    let lo = 0;
    let hi = ticks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ticks[mid].msec < ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const margin = 40 * MS_PER_FRAME;
  const localTicks = first(note.endMsec + margin) - first(note.msec - margin);
  return (samples + 80) * Math.max(8, localTicks);
}

function withRows(route: SlideRoute, rows: SlideRows): SlideRoute {
  return route.map(contact => ({ rows, points: contact.points }));
}

function widen(contact: SlideContact, left: number, right: number): SlideContact {
  return {
    rows: contact.rows,
    points: contact.points.map(point => ({ ...point, lane: point.lane - left, width: point.width + left + right })),
  };
}

function continuousRoom(contact: SlideContact, width: number): number {
  let room = width;
  const { points } = contact;
  for (let i = 0; i < points.length && room > 0; i++) {
    const a = points[i], b = points[i + 1];
    const left = a.lane, right = left + a.width;
    const touched = Math.round(right + 1e-9) - Math.round(left - 1e-9);
    room = Math.min(room, Math.floor(width - a.width), width - touched);
    if (!b || a.toNext !== 'slide') continue;
    // Occupancy changes only at half-key crossings. Count both edges at a tie.
    const dl = b.lane - left, dr = b.lane + b.width - right;
    for (let key = 0.5; key < 16 && room > 0; key++) {
      if (dl) {
        const t = (key - left) / dl;
        if (t > 0 && t < 1) room = Math.min(room, width - (Math.round(right + t * dr + 1e-9) - Math.floor(key)));
      }
      if (dr) {
        const t = (key - right) / dr;
        if (t > 0 && t < 1) room = Math.min(room, width - (Math.ceil(key) - Math.round(left + t * dl - 1e-9)));
      }
    }
  }
  return room;
}

function spareKeys(
  chart: ChartData, note: NoteData, plan: SlidePlan, width: number, heads: readonly NearbyHead[],
  play: PlayOptions, judge: Pick<SlideJudge, 'judge'>, { timing, solo }: SlideReplayContext,
): SlidePlan {
  const { route, target } = plan;
  const original = slideClearance(route, heads);
  const fields = Object.keys(original) as (keyof typeof original)[];
  const shift = play.offsetB + (play.applyOffsetA ? play.offsetA : 0);
  const lastSample = (timing.first + timing.end) / 2;
  const cost = replaySize(chart, note, timing.end);
  let budget = Math.min(16, Math.floor(SPARE_WORK / cost));
  if (!budget) return plan;
  function passes(test: SlideRoute): boolean | undefined {
    if (budget-- <= 0) return;
    const verdict = judge.judge(note.id, test, { target, maxAttempts: 3 });
    if (verdict.slide.length !== plan.verdict!.slide.length) return;
    return meetsTarget(verdict, verdict.slide.length, target);
  }
  // Tight may also mean interference. Only a measured failure waives the margin.
  let needsMargin: boolean | undefined = plan.tight ? undefined : true;
  function requireMargin(): boolean {
    if (needsMargin !== undefined) return needsMargin;
    needsMargin = true;
    for (const delta of [-MS_PER_FRAME, MS_PER_FRAME]) {
      const shifted = shiftSlideBody(route, delta);
      const result = shifted ? passes(shifted) : undefined;
      if (result === undefined) return true;
      if (!result) {
        needsMargin = false;
        break;
      }
    }
    return needsMargin;
  }
  const soloPass = (test: SlideRoute) => solo.gradesFor(test).every(g => g >= target);
  function verify(test: SlideRoute): boolean {
    if (budget <= 0) return false;
    const score = slideClearance(test, heads);
    if (fields.some(key => score[key] > original[key]) || !soloPass(test)) return false;
    if (needsMargin === false || stationaryReleaseIsIndependent(chart, note.id, test, play, lastSample)) return passes(test) === true;
    if (budget < 3) return false;
    const early = shiftSlideBody(test, -MS_PER_FRAME), late = shiftSlideBody(test, MS_PER_FRAME);
    if (!early || !late || !soloPass(early) || !soloPass(late)) return !requireMargin() && passes(test) === true;
    if (!passes(test)) return false;
    return Boolean(passes(early) && passes(late)) || !requireMargin();
  }

  // The normal head list omits distant lanes and bodies already in progress.
  const otherHand = route.some(({ points }) => overlapsGround(chart, play,
    points[0].ms / MS_PER_FRAME - shift, points[points.length - 1].ms / MS_PER_FRAME - shift,
    range => range.noteId !== note.id && chart.notes[range.noteId].kind !== 'MINE'));
  if (!otherHand && verify(route.map(({ rows, points }) => ({
    rows, points: points.map(point => ({ ...point, lane: 0, width: 16, toNext: 'hold' })),
  })))) return { ...plan, fullCover: true };

  const expanded = route.slice();
  const spare = route.map((contact, index) => {
    const room = continuousRoom(contact, width);
    let leftLimit = width, rightLimit = width;
    for (const point of contact.points) {
      leftLimit = Math.min(leftLimit, Math.floor(point.lane));
      rightLimit = Math.min(rightLimit, Math.floor(16 - point.lane - point.width));
    }
    // At most 14 splits for a one-key grip. Test the widest legal band first.
    for (let extra = Math.min(room, leftLimit + rightLimit); extra > 0; extra--) {
      for (let left = Math.min(extra, leftLimit); left >= Math.max(0, extra - rightLimit); left--) {
        const right = extra - left;
        expanded[index] = widen(contact, left, right);
        if (verify(expanded.slice())) return { left, right };
      }
    }
    expanded[index] = contact;
    return { left: 0, right: 0 };
  });
  return { ...plan, spare };
}

function targetSpan(chart: ChartData, miss: SlideTickResult): { left: number; right: number } | undefined {
  const tick = chart.judgeTicks[miss.tickIndex];
  if (tick?.noteId === miss.noteId) return { left: Math.floor(tick.lane), right: Math.ceil(tick.lane + tick.width) };
  const note = chart.notes[miss.noteId];
  return note ? { left: note.lane, right: note.lane + note.width } : undefined;
}

function repairPoses(note: NoteData, chart: ChartData, picked: JudgedCandidate): SlideRoute[] {
  const misses = picked.verdict.nearby.filter(tick => !tick.unavoidable && tick.grade !== JudgeGrade.JUSTICE_HEAVEN);
  const result: SlideRoute[] = [];
  for (const miss of misses.slice(0, 2)) {
    if (miss.cause === 'mine') {
      for (const offset of [-0.5, 0.5]) {
        const start = miss.ms + offset * SLIDE_SAMPLE_MS;
        const route = liftSlideContact(picked.route, start - 3.25 * SLIDE_SAMPLE_MS, start);
        if (route) result.push(route);
      }
    }
    const target = targetSpan(chart, miss);
    if (!target) continue;
    const points = picked.route[0].points;
    const begin = Math.min(miss.ms - MIN_REPAIR_WINDOW_MS, miss.fromMs ?? miss.ms);
    const end = Math.max(miss.ms + MIN_REPAIR_WINDOW_MS, miss.toMs ?? miss.ms);
    const hand = slidePoseAt(points, Math.max(points[0].ms, miss.ms));
    const keys = slideKeyMask(hand.lane, hand.lane + hand.width);
    if (!keys) continue;
    const left = 31 - Math.clz32(keys & -keys);
    const right = 32 - Math.clz32(keys);
    const width = right - left;
    const leftOf = Math.min(right - 1, target.right - 1);
    const rightOf = Math.max(left + 1, target.left + 1);
    const grips = [
      [left, Math.min(width - 1, leftOf - left)],
      [Math.max(left + 1, rightOf), right - Math.max(left + 1, rightOf)],
      [Math.max(0, target.left - width), width],
      [Math.min(16 - width, target.right), width],
      [Math.max(0, left - 1), width],
      [Math.min(16 - width, left + 1), width],
    ];
    for (const [lane, w] of grips) {
      if (w < 1 || lane < 0 || lane + w > 16) continue;
      const route = allowSlideRoom(picked.route, begin, end, lane, w);
      if (route) result.push(route);
    }
  }
  const ownMiss = picked.verdict.slide.find(tick => tick.noteId === note.id && (tick.cause === 'never-released' || tick.cause === 'gap'));
  if (ownMiss) {
    const release = ownMiss.fromMs ?? ownMiss.ms;
    for (const delta of [-4, -2, 0]) {
      const to = release + delta * SLIDE_SAMPLE_MS;
      const route = liftSlideContact(picked.route, to - 2.25 * SLIDE_SAMPLE_MS, to);
      if (route) result.push(route);
    }
  }
  return result;
}

interface RecentHeaven {
  readonly chart: ChartData;
  readonly noteId: number;
  readonly width: number;
  readonly play: PlayOptions;
  readonly plan: SlidePlan;
}

const recentHeaven = new WeakMap<NonNullable<SlidePlanOptions['judge']>, RecentHeaven>();

function meetsTarget(verdict: SlideVerdict, tickCount: number, target: SlidePlanTarget): boolean {
  return verdict.slide.length === tickCount &&
    verdict.slide.every(tick => tick.grade >= target) &&
    verdict.nearby.every(tick => tick.grade >= target);
}

function gradeLoss(verdict: SlideVerdict): number {
  return verdict.slide.reduce((loss, tick) => loss + JudgeGrade.JUSTICE_HEAVEN - tick.grade, nearbyLoss(verdict));
}

/** Finds and replays a one-hand ground route for the selected SLIDE. */
export function buildSlidePlan(chart: ChartData, noteId: number, options: SlidePlanOptions = {}): SlidePlan {
  const target = options.target === JudgeGrade.JUSTICE ? JudgeGrade.JUSTICE : JudgeGrade.JUSTICE_HEAVEN;
  const note = chart.notes[noteId];
  if (note?.noteType !== 2 || !note.slideNodes || note.slideNodes.length < 2) return impossible(target);
  const ticks = slidePlanTicks(chart, note);
  if (ticks[0]?.category !== 'SLIDE_HEAD') return impossible(target);

  const play = normalizePlayOptions({ ...options.playOptions, mirror: false });
  const judge = judgeFor(chart, options);
  const width = Number.isFinite(options.maxWidth) ? Math.max(1, Math.min(5, Math.floor(options.maxWidth!))) : 5;
  const prior = target === JudgeGrade.JUSTICE ? recentHeaven.get(judge) : undefined;
  const cached = prior?.chart === chart && prior.noteId === noteId && prior.width === width &&
    prior.play.judgePreset === play.judgePreset && prior.play.offsetB === play.offsetB &&
    prior.play.offsetA === play.offsetA && prior.play.applyOffsetA === play.applyOffsetA;
  const heads = nearbySlideHeads(chart, note, play);
  function planFor(grade: SlidePlanTarget, fallback?: SlidePlan, allowLonger = false): SlidePlan {
    let replay: SlideReplayContext | undefined;
    const alternatives: SlideRoute[] = [];
    const usual = searchSlidePlan(chart, note, ticks, play, judge, width, grade, fallback, allowLonger,
      routes => alternatives.push(...routes.map(candidate => candidate.route)),
      context => { replay = context; });
    const seed = usual.status === 'ready' || fallback?.status !== 'ready' ? usual : fallback;
    const settled = improveSlideClearance(chart, note, ticks, play, judge, width, grade, seed, heads, alternatives, replay);
    const chosen = fallback ? chooseClearerPlan(fallback, settled, heads) : settled;
    if (chosen === fallback || !replay) return chosen;
    const plan = chosen.status === 'ready' ? spareKeys(chart, note, chosen, width, heads, play, judge, replay) : chosen;
    if (!plan.distance || grade !== JudgeGrade.JUSTICE_HEAVEN || replay.timing.end >= LONG_SLIDE_SAMPLES) return plan;
    const holds: NoteData[] = [];
    const otherSlide = overlapsGround(chart, play, judgeTargetFrame(note.msec), judgeTargetFrame(note.endMsec), range => {
      const hold = chart.notes[range.noteId];
      if (hold === note || hold.msec >= note.endMsec || hold.endMsec <= note.msec) return false;
      if (hold.noteType === 1) holds.push(hold);
      return hold.noteType === 2;
    });
    if (otherSlide || !holds.length) return plan;
    const from = Math.min(note.msec, ...holds.map(hold => hold.msec));
    const to = Math.max(note.endMsec, ...holds.map(hold => hold.endMsec));
    if ((to - from) / SLIDE_SAMPLE_MS >= LONG_SLIDE_SAMPLES) return plan;
    const borrow = borrowSlideHolds(chart, note, holds, play, judge, width, plan, replay.timing, ticks.length);
    return borrow ? { ...plan, borrow } : plan;
  }
  const heaven = cached ? prior.plan : planFor(JudgeGrade.JUSTICE_HEAVEN);
  if (!cached) recentHeaven.set(judge, { chart, noteId, width, play, plan: heaven });
  if (target === JudgeGrade.JUSTICE_HEAVEN || heaven.status === 'impossible') return heaven;
  const safety = heaven.status === 'ready' && slideClearance(heaven.route, heads);
  const unsafe = safety && hasSlideInterference(safety);
  if (safety && !unsafe && heaven.distance === 0) return heaven;
  return planFor(target, heaven, Boolean(unsafe));
}

function searchSlidePlan(
  chart: ChartData, note: NoteData, ticks: ReturnType<typeof slidePlanTicks>, play: PlayOptions,
  judge: NonNullable<SlidePlanOptions['judge']>, width: number, target: SlidePlanTarget, heaven: SlidePlan | undefined,
  allowLonger: boolean,
  offer?: (routes: readonly Candidate[]) => void,
  shareReplay?: (context: SlideReplayContext) => void,
): SlidePlan {
  const noteId = note.id;
  const justice = target === JudgeGrade.JUSTICE;
  const distanceLimit = !allowLonger && heaven?.verdict && meetsTarget(heaven.verdict, ticks.length, target) ? heaven.distance : Infinity;
  const underLimit = (item: Candidate) => item.distance < distanceLimit ||
    (item.distance === distanceLimit && heaven?.status !== 'ready');
  const compareReady = (a: JudgedCandidate, b: JudgedCandidate) => justice
    ? a.distance - b.distance || gradeLoss(a.verdict) - gradeLoss(b.verdict) || compare(a, b)
    : a.distance - b.distance || Number(a.tight) - Number(b.tight) || compare(a, b);
  const originalTiming = slideSearchTiming(note, ticks, chart.header.difficulty, play, target);
  const headMask = originalTiming.headMask || originalTiming.area.find(Boolean);
  if (!headMask) return impossible(target);
  const timing = originalTiming.headMask ? originalTiming : { ...originalTiming, headMask };
  const long = timing.end >= LONG_SLIDE_SAMPLES;
  const replayWork = replaySize(chart, note, timing.end);
  const hasHeaven = justice && heaven?.status === 'ready';
  const workLimit = long ? Math.max(replayWork * (justice ? 3 : 1), 4_000_000) :
    Math.max(hasHeaven ? REPLAY_WORK / 2 : REPLAY_WORK, replayWork * (hasHeaven ? 4 : 7));
  const nodes = note.slideNodes!;
  const center = nodes.reduce((sum, node) => sum + node.lane + node.width / 2, 0) / nodes.length;
  const attempted = new Map<string, number>();
  const seeds: JudgedCandidate[] = [];
  let count = 0;
  let work = 0;
  let emptyReplays = 0;
  let headRepairs = 0;
  let winner: JudgedCandidate | undefined;
  let partial: JudgedCandidate | undefined;
  let staticWitness: Candidate | undefined;
  let bestSoloMiss: Candidate | undefined;
  let bestSoloLoss = Infinity;
  const solo = createSlideSoloReplay(chart, note, ticks, play, timing);
  shareReplay?.({ timing: originalTiming, solo });
  const soloPasses = (route: SlideRoute) => solo.gradesFor(route).every(grade => grade >= target);
  const complete = (verdict: SlideVerdict) => (justice || verdict.allJhv) && meetsTarget(verdict, ticks.length, target);
  const robust = () => winner !== undefined && !winner.tight;
  const available = () => emptyReplays < 3 && count < (long ? 4 : MAX_CHECKS) && work + replayWork <= workLimit;

  function replay(route: SlideRoute, maxAttempts = 1): SlideVerdict {
    const attempts = Math.max(1, Math.min(maxAttempts, Math.floor((workLimit - work) / replayWork)));
    count++;
    work += replayWork * attempts;
    const verdict = judge.judge(noteId, route, { maxAttempts: attempts, target });
    emptyReplays = verdict.slide.length ? 0 : emptyReplays + 1;
    return complete(verdict) ? solo.apply(route, verdict) : verdict;
  }

  function check(item: Candidate, maxAttempts = 1, knownVerdict?: SlideVerdict): JudgedCandidate | undefined {
    if (!available() || !underLimit(item)) return undefined;
    const key = item.route.map(({ rows, points }) =>
      rows + '/' + points.map(p => [p.ms, p.lane, p.width, p.toNext].join(',')).join(';')).join('/');
    const attempts = Math.min(maxAttempts, Math.floor((workLimit - work) / replayWork));
    if ((attempted.get(key) ?? 0) >= attempts) return undefined;
    attempted.set(key, attempts);
    const grades = solo.gradesFor(item.route);
    if (grades.some(grade => grade < target)) {
      const loss = grades.reduce((sum, grade) => sum + Number(grade < target) * 4 + JudgeGrade.JUSTICE_HEAVEN - grade, 0);
      if (!bestSoloMiss || loss < bestSoloLoss || loss === bestSoloLoss && compare(item, bestSoloMiss) < 0) {
        bestSoloMiss = item;
        bestSoloLoss = loss;
      }
      return undefined;
    }
    const verdict = knownVerdict ?? replay(item.route, attempts);
    if (!complete(verdict)) return { ...item, verdict, tight: true };
    if (!justice && stationaryReleaseIsIndependent(chart, noteId, item.route, play, (timing.first + timing.end) / 2)) {
      return { ...item, verdict, tight: false };
    }
    if (long && !justice) return { ...item, verdict, tight: true };
    const early = shiftSlideBody(item.route, -MS_PER_FRAME);
    const late = shiftSlideBody(item.route, MS_PER_FRAME);
    const tight = !early || !late || !available() || !soloPasses(early) || !soloPasses(late) ||
      !complete(replay(early)) || !available() || !complete(replay(late));
    return { ...item, verdict, tight };
  }

  function retain(judged: JudgedCandidate): void {
    if (complete(judged.verdict) && (!justice || !judged.tight)) {
      if (!winner || compareReady(judged, winner) < 0) winner = judged;
      return;
    }
    if (!judged.verdict.slide.length) return;
    seeds.push(judged);
    if (!partial || compareGrades(judged, partial) < 0) partial = judged;
  }

  function consider(item: Candidate, screenBody = true): void {
    if (winner && item.distance > winner.distance) return;
    if (winner && !winner.tight && !justice && compare(item, winner) >= 0) return;
    if (screenBody && !passesSlideBody(timing, item.route)) return;
    const judged = check(item);
    if (judged) retain(judged);
    if (winner || long || headRepairs >= 6 || !available() || !underLimit(item)) return;
    const grades = solo.gradesFor(item.route);
    const head = judged?.verdict.slide[0];
    const headMiss = head?.category === 'SLIDE_HEAD' && head.grade < target || grades[0] < target;
    if (!headMiss || grades.subarray(1).some(grade => grade < target)) return;
    const later = shiftSlideLanding(item.route, SLIDE_SAMPLE_MS);
    if (later) {
      headRepairs++;
      const repaired = check(candidate(later), 5);
      if (repaired) retain(repaired);
    }
  }

  function finish(picked: Candidate, status: 'ready' | 'partial', verdict: SlideVerdict | null, tight = true): SlidePlan {
    const spare = picked.route.map(() => ({ left: 0, right: 0 }));
    return { status, target, route: picked.route, verdict: status === 'partial' && verdict ? solo.apply(picked.route, verdict) : verdict, spare, steps: describeSlidePlanSteps(picked.route),
      distance: picked.distance, tight };
  }

  if (justice && heaven?.verdict && complete(heaven.verdict) && heaven.status !== 'ready') {
    const reference = check(candidate(heaven.route), 1, heaven.verdict);
    if (reference) retain(reference);
  }
  const stationary = timing.starts.map(press => ({ press, canHold: stationarySlideContact(timing, press) }));
  staticGrips: for (let w = 1; w <= width && available(); w++) {
    for (const grip of staticSlideGrips(timing, w, center)) {
      for (const { press, canHold } of stationary) {
        if (!available() || count >= (long ? 4 : 12)) break staticGrips;
        if (!canHold(slideKeyMask(grip.left, grip.right))) continue;
        const hold = { route: holdSlideGrip(timing, press, grip), distance: 0, moves: 0, width: w };
        staticWitness ??= hold;
        consider(hold, false);
        if (winner && !winner.tight && (!justice || gradeLoss(winner.verdict) === 0)) {
          return finish(winner, 'ready', winner.verdict, false);
        }
      }
    }
  }

  if (winner?.distance === 0) return finish(winner, 'ready', winner.verdict, winner.tight);

  const moving: Candidate[] = [];
  const fallback: Candidate[] = [];
  function propose(route: SlideRoute | undefined): void {
    if (!route) return;
    const item = candidate(route);
    if (!underLimit(item)) return;
    if (passesSlideBody(timing, route)) {
      moving.push(item);
      const smooth = smoothSlideMotion(route);
      if (smooth && passesSlideBody(timing, smooth)) moving.push(candidate(smooth));
    } else fallback.push(item);
  }

  const restrictions = !justice && seeds.length && available() ? judge.constraints?.(noteId) : undefined;
  let forbidden: Uint16Array | undefined;
  if (restrictions) {
    forbidden = new Uint16Array(timing.end + 1);
    for (let i = 0; i <= timing.end; i++) {
      const h = timing.first + i - restrictions.firstSample;
      forbidden[i] = (restrictions.forbid[h] ?? 0) |
        (restrictions.priorFree[h + 1] ?? 0) | (restrictions.priorFree[h + 2] ?? 0);
    }
  }
  const needRoute = () => available() || !staticWitness && !partial && !winner && moving.length === 0;
  for (const press of timing.starts.slice(0, long || hasHeaven ? 1 : 2)) {
    for (let w = width; w >= 1 && needRoute(); w--) {
      propose(followSlideCorridor(timing, press, w, center, 0.12,
        undefined, 0, undefined, justice ? 8 : 0));
      propose(followSlideCorridor(timing, press, w, center, 0.40, forbidden, 2, restrictions));
      const starts = staticSlideGrips(timing, w, center);
      for (const grip of starts.slice(0, long ? 1 : hasHeaven ? 2 : 3)) propose(traceSlideNodes(timing, note, press, w, grip.left, 0));
    }
  }
  offer?.(moving);
  const movingLimit = count + 12;
  for (const item of moving.sort(compare)) {
    if (!available() || count >= movingLimit || winner && item.distance > winner.distance) break;
    consider(item, false);
    if (!justice && robust()) break;
  }
  if (!robust() && available()) {
    const repairs = new Set<SlideRoute>();
    seeds.sort(compareGrades);
    for (const seed of seeds.slice(0, long ? 1 : 5)) {
      for (const route of repairPoses(note, chart, seed)) repairs.add(route);
    }
    const repairLimit = count + 8;
    for (const item of Array.from(repairs, candidate).sort(compare)) {
      if (!available() || count >= repairLimit) break;
      consider(item);
      if (robust()) break;
    }
    if (!robust()) {
      for (const item of fallback.sort(compare).slice(0, long ? 2 : 4)) {
        if (!available()) break;
        consider(item, false);
      }
    }
    if (!winner) {
      for (const seed of seeds.sort(compareGrades).slice(0, long ? 1 : 3)) {
        const head = seed.verdict.slide[0];
        if (head?.category !== 'SLIDE_HEAD' || head.grade >= target) continue;
        for (const shift of [-1, 2, -2]) {
          if (!available() || winner) break;
          const route = shiftSlideLanding(seed.route, shift * SLIDE_SAMPLE_MS);
          if (route) consider(candidate(route), false);
        }
      }
    }
    if (!winner) {
      for (const seed of seeds.sort(compareGrades).slice(0, long ? 1 : 4)) {
        if (!available()) break;
        for (const rows of [1, 2] as const) consider({ ...seed, route: withRows(seed.route, rows) }, false);
        if (robust()) break;
      }
    }
  }
  if (!justice && available() && (!winner || winner.distance > 0)) {
    // Give relaxed geometry its own shortlist so it cannot displace the regular search.
    const relaxed: Candidate[] = [];
    const press = timing.starts[0];
    for (let w = width; w >= 1; w--) {
      const bridged = followSlideCorridor(timing, press, w, center, 0.12, undefined, 0, undefined, 6);
      const anticipated = followSlideCorridor(timing, press, w, center, 0.12, undefined, 7, undefined, 5);
      const earlier = anticipated && shiftSlideBody(anticipated, -1.5 * MS_PER_FRAME);
      for (const route of [bridged, earlier]) {
        if (!route) continue;
        const item = candidate(route);
        if ((!winner || item.distance < winner.distance) && passesSlideBody(timing, route)) relaxed.push(item);
      }
    }
    for (const item of relaxed.sort(compare).slice(0, long ? 1 : 4)) {
      if (!available()) break;
      if (winner && item.distance > winner.distance) break;
      consider(item, false);
    }
  }
  if (winner) return finish(winner, 'ready', winner.verdict, winner.tight);
  if (partial && !long && available()) {
    const verdict = replay(partial.route, 5);
    if (complete(verdict)) {
      if (!justice) return finish(partial, 'ready', verdict);
      const early = shiftSlideBody(partial.route, -MS_PER_FRAME);
      const late = shiftSlideBody(partial.route, MS_PER_FRAME);
      if (early && late && available() && soloPasses(early) && soloPasses(late) &&
          complete(replay(early)) && available() && complete(replay(late))) {
        return finish(partial, 'ready', verdict, false);
      }
    }
    const retry = { ...partial, verdict };
    if (verdict.slide.length && compareGrades(retry, partial) < 0) partial = retry;
  }
  if (partial) return finish(partial, 'partial', partial.verdict);
  if (bestSoloMiss && available()) {
    const verdict = replay(bestSoloMiss.route);
    if (verdict.slide.length) return finish(bestSoloMiss, 'partial', verdict);
  }

  const witness = staticWitness ?? moving[0];
  if (witness) return finish(witness, 'partial', null);
  let estimate: Candidate | undefined;
  let fewestMisses = Infinity;
  for (const item of fallback.sort(compare)) {
    const missed = missedSlideCheckpoints(timing, item.route, fewestMisses);
    if (missed < fewestMisses) {
      estimate = item;
      fewestMisses = missed;
    }
  }
  const grip = staticSlideGrips(timing, width, center)[0];
  const route = estimate ?? candidate(traceSlideNodes(timing, note, timing.starts[0], width, grip.left, 0));
  const verdict = count === 0 ? replay(route.route) : null;
  if (!justice && verdict && complete(verdict)) return finish(route, 'ready', verdict);
  return finish(route, 'partial', verdict?.slide.length ? verdict : null);
}
