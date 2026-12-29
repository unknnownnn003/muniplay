import { MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { getPlayFrame } from '../options.js';
import { SimulationEngine } from '../simulation/engine.js';
import { judgeTargetFrame } from '../simulation/arbiter.js';
import type { GradeEvaluation } from '../simulation/judge.js';
import { JudgeGrade, type ChartData } from '../types.js';
import { areaAt, isKeep, keySpan, prepareSlideContext, PRE_ROLL, type GroundNote, type GroundTick } from './slide-judge-context.js';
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
  /** Number of shared helper streams to try, from 1 through 5. */
  readonly maxAttempts?: number;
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
const MAX_SAMPLES = 4096;
const MAX_TICKS = 640;
const MAX_WORK = 720_000;
const JHV = JudgeGrade.JUSTICE_HEAVEN;
const f = Math.fround;
const EMPTY: SlideVerdict = { slide: [], nearby: [], helpers: [], allJhv: false };

/** Samples the interleaved 32-bit ground mask. Bit 2 * lane is the upper sensor. */
export function sampleSlideRouteMask(route: SlideRoute, ms: number): number {
  let raw = 0;
  for (let i = 0; i < route.length; i++) {
    const { points, rows } = route[i];
    let lo = 0;
    let hi = points.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (points[mid].ms <= ms) lo = mid + 1;
      else hi = mid;
    }
    if (!lo || lo === points.length) continue;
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
    raw |= rowBits(slideContactKeyMask(left, right - left)) * sensors;
  }
  return raw >>> 0;
}

