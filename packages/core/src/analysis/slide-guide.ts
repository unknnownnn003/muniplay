import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, SPACE } from '../constants.js';
import { buildSlideContactAreas } from '../kinematics.js';
import { DEFAULT_PLAY_OPTIONS, getPlayFrame, normalizePlayOptions, type PlayOptions } from '../options.js';
import { judgeTargetFrame, LaneArbiter, selectHeadWindow } from '../simulation/arbiter.js';
import { evaluateTapWindow, type GradeEvaluation } from '../simulation/judge.js';
import { JudgeGrade, type ChartData, type JudgeTick, type NoteData } from '../types.js';

export interface SlideGuideOptions {
  /** Number of adjacent keys covered by one hand, from 1 to 16. Default 4. */
  readonly handWidth?: number;
  /** Timing settings. Pass the displayed chart and note when mirrored. */
  readonly playOptions?: Partial<Pick<PlayOptions, 'judgePreset' | 'offsetA' | 'offsetB' | 'applyOffsetA'>>;
}

/** Inclusive windows in media time. Lane indices are zero-based. */
export interface SlideGuideLane {
  readonly lane: number;
  readonly prepareFromMs: number;
  readonly contactFromMs: number;
  readonly contactToMs: number;
  readonly prepareToMs: number;
}

export type SlideGuideAction = 'hold' | 'slide' | 'move';

export interface SlideGuideKeyframe {
  readonly ms: number;
  /** Left edge of the hand, in lane units. Width zero releases the keys. */
  readonly lane: number;
  readonly width: number;
  /** A move is lifted between keyframes. A slide interpolates the left edge. */
  readonly toNext: SlideGuideAction;
}

export interface SlideGuideStep {
  readonly kind: SlideGuideAction;
  readonly fromMs: number;
  readonly toMs: number;
  readonly fromLane: number;
  readonly fromWidth: number;
  readonly toLane: number;
  readonly toWidth: number;
  /** A lifted move's tested landing range with the other actions fixed, in half-frame increments. */
  readonly landFromMs?: number;
  readonly landToMs?: number;
}

export interface SlideGuideTolerance {
  readonly earlyMs: number;
  readonly lateMs: number;
}

export interface SlideGuide {
  readonly lanes: readonly SlideGuideLane[];
  readonly hand: readonly SlideGuideKeyframe[];
  readonly steps: readonly SlideGuideStep[];
  /** True when a route passes the isolated ground-judgement model. */
  readonly possible: boolean;
  /** An unresolved search gives no conclusion about feasibility. */
  readonly status: 'ready' | 'impossible' | 'unresolved';
  /** Offsets tested at half-frame increments on the 60 Hz and 120 Hz grids, up to two frames. */
  readonly tolerance: SlideGuideTolerance | null;
  /** Same timing test with the initial landing held fixed. */
  readonly bodyTolerance: SlideGuideTolerance | null;
  /** The guide does not run SimulationEngine. */
  readonly verified: false;
}

/** Samples the recommended touch mask, with no allocations. */
export function sampleSlideGuideMask(hand: readonly SlideGuideKeyframe[], ms: number): number {
  let lo = 0;
  let hi = hand.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (hand[mid].ms <= ms) lo = mid + 1;
    else hi = mid;
  }
  if (!lo || lo === hand.length) return 0;
  const a = hand[lo - 1];
  const b = hand[lo];
  if (a.toNext === 'move' && ms > a.ms) return 0;
  const lane = a.toNext === 'slide' ? a.lane + (b.lane - a.lane) * (ms - a.ms) / (b.ms - a.ms) : a.lane;
  return handMask(lane, a.width);
}

const f32 = Math.fround;
const LANES = SPACE.LANE_COUNT;
const MAX_SHIFT = 4; // Half-frame samples.
const SAMPLE_MS = MS_PER_FRAME / 2;

interface Interval {
  from: number;
  to: number;
}

interface Point {
  /** Fractional index on the half-frame grid. */
  sample: number;
  lane: number;
  kind: SlideGuideAction;
}

