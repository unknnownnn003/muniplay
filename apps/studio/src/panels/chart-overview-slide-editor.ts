import { buildJudgeRanges, MS_PER_FRAME, type ChartData, type NoteData, type PlayOptions, type SlideContact, type SlideContactPoint,
  JudgeGrade, type SlidePlan, type SlideRoute, type SlideRows, type SlideTickResult, type SlideVerdict, type SlidePlanTarget } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import { createButton, setButtonLabel } from '../ui/primitives.js';
import { gradeInk, GRADES } from './chart-overview-draw.js';
import { slideFailureLine, slideResultPoint, slideGrade, slideMissText, slideRelativeTime } from './chart-overview-slide-copy.js';
import { SlidePlot, slideLaneAtX, slidePlaybackMs, SLIDE_PLOT_HEIGHT, SLIDE_PLOT_WIDTH } from './chart-overview-slide-plot.js';
import {
  drawSlideContact, joinHands, replaceSlideContact, slideClamp, slideDistance, slideEdge, slideMediaOffset, SlideHistory, SlideRevision,
  SLIDE_SAMPLE_MS, snapSlideTime, withHand, type Hand, type Hands, type SlideStrokePoint,
} from './chart-overview-slide-route.js';
import { firstIndex } from './chart-overview-model.js';
import { meetsSlideTarget } from './chart-overview-slide-target.js';
import { SlideTimeScrollbar } from './chart-overview-slide-scrollbar.js';
import { SlideTimeIndex } from './chart-overview-slide-time-index.js';
import type { OverviewSlideService } from './chart-overview-slide-service.js';

type Copy = ReturnType<typeof chartOverviewText>;
type Edit = 'draw' | 'move' | 'left' | 'right' | 'start' | 'end' | 'point';
type State = { chart: ChartData; note: NoteData; plan?: SlidePlan; justicePlan?: SlidePlan; target?: SlidePlanTarget; cursorMs?: number; origin: HTMLElement; onClose: () => void };
type Drag = { id: number; mode: Edit; first: SlideStrokePoint; stroke: SlideStrokePoint[];
  source?: SlideContact; index: number; point: number; x: number; y: number; moved: boolean; painted: boolean; snapPx: number; minLeft: number; maxRight: number; last: SlideStrokePoint };
type PlotHit = { mode: Edit; index: number; point: number };
type Draft = { start: number; history: SlideHistory };
const DRAFT_EMPTY: Hands = [[], []];
let nextHistoryId = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}
const startOf = (contact: SlideContact) => contact.points[0].ms;
const endOf = (contact: SlideContact) => contact.points[contact.points.length - 1].ms;
const historyKey = 'muniplaySlideEditor';
const DRAW_THRESHOLD = 4;
const LONG_WINDOW_MS = 2000;
const ZOOM_AFTER_MS = 6200;
const RESULT_PAGE = 32;
const atPoint = (point: SlideContactPoint) => point.ms;
const contactIndexes = new WeakMap<SlideRoute, SlideTimeIndex<SlideContact>>();
function contactsIn(route: SlideRoute, from: number, to: number, visit: (contact: SlideContact) => void): void {
  let index = contactIndexes.get(route);
  if (!index) { index = new SlideTimeIndex(route, startOf, endOf); contactIndexes.set(route, index); }
  index.visit(from, to, visit);
}
const helperIndexes = new WeakMap<SlideVerdict, SlideTimeIndex<SlideVerdict['helpers'][number]>>();


