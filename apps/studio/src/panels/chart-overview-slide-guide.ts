import { JudgeGrade, type NoteData, type PlayOptions, type SlidePlan, type SlidePlanTarget } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import { firstIndex, type OverviewModel } from './chart-overview-model.js';
import { SLIDE_STEP_LIMIT, slideFailureLine, slideHandInstructions, slideInstructions, slideRange } from './chart-overview-slide-copy.js';
import { slideAlternative } from './chart-overview-slide-target.js';
import { SlidePlot, slidePlaybackMs } from './chart-overview-slide-plot.js';

import { slideMediaOffset } from './chart-overview-slide-route.js';

type Copy = ReturnType<typeof chartOverviewText>;
const EMPTY_ROUTE = [] as const;

export class OverviewSlideGuide {
  readonly intro = document.createElement('div');
  readonly figure = document.createElement('div');
  readonly edit: HTMLButtonElement;
  plan?: SlidePlan;
  justicePlan?: SlidePlan;
  target: SlidePlanTarget = JudgeGrade.JUSTICE_HEAVEN;
  private readonly choice = document.createElement('button');
  private readonly holdChoice = document.createElement('button');
  private borrowing = false;
  private readonly localWindow: boolean;
  private wording: ReturnType<typeof slideInstructions> = [];
  private centre = NaN;
  private pinned = false;
  private received = false;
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
    this.localWindow = note.endMsec - note.msec > 4000;
    for (const button of [this.choice, this.holdChoice]) {
      button.type = 'button';
      button.className = 'overview-slide-alternative';
      button.disabled = true;
      button.hidden = true;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        if (this.pinned && !button.disabled) this.choose(button.getAttribute('aria-pressed') === 'true' ? undefined : button);
      });
    }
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
    const alternativeSlot = document.createElement('div');
    alternativeSlot.className = 'overview-slide-alternative-slot';
    alternativeSlot.append(this.choice, this.holdChoice);
    this.intro.append(this.conclusion, this.spare, this.nearby, alternativeSlot);
    this.edit = document.createElement('button');
    this.edit.type = 'button';
    this.edit.className = 'btn overview-slide-edit-open';
    this.edit.textContent = copy.slideEdit;
    this.edit.setAttribute('aria-haspopup', 'dialog');
    this.edit.hidden = true;
    this.figure.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || !this.activePlan()?.route.length) return;
      const bounds = this.plot.root.getBoundingClientRect();
      this.stop();
      this.paint(this.plot.ms((event.clientY - bounds.top) / Math.max(1, bounds.height) * 100));
      this.resume();
    });
  }

  attach(play: PlayOptions): void {
    this.plot.configure(this.model.chart, play, this.model.source);
    this.active = true;
    this.offset = slideMediaOffset(play);
    document.addEventListener('visibilitychange', this.refreshMotion);
    if (this.motion?.addEventListener) this.motion.addEventListener('change', this.refreshMotion);
    else this.motion?.addListener?.(this.refreshMotion);
    this.draw(this.selectionMs());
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

  selectionMs(): number { return this.model.axis.toMs(this.selected) + this.offset; }

  positionOn(note: NoteData): number | undefined { return note === this.note ? this.selected : undefined; }

  select(position: number, moved = false): void {
    if (position === this.selected && !moved) return;
    this.selected = position;
    this.refreshMotion();
  }

  setPinned(pinned: boolean): void {
    this.pinned = pinned;
    this.edit.hidden = !pinned;
    this.choice.disabled = !pinned || !this.justicePlan;
    this.holdChoice.disabled = !pinned || !this.plan?.borrow;
    if (!pinned && (this.borrowing || this.target === JudgeGrade.JUSTICE)) this.choose();
  }

  private choose(button?: HTMLButtonElement): void {
    this.borrowing = button === this.holdChoice;
    this.target = button === this.choice ? JudgeGrade.JUSTICE : JudgeGrade.JUSTICE_HEAVEN;
    this.choice.setAttribute('aria-pressed', String(button === this.choice));
    this.holdChoice.setAttribute('aria-pressed', String(this.borrowing));
    this.present();
    this.refreshMotion();
  }

  get heavenPlan(): SlidePlan | undefined {
    return this.borrowing ? this.plan?.borrow : this.plan;
  }

  private activePlan(): SlidePlan | undefined {
    return this.target === JudgeGrade.JUSTICE ? this.justicePlan : this.heavenPlan;
  }

  receive(plan?: SlidePlan): void {
    this.received = true;
    this.plan = plan;
    this.holdChoice.hidden = !plan?.borrow;
    this.holdChoice.disabled = !this.pinned || !plan?.borrow;
    if (plan?.borrow) {
      this.holdChoice.textContent = plan.borrow.distance === 0 ? this.copy.slideBorrow : this.copy.slideBorrowLess;
      this.holdChoice.title = this.holdChoice.textContent;
    }
    this.choose();
  }

  receiveJustice(plan?: SlidePlan): void {
    const alternative = slideAlternative(this.plan, plan);
    this.justicePlan = alternative;
    this.choice.hidden = !alternative;
    this.choice.disabled = !this.pinned || !alternative;
    if (!alternative || !this.plan) return;
    const wording = slideInstructions(alternative.steps, this.copy);
    const saved = +(this.plan.distance - alternative.distance).toFixed(1);
    const detail = wording.length === 1 ? wording[0].text :
      saved > 0 ? this.copy.slideJusticeLess.replace('{value}', String(saved)) : this.copy.slideJusticeOther;
    this.choice.textContent = this.copy.slideJusticeOffer.replace('{path}', detail);
    this.choice.title = this.choice.textContent;
  }

  private updateSteps(): void {
    if (!this.received) return;
    this.conclusion.replaceChildren();
    this.steps.length = 0;
    this.current = -1;
    const list = document.createElement('div');
    if (this.localWindow) list.className = 'overview-slide-local-steps';
    this.stepTimes = [];
    if (this.borrowing && this.plan?.borrow) {
      const lines = slideHandInstructions(this.plan.borrow, this.note.endMsec + this.offset, this.copy, this.from, this.to);
      this.conclusion.title = lines.join(' · ');
      const parent = this.localWindow ? list : this.conclusion;
      for (const line of lines) {
        const item = document.createElement('div');
        item.textContent = line;
        parent.append(item);
      }
      if (this.localWindow) this.conclusion.append(list);
      return;
    }
    const wording = this.wording;
    if (!wording.length) {
      const plan = this.activePlan();
      this.conclusion.textContent = plan?.status === 'impossible' ? this.copy.slideImpossible :
        plan ? this.copy.slideUnavailable : this.copy.slideError;
      return;
    }
    const first = this.localWindow ? firstIndex(wording, this.from, step => step.toMs) : 0;
    const limit = this.localWindow ? firstIndex(wording, this.to + 1e-6, step => step.ms) : Math.min(SLIDE_STEP_LIMIT, wording.length);
    for (let i = first; i < limit; i++) {
      const step = wording[i];
      const item = document.createElement('span');
      item.className = 'overview-slide-step';
      item.textContent = !this.localWindow && wording.length > SLIDE_STEP_LIMIT && i === limit - 1 ?
        this.copy.slideSteps.replace('{count}', String(wording.length - i)) :
        wording.length > 1 ? `${i + 1}. ${step.text}` : step.text;
      this.steps.push(item);
      this.stepTimes.push(step.ms);
      list.append(item);
    }
    this.conclusion.append(list);
    this.conclusion.title = wording.slice(first, limit).map(step => step.text).join(' → ');
  }

  private present(): void {
    const plan = this.activePlan();
    this.wording = this.borrowing ? [] : slideInstructions(plan?.steps ?? [], this.copy);
    const widened = new Set<string>();
    plan?.route.forEach((contact, i) => {
      const spare = plan.spare[i];
      if (!spare || !(spare.left || spare.right)) return;
      const first = contact.points[0];
      if (contact.points.every(point => point.lane === first.lane && point.width === first.width)) {
        widened.add(slideRange(first.lane - spare.left, first.width + spare.left + spare.right));
      } else widened.add('');
    });
    this.spare.textContent = plan?.fullCover ? this.copy.slideFullCover : !widened.size ? '' : widened.size === 1 && !widened.has('') ?
      this.copy.slideSpare.replace('{keys}', [...widened][0]) : this.copy.slideSpareShown;
    if (plan?.tight && plan.route.length) this.spare.textContent += (this.spare.textContent ? ' · ' : '') + this.copy.slideTight;
    const nearby = plan?.verdict?.nearby ?? [];
    const count = new Set(nearby.map(tick => tick.noteId)).size;
    const misses = [...plan?.verdict?.slide ?? [], ...nearby].filter(tick => tick.grade < this.target);
    const origin = this.note.msec + this.offset;
    const detail = misses.map(result => slideFailureLine(result, this.model.chart, this.note.id, origin, this.copy));
    const headOutside = this.note.lane >= 16 || this.note.lane + this.note.width <= 0;
    const missingHead = headOutside && plan?.status === 'partial' ? this.copy.slidePartial.replace('{note}', this.copy.slideHead) : '';
    this.nearby.textContent = detail[0] ?? (count && plan?.status === 'ready' ?
      (this.target === JudgeGrade.JUSTICE ? this.copy.slideNearbyJustice : this.copy.slideNearbyGood).replace('{count}', String(count)) : missingHead);
    this.nearby.title = detail.join(' · ');
    if (plan?.route.length || plan?.verdict || this.localWindow) this.draw(this.selectionMs());
    else this.updateSteps();
  }

  private draw(ms: number): void {
    const plan = this.activePlan();
    const route = plan?.route ?? EMPTY_ROUTE;
    this.from = this.note.msec + this.offset;
    this.to = this.note.endMsec + this.offset;
    if (this.localWindow) {
      this.centre = Math.round(ms / 50) * 50;
      this.from = this.centre - 1500;
      this.to = this.centre + 1500;
    } else {
      for (const contact of route) {
        this.from = Math.min(this.from, contact.points[0].ms);
        this.to = Math.max(this.to, contact.points[contact.points.length - 1].ms);
      }
      for (const result of plan?.verdict?.nearby ?? []) {
        this.from = Math.min(this.from, result.ms);
        this.to = Math.max(this.to, result.ms);
      }
    }
    this.plot.setSpan(this.from, this.to);
    this.plot.drawNotes(this.model.chart, this.note, this.offset, plan?.verdict);
    this.plot.contacts.replaceChildren();
    route.forEach((contact, i) => {
      const spare = plan?.spare[i];
      if (spare && (spare.left || spare.right)) this.plot.band(contact, 'overview-slide-spare', spare.left, spare.right);
    });
    for (const contact of plan?.hands?.[0] ?? route) this.plot.band(contact, 'overview-slide-band');
    if (plan?.hands) for (const contact of plan.hands[1]) this.plot.band(contact, 'overview-slide-band overview-slide-right');
    this.plot.showCursor(true);
    this.updateSteps();
  }

  private paint(ms: number): void {
    this.ms = Math.max(this.from, Math.min(this.to, ms));
    const plan = this.activePlan();
    this.plot.paint(this.ms, plan?.hands?.[0] ?? plan?.route ?? EMPTY_ROUTE, plan?.hands?.[1]);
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
    const ms = this.selectionMs();
    if (this.localWindow && (!Number.isFinite(this.centre) || Math.abs(ms - this.centre) >= 50)) this.draw(ms);
    this.paint(ms);
    this.resume();
  };

  private resume(): void {
    if (!this.active || !this.activePlan()?.route.length || this.motion?.matches || document.hidden) return;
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
