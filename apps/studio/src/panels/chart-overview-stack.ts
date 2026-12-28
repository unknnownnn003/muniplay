import type { chartOverviewText } from '../i18n/index.js';
import { createButton, setButtonLabel } from '../ui/primitives.js';
import { isOverviewBody, sameOverviewNote, type OverviewHitStack } from './chart-overview-hit-stack.js';
import type { OverviewMark } from './chart-overview-model.js';
import { airRibbonColor, markColor } from './chart-overview-sprites.js';

type Copy = ReturnType<typeof chartOverviewText>;

interface LaneSpan {
  readonly lane: number;
  readonly width: number;
}

interface StackChoice {
  mark: OverviewMark;
  hitIndex: number;
  kind: OverviewMark['kind'];
  start: LaneSpan;
  end?: LaneSpan;
}

function choiceFor(mark: OverviewMark, hitIndex: number): StackChoice {
  const note = mark.longJudgements?.note;
  const kind = mark.longHead && note ? note.kind : mark.kind;
  const choice: StackChoice = { mark: isOverviewBody(mark) ? { ...mark } : mark, hitIndex, kind, start: note ?? mark };
  if (!note) return choice;
  const end = { lane: note.endLane, width: note.endWidth };
  const airPath = kind === 'AIR_SLIDE' ? note.airSlideNodes : undefined;
  choice.start = airPath?.[0] ?? (kind === 'AIR_HOLD' ? end : note);
  choice.end = airPath?.[airPath.length - 1] ?? end;
  return choice;
}

function lanes(span: LaneSpan): string {
  const first = Math.floor(span.lane) + 1;
  const last = Math.ceil(span.lane + span.width);
  return first === last ? String(first) : `${first}–${last}`;
}

function choiceColor({ mark, kind }: StackChoice): string {
  // Match the ribbon fills when a cap has a different color.
  if (kind === 'SLIDE') return '#409dae';
  if (kind === 'HOLD') return '#ca834b';
  if (kind === 'AIR_SLIDE' || kind === 'AIR_HOLD') return airRibbonColor(mark.color);
  return markColor(mark);
}

export class OverviewStackPicker {
  readonly hint = document.createElement('div');
  readonly element = document.createElement('div');
  private readonly scrollFrame = document.createElement('div');
  private readonly rail = document.createElement('div');
  private readonly counter = document.createElement('span');
  private readonly previous = createButton({ label: '‹', className: 'overview-stack-step', onClick: () => this.onSelect(this.step(-1)) });
  private readonly next = createButton({ label: '›', className: 'overview-stack-step', onClick: () => this.onSelect(this.step(1)) });
  private readonly choices: StackChoice[] = [];
  private readonly buttons: HTMLButtonElement[] = [];
  private hoverCount = 0;
  private selected = 0;

