import { JUDGE_TIMING_PRESETS, MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { judgeTargetFrame, selectHeadWindow } from '../simulation/arbiter.js';
import { JudgeGrade, type ChartData, type JudgeTick, type NoteData } from '../types.js';
import type { SlideJudge } from './slide-judge.js';
import { createSlideSoloReplay } from './slide-plan-alone.js';
import { CLEARANCE_CORRIDOR_SAMPLES, HAND_SPEED, corridorSegment, coverageLocks, mandatoryContactWindows,
  quietSlideCorridor, releaseEdits, replaceCorridorSegment, requiredSlideSpeed, slideSpeedCheck } from './slide-plan-clearance-search.js';
import { compareClearance, compareWindowMotion, settlingWindows, slideClearance, slideSettlingShifts, type Clearance, type NearbyHead } from './slide-plan-clearance.js';
import { describeSlidePlanSteps, shiftSlideBody, slidePlanDistance, smoothSlideMotion } from './slide-plan-gestures.js';
import { holdSlideGrip, passesSlideBody, SLIDE_SAMPLE_MS, slideSearchTiming, staticSlideGrips, type SlideSearchTiming } from './slide-plan-search.js';
import { movingDuration, settleAcross, settleGrips, settleStrokes, strokeTravel } from './slide-plan-settle.js';
import type { SlidePlan, SlidePlanTarget } from './slide-plan.js';
import { slideContactKeyMask, type SlideRoute } from './slide-route.js';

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
  const ac = slideClearance(a.route, heads), bc = slideClearance(b.route, heads);
  return (compareWindowMotion(ac, bc) || compare(a, b, ac, bc)) <= 0 ? a : b;
}

export interface SlideReplayContext {
  readonly timing: SlideSearchTiming;
  readonly solo: ReturnType<typeof createSlideSoloReplay>;
}

