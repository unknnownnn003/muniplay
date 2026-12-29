import {
  JudgeGrade, MS_PER_FRAME, SimulationEngine, buildSlideGuide, type ChartData, type FrameInputEvent,
  type JudgeTick, type PlayOptions, type SlideContact, type SlideHelperPress, type SlideRoute, type SlideTickResult,
  type SlideVerdict,
} from '@muniplay/core';
import type { SlidePlan, SlidePlanStep } from './chart-overview-slide-plan-types.js';
import { slideDistance, slideEdge, slideMediaOffset } from './chart-overview-slide-route.js';

const groundSlideTick = (tick: JudgeTick): boolean => tick.judgeGroup !== 'AIR';


function laneBits(lane: number, width: number, rows: number): number {
  let bits = 0;
  for (let key = Math.max(0, Math.floor(lane + 1e-6)); key < Math.min(16, Math.ceil(lane + width - 1e-6)); key++) {
    bits |= rows << (key * 2);
  }
  return bits;
}

function routeBits(route: SlideRoute, ms: number): number {
  let bits = 0;
  for (const contact of route) {
    if (ms < contact.points[0].ms || ms >= contact.points[contact.points.length - 1].ms) continue;
    const left = slideEdge(contact, ms);
    bits |= laneBits(left, slideEdge(contact, ms, true) - left, contact.rows);
  }
  return bits;
}

function fold(rows: number): number {
  let lanes = 0;
  for (let i = 0; i < 16; i++) if ((rows >>> (i * 2)) & 3) lanes |= 1 << i;
  return lanes;
}

// Integration stub. Replace this module with the core planner and judge at merge time.
export function createSlideJudge(chart: ChartData, playOptions: PlayOptions) {
  const offset = slideMediaOffset(playOptions);
  const notes = new Map(chart.notes.map(note => [note.id, note]));
  const ground = chart.judgeTicks.map((tick, tickIndex) => ({ tick, tickIndex })).filter(({ tick }) => groundSlideTick(tick));
  function judge(noteId: number, route: SlideRoute): SlideVerdict {
    const note = notes.get(noteId);
    if (!note) return { slide: [], nearby: [], helpers: [], allJhv: false };
    const from = Math.min(note.msec + offset, ...route.map(c => c.points[0].ms)) - 150;
    const to = Math.max(note.endMsec + offset, ...route.map(c => c.points[c.points.length - 1].ms)) + 150;
    const scope = ground.filter(({ tick }) => tick.noteId === noteId || (tick.msec + offset >= from && tick.msec + offset <= to));
    const ids = new Set(scope.map(({ tick }) => tick.noteId));
    const ticks = ground.filter(({ tick }) => ids.has(tick.noteId) && tick.msec + offset <= to);
    const helpers: SlideHelperPress[] = [];
    for (const { tick } of ticks) {
      if (tick.noteId === noteId || tick.category === 'MINE' || tick.category === 'FLICK' ||
          tick.category === 'SLIDE_TICK' || tick.category === 'HOLD_TICK') continue;
      const target = Math.fround(tick.msec * Math.fround(0.06)) * MS_PER_FRAME + offset;
      const until = (notes.get(tick.noteId)?.endMsec ?? tick.msec) + offset + MS_PER_FRAME;
      for (let lane = Math.max(0, Math.floor(tick.lane)); lane < Math.min(16, Math.ceil(tick.lane + tick.width)); lane++) {
        const busy = routeBits(route, target - MS_PER_FRAME / 2) | routeBits(route, target + MS_PER_FRAME / 2);
        if ((busy & laneBits(lane, 1, 3)) || helpers.some(h => h.lane === lane && h.toMs > target - MS_PER_FRAME / 2)) continue;
        helpers.push({ noteId: tick.noteId, fromMs: target - MS_PER_FRAME / 2,
          toMs: Math.max(until, target + MS_PER_FRAME / 2), lane, width: 1, rows: 3 });
        break;
      }
    }
    const worst = new Map<number, { grade: JudgeGrade; side: string }>();
    const first = Math.floor(Math.min(from, ticks[0]?.tick.msec + offset || from) / MS_PER_FRAME) - 12;
    const last = Math.ceil(to / MS_PER_FRAME) + 12;
    const input: FrameInputEvent = { frame: 0, touch: { lanesMask: 0, groundMask: 0, pressMask: 0 }, air: {} };
    const source = { ...chart, judgeTicks: ticks.map(({ tick }) => tick) };
    for (const [hz, phase] of [[60, 0], [60, 0.5], [120, 0]] as const) {
      const sim = new SimulationEngine(source, { mode: 'play', playOptions: { ...playOptions, inputRateHz: hz }, recordReplay: false });
      const resolved = new Set<number>();
      let previous = 0;
      for (let frame = first + phase; frame <= last; frame += 60 / hz) {
        const ms = frame * MS_PER_FRAME;
        let raw = routeBits(route, ms);
        for (const helper of helpers) {
          if (helper.fromMs <= ms && ms < helper.toMs) raw |= laneBits(helper.lane, helper.width, helper.rows);
        }
        input.frame = frame;
        input.touch.lanesMask = fold(raw);
        input.touch.groundMask = raw >>> 0;
        input.touch.pressMask = fold(raw & ~previous);
        previous = raw;
        for (const event of sim.step(frame, input).judgeEvents) {
          resolved.add(event.tickId);
          const old = worst.get(event.tickId);
          if (!old || old.grade > event.grade) worst.set(event.tickId, { grade: event.grade, side: event.timingSide });
        }
      }
      for (const { tick } of scope) if (!resolved.has(tick.id)) worst.set(tick.id, { grade: JudgeGrade.GUILTY, side: 'NONE' });
    }
    const slide: SlideTickResult[] = [];
    const nearby: SlideTickResult[] = [];
    for (const { tick, tickIndex } of scope) {
      const hit = worst.get(tick.id);
      const own = tick.noteId === noteId;
      const grade = hit?.grade ?? JudgeGrade.GUILTY;
      const cause = grade === JudgeGrade.JUSTICE_HEAVEN ? null :
        tick.category === 'MINE' ? 'mine' : tick.category === 'FLICK' ? 'flick' :
        grade > JudgeGrade.GUILTY && hit?.side === 'FAST' ? own ? 'head-early' : 'pressed-early' :
        grade > JudgeGrade.GUILTY && hit?.side === 'LATE' ? own ? 'head-late' : 'pressed-late' : 'other';
      (own ? slide : nearby).push({ noteId: tick.noteId, tickIndex, category: tick.category,
        grade, cause, ms: tick.msec + offset, unavoidable: false });
    }
    return { slide, nearby, helpers, allJhv: slide.length > 0 && [...slide, ...nearby].every(tick => tick.grade === JudgeGrade.JUSTICE_HEAVEN) };
  }
  return { judge };
}

