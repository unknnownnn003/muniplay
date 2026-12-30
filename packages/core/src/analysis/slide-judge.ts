import { MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { getPlayFrame } from '../options.js';
import { SimulationEngine } from '../simulation/engine.js';
import type { GradeEvaluation } from '../simulation/judge.js';
import { helperInterferes } from './slide-judge-effects.js';
import { JudgeGrade, type ChartData } from '../types.js';
import { areaAt, isKeep, keepDeadline, keySpan, prepareSlideContext, precedingKeep, PRE_ROLL, type GroundNote, type GroundTick } from './slide-judge-context.js';
import {
  bothRows, candidateMask, groundKeys, planSlideInput, replaySlideInput, rowBits, tapIsHeaven,
  type SlideInput, type SlideScene, type SlideTrace,
} from './slide-judge-input.js';
import {
  slideContactKeyMask, type SlideHelperPress, type SlideMissCause, type SlideRoute, type SlideRows,
  type SlideTickResult, type SlideVerdict,
} from './slide-route.js';

export interface SlideJudgeOptions {
  /** Replays the selected input from the beginning of the full chart for comparison. */
  readonly fullReplay?: boolean;
  /** Check all overlapping ground windows with only the two displayed hands. */
  readonly twoHands?: boolean;
  /** Supporting HOLDs remain required even after a contact is shortened or deleted. */
  readonly holdIds?: readonly number[];
  /** Number of shared helper streams to try, from 1 through 5. */
  readonly maxAttempts?: number;
  /** Minimum grade the helper searches for on affected notes. allJhv still reports Heaven only. */
  readonly target?: JudgeGrade;
}

export interface SlideJudgeConstraints {
  /** Integer half-frame index in media time, with zero at media time zero. */
  readonly firstSample: number;
  /** Whole-key restrictions for two-row contacts, indexed relative to firstSample. */
  readonly forbid: Uint16Array;
  readonly noRise: Uint16Array;
  readonly priorFree: Uint16Array;
}

export interface SlideJudge {
  /** An empty result has no verified judgements. */
  judge(noteId: number, route: SlideRoute, opts?: SlideJudgeOptions): SlideVerdict;
  constraints(noteId: number): SlideJudgeConstraints;
}

const HALF_MS = MS_PER_FRAME / 2;
const MAX_WORK = 720_000;
const JHV = JudgeGrade.JUSTICE_HEAVEN;
const f = Math.fround;
const EMPTY: SlideVerdict = { slide: [], nearby: [], helpers: [], allJhv: false };
const NO_HELPERS: SlideInput = { rows: new Uint32Array(), owner: new Int32Array() };

function sampleContactMask(contact: SlideRoute[number], ms: number): number {
  const { points, rows } = contact;
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].ms <= ms) lo = mid + 1;
    else hi = mid;
  }
  if (!lo || lo === points.length) return 0;
  const a = points[lo - 1];
  const b = points[lo];
  let left = a.lane;
  let right = a.lane + a.width;
  if (a.toNext === 'slide') {
    const fraction = (ms - a.ms) / (b.ms - a.ms);
    left += (b.lane - left) * fraction;
    right += (b.lane + b.width - right) * fraction;
  }
  const sensors = rows === 3 ? 3 : 3 - rows;
  return rowBits(slideContactKeyMask(left, right - left)) * sensors;
}

/** Samples the interleaved 32-bit ground mask. Bit 2 * lane is the upper sensor. */
export function sampleSlideRouteMask(route: SlideRoute, ms: number): number {
  let raw = 0;
  for (let i = 0; i < route.length; i++) raw |= sampleContactMask(route[i], ms);
  return raw >>> 0;
}

function sampleRoute(route: SlideRoute, first: number, size: number): Uint32Array {
  const fixed = new Uint32Array(size);
  for (const contact of route) {
    const { points } = contact;
    if (points.length < 2) continue;
    const begin = Math.max(first, Math.floor(points[0].ms / HALF_MS));
    const end = Math.min(first + size, Math.ceil(points[points.length - 1].ms / HALF_MS) + 1);
    for (let half = begin; half < end; half++) fixed[half - first] |= sampleContactMask(contact, half * HALF_MS);
  }
  return fixed;
}

