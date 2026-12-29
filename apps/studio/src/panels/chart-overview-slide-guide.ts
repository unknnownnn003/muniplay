import type { NoteData, PlayOptions } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import type { OverviewModel } from './chart-overview-model.js';
import { slideInstructions, slideRange, slideTickName } from './chart-overview-slide-copy.js';
import type { SlidePlan } from '@muniplay/core';
import { SlidePlot, slidePlaybackMs } from './chart-overview-slide-plot.js';

import { slideMediaOffset } from './chart-overview-slide-route.js';

type Copy = ReturnType<typeof chartOverviewText>;
const EMPTY_ROUTE = [] as const;

export class OverviewSlideGuide {
  readonly intro = document.createElement('div');
  readonly figure = document.createElement('div');
  readonly edit: HTMLButtonElement;
  plan?: SlidePlan;
  private readonly plot = new SlidePlot(true);
  private readonly conclusion = document.createElement('div');
  private readonly spare = document.createElement('div');
  private readonly nearby = document.createElement('div');
  private readonly steps: HTMLElement[] = [];
  private stepTimes: number[] = [];
  private current = -1;
  private readonly motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private active = false;
  private offset = 0;
  private selected: number;
  private from: number;
  private to: number;
  private ms = 0;
  private frame = 0;
  private timer = 0;
  private lastFrame = NaN;