export function buildSlidePlan(chart: ChartData, noteId: number,
  options: { playOptions: PlayOptions; judge: ReturnType<typeof createSlideJudge>; maxWidth?: number }): SlidePlan {
  const empty: SlidePlan = { status: 'unresolved', route: [], verdict: null, spare: [], steps: [], distance: 0, tight: false };
  const note = chart.notes.find(note => note.id === noteId);
  if (!note) return empty;
  let best = empty;
  for (const handWidth of [2, 1, 3, 4, 5]) {
    if (handWidth > (options.maxWidth ?? 5)) continue;
    const guide = buildSlideGuide(chart, note, { playOptions: options.playOptions, handWidth });
    if (guide.status === 'impossible') {
      if (!best.route.length) best = { ...empty, status: 'impossible' };
      continue;
    }
    if (guide.status !== 'ready') continue;
    const route: SlideContact[] = [];
    let points: SlideContact['points'][number][] = [];
    for (const point of guide.hand) {
      points.push({ ms: point.ms, lane: point.lane, width: point.width || handWidth,
        toNext: point.toNext === 'slide' ? 'slide' : 'hold' });
      if (point.toNext === 'move' || !point.width) {
        if (point.toNext === 'move') points[points.length - 1] = { ...points[points.length - 1], ms: point.ms + 0.001 };
        if (points.length > 1) route.push({ points, rows: 3 });
        points = [];
      }
    }
    const distance = slideDistance(route);
    if (best.status === 'ready' && distance >= best.distance) continue;
    const verdict = options.judge.judge(noteId, route);
    if (!verdict.slide.length || verdict.slide.some(tick => tick.grade !== JudgeGrade.JUSTICE_HEAVEN)) continue;
    const tight = !guide.bodyTolerance || Math.min(guide.bodyTolerance.earlyMs, guide.bodyTolerance.lateMs) < MS_PER_FRAME;
    const steps: SlidePlanStep[] = guide.steps.map(step => ({ ...step, kind: step.kind === 'move' ? 'lift' : step.kind, rows: 3 }));
    const plan: SlidePlan = { status: verdict.allJhv ? 'ready' : 'partial', route, verdict, steps, distance, tight,
      spare: route.map(() => ({ left: 0, right: 0 })) };
    if (!best.route.length || (plan.status === 'ready' && best.status !== 'ready') ||
        (plan.status === best.status && distance < best.distance)) best = plan;
    if (best.status === 'ready' && best.distance === 0 && !best.tight) break;
  }
  return best;
}
