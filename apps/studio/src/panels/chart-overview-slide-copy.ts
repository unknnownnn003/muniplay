import { JudgeGrade, slideContactKeyMask, type ChartData, type SlideTickResult } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import { firstIndex } from './chart-overview-model.js';
import { slideEdge } from './chart-overview-slide-route.js';
import { GRADE_LABELS } from './chart-overview-draw.js';
import type { SlideHoldPlan, SlidePlanStep } from '@muniplay/core';

type Copy = ReturnType<typeof chartOverviewText>;
export const slideRange = (lane: number, width: number): string => {
  const left = Math.floor(lane + 1e-6) + 1;
  const right = Math.max(left, Math.ceil(lane + width - 1e-6));
  return left === right ? String(left) : `${left}–${right}`;
};

export function slideInstructions(steps: readonly SlidePlanStep[], copy: Copy): { text: string; ms: number; toMs: number }[] {
  const actions: SlidePlanStep[] = [];
  for (const step of steps) {
    const previous = actions[actions.length - 1];
    if (previous?.kind === 'slide' && step.kind === 'slide' &&
        previous.rows === step.rows && previous.toLane === step.fromLane && previous.toWidth === step.fromWidth &&
        Math.sign(previous.toLane - previous.fromLane) === Math.sign(step.toLane - step.fromLane) &&
        Math.sign(previous.toWidth - previous.fromWidth) === Math.sign(step.toWidth - step.fromWidth)) {
      actions[actions.length - 1] = { ...previous, toMs: step.toMs, toLane: step.toLane, toWidth: step.toWidth };
    } else if (steps.length === 1 || step.kind !== 'hold' || step.toMs - step.fromMs >= 60) actions.push(step);
  }
  const visible = actions.length ? actions : steps.slice(0, 1);
  return visible.map((action, index) => {
    const from = slideRange(action.fromLane, action.fromWidth);
    const to = slideRange(action.toLane, action.toWidth);
    const wording = action.kind === 'hold' ? (visible.length === 1 ? copy.slideHoldStill : copy.slideHold) :
      action.kind === 'lift' ? copy.slideLiftTo :
      action.fromLane === action.toLane && action.fromWidth !== action.toWidth ? copy.slideResizeTo :
      index === 0 ? copy.slideFrom : copy.slideTo;
    const text = wording.replace('{keys}', to).replace('{from}', from).replace('{to}', to);
    const row = action.rows === 3 ? '' : copy.slideRowOnly.replace('{row}', action.rows === 2 ? copy.slideUpper : copy.slideLower);
    return { text: text + row, ms: action.fromMs, toMs: action.toMs };
  });
}

export const SLIDE_STEP_LIMIT = 4;

export function slideHandInstructions(plan: SlideHoldPlan, tail: number, copy: Copy, from: number, to: number): string[] {
  const lines: string[] = [];
  for (const [index, route] of plan.hands.entries()) {
    const begin = firstIndex(route, from, c => c.points[c.points.length - 1].ms);
    const end = firstIndex(route, to + 1e-6, c => c.points[0].ms);
    if (begin >= end) continue;
    const contact = route[begin];
    const first = contact.points[0];
    const last = route[end - 1].points;
    const release = last[last.length - 1].ms;
    const actions: string[] = [];
    let throughEnd = false;
    if (index !== plan.headHand) {
      for (let i = begin; i < end; i++) {
        const grip = route[i].points[0];
        actions.push(slideRange(grip.lane, grip.width));
      }
      throughEnd = plan.extendHold && end === route.length;
    } else {
      const tap = release - first.ms < 60 && release < tail;
      const at = Math.max(first.ms, from);
      const lane = slideEdge(contact, at);
      const mask = slideContactKeyMask(lane, slideEdge(contact, at, true) - lane);
      const left = 31 - Math.clz32(mask & -mask);
      const keys = slideRange(left, 32 - Math.clz32(mask) - left);
      actions.push((tap ? copy.slideBorrowTap : copy.slideHold).replace('{keys}', keys));
      const start = firstIndex(plan.steps, from, step => step.toMs);
      for (let i = start; i < plan.steps.length && plan.steps[i].fromMs <= to; i++) {
        const step = plan.steps[i];
        if (step.kind === 'slide') actions.push(copy.slideTo.replace('{keys}', slideRange(step.toLane, step.toWidth)));
      }
      throughEnd = release >= tail;
    }
    if (actions.length > SLIDE_STEP_LIMIT) {
      const more = actions.length - SLIDE_STEP_LIMIT + 1;
      actions.splice(SLIDE_STEP_LIMIT - 1, more, copy.slideSteps.replace('{count}', String(more)));
    }
    let action = actions.join(' → ');
    if (index !== plan.headHand) action = copy.slideSupport.replace('{keys}', action);
    if (throughEnd && tail <= to) action = copy.slideThroughEnd.replace('{action}', action);
    lines.push(copy.slideHandAction.replace('{hand}', index ? copy.slideRightHand : copy.slideLeftHand).replace('{action}', action));
  }
  return lines;
}

export function slideTickName(result: SlideTickResult, chart: ChartData, copy: Copy): string {
  if (result.category === 'SLIDE_HEAD') return copy.slideHead;
  if (result.category === 'SLIDE_TICK') return copy.slidePoint;
  if (result.category === 'HOLD_HEAD' || result.category === 'HOLD_TICK') return copy.HOLD;
  if (result.category === 'TAP' && chart.judgeTicks[result.tickIndex]?.isEx) return copy.EXTAP;
  return result.category === 'FLICK' ? copy.FLICK : result.category === 'MINE' ? copy.MINE : copy.TAP;
}

export function slideMissText(result: SlideTickResult, chart: ChartData, copy: Copy): string {
  if (result.grade === JudgeGrade.JUSTICE_HEAVEN) return '';
  if (result.unavoidable) return copy.slideUnavoidable;
  const tick = chart.judgeTicks[result.tickIndex];
  const keys = tick ? slideRange(tick.lane, tick.width) : '—';
  return copy.slideCauses[result.cause ?? 'other'].replace('{keys}', keys);
}

export const slideGrade = (result: SlideTickResult) => GRADE_LABELS[result.grade];

export function slideRelativeTime(ms: number, origin: number, copy: Copy): string {
  const relative = (ms - origin) / 1000;
  if (Math.abs(relative) < 0.005) return copy.slideStartTime;
  const value = (relative < 0 ? '−' : '+') + Math.abs(relative).toFixed(2);
  return copy.slideRelativeTime.replace('{time}', value);
}

export function slideResultPoint(result: SlideTickResult, chart: ChartData, noteId: number, copy: Copy): string {
  const tick = chart.judgeTicks[result.tickIndex];
  const nearby = result.noteId !== noteId;
  const kind = nearby ? chart.notes[result.noteId]?.kind : undefined;
  const name = kind ? copy[kind] : result.category === 'SLIDE_TICK' ? 'SLIDE ' + copy.slidePoint : slideTickName(result, chart, copy);
  const label = name + (tick && result.grade !== JudgeGrade.JUSTICE_HEAVEN ? ' ' + slideRange(tick.lane, tick.width) : '');
  return nearby ? copy.slideNearbyPoint.replace('{note}', label) : label;
}

export function slideFailureLine(result: SlideTickResult, chart: ChartData, noteId: number, origin: number, copy: Copy): string {
  const reason = copy.slidePartial.replace('{note}', slideResultPoint(result, chart, noteId, copy));
  return slideRelativeTime(result.ms, origin, copy) + ' · ' + reason;
}