function routeBounds(route: SlideRoute): { from: number; to: number; keys: number } | null {
  let from = Infinity;
  let to = -Infinity;
  let keys = 0;
  for (const contact of route) {
    if (contact.rows !== 1 && contact.rows !== 2 && contact.rows !== 3) return null;
    if (contact.points.length < 2) continue;
    let prior = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    for (const point of contact.points) {
      if (point.ms <= prior || !Number.isFinite(point.ms) ||
          !Number.isFinite(point.lane) || !Number.isFinite(point.width) || point.width < 0) return null;
      prior = point.ms;
      left = Math.min(left, point.lane);
      right = Math.max(right, point.lane + point.width);
    }
    keys |= slideContactKeyMask(left, right - left);
    from = Math.min(from, contact.points[0].ms / MS_PER_FRAME);
    to = Math.max(to, prior / MS_PER_FRAME);
  }
  return { from, to, keys };
}

function sameTicks(a: GroundTick[], b: GroundTick[]): boolean {
  return a.length === b.length && a.every((tick, i) => tick === b[i]);
}

function touchStart(scene: SlideScene, tick: GroundTick, body: GroundNote): number {
  // Before the first keep checkpoint, touching the trigger band can affect later holds.
  if (tick.firstKeep) return body.from;
  // Cover the press and sweep phases, including a sensor held at the preceding sample.
  if (tick.flick) {
    return Math.floor((tick.target + scene.context.media + scene.context.offset + tick.window!.FAST_MIS) * 2) / 2 - 0.5;
  }
  return tick.from;
}

function touchesTick(scene: SlideScene, tick: GroundTick, body: GroundNote, from: number, to: number,
  helpers?: Uint32Array): boolean {
  const { context, first, fixed } = scene;
  const keep = isKeep(tick);
  const begin = Math.max(0, Math.ceil(from * 2) - first);
  const end = Math.min(fixed.length - 1, Math.ceil(to * 2) - first);
  const keys = tick.flick ? keySpan(tick.flick.left, tick.flick.right) : tick.keys;
  for (let i = begin; i <= end; i++) {
    const held = fixed[i] | (helpers?.[i] ?? 0);
    const prior = tick.window
      ? (fixed[i - 1] ?? 0) | (fixed[i - 2] ?? 0) | (helpers?.[i - 1] ?? 0) | (helpers?.[i - 2] ?? 0)
      : 0;
    const sample = groundKeys(held | prior);
    if (!sample) continue;
    if (!keep && !(keys & sample)) continue;
    const play = getPlayFrame((first + i) / 2, context.options);
    if (keep) {
      if (areaAt(body.trigger, play, body.keys) & sample) return true;
    } else if (!tick.window || tick.flick || (candidateMask(context, tick, f(play - tick.target)) & sample)) return true;
  }
  return false;
}

function reportedTicks(scene: SlideScene, helpers?: Uint32Array, twoHands = false, holdIds?: readonly number[]): number[] {
  const bodyById = scene.context.notes;
  const direct: number[] = [];
  let earliest = Infinity;
  let latest = -Infinity;
  for (let i = 0; i < scene.fixed.length; i++) {
    if (!(scene.fixed[i] | (helpers?.[i] ?? 0))) continue;
    earliest = Math.min(earliest, (scene.first + i) / 2);
    latest = (scene.first + i) / 2 + 1;
  }
  for (let i = 0; i < scene.ticks.length; i++) {
    const tick = scene.ticks[i];
    const body = bodyById.get(tick.tick.noteId)!;
    const from = touchStart(scene, tick, body);
    const to = tick.to + (tick.flick || isKeep(tick) ? 0.5 : 0);
    if (tick.tick.noteId === scene.target.note.id || holdIds?.includes(tick.tick.noteId) ||
        (from <= latest && Math.ceil(to * 2) >= earliest * 2 && (twoHands || touchesTick(scene, tick, body, from, to, helpers)))) {
      direct.push(i);
    }
  }
  return direct;
}

function addPriorityDuties(scene: SlideScene, primary: readonly number[]): void {
  const pending = [...primary];
  for (let j = 0; j < pending.length; j++) {
    const selected = scene.ticks[pending[j]];
    if (!selected.window || selected.flick) continue;
    for (let i = pending[j] - 1; i >= 0; i--) {
      const other = scene.ticks[i];
      if (other.target < selected.from - scene.context.media - scene.context.offset - PRE_ROLL) break;
      if (scene.helperTicks[i] || !other.window || Math.trunc(other.target) >= Math.trunc(selected.target) ||
          !(other.keys & selected.keys) || other.from >= selected.to || other.to <= selected.from || other.to < scene.first / 2) continue;
      scene.helperTicks[i] = 1;
      scene.helperNotes.add(other.tick.noteId);
      pending.push(i);
    }
  }
}

