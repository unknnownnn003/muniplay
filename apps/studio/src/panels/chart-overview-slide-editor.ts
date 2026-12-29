import type { ChartData, NoteData, PlayOptions, SlideContact, SlideContactPoint, SlideRoute, SlideRows, SlideTickResult, SlideVerdict } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import { createButton, setButtonLabel } from '../ui/primitives.js';
import { gradeInk, GRADES } from './chart-overview-draw.js';
import { slideGrade, slideMissText, slideTickName } from './chart-overview-slide-copy.js';
import type { SlidePlan } from './chart-overview-slide-plan-types.js';
import { SlidePlot, slideLaneAtX, slidePlaybackMs, SLIDE_PLOT_HEIGHT, SLIDE_PLOT_WIDTH } from './chart-overview-slide-plot.js';
import {
  drawSlideContact, joinHands, replaceSlideContact, slideClamp, slideDistance, slideEdge, slideMediaOffset, SlideHistory, SlideRevision,
  SLIDE_SAMPLE_MS, snapSlideTime, withHand, type Hand, type Hands, type SlideStrokePoint,
} from './chart-overview-slide-route.js';
import type { OverviewSlideService } from './chart-overview-slide-service.js';

type Copy = ReturnType<typeof chartOverviewText>;
type Edit = 'draw' | 'move' | 'left' | 'right' | 'start' | 'end' | 'point';
type State = { chart: ChartData; note: NoteData; plan?: SlidePlan; origin: HTMLElement; onClose: () => void };
type Drag = { id: number; mode: Edit; first: SlideStrokePoint; stroke: SlideStrokePoint[];
  source?: SlideContact; index: number; point: number };
type PlotHit = { mode: Edit; index: number; point: number };
const DRAFT_EMPTY: Hands = [[], []];
let nextHistoryId = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}
const startOf = (contact: SlideContact) => contact.points[0].ms;
const endOf = (contact: SlideContact) => contact.points[contact.points.length - 1].ms;
const displayTime = (ms: number) => (ms / 1000).toFixed(3) + ' s';
const historyKey = 'muniplaySlideEditor';
const movedPointer = (a: SlideStrokePoint, b: SlideStrokePoint) =>
  Math.abs(a.lane - b.lane) > 0.15 || Math.abs(a.ms - b.ms) >= SLIDE_SAMPLE_MS / 2;

function clearEditorHistory(): void {
  const state = window.history.state;
  if (!state?.[historyKey]) return;
  const { [historyKey]: entry, ...rest } = state;
  const original = { ...entry.before };
  const keys = Object.keys(rest);
  window.history.replaceState(keys.length === Object.keys(original).length &&
    keys.every(key => rest[key] === original[key]) ? entry.before : rest, '');
}

export class OverviewSlideEditor {
  readonly element = node('dialog', 'overview-slide-editor');
  private readonly title = node('h2');
  private readonly plot = new SlidePlot(false);
  private readonly hint = node('p', 'overview-slide-editor-hint');
  private readonly handButtons: readonly [HTMLButtonElement, HTMLButtonElement];
  private readonly closeButton: HTMLButtonElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly playButton: HTMLButtonElement;
  private readonly deleteButton: HTMLButtonElement;
  private readonly less: HTMLButtonElement;
  private readonly more: HTMLButtonElement;
  private readonly widthLabel = node('output');
  private readonly segment = node('select');
  private readonly point = node('select');
  private readonly lane = node('input');
  private readonly width = node('input');
  private readonly time = node('input');
  private readonly rows = node('select');
  private readonly rowLabel = node('label');
  private readonly pointFields = node('div', 'overview-slide-editor-fields');
  private readonly summary = node('p', 'overview-slide-editor-summary');
  private readonly distance = node('p', 'overview-slide-editor-hint');
  private readonly helper = node('p', 'overview-slide-editor-hint');
  private readonly list = node('ol', 'overview-slide-editor-results');
  private readonly resultSection = node('div', 'overview-slide-editor-side');
  private readonly drafts = new WeakMap<ChartData, Map<number, SlideHistory>>();
  private readonly revision = new SlideRevision();
  private readonly pointers = new Set<number>();
  private state?: State;
  private copy: Copy;
  private history = new SlideHistory(DRAFT_EMPTY);
  private hand: Hand = 0;
  private index = -1;
  private pointIndex = 0;
  private brush = 2;
  private drag?: Drag;
  private preview?: Hands;
  private keyboard?: SlideStrokePoint;
  private keyboardLane = 7.5;
  private verdict?: SlideVerdict;
  private judging = false;
  private queued = false;
  private timer = 0;
  private historyId = 0;
  private backPending = false;
  private frame = 0;
  private lastFrame = NaN;
  private playingRoute: Hands = DRAFT_EMPTY;
  private cursorMs = 0;
  private offset = 0;
  private from = 0;
  private to = 1;
  private allowRows = false;
  private firstFailure = true;

