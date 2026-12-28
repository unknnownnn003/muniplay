import { MS_PER_FRAME, SPACE, type NoteData, type PlayOptions, type SlideGuide } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import {
  detailSvg, SLIDE_DIAGRAM_BOTTOM, SLIDE_DIAGRAM_LANE, SLIDE_DIAGRAM_TOP, SLIDE_DIAGRAM_WIDTH, slideDiagramX,
} from './chart-overview-detail-diagram.js';
import { SLIDE_DEMO_SAMPLE_MS, type SlideDemo } from './chart-overview-slide-demo.js';
import type { OverviewMark } from './chart-overview-model.js';
import { describeSlideGuide, type SlideStepMark } from './chart-overview-slide-steps.js';

type Copy = ReturnType<typeof chartOverviewText>;
type LongNote = NonNullable<OverviewMark['longJudgements']>;
const KEY_STATES = ['idle', 'held', 'open', 'counting', 'wait', 'held-wait'];
const PLAY_DELAY = 400;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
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
  private readonly speed = element('span', 'overview-slide-speed');
  private readonly overlay = detailSvg('g', { 'aria-hidden': 'true' });
  private readonly keyboard = detailSvg('svg', {
    class: 'overview-slide-keys', viewBox: `0 0 ${SLIDE_DIAGRAM_WIDTH} 16`, preserveAspectRatio: 'none', 'aria-hidden': 'true',
  });
  private readonly legend = element('div', 'overview-slide-legend');
  private readonly cells: SVGRectElement[] = [];
  private readonly previousStates = new Uint8Array(SPACE.LANE_COUNT);
  private readonly cursorShift: SVGTransform | undefined;
  private readonly handShift: SVGTransform | undefined;
  private readonly hand = detailSvg('rect', { class: 'overview-slide-hand', x: 0, y: -3.4, rx: 2, height: 6.8 });
  private readonly cursor = detailSvg('line', {
    class: 'overview-slide-playhead', x1: slideDiagramX(0), x2: slideDiagramX(SPACE.LANE_COUNT), y1: 0, y2: 0,
  });
  private readonly motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private readonly stepText: HTMLElement[] = [];
  private readonly badges: SVGGElement[] = [];
  private marks: readonly SlideStepMark[] = [];
  private currentStep = -1;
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
    this.intro.append(this.conclusion, element('div', 'overview-slide-tight', copy.slideTight));

    this.cursorShift = attachTranslation(root, this.cursor);
    this.handShift = attachTranslation(root, this.hand);
    for (let i = 0; i < SPACE.LANE_COUNT; i++) {
      const leadingGap = i % 4 === 0 ? 1.1 : 0.65;
      const trailingGap = i % 4 === 3 ? 1.1 : 0.65;
      const key = detailSvg('rect', {
        x: slideDiagramX(i) + leadingGap, y: 1, rx: 1.2, width: SLIDE_DIAGRAM_LANE - leadingGap - trailingGap, height: 14,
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
    this.figure.append(root, this.speed, this.keyboard, this.legend);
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
    const { lines, marks, chain } = describeSlideGuide(guide, this.copy, this.long.idleTicks > 0);
    this.marks = marks;
    this.conclusion.replaceChildren();
    this.conclusion.classList.toggle('overview-slide-chain', !!chain);
    lines.forEach((line, i) => {
      const text = element(chain ? 'span' : 'div', 'overview-slide-step', line);
      this.stepText.push(text);
      if (chain) {
        const link = element('span', 'overview-slide-link');
        if (i) link.append(' → ');
        link.append(text);
        this.conclusion.append(link);
      } else this.conclusion.append(text);
    });
    if (guide.status !== 'ready') return;
    this.demo = demo;
    const end = Math.max(this.chartEnd, guide.hand[guide.hand.length - 1].ms);
    this.firstMs = Math.min(this.chartStart, guide.hand[0].ms);
    this.duration = Math.max(1, end - this.firstMs);
    this.speedFactor = this.duration < 120 ? 0.125 : this.duration < 350 ? 0.25 : this.duration < 1200 ? 0.5 : 1;
    this.speed.textContent = this.speedFactor < 1 ? this.copy.slideSlow.replace('{rate}', String(this.speedFactor)) : '';
    const room = guide.tolerance;
    const tight = !!room && Math.min(room.earlyMs, room.lateMs) < SLIDE_DEMO_SAMPLE_MS;
    this.intro.toggleAttribute('data-tight', tight);
    const label = lines.join(chain ? ' → ' : ' ');
    this.root.setAttribute('aria-label', label);
    this.root.querySelector('title')!.textContent = label;

    const chartScale = (this.chartEnd - this.chartStart) / this.duration;
    this.chartRoute?.setAttribute('transform',
      `translate(0 ${this.yAt(this.chartStart) - SLIDE_DIAGRAM_BOTTOM * chartScale}) scale(1 ${chartScale})`);
    this.drawRoute(guide);
    this.figure.setAttribute('data-ready', '');
    this.paint(this.selectedMs());
    this.resume();
  };

  private drawRoute(guide: SlideGuide): void {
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
    this.overlay.append(this.cursor);
    this.hand.setAttribute('width', String(guide.hand[0].width * SLIDE_DIAGRAM_LANE));
    const badges: Array<{ x: number; y: number }> = [];
    this.marks.forEach(({ atMs: ms, lane: fallbackLane, width }, i) => {
      const y = this.yAt(ms);
      const lane = handLaneAt(guide.hand, ms);
      let low = Number.isNaN(lane) ? fallbackLane : lane;
      let high = low;
      // The moving hand can meet a badge before the playhead reaches its centre.
      const margin = 10 * this.duration / (SLIDE_DIAGRAM_BOTTOM - SLIDE_DIAGRAM_TOP);
      for (const point of guide.hand) {
        if (Math.abs(point.ms - ms) > margin || !point.width) continue;
        low = Math.min(low, point.lane);
        high = Math.max(high, point.lane);
      }
      for (const time of [ms - margin, ms + margin]) {
        const edge = handLaneAt(guide.hand, time);
        if (Number.isNaN(edge)) continue;
        low = Math.min(low, edge);
        high = Math.max(high, edge);
      }
      const left = slideDiagramX(low);
      const right = slideDiagramX(high + width);
      const before = left - 8;
      const after = right + 8;
      const nearLeft = left >= SLIDE_DIAGRAM_WIDTH - right;
      const preferred = nearLeft ? before : after;
      const opposite = preferred === before ? after : before;
      const room = (x: number) => x >= 6 && x <= SLIDE_DIAGRAM_WIDTH - 6 &&
        (this.speedFactor === 1 || y >= 34 || x < SLIDE_DIAGRAM_WIDTH - 65) &&
        badges.every(badge => Math.hypot(badge.x - x, (badge.y - y) * 0.56) >= 12);
      const gutter = nearLeft ? 6 : SLIDE_DIAGRAM_WIDTH - 6;
      const x = [preferred, opposite, before - 12, after + 12, gutter, SLIDE_DIAGRAM_WIDTH - gutter].find(room) ??
        (this.speedFactor < 1 && y < 34 ? 6 : gutter);
      const badge = detailSvg('g', { class: 'overview-slide-number', transform: `translate(${x} ${y})` });
      const ink = detailSvg('g', { class: 'overview-slide-number-ink' });
      const label = detailSvg('text', { y: 3 });
      label.textContent = String(i + 1);
      ink.append(detailSvg('circle', { r: 5.4 }), label);
      badge.append(ink);
      this.overlay.append(badge);
      this.badges.push(badge);
      badges.push({ x, y });
    });
    this.overlay.append(this.hand);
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
    this.highlightStep(ms);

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

  private highlightStep(ms: number): void {
    if (!this.marks.length) return;
    const hand = this.demo!.guide.hand;
    let next = -1;
    if (ms >= hand[0].ms && ms < hand[hand.length - 1].ms) {
      next = 0;
      while (next + 1 < this.marks.length && ms >= this.marks[next + 1].fromMs) next++;
    }
    if (next === this.currentStep) return;
    this.stepText[this.currentStep]?.setAttribute('class', 'overview-slide-step');
    this.badges[this.currentStep]?.setAttribute('class', 'overview-slide-number');
    this.currentStep = next;
    this.stepText[next]?.setAttribute('class', 'overview-slide-step is-current');
    this.badges[next]?.setAttribute('class', 'overview-slide-number is-current');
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
