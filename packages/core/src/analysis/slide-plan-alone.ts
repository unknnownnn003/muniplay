import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, type TapJudgeWindow } from '../constants.js';
import { getPlayFrame, type PlayOptions } from '../options.js';
import { judgeTargetFrame, LaneArbiter, selectHeadWindow } from '../simulation/arbiter.js';
import { SimulationEngine } from '../simulation/engine.js';
import { evaluateTapWindow, selectTapWindow, type GradeEvaluation } from '../simulation/judge.js';
import { JudgeGrade, type ChartData, type FrameInputEvent, type JudgeTick, type NoteData } from '../types.js';
import { groundKeys } from './slide-judge-input.js';
import { sampleSlideRouteMask } from './slide-judge.js';
import { SLIDE_SAMPLE_MS, type SlideSearchTiming } from './slide-plan-search.js';
import type { SlideRoute, SlideTickResult, SlideVerdict } from './slide-route.js';

const TRACKS = [[1, 0], [2, 0], [2, 1]] as const;

function cutContext(chart: ChartData, head: JudgeTick, window: TapJudgeWindow, playOptions: PlayOptions): JudgeTick[] {
  if (!window.CUT) return [];
  const preset = JUDGE_TIMING_PRESETS[playOptions.judgePreset];
  const difficulty = chart.header.difficulty;
  const windows = [selectTapWindow(preset, difficulty, false), selectTapWindow(preset, difficulty, true), preset.FLICK.TAP];
  const reach = Math.max(...windows.map(w => Math.max(w.LATE_MIS - window.FAST_MIS, window.LATE_MIS - w.FAST_MIS)));
  const target = judgeTargetFrame(head.msec);
  const source = chart.judgeTicks;
  let lo = 0;
  let hi = source.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (judgeTargetFrame(source[mid].msec) < target - reach) lo = mid + 1;
    else hi = mid;
  }
  const context: JudgeTick[] = [];
  for (let i = lo; i < source.length; i++) {
    const tick = source[i];
    if (judgeTargetFrame(tick.msec) > target + reach) break;
    if (tick.noteId !== head.noteId && tick.lane < head.lane + head.width && head.lane < tick.lane + tick.width &&
        selectHeadWindow(tick, difficulty, preset)?.CUT) context.push(tick);
  }
  return context;
}