interface Timing {
  first: number;
  last: number;
  bodyFrom: number;
  nodeOffset: number;
  area: Uint16Array;
  trigger: Uint16Array;
  elapsed: Float32Array;
  head: Uint8Array;
  due: readonly Uint8Array[];
  headMask: number;
  limit: number;
}

function laneMask(lane: number, width: number): number {
  return ((1 << width) - 1) << lane;
}

function handMask(lane: number, width: number): number {
  // Keep interpolation ties consistent in media time and sample indices.
  return laneMask(Math.round(lane + 1e-9), width);
}

function lowerBound(values: Float32Array, value: number, inclusive = true): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < value || (!inclusive && values[mid] === value)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function groupIntervals(triples: Float32Array): Interval[][] {
  const lanes: Interval[][] = Array.from({ length: LANES }, () => []);
  for (let i = 0; i < triples.length; i += 3) {
    if (triples[i + 1] <= triples[i + 2]) {
      lanes[31 - Math.clz32(triples[i])].push({ from: triples[i + 1], to: triples[i + 2] });
    }
  }
  for (const lane of lanes) {
    lane.sort((a, b) => a.from - b.from);
    let count = 0;
    for (const interval of lane) {
      const previous = lane[count - 1];
      if (previous && interval.from <= previous.to) previous.to = Math.max(previous.to, interval.to);
      else lane[count++] = interval;
    }
    lane.length = count;
  }
  return lanes;
}

function sampleWindows(windows: Interval[][], frames: Float32Array): Uint16Array {
  const masks = new Uint16Array(frames.length);
  for (let lane = 0; lane < LANES; lane++) {
    for (const window of windows[lane]) {
      const end = lowerBound(frames, window.to, false);
      for (let i = lowerBound(frames, window.from); i < end; i++) masks[i] |= 1 << lane;
    }
  }
  return masks;
}

function buildTiming(
  note: NoteData, head: JudgeTick, ticks: readonly JudgeTick[], difficulty: number,
  options: PlayOptions, contact: Interval[][], prepare: Interval[][],
): Timing {
  const preset = JUDGE_TIMING_PRESETS[options.judgePreset];
  const win = selectHeadWindow(head, difficulty, preset)!;
  const offset = f32(options.offsetB);
  const mediaOffset = options.applyOffsetA ? f32(options.offsetA) : 0;
  const target = judgeTargetFrame(head.msec);
  const origin = f32(judgeTargetFrame(note.msec) + offset);
  const end = judgeTargetFrame(note.endMsec);
  const deadlines = ticks.map(tick => f32(judgeTargetFrame(tick.msec) + offset));
  const disabled = note.airType === 5 || note.airType === 8
    ? [] : (note.disabledKeepMsec ?? []).map(ms => f32(judgeTargetFrame(ms) + offset));
  const first = Math.floor(2 * (origin + mediaOffset + Math.min(-12, win.FAST_MIS - 2)));
  const stop = Math.ceil(2 * (Math.max(f32(target + offset) + win.LATE_MIS,
    deadlines[deadlines.length - 1] ?? -Infinity) + mediaOffset)) + 2 * ticks.length + 4;
  const frames = new Float32Array(stop - first + 1);
  const elapsed = new Float32Array(frames.length);
  const headGrades = new Uint8Array(frames.length);
  const arbiter = new LaneArbiter();
  arbiter.configure([head], difficulty, preset, offset);
  const grade: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  const headLane = Math.max(0, head.lane);
  const fast = arbiter.fastBoundary(0, headLane);
  const late = arbiter.lateBoundary(0, headLane);
  const duration = f32(end - judgeTargetFrame(note.msec) + preset.KEEP.OFFSET);
  elapsed.fill(NaN);
  for (let i = 0; i < frames.length; i++) {
    const play = frames[i] = getPlayFrame((i + first) / 2, options);
    if (play >= origin && f32(play - offset) <= end + 1 &&
        play <= f32(end + offset) + 1 - Math.min(0, preset.AIRHOLD.OFFSET)) {
      elapsed[i] = Math.min(f32(play - origin), duration);
    }
    const delta = f32(play - target);
    if (Math.trunc(target) >= 0 && delta >= fast && delta < late && evaluateTapWindow(delta, win, grade, offset)) {
      headGrades[i] = grade.grade === JudgeGrade.JUSTICE_HEAVEN ||
        (grade.grade === JudgeGrade.JUSTICE_CRITICAL && arbiter.promotesCritical(0, win, delta < offset)) ? 2 : 1;
    }
  }

  const due = [new Uint8Array(frames.length), new Uint8Array(frames.length), new Uint8Array(frames.length)];
  let last = 0;
  for (let grid = 0; grid < due.length; grid++) {
    let scored = 0;
    let hidden = 0;
    const stride = grid === 0 ? 1 : 2;
    for (let i = grid === 2 ? 1 : 0; i < frames.length && scored < deadlines.length; i += stride) {
      if (!Number.isNaN(elapsed[i]) && frames[i] >= disabled[hidden]) {
        due[grid][i] = 1;
        hidden++;
      } else if (frames[i] >= deadlines[scored]) {
        due[grid][i] = 2;
        scored++;
        last = Math.max(last, i);
      }
    }
  }
  return {
    first, last, bodyFrom: lowerBound(frames, origin), nodeOffset: 2 * (mediaOffset + offset) - first,
    elapsed, head: headGrades, due,
    area: sampleWindows(contact, frames), trigger: sampleWindows(prepare, frames),
    headMask: laneMask(headLane, Math.max(0, Math.min(LANES, head.lane + head.width) - headLane)),
    limit: preset.KEEP.KEEP_JHV,
  };
}

