import { computeFlickCentroid, evaluateTapWindow, type GradeEvaluation } from '../simulation/judge.js';
import { judgeTargetFrame } from '../simulation/arbiter.js';
import type { SimulationEngine } from '../simulation/engine.js';
import { getPlayFrame } from '../options.js';
import { JudgeGrade, type FrameInputEvent } from '../types.js';
import { areaAt, isKeep, keySpan, PRE_ROLL, type GroundNote, type GroundTick, type SlideContext } from './slide-judge-context.js';

const f = Math.fround;
const EVEN = 0x55555555;

export function rowBits(keys: number): number {
  let bits = keys & 0xffff;
  bits = (bits | bits << 8) & 0x00ff00ff;
  bits = (bits | bits << 4) & 0x0f0f0f0f;
  bits = (bits | bits << 2) & 0x33333333;
  return (bits | bits << 1) & EVEN;
}

export function rowKeys(raw: number): number {
  let bits = raw & EVEN;
  bits = (bits | bits >>> 1) & 0x33333333;
  bits = (bits | bits >>> 2) & 0x0f0f0f0f;
  bits = (bits | bits >>> 4) & 0x00ff00ff;
  return (bits | bits >>> 8) & 0xffff;
}

export function groundKeys(raw: number): number {
  return rowKeys(raw | raw >>> 1);
}

export function bothRows(keys: number): number {
  return rowBits(keys) * 3;
}

export interface SlideScene {
  context: SlideContext;
  engine: SimulationEngine;
  fullEngine?: SimulationEngine;
  first: number;
  fixed: Uint32Array;
  notes: GroundNote[];
  ticks: GroundTick[];
  target: GroundNote;
  helperNotes: Set<number>;
  helperTicks: Uint8Array;
  primaryTicks: Uint8Array;
  protectedHeads: Uint8Array;
  gradeTarget: JudgeGrade;
  helperEnd: number;
  warm: boolean;
  before: (half: number) => number;
  keepWatches: readonly GroundNote[];
  keepByTick: Int32Array;
}

export interface SlideInput {
  rows: Uint32Array;
  owner: Int32Array;
}

export interface SlideTrace {
  grade: Int8Array;
  frame: Int32Array;
  press: Int32Array;
  side: Int8Array;
  phase: number;
  carriedKeep?: Uint8Array;
}

function inputSample(): FrameInputEvent {
  return { frame: 0, touch: { lanesMask: 0, pressMask: 0, groundMask: 0 }, air: {} };
}

function setInput(input: FrameInputEvent, half: number, raw: number, previous: number): void {
  input.frame = half / 2;
  input.touch.groundMask = raw >>> 0;
  input.touch.lanesMask = groundKeys(raw);
  input.touch.pressMask = groundKeys(raw & ~previous);
}

function traceStorage(size: number, phase: number): SlideTrace {
  return { grade: new Int8Array(size).fill(-1), frame: new Int32Array(size),
    side: new Int8Array(size), press: new Int32Array(size), phase };
}

function record(trace: SlideTrace, engine: SimulationEngine, input: FrameInputEvent, map?: Int32Array,
  watch?: ReturnType<typeof watchKeeps>, hand = 0): void {
  const events = engine.step(input.frame, input).judgeEvents;
  watch?.sample(input.frame, input.touch.groundMask ?? 0, hand);
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const index = map ? map[event.tickId] : event.tickId;
    if (index < 0) continue;
    if (watch?.atCheckpoint(index)) trace.carriedKeep![index] = 1;
    trace.grade[index] = event.grade;
    trace.frame[index] = Math.round(event.frame * 2);
    trace.side[index] = event.timingSide === 'FAST' ? -1 : event.timingSide === 'LATE' ? 1 : 0;
    trace.press[index] = event.category === 'FLICK'
      ? Math.round(2 * (engine.getJudgeRangeFlickTapFrame(event.tickId) ?? event.frame))
      : trace.frame[index];
  }
}

interface GroundKeepState {
  readonly armedRows: Uint32Array;
  readonly groundKeep: { readonly gap: Float32Array; readonly consumed: Uint32Array };
  readonly keepStepCounter: number;
}

