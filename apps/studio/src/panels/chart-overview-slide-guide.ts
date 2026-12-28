import { MS_PER_FRAME, SPACE, type NoteData, type PlayOptions, type SlideGuide, type SlideGuideStep } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import {
  detailSvg, SLIDE_DIAGRAM_BOTTOM, SLIDE_DIAGRAM_LANE, SLIDE_DIAGRAM_TOP, SLIDE_DIAGRAM_WIDTH, slideDiagramX,
} from './chart-overview-detail-diagram.js';
import { SLIDE_DEMO_SAMPLE_MS, type SlideDemo } from './chart-overview-slide-demo.js';
import type { OverviewMark } from './chart-overview-model.js';

type Copy = ReturnType<typeof chartOverviewText>;
type LongNote = NonNullable<OverviewMark['longJudgements']>;
const STEP_NUMBERS = ['①', '②', '③', '④'];
const KEY_STATES = ['idle', 'held', 'open', 'counting', 'wait', 'held-wait'];
const PLAY_DELAY = 400;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

const roundedLane = (lane: number) => Math.round(lane + 1e-9);
const span = (lane: number, width: number) => width === 1 ? String(roundedLane(lane) + 1)
  : `${roundedLane(lane) + 1}–${roundedLane(lane) + width}`;

export function describeSlideGuide(guide: SlideGuide, copy: Copy, earlyRelease = false): { lines: string[]; steps: readonly SlideGuideStep[] } {
  if (guide.status !== 'ready') return {
    lines: [guide.status === 'impossible' ? copy.slideImpossible : copy.slideUnavailable], steps: [],
  };
  const actions: SlideGuideStep[] = [];
  for (const step of guide.steps) {
    const stationary = step.kind === 'slide' && roundedLane(step.fromLane) === roundedLane(step.toLane);
    const action: SlideGuideStep = stationary ? { ...step, kind: 'hold' } : step;
    const previous = actions[actions.length - 1];
    if (previous?.kind === 'hold' && action.kind === 'hold') {
      actions[actions.length - 1] = { ...previous, toMs: action.toMs };
    } else actions.push(action);
  }
  const steps = actions.filter((step, i) => {
    // A settling pause shorter than three samples is already visible in the trace.
    return actions.length === 1 || step.kind !== 'hold' || (i !== 0 && i !== actions.length - 1) ||
      step.toMs - step.fromMs > 3 * SLIDE_DEMO_SAMPLE_MS + 1e-6;
  });
  if (steps.length === 1 && steps[0].kind === 'hold') {
    return { lines: [copy.slideHoldStill.replace('{keys}', span(steps[0].fromLane, steps[0].fromWidth))], steps: [] };
  }
  if (steps.length > STEP_NUMBERS.length) {
    const slides = steps.filter(step => step.kind === 'slide');
    const moves = steps.filter(step => step.kind === 'move').length;
    let direction = 0;
    let turns = 0;
    let low = Infinity;
    let high = -Infinity;
    for (const step of steps) {
      const from = roundedLane(step.fromLane);
      const to = roundedLane(step.toLane);
      low = Math.min(low, from, to);
      high = Math.max(high, from, to);
      if (step.kind === 'slide') {
        const next = Math.sign(step.toLane - step.fromLane);
        if (direction && next && next !== direction) turns++;
        direction = next || direction;
      }
    }
    const line = moves ? copy.slideManyMoves.replace('{count}', String(moves))
      : turns > 1 ? copy.slideTurns.replace('{count}', String(turns)) : copy.slideMany.replace('{count}', String(slides.length));
    return { lines: [copy.slideStart.replace('{keys}', span(steps[0].fromLane, steps[0].fromWidth)),
      line.replace('{width}', String(high - low))], steps: [] };
  }
  const lines = steps.map((step, i) => {
    const from = span(step.fromLane, step.fromWidth);
    const to = span(step.toLane, step.toWidth);
    let line: string;
    if (step.kind === 'hold') {
      line = i === steps.length - 1 && !earlyRelease ? copy.slideHoldEnd : copy.slideHold.replace('{keys}', from);
    } else if (step.kind === 'move') {
      line = from === to ? copy.slideRepress.replace('{keys}', to) : i === 0
        ? copy.slideMoveFrom.replace('{from}', from).replace('{to}', to) : copy.slideMove.replace('{keys}', to);
    } else {
      line = i === 0 ? copy.slideFrom.replace('{from}', from).replace('{to}', to) : copy.slideTo.replace('{keys}', to);
    }
    return steps.length === 1 ? line : `${STEP_NUMBERS[i]} ${line}`;
  });
  return { lines, steps: steps.length > 1 ? steps : [] };
}

