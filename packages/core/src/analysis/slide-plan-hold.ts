import { MS_PER_FRAME } from '../constants.js';
import type { PlayOptions } from '../options.js';
import { judgeTargetFrame } from '../simulation/arbiter.js';
import type { ChartData, NoteData } from '../types.js';
import type { SlideJudge } from './slide-judge.js';
import type { SlidePlan } from './slide-plan.js';
import { HAND_SPEED, mandatoryContactWindows, slideSpeedCheck } from './slide-plan-clearance-search.js';
import { describeSlidePlanSteps, shiftSlideBody, slidePlanDistance } from './slide-plan-gestures.js';
import { followSlideCorridor, holdSlideGrip, missedSlideCheckpoints, sampleSlidePlanKeys, SLIDE_SAMPLE_MS,
  slideKeyMask, staticSlideGrips, type SlideSearchTiming } from './slide-plan-search.js';
import type { SlideContact, SlideRoute, SlideVerdict } from './slide-route.js';

export interface SlideHoldPlan extends SlidePlan {
  readonly status: 'ready';
  readonly verdict: SlideVerdict;
  readonly hands: readonly [SlideRoute, SlideRoute];
  readonly headHand: 0 | 1;
  readonly extendHold: boolean;
  readonly holdIds: readonly number[];
}

interface Support {
  note: NoteData;
  contact: SlideContact;
  keys: number;
  first: number;
  last: number;
  coverage: number;
}

function fixed(lane: number, width: number, from: number, to: number): SlideContact {
  return { rows: 3, points: [{ ms: from, lane, width, toNext: 'hold' }, { ms: to, lane, width, toNext: 'hold' }] };
}

function joinHands(hands: SlideHoldPlan['hands']): SlideRoute {
  return [...hands[0], ...hands[1]].sort((a, b) => a.points[0].ms - b.points[0].ms);
}

function headSide(hand: SlideRoute, support: SlideRoute): 0 | 1 | undefined {
  const head = hand[0].points;
  let side: 0 | 1 | undefined;
  for (const { points: [grip, release] } of support) {
    const from = Math.max(grip.ms, head[0].ms);
    const to = Math.min(release.ms, head[head.length - 1].ms);
    if (from >= to) continue;
    const held = slideKeyMask(grip.lane, grip.lane + grip.width);
    // Linear edges reach extrema only at vertices or overlap endpoints.
    const clear = (ms: number) => {
      const keys = sampleSlidePlanKeys(hand, ms);
      if (!keys || (keys & held)) return false;
      const current = keys < held ? 0 : 1;
      side ??= current;
      return side === current;
    };
    if (!clear(from) || !clear(to - 1e-6) || head.some(p => p.ms > from && p.ms < to && !clear(p.ms))) return;
  }
  return side;
}

