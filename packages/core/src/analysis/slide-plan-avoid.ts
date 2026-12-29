import { JUDGE_TIMING_PRESETS, MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { judgeTargetFrame, selectHeadWindow } from '../simulation/arbiter.js';
import { JudgeGrade, type ChartData, type JudgeTick, type NoteData } from '../types.js';
import type { SlideJudge } from './slide-judge.js';
import { createSlideSoloReplay } from './slide-plan-alone.js';
import { CLEARANCE_CORRIDOR_SAMPLES, HAND_SPEED, corridorSegment, coverageLocks, mandatoryContactWindows,
  quietSlideCorridor, releaseEdits, replaceCorridorSegment, requiredSlideSpeed, slideSpeedCheck } from './slide-plan-clearance-search.js';
import { compareClearance, settlingWindows, slideClearance, slideSettlingShifts, type Clearance, type NearbyHead } from './slide-plan-clearance.js';
import { describeSlidePlanSteps, shiftSlideBody, slidePlanDistance, smoothSlideMotion } from './slide-plan-gestures.js';
import { holdSlideGrip, passesSlideBody, SLIDE_SAMPLE_MS, slideSearchTiming, staticSlideGrips } from './slide-plan-search.js';
import type { SlidePlan, SlidePlanTarget } from './slide-plan.js';
import type { SlideRoute } from './slide-route.js';

function compare(a: SlidePlan, b: SlidePlan, ac: Clearance, bc: Clearance): number {
  const steps = (p: SlidePlan) => p.steps.filter(s => s.kind !== 'hold').length;
  const width = (p: SlidePlan) => Math.max(...p.route.flatMap(c => c.points.map(point => point.width)));
  return compareClearance(ac, bc) || a.distance - b.distance || Number(a.tight) - Number(b.tight) ||
    steps(a) - steps(b) || width(a) - width(b) || ac.release - bc.release ||
    ac.oneFree - bc.oneFree || ac.covered - bc.covered;
}

export function hasSlideInterference(c: Clearance): boolean {
  return Boolean(c.jc || c.outer || c.movingJC || c.movingOuter);
}

export function chooseClearerPlan(a: SlidePlan, b: SlidePlan, heads: readonly NearbyHead[]): SlidePlan {
  if (a.status !== 'ready') return b;
  if (b.status !== 'ready' || a === b) return a;
  return compare(a, b, slideClearance(a.route, heads), slideClearance(b.route, heads)) <= 0 ? a : b;
}

export function improveSlideClearance(
  chart: ChartData, note: NoteData, ticks: readonly JudgeTick[], play: PlayOptions, judge: Pick<SlideJudge, 'judge'>,
  width: number, target: SlidePlanTarget, baseline: SlidePlan, heads: readonly NearbyHead[],
): SlidePlan {
  if (baseline.status !== 'ready' || !heads.length) return baseline;
  let best = baseline, safety = slideClearance(baseline.route, heads);
  const hasTrueInterference = safety.jc || safety.outer;
  if (!hasSlideInterference(safety) && (!safety.release || best.distance === 0)) return baseline;

  const timing = slideSearchTiming(note, ticks, chart.header.difficulty, play, target);
  const contacts = mandatoryContactWindows(timing);
  const head = ticks[0], preset = JUDGE_TIMING_PRESETS[play.judgePreset];
  const window = selectHeadWindow(head, chart.header.difficulty, preset)!;
  const center = judgeTargetFrame(head.msec) + Math.fround(play.offsetB) +
    (play.applyOffsetA ? Math.fround(play.offsetA) : 0);
  const first = target === JudgeGrade.JUSTICE ? window.FAST_JUS : Math.min(window.FAST_JCR, window.FAST_JHV);
  const end = target === JudgeGrade.JUSTICE ? window.LATE_JUS : Math.max(window.LATE_JCR, window.LATE_JHV);
  const speed = Math.max(HAND_SPEED, requiredSlideSpeed(timing, width,
    Math.floor(2 * (center + first)) - timing.first, Math.ceil(2 * (center + end)) - timing.first, contacts));
  const fitsSpeed = slideSpeedCheck(baseline.route, speed);
  const solo = createSlideSoloReplay(chart, note, ticks, play, timing);
  const checked = new Set<string>();
  let replays = 0;
  const justice = target === JudgeGrade.JUSTICE;
  const available = () => replays + 3 <= (justice ? 3 : hasTrueInterference ? 9 : 6);
  const soloPasses = (route: SlideRoute) => solo.gradesFor(route).every(g => g >= target);
  const mustHaveMargin = !baseline.tight || target === JudgeGrade.JUSTICE;

  function replay(route: SlideRoute, maxAttempts = 2) {
    replays++;
    const verdict = judge.judge(note.id, route, { target, maxAttempts });
    if (verdict.slide.length === ticks.length && verdict.slide.every(x => x.grade >= target) &&
        verdict.nearby.every(x => x.grade >= target)) return solo.apply(route, verdict);
  }

  function check(route: SlideRoute): void {
    if (!available()) return;
    const key = JSON.stringify(route);
    if (checked.has(key)) return;
    checked.add(key);
    if (!fitsSpeed(route)) return;
    const c = slideClearance(route, heads);
    if (compareClearance(c, safety) > 0) return;
    const proposal: SlidePlan = {
      ...baseline, route, target, distance: slidePlanDistance(route), steps: describeSlidePlanSteps(route),
      tight: c.jc !== 0, spare: route.map(() => ({ left: 0, right: 0 })),
    };
    if (compare(proposal, best, c, safety) >= 0 || !passesSlideBody(timing, route)) return;
    if (!soloPasses(route)) return;
    const early = shiftSlideBody(route, -MS_PER_FRAME), late = shiftSlideBody(route, MS_PER_FRAME);
    const margin = early && late && soloPasses(early) && soloPasses(late);
    if (!margin && mustHaveMargin) return;
    const verdict = replay(route);
    if (!verdict) return;
    const robust = margin && replay(early, 1) && replay(late, 1);
    if (!robust && mustHaveMargin) return;
    const plan = { ...proposal, verdict, tight: c.jc !== 0 || !robust };
    if (compare(plan, best, c, safety) < 0) {
      best = plan;
      safety = c;
    }
  }

  if (hasSlideInterference(safety)) {
    const press = timing.starts[0];
    const { lane, width: initialWidth } = baseline.route[0].points[0];
    const rows = baseline.route[0].rows;
    for (let w = 1; w <= width; w++) {
      for (const grip of staticSlideGrips(timing, w, lane + initialWidth / 2)) {
        check(holdSlideGrip(timing, press, grip, rows));
        if (!hasSlideInterference(safety) && best.distance === 0) return best;
        if (!available()) break;
      }
    }
    const shifted = slideSettlingShifts(baseline.route, heads).sort((a, b) => Math.abs(a) - Math.abs(b)).slice(0, 20).flatMap(delta => {
      let route = shiftSlideBody(baseline.route, delta);
      if (!route) return [];
      const last = route[route.length - 1], end = last.points.length - 1;
      if (delta < 0 && last.points[end - 1].toNext === 'hold') {
        // Advancing a stroke need not shorten the final hold.
        const points = [...last.points.slice(0, end), { ...last.points[end], ms: last.points[end].ms - delta }];
        route = [...route.slice(0, -1), { ...last, points }];
      }
      const c = slideClearance(route, heads);
      return compareClearance(c, safety) < 0 ? [{ route, c, delta }] : [];
    }).sort((a, b) => compareClearance(a.c, b.c) || Math.abs(a.delta) - Math.abs(b.delta));
    for (const candidate of shifted.slice(0, 4)) {
      check(candidate.route);
      if (!hasSlideInterference(safety)) break;
    }
    if (hasSlideInterference(safety)) {
      let work = 0;
      const windows = settlingWindows(best.route, heads);
      const nearTail = (safety.jc || safety.outer) && windows[0]?.range[1] >= (timing.first + timing.end - 4) * SLIDE_SAMPLE_MS;
      if ((timing.end - press > 220 || nearTail) && available()) {
        for (const window of windows.slice(0, 2)) {
          if (!hasSlideInterference(safety) || !available()) break;
          const segment = corridorSegment(timing, best.route, window.range);
          if (!segment) continue;
          for (const [group, margin] of [[heads, !nearTail], [[window.head], true]] as const) {
            const locks = coverageLocks(timing, group, width, contacts, speed, segment.from, segment.to);
            const reference = best.route;
            for (const route of quietSlideCorridor(timing, segment.from, width, locks, speed, 'all', justice, margin, segment, 2)) {
              check(replaceCorridorSegment(timing, reference, route, segment));
            }
            work += (segment.to - segment.from) * (timing.limit * 2 + 1);
            if (!hasSlideInterference(safety) || !available() || work >= 3000) break;
          }
        }
      }
      const locks = timing.end - press + 1 <= CLEARANCE_CORRIDOR_SAMPLES
        ? coverageLocks(timing, heads, width, contacts, speed) : undefined;
      const starts = timing.starts;
      const tries = [
        [press, 'all', true, false], [press, 'jc', true, false], [starts[1], 'all', true, false],
        [press, 'all', true, true], [press, 'truth', true, false], [press, 'motion', false, true],
        [press, 'none', false, false],
      ] as const;
      let focused: typeof locks;
      for (const [start, hard, margin, focus] of tries) {
        if (!locks || !available() || !hasSlideInterference(safety) ||
            work >= (justice ? 1500 : hasTrueInterference ? 4100 : 2250)) break;
        if (start === undefined || timing.end - start + 1 > CLEARANCE_CORRIDOR_SAMPLES ||
            focus && !windows.length || hard === 'none' && !safety.jc && !safety.outer) continue;
        const protectedKeys = focus ? focused ??= coverageLocks(timing, [windows[0].head], width, contacts, speed) : locks;
        work += (timing.end - start + 1) * (timing.limit * 2 + 1);
        for (const route of quietSlideCorridor(timing, start, width, protectedKeys, speed, hard, justice, margin, undefined, 3)) {
          const smooth = smoothSlideMotion(route);
          if (smooth) check(smooth);
          check(route);
          if (rows !== 3 && hasSlideInterference(safety)) check([{ rows, points: route[0].points }]);
        }
      }
    }
  }
  if (safety.release && best.distance !== 0) {
    for (const route of releaseEdits(best.route, heads)) check(route);
  }
  return safety.jc && !best.tight ? { ...best, tight: true } : best;
}