function watchKeeps(scene: SlideScene, engine: SimulationEngine) {
  // Observe the completed engine step, including hidden checkpoint consumption.
  const state = engine as unknown as GroundKeepState;
  const bodies = scene.keepWatches;
  const ids = bodies.map(body => scene.fullEngine ? body.note.id : scene.notes.indexOf(body));
  const lastInput = bodies.map(body => judgeTargetFrame(body.note.endMsec) + 1);
  const until = bodies.map(body => (body.settleBy?.[body.settleBy.length - 1] ?? body.to) + 2);
  const dependent = new Uint8Array(bodies.length);
  const interval = new Uint8Array(bodies.length);
  const helperArmed = new Uint32Array(bodies.length);
  const helperSince = new Float64Array(bodies.length).fill(Infinity);
  const previousGap = new Uint8Array(bodies.length).fill(1);
  const checkpoint = new Uint8Array(bodies.length);
  const tolerance = scene.context.preset.KEEP.KEEP_JHV;
  let carryUntil = -Infinity;
  const packed = (mask: number) => rowKeys(mask) | (rowKeys(mask >>> 1) << 16);
  const rowsFor = (keys: number) => keys | (keys << 16);
  return {
    sample(frame: number, raw: number, hand: number): void {
      carryUntil = -Infinity;
      checkpoint.fill(0);
      const play = getPlayFrame(frame, scene.context.options);
      const judge = f(play - scene.context.offset);
      const lanes = groundKeys(hand);
      const main = packed(hand);
      const rows = packed(raw);
      const other = rows & ~main;
      for (let k = 0; k < bodies.length; k++) {
        const body = bodies[k];
        if (frame < body.from || frame >= until[k] ||
            (!dependent[k] && !interval[k] && !(lanes & body.keys))) continue;
        const id = ids[k];
        if (judge <= lastInput[k]) {
          const armed = state.armedRows[id];
          const trigger = rowsFor(areaAt(body.trigger, play, body.keys));
          const area = (body.area || frame >= body.start) ? rowsFor(areaAt(body.area, play, body.keys)) : 0;
          const accepted = armed & rows & area;
          const held = accepted !== 0;
          const fromRoute = (accepted & main) !== 0 && !(accepted & ~main);
          const blocked = !accepted && (main & trigger & ~armed) !== 0;
          helperArmed[k] = (helperArmed[k] | ~other) & trigger;
          if (!fromRoute && (accepted & other & helperArmed[k])) helperSince[k] = Math.min(helperSince[k], frame);
          else helperSince[k] = Infinity;
          if (fromRoute || blocked) {
            dependent[k] = interval[k] = 1;
          } else if (accepted && previousGap[k]) {
            // A separately acquired contact closes the gap, but the peak still scores at this checkpoint.
            dependent[k] = 0;
          }
          if (dependent[k] && !held) interval[k] = 1;
          previousGap[k] = held ? 0 : 1;
        }
        if (state.groundKeep.consumed[id] === state.keepStepCounter) {
          const gap = state.groundKeep.gap[id] > 0;
          checkpoint[k] = interval[k] || (dependent[k] && !gap) ? 1 : 0;
          interval[k] = dependent[k] && gap ? 1 : 0;
          // Sustained helper contact with its own free-sample arming ends a successful handoff.
          if (!gap && frame - helperSince[k] >= tolerance) dependent[k] = 0;
        }
        if (dependent[k] || interval[k]) carryUntil = Math.max(carryUntil, until[k]);
      }
    },
    atCheckpoint(index: number): boolean {
      return checkpoint[scene.keepByTick[index]] === 1;
    },
    get through(): number {
      return Math.ceil(carryUntil * 2);
    },
  };
}