export function borrowSlideHolds(
  chart: ChartData, note: NoteData, holds: NoteData[], play: PlayOptions, judge: Pick<SlideJudge, 'judge'>,
  width: number, base: SlidePlan, timing: SlideSearchTiming, tickCount: number,
): SlideHoldPlan | undefined {
  // The support hand can change grips only between successive HOLDs.
  holds.sort((a, b) => a.msec - b.msec);
  if (holds.some((h, i) => i > 0 && h.msec < holds[i - 1].endMsec)) return;
  const { target } = base;
  const fits = slideSpeedCheck([], HAND_SPEED);
  const { first, end, starts, area, trigger } = timing;
  const sample = (ms: number) => 2 * (Math.fround(judgeTargetFrame(ms) + Math.fround(play.offsetB)) +
    (play.applyOffsetA ? Math.fround(play.offsetA) : 0)) - first;
  const time = (i: number) => (first + i - 0.125) * SLIDE_SAMPLE_MS;
  const groups: Support[][] = [];
  for (const hold of holds) {
    const start = sample(hold.msec), finish = sample(hold.endMsec);
    const from = Math.ceil(start) - 1, to = Math.ceil(finish) + 2;
    // Press and release margins are outside the shared chart time.
    const begin = Math.ceil(Math.max(start, sample(note.msec)));
    const last = Math.min(end, Math.floor(Math.min(finish, sample(note.endMsec))));
    let shared = 0;
    for (let i = begin; i <= last; i++) shared |= trigger[i];
    if (!(shared & slideKeyMask(hold.lane, hold.lane + hold.width))) return;
    const options: Support[] = [];
    for (let w = Math.min(width, hold.width); w > 0; w--) {
      for (let lane = Math.max(0, hold.lane); lane + w <= Math.min(16, hold.lane + hold.width); lane++) {
        const keys = slideKeyMask(lane, lane + w);
        if (!(keys & shared)) continue;
        let coverage = 0;
        for (let i = begin; i <= last; i++) if (keys & area[i]) coverage++;
        options.push({ note: hold, keys, first: from, last: to, coverage, contact: fixed(lane, w, time(from), time(to)) });
      }
    }
    if (!options.length) return;
    groups.push(options.sort((a, b) => b.coverage - a.coverage));
  }

  const chains: Support[][] = [];
  if (groups.length > 1) {
    const chain = groups.map(group => group[0]);
    for (let i = 1; i < chain.length; i++) {
      const prev = chain[i - 1], next = chain[i];
      const p = prev.contact.points[0], q = next.contact.points[0];
      const travel = Math.max(Math.abs(p.lane - q.lane), Math.abs(p.lane + p.width - q.lane - q.width));
      const last = Math.min(prev.last, next.first - Math.max(2, Math.ceil(2 * travel / HAND_SPEED)));
      if (last <= prev.first || prev.last - last > 2 * timing.limit) return;
      chain[i - 1] = { ...prev, last, contact: fixed(p.lane, p.width, p.ms, time(last)) };
    }
    chains.push(chain);
  } else {
    for (const grip of groups[0]) {
      chains.push([grip]);
      // A SLIDE can keep the same contact after the HOLD ends.
      if (grip.last < end && (area[grip.last] & grip.keys)) {
        const p = grip.contact.points[0];
        chains.push([{ ...grip, last: timing.release, contact: fixed(p.lane, p.width, p.ms, time(timing.release)) }]);
      }
    }
  }

  const windows = mandatoryContactWindows(timing);
  const holdIds = holds.map(hold => hold.id);
  const candidates: { hands: SlideHoldPlan['hands']; headHand: 0 | 1; distance: number; narrow: number }[] = [];
  const center = note.lane + note.width / 2;
  const press = starts[0];
  for (const chain of chains.slice(0, 32)) {
    const support = chain.map(g => g.contact);
    const travel = slidePlanDistance(support);
    if (travel >= base.distance || !fits(support)) continue;
    const free = area.slice(), occupied = new Uint16Array(end + 1);
    for (const grip of chain) {
      for (let i = Math.max(0, grip.first); i < grip.last && i <= end; i++) {
        occupied[i] = grip.keys;
        if (area[i] & grip.keys) free[i] = 0xffff;
      }
    }
    // Propose strokes only through the parts the stationary hand cannot cover.
    const remaining = windows.filter(w => {
      for (let i = w.first; i <= w.last; i++) if (occupied[i] & area[i]) return false;
      return true;
    });
    const offer = (hand: SlideRoute) => {
      const distance = travel + slidePlanDistance(hand);
      if (distance >= base.distance || !fits(hand)) return;
      if (hand[0].points.length > 2) {
        for (let i = press; i <= timing.release; i++) {
          const keys = sampleSlidePlanKeys(hand, (first + i) * SLIDE_SAMPLE_MS);
          if ((keys & occupied[i]) || (keys & (keys >>> width))) return;
        }
      }
      if (missedSlideCheckpoints(timing, hand, 1, occupied)) return;
      const headHand = headSide(hand, support);
      if (headHand === undefined) return;
      const narrow = Math.max(0, Math.min(3, width) - hand[0].points[0].width) + chain.reduce((n, grip) =>
        n + Math.max(0, Math.min(3, width, grip.note.width) - grip.contact.points[0].width), 0);
      candidates.push({ hands: headHand ? [support, hand] : [hand, support], headHand, distance, narrow });
    };
    const release = Math.max(press + 4, (remaining[remaining.length - 1]?.last ?? press) + 2);
    for (let w = width; w > 0; w--) {
      for (const grip of staticSlideGrips(timing, w, center)) {
        const keys = slideKeyMask(grip.left, grip.right);
        if (remaining.some(win => !(win.keys & keys))) continue;
        if (chain.some(g => g.first < release && g.last > press && (g.keys & keys))) continue;
        offer([fixed(grip.left, w, time(press), time(release))]);
        if (release < end && !chain.some(g => g.keys & keys)) offer(holdSlideGrip(timing, press, grip));
      }
    }
    if (!remaining.length) continue;
    for (let w = width; w > 0; w--) {
      const hand = followSlideCorridor({ ...timing, area: free }, press, w, center, 0.12, occupied, 0, undefined, 5, HAND_SPEED);
      if (hand) offer(hand);
    }
  }

  if (!candidates.length) return;
  const duties = new Map<number, number[]>();
  for (const id of holdIds) duties.set(id, []);
  for (let i = 0; i < chart.judgeTicks.length; i++) {
    const tick = chart.judgeTicks[i];
    if (tick.category === 'HOLD_HEAD' || tick.category === 'HOLD_TICK') duties.get(tick.noteId)?.push(i);
  }

  const complete = (v: SlideVerdict, nominal?: SlideVerdict) => {
    if (v.slide.length !== tickCount || v.slide.some(t => t.grade < target) || v.nearby.some(t => t.grade < target) ||
        v.helpers.length) return false;
    const passed = new Set(v.nearby.map(t => t.tickIndex));
    if (nominal?.nearby.some(t => !passed.has(t.tickIndex))) return false;
    return holdIds.every(id => {
      const required = duties.get(id)!;
      return required.length > 1 && chart.judgeTicks[required[0]].category === 'HOLD_HEAD' && required.every(i => passed.has(i));
    });
  };
  const replay = (route: SlideRoute, fullReplay = false) => judge.judge(note.id, route, { twoHands: true, target, fullReplay });
  function robust(hands: SlideHoldPlan['hands'], headHand: 0 | 1, nominal: SlideVerdict): boolean {
    // Each hand has its own landing. Shift only the subsequent motion and release.
    for (const delta of [-MS_PER_FRAME, MS_PER_FRAME]) {
      const left = shiftSlideBody(hands[0], delta), right = shiftSlideBody(hands[1], delta);
      if (!left || !right || !fits(left) || !fits(right)) return false;
      const shifted = [left, right] as const;
      if (headSide(shifted[headHand], shifted[1 - headHand]) !== headHand || !complete(replay(joinHands(shifted)), nominal)) return false;
    }
    return true;
  }

  let fallback: SlideHoldPlan | undefined;
  let checks = 0, fullChecks = 0;
  for (const { hands, headHand, distance } of candidates.sort((a, b) => a.narrow - b.narrow || a.distance - b.distance)) {
    if (++checks > 8) break;
    const route = joinHands(hands);
    const nominal = replay(route);
    if (!complete(nominal)) continue;
    // Only the SLIDE grades matter here. The unplayed HOLD itself will miss.
    const alone = replay(hands[headHand]);
    if (alone.helpers.length || alone.slide.length !== tickCount || alone.slide[0].grade < target ||
        !alone.slide.some(t => t.grade < target)) continue;
    const tight = !robust(hands, headHand, nominal);
    if (tight && fallback) continue;
    if (++fullChecks > 2) break;
    const verdict = replay(route, true);
    if (!complete(verdict, nominal)) continue;
    const lastHold = hands[headHand ? 0 : 1][holdIds.length - 1];
    const extendHold = lastHold.points[1].ms === time(timing.release);
    const plan: SlideHoldPlan = { status: 'ready', target, hands, headHand, extendHold, holdIds, route, verdict, distance, tight,
      spare: [], steps: describeSlidePlanSteps(hands[headHand]) };
    if (!tight) return plan;
    fallback = plan;
  }
  return fallback;
}