  constructor(private readonly service: OverviewSlideService, copy: Copy) {
    this.copy = copy;
    this.title.id = 'overview-slide-editor-title';
    this.title.tabIndex = -1;
    this.element.setAttribute('aria-labelledby', this.title.id);
    this.plot.root.setAttribute('tabindex', '0');
    this.plot.root.setAttribute('role', 'group');
    this.hint.id = 'overview-slide-editor-hint';
    this.hint.setAttribute('aria-live', 'polite');
    this.plot.root.setAttribute('aria-describedby', this.hint.id);
    this.summary.setAttribute('aria-live', 'polite');
    this.summary.setAttribute('aria-atomic', 'true');
    this.closeButton = createButton({ onClick: () => this.close() });
    this.undoButton = createButton({ onClick: () => this.historyAction('undo') });
    this.redoButton = createButton({ onClick: () => this.historyAction('redo') });
    this.resetButton = createButton({ onClick: () => this.commit([this.state?.plan?.route ?? [], []]) });
    this.clearButton = createButton({ onClick: () => this.commit(DRAFT_EMPTY) });
    this.deleteButton = createButton({ onClick: () => this.deleteContact() });
    this.playButton = createButton({ onClick: () => this.frame ? this.stop() : this.play() });
    this.handButtons = [this.handButton(0), this.handButton(1)];
    this.less = createButton({ label: '−', onClick: () => this.setBrush(this.brush - 1) });
    this.more = createButton({ label: '+', onClick: () => this.setBrush(this.brush + 1) });
    const header = node('header', 'overview-slide-editor-header');
    header.append(this.title, this.closeButton);
    const controls = node('div', 'overview-slide-editor-controls');
    const brush = node('div', 'overview-slide-editor-tools');
    const hands = node('div', 'overview-slide-hand-switch');
    hands.setAttribute('role', 'group');
    hands.append(...this.handButtons);
    brush.append(hands, this.less, this.widthLabel, this.more);
    const commands = node('div', 'overview-slide-editor-tools');
    commands.append(this.undoButton, this.redoButton, this.resetButton, this.clearButton, this.playButton);
    controls.append(brush, commands);
    const body = node('div', 'overview-slide-editor-body');
    const chart = node('div', 'overview-slide-editor-chart');
    chart.append(this.plot.root, this.hint);
    const fields = node('div', 'overview-slide-editor-tools');
    fields.append(this.segment, this.deleteButton);
    for (const field of [this.point, this.lane, this.width, this.time, this.rows]) {
      const wrapper = field === this.rows ? this.rowLabel : node('label');
      wrapper.append(node('span'), field);
      this.pointFields.append(wrapper);
    }
    this.resultSection.append(this.summary, this.distance, this.helper, fields, this.pointFields, this.list);
    body.append(chart, this.resultSection);
    this.element.append(header, controls, body);
    this.segment.addEventListener('change', () => { this.index = Number(this.segment.value); this.pointIndex = 0; this.selectionChanged(); });
    this.point.addEventListener('change', () => { this.pointIndex = Number(this.point.value); this.selectionChanged(); });
    this.rows.addEventListener('change', () => {
      const selected = this.selected();
      if (selected) this.replaceSelected({ ...selected, rows: Number(this.rows.value) as SlideRows });
    });
    for (const field of [this.lane, this.width, this.time]) {
      field.type = 'number';
      field.step = field === this.time ? '0.001' : '1';
      field.addEventListener('change', () => this.editField(field));
    }
    this.element.addEventListener('pointerdown', event => {
      if (this.drag && !this.plot.root.contains(event.target as Node)) this.cancelDrag();
    }, true);
    this.plot.root.addEventListener('pointerdown', this.down);
    this.plot.root.addEventListener('pointermove', this.move);
    this.plot.root.addEventListener('pointerup', this.up);
    this.plot.root.addEventListener('pointercancel', this.cancel);
    this.plot.root.addEventListener('lostpointercapture', this.cancel);
    this.element.addEventListener('keydown', this.key);
    this.element.addEventListener('cancel', (event) => { event.stopPropagation(); event.preventDefault(); this.escape(); });
    this.element.addEventListener('click', (event) => { if (event.target === this.element) this.close(); });
  }