function activeHelpers(scene: SlideScene, input: SlideInput): SlideHelperPress[] {
  const presses: SlideHelperPress[] = [];
  for (let lane = 0; lane < 16; lane++) {
    const a = lane * 2;
    for (let i = 0; i < input.rows.length;) {
      const bits = (input.rows[i] >>> a) & 3;
      if (!bits) { i++; continue; }
      const start = i;
      const owners = i * 32 + a;
      const upper = bits & 1 ? input.owner[owners] : 0;
      const lower = bits & 2 ? input.owner[owners + 1] : 0;
      for (i++; i < input.rows.length; i++) {
        if (((input.rows[i] >>> a) & 3) !== bits ||
            ((bits & 1) && input.owner[i * 32 + a] !== upper) ||
            ((bits & 2) && input.owner[i * 32 + a + 1] !== lower)) break;
      }
      const fromMs = (scene.first + start) * HALF_MS;
      const toMs = (scene.first + i) * HALF_MS;
      if (lower === upper) presses.push({ noteId: lower - 1, fromMs, toMs, lane, width: 1, rows: 3 });
      else {
        if (lower) presses.push({ noteId: lower - 1, fromMs, toMs, lane, width: 1, rows: 1 });
        if (upper) presses.push({ noteId: upper - 1, fromMs, toMs, lane, width: 1, rows: 2 });
      }
    }
  }
  return presses.sort((a, b) => a.fromMs - b.fromMs || a.lane - b.lane);
}

function gradeOf(trace: SlideTrace, index: number): JudgeGrade {
  return Math.max(JudgeGrade.GUILTY, trace.grade[index]) as JudgeGrade;
}

function phaseStart(phase: number, i: number): number {
  return phase && (i & 1) !== phase - 1 ? i + 1 : i;
}

function worstTrace(traces: SlideTrace[], index: number): SlideTrace {
  let worst = traces[0];
  for (let i = 1; i < traces.length; i++) {
    if (traces[i].grade[index] < worst.grade[index]) worst = traces[i];
  }
  return worst;
}

interface Diagnosis { cause: SlideMissCause; fromMs?: number; toMs?: number }

interface KeepEvidence {
  first: number;
  stride: number;
  contact: Int32Array;
  firstTouch: number;
  firstArmedTouch: number;
}

function inspectKeep(scene: SlideScene, body: GroundNote, trace: SlideTrace, helper: SlideInput): KeepEvidence {
  const { fixed, first: sceneFirst, context } = scene;
  const stride = trace.phase ? 2 : 1;
  const first = phaseStart(trace.phase, Math.max(sceneFirst, Math.floor(body.from * 2) - 1));
  const end = Math.min(sceneFirst + fixed.length - 1, Math.ceil(body.to * 2) + 2);
  const contact = new Int32Array(Math.max(0, Math.floor((end - first) / stride) + 1));
  let last = Math.ceil(Math.max(body.start * 2, first));
  let firstTouch = Infinity;
  let firstArmedTouch = Infinity;
  let armed = 0;
  for (let i = 0; i < contact.length; i++) {
    const h = first + i * stride;
    const play = getPlayFrame(h / 2, context.options);
    const raw = fixed[h - sceneFirst] | helper.rows[h - sceneFirst];
    const area = bothRows(areaAt(body.area, play, body.keys));
    const trigger = bothRows(areaAt(body.trigger, play, body.keys));
    armed = (armed | ~raw) & trigger;
    if (area & raw) {
      firstTouch = Math.min(firstTouch, h);
      if (area & raw & armed) firstArmedTouch = Math.min(firstArmedTouch, h);
      last = h;
    }
    contact[i] = last;
  }
  return { first, stride, contact, firstTouch, firstArmedTouch };
}

