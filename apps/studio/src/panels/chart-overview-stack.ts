import type { chartOverviewText } from '../i18n/index.js';
import { createButton, setButtonLabel } from '../ui/primitives.js';
import { isOverviewBody, sameOverviewNote, type OverviewHitStack } from './chart-overview-hit-stack.js';
import type { OverviewMark } from './chart-overview-model.js';
import { markColor } from './chart-overview-sprites.js';

type Copy = ReturnType<typeof chartOverviewText>;

function stackKind(mark: OverviewMark): OverviewMark['kind'] {
  return mark.longHead && mark.longJudgements ? mark.longJudgements.note.kind : mark.kind;
}

export class OverviewStackPicker {
  readonly hint = document.createElement('div');
  readonly rail = document.createElement('div');
  private readonly marks: OverviewMark[] = [];
  private readonly buttons: HTMLButtonElement[] = [];
  private hoverCount = 0;
  private selected = 0;

  constructor(private readonly onSelect: (index: number) => void) {
    this.hint.className = 'overview-detail-stack-hint';
    this.rail.className = 'overview-detail-stack';
    this.rail.setAttribute('role', 'group');
    this.hint.hidden = this.rail.hidden = true;
    this.rail.addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.metaKey || event.deltaX || this.rail.scrollWidth <= this.rail.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.rail.clientWidth : 1;
      this.rail.scrollLeft += event.deltaY * unit;
    }, { passive: false });
  }

  get first(): OverviewMark | undefined {
    return this.marks[0];
  }

  get current(): OverviewMark | undefined {
    return this.marks[this.selected];
  }

  get position(): string {
    return this.marks.length > 1 ? `${this.selected + 1} / ${this.marks.length}` : '';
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
    this.rail.setAttribute('aria-label', copy.stackNotes);
    const kinds = this.marks.map(stackKind);
    const labels = this.marks.map((mark, index) => {
      const kind = kinds[index];
      if (kinds.indexOf(kind) === kinds.lastIndexOf(kind)) return copy[kind];
      const first = Math.floor(mark.lane) + 1;
      const last = Math.ceil(mark.lane + mark.width);
      const lanes = first === last ? copy.laneSingle.replace('{lanes}', String(first))
        : copy.laneSpan.replace('{lanes}', `${first}–${last}`);
      return `${copy[kind]} · ${lanes}`;
    });
    for (let i = 0; i < this.buttons.length; i++) {
      const label = labels.indexOf(labels[i]) === labels.lastIndexOf(labels[i]) ? labels[i] : `${labels[i]} · #${i + 1}`;
      const button = this.buttons[i];
      setButtonLabel(button, label);
      button.setAttribute('aria-label', label);
      button.style.setProperty('--overview-stack-ink', markColor(this.marks[i]));
    }
  }

  pin(hits: OverviewHitStack, copy: Copy, selected = 0): void {
    this.showHover(0, copy);
    this.marks.length = hits.count;
    for (let i = 0; i < hits.count; i++) {
      const mark = hits.markAt(i);
      this.marks[i] = isOverviewBody(mark) ? { ...mark } : mark;
    }
    const count = hits.count > 1 ? hits.count : 0;
    while (this.buttons.length > count) this.buttons.pop()!.remove();
    while (this.buttons.length < count) {
      const i = this.buttons.length;
      const button = createButton({ label: ' ', className: 'overview-stack-choice', onClick: () => this.onSelect(i) });
      const swatch = document.createElement('span');
      swatch.className = 'overview-stack-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      button.prepend(swatch);
      this.buttons.push(button);
      this.rail.append(button);
    }
    this.rail.hidden = count === 0;
    this.selected = selected;
    for (let i = 0; i < count; i++) this.buttons[i].setAttribute('aria-pressed', String(i === selected));
    if (count) {
      this.localize(copy);
      this.revealSelection();
    }
  }

  clear(copy: Copy): void {
    this.showHover(0, copy);
    if (this.buttons.length) this.rail.replaceChildren();
    this.rail.hidden = true;
    this.buttons.length = this.marks.length = this.selected = 0;
  }

  matches(hits: OverviewHitStack): boolean {
    if (this.marks.length < 2 || this.marks.length !== hits.count) return false;
    for (let i = 0; i < this.marks.length; i++) {
      if (!sameOverviewNote(this.marks[i], hits.markAt(i))) return false;
    }
    return true;
  }

  step(step: number): OverviewMark | undefined {
    const count = this.marks.length;
    return count > 1 ? this.select((this.selected + step + count) % count) : undefined;
  }

  select(index: number): OverviewMark | undefined {
    const button = this.buttons[index];
    if (!button || index === this.selected) return;
    this.buttons[this.selected].setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    this.selected = index;
    this.revealSelection();
    return this.marks[index];
  }

  private revealSelection(): void {
    if (this.selected === 0) {
      this.rail.scrollLeft = 0;
      return;
    }
    const button = this.buttons[this.selected];
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < this.rail.scrollLeft) this.rail.scrollLeft = left;
    else if (right > this.rail.scrollLeft + this.rail.clientWidth) this.rail.scrollLeft = right - this.rail.clientWidth;
  }
}