export function replaySlideInput(scene: SlideScene, helper: SlideInput, phase: number, through: number, includeRoute = true): SlideTrace {
  const { fixed } = scene;
  const trace = traceStorage(scene.ticks.length, phase);
  const engine = scene.fullEngine ?? scene.engine;
  const stride = phase === 0 ? 1 : 2;
  const parity = phase === 2 ? 1 : 0;
  let half = scene.first;
  let map: Int32Array | undefined;
  if (scene.fullEngine) {
    map = new Int32Array(scene.context.chart.judgeTicks.length).fill(-1);
    for (let i = 0; i < scene.ticks.length; i++) map[scene.ticks[i].tick.id] = i;
    half = Math.min(half, -240);
  }
  if (stride === 2 && (half & 1) !== parity) half++;
  engine.seek((half - stride) / 2);
  const input = inputSample();
  let previous = includeRoute ? scene.before(half - stride) : 0;
  if (previous) engine.seedHeldLanes(groundKeys(previous), previous);
  const watch = includeRoute && scene.keepWatches.length ? watchKeeps(scene, engine) : undefined;
  if (watch) trace.carriedKeep = new Uint8Array(scene.ticks.length);
  for (; half <= Math.max(through, watch?.through ?? -Infinity); half += stride) {
    const i = half - scene.first;
    const hand = includeRoute ? (i < 0 ? scene.before(half) : fixed[i]) : 0;
    const raw = hand | helper.rows[i];
    setInput(input, half, raw, previous);
    record(trace, engine, input, map, watch, hand ?? 0);
    previous = raw;
  }
  return trace;
}

export function candidateMask(context: SlideContext, head: GroundTick, elapsed: number): number {
  let mask = 0;
  const arbiter = context.arbiter;
  for (let lane = Math.max(0, head.tick.lane); lane < Math.min(16, head.tick.lane + head.tick.width); lane++) {
    if (elapsed >= arbiter.fastBoundary(head.index, lane) && elapsed < arbiter.lateBoundary(head.index, lane)) mask |= 1 << lane;
  }
  return mask;
}

export function tapIsHeaven(context: SlideContext, head: GroundTick, elapsed: number, scratch: GradeEvaluation): boolean {
  if (!head.window || !evaluateTapWindow(elapsed, head.window, scratch, context.offset)) return false;
  return scratch.grade === JudgeGrade.JUSTICE_HEAVEN || (scratch.grade === JudgeGrade.JUSTICE_CRITICAL &&
    context.arbiter.promotesCritical(head.index, head.window, elapsed < context.offset));
}

function oneSensor(raw: number, alternateRow: boolean, right: boolean): number {
  const preferred = raw & (alternateRow ? EVEN << 1 : EVEN);
  const bits = preferred || raw;
  return right ? 1 << (31 - Math.clz32(bits)) : bits & -bits;
}

function sensorCount(bits: number): number {
  let n = 0;
  while (bits) {
    bits &= bits - 1;
    n++;
  }
  return n;
}

const BIASES = [-0.5, -0.99, 0, -0.75, 0.2];

