import { MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { SimulationEngine } from '../simulation/engine.js';
import { JudgeGrade, type ChartData, type FrameInputEvent, type JudgeTick, type NoteData } from '../types.js';
import { groundKeys } from './slide-judge-input.js';
import { sampleSlideRouteMask } from './slide-judge.js';
import { SLIDE_SAMPLE_MS, type SlideSearchTiming } from './slide-plan-search.js';
import type { SlideRoute, SlideTickResult, SlideVerdict } from './slide-route.js';

const TRACKS = [[1, 0], [2, 0], [2, 1]] as const;

/** Replays the requested contact by itself. Other bodies cannot lend an armed sensor. */
export function createSlideSoloReplay(
  chart: ChartData, note: NoteData, ticks: readonly JudgeTick[], playOptions: PlayOptions, timing: SlideSearchTiming,
) {
  let engine: SimulationEngine | undefined;
  const tickIndices = new Map(ticks.map((tick, i) => [tick.id, i]));
  const checked = new Uint8Array(ticks.length);
  const worst = new Uint8Array(ticks.length);
  const input: FrameInputEvent = { frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0 }, air: {} };
  const recent = new WeakMap<SlideRoute, Uint8Array>();

  function gradesFor(route: SlideRoute): Uint8Array {
    let grades = recent.get(route);
    if (!grades) {
      engine ??= new SimulationEngine({
        ...chart, notes: [{ ...note, id: 0 }],
        judgeTicks: ticks.map((tick, id) => ({ ...tick, id, noteId: 0 })),
      }, { mode: 'play', recordReplay: false, playOptions: { ...playOptions, mirror: false, trackSkip: 'OFF' } });
      const start = Math.min(timing.first, Math.floor(route[0].points[0].ms / SLIDE_SAMPLE_MS) - 2) & ~1;
      const lastContact = route[route.length - 1];
      const release = lastContact.points[lastContact.points.length - 1].ms;
      const last = Math.max(timing.first + timing.end + 2, Math.ceil(release / SLIDE_SAMPLE_MS));
      const masks = new Uint32Array(last - start + 1);
      for (let i = 0; i < masks.length; i++) masks[i] = sampleSlideRouteMask(route, (start + i) * SLIDE_SAMPLE_MS);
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
          for (const event of engine.step(input.frame, input).judgeEvents) {
            worst[event.tickId] = Math.min(worst[event.tickId], event.grade);
            if (!checked[event.tickId]) {
              checked[event.tickId] = 1;
              resolved++;
            }
          }
        }
        for (let i = 0; i < checked.length; i++) if (!checked[i]) worst[i] = JudgeGrade.GUILTY;
      }
      grades = worst.slice();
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

  return { gradesFor, apply };
}