function diagnose(scene: SlideScene, index: number, trace: SlideTrace, helper: SlideInput, keep: Map<number, KeepEvidence>): Diagnosis {
  const g = scene.ticks[index];
  const { context, first, fixed } = scene;
  const { offset, options, preset, media } = context;
  const own = g.tick.noteId === scene.target.note.id;
  const step = trace.phase ? 2 : 1;
  const fixedAt = (half: number) => half < first ? scene.before(half) : fixed[half - first] ?? 0;
  const merged = (half: number) => fixedAt(half) | (helper.rows[half - first] ?? 0);
  const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  if (own && g.tick.category === 'SLIDE_HEAD' && !g.keys) return { cause: 'head-missing' };
  if (trace.grade[index] < 0) return { cause: 'other' };

  if (g.tick.category === 'MINE') {
    let contact = 0;
    let firstTouch = Infinity;
    const mine = preset.MINE;
    const elapsed = (half: number) => f(f(f(getPlayFrame(half / 2, options) - g.target) - f(mine.OFFSET)) - offset);
    for (let h = phaseStart(trace.phase, Math.floor(g.from * 2)); h <= trace.frame[index]; h += step) {
      if (!(g.keys & groundKeys(fixedAt(h)))) continue;
      const clipped = f(Math.min(elapsed(h), f(mine.OUT)) - Math.max(elapsed(h - step), f(mine.IN)));
      if (clipped <= 0) continue;
      firstTouch = Math.min(firstTouch, h - step);
      contact = f(contact + clipped);
    }
    if (contact >= f(mine.NG)) return { cause: 'mine', fromMs: Math.max(g.from * MS_PER_FRAME, firstTouch * HALF_MS) };
    return { cause: 'other' };
  }

  if (isKeep(g)) {
    const body = context.notes.get(g.tick.noteId)!;
    const checkpoint = trace.frame[index];
    let evidence = keep.get(g.tick.noteId);
    if (!evidence) {
      evidence = inspectKeep(scene, body, trace, helper);
      keep.set(g.tick.noteId, evidence);
    }
    const before = Math.max(g.from, precedingKeep(body, f(g.target + offset) + media));
    const start = Math.max(evidence.first, phaseStart(trace.phase, Math.ceil(before * 2)));
    const end = Math.min(checkpoint, (body.end + preset.KEEP.OFFSET) * 2);
    const { first: inspectFrom, stride, contact, firstTouch, firstArmedTouch } = evidence;
    if (body.trigger && scene.first <= Math.floor(body.from * 2) && firstTouch <= checkpoint &&
        firstArmedTouch > checkpoint && trace.grade[index] === JudgeGrade.GUILTY) {
      const otherCanArm = scene.notes.some(note => note !== body && note.checkpoints &&
        (note.keys & body.keys) && note.start <= checkpoint / 2 && note.end >= body.from);
      if (!otherCanArm) return { cause: 'never-released' };
    }
    for (let h = start; h <= checkpoint; h += stride) {
      const since = contact[(h - inspectFrom) / stride];
      if (Math.min(h, end) - since <= 2 * preset.KEEP.KEEP_JHV || !Number.isFinite(since)) continue;
      let to = h;
      while (to + stride <= checkpoint && contact[(to + stride - inspectFrom) / stride] === since) to += stride;
      return { cause: 'gap', fromMs: since * HALF_MS, toMs: Math.min(end, to) * HALF_MS };
    }
    return { cause: 'other' };
  }

  const hit = trace.grade[index] > JudgeGrade.GUILTY;
  if (g.flick && hit) return { cause: 'flick', fromMs: trace.press[index] * HALF_MS, toMs: trace.frame[index] * HALF_MS };
  if (!g.window) return { cause: 'other' };
  if (hit) {
    const press = trace.press[index];
    const fromMs = press * HALF_MS;
    if (own) return { cause: trace.side[index] < 0 ? 'head-early' : 'head-late', fromMs };
    const effective = candidateMask(context, g, f(getPlayFrame(press / 2, options) - g.target));
    const rose = merged(press) & ~merged(press - step);
    if (effective & groundKeys(rose & fixedAt(press)) && !(effective & groundKeys(rose & ~fixedAt(press)))) {
      return { cause: trace.side[index] < 0 ? 'pressed-early' : 'pressed-late', fromMs };
    }
    return { cause: 'other' };
  }

  let heavenSample = false;
  let free = false;
  let taken = false;
  let heldFromOpen = true;
  let eligibleSample = false;
  for (let h = phaseStart(trace.phase, Math.floor(g.from * 2) - 1); h <= Math.ceil(g.to * 2) + 1; h += step) {
    const elapsed = f(getPlayFrame(h / 2, options) - g.target);
    const effective = candidateMask(context, g, elapsed);
    if (!effective) continue;
    eligibleSample = true;
    const keys = bothRows(effective);
    const hand = fixedAt(h);
    const previous = merged(h - step);
    if (!(keys & hand & previous) || (keys & hand & ~previous)) heldFromOpen = false;
    if (!tapIsHeaven(context, g, elapsed, scratch)) continue;
    heavenSample = true;
    if (keys & (~(fixedAt(h - step) | hand) | (hand & ~fixedAt(h - step)))) free = true;
    const rise = groundKeys(merged(h) & ~previous) & effective;
    if (!rise || g.flick) continue;
    let captured = 0;
    for (let i = 0; i < scene.ticks.length; i++) {
      const earlier = scene.ticks[i];
      if (!earlier.window || trace.grade[i] <= 0 || trace.press[i] !== h ||
          Math.trunc(earlier.target) >= Math.trunc(g.target)) continue;
      captured |= candidateMask(context, earlier, f(getPlayFrame(h / 2, options) - earlier.target));
    }
    if ((rise & ~captured) === 0) taken = true;
  }
  if (taken) return { cause: 'taken' };
  if (eligibleSample && heldFromOpen && own) return { cause: 'never-released' };
  if (heavenSample && !free && !own) return { cause: 'covered' };
  if (g.flick) return { cause: 'flick' };
  if (own && heavenSample) return { cause: 'head-missing' };
  return { cause: 'other' };
}