class RouteCheck {
  private readonly touched: Uint16Array;

  constructor(private readonly timing: Timing, private readonly width: number) {
    this.touched = new Uint16Array(timing.area.length);
  }

  passes(route: readonly Point[], shift = 0, bodyOnly = false): boolean {
    return this.failure(route, shift, bodyOnly) === Infinity;
  }

  failure(route: readonly Point[], shift = 0, bodyOnly = false): number {
    if (bodyOnly && route[1].sample + shift <= route[0].sample) return route[0].sample;
    const { last, bodyFrom } = this.timing;
    const firstPress = Math.ceil(route[0].sample + (bodyOnly ? 0 : shift));
    const stop = Math.max(last, firstPress + 2);
    const start = Math.min(firstPress, bodyFrom);
    const touched = this.touched;
    touched.fill(0, start, stop + 1);
    let cursor = 0;
    for (let i = firstPress; i <= stop; i++) {
      while (cursor + 1 < route.length && i >= route[cursor + 1].sample + shift) cursor++;
      const a = route[cursor];
      const b = route[cursor + 1];
      if (!b) break;
      const sample = a.sample + (cursor || !bodyOnly ? shift : 0);
      if (a.kind === 'move' && i > sample) continue;
      const lane = a.kind === 'slide' ? a.lane + (b.lane - a.lane) * (i - sample) / (b.sample + shift - sample) : a.lane;
      touched[i] = handMask(lane, this.width);
    }
    return this.test(start, stop, false);
  }

  /** Even an always-armed hand cannot improve on this contact history. */
  hasPossibleContact(): boolean {
    return this.test(this.timing.bodyFrom, this.timing.last, true) === Infinity;
  }