  open(state: State, play: PlayOptions, copy: Copy): boolean {
    if (this.state || this.backPending) return false;
    this.state = state;
    this.copy = copy;
    this.hand = 0;
    this.index = -1;
    this.pointIndex = 0;
    this.firstFailure = true;
    this.offset = slideMediaOffset(play);
    const duration = state.note.endMsec - state.note.msec;
    const pad = Math.min(150, Math.max(38, duration * 0.16));
    this.from = state.note.msec + this.offset - pad;
    this.to = state.note.endMsec + this.offset + pad;
    const drafts = this.drafts.get(state.chart) ?? new Map<number, SlideHistory>();
    this.drafts.set(state.chart, drafts);
    this.history = drafts.get(state.note.id) ?? new SlideHistory([state.plan?.route ?? [], []]);
    drafts.set(state.note.id, this.history);
    for (const contact of [...this.history.value[0], ...this.history.value[1], ...state.plan?.route ?? []]) {
      this.from = Math.min(this.from, startOf(contact) - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, endOf(contact) + SLIDE_SAMPLE_MS);
    }
    for (const tick of state.plan?.verdict?.nearby ?? []) {
      this.from = Math.min(this.from, tick.ms - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, tick.ms + SLIDE_SAMPLE_MS);
    }
    this.allowRows = joinHands(this.history.value).some(contact => contact.rows !== 3) ||
      !!state.plan?.route.some(contact => contact.rows !== 3);
    this.cursorMs = state.note.msec + this.offset;
    this.keyboardLane = 7.5;
    this.verdict = undefined;
    this.localize();
    this.plot.setSpan(this.from, this.to);
    this.plot.drawNotes(state.chart, state.note, this.offset, state.plan?.verdict);
    this.plot.showCursor(true);
    this.draw();
    this.selectionChanged();
    this.list.replaceChildren();
    this.resultSection.scrollTop = 0;
    if (this.element.showModal) this.element.showModal();
    else this.element.setAttribute('open', '');
    this.title.focus();
    this.openHistory();
    document.addEventListener('visibilitychange', this.visibility);
    this.requestJudge(false);
    return true;
  }

  close(pop = true): void {
    const state = this.state;
    if (!state) return;
    this.cancelDrag();
    this.stop();
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    this.revision.invalidate();
    this.queued = false;
    this.state = undefined;
    document.removeEventListener('visibilitychange', this.visibility);
    if (this.element.close) this.element.close();
    else this.element.removeAttribute('open');
    if (state.origin.isConnected) state.origin.focus();
    state.onClose();
    const ownsEntry = this.historyId && window.history.state?.[historyKey]?.id === this.historyId;
    this.historyId = 0;
    if (pop && ownsEntry) {
      clearEditorHistory();
      this.backPending = true;
      window.history.back();
    } else window.removeEventListener('popstate', this.onBack);
  }