function editorIcon(path: string): string {
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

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
  private readonly routeLabel = node('span', 'overview-slide-editor-route');
  private readonly timeline = new SlideTimeScrollbar(start => {
    this.cancelDrag();
    this.stop();
    this.setTimeView(start);
  });
  private readonly chartPanel = node('div', 'overview-slide-editor-chart');
  private readonly precise = node('details', 'overview-slide-editor-fold');
  private readonly preciseLabel = node('summary');
  private readonly passed = node('details', 'overview-slide-editor-fold');
  private readonly passedLabel = node('summary');
  private readonly passedList = node('ol', 'overview-slide-editor-results');
  private readonly judgement = node('div', 'overview-slide-editor-judgement');
  private readonly pendingStatus = node('p', 'overview-slide-editor-pending');
  private readonly segmentFields = node('div', 'overview-slide-editor-tools');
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
  private readonly drafts = new WeakMap<ChartData, Map<number, Draft>>();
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
  private previewFrame = 0;
  private pendingPointer?: PointerEvent;
  private sourceInk?: SVGPathElement;
  private failures: SlideTickResult[] = [];
  private successes: SlideTickResult[] = [];
  private target = JudgeGrade.JUSTICE_HEAVEN as SlidePlanTarget;
  private readonly targetTools = node('div', 'overview-slide-hand-switch');
  private readonly targetButtons: readonly [HTMLButtonElement, HTMLButtonElement];
  private keyboard?: SlideStrokePoint;
  private keyboardLane = 7.5;
  private verdict?: SlideVerdict;
  private judging = false;
  private queued?: { hands: Hands; version: number };
  private timer = 0;
  private historyId = 0;
  private backPending = false;
  private frame = 0;
  private lastFrame = NaN;
  private playingRoute: Hands = DRAFT_EMPTY;
  private cursorMs = 0;
  private offset = 0;
  private start = 0;
  private headCentre = 0;
  private readonly releaseTimes: number[] = [];
  private viewFrom = 0;
  private viewTo = 1;
  private zoomed = false;
  private keyboardFocus = false;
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
    this.closeButton = createButton({ className: 'overview-icon overview-close', iconSvg: editorIcon('M4 4l8 8m0-8-8 8'), onClick: () => this.close() });
    this.undoButton = createButton({ className: 'overview-icon', iconSvg: editorIcon('M6 3L3 6l3 3M3 6h6a4 4 0 0 1 0 8H7'), onClick: () => this.historyAction('undo') });
    this.redoButton = createButton({ className: 'overview-icon', iconSvg: editorIcon('M10 3l3 3-3 3m3-3H7a4 4 0 0 0 0 8h2'), onClick: () => this.historyAction('redo') });
    this.resetButton = createButton({ variant: 'ghost', onClick: () => this.commit(this.suggestedHands(), -1, 0, this.suggestedHoldIds()) });
    this.clearButton = createButton({ variant: 'ghost', onClick: () => this.commit(DRAFT_EMPTY) });
    this.deleteButton = createButton({ onClick: () => this.deleteContact() });
    this.playButton = createButton({ label: copy.slidePlay, className: 'overview-slide-editor-play',
      iconSvg: editorIcon('M5 3l7 5-7 5z'), onClick: () => this.frame ? this.stop() : this.play() });
    this.targetButtons = [
      createButton({ label: 'JHV', onClick: () => this.setTarget(JudgeGrade.JUSTICE_HEAVEN) }),
      createButton({ label: 'JUSTICE', onClick: () => this.setTarget(JudgeGrade.JUSTICE) }),
    ];
    this.targetTools.setAttribute('role', 'group');
    this.targetTools.append(...this.targetButtons);
    this.handButtons = [this.handButton(0), this.handButton(1)];
    this.less = createButton({ label: '−', onClick: () => this.setBrush(this.brush - 1) });
    this.more = createButton({ label: '+', onClick: () => this.setBrush(this.brush + 1) });
    const header = node('header', 'overview-slide-editor-header');
    const heading = node('div', 'overview-slide-editor-heading');
    heading.append(this.title, this.routeLabel);
    header.append(heading);
    const controls = node('div', 'overview-slide-editor-controls');
    const brush = node('div', 'overview-slide-editor-tools');
    const hands = node('div', 'overview-slide-hand-switch');
    hands.setAttribute('role', 'group');
    hands.append(...this.handButtons);
    brush.append(hands, this.less, this.widthLabel, this.more);
    const commands = node('div', 'overview-slide-editor-tools');
    commands.append(this.undoButton, this.redoButton, this.playButton, this.closeButton);
    header.append(commands);
    controls.append(brush, this.targetTools);
    const body = node('div', 'overview-slide-editor-body');
    this.chartPanel.append(this.plot.root, this.timeline.element, this.hint);
    this.segmentFields.append(this.segment, this.deleteButton);
    this.segment.classList.add('overview-slide-editor-input');
    for (const field of [this.point, this.lane, this.width, this.time, this.rows]) {
      const wrapper = field === this.rows ? this.rowLabel : node('label');
      field.classList.add('overview-slide-editor-input');
      wrapper.append(node('span'), field);
      this.pointFields.append(wrapper);
    }
    const secondary = node('div', 'overview-slide-editor-secondary overview-slide-editor-tools');
    secondary.append(this.resetButton, this.clearButton);
    this.pendingStatus.setAttribute('role', 'status');
    this.passed.append(this.passedLabel, this.passedList);
    this.passed.addEventListener('toggle', () => {
      if (this.passed.open) this.resultPage(true, 0);
      else this.passedList.replaceChildren();
    });
    const judgementHeading = node('div', 'overview-slide-editor-judgement-heading');
    judgementHeading.append(this.summary, this.pendingStatus);
    this.judgement.append(judgementHeading, this.list, this.passed);
    this.precise.append(this.preciseLabel, this.pointFields);
    this.resultSection.append(this.judgement, this.segmentFields, this.precise, this.distance, this.helper, secondary);
    body.append(this.chartPanel, this.resultSection);
    this.element.append(header, controls, body);
    this.segment.addEventListener('change', () => { this.index = Number(this.segment.value); this.pointIndex = 0; this.selectionChanged(true); });
    this.point.addEventListener('change', () => { this.pointIndex = Number(this.point.value); this.selectionChanged(true); });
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
    this.plot.root.addEventListener('focus', () => {
      if (!this.pointers.size) this.setKeyboardFocus(true);
    });
    this.plot.root.addEventListener('blur', () => this.setKeyboardFocus(false));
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
    this.target = state.justicePlan && state.target === JudgeGrade.JUSTICE ? JudgeGrade.JUSTICE : JudgeGrade.JUSTICE_HEAVEN;
    this.hand = 0;
    this.index = -1;
    this.pointIndex = 0;
    this.offset = slideMediaOffset(play);
    this.start = state.note.msec + this.offset;
    const duration = state.note.endMsec - state.note.msec;
    this.zoomed = duration > ZOOM_AFTER_MS;
    this.firstFailure = !this.zoomed;
    const head = state.chart.judgeTicks.find(tick => tick.noteId === state.note.id && tick.category === 'SLIDE_HEAD');
    const centres = head ? buildJudgeRanges({ ...state.chart, judgeTicks: [head] }, play).centreMs : undefined;
    this.headCentre = centres?.length ? centres[0] + (play.applyOffsetA ? Math.fround(play.offsetA) * MS_PER_FRAME : 0) : this.start;
    this.releaseTimes.length = 0;
    for (const contact of this.activePlan()?.route ?? []) this.releaseTimes.push(endOf(contact));
    this.releaseTimes.sort((a, b) => a - b);
    const pad = Math.min(150, Math.max(38, duration * 0.16));
    this.from = state.note.msec + this.offset - pad;
    this.to = state.note.endMsec + this.offset + pad;
    const drafts = this.drafts.get(state.chart) ?? new Map<number, Draft>();
    this.drafts.set(state.chart, drafts);
    const draft = drafts.get(state.note.id);
    if (draft && (draft.history.canUndo || draft.history.canRedo)) {
      this.history = draft.history;
      this.history.shiftTime(this.start - draft.start);
    } else this.history = new SlideHistory(this.suggestedHands(), this.suggestedHoldIds());
    drafts.set(state.note.id, { start: this.start, history: this.history });
    for (const contact of [...this.history.value[0], ...this.history.value[1], ...state.plan?.route ?? [], ...state.justicePlan?.route ?? []]) {
      this.from = Math.min(this.from, startOf(contact) - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, endOf(contact) + SLIDE_SAMPLE_MS);
    }
    for (const tick of state.plan?.verdict?.nearby ?? []) {
      this.from = Math.min(this.from, tick.ms - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, tick.ms + SLIDE_SAMPLE_MS);
    }
    this.allowRows = joinHands(this.history.value).some(contact => contact.rows !== 3) ||
      !!state.plan?.route.some(contact => contact.rows !== 3) || !!state.justicePlan?.route.some(contact => contact.rows !== 3);
    this.cursorMs = slideClamp(state.cursorMs ?? this.start, this.from, this.to);
    this.keyboardLane = 7.5;
    this.verdict = undefined;
    this.localize();
    this.setKeyboardFocus(false);
    this.precise.open = false;
    this.passed.open = false;
    this.passed.hidden = true;
    this.list.replaceChildren();
    this.passedList.replaceChildren();
    this.failures = [];
    this.successes = [];
    this.summary.textContent = this.copy.slideChecking;
    this.pendingStatus.textContent = '';
    this.helper.textContent = '';
    this.plot.setPending(false);
    this.plot.configure(state.chart, play);
    this.plot.showCursor(true);
    this.setTimeView(this.zoomed ? this.cursorMs : this.from);
    this.selectionChanged();
    this.resultSection.scrollTop = 0;
    if (this.element.showModal) this.element.showModal();
    else this.element.setAttribute('open', '');
    this.plot.observeSize(() => this.updateTimeView(this.viewFrom));
    this.title.focus();
    this.openHistory();
    document.addEventListener('visibilitychange', this.visibility);
    this.requestJudge();
    return true;
  }

  close(pop = true): void {
    const state = this.state;
    if (!state) return;
    this.endDrag();
    this.pointers.clear();
    this.keyboard = undefined;
    this.stop();
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    this.revision.invalidate();
    this.queued = undefined;
    this.state = undefined;
    this.plot.unobserveSize();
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
      [this.resetButton, c.slideReset], [this.clearButton, c.slideClear], [this.deleteButton, c.slideDelete],
      [this.playButton, c.slidePlay], [this.handButtons[0], c.slideLeftHand], [this.handButtons[1], c.slideRightHand],
    ] as const) setButtonLabel(button, label);
    for (const [button, label] of [[this.closeButton, c.close], [this.undoButton, c.slideUndo], [this.redoButton, c.slideRedo]] as const) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    this.preciseLabel.textContent = c.slidePrecise;
    this.timeline.element.setAttribute('aria-label', c.slideTimeline);
    this.plot.root.id = 'overview-slide-editor-plot';
    this.timeline.element.setAttribute('aria-controls', this.plot.root.id);
    this.targetTools.setAttribute('aria-label', c.slideGoal);
    this.updateTargets();
    this.playButton.setAttribute('aria-label', c.slidePlay);
    this.less.setAttribute('aria-label', c.slideLess);
    this.more.setAttribute('aria-label', c.slideMore);
    for (const [field, label] of [[this.segment, c.slideContact], [this.point, c.slideControlPoint], [this.lane, c.slideFirstKey],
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

  private selectionChanged(locate = false): void {
    const route = this.history.value[this.hand];
    const contact = this.selected();
    const selected = contact?.points[this.pointIndex];
    this.handButtons[0].setAttribute('aria-pressed', String(this.hand === 0));
    this.handButtons[1].setAttribute('aria-pressed', String(this.hand === 1));
    this.segment.replaceChildren(new Option(this.copy.slideContact, '-1'));
    route.forEach((item, i) => this.segment.append(new Option(`${i + 1} · ${this.displayTime(startOf(item))}`, String(i))));
    this.segment.value = String(this.index);
    this.deleteButton.disabled = !contact;
    this.precise.hidden = !selected;
    if (!selected) this.precise.open = false;
    this.segmentFields.hidden = !route.length;
    this.rowLabel.hidden = !this.allowRows;
    this.point.replaceChildren();
    contact?.points.forEach((point, i) => this.point.append(new Option(
      `${this.copy.slideControlPoint} ${i + 1} · ${this.displayTime(point.ms)}`, String(i))));
    this.point.value = String(this.pointIndex);
    if (selected) {
      this.lane.value = String(Math.round(selected.lane * 100) / 100 + 1);
      this.width.value = String(Math.round(selected.width * 100) / 100);
      this.time.value = ((selected.ms - this.start) / 1000).toFixed(3);
      this.rows.value = String(contact?.rows ?? 3);
      if (locate) this.locate(selected.ms);
    }
    this.undoButton.disabled = !this.history.canUndo;
    this.redoButton.disabled = !this.history.canRedo;
    const [left, right] = this.suggestedHands();
    this.resetButton.disabled = !left.length || (this.history.value[0] === left &&
      (right.length ? this.history.value[1] === right : !this.history.value[1].length));
    this.clearButton.disabled = !this.history.value[0].length && !this.history.value[1].length;
    this.draw();
  }

  private editField(field: HTMLInputElement): void {
    const contact = this.selected();
    if (!contact || !field.value || !Number.isFinite(field.valueAsNumber)) { this.selectionChanged(); return; }
    const i = this.pointIndex;
    const point = contact.points[i];
    const value = field.valueAsNumber;
    const updated: SlideContactPoint = field === this.time ? { ...point, ms: this.clampPointTime(contact, i, this.start + value * 1000) } :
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

  private commit(next: Hands, index = -1, point = 0, holdIds = this.history.holdIds): void {
    this.stop();
    this.history.commit(next, holdIds);
    this.index = index;
    this.pointIndex = point;
    this.selectionChanged();
    this.requestJudge();
  }

  private historyAction(action: 'undo' | 'redo'): void {
    this.cancelDrag();
    if (action === 'undo' ? !this.history.canUndo : !this.history.canRedo) return;
    this.stop();
    this.history[action]();
    this.index = -1;
    this.selectionChanged();
    this.requestJudge();
  }

  private suggestedHoldIds(): readonly number[] | null {
    const plan = this.activePlan();
    return plan?.hands ? plan.holdIds ?? [] : null;
  }

  private suggestedHands(): Hands {
    const plan = this.activePlan();
    return plan?.hands ?? [plan?.route ?? [], []];
  }

  private activePlan(): SlidePlan | undefined {
    return this.target === JudgeGrade.JUSTICE ? this.state?.justicePlan : this.state?.plan;
  }

  receiveJustice(note: NoteData, plan?: SlidePlan): void {
    if (this.state?.note !== note) return;
    this.state.justicePlan = plan;
    if (plan?.route.some(contact => contact.rows !== 3)) this.allowRows = true;
    this.updateTargets();
  }

  private updateTargets(): void {
    this.targetTools.hidden = !this.state?.justicePlan;
    this.targetButtons[0].setAttribute('aria-pressed', String(this.target === JudgeGrade.JUSTICE_HEAVEN));
    this.targetButtons[1].setAttribute('aria-pressed', String(this.target === JudgeGrade.JUSTICE));
  }

  private setTarget(target: SlidePlanTarget): void {
    if (this.target === target || !this.state?.justicePlan) return;
    this.cancelDrag();
    this.stop();
    this.target = target;
    this.releaseTimes.length = 0;
    for (const contact of this.activePlan()?.route ?? []) this.releaseTimes.push(endOf(contact));
    this.releaseTimes.sort((a, b) => a - b);
    this.updateTargets();
    this.selectionChanged();
    this.requestJudge();
  }

  private draw(): void {
    const hands = this.history.value;
    this.plot.contacts.replaceChildren();
    this.plot.clearSelection();
    this.sourceInk = undefined;
    const suggested = this.activePlan()?.route;
    const current = hands[1].length ? joinHands(hands) : hands[0];
    const same = !!suggested?.length && current.length === suggested.length &&
      current.every((contact, i) => this.sameContact(contact, suggested[i]));
    this.routeLabel.textContent = same ? this.copy.slideRecommended : this.copy.slideYours;
    if (suggested) contactsIn(suggested, this.viewFrom, this.viewTo,
      contact => { this.plot.band(contact, 'overview-slide-reference'); });
    if (this.verdict?.helpers.length) {
      let helpers = helperIndexes.get(this.verdict);
      if (!helpers) {
        helpers = new SlideTimeIndex(this.verdict.helpers, h => h.fromMs, h => h.toMs);
        helperIndexes.set(this.verdict, helpers);
      }
      helpers.visit(this.viewFrom, this.viewTo, helper => this.plot.band({
        rows: helper.rows, points: [
          { ms: helper.fromMs, lane: helper.lane, width: helper.width, toNext: 'hold' },
          { ms: helper.toMs, lane: helper.lane, width: helper.width, toNext: 'hold' },
        ],
      }, 'overview-slide-helper'));
    }
    const selected = this.selected();
    for (let hand = 0; hand < 2; hand++) {
      contactsIn(hands[hand], this.viewFrom, this.viewTo, contact => {
        const ink = this.plot.band(contact, hand === 0 ? 'overview-slide-band' : 'overview-slide-band overview-slide-right');
        if (hand === this.hand && contact === selected) {
          this.sourceInk = ink;
          if (this.drag?.moved && ink) ink.setAttribute('visibility', 'hidden');
          if (!this.drag?.moved) this.plot.select(contact);
        }
      });
    }
    if (!this.frame) this.plot.paint(this.cursorMs, hands[0], hands[1]);
  }

  private sameContact(a: SlideContact, b: SlideContact): boolean {
    if (a === b) return true;
    if (a.rows !== b.rows || startOf(a) !== startOf(b) || endOf(a) !== endOf(b)) return false;
    const equalAt = (ms: number) =>
      Math.abs(slideEdge(a, ms) - slideEdge(b, ms)) < 1e-6 && Math.abs(slideEdge(a, ms, true) - slideEdge(b, ms, true)) < 1e-6;
    let previous = startOf(a);
    let i = 0;
    let j = 0;
    while (i < a.points.length && j < b.points.length) {
      const next = Math.min(a.points[i].ms, b.points[j].ms);
      if (!equalAt(next) || !equalAt((previous + next) / 2)) return false;
      if (a.points[i].ms === next) i++;
      if (b.points[j].ms === next) j++;
      previous = next;
    }
    return true;
  }


  private readonly down = (event: PointerEvent): void => {
    if (!this.state || event.button !== 0) return;
    event.preventDefault();
    this.pointers.add(event.pointerId);
    this.plot.root.focus();
    this.setKeyboardFocus(false);
    this.plot.root.setPointerCapture?.(event.pointerId);
    if (this.pointers.size > 1) { this.cancelDrag(false); return; }
    this.stop();
    this.keyboard = undefined;
    const first = this.pointer(event);
    const hit = this.hit(first);
    const source = this.history.value[this.hand][hit.index];
    this.drag = { id: event.pointerId, first, source, index: hit.index, point: hit.point, mode: hit.mode, stroke: [first],
      x: event.clientX, y: event.clientY, moved: false, painted: false, snapPx: event.pointerType === 'touch' ? 22 : 14, last: first,
      minLeft: source ? Math.min(...source.points.map(point => point.lane)) : 0,
      maxRight: source ? Math.max(...source.points.map(point => point.lane + point.width)) : 16 };
    this.index = hit.index;
    this.pointIndex = hit.point;
    this.selectionChanged();
    this.seek(hit.mode === 'draw' ? this.snapContactTime(first.ms, false, this.drag.snapPx) ?? first.ms : first.ms);
  };

  private readonly move = (event: PointerEvent): void => {
    if (!this.drag || this.drag.id !== event.pointerId || this.pointers.size !== 1) return;
    event.preventDefault();
    if (!this.drag.moved && !this.crossedThreshold(this.drag, event)) return;
    if (!this.drag.moved) this.markPending();
    this.drag.moved = true;
    this.pendingPointer = event;
    this.revision.invalidate();
    if (!this.previewFrame) this.previewFrame = requestAnimationFrame(this.paintDrag);
  };

  private readonly paintDrag = (): void => {
    this.previewFrame = 0;
    const event = this.pendingPointer;
    const drag = this.drag;
    this.pendingPointer = undefined;
    if (!event || !drag) return;
    const point = drag.last = this.pointer(event);
    if (!drag.source) this.recordStroke(drag, point);
    const contact = this.dragContact(drag, point, true);
    if (!drag.painted) {
      this.sourceInk?.setAttribute('visibility', 'hidden');
      this.plot.clearSelection();
      drag.painted = true;
    }
    this.plot.showPreview(contact, this.hand === 1);
    this.cursorMs = point.ms;
    this.plot.paint(point.ms, DRAFT_EMPTY[0]);
    if (this.zoomed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.drag === drag) this.requestJudge(this.replaceDrag(drag, this.dragContact(drag, drag.last, false)));
    }, 180);
  };

  private readonly up = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const moved = drag.moved || this.crossedThreshold(drag, event);
    const position = moved ? this.pointer(event) : drag.first;
    if (!drag.source && moved) this.recordStroke(drag, position);
    this.endDrag();
    if (!moved && drag.source) { this.selectionChanged(); return; }
    const contact = this.dragContact(drag, position, false);
    const next = this.replaceDrag(drag, contact);
    this.commit(next, next[this.hand].indexOf(contact));
  };

  private readonly cancel = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    if (this.drag?.id === event.pointerId) this.cancelDrag(false);
  };

  private endDrag(): void {
    if (this.previewFrame) cancelAnimationFrame(this.previewFrame);
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.previewFrame = 0;
    this.pendingPointer = this.drag = undefined;
    this.plot.showPreview();
  }

  private cancelDrag(clearPointers = true): void {
    if (clearPointers) this.pointers.clear();
    if (!this.drag && !this.keyboard) return;
    const changed = this.drag?.moved;
    this.endDrag();
    this.keyboard = undefined;
    if (this.state) {
      this.setKeyboardFocus(this.keyboardFocus);
      this.selectionChanged();
      if (changed) this.requestJudge();
    }
  }

  private recordStroke(drag: Drag, point: SlideStrokePoint): void {
    const stroke = drag.stroke;
    const time = snapSlideTime(point.ms);
    const first = snapSlideTime(stroke[0].ms);
    const direction = time < first ? -1 : 1;
    while (stroke.length > 1 && direction * (time - snapSlideTime(stroke[stroke.length - 1].ms)) <= 0) stroke.pop();
    // Reversing across the first point starts a new time run.
    if (stroke.length > 1 && direction * (snapSlideTime(stroke[1].ms) - first) <= 0) stroke.length = 1;
    stroke.push(point);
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
    const current = contact.points[i].ms;
    const lo = a ? a.ms + Math.min(SLIDE_SAMPLE_MS, current - a.ms) : this.from;
    const hi = b ? b.ms - Math.min(SLIDE_SAMPLE_MS, b.ms - current) : this.to;
    return hi < lo ? contact.points[i].ms : slideClamp(ms, lo, hi);
  }

  private snapContactTime(ms: number, end: boolean, radius: number): number | undefined {
    const height = this.plot.root.clientHeight || this.plot.root.getBoundingClientRect().height;
    if (!height) return undefined;
    const pixels = (anchor: number) => Math.abs(this.plot.y(ms) - this.plot.y(anchor)) * height / SLIDE_PLOT_HEIGHT;
    if (!end) {
      const plan = this.activePlan();
      return Math.abs(ms - this.headCentre) <= 4 * MS_PER_FRAME || pixels(this.headCentre) <= radius ?
        (plan?.hands?.[plan.headHand ?? 0] ?? plan?.route)?.[0]?.points[0]?.ms ?? this.headCentre : undefined;
    }
    const i = firstIndex(this.releaseTimes, ms, value => value);
    const before = this.releaseTimes[i - 1];
    const after = this.releaseTimes[i];
    const nearest = after === undefined || before !== undefined && ms - before < after - ms ? before : after;
    return nearest !== undefined && pixels(nearest) <= radius ? nearest : undefined;
  }

  private dragContact(drag: Drag, position: SlideStrokePoint, visibleOnly: boolean): SlideContact {
    const source = drag.source;
    if (!source) {
      const start = Math.min(drag.first.ms, position.ms);
      const end = Math.max(drag.first.ms, position.ms);
      return drawSlideContact(drag.stroke, this.brush, 3, {
        startMs: this.snapContactTime(start, false, drag.snapPx),
        endMs: end > start ? this.snapContactTime(end, true, drag.snapPx) : undefined,
      });
    }
    const dx = Math.round(position.lane - drag.first.lane);
    const dt = snapSlideTime(position.ms - drag.first.ms);
    const shift = slideClamp(dx, -drag.minLeft, 16 - drag.maxRight);
    const timeShift = drag.mode === 'move' ? slideClamp(dt, this.from - startOf(source), this.to - endOf(source)) : 0;
    const first = visibleOnly ? Math.min(Math.max(0, source.points.length - 2),
      Math.max(0, firstIndex(source.points, this.viewFrom - timeShift, atPoint) - 2)) : 0;
    const last = visibleOnly ? Math.min(source.points.length,
      Math.max(first + 2, firstIndex(source.points, this.viewTo - timeShift, atPoint) + 2)) : source.points.length;
    const points = source.points.slice(first, last).map((point, j): SlideContactPoint => {
      if (drag.mode === 'move') return { ...point, lane: point.lane + shift, ms: point.ms + timeShift };
      if (drag.mode === 'left') {
        const right = point.lane + point.width;
        const lane = slideClamp(point.lane + dx, Math.max(0, right - 8), right - 1);
        return { ...point, lane, width: right - lane };
      }
      if (drag.mode === 'right') return { ...point, width: slideClamp(point.width + dx, 1, Math.min(8, 16 - point.lane)) };
      const i = first + j;
      if (i !== drag.point) return point;
      const desired = point.ms + position.ms - drag.first.ms;
      const snapped = drag.mode === 'start' || drag.mode === 'end' ?
        this.snapContactTime(desired, drag.mode === 'end', drag.snapPx) : undefined;
      const ms = this.clampPointTime(source, i, snapped ?? (drag.mode === 'point' ? point.ms + dt : snapSlideTime(desired)));
      if (drag.mode === 'point') return { ...point, ms, lane: slideClamp(point.lane + dx, 0, 16 - point.width) };
      return { ...point, ms };
    });
    const contact = { rows: source.rows, points };
    return drag.mode === 'point' ? this.pointMotion(contact, drag.point - first) : contact;
  }

  private replaceDrag(drag: Drag, contact: SlideContact): Hands {
    const base = this.history.value;
    return withHand(base, this.hand, replaceSlideContact(base[this.hand].filter((_, i) => i !== drag.index), contact));
  }

  private markPending(): void {
    this.judgement.setAttribute('aria-busy', 'true');
    this.plot.setPending(!!this.verdict);
    if (this.verdict || this.list.children.length) this.pendingStatus.textContent = this.copy.slideChecking;
    else this.summary.textContent = this.copy.slideChecking;
  }

  private requestJudge(preview?: Hands): void {
    if (!this.state) return;
    const hands = preview ?? this.history.value;
    this.queued = { hands, version: this.revision.invalidate() };
    this.markPending();
    if (!preview) this.distance.textContent = this.distanceText(hands);
    this.flush();
  }

  private flush(): void {
    const state = this.state;
    const next = this.queued;
    if (!state || !next || this.judging) return;
    this.queued = undefined;
    if (!this.revision.current(next.version)) return;
    this.judging = true;
    this.service.judge(state.note.id, joinHands(next.hands), verdict => {
      this.judging = false;
      if (this.state === state && this.revision.current(next.version)) this.showVerdict(verdict);
      this.flush();
    }, this.target, this.history.holdIds !== null, this.history.holdIds ?? undefined);
  }

  private distanceText(hands: Hands): string {
    const distance = Math.round((slideDistance(hands[0]) + slideDistance(hands[1])) * 10) / 10;
    const plan = this.activePlan();
    return plan?.route.length ? this.copy.slideDistance
      .replace('{value}', String(distance)).replace('{plan}', String(+plan.distance.toFixed(1))) :
      this.copy.slideDistanceOnly.replace('{value}', String(distance));
  }

  private showVerdict(verdict?: SlideVerdict): void {
    const state = this.state;
    if (!state) return;
    const empty = verdict?.slide.length === 0;
    if (empty) verdict = undefined;
    this.verdict = verdict;
    this.judgement.removeAttribute('aria-busy');
    this.pendingStatus.textContent = '';
    this.plot.setPending(false);
    this.list.replaceChildren();
    this.passedList.replaceChildren();
    this.failures = [];
    this.successes = [];
    this.passed.hidden = true;
    this.helper.textContent = verdict?.helpers.length ? this.copy.slideHelpers : '';
    if (!verdict) {
      this.summary.textContent = empty ? this.copy.slideNoVerdict : this.copy.slideError;
      const retry = node('li');
      retry.append(createButton({ label: this.copy.slideRetry, onClick: () => this.requestJudge() }));
      this.list.append(retry);
      this.plot.showFailures(state.chart);
      this.draw();
      return;
    }
    const score = (ticks: readonly SlideTickResult[]) => `${ticks.filter(tick => tick.grade === 4).length}/${ticks.length} JHV`;
    this.summary.textContent = verdict.allJhv ? this.copy.slideAllGood :
      meetsSlideTarget(verdict, JudgeGrade.JUSTICE) ? this.copy.slideAllJustice : 'SLIDE ' + score(verdict.slide) + (verdict.nearby.length ? ' · ' + this.copy.slideNearby + ' ' + score(verdict.nearby) : '');
    const results = [...verdict.slide, ...verdict.nearby].sort((a, b) => a.ms - b.ms);
    if (!this.drag && results.length) {
      this.from = Math.min(this.from, results[0].ms - SLIDE_SAMPLE_MS);
      this.to = Math.max(this.to, results[results.length - 1].ms + SLIDE_SAMPLE_MS);
      this.updateTimeView(this.viewFrom);
    }
    for (const result of results) (result.grade === JudgeGrade.JUSTICE_HEAVEN ? this.successes : this.failures).push(result);
    const passed = this.successes.length;
    this.passed.hidden = !passed;
    this.passedLabel.textContent = (verdict.allJhv ? this.copy.slideJudgementCount : this.copy.slideOtherJhv).replace('{count}', String(passed));
    this.resultPage(false, 0);
    if (passed && this.passed.open) this.resultPage(true, 0);
    this.plot.drawNotes(state.chart, state.note, this.offset, verdict);
    this.plot.showFailures(state.chart, verdict);
    if (this.firstFailure && !this.drag) {
      const failed = results.find(result => result.grade !== 4);
      if (failed) this.locate(failed.ms);
      this.firstFailure = false;
    }
    this.draw();
  }

  private resultPage(passed: boolean, page: number): void {
    const state = this.state;
    if (!state) return;
    const results = passed ? this.successes : this.failures;
    const list = passed ? this.passedList : this.list;
    list.replaceChildren();
    if (!results.length) return;
    const first = RESULT_PAGE * page;
    const end = Math.min(results.length, first + RESULT_PAGE);
    for (let i = first; i < end; i++) {
      const result = results[i];
      const item = node('li');
      const button = createButton({ onClick: () => {
        this.stop();
        this.locate(result.ms);
        this.judgement.querySelector('[aria-current]')?.removeAttribute('aria-current');
        button.setAttribute('aria-current', 'true');
      } });
      const name = node('span');
      name.textContent = this.displayTime(result.ms) + ' · ' + slideResultPoint(result, state.chart, state.note.id, this.copy);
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
      list.append(item);
    }
    if (!page && end === results.length) return;
    const nav = node('li', 'overview-slide-result-nav');
    const pageButton = (label: string, delta: number) => createButton({ label, onClick: () => {
      this.resultPage(passed, page + delta);
      const firstRow = list.querySelector('button');
      firstRow?.focus();
    } });
    if (page) nav.append(pageButton(this.copy.slidePreviousResults, -1));
    if (end < results.length) nav.append(pageButton(this.copy.slideNextResults, 1));
    list.append(nav);
  }

  private displayTime(ms: number): string {
    return slideRelativeTime(ms, this.start, this.copy);
  }

  private setKeyboardFocus(active: boolean): void {
    this.keyboardFocus = active;
    this.plot.root.toggleAttribute('data-keyboard', active);
    this.hint.textContent = active ? this.copy.slideKeyHint : this.copy.slideDrawHint;
  }

  private crossedThreshold(drag: Drag, event: PointerEvent): boolean {
    const dx = drag.x - event.clientX;
    const dy = drag.y - event.clientY;
    return dx * dx + dy * dy >= DRAW_THRESHOLD * DRAW_THRESHOLD;
  }

  private updateTimeView(from: number): void {
    this.timeline.element.hidden = !this.zoomed;
    this.chartPanel.classList.toggle('has-time-nav', this.zoomed);
    this.viewFrom = this.zoomed ? slideClamp(from, this.from, this.to - LONG_WINDOW_MS) : this.from;
    this.viewTo = this.zoomed ? this.viewFrom + LONG_WINDOW_MS : this.to;
    if (this.zoomed) this.timeline.update(this.from, this.to, this.viewFrom, LONG_WINDOW_MS,
      this.displayTime(this.viewFrom) + ' – ' + this.displayTime(this.viewTo));
    this.plot.setSpan(this.viewFrom, this.viewTo);
  }

  private setTimeView(from: number): void {
    const state = this.state;
    if (!state) return;
    this.updateTimeView(from);
    this.cursorMs = slideClamp(this.cursorMs, this.viewFrom, this.viewTo);
    this.plot.drawNotes(state.chart, state.note, this.offset, this.verdict ?? this.activePlan()?.verdict);
    this.plot.showFailures(state.chart, this.verdict);
    this.draw();
  }

  private locate(ms: number): void {
    if (this.zoomed && (ms < this.viewFrom || ms > this.viewTo)) this.setTimeView(ms - LONG_WINDOW_MS / 2);
    this.seek(ms);
  }

  private seek(ms: number): void {
    this.cursorMs = slideClamp(ms, this.from, this.to);
    const hands = this.history.value;
    this.plot.paint(this.cursorMs, hands[0], hands[1]);
  }

  private play(): void {
    this.cancelDrag();
    this.playingRoute = this.history.value;
    this.seek(this.viewFrom);
    this.playButton.setAttribute('aria-label', this.copy.slidePause);
    this.playButton.querySelector('path')?.setAttribute('d', 'M5 3v10m6-10v10');
    setButtonLabel(this.playButton, this.copy.slidePause);
    this.frame = requestAnimationFrame(this.animate);
  }

  private readonly animate = (now: number): void => {
    if (!this.state || document.hidden) { this.stop(); return; }
    if (!Number.isNaN(this.lastFrame)) {
      const next = slidePlaybackMs(this.cursorMs, now - this.lastFrame, this.viewFrom, this.viewTo);
      if (next < this.cursorMs) {
        this.stop();
        this.seek(this.viewTo);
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
    this.playingRoute = DRAFT_EMPTY;
    this.playButton.setAttribute('aria-label', this.copy.slidePlay);
    this.playButton.querySelector('path')?.setAttribute('d', 'M5 3l7 5-7 5z');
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
      this.locate(this.cursorMs + (key === 'ArrowUp' ? 1 : -1) * SLIDE_SAMPLE_MS * (event.shiftKey ? 4 : 1));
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
    this.setKeyboardFocus(true);
    const location = this.keyboard ? this.copy.slideDrawing : this.copy.slideLocation;
    this.hint.textContent = location.replace('{key}', String(Math.floor(this.keyboardLane) + 1))
      .replace('{time}', this.displayTime(this.cursorMs));
  };
}