  private test(start: number, stop: number, ideal: boolean): number {
    const { area, trigger, head, headMask, elapsed, due, limit } = this.timing;
    let failure = Infinity;
    for (let grid = 0; grid < due.length; grid++) {
      const stride = grid === 0 ? 1 : 2;
      let i = grid === 2 ? (start | 1) : grid === 1 ? (start + 1) & ~1 : start;
      let armed = trigger[i - stride];
      let previous = 0;
      let accepted = 0;
      let hit = ideal;
      let seen = false;
      let lastHeld = 0;
      let gap = 0;
      let peak = 0;
      let gapExceededAt = Infinity;
      for (; i <= stop; i += stride) {
        const mask = this.touched[i];
        if (!hit && (mask & ~previous & headMask) && head[i]) {
          if (head[i] !== 2) {
            failure = Math.min(failure, i);
            break;
          }
          hit = true;
        }
        armed = (armed | (accepted & mask) | ~mask) & trigger[i];
        accepted = (ideal ? trigger[i] : armed & mask) & area[i];
        previous = mask;
        if (!Number.isNaN(elapsed[i])) {
          if (accepted) {
            seen = true;
            lastHeld = elapsed[i];
          }
          gap = f32(elapsed[i] - lastHeld);
          peak = Math.max(peak, gap);
          if (gap > limit && gapExceededAt === Infinity) gapExceededAt = i;
        }
        const checkpoint = due[grid][i];
        if (checkpoint) {
          if (checkpoint === 2 && (!seen || peak > limit)) {
            failure = Math.min(failure, gapExceededAt, i);
            break;
          }
          peak = gap;
          if (gap <= limit) gapExceededAt = Infinity;
        }
      }
      if (!hit) failure = Math.min(failure, i);
    }
    return failure;
  }

  tolerance(route: readonly Point[], bodyOnly: boolean, knownMargin = 0): SlideGuideTolerance {
    let early = knownMargin;
    let late = knownMargin;
    while (early < MAX_SHIFT && this.passes(route, -early - 1, bodyOnly)) early++;
    while (late < MAX_SHIFT && this.passes(route, late + 1, bodyOnly)) late++;
    return { earlyMs: early * SAMPLE_MS, lateMs: late * SAMPLE_MS };
  }
}

function selectTicks(chart: Pick<ChartData, 'judgeTicks'>, note: NoteData): JudgeTick[] {
  const ticks = chart.judgeTicks;
  let lo = 0;
  let hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ticks[mid].resTick < note.resTick) lo = mid + 1;
    else hi = mid;
  }
  const result: JudgeTick[] = [];
  for (let i = lo; i < ticks.length && ticks[i].resTick <= note.endResTick; i++) {
    const tick = ticks[i];
    if (tick.noteId === note.id && (tick.category === 'SLIDE_HEAD' || tick.category === 'SLIDE_TICK')) result.push(tick);
  }
  return result;
}

function posesAt(mask: number, width: number): number {
  let poses = mask;
  for (let i = 1; i < width; i++) poses |= mask >>> i;
  return poses & ((1 << (LANES - width + 1)) - 1);
}

function stableContacts(timing: Timing, first: number, width: number, margin: number): Int32Array {
  const { area, last } = timing;
  const count = LANES - width + 1;
  const coverage = new Uint16Array(area.length);
  for (let i = first - margin; i <= last + margin && i < area.length; i++) coverage[i] = posesAt(area[i], width);
  const runEnd = new Int32Array((last + 2) * count);
  for (let i = last; i >= first; i--) {
    let poses = coverage[i];
    for (let d = 1; d <= margin; d++) {
      poses &= coverage[i - d] & coverage[i + d];
    }
    const safe = poses || coverage[i];
    for (let p = 0; p < count; p++) {
      runEnd[i * count + p] = safe & (1 << p) ? Math.max(i + 1, runEnd[(i + 1) * count + p]) : i;
    }
  }
  return runEnd;
}

/** Prefer long stable positions, then test the connecting gestures against the sensor history. */
function followContacts(
  runEnd: Int32Array, start: number, end: number, lane: number, width: number, speed: number,
): Point[] {
  const points: Point[] = [{ sample: start, lane, kind: 'hold' }];
  const count = LANES - width + 1;
  const last = runEnd.length / count - 2;
  for (let i = Math.ceil(start); i <= last;) {
    const next = runEnd[i * count + lane];
    if (next > i) {
      i = next;
      continue;
    }
    let best = lane;
    let score = 0;
    for (let p = 0; p < count; p++) {
      const reach = runEnd[i * count + p] - i;
      const value = reach ? reach - Math.abs(p - lane) * 0.05 : -Infinity;
      if (value > score) {
        best = p;
        score = value;
      }
    }
    if (best !== lane) {
      const previous = points[points.length - 1];
      const to = Math.max(i + 0.125, previous.sample + 0.25);
      const from = Math.max(previous.sample, to - Math.max(2, Math.abs(lane - best) * speed));
      if (from > previous.sample) points.push({ sample: from, lane, kind: 'slide' });
      else previous.kind = 'slide';
      points.push({ sample: to, lane: best, kind: 'hold' });
      lane = best;
    }
    i++;
  }
  points.push({ sample: Math.max(end, points[points.length - 1].sample + 0.25), lane, kind: 'hold' });
  return points;
}