  private openHistory(): void {
    const before = window.history.state;
    const id = ++nextHistoryId;
    try {
      window.history.pushState({ ...before, [historyKey]: { id, before } }, '');
      this.historyId = id;
      window.addEventListener('popstate', clearEditorHistory);
      window.addEventListener('popstate', this.onBack, { once: true });
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  }

  private readonly onBack = (): void => {
    this.backPending = false;
    this.close(false);
  };

  private localize(): void {
    const c = this.copy;
    this.title.textContent = c.slideEdit;
    this.hint.textContent = c.slideDrawHint;
    this.plot.root.setAttribute('aria-label', c.detailRouteDiagram);
    for (const [button, label] of [
      [this.closeButton, c.close], [this.undoButton, c.slideUndo], [this.redoButton, c.slideRedo],
      [this.resetButton, c.slideReset], [this.clearButton, c.slideClear], [this.deleteButton, c.slideDelete],
      [this.playButton, c.slidePlay], [this.handButtons[0], c.slideLeftHand], [this.handButtons[1], c.slideRightHand],
    ] as const) setButtonLabel(button, label);
    this.less.setAttribute('aria-label', c.slideLess);
    this.more.setAttribute('aria-label', c.slideMore);
    for (const [field, label] of [[this.segment, c.slideContact], [this.point, c.slidePoint], [this.lane, c.slideFirstKey],
      [this.width, c.slideWidthLabel], [this.time, c.slideTime], [this.rows, c.slideRows]] as const) {
      field.setAttribute('aria-label', label);
      field.title = label;
      const caption = field.previousElementSibling;
      if (caption) caption.textContent = label;
    }
    this.rows.replaceChildren();
    for (const [value, label] of [[3, c.slideBoth], [2, c.slideUpper], [1, c.slideLower]] as const) {
      this.rows.append(new Option(label, String(value)));
    }
    this.setBrush(this.brush);
  }

  private handButton(hand: Hand): HTMLButtonElement {
    return createButton({ onClick: () => {
      this.cancelDrag();
      this.hand = hand;
      this.index = -1;
      this.selectionChanged();
      this.draw();
    } });
  }

  private setBrush(width: number): void {
    this.brush = slideClamp(width, 1, 8);
    this.widthLabel.textContent = this.copy.slideBrush.replace('{width}', String(this.brush));
    this.less.disabled = this.brush === 1;
    this.more.disabled = this.brush === 8;
  }

  private selected(): SlideContact | undefined { return this.history.value[this.hand][this.index]; }

  private selectionChanged(): void {
    const route = this.history.value[this.hand];
    const contact = this.selected();
    const selected = contact?.points[this.pointIndex];
    this.handButtons[0].setAttribute('aria-pressed', String(this.hand === 0));
    this.handButtons[1].setAttribute('aria-pressed', String(this.hand === 1));
    this.segment.replaceChildren(new Option(this.copy.slideContact, '-1'));
    route.forEach((item, i) => this.segment.append(new Option(`${i + 1} · ${displayTime(startOf(item))}`, String(i))));
    this.segment.value = String(this.index);
    this.deleteButton.disabled = !contact;
    this.pointFields.hidden = !selected;
    this.rowLabel.hidden = !this.allowRows;
    this.point.replaceChildren();
    contact?.points.forEach((point, i) => this.point.append(new Option(
      `${this.copy.slidePoint} ${i + 1} · ${displayTime(point.ms)}`, String(i))));
    this.point.value = String(this.pointIndex);
    if (selected) {
      this.lane.value = String(Math.round(selected.lane * 100) / 100 + 1);
      this.width.value = String(Math.round(selected.width * 100) / 100);
      this.time.value = (selected.ms / 1000).toFixed(3);
      this.rows.value = String(contact?.rows ?? 3);
      this.seek(selected.ms);
    }
    this.undoButton.disabled = !this.history.canUndo;
    this.redoButton.disabled = !this.history.canRedo;
    const suggested = this.state?.plan?.route;
    this.resetButton.disabled = !suggested?.length || (this.history.value[0] === suggested && !this.history.value[1].length);
    this.clearButton.disabled = !this.history.value[0].length && !this.history.value[1].length;
    this.draw();
  }

  private editField(field: HTMLInputElement): void {
    const contact = this.selected();
    if (!contact || !field.value || !Number.isFinite(field.valueAsNumber)) { this.selectionChanged(); return; }
    const i = this.pointIndex;
    const point = contact.points[i];
    const value = field.valueAsNumber;
    const updated: SlideContactPoint = field === this.time ? { ...point, ms: this.clampPointTime(contact, i, value * 1000) } :
      field === this.lane ? { ...point, lane: slideClamp(Math.round(value) - 1, 0, 16 - point.width) } :
      { ...point, width: slideClamp(Math.round(value), 1, Math.min(8, 16 - point.lane)) };
    const revised = { ...contact, points: contact.points.map((p, index) => index === i ? updated : p) };
    this.replaceSelected(field === this.time ? revised : this.pointMotion(revised, i), i);
  }

  private pointMotion(contact: SlideContact, pointIndex: number): SlideContact {
    return { ...contact, points: contact.points.map((point, i) => {
      const next = contact.points[i + 1];
      if (!next || (i !== pointIndex && i !== pointIndex - 1)) return point;
      return { ...point, toNext: point.lane === next.lane && point.width === next.width ? 'hold' : 'slide' };
    }) };
  }

  private replaceSelected(contact: SlideContact, point = 0): void {
    const route = replaceSlideContact(this.history.value[this.hand].filter((_, i) => i !== this.index), contact);
    this.commit(withHand(this.history.value, this.hand, route), route.indexOf(contact), point);
  }

  private deleteContact(): void {
    if (!this.selected()) return;
    this.commit(withHand(this.history.value, this.hand, this.history.value[this.hand].filter((_, i) => i !== this.index)));
  }

  private commit(next: Hands, index = -1, point = 0): void {
    this.preview = undefined;
    this.stop();
    this.history.commit(next);
    this.index = index;
    this.pointIndex = point;
    this.selectionChanged();
    this.requestJudge(false);
  }

  private historyAction(action: 'undo' | 'redo'): void {
    this.cancelDrag();
    if (action === 'undo' ? !this.history.canUndo : !this.history.canRedo) return;
    this.history[action]();
    this.index = -1;
    this.selectionChanged();
    this.requestJudge(false);
  }

  private draw(): void {
    const hands = this.preview ?? this.history.value;
    this.plot.contacts.replaceChildren();
    for (const contact of this.state?.plan?.route ?? []) this.plot.band(contact, 'overview-slide-reference');
    for (const helper of this.verdict?.helpers ?? []) this.plot.band({
      rows: helper.rows, points: [
        { ms: helper.fromMs, lane: helper.lane, width: helper.width, toNext: 'hold' },
        { ms: helper.toMs, lane: helper.lane, width: helper.width, toNext: 'hold' },
      ],
    }, 'overview-slide-helper');
    hands.forEach((route, hand) => route.forEach((contact, i) => {
      this.plot.band(contact, hand === 0 ? 'overview-slide-band' : 'overview-slide-band overview-slide-right');
      if (hand === this.hand && (this.drag ? contact === this.previewContact : i === this.index)) this.plot.select(contact);
    }));
    if (!this.frame) this.plot.paint(this.cursorMs, hands[0], hands[1]);
  }

  private previewContact?: SlideContact;

  private readonly down = (event: PointerEvent): void => {
    if (!this.state || event.button !== 0) return;
    event.preventDefault();
    this.plot.root.focus();
    this.pointers.add(event.pointerId);
    this.plot.root.setPointerCapture?.(event.pointerId);
    if (this.pointers.size > 1) { this.cancelDrag(false); return; }
    this.stop();
    this.keyboard = undefined;
    const first = this.pointer(event);
    const hit = this.hit(first);
    const source = this.history.value[this.hand][hit.index];
    this.drag = { id: event.pointerId, first, source, index: hit.index, point: hit.point, mode: hit.mode, stroke: [first] };
    this.index = hit.index;
    this.pointIndex = hit.point;
    this.selectionChanged();
    this.seek(first.ms);
  };

  private readonly move = (event: PointerEvent): void => {
    if (!this.drag || this.drag.id !== event.pointerId || this.pointers.size !== 1) return;
    event.preventDefault();
    const point = this.pointer(event);
    if (!this.preview && !movedPointer(this.drag.first, point)) return;
    this.updateDrag(point);
    this.seek(point.ms);
    this.requestJudge(true);
  };

  private readonly up = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    if (!this.drag || this.drag.id !== event.pointerId) return;
    const point = this.pointer(event);
    if (movedPointer(this.drag.first, point) || !this.drag.source || this.preview) this.updateDrag(point);
    const next = this.preview;
    const contact = this.previewContact;
    this.drag = this.previewContact = undefined;
    if (next && contact) this.commit(next, next[this.hand].indexOf(contact));
    else this.selectionChanged();
  };