function attachTranslation(root: SVGSVGElement, element: SVGGraphicsElement): SVGTransform | undefined {
  const transform = root.createSVGTransform?.();
  return transform && element.transform.baseVal.appendItem(transform);
}

function handLaneAt(hand: SlideGuide['hand'], ms: number): number {
  let lo = 0;
  let hi = hand.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (hand[mid].ms <= ms) lo = mid + 1;
    else hi = mid;
  }
  const a = hand[lo - 1];
  const b = hand[lo];
  if (!a || !b || (a.toNext === 'move' && ms > a.ms)) return NaN;
  return a.toNext === 'slide' ? a.lane + (b.lane - a.lane) * (ms - a.ms) / (b.ms - a.ms) : a.lane;
}

export class OverviewSlideGuide {
  readonly intro = element('div', 'overview-slide-intro');
  readonly figure = element('div', 'overview-slide-figure');
  readonly rule: HTMLElement;
  private readonly conclusion: HTMLElement;
  private readonly meta = element('div', 'overview-slide-meta');
  private readonly speed = element('span', 'overview-slide-speed');
  private readonly tight: HTMLElement;
  private readonly overlay = detailSvg('g', { 'aria-hidden': 'true' });
  private readonly keyboard = detailSvg('svg', {
    class: 'overview-slide-keys', viewBox: `0 0 ${SLIDE_DIAGRAM_WIDTH} 11`, 'aria-hidden': 'true',
  });
  private readonly legend = element('div', 'overview-slide-legend');
  private readonly cells: SVGRectElement[] = [];
  private readonly previousStates = new Uint8Array(SPACE.LANE_COUNT);
  private readonly cursorShift: SVGTransform | undefined;
  private readonly handShift: SVGTransform | undefined;
  private readonly hand = detailSvg('rect', { class: 'overview-slide-hand', x: 0, y: -2.75, rx: 2, height: 5.5 });
  private readonly cursor = detailSvg('line', {
    class: 'overview-slide-playhead', x1: slideDiagramX(0), x2: slideDiagramX(SPACE.LANE_COUNT), y1: 0, y2: 0,
  });
  private readonly motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private demo?: SlideDemo;
  private attached = false;
  private selected: number;
  private selectedAt = Date.now();
  private chartStart: number;
  private chartEnd: number;
  private firstMs = 0;
  private duration = 1;
  private speedFactor = 1;
  private ms = 0;
  private previousKeys = -2;
  private handVisible = true;
  private frame = 0;
  private timer = 0;
  private lastFrame = NaN;

  constructor(private readonly copy: Copy, private readonly long: LongNote, private readonly root: SVGSVGElement,
    private readonly chartRoute?: SVGGElement) {
    this.selected = long.startPosition;
    this.chartStart = long.note.msec;
    this.chartEnd = long.note.endMsec;
    this.rule = element('div', 'overview-slide-rule', copy.slideRule);
    this.rule.hidden = true;
    this.conclusion = element('div', 'overview-slide-conclusion', copy.slideLoading);
    this.tight = element('span', 'overview-slide-tight', copy.slideTight);
    this.speed.setAttribute('aria-hidden', 'true');
    this.meta.append(this.tight, this.speed);
    this.intro.append(this.conclusion, this.meta);

    this.cursorShift = attachTranslation(root, this.cursor);
    this.handShift = attachTranslation(root, this.hand);
    for (let i = 0; i < SPACE.LANE_COUNT; i++) {
      const leadingGap = i % 4 === 0 ? 1.1 : 0.65;
      const trailingGap = i % 4 === 3 ? 1.1 : 0.65;
      const key = detailSvg('rect', {
        x: slideDiagramX(i) + leadingGap, y: 1, rx: 0.9, width: SLIDE_DIAGRAM_LANE - leadingGap - trailingGap, height: 9,
        'data-state': 'idle',
      });
      this.cells.push(key);
      this.keyboard.append(key);
    }
    for (const [state, label] of [['held', copy.slideKeyHeld], ['open', copy.slideKeyOpen], ['wait', copy.slideKeyWait]]) {
      const item = element('span', 'overview-slide-legend-item', label);
      item.prepend(element('i', `overview-slide-swatch is-${state}`));
      this.legend.append(item);
    }
    this.figure.append(root, this.keyboard, this.legend);
  }