function hasNoHeavenSample(context: SlideScene['context'], tick: GroundTick): boolean {
  if (!tick.window || tick.flick) return false;
  if (Math.trunc(tick.target) < 0) return true;
  // Even with every sensor free and priority ignored, each 60 Hz phase needs a JHV sample.
  const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  let phases = 0;
  for (let h = Math.floor(tick.from * 2) - 1; h <= Math.ceil(tick.to * 2) + 1; h++) {
    const elapsed = f(getPlayFrame(h / 2, context.options) - tick.target);
    if (candidateMask(context, tick, elapsed) && tapIsHeaven(context, tick, elapsed, scratch)) phases |= 1 << (h & 1);
    if (phases === 3) return false;
  }
  return true;
}

function sameInput(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function evaluate(scene: SlideScene, primary: number[], attempts: number) {
  let bestValue = Infinity;
  let bestInput: SlideInput | undefined;
  let bestTraces: SlideTrace[] = [];
  let bestIndices = primary;
  let bestExternal: number[] = [];
  let bestThrough = scene.helperEnd;
  const firstPass = new Set(primary);
  const tried: Uint32Array[] = [];
  const starts = [Infinity, Infinity, Infinity];
  for (let i = 0; i < scene.fixed.length; i++) {
    if (!scene.fixed[i]) continue;
    const half = scene.first + i;
    starts[0] = Math.min(starts[0], half);
    starts[(half & 1) + 1] = Math.min(starts[(half & 1) + 1], half);
    if (starts.every(Number.isFinite)) break;
  }
  let guardPass = false;
  let retry = 2;
  let keepRetry = true;
  const handoffLimit = scene.first + scene.fixed.length - 1;
  let guarded: readonly number[] = [];
  let pose = 0;
  for (let attempt = 0; attempt < attempts; attempt++, pose++) {
    const planned = scene.helperNotes.size > 1 ? planSlideInput(scene, pose) : undefined;
    const input = planned?.input ?? NO_HELPERS;
    if (tried.some(rows => sameInput(rows, input.rows))) continue;
    tried.push(input.rows);
    const touched = planned?.extendsContact ? reportedTicks(scene, input.rows) : primary;
    let through = scene.first + 2;
    for (const index of touched) {
      const tick = scene.ticks[index];
      const deadline = isKeep(tick) ? keepDeadline(scene.context.notes.get(tick.tick.noteId)!, tick.to) : -Infinity;
      through = Math.max(through, Math.ceil((Math.max(tick.to, deadline) + 2) * 2));
    }
    // Unrelated ticks after the replay horizon cannot affect this attempt.
    const truncated = planned?.trace.carriedKeep && through < scene.helperEnd &&
      (planned.pending > scene.helperEnd || planned.trace.frame.some((frame, i) =>
        frame > through && (planned.trace.carriedKeep![i] !== 0 || touched.includes(i))));
    const traces = [
      !planned || scene.fullEngine || truncated ? replaySlideInput(scene, input, 0, through) : planned.finish(through),
      replaySlideInput(scene, input, 1, through),
      replaySlideInput(scene, input, 2, through),
    ];
    const indices = primary.filter(i => scene.ticks[i].tick.noteId === scene.target.note.id ||
      traces.some(trace => trace.grade[i] < 0 || trace.frame[i] >= starts[trace.phase]));
    let needsKeep = false;
    if (scene.keepWatches.length) {
      for (let i = 0; i < scene.ticks.length; i++) {
        if (scene.keepByTick[i] < 0 || firstPass.has(i) ||
            !traces.some(trace => trace.carriedKeep?.[i])) continue;
        indices.push(i);
        const tick = scene.ticks[i];
        const handoff = Math.ceil(tick.to * 2);
        if (keepRetry && gradeOf(worstTrace(traces, i), i) < scene.gradeTarget && !scene.helperTicks[i] &&
            handoff <= handoffLimit) {
          scene.helperEnd = Math.max(scene.helperEnd, handoff);
          scene.helperTicks[i] = 1;
          scene.helperNotes.add(tick.tick.noteId);
          needsKeep = true;
        }
      }
      indices.sort((a, b) => a - b);
    }
    const external = touched.filter(i => !firstPass.has(i) && helperInterferes(scene, i, input, traces));
    let value = 0;
    for (const i of indices) {
      const grade = gradeOf(worstTrace(traces, i), i);
      if (grade < JHV) value += (JHV - grade) * (grade < scene.gradeTarget ? 16 : 1);
    }
    const rank = value * (scene.ticks.length + 1) + external.length;
    if (rank < bestValue) {
      bestValue = rank;
      bestInput = input;
      bestTraces = traces;
      bestIndices = indices;
      bestExternal = external;
      bestThrough = through;
    }
    if (rank === 0) break;
    if (retry && guardPass) {
      // If avoidance cost a required hit, try explicitly completing the outside note.
      for (const i of guarded) {
        scene.protectedHeads[i] = 0;
        scene.helperTicks[i] = 1;
        scene.helperNotes.add(scene.ticks[i].tick.noteId);
      }
      guardPass = false;
      attempts++;
      retry--;
    } else if (needsKeep && keepRetry) {
      keepRetry = false;
      attempts++;
      pose--;
    } else if (retry && external.length) {
      guarded = external;
      for (const i of guarded) scene.protectedHeads[i] = 1;
      guardPass = true;
      attempts++;
      retry--;
    }

  }

  if (bestExternal.length) {
    // Keep the same helper stream and remove only the selected hand.
    const without = bestTraces.map(trace => replaySlideInput(scene, bestInput!, trace.phase, bestThrough, false));
    for (const i of bestExternal) {
      if (!helperInterferes(scene, i, bestInput!, without, false)) bestIndices.push(i);
    }
    bestIndices.sort((a, b) => a - b);
  }
  const allJhv = bestIndices.every(i => gradeOf(worstTrace(bestTraces, i), i) === JHV);
  return { input: bestInput!, traces: bestTraces, indices: bestIndices, allJhv };
}
/** Pass mirror=false when the chart is already in display coordinates. */
export function createSlideJudge(chart: ChartData, playOptions?: Partial<PlayOptions>): SlideJudge {
  const context = prepareSlideContext(chart, playOptions);
  let cached: { ticks: GroundTick[]; engine: SimulationEngine } | undefined;
  let fullEngine: SimulationEngine | undefined;

  function resultFor(tick: GroundTick, grade: JudgeGrade, diagnosis: Diagnosis | null, unavoidable: boolean): SlideTickResult {
    return {
      noteId: tick.tick.noteId, tickIndex: tick.index, category: tick.tick.category,
      ms: (f(tick.target + context.offset) + context.media) * MS_PER_FRAME,
      grade, cause: diagnosis?.cause ?? null, unavoidable,
      fromMs: diagnosis?.fromMs, toMs: diagnosis?.toMs,
    };
  }

  function fixedHands(scene: SlideScene, indices: number[]) {
    const traces = [0, 1, 2].map(phase => replaySlideInput(scene, NO_HELPERS, phase, scene.first + scene.fixed.length - 1));
    const allJhv = indices.every(i => worstTrace(traces, i).grade[i] === JHV);
    return { indices, traces, allJhv, input: NO_HELPERS };
  }

  function judge(noteId: number, route: SlideRoute, opts?: SlideJudgeOptions): SlideVerdict {
    const target = context.notes.get(noteId);
    if (!target || target.note.noteType !== 2) return EMPTY;
    const bounds = routeBounds(route);
    if (!bounds) return EMPTY;
    const routeStart = Math.max(bounds.from, context.firstFrame - PRE_ROLL);
    const routeEnd = Math.min(bounds.to, context.lastFrame + PRE_ROLL);
    const intersects = routeStart <= routeEnd;
    let start = intersects ? Math.min(target.start, routeStart) : target.start;
    let finish = Math.max(target.to, target.end, intersects ? routeEnd : target.end);
    const holdIds = opts?.twoHands ? opts.holdIds : undefined;
    if (holdIds) for (const id of holdIds) {
      const hold = context.notes.get(id);
      if (hold?.note.noteType !== 1) return EMPTY;
      start = Math.min(start, hold.start);
      finish = Math.max(finish, hold.to, keepDeadline(hold, hold.to));
    }
    const neighbors = context.query(start - 1, finish + 1);
    let from = start - PRE_ROLL;
    let to = finish + PRE_ROLL;
    for (const note of neighbors) {
      if (!(note.keys & (target.keys | bounds.keys))) continue;
      if (note.checkpoints?.length || note.note.noteType === 1 || note.note.noteType === 2) {
        const checkpoint = precedingKeep(note, start - 3);
        const headStart = note.from - 2;
        // After a real checkpoint, the engine carries only the current gap.
        // Keep the head when there is no earlier checkpoint to absorb the pre-roll.
        const warmStart = headStart < start - 2 * PRE_ROLL && Number.isFinite(checkpoint)
          ? Math.max(headStart, checkpoint - 6) : headStart;
        // Leave a still-pending checkpoint queue intact when its head cannot be skipped.
        const queued = keepDeadline(note, warmStart + 1) > warmStart + 2;
        from = Math.min(from, queued ? headStart : warmStart);
      }
      let last = -Infinity;
      for (const tick of note.ticks) if (tick.from <= finish + 1) last = Math.max(last, tick.to);
      to = Math.max(to, last + 2, keepDeadline(note, last) + 2);
    }
    const first = Math.floor(from * 2);
    const helperEnd = Math.ceil(to * 2);
    const relevant = context.query(from - PRE_ROLL, to + PRE_ROLL);
    if (!relevant.includes(target)) {
      relevant.push(target);
      relevant.sort((a, b) => a.note.id - b.note.id);
    }
    // A helper may touch a later window. Keep the input horizon fixed and leave room for its judgements.
    const influenceEnd = to + context.preset.KEEP.KEEP_JHV + 3;
    const inputTo = to;
    for (const note of relevant) {
      let last = -Infinity;
      for (const tick of note.ticks) if (tick.from <= influenceEnd) last = Math.max(last, tick.to);
      to = Math.max(to, last + 2, keepDeadline(note, last) + 2);
    }
    const size = Math.ceil(to * 2) - first + 1;
    const fixed = sampleRoute(route, first, size);
    const keepWatches = relevant.filter(note => {
      if (note === target || !note.checkpoints?.length || !(note.keys & bounds.keys)) return false;
      const begin = Math.max(0, Math.floor(note.from * 2) - first);
      const end = Math.min(size - 1, Math.ceil(note.to * 2) - first);
      for (let i = begin; i <= end; i++) {
        if ((groundKeys(fixed[i]) & note.keys) &&
            (areaAt(note.trigger, getPlayFrame((first + i) / 2, context.options), note.keys) & groundKeys(fixed[i]))) return true;
      }
      return false;
    });
    const watchByNote = new Map(keepWatches.map((body, i) => [body.note.id, i]));
    const ticks = relevant.flatMap(n => n.ticks.filter(t => n === target ||
      (t.to >= from - PRE_ROLL && (t.from <= inputTo + PRE_ROLL || (watchByNote.has(n.note.id) && isKeep(t))))))
      .sort((a, b) => a.index - b.index);
    const keepByTick = Int32Array.from(ticks, t => isKeep(t) ? watchByNote.get(t.tick.noteId) ?? -1 : -1);
    if (!cached || !sameTicks(cached.ticks, ticks)) cached = { ticks, engine: context.makeEngine(relevant, ticks) };
    if (opts?.fullReplay && !fullEngine) {
      fullEngine = new SimulationEngine(context.chart,
        { mode: 'play', recordReplay: false, playOptions: context.options });
    }
    const warm = relevant.some(note => note.checkpoints && note.start < from && note.end >= from);
    const helperNotes = new Set<number>();
    const helperTicks = new Uint8Array(ticks.length);
    const primaryTicks = new Uint8Array(ticks.length);
    const protectedHeads = new Uint8Array(ticks.length);
    const before = (half: number) => half / 2 < bounds.from || half / 2 >= bounds.to
      ? 0 : sampleSlideRouteMask(route, half * HALF_MS);
    const scene: SlideScene = { context, engine: cached.engine, fullEngine: opts?.fullReplay ? fullEngine : undefined,
      first, fixed, notes: relevant, ticks, target, helperNotes, helperTicks, primaryTicks, protectedHeads, warm, before, helperEnd,
      gradeTarget: opts?.target ?? JHV, keepWatches, keepByTick };
    const indices = reportedTicks(scene, undefined, opts?.twoHands, holdIds);
    for (const index of indices) {
      helperNotes.add(ticks[index].tick.noteId);
      helperTicks[index] = 1;
      primaryTicks[index] = 1;
    }
    // A handoff can add only checkpoints not already covered by the primary replay.
    if (keepWatches.length && !keepByTick.some((watch, i) => watch >= 0 && !primaryTicks[i])) scene.keepWatches = [];
    if (!opts?.twoHands) addPriorityDuties(scene, indices);
    const defaultAttempts = indices.some(i => ticks[i].flick !== undefined) ? 5 : 2;
    const requested = opts?.maxAttempts ?? defaultAttempts;
    const work = Math.max(1, size * ticks.length);
    const attempts = Math.max(1, Math.min(5, Number.isFinite(requested) ? Math.floor(requested) : 5,
      Math.floor(MAX_WORK / work)));
    const chosen = opts?.twoHands ? fixedHands(scene, indices) : evaluate(scene, indices, helperNotes.size === 1 ? 1 : attempts);
    const slide: SlideTickResult[] = [];
    const nearby: SlideTickResult[] = [];
    const keep = [new Map<number, KeepEvidence>(), new Map<number, KeepEvidence>(), new Map<number, KeepEvidence>()];
    for (const i of chosen.indices) {
      const t = ticks[i];
      const trace = worstTrace(chosen.traces, i);
      const grade = gradeOf(trace, i);
      const diagnosis = grade === JHV ? null : diagnose(scene, i, trace, chosen.input, keep[trace.phase]);
      const unavoidable = grade !== JHV && hasNoHeavenSample(context, t);
      (t.tick.noteId === noteId ? slide : nearby).push(resultFor(t, grade, diagnosis, unavoidable));
    }
    return { slide, nearby, helpers: activeHelpers(scene, chosen.input), allJhv: chosen.allJhv && slide.length > 0 };
  }

  function constraints(noteId: number): SlideJudgeConstraints {
    const note = context.notes.get(noteId);
    const firstSample = note ? Math.floor((note.start - PRE_ROLL) * 2) : 0;
    const rawSize = note ? Math.ceil((note.to + 2) * 2) - firstSample + 1 : 0;
    const size = Math.max(0, rawSize);
    const forbid = new Uint16Array(size);
    const noRise = new Uint16Array(size);
    const priorFree = new Uint16Array(size);
    if (!note || !size) return { firstSample, forbid, noRise, priorFree };

    const heads = context.query(firstSample / 2 - PRE_ROLL, note.to + PRE_ROLL)
      .flatMap(n => n.ticks.filter(t => t.window)).sort((a, b) => a.index - b.index);
    const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
    for (const head of heads) {
      if (head.flick || head.tick.noteId === noteId || !(head.keys & note.keys) || head.to < note.start - 2) continue;
      const singleKey = head.keys && !(head.keys & (head.keys - 1)) ? head.keys : 0;
      let even = -Infinity;
      let odd = -Infinity;
      let firstHeaven = -Infinity;
      let lastHeaven = -Infinity;
      // Search from the opening even when it predates the exported samples.
      for (let h = Math.floor(head.from * 2) - 1; h <= Math.ceil(head.to * 2) + 1; h++) {
        const frame = h / 2;
        const play = getPlayFrame(frame, context.options);
        const elapsed = f(play - head.target);
        let mask = candidateMask(context, head, elapsed);
        if (!mask) continue;
        if (tapIsHeaven(context, head, elapsed, scratch)) {
          const sample = h - firstSample;
          if (firstHeaven === -Infinity) firstHeaven = sample;
          lastHeaven = sample;
          if (h & 1) odd = odd === -Infinity ? sample : Infinity;
          else even = even === -Infinity ? sample : Infinity;
          continue;
        }
        if (firstHeaven !== -Infinity || h < firstSample || h >= firstSample + size) continue;
        for (const earlier of heads) {
          if (Math.trunc(earlier.target) >= Math.trunc(head.target)) break;
          if (frame < earlier.from || frame > earlier.to || !(earlier.keys & mask)) continue;
          mask &= ~candidateMask(context, earlier, f(play - earlier.target));
          if (!mask) break;
        }
        noRise[h - firstSample] |= mask;
      }
      if (!singleKey) continue;
      // A two-row grip on the previous 60 Hz sample prevents any edge at the sole opening.
      if (even >= 2 && even - 2 < size) forbid[even - 2] |= singleKey;
      if (odd >= 2 && odd - 2 < size) forbid[odd - 2] |= singleKey;
      if (firstHeaven >= 0 && firstHeaven === lastHeaven && firstHeaven < size) priorFree[firstHeaven] |= singleKey;
    }
    return { firstSample, forbid, noRise, priorFree };
  }

  return { judge, constraints };
}