function routeBounds(route: SlideRoute): { from: number; to: number; keys: number } | null {
  let from = Infinity;
  let to = -Infinity;
  let count = 0;
  let keys = 0;
  for (const contact of route) {
    if (contact.rows !== 1 && contact.rows !== 2 && contact.rows !== 3) return null;
    if (contact.points.length < 2) continue;
    let prior = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    for (const point of contact.points) {
      if (++count > MAX_SAMPLES || point.ms <= prior || !Number.isFinite(point.ms) ||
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

function helpsRoute(scene: SlideScene, tick: GroundTick, body: GroundNote): boolean {
  const lead = isKeep(tick) ? scene.context.preset.KEEP.KEEP_JHV : 0;
  const begin = Math.max(0, Math.floor((tick.from - lead) * 2) - scene.first - 2);
  const end = Math.min(scene.fixed.length - 1, Math.ceil(tick.to * 2) - scene.first + 1);
  const { options } = scene.context;
  const keys = tick.flick ? keySpan(tick.flick.left, tick.flick.right) : tick.keys;
  for (let i = begin; i <= end; i++) {
    const sample = groundKeys(scene.fixed[i] | (scene.fixed[i - 1] ?? 0) | (scene.fixed[i - 2] ?? 0));
    if (!sample) continue;
    if (!isKeep(tick)) {
      if (keys & sample) return true;
    } else {
      const play = getPlayFrame((scene.first + i) / 2, options);
      if (areaAt(body.trigger, play, body.keys) & sample) return true;
    }
  }
  return false;
}

function reportedTicks(scene: SlideScene): number[] {
  const bodyById = scene.context.notes;
  const direct: number[] = [];
  const kept = new Uint8Array(scene.ticks.length);
  let earliest = Infinity;
  let latest = -Infinity;
  for (let i = 0; i < scene.fixed.length; i++) {
    if (!scene.fixed[i]) continue;
    earliest = Math.min(earliest, (scene.first + i) / 2);
    latest = (scene.first + i) / 2 + 1;
  }
  for (let i = 0; i < scene.ticks.length; i++) {
    const tick = scene.ticks[i];
    if (tick.tick.noteId === scene.target.note.id ||
        (tick.from <= latest && tick.to >= earliest && helpsRoute(scene, tick, bodyById.get(tick.tick.noteId)!))) {
      kept[i] = 1;
      direct.push(i);
    }
  }
  // An earlier head can take an edge that the route or helpers would otherwise provide.
  for (let j = 0; j < direct.length; j++) {
    const selected = scene.ticks[direct[j]];
    if (!selected.window || selected.flick) continue;
    for (let i = 0; i < scene.ticks.length; i++) {
      const other = scene.ticks[i];
      if (kept[i] || !other.window || Math.trunc(other.target) >= Math.trunc(selected.target) ||
          !(other.keys & selected.keys) || other.from >= selected.to || other.to <= selected.from) continue;
      kept[i] = 1;
      direct.push(i);
    }
  }
  return direct.sort((a, b) => a - b);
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

function diagnose(scene: SlideScene, index: number, trace: SlideTrace, helper: SlideInput): Diagnosis {
  const g = scene.ticks[index];
  const { context, first, fixed } = scene;
  const { offset, options, preset, media } = context;
  const own = g.tick.noteId === scene.target.note.id;
  const step = trace.phase ? 2 : 1;
  const fixedAt = (half: number) => fixed[half - first] ?? 0;
  const merged = (half: number) => fixedAt(half) | (helper.rows[half - first] ?? 0);
  const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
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
    let previousCheckpoint = body.start * 2;
    for (const prior of body.ticks) {
      if (prior === g) break;
      if (isKeep(prior)) previousCheckpoint = (f(prior.target + offset) + media) * 2;
    }
    for (const ms of body.note.disabledKeepMsec ?? []) {
      const at = f(judgeTargetFrame(ms) + offset) + media;
      if (at * 2 < checkpoint) previousCheckpoint = Math.max(previousCheckpoint, at * 2);
    }
    const otherCanArm = scene.notes.some(note => note !== body && (note.note.noteType === 1 || note.note.noteType === 2) &&
      (note.keys & body.keys) && note.start <= checkpoint / 2 && note.end >= body.from);
    if (body.trigger && !otherCanArm && trace.grade[index] === JudgeGrade.GUILTY) {
      let armed = 0;
      let pressed = false;
      let couldHold = false;
      for (let h = phaseStart(trace.phase, Math.floor(body.from * 2) - 1); h <= checkpoint; h += step) {
        const play = getPlayFrame(h / 2, options);
        const raw = merged(h);
        const trigger = bothRows(areaAt(body.trigger, play, 0));
        const area = bothRows(areaAt(body.area, play, 0));
        armed = (armed | ~raw) & trigger;
        pressed ||= Boolean(area & raw);
        couldHold ||= Boolean(area & armed & raw);
      }
      if (pressed && !couldHold) return { cause: 'never-released' };
    }
    let since = body.start * 2;
    const end = Math.min(checkpoint, (body.end + preset.KEEP.OFFSET) * 2);
    for (let h = phaseStart(trace.phase, Math.ceil(body.start * 2)); h <= checkpoint; h += step) {
      const play = getPlayFrame(h / 2, options);
      const keys = areaAt(body.area, play, body.keys);
      if (keys & groundKeys(merged(h))) {
        since = Math.min(h, end);
      } else if (h >= previousCheckpoint && Math.min(h, end) - since > 2 * preset.KEEP.KEEP_JHV) {
        let to = h;
        while (to + step <= checkpoint) {
          const next = to + step;
          if (areaAt(body.area, getPlayFrame(next / 2, options), body.keys) & groundKeys(merged(next))) break;
          to = next;
        }
        return { cause: 'gap', fromMs: since * HALF_MS, toMs: Math.min(end, to) * HALF_MS };
      }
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

function evaluate(scene: SlideScene, indices: number[], fixed: Uint32Array, baseline: boolean, attempts: number) {
  let bestValue = -Infinity;
  let bestInput: SlideInput | undefined;
  let bestTraces: SlideTrace[] = [];
  const bestGrades = new Uint8Array(scene.ticks.length);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const planned = planSlideInput(scene, fixed, baseline, attempt);
    const traces = [
      scene.fullEngine ? replaySlideInput(scene, fixed, planned.input, 0) : planned.trace,
      replaySlideInput(scene, fixed, planned.input, 1),
      replaySlideInput(scene, fixed, planned.input, 2),
    ];
    let value = 0;
    let all = true;
    for (const index of indices) {
      const grade = gradeOf(worstTrace(traces, index), index);
      bestGrades[index] = Math.max(bestGrades[index], grade);
      if (grade < JHV) all = false;
      value += grade + (grade === JHV ? 8 : 0);
    }
    if (value > bestValue) {
      bestValue = value;
      bestInput = planned.input;
      bestTraces = traces;
    }
    if (all) break;
  }
  return { input: bestInput!, traces: bestTraces, bestGrades };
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

  function judge(noteId: number, route: SlideRoute, opts?: SlideJudgeOptions): SlideVerdict {
    const target = context.notes.get(noteId);
    if (!target || target.note.noteType !== 2) return EMPTY;
    const bounds = routeBounds(route);
    if (!bounds) return EMPTY;
    const start = Math.min(target.start, bounds.from);
    const finish = Math.max(target.end, bounds.to, target.to);
    if ((finish - start) * 2 >= MAX_SAMPLES) return EMPTY;
    const neighbors = context.query(start - 1, finish + 1);
    let from = start - PRE_ROLL;
    let to = finish + PRE_ROLL;
    for (const note of neighbors) {
      if (!(note.keys & (target.keys | bounds.keys))) continue;
      if (note.note.noteType === 1 || note.note.noteType === 2) from = Math.min(from, note.from - 2);
      for (const tick of note.ticks) if (tick.from <= finish + 1) to = Math.max(to, tick.to + 2);
    }
    const first = Math.floor(from * 2);
    const size = Math.ceil(to * 2) - first + 1;
    if (size > MAX_SAMPLES || route.length * size > MAX_WORK) return EMPTY;
    const relevant = context.query(from - PRE_ROLL, to + PRE_ROLL);
    const ticks = relevant.flatMap(n => n.ticks.filter(t => t.to >= from - PRE_ROLL && t.from <= to + PRE_ROLL))
      .sort((a, b) => a.index - b.index);
    if (ticks.length > MAX_TICKS || size * ticks.length > MAX_WORK) return EMPTY;
    if (!cached || !sameTicks(cached.ticks, ticks)) cached = { ticks, engine: context.makeEngine(relevant, ticks) };
    if (opts?.fullReplay && !fullEngine) {
      fullEngine = new SimulationEngine(context.chart,
        { mode: 'play', recordReplay: false, playOptions: context.options });
    }
    const fixed = new Uint32Array(size);
    for (let i = 0; i < size; i++) fixed[i] = sampleSlideRouteMask(route, (first + i) * HALF_MS);
    const helperNotes = new Set<number>();
    const scene: SlideScene = { context, engine: cached.engine, fullEngine: opts?.fullReplay ? fullEngine : undefined,
      first, fixed, notes: relevant, ticks, target, helperNotes };
    const indices = reportedTicks(scene);
    for (const index of indices) helperNotes.add(ticks[index].tick.noteId);
    const requested = opts?.maxAttempts ?? 5;
    const work = Math.max(1, size * ticks.length);
    const attempts = Math.max(1, Math.min(5, Number.isFinite(requested) ? Math.floor(requested) : 5,
      Math.floor(MAX_WORK / work)));
    const chosen = evaluate(scene, indices, fixed, false, helperNotes.size === 1 ? 1 : attempts);
    const fail = indices.some(i => gradeOf(worstTrace(chosen.traces, i), i) !== JHV);
    const baseline = fail ? evaluate(scene, indices, new Uint32Array(size), true, Math.min(attempts, 3)) : null;
    const slide: SlideTickResult[] = [];
    const nearby: SlideTickResult[] = [];
    for (const i of indices) {
      const t = ticks[i];
      const trace = worstTrace(chosen.traces, i);
      const grade = gradeOf(trace, i);
      const diagnosis = grade === JHV ? null : diagnose(scene, i, trace, chosen.input);
      const unavoidable = grade !== JHV && trace.grade[i] >= 0 && baseline !== null &&
        baseline.traces.every(run => run.grade[i] >= 0) && baseline.bestGrades[i] === grade;
      (t.tick.noteId === noteId ? slide : nearby).push(resultFor(t, grade, diagnosis, unavoidable));
    }
    return { slide, nearby, helpers: activeHelpers(scene, chosen.input), allJhv: !fail && slide.length > 0 };
  }

  function constraints(noteId: number): SlideJudgeConstraints {
    const note = context.notes.get(noteId);
    const firstSample = note ? Math.floor((note.start - PRE_ROLL) * 2) : 0;
    const rawSize = note ? Math.ceil((note.to + 2) * 2) - firstSample + 1 : 0;
    const size = rawSize <= MAX_SAMPLES ? rawSize : 0;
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