  attach(play: PlayOptions): void {
    this.attached = true;
    const offset = (Math.fround(play.offsetB) + (play.applyOffsetA ? Math.fround(play.offsetA) : 0)) * MS_PER_FRAME;
    this.chartStart = this.long.note.msec + offset;
    this.chartEnd = this.long.note.endMsec + offset;
    document.addEventListener('visibilitychange', this.visibility);
    if (this.motion?.addEventListener) this.motion.addEventListener('change', this.preference);
    else this.motion?.addListener?.(this.preference);
  }

  detach(): void {
    this.attached = false;
    this.stop();
    document.removeEventListener('visibilitychange', this.visibility);
    if (this.motion?.removeEventListener) this.motion.removeEventListener('change', this.preference);
    else this.motion?.removeListener?.(this.preference);
  }

  positionOn(note: NoteData): number | undefined {
    return note === this.long.note ? this.selected : undefined;
  }

  select(position: number, pointerMoved = false): void {
    if (!pointerMoved && position === this.selected) return;
    this.selected = position;
    this.selectedAt = Date.now();
    this.stop();
    if (this.demo) {
      this.paint(this.selectedMs());
      this.resume();
    }
  }

  readonly receive = (demo: SlideDemo): void => {
    if (!this.attached) return;
    const { guide } = demo;
    const { lines, steps } = describeSlideGuide(guide, this.copy, this.long.idleTicks > 0);
    this.conclusion.replaceChildren(...lines.map(line => element('div', 'overview-slide-step', line)));
    if (guide.status !== 'ready') return;
    this.demo = demo;
    const end = Math.max(this.chartEnd, guide.hand[guide.hand.length - 1].ms);
    this.firstMs = Math.min(this.chartStart, guide.hand[0].ms);
    this.duration = Math.max(1, end - this.firstMs);
    this.speedFactor = this.duration < 120 ? 0.125 : this.duration < 350 ? 0.25 : this.duration < 1200 ? 0.5 : 1;
    this.speed.textContent = this.speedFactor < 1 ? `${this.speedFactor}×` : '';
    const room = guide.tolerance;
    const tight = !!room && Math.min(room.earlyMs, room.lateMs) < SLIDE_DEMO_SAMPLE_MS;
    this.intro.toggleAttribute('data-tight', tight);
    this.root.setAttribute('aria-label', lines.join(' '));
    this.root.querySelector('title')!.textContent = lines.join(' ');

    const chartScale = (this.chartEnd - this.chartStart) / this.duration;
    this.chartRoute?.setAttribute('transform',
      `translate(0 ${this.yAt(this.chartStart) - SLIDE_DIAGRAM_BOTTOM * chartScale}) scale(1 ${chartScale})`);
    this.drawRoute(guide, steps);
    this.figure.setAttribute('data-ready', '');
    this.paint(this.selectedMs());
    this.resume();
  };

  private drawRoute(guide: SlideGuide, steps: readonly SlideGuideStep[]): void {
    let left = '';
    let right = '';
    let band = '';
    for (let i = 1; i < guide.hand.length; i++) {
      const a = guide.hand[i - 1];
      const b = guide.hand[i];
      if (a.toNext === 'move') continue;
      const y1 = this.yAt(a.ms);
      const y2 = this.yAt(b.ms);
      const l1 = slideDiagramX(a.lane);
      const l2 = slideDiagramX(a.toNext === 'slide' ? b.lane : a.lane);
      const w = a.width * SLIDE_DIAGRAM_LANE;
      band += `M${l1} ${y1}L${l2} ${y2}H${l2 + w}L${l1 + w} ${y1}Z`;
      left += `M${l1} ${y1}L${l2} ${y2}`;
      right += `M${l1 + w} ${y1}L${l2 + w} ${y2}`;
    }
    const trace = detailSvg('g', { 'aria-hidden': 'true' });
    trace.append(detailSvg('path', { class: 'overview-slide-band', d: band }),
      detailSvg('path', { class: 'overview-slide-band-edge', d: left + right }));
    this.root.append(trace, this.overlay);
    this.overlay.append(this.cursor, this.hand);
    this.hand.setAttribute('width', String(guide.hand[0].width * SLIDE_DIAGRAM_LANE));
    const badges: Array<{ x: number; y: number }> = [];
    steps.forEach((step, i) => {
      const ms = (step.fromMs + step.toMs) / 2;
      const y = this.yAt(ms);
      const lane = handLaneAt(guide.hand, ms);
      const left = slideDiagramX(Number.isNaN(lane) ? (step.fromLane + step.toLane) / 2 : lane);
      const right = left + step.fromWidth * SLIDE_DIAGRAM_LANE;
      const before = Math.max(6, left - 8);
      const after = Math.min(right + 8, SLIDE_DIAGRAM_WIDTH - 6);
      const room = (x: number) => badges.every(badge => Math.hypot(badge.x - x, badge.y - y) >= 12);
      const preferred = left >= SLIDE_DIAGRAM_WIDTH - right ? before : after;
      const opposite = preferred === before ? after : before;
      const x = [preferred, opposite, before - 12, after + 12, (left + right) / 2]
        .find(at => at >= 6 && at <= SLIDE_DIAGRAM_WIDTH - 6 && room(at)) ?? preferred;
      const badge = detailSvg('g', { class: 'overview-slide-number' });
      const label = detailSvg('text', { x, y: y + 2.8 });
      label.textContent = String(i + 1);
      badge.append(detailSvg('circle', { cx: x, cy: y, r: 5.4 }), label);
      this.overlay.append(badge);
      badges.push({ x, y });
    });
  }