export function improveSlideClearance(
  chart: ChartData, note: NoteData, ticks: readonly JudgeTick[], play: PlayOptions, judge: Pick<SlideJudge, 'judge'>,
  width: number, target: SlidePlanTarget, baseline: SlidePlan, heads: readonly NearbyHead[], alternatives: readonly SlideRoute[] = [],
  replayContext?: SlideReplayContext,
): SlidePlan {
  if (baseline.status !== 'ready' || !heads.length) return baseline;
  let best = baseline, safety = slideClearance(baseline.route, heads);
  const hasTrueInterference = safety.jc || safety.outer;
  if (!hasSlideInterference(safety) && (!safety.release || best.distance === 0)) return baseline;

  const timing = replayContext?.timing ?? slideSearchTiming(note, ticks, chart.header.difficulty, play, target);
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
  const solo = replayContext?.solo ?? createSlideSoloReplay(chart, note, ticks, play, timing);
  solo.reuseSampledInput();
  const checked = new Set<string>();
  let replays = 0;
  let refine = false, refineUntil = 0;
  const justice = target === JudgeGrade.JUSTICE;
  const available = () => replays + 3 <= (refine ? refineUntil : justice ? 3 : hasTrueInterference ? 9 : 6);
  const soloPasses = (route: SlideRoute) => solo.gradesFor(route).every(g => g >= target);
  const mustHaveMargin = !baseline.tight || target === JudgeGrade.JUSTICE;

  function replay(route: SlideRoute, maxAttempts = 2) {
    replays++;
    const verdict = judge.judge(note.id, route, { target, maxAttempts });
    if (verdict.slide.length === ticks.length && verdict.slide.every(x => x.grade >= target) &&
        verdict.nearby.every(x => x.grade >= target)) return solo.apply(route, verdict);
  }

  function check(route: SlideRoute, score?: Clearance): void {
    if (!available()) return;
    const key = (refine ? 'r' : '') + JSON.stringify(route);
    if (checked.has(key)) return;
    checked.add(key);
    if (!fitsSpeed(route)) return;
    const c = score ?? slideClearance(route, heads);
    const order = refine ? compareWindowMotion(c, safety) : compareClearance(c, safety);
    if (order > 0) return;
    const proposal: SlidePlan = {
      status: 'ready', verdict: baseline.verdict, route, target, distance: slidePlanDistance(route), steps: describeSlidePlanSteps(route),
      tight: c.jc !== 0, spare: route.map(() => ({ left: 0, right: 0 })),
    };
    const orderPlan = (p: SlidePlan) => order || (refine ? p.distance - best.distance ||
      Number(p.tight) - Number(best.tight) || movingDuration(p.route) - movingDuration(best.route) : 0) ||
      compare(p, best, c, safety);
    if (orderPlan(proposal) >= 0 ||
        (!refine && !passesSlideBody(timing, route))) return;
    if (!soloPasses(route)) return;
    const early = shiftSlideBody(route, -MS_PER_FRAME), late = shiftSlideBody(route, MS_PER_FRAME);
    const margin = early && late && soloPasses(early) && soloPasses(late);
    if (!margin && mustHaveMargin) return;
    const thorough = refine && (safety.jc > c.jc || safety.jc === c.jc && safety.outer > c.outer ||
      safety.regularJC > c.regularJC);
    const verdict = replay(route, thorough ? 4 : 2);
    if (!verdict) return;
    const robust = margin && replay(early, thorough ? 3 : 1) && replay(late, thorough ? 3 : 1);
    if (!robust && mustHaveMargin) return;
    const plan = { ...proposal, verdict, tight: c.jc !== 0 || !robust };
    if (orderPlan(plan) < 0) {
      best = plan;
      safety = c;
    }
  }

  if (hasSlideInterference(safety)) {
    const press = timing.starts[0];
    const { lane, width: initialWidth } = baseline.route[0].points[0];
    const rows = baseline.route[0].rows;
    if (!hasTrueInterference && (safety.regularJC || safety.regularOuter) &&
        baseline.steps.filter(s => s.kind === 'slide').length === 1) {
      // A clean, equally short stroke settles the ordering before more searches.
      const affected = settlingWindows(baseline.route, heads, true).slice(0, 3).map(w => w.head);
      let verified = 0;
      for (const route of settleStrokes(baseline.route, affected, speed)) {
        const score = slideClearance(route, heads);
        if (hasSlideInterference(score) || slidePlanDistance(route) > baseline.distance + 1e-6 ||
            !passesSlideBody(timing, route)) continue;
        const before = replays;
        check(route, score);
        if (!hasSlideInterference(safety)) return best;
        if (replays > before && ++verified >= 1) break;
      }
    }
    for (let w = 1; w <= width; w++) {
      for (const grip of staticSlideGrips(timing, w, lane + initialWidth / 2)) {
        const keys = slideContactKeyMask(grip.left, grip.right - grip.left);
        if (contacts.some(window => !(keys & window.keys))) continue;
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
  if (safety.jc || safety.outer || safety.regularJC || safety.regularOuter) {
    refine = true;
    const critical = safety.jc || safety.regularJC;
    refineUntil = replays + (critical ? 12 : justice && !safety.outer ? 4 : 7);
    const start = timing.starts[0];
    const limit = critical ? 3800 : justice ? 950 : 1400;
    let work = 0;
    let whole: ReturnType<typeof coverageLocks> | undefined;

    function* corridorRoutes(group: readonly NearbyHead[], press: number, mode: 'all' | 'motion' | 'jc' | 'none',
      margin: boolean, segment?: ReturnType<typeof corridorSegment>, nominal = false): Iterable<SlideRoute> {
      const from = segment?.from ?? 0, to = segment?.to ?? timing.end;
      if (!available() || !hasSlideInterference(safety) || work >= limit || to - press >= CLEARANCE_CORRIDOR_SAMPLES) return;
      work += (to - press + 1) * (timing.limit * 2 + 1);
      const locks = !segment && group === heads && !nominal ?
        whole ??= coverageLocks(timing, group, width, contacts, speed) :
        coverageLocks(timing, group, width, contacts, speed, from, to, nominal);
      const reference = best.route;
      for (const route of quietSlideCorridor(timing, press, width, locks, speed, mode, justice, margin, segment, critical ? 6 : 4)) {
        const full = segment ? replaceCorridorSegment(timing, reference, route, segment) : route;
        yield full;
        const smooth = smoothSlideMotion(full);
        if (smooth) yield smooth;
      }
    }

    function tryCorridor(...args: Parameters<typeof corridorRoutes>): void {
      for (const route of corridorRoutes(...args)) check(route);
    }

    type Proposal = { route: SlideRoute; score: Clearance; distance: number };
    const scored = new Map<string, Proposal>();
    function shortlist(routes: Iterable<SlideRoute>): Proposal[] {
      const candidates = new Set<Proposal>();
      for (const route of routes) {
        const key = JSON.stringify(route);
        let p = scored.get(key);
        if (!p) {
          if (!fitsSpeed(route)) continue;
          p = { route, score: slideClearance(route, heads), distance: strokeTravel(route) };
          scored.set(key, p);
        }
        if (compareWindowMotion(p.score, safety) <= 0) candidates.add(p);
      }
      return [...candidates].sort((a, b) => compareWindowMotion(a.score, b.score) || a.distance - b.distance);
    }

    function* local(route: SlideRoute): Iterable<SlideRoute> {
      const windows = settlingWindows(route, heads, true).slice(0, 4);
      yield* settleStrokes(route, windows.map(w => w.head), speed);
      for (const { head } of windows) yield* settleGrips(route, head, width, speed, contacts, timing.first);
      if (windows.length < 2) return;
      const a = windows[0], b = windows.find(w => w !== a && w.range[0] <= a.range[1] && w.range[1] >= a.range[0]);
      if (b) {
        yield* settleAcross(route, [a.head, b.head],
          [Math.min(a.range[0], b.range[0]), Math.max(a.range[1], b.range[1])], width, speed, contacts, timing.first);
      }
    }

    const seed = best.route;
    const shaped = critical || safety.outer ? shortlist(alternatives).slice(0, 2).map(p => p.route) : [];
    const candidates = shortlist((function* () {
      yield* alternatives;
      if (hasSlideInterference(safety)) for (const route of new Set([seed, baseline.route, ...shaped])) yield* local(route);
      // Rank the short-slide head phases together before spending replays on them.
      if (critical && justice && timing.end - start <= 150 ||
          !safety.jc && !safety.outer && !safety.regularJC && timing.end - start <= 95 && timing.starts.length > 4) {
        for (const press of timing.starts.slice(0, 5)) yield* corridorRoutes(heads, press, 'all', true);
      }
    })());
    function tryRanked(ranked: readonly Proposal[]): void {
      const before = best;
      let plausible = 0;
      for (const candidate of ranked) {
        if (!available() || best !== before || compareWindowMotion(candidate.score, safety) > 0) break;
        if (!passesSlideBody(timing, candidate.route)) continue;
        check(candidate.route, candidate.score);
        if (++plausible === (critical ? 20 : 8)) break;
      }
      // AREA/TRIG screening is approximate at the two 60 Hz phases.
      if (best === before) {
        for (const candidate of ranked.slice(0, 4)) {
          check(candidate.route, candidate.score);
          if (best !== before || !available()) break;
        }
      }
    }

    if (critical) {
      const before = best;
      for (const candidate of candidates.slice(0, 12)) {
        check(candidate.route, candidate.score);
        if (best !== before || !available()) break;
      }
    }
    if (hasSlideInterference(safety) && available()) tryRanked(candidates);

    for (let pass = 0; pass < (critical ? 2 : 1) && hasSlideInterference(safety) && available(); pass++) {
      // A timing change that leaves one head clear can make room to settle for the next.
      const before = best.route;
      const seeds = pass ? [before] : [before, ...candidates.slice(0, 2).map(p => p.route)];
      const followups = shortlist((function* () {
        for (const route of new Set(seeds)) yield* local(route);
      })());
      tryRanked(followups);
      if (before === best.route) break;
    }

    if (hasSlideInterference(safety) && available()) {
      const reference = best.route;
      const windows = settlingWindows(reference, heads, true).slice(0, 3);
      for (const { head, rank, range } of windows) {
        const pad = (rank >= 12 || rank % 4 >= 2 ? 2 : 6) * MS_PER_FRAME;
        const nominal: [number, number] = [head.center - pad, head.center + pad];
        const segment = corridorSegment(timing, reference, nominal) ?? corridorSegment(timing, reference, range, 18);
        if (critical) {
          const seeds = segment ? [segment.from] : new Set([...timing.starts.slice(0, 3), ...timing.starts.slice(-2)]);
          for (const press of seeds) {
            tryCorridor([head], press, 'all', true, segment);
            tryCorridor([head], press, 'motion', true, segment);
            tryCorridor([head], press, 'jc', false, segment);
            tryCorridor([head], press, 'none', false, segment);
          }
        } else {
        tryCorridor(heads, segment?.from ?? start, 'all', true, segment);
          tryCorridor([head], segment?.from ?? start, 'motion', true, segment, true);
          tryCorridor(heads, segment?.from ?? start, 'jc', false, segment);
        }
      }
    }
  }
  return safety.jc && !best.tight ? { ...best, tight: true } : best;
}