  private readonly cancel = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    if (this.drag?.id === event.pointerId) this.cancelDrag(false);
  };

  private cancelDrag(clearPointers = true): void {
    if (clearPointers) this.pointers.clear();
    if (!this.drag && !this.keyboard) return;
    const preview = this.preview;
    this.drag = this.preview = this.previewContact = this.keyboard = undefined;
    if (this.state) {
      this.hint.textContent = this.copy.slideDrawHint;
      this.selectionChanged();
      if (preview) this.requestJudge(false);
    }
  }

  private pointer(event: PointerEvent): SlideStrokePoint {
    const box = this.plot.root.getBoundingClientRect();
    return { lane: slideClamp(slideLaneAtX((event.clientX - box.left) / Math.max(1, box.width) * SLIDE_PLOT_WIDTH), 0, 16),
      ms: this.plot.ms((event.clientY - box.top) / Math.max(1, box.height) * SLIDE_PLOT_HEIGHT) };
  }

  private hit(position: SlideStrokePoint): PlotHit {
    const route = this.history.value[this.hand];
    const rect = this.plot.root.getBoundingClientRect();
    const xPad = 22 * SLIDE_PLOT_WIDTH / Math.max(1, rect.width) / 9.5;
    const yPad = 22 * SLIDE_PLOT_HEIGHT / Math.max(1, rect.height);
    const selected = this.selected();
    if (selected) {
      const { points } = selected;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const goal = i === 0 || i === points.length - 1 ? slideClamp(position.lane, p.lane, p.lane + p.width) : p.lane + p.width / 2;
        const neighbour = Math.min(points[i - 1] ? Math.abs(this.plot.y(p.ms) - this.plot.y(points[i - 1].ms)) : Infinity,
          points[i + 1] ? Math.abs(this.plot.y(p.ms) - this.plot.y(points[i + 1].ms)) : Infinity);
        if (Math.abs(this.plot.y(position.ms) - this.plot.y(p.ms)) <= Math.min(yPad, neighbour / 3) &&
            Math.abs(position.lane - goal) <= Math.min(xPad, p.width)) {
          if (i === 0 || i === points.length - 1) return { mode: i === 0 ? 'start' : 'end', index: this.index, point: i };
          return { mode: 'point', index: this.index, point: i };
        }
      }
      if (position.ms >= startOf(selected) && position.ms <= endOf(selected)) {
        const left = slideEdge(selected, position.ms);
        const right = slideEdge(selected, position.ms, true);
        const edge = Math.min(xPad, (right - left) / 3);
        if (Math.abs(position.lane - left) <= edge) return { mode: 'left', index: this.index, point: 0 };
        if (Math.abs(position.lane - right) <= edge) return { mode: 'right', index: this.index, point: 0 };
      }
    }
    const index = route.findIndex(contact => position.ms >= startOf(contact) && position.ms <= endOf(contact) &&
      position.lane >= slideEdge(contact, position.ms) && position.lane <= slideEdge(contact, position.ms, true));
    return { mode: index < 0 ? 'draw' : 'move', index, point: 0 };
  }

  private clampPointTime(contact: SlideContact, i: number, ms: number): number {
    const a = contact.points[i - 1];
    const b = contact.points[i + 1];
    const lo = a ? a.ms + SLIDE_SAMPLE_MS : this.from;
    const hi = b ? b.ms - SLIDE_SAMPLE_MS : this.to;
    return hi < lo ? contact.points[i].ms : slideClamp(snapSlideTime(ms), lo, hi);
  }

  private updateDrag(position: SlideStrokePoint): void {
    const drag = this.drag;
    if (!drag) return;
    let contact: SlideContact;
    const source = drag.source;
    if (!source) {
      drag.stroke.push(position);
      contact = drawSlideContact(drag.stroke, this.brush);
    } else {
      const dx = Math.round(position.lane - drag.first.lane);
      const dt = snapSlideTime(position.ms - drag.first.ms);
      const maxRight = Math.max(...source.points.map(point => point.lane + point.width));
      const minLeft = Math.min(...source.points.map(point => point.lane));
      const shift = slideClamp(dx, -minLeft, 16 - maxRight);
      const timeShift = slideClamp(dt, this.from - startOf(source), this.to - endOf(source));
      contact = { rows: source.rows, points: source.points.map((point, i) => {
        if (drag.mode === 'move') return { ...point, lane: point.lane + shift, ms: point.ms + timeShift };
        if (drag.mode === 'left') {
          const right = point.lane + point.width;
          const lane = slideClamp(point.lane + dx, Math.max(0, right - 8), right - 1);
          return { ...point, lane, width: right - lane };
        }
        if (drag.mode === 'right') return { ...point, width: slideClamp(point.width + dx, 1, Math.min(8, 16 - point.lane)) };
        if (i !== drag.point) return point;
        const ms = this.clampPointTime(source, i, point.ms + dt);
        if (drag.mode === 'point') return { ...point, ms, lane: slideClamp(point.lane + dx, 0, 16 - point.width) };
        return { ...point, ms };
      }) };
    }
    if (source && drag.mode === 'point') contact = this.pointMotion(contact, drag.point);

    const route = replaceSlideContact(this.history.value[this.hand].filter((_, i) => i !== drag.index), contact);
    this.previewContact = contact;
    this.preview = withHand(this.history.value, this.hand, route);
    this.draw();
  }

  private requestJudge(preview: boolean): void {
    const state = this.state;
    if (!state) return;
    const version = this.revision.invalidate();
    this.queued = true;
    this.list.setAttribute('aria-busy', 'true');
    if (!preview || !this.verdict) this.summary.textContent = this.copy.slideChecking;
    const hands = this.preview ?? this.history.value;
    if (!preview) this.distance.textContent = this.distanceText(hands);
    if (this.judging) return;
    if (preview && this.timer) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    if (preview) this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.flush(this.revision.invalidate());
    }, 80);
    else this.flush(version);
  }

  private flush(version: number): void {
    const state = this.state;
    if (!state || !this.queued) return;
    this.judging = true;
    this.queued = false;
    this.service.judge(state.note.id, joinHands(this.preview ?? this.history.value), verdict => {
      this.judging = false;
      if (this.state === state && this.revision.current(version)) this.showVerdict(verdict);
      if (this.queued && this.state) this.requestJudge(!!this.preview);
    });
  }

  private distanceText(hands: Hands): string {
    const distance = Math.round((slideDistance(hands[0]) + slideDistance(hands[1])) * 10) / 10;
    return this.state?.plan?.route.length ? this.copy.slideDistance
      .replace('{value}', String(distance)).replace('{plan}', String(+this.state.plan.distance.toFixed(1))) :
      this.copy.slideDistanceOnly.replace('{value}', String(distance));
  }

  private showVerdict(verdict?: SlideVerdict): void {
    const state = this.state;
    if (!state) return;
    this.verdict = verdict;
    this.list.removeAttribute('aria-busy');
    this.list.replaceChildren();
    this.helper.textContent = verdict?.helpers.length ? this.copy.slideHelpers : '';
    if (!verdict) {
      this.summary.textContent = this.copy.slideError;
      const retry = node('li');
      retry.append(createButton({ label: this.copy.slideRetry, onClick: () => this.requestJudge(false) }));
      this.list.append(retry);
      this.plot.showFailures(state.chart);
      this.draw();
      return;
    }
    const score = (ticks: readonly SlideTickResult[]) => `${ticks.filter(tick => tick.grade === 4).length}/${ticks.length} JHV`;
    this.summary.textContent = (verdict.allJhv ? this.copy.slideAllGood + ' · ' : '') + 'SLIDE ' + score(verdict.slide) +
      (verdict.nearby.length ? ' · ' + this.copy.slideNearby + ' ' + score(verdict.nearby) : '');
    const results = [...verdict.slide, ...verdict.nearby].sort((a, b) => a.ms - b.ms);
    if (!this.preview && results.length) {
      this.from = Math.min(this.from, results[0].ms - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, results[results.length - 1].ms + SLIDE_SAMPLE_MS);
      this.plot.setSpan(this.from, this.to);
    }
    for (const result of results) {
      const item = node('li');
      const button = createButton({ onClick: () => {
        this.stop();
        this.seek(result.ms);
        this.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
        button.setAttribute('aria-current', 'true');
      } });
      const name = node('span');
      name.textContent = displayTime(result.ms) + ' · ' + slideTickName(result, state.chart, this.copy);
      const grade = node('strong');
      grade.style.color = gradeInk(GRADES[result.grade]);
      grade.textContent = slideGrade(result);
      const reason = slideMissText(result, state.chart, this.copy);
      button.append(name, grade);
      if (reason) {
        const text = node('small');
        text.textContent = reason;
        button.append(text);
        item.dataset.miss = '';
      }
      item.append(button);
      this.list.append(item);
    }
    this.plot.drawNotes(state.chart, state.note, this.offset, verdict);
    this.plot.showFailures(state.chart, verdict);
    if (this.firstFailure && !this.preview) {
      const failed = results.find(result => result.grade !== 4);
      if (failed) this.seek(failed.ms);
      this.firstFailure = false;
    }
    this.draw();
  }

  private seek(ms: number): void {
    this.cursorMs = slideClamp(ms, this.from, this.to);
    const hands = this.preview ?? this.history.value;
    this.plot.paint(this.cursorMs, hands[0], hands[1]);
  }

  private play(): void {
    this.cancelDrag();
    this.playingRoute = this.history.value;
    this.seek(this.from);
    setButtonLabel(this.playButton, this.copy.slidePause);
    this.frame = requestAnimationFrame(this.animate);
  }

  private readonly animate = (now: number): void => {
    if (!this.state || document.hidden) { this.stop(); return; }
    if (!Number.isNaN(this.lastFrame)) {
      const next = slidePlaybackMs(this.cursorMs, now - this.lastFrame, this.from, this.to);
      if (next < this.cursorMs) {
        this.stop();
        this.seek(this.to);
        return;
      }
      this.cursorMs = next;
      this.plot.paint(next, this.playingRoute[0], this.playingRoute[1]);
    }
    this.lastFrame = now;
    this.frame = requestAnimationFrame(this.animate);
  };

  private stop(): void {
    if (!this.frame) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.lastFrame = NaN;
    setButtonLabel(this.playButton, this.copy.slidePlay);
  }

  private readonly visibility = (): void => { if (document.hidden) this.stop(); };

  private escape(): void {
    if (this.drag || this.keyboard) this.cancelDrag();
    else if (this.frame) this.stop();
    else if (this.index !== -1) { this.index = -1; this.selectionChanged(); this.plot.root.focus(); }
    else this.close();
  }

  private readonly key = (event: KeyboardEvent): void => {
    event.stopPropagation();
    const key = event.key;
    if (key === 'Escape') { event.preventDefault(); this.escape(); return; }
    if ((event.ctrlKey || event.metaKey) && (key.toLowerCase() === 'z' || key.toLowerCase() === 'y')) {
      if (event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      this.historyAction(event.shiftKey || key.toLowerCase() === 'y' ? 'redo' : 'undo');
      return;
    }
    if (event.target !== this.plot.root) return;
    if ((key === 'Delete' || key === 'Backspace') && this.selected()) {
      event.preventDefault();
      this.deleteContact();
      return;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault();
      this.stop();
      this.seek(this.cursorMs + (key === 'ArrowUp' ? 1 : -1) * SLIDE_SAMPLE_MS * (event.shiftKey ? 4 : 1));
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault();
      this.keyboardLane = slideClamp(this.keyboardLane + (key === 'ArrowLeft' ? -1 : 1), 0.5, 15.5);
    } else if (key === ' ' || key === 'Enter') {
      event.preventDefault();
      const next = { ms: this.cursorMs, lane: this.keyboardLane };
      if (!this.keyboard) this.keyboard = next;
      else {
        const contact = drawSlideContact([this.keyboard, next], this.brush);
        const route = replaceSlideContact(this.history.value[this.hand], contact);
        this.keyboard = undefined;
        this.commit(withHand(this.history.value, this.hand, route), route.indexOf(contact));
      }
    } else return;
    const location = this.keyboard ? this.copy.slideDrawing : this.copy.slideLocation;
    this.hint.textContent = location.replace('{key}', String(Math.floor(this.keyboardLane) + 1))
      .replace('{time}', displayTime(this.cursorMs));
  };
}