  constructor(private readonly onSelect: (mark: OverviewMark | undefined) => void) {
    this.hint.className = 'overview-detail-stack-hint';
    this.element.className = 'overview-detail-stack';
    this.element.setAttribute('role', 'group');
    this.hint.hidden = this.element.hidden = true;
    this.scrollFrame.className = 'overview-stack-scroll';
    this.rail.className = 'overview-stack-choices';
    this.rail.addEventListener('scroll', this.syncOverflow, { passive: true });
    this.rail.addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.metaKey || event.deltaX || this.rail.scrollWidth <= this.rail.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.rail.clientWidth : 1;
      this.rail.scrollLeft += event.deltaY * unit;
    }, { passive: false });
    const controls = document.createElement('div');
    controls.className = 'overview-stack-controls';
    this.counter.className = 'overview-stack-count';
    this.counter.setAttribute('aria-hidden', 'true');
    controls.append(this.previous, this.counter, this.next);
    this.scrollFrame.append(this.rail);
    this.element.append(this.scrollFrame, controls);
  }

  get first(): OverviewMark | undefined {
    return this.choices[0]?.mark;
  }

  get current(): OverviewMark | undefined {
    return this.choices[this.selected]?.mark;
  }

  get position(): string {
    return this.counter.textContent ?? '';
  }

  showHover(count: number, copy: Copy): boolean {
    count = count > 1 ? count : 0;
    if (this.hoverCount === count) return false;
    this.hoverCount = count;
    this.hint.hidden = count === 0;
    if (count) this.hint.textContent = copy.stackHover.replace('{count}', String(count));
    return true;
  }

  localize(copy: Copy): void {
    if (this.hoverCount) this.hint.textContent = copy.stackHover.replace('{count}', String(this.hoverCount));
    this.element.setAttribute('aria-label', copy.stackNotes);
    this.previous.setAttribute('aria-label', copy.stackPrevious);
    this.previous.title = copy.stackPrevious;
    this.next.setAttribute('aria-label', copy.stackNext);
    this.next.title = copy.stackNext;
    if (!this.buttons.length) return;
    const choices = this.choices;
    const starts = choices.map(choice => lanes(choice.start));
    const labels = choices.map(({ kind, end }, i) => {
      if (!choices.some((other, j) => j !== i && other.kind === kind)) return copy[kind];
      const sharedStart = end && choices.some((other, j) => j !== i && other.kind === kind && starts[j] === starts[i]);
      return `${copy[kind]} ${sharedStart ? `→ ${lanes(end)}` : starts[i]}`;
    });
    const qualified = labels.map((label, i) =>
      labels.some((other, j) => other === label && starts[j] !== starts[i])
        ? label.replace(' → ', ` ${starts[i]} → `) : label);
    const seen = new Map<string, number>();
    for (let i = 0; i < this.buttons.length; i++) {
      const base = qualified[i];
      const ordinal = (seen.get(base) ?? 0) + 1;
      seen.set(base, ordinal);
      const label = qualified.indexOf(base) === qualified.lastIndexOf(base) ? base : `${base} · #${ordinal}`;
      const button = this.buttons[i];
      setButtonLabel(button, label);
      button.setAttribute('aria-label', label);
      button.style.setProperty('--overview-stack-ink', choiceColor(choices[i]));
    }
  }

  pin(hits: OverviewHitStack, copy: Copy, selected = 0): void {
    this.showHover(0, copy);
    const sortSlots = new Map<OverviewMark['kind'], number[]>();
    this.choices.length = hits.count;
    for (let i = 0; i < hits.count; i++) {
      const choice = choiceFor(hits.markAt(i), i);
      this.choices[i] = choice;
      if (!i || !choice.end) continue;
      const slots = sortSlots.get(choice.kind);
      if (slots) slots.push(i);
      else sortSlots.set(choice.kind, [i]);
    }
    for (const slots of sortSlots.values()) {
      if (slots.length < 2) continue;
      const ordered = slots.map(i => this.choices[i]).sort((a, b) => a.end!.lane - b.end!.lane || a.end!.width - b.end!.width);
      for (let i = 0; i < slots.length; i++) this.choices[slots[i]] = ordered[i];
    }
    const count = hits.count > 1 ? hits.count : 0;
    while (this.buttons.length > count) this.buttons.pop()!.remove();
    while (this.buttons.length < count) {
      const i = this.buttons.length;
      const button = createButton({ label: ' ', className: 'overview-stack-choice', onClick: () => this.onSelect(this.select(i)) });
      const swatch = document.createElement('span');
      swatch.className = 'overview-stack-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      button.prepend(swatch);
      this.buttons.push(button);
      this.rail.append(button);
    }
    this.element.hidden = count === 0;
    this.previous.hidden = this.next.hidden = count < 6;
    this.selected = this.choices.findIndex(choice => choice.hitIndex === selected);
    for (let i = 0; i < count; i++) this.buttons[i].setAttribute('aria-pressed', String(i === this.selected));
    this.syncCounter();
    if (count) this.localize(copy);
  }

  clear(copy: Copy): void {
    this.showHover(0, copy);
    if (this.buttons.length) this.rail.replaceChildren();
    this.element.hidden = true;
    this.buttons.length = this.choices.length = this.selected = 0;
    this.syncCounter();
  }

  matches(hits: OverviewHitStack): boolean {
    if (this.choices.length < 2 || this.choices.length !== hits.count) return false;
    for (const { mark, hitIndex } of this.choices) {
      if (!sameOverviewNote(mark, hits.markAt(hitIndex))) return false;
    }
    return true;
  }

  step(step: number): OverviewMark | undefined {
    const count = this.choices.length;
    return count > 1 ? this.select((this.selected + step + count) % count) : undefined;
  }

  select(index: number): OverviewMark | undefined {
    const button = this.buttons[index];
    if (!button || index === this.selected) return;
    this.buttons[this.selected].setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    this.selected = index;
    this.syncCounter();
    this.revealSelection();
    return this.choices[index].mark;
  }

  private syncCounter(): void {
    this.counter.textContent = this.choices.length > 1 ? `${this.selected + 1} / ${this.choices.length}` : '';
  }

  private readonly syncOverflow = (): void => {
    const { scrollLeft, scrollWidth, clientWidth } = this.rail;
    this.scrollFrame.toggleAttribute('data-scroll-start', scrollLeft > 1);
    this.scrollFrame.toggleAttribute('data-scroll-end', scrollLeft + clientWidth < scrollWidth - 1);
  };

  revealSelection(): void {
    if (this.element.hidden) return;
    if (this.selected === 0) {
      this.rail.scrollLeft = 0;
    } else {
      const button = this.buttons[this.selected];
      const left = Math.max(0, button.offsetLeft - 12);
      const right = button.offsetLeft + button.offsetWidth + 12;
      if (left < this.rail.scrollLeft) this.rail.scrollLeft = left;
      else if (right > this.rail.scrollLeft + this.rail.clientWidth) this.rail.scrollLeft = right - this.rail.clientWidth;
    }
    this.syncOverflow();
  }
}