/** Replays the requested contact by itself. Other bodies cannot lend an armed sensor. */
export function createSlideSoloReplay(
  chart: ChartData, note: NoteData, ticks: readonly JudgeTick[], playOptions: PlayOptions, timing: SlideSearchTiming,
) {
  let engine: SimulationEngine | undefined;
  const preset = JUDGE_TIMING_PRESETS[playOptions.judgePreset];
  const difficulty = chart.header.difficulty;
  const offset = Math.fround(playOptions.offsetB);
  const head = ticks[0];
  const window = selectHeadWindow(head, difficulty, preset)!;
  const arbiter = new LaneArbiter();
  const evaluation: GradeEvaluation = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' };
  let headId = 0;
  let headState: Uint8Array;
  let scored: Int32Array;
  const tickIndices = new Map(ticks.map((tick, i) => [tick.id, i]));
  const checked = new Uint8Array(ticks.length);
  const worst = new Uint8Array(ticks.length);
  const input: FrameInputEvent = { frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0 }, air: {} };
  const recent = new WeakMap<SlideRoute, Uint8Array>();
  const inputs = new Map<string, { masks: Uint32Array; grades: Uint8Array }>();
  let reuseInput = false;

  function gradesFor(route: SlideRoute): Uint8Array {
    let grades = recent.get(route);
    if (!grades) {
      if (!engine) {
        // Keep the neighboring heads for CUT without simulating their keep bodies.
        const context = cutContext(chart, head, window, playOptions);
        const localTicks = [...ticks, ...context].sort((a, b) => a.resTick - b.resTick || a.id - b.id);
        scored = Int32Array.from(localTicks, tick => tickIndices.get(tick.id) ?? -1);
        headId = scored.indexOf(0);
        headState = new Uint8Array(localTicks.length);
        const judgeTicks = localTicks.map((tick, id) => {
          if (scored[id] >= 0) return { ...tick, id, noteId: 0 };
          return { ...tick, id, noteId: 1, countsInTotal: false };
        });
        const notes: NoteData[] = [{ ...note, id: 0 }];
        if (context.length) notes.push({
          ...note, id: 1, noteType: 0, airType: 0, slideNodes: undefined, disabledKeepMsec: undefined,
        });
        arbiter.configure(judgeTicks, difficulty, preset, offset);
        const rank = Math.trunc(arbiter.targetFrame(headId));
        // Assume earlier-ranked heads were played by the other hand. The joint
        // replay still tests their actual presses and column priority.
        for (let i = 0; i < headId; i++) {
          if (Math.trunc(arbiter.targetFrame(i)) < rank) headState[i] = 1;
        }
        engine = new SimulationEngine({ ...chart, notes, judgeTicks },
          { mode: 'play', recordReplay: false, playOptions: { ...playOptions, mirror: false, trackSkip: 'OFF' } });
      }
      const start = Math.min(timing.first, Math.floor(route[0].points[0].ms / SLIDE_SAMPLE_MS) - 2) & ~1;
      const lastContact = route[route.length - 1];
      const release = lastContact.points[lastContact.points.length - 1].ms;
      const last = Math.max(timing.first + timing.end + 2, Math.ceil(release / SLIDE_SAMPLE_MS));
      const masks = new Uint32Array(last - start + 1);
      let signature = 0;
      for (let i = 0; i < masks.length; i++) {
        masks[i] = sampleSlideRouteMask(route, (start + i) * SLIDE_SAMPLE_MS);
        if (reuseInput) signature = Math.imul(signature ^ masks[i], 16777619);
      }
      const key = reuseInput ? `${start}/${masks.length}/${signature}` : '';
      const same = reuseInput ? inputs.get(key) : undefined;
      if (same && masks.every((mask, i) => mask === same.masks[i])) {
        recent.set(route, same.grades);
        return same.grades;
      }
      worst.fill(JudgeGrade.JUSTICE_HEAVEN);
      for (const [stride, phase] of TRACKS) {
        engine.seek((start + phase - stride) / 2);
        checked.fill(0);
        let previous = 0;
        let resolved = 0;
        for (let i = phase; i <= masks.length + 12 && resolved < ticks.length; i += stride) {
          const raw = masks[i] ?? 0;
          input.frame = (start + i) / 2;
          input.touch.groundMask = raw;
          input.touch.lanesMask = groundKeys(raw);
          input.touch.pressMask = groundKeys(raw & ~previous);
          previous = raw;
          if (!checked[0] && input.touch.pressMask) {
            const playFrame = getPlayFrame(input.frame, playOptions);
            const elapsed = Math.fround(playFrame - arbiter.targetFrame(headId));
            arbiter.prepare(playFrame, headState, 0, headState.length);
            if (arbiter.accepts(headId, input.touch.pressMask, elapsed) && evaluateTapWindow(elapsed, window, evaluation, offset)) {
              const grade = evaluation.grade === JudgeGrade.JUSTICE_CRITICAL &&
                arbiter.promotesCritical(headId, window, elapsed < offset) ? JudgeGrade.JUSTICE_HEAVEN : evaluation.grade;
              worst[0] = Math.min(worst[0], grade);
              checked[0] = 1;
              resolved++;
            }
          }
          for (const event of engine.step(input.frame, input).judgeEvents) {
            const index = scored[event.tickId];
            if (index <= 0) continue;
            worst[index] = Math.min(worst[index], event.grade);
            if (!checked[index]) {
              checked[index] = 1;
              resolved++;
            }
          }
        }
        for (let i = 0; i < checked.length; i++) if (!checked[i]) worst[i] = JudgeGrade.GUILTY;
      }
      grades = worst.slice();
      // Different fractional strokes often send exactly the same sampled input.
      if (reuseInput) {
        if (inputs.size >= 12) inputs.delete(inputs.keys().next().value!);
        inputs.set(key, { masks, grades });
      }
      recent.set(route, grades);
    }
    return grades;
  }

  function apply(route: SlideRoute, verdict: SlideVerdict): SlideVerdict {
    if (!verdict.slide.length) return verdict;
    const grades = gradesFor(route);
    const gradeFor = (index: number) => grades[tickIndices.get(chart.judgeTicks[index]?.id) ?? -1];
    if (!verdict.slide.some(tick => gradeFor(tick.tickIndex) < tick.grade)) return verdict;
    const slide = verdict.slide.map((tick): SlideTickResult => {
      const grade = gradeFor(tick.tickIndex);
      if (!(grade < tick.grade)) return tick;
      const cause = tick.category === 'SLIDE_HEAD' && grade === JudgeGrade.GUILTY ? 'head-missing' : 'other';
      return { ...tick, grade, cause, unavoidable: false, fromMs: undefined, toMs: undefined };
    });
    return { ...verdict, slide, allJhv: false };
  }

  return { gradesFor, apply, reuseSampledInput: () => { reuseInput = true; } };
}
