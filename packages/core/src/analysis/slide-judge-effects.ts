import { getPlayFrame } from '../options.js';
import type { GradeEvaluation } from '../simulation/judge.js';
import { JudgeGrade } from '../types.js';
import { bothRows, candidateMask, groundKeys, tapIsHeaven, type SlideInput, type SlideScene, type SlideTrace } from './slide-judge-input.js';

const f = Math.fround;
const JHV = JudgeGrade.JUSTICE_HEAVEN;

function groundAt(scene: SlideScene, half: number, includeRoute: boolean): number {
  if (!includeRoute) return 0;
  return half < scene.first ? scene.before(half) : (scene.fixed[half - scene.first] ?? 0);
}

function priorityKeys(scene: SlideScene, index: number, half: number, trace: SlideTrace, keys: number): number {
  const note = scene.ticks[index];
  const rank = Math.trunc(note.target);
  const play = getPlayFrame(half / 2, scene.context.options);
  for (let i = index - 1; i >= 0 && keys; i--) {
    const earlier = scene.ticks[i];
    if (earlier.target < play - 20) break;
    if (!earlier.window || !(earlier.keys & keys) || Math.trunc(earlier.target) >= rank) continue;
    const settled = earlier.flick ? trace.press[i] : trace.frame[i];
    if (trace.grade[i] >= 0 && settled < half) continue;
    keys &= ~candidateMask(scene.context, earlier, f(play - earlier.target));
  }
  return keys;
}

/** A non-target note was struck off grade, or the helper removed every good press. */
export function helperInterferes(
  scene: SlideScene, index: number, input: SlideInput, traces: readonly SlideTrace[], includeRoute = true,
): boolean {
  const g = scene.ticks[index];
  const { context } = scene;
  if (!g.window && g.tick.category !== 'MINE') return false;
  const helperAt = (half: number) => input.rows[half - scene.first] ?? 0;
  const scratch: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  for (const trace of traces) {
    const grade = trace.grade[index];
    if (grade < 0 || grade === JHV) continue;
    const step = trace.phase ? 2 : 1;
    if (g.tick.category === 'MINE') {
      let first = Math.ceil(g.from * 2);
      if (trace.phase && (first & 1) !== trace.phase - 1) first++;
      for (let h = first; h <= trace.frame[index]; h += step) {
        if (groundKeys(helperAt(h)) & g.keys) return true;
      }
      continue;
    }
    if (grade > JudgeGrade.GUILTY) {
      const press = trace.press[index];
      const elapsed = f(getPlayFrame(press / 2, context.options) - g.target);
      const previous = helperAt(press - step) | groundAt(scene, press - step, includeRoute);
      if (groundKeys(helperAt(press) & ~previous) & candidateMask(context, g, elapsed)) return true;
    }

    let couldPress = false;
    let open = false;
    let first = Math.floor(g.from * 2) - 1;
    if (trace.phase && (first & 1) !== trace.phase - 1) first++;
    for (let h = first; h <= Math.ceil(g.to * 2) + 1; h += step) {
      const elapsed = f(getPlayFrame(h / 2, context.options) - g.target);
      const keys = candidateMask(context, g, elapsed);
      if (!keys || !tapIsHeaven(context, g, elapsed, scratch)) continue;
      const routeBefore = groundAt(scene, h - step, includeRoute);
      const routeNow = groundAt(scene, h, includeRoute);
      const before = helperAt(h - step) | routeBefore;
      const now = helperAt(h) | routeNow;
      const opportunities = bothRows(keys) & ~routeBefore;
      if (!opportunities) continue;
      const availableKeys = g.flick ? keys : priorityKeys(scene, index, h, trace, keys);
      const helperBefore = helperAt(h - step);
      const helperNow = helperAt(h);
      const taken = groundKeys(helperNow & ~before) & keys & ~availableKeys;
      // A priority conflict on its own does not implicate the helper.
      couldPress ||= Boolean(opportunities & ((helperBefore | helperNow) | bothRows(taken)));
      if (bothRows(availableKeys) & (~(before | now) | (now & ~before))) {
        open = true;
        break;
      }
    }
    if (couldPress && !open) return true;
  }
  return false;
}