  private selectedMs(): number {
    const size = this.long.endPosition - this.long.startPosition;
    const position = size > 0 ? Math.min(1, Math.max(0, (this.selected - this.long.startPosition) / size)) : 0;
    return this.chartStart + (this.chartEnd - this.chartStart) * position;
  }

  private yAt(ms: number): number {
    return SLIDE_DIAGRAM_BOTTOM - (SLIDE_DIAGRAM_BOTTOM - SLIDE_DIAGRAM_TOP) * (ms - this.firstMs) / this.duration;
  }

  private paint(ms: number): void {
    this.ms = ms;
    const demo = this.demo!;
    const y = this.yAt(ms);
    this.cursorShift?.setTranslate(0, y);
    const lane = handLaneAt(demo.guide.hand, ms);
    const visible = !Number.isNaN(lane);
    if (visible !== this.handVisible) {
      this.handVisible = visible;
      this.hand.setAttribute('class', visible ? 'overview-slide-hand' : 'overview-slide-hand is-lifted');
    }
    if (visible) this.handShift?.setTranslate(slideDiagramX(lane), y);

    const sample = 3 * (Math.floor(ms / SLIDE_DEMO_SAMPLE_MS + 1e-9) - demo.firstSample);
    if (this.previousKeys === sample) return;
    this.previousKeys = sample;
    const held = demo.keys[sample] || 0;
    const scoring = demo.keys[sample + 1] || 0;
    const wait = demo.keys[sample + 2] || 0;
    for (let i = 0; i < SPACE.LANE_COUNT; i++) {
      const bit = 1 << i;
      const state = scoring & bit ? 2 + Number(!!(held & bit)) : wait & bit ? 4 + Number(!!(held & bit)) : Number(!!(held & bit));
      if (state === this.previousStates[i]) continue;
      this.previousStates[i] = state;
      this.cells[i].setAttribute('data-state', KEY_STATES[state]);
    }
  }

  private readonly preference = (): void => {
    this.stop();
    if (this.demo) this.paint(this.selectedMs());
    this.resume();
  };

  private readonly visibility = (): void => {
    if (document.hidden) this.stop();
    else this.resume();
  };

  private resume(): void {
    if (!this.attached || !this.demo || this.timer || this.frame || document.hidden || this.motion?.matches) return;
    this.timer = window.setTimeout(this.start, Math.max(0, PLAY_DELAY - (Date.now() - this.selectedAt)));
  }

  private readonly start = (): void => {
    this.timer = 0;
    if (this.attached && !document.hidden && !this.motion?.matches) this.frame = requestAnimationFrame(this.animate);
  };

  private readonly animate = (now: number): void => {
    this.frame = 0;
    if (!this.attached || document.hidden || this.motion?.matches) return;
    if (!Number.isNaN(this.lastFrame)) {
      const elapsed = (now - this.lastFrame) * this.speedFactor;
      this.paint(this.firstMs + (this.ms - this.firstMs + elapsed) % this.duration);
    }
    this.lastFrame = now;
    this.frame = requestAnimationFrame(this.animate);
  };

  private stop(): void {
    if (this.timer) window.clearTimeout(this.timer);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.timer = this.frame = 0;
    this.lastFrame = NaN;
  }
}