  constructor(private readonly copy: Copy, private readonly model: OverviewModel, private readonly note: NoteData) {
    this.selected = model.axis.toPosition(note.resTick);
    this.from = note.msec;
    this.to = note.endMsec;
    this.plot.root.setAttribute('role', 'img');
    this.plot.root.setAttribute('aria-label', copy.detailRouteDiagram);
    this.figure.className = 'overview-slide-figure';
    this.figure.append(this.plot.root);
    this.conclusion.setAttribute('aria-live', 'polite');
    this.intro.className = 'overview-slide-intro';
    this.conclusion.className = 'overview-slide-conclusion';
    this.conclusion.textContent = copy.slideLoading;
    this.spare.className = this.nearby.className = 'overview-slide-caption';
    this.intro.append(this.conclusion, this.spare, this.nearby);
    this.edit = document.createElement('button');
    this.edit.type = 'button';
    this.edit.className = 'btn overview-slide-edit-open';
    this.edit.textContent = copy.slideEdit;
    this.edit.setAttribute('aria-haspopup', 'dialog');
    this.edit.hidden = true;
    this.figure.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || !this.plan?.route.length) return;
      const bounds = this.plot.root.getBoundingClientRect();
      this.stop();
      this.paint(this.plot.ms((event.clientY - bounds.top) / Math.max(1, bounds.height) * 100));
      this.resume();
    });
  }

  attach(play: PlayOptions): void {
    this.plot.configure(this.model.chart, play);
    this.active = true;
    this.offset = slideMediaOffset(play);
    document.addEventListener('visibilitychange', this.refreshMotion);
    if (this.motion?.addEventListener) this.motion.addEventListener('change', this.refreshMotion);
    else this.motion?.addListener?.(this.refreshMotion);
    this.draw();
  }

  detach(): void {
    this.active = false;
    this.stop();
    document.removeEventListener('visibilitychange', this.refreshMotion);
    if (this.motion?.removeEventListener) this.motion.removeEventListener('change', this.refreshMotion);
    else this.motion?.removeListener?.(this.refreshMotion);
  }

  setEditing(editing: boolean): void {
    this.active = !editing;
    this.refreshMotion();
  }

  positionOn(note: NoteData): number | undefined { return note === this.note ? this.selected : undefined; }

  select(position: number, moved = false): void {
    if (position === this.selected && !moved) return;
    this.selected = position;
    this.refreshMotion();
  }

  receive(plan?: SlidePlan): void {
    this.plan = plan;
    const wording = slideInstructions(plan?.steps ?? [], this.copy);
    this.conclusion.replaceChildren();
    this.steps.length = 0;
    this.current = -1;
    const short = wording.length > 4;
    this.stepTimes = wording.map(step => step.ms);
    if (wording.length) {
      const list = document.createElement(short ? 'span' : 'div');
      const limit = Math.min(4, wording.length);
      for (let i = 0; i < limit; i++) {
        const item = document.createElement('span');
        item.className = 'overview-slide-step';
        item.textContent = short && i === limit - 1 ? this.copy.slideSteps.replace('{count}', String(wording.length - i)) :
          wording.length > 1 ? `${i + 1}. ${wording[i].text}` : wording[i].text;
        this.steps.push(item);
        list.append(item);
      }
      this.conclusion.append(list);
    } else this.conclusion.textContent = plan?.status === 'impossible' ? this.copy.slideImpossible :
      plan ? this.copy.slideUnavailable : this.copy.slideError;

    const widened = new Set<string>();
    plan?.route.forEach((contact, i) => {
      const spare = plan.spare[i];
      if (!spare || !(spare.left || spare.right)) return;
      const first = contact.points[0];
      if (contact.points.every(point => point.lane === first.lane && point.width === first.width)) {
        widened.add(slideRange(first.lane - spare.left, first.width + spare.left + spare.right));
      } else widened.add('');
    });
    this.conclusion.title = wording.map(step => step.text).join(' → ');
    this.spare.textContent = !widened.size ? '' : widened.size === 1 && !widened.has('') ?
      this.copy.slideSpare.replace('{keys}', [...widened][0]) : this.copy.slideSpareShown;
    if (plan?.tight && plan.route.length) this.spare.textContent += (this.spare.textContent ? ' · ' : '') + this.copy.slideTight;
    const nearby = plan?.verdict?.nearby ?? [];
    const count = new Set(nearby.map(tick => tick.noteId)).size;
    const miss = nearby.find(tick => tick.grade !== 4);
    if (miss) {
      const tick = this.model.chart.judgeTicks[miss.tickIndex];
      const name = this.model.notesById.get(miss.noteId)?.kind;
      const label = name ? this.copy[name] : slideTickName(miss, this.model.chart, this.copy);
      this.nearby.textContent = this.copy.slidePartial.replace('{note}', tick ? label + ' ' + slideRange(tick.lane, tick.width) : label);
      this.nearby.title = nearby.filter(tick => tick.grade !== 4).map(result => {
        const checkpoint = this.model.chart.judgeTicks[result.tickIndex];
        return slideTickName(result, this.model.chart, this.copy) + ' ' + (checkpoint ? slideRange(checkpoint.lane, checkpoint.width) : '');
      }).join(' · ');
    } else {
      this.nearby.title = '';
      this.nearby.textContent = count && plan?.status === 'ready' ? this.copy.slideNearbyGood.replace('{count}', String(count)) : '';
    }
    if (plan?.route.length || plan?.verdict) this.draw();
    this.refreshMotion();
  }

  private draw(): void {
    const route = this.plan?.route ?? [];
    this.from = this.note.msec + this.offset;
    this.to = this.note.endMsec + this.offset;
    for (const contact of route) {
      this.from = Math.min(this.from, contact.points[0].ms);
      this.to = Math.max(this.to, contact.points[contact.points.length - 1].ms);
    }
    for (const result of this.plan?.verdict?.nearby ?? []) {
      this.from = Math.min(this.from, result.ms);
      this.to = Math.max(this.to, result.ms);
    }
    this.plot.setSpan(this.from, this.to);
    this.plot.drawNotes(this.model.chart, this.note, this.offset, this.plan?.verdict);
    this.plot.contacts.replaceChildren();
    route.forEach((contact, i) => {
      const spare = this.plan?.spare[i];
      if (spare && (spare.left || spare.right)) this.plot.band(contact, 'overview-slide-spare', spare.left, spare.right);
    });
    for (const contact of route) this.plot.band(contact, 'overview-slide-band');
    this.plot.showCursor(true);
  }

  private paint(ms: number): void {
    this.ms = Math.max(this.from, Math.min(this.to, ms));
    this.plot.paint(this.ms, this.plan?.route ?? EMPTY_ROUTE);
    let next = -1;
    while (next + 1 < this.stepTimes.length && this.stepTimes[next + 1] <= ms) next++;
    if (this.steps.length && next >= this.steps.length) next = this.steps.length - 1;
    if (next !== this.current) {
      this.steps[this.current]?.classList.remove('is-current');
      this.steps[next]?.classList.add('is-current');
      this.current = next;
    }
  }

  private readonly refreshMotion = (): void => {
    this.stop();
    this.paint(this.model.axis.toMs(this.selected) + this.offset);
    this.resume();
  };

  private resume(): void {
    if (!this.active || !this.plan?.route.length || this.motion?.matches || document.hidden) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.active && !document.hidden) this.frame = requestAnimationFrame(this.animate);
    }, 400);
  }

  private readonly animate = (now: number): void => {
    if (!this.active || document.hidden || this.motion?.matches) { this.frame = 0; return; }
    if (!Number.isNaN(this.lastFrame)) this.paint(slidePlaybackMs(this.ms, now - this.lastFrame, this.from, this.to));
    this.lastFrame = now;
    this.frame = requestAnimationFrame(this.animate);
  };

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.timer = this.frame = 0;
    this.lastFrame = NaN;
  }
}