function trackNodes(
  note: NoteData, timing: Timing, start: number, end: number, lane: number, width: number, bias = 0, headHold = 0,
): Point[] {
  const points: Point[] = [{ sample: start, lane, kind: 'hold' }];
  if (headHold) points.push({ sample: start + headHold, lane, kind: 'hold' });
  const nodes = note.slideNodes!;
  const offset = timing.nodeOffset;
  for (let i = 1; i < nodes.length; i++) {
    const node = nodes[i];
    const target = 2 * judgeTargetFrame(node.msec) + offset;
    const previous = points[points.length - 1];
    const nextLane = Math.max(0, Math.min(LANES - width, node.lane + (node.width - width) / 2 + bias));
    const nextSample = Math.max(previous.sample + 0.25, target);
    const sample = Math.min(end, nextSample);
    const x = previous.lane + (nextLane - previous.lane) * (sample - previous.sample) / (nextSample - previous.sample);
    if (x !== previous.lane) previous.kind = 'slide';
    points.push({ sample, lane: x, kind: 'hold' });
    if (sample === end) break;
  }
  if (points[points.length - 1].sample < end) points.push({ sample: end, lane: points[points.length - 1].lane, kind: 'hold' });
  return points;
}

function insertLift(route: readonly Point[], from: number, to: number): Point[] | undefined {
  let i = 0;
  while (route[i + 1].sample <= from) i++;
  let j = i;
  while (route[j + 1].sample <= to) j++;
  for (let k = i; k <= j; k++) if (route[k].kind === 'move') return;
  const at = (index: number, sample: number) => {
    const a = route[index];
    const b = route[index + 1];
    return a.kind === 'slide' ? a.lane + (b.lane - a.lane) * (sample - a.sample) / (b.sample - a.sample) : a.lane;
  };
  return [
    ...route.slice(0, route[i].sample === from ? i : i + 1),
    { sample: from, lane: at(i, from), kind: 'move' },
    { sample: to, lane: at(j, to), kind: route[j].kind },
    ...route.slice(j + 1),
  ];
}

function restoreContact(route: Point[], check: RouteCheck): Point[] | undefined {
  let failure = check.failure(route);
  for (let attempt = 0; attempt < 8 && failure !== Infinity; attempt++) {
    let next: Point[] | undefined;
    let best = failure;
    // Two half-frame samples let both 60 Hz phases see a free key.
    for (const delta of [-3, -2, -4, -1, -5, 0, -6, 1]) {
      const to = failure + delta + 0.125;
      const from = to - 2.25;
      if (from <= route[0].sample + 2 || to >= route[route.length - 1].sample) continue;
      const candidate = insertLift(route, from, to);
      if (!candidate) continue;
      const result = check.failure(candidate);
      if (result === Infinity) return candidate;
      if (result > best) {
        best = result;
        next = candidate;
      }
    }
    if (!next) return;
    route = next;
    failure = best;
  }
  if (failure === Infinity) return route;
}

function simplify(route: Point[], check: RouteCheck, margin: number): Point[] {
  if (route.length < 4) return route;
  const span = Math.ceil(route[route.length - 1].sample - route[0].sample);
  // Each simplification rechecks the full route, including timing shifts.
  let samplesLeft = 7200;
  let start = 0;
  while (start < route.length - 2 && samplesLeft >= span) {
    const left = route[start];
    if (left.kind === 'move' || route[start + 1].kind === 'move') {
      start++;
      continue;
    }
    const direction = Math.sign(route[start + 1].lane - left.lane);
    let end = start + 2;
    while (end < route.length - 1) {
      const delta = Math.sign(route[end].lane - route[end - 1].lane);
      if (route[end].kind === 'move' || (delta && direction && delta !== direction)) break;
      end++;
    }
    end--;
    if (end > start + 1) {
      samplesLeft -= span;
      const right = route[end];
      const kind = left.lane === right.lane ? 'hold' : 'slide';
      const candidate: Point[] = [...route.slice(0, start), { ...left, kind }, ...route.slice(end)];
      if (check.passes(candidate) && bodyMargin(check, candidate, margin) === margin) route = candidate;
    }
    start++;
  }
  return route;
}