/** Plans one shared stream, using engine events to update its pending notes. */
export function planSlideInput(scene: SlideScene, attempt: number) {
  const { context, engine, ticks, notes, first, target, fixed } = scene;
  const { options, offset, preset } = context;
  const trace = traceStorage(ticks.length, 0);
  const watch = !scene.fullEngine && scene.keepWatches.length ? watchKeeps(scene, engine) : undefined;
  if (watch) trace.carriedKeep = new Uint8Array(ticks.length);
  const samples = scene.helperEnd - first + 1;
  const result: SlideInput = { rows: new Uint32Array(samples), owner: new Int32Array(samples * 32) };
  const input = inputSample();
  const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  const heads = ticks.map((_, i) => i).filter(i => ticks[i].window);
  const mines = ticks.filter(g => g.tick.category === 'MINE');
  const bodies = notes.filter(n => (n.note.noteType === 1 || n.note.noteType === 2) && scene.helperNotes.has(n.note.id));
  const lastKeep = new Int32Array(bodies.length).fill(-1);
  const localByIndex = new Map(ticks.map((tick, i) => [tick.index, i]));
  for (let i = 0; i < bodies.length; i++) {
    const own = bodies[i].ticks;
    for (let j = own.length - 1; j >= 0; j--) {
      const local = localByIndex.get(own[j].index);
      if (local === undefined || !scene.helperTicks[local] || !isKeep(own[j])) continue;
      lastKeep[i] = local;
      break;
    }
  }
  const from = Float32Array.from(bodies, n => n.start - context.media);
  const until = Float32Array.from(bodies, n => n.end - context.media + 1);
  const armed = new Uint32Array(bodies.length);
  const bodyOrder = bodies.map((_, i) => i).sort((a, b) => from[a] - from[b]);
  const activeBodies = new Int32Array(bodies.length);
  let activeCount = 0;
  let bodyCursor = 0;
  let firstHead = 0;
  let lastHead = 0;
  let firstMine = 0;
  const activeArea = new Uint16Array(bodies.length);
  const triggerArea = new Uint16Array(bodies.length);
  const eligible = new Uint16Array(ticks.length);
  const heaven = new Uint16Array(ticks.length);
  const pendingMask = new Uint16Array(ticks.length);
  const rankByLane = new Int32Array(16);
  const pulseOwner = new Int32Array(32);
  const pulseUntil = new Int32Array(32).fill(-1);
  const firstFlickRaw = new Uint32Array(ticks.length);
  const chosen = new Int32Array(32);
  const right = (attempt & 1) !== 0;
  const alternateRow = attempt % 3 === 2;
  const bias = BIASES[attempt % BIASES.length];
  const budget = 5;
  const protecting = scene.protectedHeads.some(Boolean);
  let extendsContact = false;
  let previous = scene.before(first - 1);
  let previous60 = scene.before(first - 2);
  let previousHelper = 0;
  let previousAccepted = 0;
  engine.seek((first - 1) / 2);
  if (previous) engine.seedHeldLanes(groundKeys(previous), previous);
  for (let sample = 0; sample < samples; sample++) {
    const half = first + sample;
    const frame = half / 2;
    const play = getPlayFrame(frame, options);
    const hand = fixed[sample];
    if (scene.warm && sample < 2) {
      setInput(input, half, hand, previous);
      record(trace, engine, input, undefined, watch, hand);
      previous60 = previous;
      previous = hand;
      continue;
    }
    const handRise = groundKeys(hand & ~previous);
    let helper = 0;
    let count = 0;
    let badRise = 0;
    let mineKeys = 0;
    chosen.fill(0);
    rankByLane.fill(0x7fffffff);
    while (firstMine < mines.length && mines[firstMine].to < frame) firstMine++;
    for (let m = firstMine; m < mines.length && mines[m].from <= frame; m++) mineKeys |= mines[m].keys;
    while (firstHead < heads.length && ticks[heads[firstHead]].to < frame - 1) firstHead++;
    lastHead = Math.max(lastHead, firstHead);
    while (lastHead < heads.length && ticks[heads[lastHead]].target <= play + PRE_ROLL) lastHead++;
    for (let j = firstHead; j < lastHead; j++) {
      const i = heads[j];
      const head = ticks[i];
      const isPending = engine.isJudgeRangePending(i);
      const mask = isPending && frame >= head.from - 0.01 && frame <= head.to + 0.01
        ? candidateMask(context, head, f(play - head.target)) : 0;
      pendingMask[i] = mask;
      const rank = Math.trunc(head.target);
      if (rank < 0) continue;
      for (let rest = mask; rest; rest &= rest - 1) {
        const lane = 31 - Math.clz32(rest & -rest);
        rankByLane[lane] = Math.min(rankByLane[lane], rank);
      }
    }
    for (let j = firstHead; j < lastHead; j++) {
      const i = heads[j];
      const head = ticks[i];
      let accepted = pendingMask[i];
      if (!head.flick) {
        const rank = Math.trunc(head.target);
        for (let rest = accepted; rest; rest &= rest - 1) {
          const key = rest & -rest;
          if (rankByLane[31 - Math.clz32(key)] !== rank) accepted &= ~key;
        }
      }
      eligible[i] = accepted;
      heaven[i] = 0;
      if (!accepted) continue;
      const good = tapIsHeaven(context, head, f(play - head.target), scratch);
      if (scene.protectedHeads[i] || (protecting && head.flick && !scene.helperTicks[i])) {
        badRise |= accepted;
        continue;
      }
      const goal = scene.primaryTicks[i] ? scene.gradeTarget : JudgeGrade.JUSTICE_HEAVEN;
      if (good || scratch.grade >= goal || (head.flick && attempt >= 3 && scratch.grade >= JudgeGrade.JUSTICE)) heaven[i] = accepted;
      else if (!head.flick || scratch.grade < JudgeGrade.JUSTICE) badRise |= accepted;
    }
    for (let j = firstHead; j < lastHead; j++) {
      const i = heads[j];
      const head = ticks[i];
      if (!scene.protectedHeads[i] && !(protecting && head.flick && !scene.helperTicks[i])) continue;
      const next = getPlayFrame(frame + 0.5, options);
      badRise |= candidateMask(context, head, f(play - head.target)) |
        candidateMask(context, head, f(next - head.target));
    }
    for (let sensor = 0; sensor < 32; sensor++) {
      const bit = 1 << sensor;
      if (sample <= pulseUntil[sensor] && !(hand & bit) && !(mineKeys & (1 << (sensor >>> 1))) &&
          (((protecting ? previous & previous60 : previous) & bit) || !(badRise & (1 << (sensor >>> 1)))) && count < budget) {
        helper |= bit;
        chosen[sensor] = pulseOwner[sensor];
        count++;
      }
    }
    for (let j = firstHead; j < lastHead && count < budget; j++) {
      const i = heads[j];
      const head = ticks[i];
      if (!heaven[i] || !scene.helperNotes.has(head.tick.noteId) || head.tick.noteId === target.note.id) continue;
      const delta = f(f(play - head.target) - offset);
      const earliest = head.flick && attempt === 3 ? preset.FLICK.TAP.FAST_JUS : bias;
      if (delta < earliest || (eligible[i] & (handRise | groundKeys(helper & ~previous)))) continue;
      const keys = heaven[i] & ~badRise & ~mineKeys;
      const coarseHeld = scene.gradeTarget < JudgeGrade.JUSTICE_HEAVEN ? previous60 : 0;
      const candidates = bothRows(keys) & ~(hand | helper | previous | coarseHeld);
      if (!candidates) continue;
      const bit = oneSensor(candidates, alternateRow, right);
      const sensor = 31 - Math.clz32(bit);
      helper |= bit;
      chosen[sensor] = pulseOwner[sensor] = head.tick.noteId + 1;
      pulseUntil[sensor] = sample + 1;
      count++;
    }
    for (let j = firstHead; j < lastHead && count < budget; j++) {
      const i = heads[j];
      const { flick, tick } = ticks[i];
      if (!flick || scene.protectedHeads[i] || !scene.helperNotes.has(tick.noteId) || trace.grade[i] >= 0) continue;
      const tapped = engine.getJudgeRangeFlickTapFrame(i);
      if (tapped === undefined || frame - tapped < 1 || frame - tapped > 2.5) continue;
      const within = keySpan(flick.left, flick.right);
      const candidates = bothRows(within & ~mineKeys) & ~(hand | helper);
      let choice = 0;
      let score = -Infinity;
      for (let rest = candidates; rest; rest &= rest - 1) {
        const bit = rest & -rest;
        const sensor = 31 - Math.clz32(bit);
        if (!(bit & previous) && (badRise & (1 << (sensor >>> 1)))) continue;
        const actual = hand | helper | bit;
        let distance = 0;
        for (let channel = 0; channel < 3; channel++) {
          const mask = channel === 0 ? groundKeys(actual) : rowKeys(actual >>> (channel - 1));
          const start = channel === 0 ? groundKeys(firstFlickRaw[i]) : rowKeys(firstFlickRaw[i] >>> (channel - 1));
          const a = computeFlickCentroid(start, flick.left, flick.right, NaN);
          const b = computeFlickCentroid(mask, flick.left, flick.right, NaN);
          if (Number.isFinite(a) && Number.isFinite(b)) distance = Math.max(distance, Math.abs(b - a));
        }
        const weight = distance + (right ? sensor : -sensor) * 1e-4;
        if (weight > score) { score = weight; choice = bit; }
      }
      if (choice) {
        const sensor = 31 - Math.clz32(choice);
        helper |= choice;
        chosen[sensor] = pulseOwner[sensor] = tick.noteId + 1;
        pulseUntil[sensor] = sample + 1;
        count++;
      }
    }
    let active = 0;
    for (let k = 0; k < activeCount; k++) {
      const i = activeBodies[k];
      if (play <= until[i]) activeBodies[active++] = i;
    }
    while (bodyCursor < bodyOrder.length && play >= from[bodyOrder[bodyCursor]] - 10) {
      const i = bodyOrder[bodyCursor++];
      if (play > until[i]) continue;
      let at = active++;
      while (at > 0 && activeBodies[at - 1] > i) {
        activeBodies[at] = activeBodies[at - 1];
        at--;
      }
      activeBodies[at] = i;
    }
    activeCount = active;
    for (let k = 0; k < activeCount; k++) {
      const i = activeBodies[k];
      const body = bodies[i];
      const area = activeArea[i] = areaAt(body.area, play, body.keys);
      triggerArea[i] = areaAt(body.trigger, play, body.keys);
      if (body === target || play < from[i] || count >= budget ||
          lastKeep[i] < 0 || trace.grade[lastKeep[i]] >= 0) continue;
      // Another candidate can release before the checkpoint and use the keep tolerance.
      if (right && play >= f(ticks[lastKeep[i]].target + offset) - 0.5) continue;
      const combined = hand | helper;
      const shared = bothRows(groundKeys(previousAccepted & combined));
      const covered = (armed[i] | shared) & bothRows(area) & combined;
      if (covered) continue;
      let candidates = bothRows(area & ~mineKeys) & ~(hand | helper);
      candidates &= previous | ~bothRows(badRise);
      if (!candidates) continue;
      const ready = candidates & (armed[i] | shared | bothRows(groundKeys(previousAccepted)));
      if (ready) candidates = ready;
      const held = candidates & previousHelper;
      if (held && (attempt < 3 || (half & 7) !== 0)) candidates = held;
      const bit = oneSensor(candidates, alternateRow, right);
      helper |= bit;
      chosen[31 - Math.clz32(bit)] = body.note.id + 1;
      count++;
    }

    const raw = hand | helper;
    const shared = bothRows(groundKeys(previousAccepted & raw));
    previousAccepted = 0;
    for (let k = 0; k < activeCount; k++) {
      const i = activeBodies[k];
      armed[i] = (armed[i] | (shared & raw) | (~shared & ~raw)) & bothRows(triggerArea[i]);
      previousAccepted |= armed[i] & raw & bothRows(activeArea[i]);
    }
    extendsContact ||= Boolean(groundKeys(helper) & ~groundKeys(hand));
    result.rows[sample] = helper;
    for (let rest = helper; rest; rest &= rest - 1) {
      const sensor = 31 - Math.clz32(rest & -rest);
      result.owner[sample * 32 + sensor] = chosen[sensor];
    }
    setInput(input, half, raw, previous);
    record(trace, engine, input, undefined, watch, hand);
    for (let j = firstHead; j < lastHead; j++) {
      const i = heads[j];
      if (ticks[i].flick && engine.getJudgeRangeFlickTapFrame(i) === frame) firstFlickRaw[i] = raw;
    }
    previous60 = previous;
    previous = raw;
    previousHelper = helper;
  }
  // The local engine is already at the end of the helper stream.
  function finish(through: number): SlideTrace {
    for (let half = scene.helperEnd + 1; half <= Math.max(through, watch?.through ?? -Infinity); half++) {
      const hand = fixed[half - first] ?? 0;
      setInput(input, half, hand, previous);
      record(trace, engine, input, undefined, watch, hand);
      previous = hand;
    }
    return trace;
  }
  return { input: result, trace, extendsContact, pending: watch?.through ?? -Infinity, finish };
}
