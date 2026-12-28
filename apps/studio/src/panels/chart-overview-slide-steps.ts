import type { SlideGuide, SlideGuideStep } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';

type Copy = ReturnType<typeof chartOverviewText>;
type Action = Omit<SlideGuideStep, 'kind'> & { kind: SlideGuideStep['kind'] | 'shift' };
const SHORT_MS = 60;
const STEP_NUMBERS = ['①', '②', '③', '④', '⑤', '⑥'];

export interface SlideStepMark {
  readonly fromMs: number;
  readonly atMs: number;
  readonly lane: number;
  readonly width: number;
}

interface SlideInstructions {
  lines: string[];
  marks: SlideStepMark[];
  chain?: true;
}

const lane = (value: number) => Math.round(value + 1e-9);
const keys = (value: number, width: number) => width === 1 ? String(lane(value) + 1)
  : `${lane(value) + 1}–${lane(value) + width}`;
const short = (step: Action) => step.toMs - step.fromMs < SHORT_MS;
const middle = (step: Action) => (step.fromMs + step.toMs) / 2;
const direction = (step: Action) => Math.sign(step.toLane - step.fromLane);

function actionsFor(steps: readonly SlideGuideStep[]): Action[] {
  const actions: Action[] = [];
  for (const step of steps) {
    const stationary = step.kind === 'slide' && lane(step.fromLane) === lane(step.toLane);
    const action = stationary ? { ...step, kind: 'hold' as const } : step;
    const previous = actions[actions.length - 1];
    if (previous?.kind === 'hold' && action.kind === 'hold') {
      actions[actions.length - 1] = { ...previous, toMs: action.toMs };
    } else actions.push(action);
  }
  if (actions.length < 2) return actions;

  const display: Action[] = [];
  for (let i = 0; i < actions.length; i++) {
    const step = actions[i];
    if (step.kind === 'hold' && short(step)) continue;
    const next = actions[i + 1];
    const previous = actions[i - 1];
    const last = display[display.length - 1];
    if (step.kind === 'slide' && short(step) && previous?.kind === 'hold' && next?.kind === 'hold' &&
      !short(previous) && !short(next)) {
      display.push({ ...step, kind: 'shift' });
    } else if (step.kind === 'slide' && last?.kind === 'slide' && direction(last) === direction(step) &&
      previous?.kind === 'hold' && short(previous)) {
      display[display.length - 1] = { ...last, toMs: step.toMs, toLane: step.toLane, toWidth: step.toWidth };
    } else display.push(step);
  }
  return display;
}

function chainFor(steps: readonly Action[], copy: Copy): SlideInstructions | undefined {
  const first = steps[0];
  const lines = [keys(first.fromLane, first.fromWidth)];
  const marks: SlideStepMark[] = [{
    fromMs: first.fromMs, atMs: first.kind === 'hold' ? middle(first) : first.fromMs,
    lane: first.fromLane, width: first.fromWidth,
  }];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.kind === 'hold') continue;
    if (lines.length === STEP_NUMBERS.length) return undefined;
    const to = keys(step.toLane, step.toWidth);
    const from = keys(step.fromLane, step.fromWidth);
    const next = steps[i + 1];
    lines.push(step.kind !== 'move' ? to : (from === to ? copy.slideRepress : copy.slideMove).replace('{keys}', to));
    marks.push({
      fromMs: step.toMs, atMs: next?.kind === 'hold' ? middle(next) : step.toMs,
      lane: step.toLane, width: step.toWidth,
    });
  }
  return { lines: lines.map((line, i) => `${STEP_NUMBERS[i]} ${line}`), marks, chain: true };
}

function overviewFor(steps: readonly Action[], copy: Copy): SlideInstructions {
  let previousDirection = 0;
  let turns = 0;
  let low = Infinity;
  let high = -Infinity;
  let moves = 0;
  let slides = 0;
  for (const step of steps) {
    const from = lane(step.fromLane);
    const to = lane(step.toLane);
    low = Math.min(low, from, to);
    high = Math.max(high, from, to);
    if (step.kind === 'move') moves++;
    else if (step.kind !== 'hold') {
      const next = Math.sign(to - from);
      if (previousDirection && next !== previousDirection) turns++;
      previousDirection = next;
      slides++;
    }
  }
  const line = moves ? copy.slideManyMoves.replace('{count}', String(moves))
    : turns > 1 ? copy.slideTurns.replace('{count}', String(turns)) : copy.slideMany.replace('{count}', String(slides));
  return { lines: [copy.slideStart.replace('{keys}', keys(steps[0].fromLane, steps[0].fromWidth)),
    line.replace('{width}', String(high - low))], marks: [] };
}

export function describeSlideGuide(guide: SlideGuide, copy: Copy, earlyRelease = false): SlideInstructions {
  if (guide.status !== 'ready') return {
    lines: [guide.status === 'impossible' ? copy.slideImpossible : copy.slideUnavailable], marks: [],
  };
  const steps = actionsFor(guide.steps);
  if (steps.length === 1 && steps[0].kind === 'hold') {
    return { lines: [copy.slideHoldStill.replace('{keys}', keys(steps[0].fromLane, steps[0].fromWidth))], marks: [] };
  }
  if (steps.length > 4) return chainFor(steps, copy) ?? overviewFor(steps, copy);
  const lines = steps.map((step, i) => {
    const from = keys(step.fromLane, step.fromWidth);
    const to = keys(step.toLane, step.toWidth);
    let line: string;
    if (step.kind === 'hold') {
      line = i === steps.length - 1 && !earlyRelease ? copy.slideHoldEnd : copy.slideHold.replace('{keys}', from);
    } else if (step.kind === 'move') {
      line = from === to ? copy.slideRepress.replace('{keys}', to) : i === 0
        ? copy.slideMoveFrom.replace('{from}', from).replace('{to}', to) : copy.slideMove.replace('{keys}', to);
    } else if (step.kind === 'shift') {
      line = copy.slideShift.replace('{keys}', to);
    } else {
      line = i === 0 ? copy.slideFrom.replace('{from}', from).replace('{to}', to) : copy.slideTo.replace('{keys}', to);
    }
    return steps.length === 1 ? line : `${STEP_NUMBERS[i]} ${line}`;
  });
  return {
    lines,
    marks: steps.length > 1 ? steps.map(step => ({
      fromMs: step.fromMs, atMs: step.kind === 'move' ? step.toMs : middle(step),
      lane: step.toLane, width: step.toWidth,
    })) : [],
  };
}