function bodyMargin(check: RouteCheck, route: readonly Point[], cap = MAX_SHIFT): number {
  let margin = 0;
  while (margin < cap && check.passes(route, -margin - 1, true) && check.passes(route, margin + 1, true)) margin++;
  return margin;
}

function toSteps(route: readonly Point[], first: number, width: number, check: RouteCheck): SlideGuideStep[] {
  const steps: SlideGuideStep[] = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    let b = route[i];
    if (a.kind === 'slide') {
      const direction = Math.sign(b.lane - a.lane);
      while (i + 1 < route.length) {
        const next = route[i + 1];
        if (b.kind === 'slide' && Math.sign(next.lane - b.lane) === direction) {
          b = route[++i];
        } else if (b.kind === 'hold' && next.sample - b.sample <= 4 && next.kind === 'slide' && i + 2 < route.length &&
            Math.sign(route[i + 2].lane - next.lane) === direction) {
          i += 2;
          b = route[i];
        } else break;
      }
    } else if (a.kind === 'hold') {
      while (b.kind === 'hold' && i + 1 < route.length) b = route[++i];
    }
    let landFromMs: number | undefined;
    let landToMs: number | undefined;
    if (a.kind === 'move') {
      let early = b.sample;
      let late = b.sample;
      const probe = route.slice();
      for (let d = 1; b.sample - d > a.sample; d++) {
        probe[i] = { ...b, sample: b.sample - d };
        if (!check.passes(probe)) break;
        early = b.sample - d;
      }
      for (let d = 1; i + 1 < route.length && b.sample + d < route[i + 1].sample; d++) {
        probe[i] = { ...b, sample: b.sample + d };
        if (!check.passes(probe)) break;
        late = b.sample + d;
      }
      landFromMs = (early + first) * SAMPLE_MS;
      landToMs = (late + first) * SAMPLE_MS;
    }
    steps.push({
      kind: a.kind, fromMs: (a.sample + first) * SAMPLE_MS, toMs: (b.sample + first) * SAMPLE_MS,
      fromLane: a.lane, toLane: b.lane, fromWidth: width, toWidth: width, landFromMs, landToMs,
    });
  }
  return steps;
}

/** Recommends one hand for the ground portion of an isolated SLIDE. */
export function buildSlideGuide(chart: Pick<ChartData, 'header' | 'judgeTicks'>, note: NoteData, options?: SlideGuideOptions): SlideGuide {
  const empty: SlideGuide = {
    lanes: [], hand: [], steps: [], possible: false, status: 'unresolved', verified: false,
    tolerance: null, bodyTolerance: null,
  };
  if (note.noteType !== 2 || !note.slideNodes || note.slideNodes.length < 2) return empty;
  const ticks = selectTicks(chart, note);
  const head = ticks.shift();
  if (head?.category !== 'SLIDE_HEAD') return empty;
  const handWidth = options?.handWidth ?? 4;
  const width = Number.isFinite(handWidth) ? Math.min(LANES, Math.max(1, Math.round(handWidth))) : 4;
  const play = options?.playOptions ? normalizePlayOptions(options.playOptions) : DEFAULT_PLAY_OPTIONS;
  const preset = JUDGE_TIMING_PRESETS[play.judgePreset];
  const offset = f32(play.offsetB);
  const mediaOffset = play.applyOffsetA ? f32(play.offsetA) : 0;
  const contact = groupIntervals(buildSlideContactAreas(note.slideNodes, preset, offset));
  const prepare = groupIntervals(buildSlideContactAreas(note.slideNodes, preset, offset, true));
  const lanes: SlideGuideLane[] = [];
  const ms = (frame: number) => (frame + mediaOffset) * MS_PER_FRAME;
  for (let lane = 0; lane < LANES; lane++) {
    let p = 0;
    for (const area of contact[lane]) {
      while (p + 1 < prepare[lane].length && prepare[lane][p].to < area.from) p++;
      const trigger = prepare[lane][p];
      if (!trigger) continue;
      lanes.push({
        lane, prepareFromMs: ms(trigger.from), contactFromMs: ms(area.from),
        contactToMs: ms(area.to), prepareToMs: ms(trigger.to),
      });
    }
  }
  const timing = buildTiming(note, head, ticks, chart.header.difficulty, play, contact, prepare);
  const check = new RouteCheck(timing, width);
  const firstHead = timing.head.indexOf(2);
  const lastHead = timing.head.lastIndexOf(2);
  if (!timing.headMask || firstHead < 0) return { ...empty, lanes, status: 'impossible' };
  const start = (firstHead + lastHead - 1) / 2 - 0.125;
  const end = Math.max(start + 5, timing.last + 1.125);
  const centre = (head.lane * 2 + head.width - width) / 2;
  const poses = posesAt(timing.headMask, width);
  const starts: number[] = [];
  for (let lane = 0; lane <= LANES - width; lane++) if (poses & (1 << lane)) starts.push(lane);
  starts.sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));

  let best: Point[] | undefined;
  let bestMargin = -1;
  const consider = (route: Point[]) => {
    if (best && bestMargin === MAX_SHIFT && route.length >= best.length) return;
    if (!check.passes(route)) return;
    const margin = bodyMargin(check, route);
    if (!best || margin > bestMargin || (margin === bestMargin && route.length < best.length)) {
      best = route;
      bestMargin = margin;
    }
  };

  for (const lane of starts) {
    consider([{ sample: start, lane, kind: 'hold' }, { sample: end, lane, kind: 'hold' }]);
    if (bestMargin === MAX_SHIFT) break;
  }
  for (let press = firstHead; !best && press < lastHead; press++) {
    if (press === Math.ceil(start)) continue;
    const landing = press - 0.125;
    for (const lane of starts) {
      consider([{ sample: landing, lane, kind: 'hold' }, { sample: end, lane, kind: 'hold' }]);
      if (bestMargin === MAX_SHIFT) break;
    }
  }
  if (!best) {
    const stable: Int32Array[] = [];
    for (const lane of starts) {
      if (ticks.length) consider(trackNodes(note, timing, start, end, lane, width));
      for (const margin of [4, 0, 2]) {
        const runs = stable[margin] ?? (stable[margin] = stableContacts(timing, Math.ceil(start), width, margin));
        consider(followContacts(runs, start, end, lane, width, 1.1));
        if (bestMargin === MAX_SHIFT) break;
        consider(followContacts(runs, start, end, lane, width, 0.25));
      }
      if (bestMargin === MAX_SHIFT) break;
    }
  }

  if (!best) {
    if (!check.hasPossibleContact()) return { ...empty, lanes, status: 'impossible' };
    const bias = (width - 1) / 2;
    for (const shift of [-bias, bias]) consider(trackNodes(note, timing, start, end, starts[0], width, shift));
    for (const lane of starts) {
      if (best) break;
      for (const headHold of [2, 4]) consider(trackNodes(note, timing, start, end, lane, width, 0, headHold));
    }
    if (!best) {
      const route = trackNodes(note, timing, start, end, starts[0], width);
      const repaired = restoreContact(route, check);
      if (repaired) consider(repaired);
    }
  }

  if (!best) return { ...empty, lanes };
  const route = simplify(best, check, bestMargin);
  return {
    lanes,
    hand: route.map((p, i): SlideGuideKeyframe => ({
      ms: (p.sample + timing.first) * SAMPLE_MS, lane: p.lane, width: i + 1 === route.length ? 0 : width, toNext: p.kind,
    })),
    steps: toSteps(route, timing.first, width, check),
    possible: true, status: 'ready', verified: false,
    tolerance: check.tolerance(route, false), bodyTolerance: check.tolerance(route, true, bestMargin),
  };
}
