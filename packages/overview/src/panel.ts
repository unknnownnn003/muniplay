import { findChartColumn, type ChartData, type ChartDiff } from '@muniplay/core';
import { copyCanvasImage, loadCanvasImage, type CanvasSurface } from '@muniplay/renderer';
import { chartOverviewText } from './text.js';
import type { OverviewAssets, OverviewHost, OverviewListener, OverviewPosition, OverviewSelection } from './host.js';
import {
  CHANGE_INK, ComparisonOverlay, comparisonDiff, describeCounts, describeRegion, regionSpan, type ChangePart, type CompareSide, type OverviewComparison,
} from './compare.js';
import { closeModal, createButton, loadImage, sanitizeExportFilename, setButtonLabel, showModal } from './dom.js';
import {
  GRADE_LABELS, GRADES, LAYERS, TICK_HEIGHT, TICK_LEGEND_INK, TICK_LEGEND_TOTAL,
  drawOverview, gradeFill, hitOverview, overviewColumnHeight, overviewGrid, overviewMarkBounds, playheadBounds,
  prioritizeOverviewRibbonBakes, type DrawArea, type Layer, type Layers, type OverviewGrid, type OverviewMarkBounds,
} from './draw.js';
import { overviewDetail } from './detail.js';
import { exportChartOverview, fitOverviewBitmap } from './export.js';
import { OverviewHitStack, sameOverviewNote } from './hit-stack.js';
import { OverviewModel, atMeasureEnd, firstIndex, type OverviewColumn, type OverviewMark } from './model.js';
import { OverviewSlideEditor } from './slide-editor.js';
import { OverviewSlideService } from './slide-service.js';
import { OverviewSprites } from './sprites.js';
import { OverviewStackPicker } from './stack.js';
import { DEFAULT_PALETTE, applyTheme, themePalette } from './theme.js';

export const DEFAULT_OVERVIEW_LAYERS: Layers = { rhythm: true, measures: true, tempo: true, lanes: true, groups: false, density: false, ticks: false, judge: false };
const COMPACT_OVERVIEW = '(max-width: 720px), (orientation: landscape) and (max-height: 500px)';
const EMPTY_GRID: OverviewGrid = { columnsPerRow: 1, rows: 1, rowHeight: 1, bottomInset: 0, rowPadding: 0, width: 1, height: 1 };
const ATLAS_EXPORT_WAIT_MS = 5000;
/** Where the playing column rests while an embed follows the music, and how fast the view glides there. */
const FOLLOW_REST = 0.35;
const FOLLOW_EASE = 0.14;
const DETAIL_GAP = 8;
const DETAIL_MIN_ROOM = 96;
const DETAIL_MIN_HEIGHT = 172;
const DETAIL_SIDE_MARGIN = 12;
type OverviewCopy = ReturnType<typeof chartOverviewText>;
type CopyKey = Exclude<keyof OverviewCopy, 'slideCauses'>;
let nextSettingsHistoryId = 0;

function clearSettingsHistoryState(): void {
  const { muniplayOverviewSettings: entry, ...state } = window.history.state;
  const previous = { ...entry.pageState };
  const keys = Object.keys(state);
  const unchanged = keys.length === Object.keys(previous).length && keys.every((key) => state[key] === previous[key]);
  window.history.replaceState(unchanged ? entry.pageState : state, '');
}

function restoreSettingsHistoryState(event: PopStateEvent): void {
  const entry = event.state?.muniplayOverviewSettings;
  if (entry && entry.id === window.history.state?.muniplayOverviewSettings?.id) clearSettingsHistoryState();
}

function icon(path: string): string {
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

function assetUrl(baseUrl: string, path: string): string {
  const relative = path.replace(/^\/+/, '');
  return baseUrl ? `${baseUrl.replace(/\/+$/, '')}/${relative}` : relative;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

function tickLegendItem(label: HTMLElement, total: boolean): HTMLElement {
  const item = node('span');
  const symbol = node('span', 'overview-tick-symbol');
  const bars = node('span', 'overview-tick-bars');
  symbol.setAttribute('aria-hidden', 'true');
  bars.append(node('i'));
  if (total) bars.append(node('i'), node('i'));
  symbol.append(bars);
  if (total) symbol.append(TICK_LEGEND_TOTAL);
  item.append(symbol, label);
  return item;
}

function waitForExportFrame(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const frame = requestAnimationFrame(finish);
    signal.addEventListener('abort', finish, { once: true });
    function finish() {
      signal.removeEventListener('abort', finish);
      if (signal.aborted) cancelAnimationFrame(frame);
      resolve();
    }
  });
}

function waitForExportAtlas(load: Promise<void>, delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(finish, delay);
    signal.addEventListener('abort', finish, { once: true });
    void load.then(finish, (error) => { cleanup(); reject(error); });
    function cleanup() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', finish);
    }
    function finish() {
      cleanup();
      resolve();
    }
  });
}

export class OverviewPanel {
  /** A modal dialog, or a section that stays in the page. */
  readonly element: HTMLElement;
  private readonly viewport = node('div', 'overview-viewport');
  private readonly canvas = node('canvas', 'overview-canvas');
  private readonly canvasOptions: CanvasRenderingContext2DSettings = { alpha: false };
  private readonly playhead = node('div', 'overview-playhead');
  private readonly crosshair = node('span', 'overview-crosshair');
  private readonly noteOutline = node('span', 'overview-note-outline');
  private readonly detail = node('aside', 'overview-detail');
  private readonly detailType = node('strong');
  private readonly detailRole = node('span', 'overview-detail-role');
  private readonly detailPosition = node('span', 'overview-detail-position');
  private readonly detailBpm = node('span', 'overview-detail-bpm');
  private readonly detailBody = node('div', 'overview-detail-body');
  private readonly detailScrollHint = node('div', 'overview-detail-scroll-hint');
  private readonly detailStatus = node('span', 'overview-detail-status');
  private readonly hitStack = new OverviewHitStack();
  private readonly detailStack = new OverviewStackPicker((mark) => this.switchStack(mark));
  private readonly detailSeek = createButton({ className: 'overview-detail-seek', onClick: () => {
    if (this.pinned) this.seek(this.pinned.resTick);
  } });
  private readonly detailExpand = createButton({ variant: 'ghost', className: 'overview-detail-expand', onClick: () => {
    this.detailExpanded = !this.detailExpanded;
    this.detail.toggleAttribute('data-expanded', this.detailExpanded);
    this.syncDetailExpandCopy();
    this.detailSizeDirty = true;
    this.positionDetail();
  } });
  private readonly detailClose = createButton({ variant: 'ghost', className: 'overview-icon overview-detail-close', iconSvg: icon('M4 4l8 8m0-8-8 8'), onClick: () => {
    this.selectNote(null);
  } });
  private detailExpanded = false;
  private inPositionDetail = false;
  private dockInsetX = 0;
  private dockSide: 'left' | 'right' | null = null;
  private userZoomed = false;
  private touchScrollPassThrough = false;
  private readonly hitColumn = { index: 0 };
  private readonly detailBounds: OverviewMarkBounds = { left: 0, top: 0, right: 0, bottom: 0 };
  private readonly stackAnchorBounds: OverviewMarkBounds = { left: 0, top: 0, right: 0, bottom: 0 };
  private stackAnchor?: OverviewMark;
  private stackPickX = 0;
  private stackPickY = 0;
  private stackPickTouch = false;
  private cycleX = NaN;
  private cycleY = NaN;
  private detailColumn?: OverviewColumn;
  private detailColumnIndex = 0;
  private detailX = NaN;
  private detailY = NaN;
  private detailSide?: 'left' | 'right' | 'above' | 'below';
  private detailWidth = 0;
  private detailHeight = 0;
  private detailHeightLimit = Infinity;
  private detailSizeDirty = true;
  private detailHoldPosition = false;
  private detailFrame = 0;
  private detailCard?: ReturnType<typeof overviewDetail>;
  private readonly slideService = new OverviewSlideService();
  private readonly slideEditor = new OverviewSlideEditor(this.slideService, chartOverviewText('en'));
  private readonly slideHoverColumn = { index: 0 };
  private readonly slideHoverBase = { x: 0, y: 0, width: 0 };
  private detailWindow?: HTMLElement;
  private dockInset = 0;
  private compactDetail = false;
  private readonly tickLegend = node('div', 'overview-tick-legend');
  private readonly tickOnceLabel = node('span');
  private readonly tickTotalLabel = node('span');
  private readonly tickIdleLabel = node('span');
  private readonly legend = node('div', 'overview-judge-legend');
  private readonly legends = node('div', 'overview-legends');
  private readonly compareBar = node('div', 'overview-compare');
  private readonly compareSides = node('div', 'overview-compare-sides');
  private readonly compareButtons: Array<{ side: CompareSide; button: HTMLButtonElement }> = [];
  private readonly compareSummary = node('span', 'overview-compare-summary');
  private readonly compareSteps = node('div', 'overview-compare-steps');
  private readonly comparePlace = node('span', 'overview-compare-place');
  private readonly compareRegion = node('span', 'overview-compare-region');
  private comparison: OverviewComparison | null = null;
  private comparisonData: ChartDiff | null = null;
  private compareSide: CompareSide = 'both';
  private regionIndex = -1;
  private readonly judgeTools = node('div', 'overview-judge-tools');
  private readonly heavenSwatch = node('span');
  private readonly toolbar = node('div', 'overview-toolbar');
  private readonly toolbarContent = node('div', 'overview-toolbar-content');
  private readonly compact = window.matchMedia?.(COMPACT_OVERVIEW);
  private readonly settings = node('dialog', 'overview-settings');
  private readonly settingsTitle = node('h3');
  private readonly settingsBody = node('div', 'overview-settings-body');
  private readonly settingsScrollHint = node('span', 'overview-settings-scroll-hint');
  private readonly settingsButton: HTMLButtonElement;
  private settingsHistoryState: object | null = null;
  private settingsBackPending = false;
  private reopenSettings = false;
  private readonly layoutControls = node('div', 'overview-controls');
  private readonly zoomSetting = node('div', 'overview-select overview-zoom-setting');
  private readonly zoomLabel = node('span');
  private readonly layersTitle = node('h4', 'overview-setting-heading');
  private readonly empty = node('p', 'overview-empty');
  private readonly status = node('span', 'overview-status');
  private readonly jacket = node('img', 'overview-jacket');
  private readonly song = node('span', 'overview-song');
  private readonly difficulty = node('span', 'overview-difficulty');
  private readonly title = node('h2');
  private readonly buttonCopy: Array<{ button: HTMLButtonElement; key: CopyKey; iconOnly: boolean }> = [];
  private readonly layers = { ...DEFAULT_OVERVIEW_LAYERS };
  private readonly layerButtons = {} as Record<Layer, HTMLButtonElement>;
  private readonly sprites = new OverviewSprites();
  private readonly drawArea: DrawArea = {
    left: 0, right: 0, top: 0, bottom: 0, scale: 1, queueSpriteHeights: true,
  };
  private readonly playheadArea = { x: 0, y: 0, width: 0 };
  private spritePack: OverviewAssets | null = null;
  private ribbonAbort: AbortController | null = null;
  private ribbonLoad: Promise<void> | null = null;
  private readonly ribbonAttempts = new Set<string>();
  private atlasLoad: Promise<void> | null = null;
  private atlasAbort: AbortController | null = null;
  private readonly pointers = new Map<number, PointerEvent>();
  private mouseX = NaN;
  private mouseY = 0;
  private readonly releases: Array<() => void> = [];
  private readonly resize = new ResizeObserver((entries) => {
    if (entries.some(({ target }) => target === this.viewport || target === this.element)) this.resizeCanvas();
    if (entries.some(({ target }) => target === this.detail) && !this.detail.hidden && !this.inPositionDetail) {
      this.detailSizeDirty = true;
      this.requestDetailPosition();
    }
    if (this.settings.open) this.syncSettingsScroll();
  });
  private readonly columnLabel = node('span');
  private readonly columnSelect = node('select');
  private readonly skinControl = node('label', 'overview-select overview-skin-select');
  private readonly skinLabel = node('span');
  private readonly skinSelect = node('select');
  private readonly close: HTMLButtonElement;
  private readonly followButton: HTMLButtonElement;
  private readonly exportButton: HTMLButtonElement;
  private readonly fitButton: HTMLButtonElement;
  private readonly fitHeightButton: HTMLButtonElement;
  private readonly heavenButton: HTMLButtonElement;
  private readonly airButton: HTMLButtonElement;
  private readonly fitControls = node('div', 'overview-zoom');
  private readonly zoomControls = node('div', 'overview-zoom');
  private readonly layerControls = node('div', 'overview-layers');
  private model: OverviewModel | null = null;
  private origin: HTMLElement | null = null;
  private pinned: OverviewMark | undefined;
  private inspected: OverviewMark | undefined;
  private width = 0;
  private height = 0;
  private grid = EMPTY_GRID;
  private scale = 1;
  private x = 0;
  private y = 0;
  private measuresPerColumn = 2;
  private columnsOverridden = false;
  private layoutMode: 'height' | 'whole' = 'height';
  private follow = false;
  private palette = DEFAULT_PALETTE;
  private fitOnResize = true;
  private frame = 0;
  private mediaMs = 0;
  private tapX = 0;
  private tapY = 0;
  private moved = false;
  private exportJob: AbortController | null = null;
  private exportFailed = false;
  private inspectedBefore = false;
  private copy = chartOverviewText('en');

  constructor(private readonly host: OverviewHost, private readonly inline = false) {
    this.element = node(inline ? 'section' : 'dialog', 'chart-overview');
    this.element.toggleAttribute('data-inline', inline);
    try { this.inspectedBefore = localStorage.getItem('muniplay.studio.overview-inspected') === '1'; }
    catch { /* Storage can be blocked. */ }
    this.element.dataset.testid = 'chart-overview';
    this.canvas.dataset.testid = 'overview-canvas';
    this.detail.dataset.testid = 'overview-detail';
    this.detail.hidden = true;
    this.detailType.id = 'overview-detail-type';
    this.detailPosition.id = 'overview-detail-position';
    this.detail.setAttribute('aria-labelledby', 'overview-detail-type overview-detail-position');
    const detailHeading = node('div', 'overview-detail-heading');
    const detailLabels = node('div');
    const detailName = node('div', 'overview-detail-name');
    detailName.append(this.detailType, this.detailRole);
    const detailLocation = node('div', 'overview-detail-location');
    detailLocation.append(this.detailPosition, this.detailBpm);
    detailLabels.append(detailName, detailLocation);
    const detailActions = node('div', 'overview-detail-actions');
    detailActions.append(this.detailSeek, this.detailExpand, this.detailClose);
    detailHeading.append(detailLabels, detailActions);
    this.detailScrollHint.hidden = true;
    this.detailScrollHint.setAttribute('aria-hidden', 'true');
    this.detailBody.addEventListener('scroll', this.updateDetailScrollCue, { passive: true });
    this.detail.append(detailHeading, this.detailStack.hint, this.detailStack.element, this.detailBody, this.detailScrollHint);
    this.detailStatus.setAttribute('role', 'status');
    this.zoomControls.dataset.testid = 'overview-control-group';
    this.layerControls.dataset.testid = 'overview-layers';
    this.title.id = 'chart-overview-heading';
    this.element.setAttribute('aria-labelledby', this.title.id);
    this.canvas.tabIndex = 0;
    this.playhead.hidden = true;
    this.playhead.setAttribute('aria-hidden', 'true');
    this.status.setAttribute('role', 'status');
    const heading = node('header', 'overview-heading');
    const identity = node('div', 'overview-identity');
    const labels = node('div', 'overview-heading-labels');
    const songRow = node('div', 'overview-song-row');
    songRow.append(this.song, this.difficulty);
    labels.append(this.title, songRow);
    this.exportButton = this.button('png', () => void this.savePng());
    this.close = this.button('close', () => this.dismiss(), icon('M4 4l8 8m0-8-8 8'));
    this.close.classList.add('overview-icon', 'overview-close');
    this.jacket.alt = '';
    this.jacket.hidden = true;
    this.jacket.addEventListener('load', () => { this.jacket.hidden = false; });
    this.jacket.addEventListener('error', () => {
      if (this.jacket.crossOrigin) {
        const current = this.jacket.getAttribute('src');
        this.jacket.removeAttribute('crossorigin');
        if (current) {
          this.jacket.src = current;
          return;
        }
      }
      this.jacket.hidden = true;
    });
    identity.append(this.jacket, labels);

    const viewActions = node('div', 'overview-view-actions');
    this.fitHeightButton = this.button('fitHeight', () => this.fit('height'));
    this.fitHeightButton.classList.add('overview-fit-height');
    this.fitButton = this.button('fit', () => this.fit(this.isCompact() && this.layoutMode === 'whole' ? 'height' : 'whole'));
    this.fitControls.append(this.fitHeightButton, this.fitButton);
    this.zoomControls.setAttribute('role', 'group');
    this.zoomControls.append(
      this.button('zoomOut', () => this.zoom(1 / 1.35, this.width / 2, this.height / 2), icon('M4 8h8')),
      this.button('zoomIn', () => this.zoom(1.35, this.width / 2, this.height / 2), icon('M4 8h8M8 4v8')),
    );
    this.followButton = this.button('follow', () => {
      this.setFollow(!this.follow);
      this.host.followChanged?.(this.follow, 'button');
    });
    this.followButton.setAttribute('aria-pressed', 'false');
    this.settingsButton = this.button('settings', () => this.openSettings());
    this.settingsButton.classList.add('overview-settings-button');
    this.settingsButton.setAttribute('aria-haspopup', 'dialog');
    this.settingsButton.setAttribute('aria-expanded', 'false');
    this.settings.id = 'overview-display-settings';
    this.settingsButton.setAttribute('aria-controls', this.settings.id);
    viewActions.append(this.zoomControls, this.fitControls, this.followButton, this.settingsButton, this.exportButton);
    heading.append(identity, this.close, viewActions);

    const sheet = node('div', 'overview-settings-sheet');
    const sheetHeader = node('header', 'overview-settings-heading');
    this.settingsTitle.id = 'overview-display-settings-heading';
    this.settingsTitle.tabIndex = -1;
    this.settingsTitle.setAttribute('autofocus', '');
    this.settings.setAttribute('aria-labelledby', this.settingsTitle.id);
    const settingsClose = this.button('closeSettings', () => this.closeSettings(), icon('M4 4l8 8m0-8-8 8'));
    settingsClose.classList.add('overview-icon', 'overview-close');
    sheetHeader.append(this.settingsTitle, this.settingsScrollHint, settingsClose);
    this.settingsScrollHint.hidden = true;
    this.settingsScrollHint.setAttribute('aria-hidden', 'true');
    sheet.append(sheetHeader, this.settingsBody);
    this.settingsBody.addEventListener('scroll', this.syncSettingsScroll, { passive: true });
    this.settings.append(sheet);
    this.settings.addEventListener('click', (event) => {
      if (event.target === this.settings) this.closeSettings();
    });
    this.settings.addEventListener('cancel', (event) => { event.preventDefault(); this.closeSettings(); });

    const columns = node('label', 'overview-select overview-column-select');
    const select = this.columnSelect;
    for (const count of [1, 2, 3, 4, 6, 8, 12, 16]) {
      const option = node('option');
      option.value = option.textContent = String(count);
      select.append(option);
    }
    select.value = String(this.measuresPerColumn);
    select.addEventListener('change', () => {
      this.setColumns(Number(select.value));
      this.host.columnsChanged?.(this.measuresPerColumn);
    });
    columns.append(this.columnLabel, select);

    for (const value of ['flat', 'official']) {
      const option = node('option');
      option.value = value;
      this.skinSelect.append(option);
    }
    this.skinSelect.addEventListener('change', () => {
      if (!this.skinSelect.disabled) this.host.updateSettings({ skin: this.skinSelect.value === 'official' ? 'official' : 'flat' });
    });
    this.skinControl.append(this.skinLabel, this.skinSelect);

    this.zoomLabel.setAttribute('aria-hidden', 'true');
    this.zoomSetting.append(this.zoomLabel);
    this.layoutControls.setAttribute('role', 'group');
    this.layoutControls.append(columns, this.skinControl, this.zoomSetting);

    this.layerControls.setAttribute('role', 'group');
    this.tickLegend.setAttribute('role', 'group');
    this.tickLegend.id = 'overview-tick-legend';
    this.tickLegend.hidden = true;
    this.tickLegend.style.setProperty('--overview-tick-ink', TICK_LEGEND_INK);
    const idleItem = node('span');
    const idleSwatch = node('i', 'overview-idle-swatch');
    idleSwatch.setAttribute('aria-hidden', 'true');
    idleItem.append(idleSwatch, this.tickIdleLabel);
    this.tickLegend.append(tickLegendItem(this.tickOnceLabel, false), tickLegendItem(this.tickTotalLabel, true), idleItem);
    this.legend.setAttribute('role', 'group');
    this.legend.id = 'overview-judge-legend';
    this.judgeTools.id = 'overview-judge-tools';
    this.heavenButton = this.button('heaven', () => this.host.updateSettings({ showHeaven: !this.host.getSettings().showHeaven }));
    this.heavenButton.classList.add('overview-chip');
    this.airButton = this.button('air', () => this.host.updateSettings({ showAir: !this.host.getSettings().showAir }));
    this.airButton.classList.add('overview-chip');
    this.judgeTools.append(this.airButton, this.heavenButton);
    this.judgeTools.hidden = this.legend.hidden = this.legends.hidden = true;
    for (const layer of LAYERS) {
      const button = this.button(layer, () => {
        this.setLayer(layer, !this.layers[layer]);
        this.host.layersChanged?.({ ...this.layers });
      });
      this.layerButtons[layer] = button;
      button.classList.add('overview-chip');
      button.setAttribute('aria-pressed', String(this.layers[layer]));
      if (layer === 'judge') {
        button.classList.add('overview-judge-toggle');
        button.setAttribute('aria-controls', `${this.legend.id} ${this.judgeTools.id}`);
      }
      if (layer === 'ticks') button.setAttribute('aria-controls', this.tickLegend.id);
      this.layerControls.append(button);
    }
    for (let i = GRADES.length - 1; i >= 0; i--) {
      const item = GRADES[i] === 'heaven' ? this.heavenSwatch : node('span');
      const swatch = node('i');
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.backgroundColor = gradeFill(GRADES[i]);
      item.append(swatch, GRADE_LABELS[i]);
      if (item !== this.heavenSwatch) this.legend.append(item);
    }
    const layerSettings = node('div', 'overview-layer-settings');
    this.layerControls.append(this.judgeTools);
    layerSettings.append(this.layersTitle, this.layerControls);
    this.toolbarContent.append(this.layoutControls, layerSettings);
    this.toolbar.append(this.toolbarContent);

    this.crosshair.setAttribute('aria-hidden', 'true');
    this.noteOutline.setAttribute('aria-hidden', 'true');
    this.noteOutline.hidden = true;
    this.viewport.append(this.canvas, this.crosshair, this.playhead, this.noteOutline, this.empty, this.detail, this.detailStatus, this.status);
    this.legends.append(this.legend, this.tickLegend);
    const top = node('div', 'overview-top');
    this.buildCompareBar();
    top.append(heading, this.toolbar, this.compareBar, this.legends);
    this.element.append(top, this.viewport, this.settings, this.slideEditor.element);
    this.element.addEventListener('cancel', (event) => { event.preventDefault(); this.dismiss(); });
    this.element.addEventListener('keydown', this.handleKey);
    this.element.addEventListener('pointerdown', () => this.viewport.removeAttribute('data-keyboard'), true);
    this.canvas.addEventListener('wheel', (event) => {
      if (!this.model) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
      const zoomGesture = event.ctrlKey || event.metaKey;
      const horizontalGesture = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const inlinePassThrough = this.inline && !this.element.hasAttribute('data-fullscreen') && !zoomGesture && !horizontalGesture;
      if (inlinePassThrough) {
        const verticallyZoomed = this.grid.height * this.scale > this.height + 2;
        if (!verticallyZoomed) return;
        const prevY = this.y;
        this.pan(0, -event.deltaY * unit);
        if (this.y !== prevY) {
          this.viewport.removeAttribute('data-keyboard');
          event.preventDefault();
        }
        return;
      }
      this.viewport.removeAttribute('data-keyboard');
      event.preventDefault();
      if (!zoomGesture && (event.deltaX || this.layoutMode === 'height' || event.shiftKey)) {
        this.pan(-(event.deltaX || event.deltaY) * unit, event.deltaX ? -event.deltaY * unit : 0);
        return;
      }
      const { left, top } = this.canvas.getBoundingClientRect();
      this.zoom(Math.exp(Math.max(-1, Math.min(1, -event.deltaY * unit / 420))), event.clientX - left, event.clientY - top);
    }, { passive: false });
    this.canvas.addEventListener('pointerdown', this.pointerDown);
    this.canvas.addEventListener('pointermove', this.pointerMove);
    this.canvas.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse' && !this.pointers.size) this.hoverAt(event);
    });
    this.canvas.addEventListener('pointerup', this.pointerUp);
    this.canvas.addEventListener('pointercancel', this.pointerCancel);
    this.canvas.addEventListener('lostpointercapture', this.pointerCancel);
    this.canvas.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') this.clearHover();
    });
  }

  get isOpen(): boolean {
    return this.element.hasAttribute('open');
  }

  open(origin: HTMLElement | null): void {
    if (this.isOpen) return;
    this.origin = origin;
    this.syncSettingsLayout();
    if (this.inline) this.element.setAttribute('open', '');
    else {
      showModal(this.element as HTMLDialogElement);
      this.close.focus();
    }
    this.layoutMode = 'height';
    this.fitOnResize = true;
    this.userZoomed = false;
    this.mediaMs = this.host.getMediaMs();
    this.updateCopy();
    this.updateLegend();
    this.refreshChart();
    this.resize.observe(this.element);
    this.resize.observe(this.viewport);
    this.resize.observe(this.detail);
    this.resize.observe(this.settingsBody);
    this.resize.observe(this.toolbarContent);
    this.compact?.addEventListener?.('change', this.syncSettingsLayout);
    // The player has no asset-pack event, and a pack can arrive while paused.
    const checkPack = window.setInterval(() => this.syncSpritePack(), 500);
    // Web fonts load on first use, so text already on the canvas may use a fallback.
    const fonts = document.fonts as FontFaceSet | undefined;
    const redraw = () => {
      this.detailSizeDirty = true;
      this.requestDetailPosition();
      this.requestDraw();
    };
    fonts?.addEventListener('loadingdone', redraw);
    this.releases.push(
      () => this.compact?.removeEventListener?.('change', this.syncSettingsLayout),
      () => fonts?.removeEventListener('loadingdone', redraw),
      () => window.clearInterval(checkPack),
      this.host.subscribe(this.listener),
    );
  }

  private readonly listener: OverviewListener = {
    time: (ms) => this.updateTime(ms),
    chart: () => this.refreshChart(),
    options: () => this.syncPlayerOptions(),
    settings: (next, previous) => {
      if (next.skin !== previous.skin) {
        this.cancelExport();
        this.syncSpritePack(true);
      }
      if (next.showHeaven !== previous.showHeaven || next.showAir !== previous.showAir) {
        this.cancelExport();
        this.updateRanges();
        this.updateLegend();
        this.renderDetail();
        this.requestDraw();
      }
    },
    metadata: () => this.updateCopy(),
  };

  dismiss(): void {
    this.slideEditor.close(!this.inline);
    this.closeSettings(!this.inline);
    window.removeEventListener('popstate', restoreSettingsHistoryState);
    if (this.inline) this.element.removeAttribute('open');
    else closeModal(this.element as HTMLDialogElement);
    for (const release of this.releases.splice(0)) release();
    this.resize.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pointers.clear();
    this.viewport.removeAttribute('data-keyboard');
    this.mouseX = NaN;
    this.inspected = undefined;
    this.setPinned(undefined);
    this.hitStack.release();
    this.model = null;
    this.slideService.reset();
    if (this.cancelExport()) this.host.exportCancelled?.(this.copy.exportCancelled);
    this.cancelAtlasLoad();
    this.cancelRibbonLoad();
    this.spritePack = null;
    this.sprites.clear();
    this.renderDetail();
    this.canvas.width = this.canvas.height = 1;
    this.origin?.focus();
    this.origin = null;
  }

  getLayers(): Layers {
    return this.layers;
  }

  setLayer(layer: Layer, on: boolean): void {
    if (this.layers[layer] === on) return;
    this.layers[layer] = on;
    this.layerButtons[layer].setAttribute('aria-pressed', String(on));
    if (layer === 'judge') {
      this.judgeTools.hidden = this.legend.hidden = !on;
      if (on) this.updateRanges();
    }
    this.legends.hidden = !this.layers.judge && !this.layers.ticks;
    if (layer === 'groups') this.renderDetail();
    if (layer === 'ticks') {
      this.tickLegend.hidden = !on;
      this.refreshPinnedStack();
      this.requestViewDraw();
      return;
    }
    this.requestDraw();
  }

  private defaultColumns(): number {
    const h = this.viewport.clientHeight;
    return h > 0 && h < 480 ? 1 : 2;
  }

  private isCompact(): boolean {
    if (this.compact?.matches) return true;
    if (!this.inline) return false;
    const w = this.width || this.element.clientWidth;
    const h = this.height || this.element.clientHeight;
    const coarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    return w > 0 && h > 0 && (w <= 720 || (coarse && w <= 860) || (h <= 500 && w > h));
  }

  private isLandscapeShort(): boolean {
    const w = this.width || this.element.clientWidth;
    const h = this.height || this.element.clientHeight;
    if (w > 0 && h > 0 && w > h && h <= 500) return true;
    return Boolean(window.matchMedia?.('(orientation: landscape) and (max-height: 500px)')?.matches);
  }

  /** Column length in measures. Null follows the height of the view. */
  setColumns(chosen: number | null): void {
    const measures = chosen ?? this.defaultColumns();
    const center = this.screenHit(this.width / 2, this.height / 2)?.resTick;
    this.measuresPerColumn = measures;
    this.columnSelect.value = String(measures);
    this.columnsOverridden = chosen !== null;
    if (!this.model) return;
    this.model.setColumns(measures);
    if (this.fitOnResize) this.fit(this.layoutMode, center);
    else {
      this.updateGrid();
      this.centerAt(center ?? this.currentTick());
      this.constrain();
      this.requestViewDraw();
    }
  }

  setFollow(follow: boolean): void {
    if (this.follow === follow) return;
    this.follow = follow;
    this.followButton.setAttribute('aria-pressed', String(follow));
    if (follow) this.updatePlayhead(true);
  }

  /** Reads the theme of the host again. */
  updateTheme(): void {
    const theme = this.host.getTheme?.();
    applyTheme(this.element, theme);
    this.palette = themePalette(theme);
    this.element.toggleAttribute('data-light', Boolean(this.palette.isLight));
    this.tickLegend.style.setProperty('--overview-tick-ink', this.palette.isLight ? '#0b6b82' : TICK_LEGEND_INK);
    if (this.model) this.model.palette = this.palette;
    this.requestDraw();
  }

  /** Scrolls to a time. The zoom stays. */
  showTime(ms: number): void {
    const model = this.model;
    if (!model || !this.width || !this.height) return;
    this.centerAt(Math.max(0, Math.min(model.layout.endTick, model.axis.atMs(ms))));
    this.fitOnResize = false;
    this.constrain();
    this.requestViewDraw();
  }

  /** The time in the middle of the view, for bookmarks. */
  centerTime(): number | null {
    const hit = this.screenHit(this.width / 2, this.height / 2);
    return this.model && hit ? this.model.axis.toMs(hit.resTick) : null;
  }

  fitView(mode: 'height' | 'whole'): void {
    this.fit(mode);
  }

  zoomBy(factor: number): void {
    this.zoom(factor, this.width / 2, this.height / 2);
  }

  /** Opens the card of a note, or closes it. Returns false when the chart has no such note. */
  selectNote(noteId: number | null): boolean {
    const model = this.model;
    const mark = noteId === null ? undefined
      : model?.marks.find((item) => item.tickIndex >= 0 && model.chart.judgeTicks[item.tickIndex].noteId === noteId);
    if (noteId !== null && !mark) return false;
    this.detailStack.clear(this.copy);
    if (mark) {
      this.showTime(model!.axis.toMs(mark.resTick));
      this.detailColumnIndex = findChartColumn(model!.columns, mark.resTick);
      this.detailColumn = model!.columns[this.detailColumnIndex];
    }
    this.setPinned(mark);
    if (!this.inspect(mark)) this.syncDetailPin();
    return true;
  }

  timeToPosition(ms: number): OverviewPosition | null {
    const model = this.model;
    if (!model) return null;
    const { measures } = model.source;
    const tick = Math.max(0, model.axis.toTick(model.axis.atMs(ms)));
    const measure = measures[Math.min(measures.length - 1, firstIndex(measures, tick + 1e-6, atMeasureEnd))];
    return measure ? {
      ms, measure: measure.number,
      beat: 1 + (tick - measure.startTick) / (measure.endTick - measure.startTick) * measure.numerator,
    } : null;
  }

  positionToTime(measure: number, beat = 1): number | null {
    const model = this.model;
    const found = model?.source.measures.find((item) => item.number === measure);
    if (!model || !found) return null;
    const tick = found.startTick + (beat - 1) / found.numerator * (found.endTick - found.startTick);
    return model.axis.toMs(model.axis.toPosition(tick));
  }

  /** What lies under a point of the page, or null outside the columns. */
  positionAtPoint(clientX: number, clientY: number): OverviewPosition | null {
    const { left, top } = this.canvas.getBoundingClientRect();
    const hit = this.screenHit(clientX - left, clientY - top);
    return hit && this.model ? this.timeToPosition(this.model.axis.toMs(hit.resTick)) : null;
  }

  /** Compares two revisions, or returns to the chart of the host. */
  setComparison(comparison: OverviewComparison | null, side: CompareSide = 'both'): void {
    this.replaceComparison(comparison, side, -1, false);
  }

  /** The host mirrored its chart and the comparison. The view, the side and the region stay. */
  mirrored(comparison: OverviewComparison | null): void {
    this.replaceComparison(comparison, this.compareSide, this.regionIndex, true);
  }

  private replaceComparison(comparison: OverviewComparison | null, side: CompareSide, region: number, keepView: boolean): void {
    this.comparison = comparison;
    this.comparisonData = comparison && comparisonDiff(comparison);
    this.compareSide = side;
    this.regionIndex = region;
    if (!this.isOpen) return;
    this.refreshChart(keepView);
    this.updateCompareBar();
  }

  getComparison(): { side: CompareSide; region: number; diff: ChartDiff } | null {
    return this.comparisonData && { side: this.compareSide, region: this.regionIndex, diff: this.comparisonData };
  }

  setCompareSide(side: CompareSide): void {
    if (!this.comparison || this.compareSide === side) return;
    this.compareSide = side;
    this.refreshChart(true);
    this.updateCompareBar();
  }

  /** Goes to a region of change, counted from zero. */
  showRegion(index: number): void {
    const region = this.comparisonData?.regions[index];
    if (!region) return;
    this.regionIndex = index;
    if (this.model?.comparison) this.model.comparison.focused = index;
    const [start, end] = regionSpan(region, this.compareSide);
    this.showTime((start + Math.min(end, start + 4000)) / 2);
    this.requestDraw();
    this.updateCompareBar();
  }

  private stepRegion(step: number): void {
    const count = this.comparisonData?.regions.length ?? 0;
    if (count) this.showRegion(this.regionIndex < 0 ? (step > 0 ? 0 : count - 1) : (this.regionIndex + step + count) % count);
  }

  private shownChart(): ChartData | null {
    if (!this.comparison) return this.host.getChart();
    return this.compareSide === 'before' ? this.comparison.before : this.comparison.after;
  }

  private buildCompareBar(): void {
    this.compareBar.hidden = true;
    this.compareSides.setAttribute('role', 'group');
    for (const side of ['both', 'before', 'after'] as const) {
      const button = createButton({ label: ' ', onClick: () => this.setCompareSide(side) });
      this.compareButtons.push({ side, button });
      this.compareSides.append(button);
    }
    this.compareRegion.setAttribute('role', 'status');
    this.compareSteps.append(
      this.button('comparePrevious', () => this.stepRegion(-1), icon('M10 3L5 8l5 5')), this.comparePlace,
      this.button('compareNext', () => this.stepRegion(1), icon('M6 3l5 5-5 5')), this.compareRegion,
    );
    this.compareBar.append(this.compareSides, this.compareSummary, this.compareSteps);
  }

  private compareLabels({ beforeLabel, afterLabel }: OverviewComparison): readonly [string, string] {
    return [beforeLabel || this.copy.compareBefore, afterLabel || this.copy.compareAfter];
  }

  private updateCompareBar(): void {
    const { comparison, comparisonData: diff, copy } = this;
    this.compareBar.hidden = !comparison;
    if (!comparison || !diff) return;
    if (this.model?.comparison) this.model.comparison.labels = this.compareLabels(comparison);
    this.compareSides.setAttribute('aria-label', copy.compare);
    for (const { side, button } of this.compareButtons) {
      const label = side === 'both' ? '' : side === 'before' ? comparison.beforeLabel : comparison.afterLabel;
      const name = side === 'both' ? copy.compareBoth : side === 'before' ? copy.compareBefore : copy.compareAfter;
      button.replaceChildren(name);
      if (label) {
        const date = node('small');
        date.textContent = label;
        button.append(date);
      }
      button.title = label ? `${name} · ${label}` : name;
      button.setAttribute('aria-pressed', String(side === this.compareSide));
    }
    const write = (target: HTMLElement, parts: readonly ChangePart[]) => target.replaceChildren(...parts.map(({ tone, text }) => {
      const item = node('span');
      if (tone) {
        const swatch = node('i');
        swatch.dataset.tone = tone;
        swatch.style.borderColor = CHANGE_INK[tone];
        swatch.setAttribute('aria-hidden', 'true');
        item.append(swatch);
      }
      item.append(text);
      return item;
    }));
    const count = diff.regions.length;
    write(this.compareSummary, count ? describeCounts(diff.summary, diff.notes, copy) : [{ text: copy.compareNone }]);
    this.compareSteps.hidden = !count;
    const region = diff.regions[this.regionIndex];
    this.compareBar.toggleAttribute('data-region', !!region);
    this.comparePlace.textContent = region
      ? copy.compareCount.replace('{index}', String(this.regionIndex + 1)).replace('{count}', String(count))
      : copy.compareTotal.replace('{count}', String(count));
    if (!region) { this.compareRegion.replaceChildren(); return; }
    const [start, end] = regionSpan(region, this.compareSide);
    const from = this.timeToPosition(start)?.measure;
    const to = this.timeToPosition(end)?.measure;
    const place = from === to ? copy.compareMeasure.replace('{measure}', String(from))
      : copy.compareMeasures.replace('{from}', String(from)).replace('{to}', String(to));
    write(this.compareRegion, [{ text: place }, ...describeRegion(diff, region, copy)]);
  }

  private setPinned(mark: OverviewMark | undefined): void {
    if (this.pinned === mark) return;
    this.pinned = mark;
    this.host.selected?.(mark ? this.describe(mark) : null);
  }

  private describe(mark: OverviewMark): OverviewSelection {
    const model = this.model!;
    const note = mark.longJudgements?.note ?? model.chart.notes.find(({ id }) => id === model.chart.judgeTicks[mark.tickIndex]?.noteId);
    const ms = model.axis.toMs(mark.resTick);
    return { ...this.timeToPosition(ms)!, noteId: note?.id ?? null, kind: mark.kind, lane: mark.lane, width: mark.width };
  }

  private readonly syncSettingsLayout = (): void => {
    const compact = this.isCompact();
    this.element.toggleAttribute('data-compact', compact);
    this.element.toggleAttribute('data-landscape-short', this.isLandscapeShort());
    const focused = (this.element.getRootNode() as Document | ShadowRoot).activeElement;
    this.syncViewActions();
    this.syncExport();
    if (compact) {
      this.settingsBody.append(this.toolbarContent);
      this.zoomSetting.append(this.zoomControls);
      if (this.toolbarContent.contains(focused)) this.settingsButton.focus();
      else if (focused === this.fitHeightButton) this.fitButton.focus();
      return;
    }
    const settingsOpen = this.settings.open;
    this.closeSettings();
    this.fitControls.before(this.zoomControls);
    this.toolbar.append(this.toolbarContent);
    if (settingsOpen || focused === this.settingsButton) {
      if (focused instanceof HTMLElement && (this.toolbarContent.contains(focused) || this.zoomControls.contains(focused))) {
        focused.focus();
      } else this.fitButton.focus();
    }
  };

  private openSettings(): void {
    if (!this.isOpen || !this.isCompact() || this.settings.open) return;
    if (this.settingsBackPending) {
      this.reopenSettings = true;
      return;
    }
    this.settingsBody.scrollTop = 0;
    this.settingsScrollHint.hidden = true;
    showModal(this.settings);
    this.element.setAttribute('data-settings-open', '');
    this.settingsButton.setAttribute('aria-expanded', 'true');
    this.settingsTitle.focus();
    if (this.inline) return;
    // Older browsers need a history entry for Back to dismiss the sheet in standalone modal mode.
    const pageState = window.history.state;
    const id = ++nextSettingsHistoryId;
    try {
      window.history.pushState({ ...pageState, muniplayOverviewSettings: { id, pageState } }, '');
      this.settingsHistoryState = window.history.state;
      // Back leaves a forward entry. Restore the page's state if it is visited again.
      window.addEventListener('popstate', restoreSettingsHistoryState);
      window.addEventListener('popstate', this.onSettingsBack, { once: true });
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  }

  private readonly onSettingsBack = (): void => {
    const reopen = this.reopenSettings;
    this.settingsBackPending = false;
    this.closeSettings(false);
    if (reopen) this.openSettings();
  };

  private closeSettings(popHistory = true): void {
    this.reopenSettings = false;
    if (!this.settings.open) return;
    closeModal(this.settings);
    this.element.removeAttribute('data-settings-open');
    this.settingsButton.setAttribute('aria-expanded', 'false');
    if (this.isCompact()) this.settingsButton.focus();
    if (this.inline) return;
    const ownsEntry = this.settingsHistoryState !== null && window.history.state === this.settingsHistoryState;
    this.settingsHistoryState = null;
    if (popHistory && ownsEntry) {
      this.settingsBackPending = true;
      clearSettingsHistoryState();
      window.history.back();
    } else window.removeEventListener('popstate', this.onSettingsBack);
  }

  private readonly syncSettingsScroll = (): void => {
    const body = this.settingsBody;
    this.settingsScrollHint.hidden = body.scrollHeight - body.clientHeight - body.scrollTop <= 1;
  };

  private button(key: CopyKey, onClick: () => void, iconSvg?: string): HTMLButtonElement {
    const button = createButton({ iconSvg, onClick });
    this.buttonCopy.push({ button, key, iconOnly: !!iconSvg });
    return button;
  }

  private updateCopy(): void {
    const copy = this.copy = { ...chartOverviewText(this.host.getLocale()), ...this.host.getText?.() };
    this.title.textContent = copy.title;
    const meta = this.host.getMetadata();
    this.showJacket(meta.jacketUrl ?? null);
    this.song.textContent = this.song.title = meta.title;
    this.difficulty.textContent = `${meta.difficultyLabel} ${meta.levelDisplay ?? (meta.level || '')}`.trim();
    this.difficulty.dataset.diff = String(meta.difficulty);
    this.settingsTitle.textContent = copy.settings;
    this.settingsScrollHint.textContent = copy.scrollSettings;
    this.layoutControls.setAttribute('aria-label', copy.layout);
    this.zoomLabel.textContent = copy.zoom;
    this.layersTitle.textContent = copy.layers;
    this.columnLabel.textContent = copy.columns;
    this.skinLabel.textContent = copy.skin;
    this.skinSelect.options[0].textContent = copy.skinFlat;
    this.skinSelect.options[1].textContent = copy.skinOfficial;
    this.detailClose.title = copy.detailClose;
    this.detailClose.setAttribute('aria-label', copy.detailClose);
    this.syncDetailExpandCopy();
    this.canvas.setAttribute('aria-label', copy.canvas);
    this.zoomControls.setAttribute('aria-label', copy.zoom);
    this.layerControls.setAttribute('aria-label', copy.layers);
    this.tickLegend.setAttribute('aria-label', copy.ticks);
    this.tickOnceLabel.textContent = copy.tickOnce;
    this.tickTotalLabel.textContent = copy.tickTotal;
    this.tickTotalLabel.title = copy.tickTotalWithEnds;
    this.tickIdleLabel.textContent = copy.tickIdle;
    this.tickIdleLabel.title = copy.tickIdleHint;
    this.legend.setAttribute('aria-label', copy.judge);
    this.empty.textContent = copy.empty;
    for (const { button, key, iconOnly } of this.buttonCopy) {
      if (!iconOnly) button.textContent = copy[key];
      button.title = copy[key];
      button.setAttribute('aria-label', copy[key]);
    }
    this.syncViewActions();
    this.syncExport();
    this.detailStack.localize(copy);
    this.updateCompareBar();
    this.renderDetail();
  }

  private updateLegend(): void {
    const { showHeaven, showAir } = this.host.getSettings();
    this.airButton.setAttribute('aria-pressed', String(showAir));
    this.heavenButton.setAttribute('aria-pressed', String(showHeaven));
    if (showHeaven) this.legend.prepend(this.heavenSwatch);
    else this.heavenSwatch.remove();
  }

  private syncDetailExpandCopy(): void {
    const label = this.detailExpanded ? this.copy.detailCollapse : this.copy.detailExpand;
    setButtonLabel(this.detailExpand, label);
    this.detailExpand.title = label;
    this.detailExpand.setAttribute('aria-label', label);
    this.detailExpand.setAttribute('aria-expanded', String(this.detailExpanded));
  }

  syncExport(): void {
    this.exportButton.disabled = !this.model || !!this.exportJob || !this.host.metadataReady();
    this.exportButton.setAttribute('aria-busy', String(!!this.exportJob));
    const compact = this.isCompact();
    const label = this.exportJob ? this.copy.saving : compact ? this.copy.pngCompact : this.copy.png;
    const fullTitle = this.exportJob ? this.copy.saving : this.copy.png;
    if (this.exportButton.textContent !== label) {
      this.exportButton.textContent = label;
    }
    this.exportButton.title = fullTitle;
    this.exportButton.setAttribute('aria-label', fullTitle);
    this.status.toggleAttribute('data-saving', !!this.exportJob);
    const hint = !!this.model && !this.inspectedBefore && !this.exportJob && !this.exportFailed;
    this.status.toggleAttribute('data-hint', hint);
    const status = this.exportJob ? this.copy.saving : this.exportFailed ? this.copy.failed : hint ? this.copy.firstNoteHint : '';
    if (this.status.textContent !== status) this.status.textContent = status;
  }

  private cancelExport(): boolean {
    if (!this.exportJob) return false;
    const job = this.exportJob;
    this.exportJob = null;
    job.abort();
    this.syncExport();
    return true;
  }

  private refreshChart(keepView = false): void {
    const center = keepView ? this.centerTime() : null;
    const { scale, fitOnResize } = this;
    this.slideEditor.close();
    this.closeSettings();
    this.cancelExport();
    this.cancelRibbonRequests();
    this.slideService.reset();
    const chart = this.shownChart();
    if (!this.columnsOverridden) {
      this.measuresPerColumn = this.defaultColumns();
      this.columnSelect.value = String(this.measuresPerColumn);
    }
    this.model = chart?.notes.length ? new OverviewModel(chart, this.measuresPerColumn) : null;
    if (this.model) this.model.palette = this.palette;
    this.layerButtons.groups.hidden = !this.model?.groups.names.size;
    this.sprites.prepareRibbons(this.model?.ribbons ?? []);
    this.syncSpritePack(true);
    this.inspected = undefined;
    this.setPinned(undefined);
    this.hitStack.release();
    this.dockInset = 0;
    this.empty.hidden = !!this.model;
    this.canvas.tabIndex = this.model ? 0 : -1;
    this.exportFailed = false;
    this.syncExport();
    this.mediaMs = this.host.getMediaMs();
    if (this.layers.judge) this.updateRanges();
    this.renderDetail();
    if (this.model && this.comparison && this.comparisonData) {
      const { before, after } = this.comparison;
      this.model.comparison = new ComparisonOverlay(before, after, this.comparisonData, this.compareSide, this.model.axis,
        this.compareLabels(this.comparison));
      this.model.comparison.focused = this.regionIndex;
    }
    this.fitOnResize = true;
    this.resizeCanvas();
    if (center === null) return;
    this.scale = Math.max(scale, this.fitScale() * (this.layoutMode === 'height' ? 0.75 : 1));
    this.showTime(center);
    this.fitOnResize = fitOnResize;
  }

  private cancelAtlasLoad(): void {
    this.atlasAbort?.abort();
    this.atlasAbort = null;
    this.atlasLoad = null;
  }

  private cancelRibbonRequests(): void {
    this.ribbonAbort?.abort();
    this.ribbonAbort = this.ribbonLoad = null;
    this.ribbonAttempts.clear();
  }

  private cancelRibbonLoad(): void {
    this.cancelRibbonRequests();
    this.sprites.ribbonSkin.clear();
  }

  private syncRibbonTextures(pack: OverviewAssets): void {
    const model = this.model;
    if (!model || this.ribbonLoad) return;
    const skin = this.sprites.ribbonSkin;
    skin.prepare(model.ribbons);
    const missing = skin.missing(pack, model.ribbons).filter(({ name }) => !this.ribbonAttempts.has(name));
    if (!missing.length) return;
    const waiting = missing.filter((layer) => {
      this.ribbonAttempts.add(layer.name);
      const image = pack.ribbonImages?.[layer.layerIndex];
      const surface = image && copyCanvasImage(image);
      if (!surface) return !!layer.file;
      skin.accept(layer, surface);
      surface.width = surface.height = 1;
      return false;
    });
    if (waiting.length !== missing.length) {
      this.requestViewDraw();
    }
    if (!waiting.length) return;
    const abort = this.ribbonAbort = new AbortController();
    const reads = waiting.map((layer) =>
      loadCanvasImage(assetUrl(pack.baseUrl, layer.file), abort.signal).catch(() => null).then((image) => {
        const active = abort === this.ribbonAbort && pack === this.host.getAssetPack();
        const surface = image && ('getContext' in image ? image : active ? copyCanvasImage(image) : null);
        if (image && 'close' in image) image.close();
        if (active && surface) {
          skin.accept(layer, surface);
          this.requestViewDraw();
        }
        if (surface) surface.width = surface.height = 1;
      }));
    this.ribbonLoad = Promise.all(reads).then(() => {
      if (abort !== this.ribbonAbort) return;
      this.ribbonAbort = this.ribbonLoad = null;
      if (pack !== this.host.getAssetPack()) {
        this.syncSpritePack();
      }
    });
  }

  private prepareSprites(pack: OverviewAssets, atlas: CanvasSurface | null): boolean {
    try {
      if (!this.model) return true;
      const ready = this.sprites.prepare(this.model.marks, pack, atlas);
      this.model.setSkin(this.sprites.hasNotes ? 'official' : 'flat');
      this.refreshPinnedStack();
      this.requestViewDraw();
      return ready;
    } finally {
      if (atlas) atlas.width = atlas.height = 1;
    }
  }

  private showJacket(url: string | null): void {
    if (this.jacket.getAttribute('src') === url) return;
    this.jacket.hidden = true;
    if (url) {
      const crossOrigin = /^https?:\/\//i.test(url) && (typeof location === 'undefined' || !url.startsWith(location.origin));
      if (crossOrigin) this.jacket.crossOrigin = 'anonymous';
      else this.jacket.removeAttribute('crossorigin');
      this.jacket.src = url;
    } else {
      this.jacket.removeAttribute('crossorigin');
      this.jacket.removeAttribute('src');
    }
  }

  private syncSpritePack(refresh = false): void {
    const pack = this.host.getAssetPack();
    if (!refresh && pack === this.spritePack) return;
    if (pack !== this.spritePack) {
      this.cancelAtlasLoad();
      this.cancelRibbonLoad();
      this.sprites.usePack(pack);
    }
    this.spritePack = pack;
    const skin = pack ? this.host.getSettings().skin : 'flat';
    this.skinControl.hidden = !pack;
    this.skinSelect.disabled = !pack;
    this.skinSelect.value = skin;
    if (!pack || !this.model || skin === 'flat') {
      this.cancelAtlasLoad();
      this.cancelRibbonLoad();
      this.sprites.clearNotes();
      this.model?.setSkin('flat');
      this.refreshPinnedStack();
      this.requestViewDraw();
      return;
    }
    this.syncRibbonTextures(pack);
    if (this.prepareSprites(pack, null)) {
      this.cancelAtlasLoad();
      return;
    }
    if (this.atlasLoad) return;
    const source = pack.notesAtlasImage;
    const atlas = source ? copyCanvasImage(source) : null;
    if (atlas) {
      this.prepareSprites(pack, atlas);
      return;
    }
    const path = pack.notesAtlas.image || pack.manifest?.atlases.notes.image;
    if (!path) return;
    // Streaming releases the WebGL upload source after upload.
    const abort = new AbortController();
    this.atlasAbort = abort;
    this.atlasLoad = loadCanvasImage(assetUrl(pack.baseUrl, path), abort.signal)
      .catch(() => null).then((image) => {
        const surface = image && ('getContext' in image ? image : copyCanvasImage(image));
        if (image && 'close' in image) image.close();
        if (abort !== this.atlasAbort || pack !== this.host.getAssetPack()) {
          if (surface) surface.width = surface.height = 1;
          if (abort === this.atlasAbort) this.syncSpritePack();
          return;
        }
        this.atlasLoad = this.atlasAbort = null;
        if (surface) this.prepareSprites(pack, surface);
      });
  }

  private updateRanges(): void {
    if (!this.model) return;
    const { showHeaven, showAir } = this.host.getSettings();
    this.model.showAir = showAir;
    this.model.setRanges(this.host.getPlayOptions(), showHeaven);
  }

  private syncPlayerOptions(): void {
    if (this.model && this.model.chart !== this.shownChart()) this.refreshChart();
    else if (this.model) {
      this.slideEditor.close();
      this.slideService.configure(this.model.chart, this.host.getPlayOptions());
      if (!this.layers.judge && !this.inspected) return;
      this.updateRanges();
      this.renderDetail();
      this.requestDraw();
    }
  }

  private resizeCanvas(): void {
    const prevHeight = this.height;
    this.width = this.viewport.clientWidth;
    this.height = this.viewport.clientHeight;
    if (!this.width || !this.height || !this.isOpen) return;
    this.detailSizeDirty = true;
    const compactDetail = this.isCompact();
    if (this.element.hasAttribute('data-compact') !== compactDetail ||
        this.element.hasAttribute('data-landscape-short') !== this.isLandscapeShort()) {
      this.syncSettingsLayout();
    }
    if (this.compactDetail !== compactDetail) {
      this.compactDetail = compactDetail;
      if (compactDetail) {
        this.clearHover();
      } else {
        this.dockInset = 0;
        this.dockInsetX = 0;
        this.dockSide = null;
        this.detailExpanded = false;
        this.detail.removeAttribute('data-expanded');
        this.detail.classList.remove('is-docked-left', 'is-docked-right');
      }
      this.syncDetailPin();
    }
    if (!this.columnsOverridden && this.model) {
      const nextCols = this.measuresPerColumn === 1
        ? (this.height >= 496 ? 2 : 1)
        : (this.height < 464 ? 1 : 2);
      if (nextCols !== this.measuresPerColumn) {
        const center = prevHeight > 0 ? this.screenHit(this.width / 2, Math.min(prevHeight, this.height) / 2)?.resTick : undefined;
        this.measuresPerColumn = nextCols;
        this.columnSelect.value = String(nextCols);
        this.model.setColumns(nextCols);
        this.updateGrid();
        if (!this.userZoomed) {
          this.fit(this.layoutMode, center);
        } else if (center !== undefined) {
          this.centerAt(center);
        }
      }
    }
    const coarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    const maxDim = coarse ? 4096 : 8192;
    const maxPixels = coarse ? 5_000_000 : 14_000_000;
    const bitmap = fitOverviewBitmap(this.width, this.height, Math.min(2, window.devicePixelRatio || 1), maxDim, maxPixels);
    if (this.canvas.width !== bitmap.width) this.canvas.width = bitmap.width;
    if (this.canvas.height !== bitmap.height) this.canvas.height = bitmap.height;
    if (this.fitOnResize || (!this.userZoomed && prevHeight > 0 && Math.abs(this.height - prevHeight) >= 2)) {
      const keepCenter = !this.fitOnResize && prevHeight > 0
        ? this.screenHit(this.width / 2, Math.min(prevHeight, this.height) / 2)?.resTick
        : undefined;
      this.fit(this.layoutMode, keepCenter);
    } else {
      this.constrain();
      this.syncCanvasTouchAction();
      this.requestViewDraw();
    }
    if (this.pinned) this.positionDetail();
  }

  private updateGrid(): void {
    this.grid = this.model
      ? overviewGrid(this.model, this.layoutMode === 'whole' ? this.width / this.height : undefined)
      : EMPTY_GRID;
  }

  private fitScale(): number {
    const heightScale = this.height / this.grid.height;
    if (this.layoutMode === 'height' && this.model?.columnLayout.adaptive) return heightScale;
    const resolution = this.model?.chart.header.resolution;
    const readingHeight = resolution ? this.measuresPerColumn * resolution * TICK_HEIGHT + this.grid.rowPadding : this.grid.height;
    return this.layoutMode === 'height'
      ? this.height / Math.min(readingHeight, this.grid.height)
      : Math.min(this.width / this.grid.width, heightScale);
  }

  private fit(mode: typeof this.layoutMode, tick = this.currentTick()): void {
    if (!this.width || !this.height) return;
    if (this.layoutMode !== mode) {
      this.layoutMode = mode;
      this.syncFitButtons();
    }
    this.fitOnResize = true;
    this.userZoomed = false;
    this.updateGrid();
    this.scale = this.fitScale();
    if (mode === 'height') {
      this.centerAt(tick);
      const columns = this.model?.columns;
      const column = columns?.[findChartColumn(columns, tick)];
      if (column && overviewColumnHeight(column, this.grid) * this.scale <= this.height + 1) {
        this.y = this.height - this.grid.height * this.scale;
      }
    }
    this.constrain();
    this.syncCanvasTouchAction();
    this.requestViewDraw();
  }

  private syncCanvasTouchAction(): void {
    if (!this.inline) return;
    const allowVerticalPageScroll = !this.element.hasAttribute('data-fullscreen') &&
      this.pointers.size < 2 &&
      this.grid.height * this.scale <= this.height + 2;
    const desired = allowVerticalPageScroll ? 'pan-y' : 'none';
    if (this.canvas.style.touchAction !== desired) {
      this.canvas.style.touchAction = desired;
    }
  }

  private syncFitButtons(): void {
    const whole = this.layoutMode === 'whole';
    const compact = this.isCompact();
    const label = compact ? (whole ? this.copy.fitHeightCompact : this.copy.fitCompact) : this.copy.fit;
    const fullTitle = compact && whole ? this.copy.fitHeight : this.copy.fit;
    this.fitButton.textContent = label;
    this.fitButton.title = fullTitle;
    this.fitButton.setAttribute('aria-label', fullTitle);
    if (compact) this.fitButton.removeAttribute('aria-pressed');
    else this.fitButton.setAttribute('aria-pressed', String(whole));
    this.fitHeightButton.setAttribute('aria-pressed', String(!whole));
  }

  private syncViewActions(): void {
    const compact = this.isCompact();
    this.followButton.textContent = compact ? this.copy.followCompact : this.copy.follow;
    this.settingsButton.textContent = compact ? this.copy.settingsCompact : this.copy.settings;
    this.syncFitButtons();
  }

  private constrain(): void {
    const w = this.grid.width * this.scale;
    const h = this.grid.height * this.scale;
    const minX = (w <= this.width ? (this.width - w) / 2 : this.width - w) - (this.dockSide === 'right' ? this.dockInsetX : 0);
    const maxX = (w <= this.width ? (this.width - w) / 2 : 0) + (this.dockSide === 'left' ? this.dockInsetX : 0);
    this.x = Math.max(minX, Math.min(maxX, this.x));
    // Allow the compact card to uncover notes even when the whole chart fits vertically.
    const top = Math.max(0, (this.height - h) / 2);
    const bottom = h <= this.height ? top : this.height - h;
    this.y = Math.max(bottom - this.dockInset, Math.min(top, this.y));
  }

  private zoom(factor: number, x: number, y: number, toX = x, toY = y): void {
    if (!this.model) return;
    const old = this.scale;
    const oldX = this.x;
    const oldY = this.y;
    const min = this.fitScale() * (this.layoutMode === 'height' ? 0.75 : 1);
    this.scale = Math.max(min, Math.min(Math.max(5, min), this.scale * factor));
    this.x = toX - (x - this.x) * this.scale / old;
    this.y = toY - (y - this.y) * this.scale / old;
    this.fitOnResize = false;
    this.userZoomed = true;
    this.constrain();
    this.syncCanvasTouchAction();
    if (old !== this.scale || oldX !== this.x || oldY !== this.y) this.requestViewDraw();
  }

  private pan(dx: number, dy: number): void {
    if (this.inline && this.follow && (dx || dy)) {
      this.setFollow(false);
      this.host.followChanged?.(false, 'pan');
    }
    const oldX = this.x;
    const oldY = this.y;
    this.x += dx;
    this.y += dy;
    this.fitOnResize = false;
    this.constrain();
    if (oldX !== this.x || oldY !== this.y) this.requestViewDraw();
  }

  private requestViewDraw(): void {
    this.cycleX = NaN;
    this.detailHoldPosition = false;
    if (this.pinned) {
      if (this.compactDetail) this.updateNoteOutline();
      else this.requestDetailPosition();
    }
    else if (!Number.isNaN(this.mouseX)) this.updateHover(false, true);
    this.requestDraw();
  }

  private requestDraw(): void {
    if (!this.isOpen || this.frame) return;
    this.frame = requestAnimationFrame(this.drawFrame);
  }

  private readonly drawFrame = (): void => {
    this.frame = 0;
    const skin = this.sprites.ribbonSkin;
    if (skin.hasPending && this.model) {
      prioritizeOverviewRibbonBakes(skin, this.model.columns, this.grid,
        -this.x / this.scale, -this.y / this.scale, (this.width - this.x) / this.scale, (this.height - this.y) / this.scale);
      skin.bakePending();
      if (skin.hasPending) this.requestDraw();
    }
    this.draw();
  };

  private draw(): void {
    if (!this.width || !this.height) return;
    const ctx = this.canvas.getContext('2d', this.canvasOptions);
    if (!ctx) return;
    ctx.resetTransform();
    ctx.fillStyle = this.palette.page;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.model) {
      const rx = this.canvas.width / this.width;
      const ry = this.canvas.height / this.height;
      ctx.setTransform(rx * this.scale, 0, 0, ry * this.scale, rx * this.x, ry * this.y);
      const area = this.drawArea;
      area.left = -this.x / this.scale;
      area.right = (this.width - this.x) / this.scale;
      area.top = -this.y / this.scale;
      area.bottom = (this.height - this.y) / this.scale;
      area.scale = this.scale;
      const pixelScale = ry * this.scale;
      if (area.pixelScale !== pixelScale) this.sprites.clearPendingHeights();
      area.pixelScale = pixelScale;
      area.pixelScaleX = rx * this.scale;
      area.pixelOffsetX = rx * this.x;
      area.pixelOffsetY = ry * this.y;
      area.focusedMark = this.inspected;
      area.comparison = this.model.comparison;
      this.sprites.bakePendingHeights();
      drawOverview(ctx, this.model, this.layers, this.grid, area, this.sprites);
      if (this.sprites.hasPendingHeights) this.requestDraw();
    }
    this.updatePlayhead(false);
  }

  private updateTime(ms: number): void {
    this.mediaMs = ms;
    this.updatePlayhead(true);
  }

  private currentTick(): number {
    const model = this.model;
    if (!model) return 0;
    return Math.max(0, Math.min(model.layout.endTick, model.axis.atMs(this.mediaMs)));
  }

  private centerAt(tick: number): void {
    const columns = this.model?.columns;
    if (!columns) return;
    const index = findChartColumn(columns, tick);
    const line = playheadBounds(columns[index], index, tick, this.grid, this.playheadArea);
    this.x = this.width / 2 - (line.x + line.width / 2) * this.scale;
    this.y = this.height / 2 - line.y * this.scale;
  }

  private updatePlayhead(canFollow: boolean): void {
    const model = this.model;
    if (!model) { this.playhead.hidden = true; return; }
    const tick = model.axis.atMs(this.mediaMs);
    if (tick < 0 || tick >= model.layout.endTick) { this.playhead.hidden = true; return; }
    const index = findChartColumn(model.columns, tick);
    const line = playheadBounds(model.columns[index], index, tick, this.grid, this.playheadArea);
    let left = this.x + line.x * this.scale;
    let top = this.y + line.y * this.scale;
    const width = line.width * this.scale;
    if (canFollow && this.follow && !this.pointers.size) {
      const center = left + width / 2;
      const rest = this.width * FOLLOW_REST - center;
      if (this.inline && this.grid.rows === 1 && Math.abs(rest) < this.width && top > 0 && top < this.height) {
        // The playing column glides into place, so the eye keeps the line when it moves to the next one.
        const oldX = this.x;
        this.x += Math.abs(rest) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches ? rest : rest * FOLLOW_EASE;
        this.constrain();
        left += this.x - oldX;
        if (oldX !== this.x) this.requestViewDraw();
      } else if (center < this.width * 0.12 || center > this.width * 0.88 || top < this.height * 0.12 || top > this.height * 0.88) {
        const oldX = this.x;
        const oldY = this.y;
        this.centerAt(tick);
        this.constrain();
        left += this.x - oldX;
        top += this.y - oldY;
        if (oldX !== this.x || oldY !== this.y) this.requestViewDraw();
      }
    }
    this.playhead.hidden = false;
    this.playhead.style.transform = `translate(${left}px, ${top}px)`;
    this.playhead.style.width = `${width}px`;
  }

  private screenHit(x: number, y: number, touch = false, hitColumn?: { index: number }, hits?: OverviewHitStack) {
    if (!this.model || !this.width || !this.height) return null;
    const ry = this.canvas.height / this.height;
    return hitOverview(this.model, (x - this.x) / this.scale, (y - this.y) / this.scale, this.grid, this.scale,
      this.scale * ry, this.scale * this.canvas.width / this.width, this.y * ry, this.sprites, touch, this.layers.ticks, hitColumn, hits);
  }

  private clearHover(): void {
    this.mouseX = NaN;
    this.inspect(this.pinned);
  }

  private hoverAt(event: PointerEvent): void {
    if (this.compactDetail) return;
    if (this.pinned) {
      const slide = this.detailCard?.slide;
      if (!slide) return;
      const { left, top } = this.canvas.getBoundingClientRect();
      const y = event.clientY - top;
      const hit = this.screenHit(event.clientX - left, y, false, this.slideHoverColumn, this.hitStack);
      if (!hit?.mark) return;
      for (let i = 0; i < this.hitStack.count; i++) {
        if (sameOverviewNote(this.pinned, this.hitStack.markAt(i))) {
          slide.select(this.slidePositionAt(y, this.slideHoverColumn.index), true);
          break;
        }
      }
      return;
    }
    this.mouseX = event.clientX;
    this.mouseY = event.clientY;
    this.updateHover();
  }

  private updateHover(redraw = true, movedView = false): void {
    const { left, top } = this.canvas.getBoundingClientRect();
    const x = this.mouseX - left;
    const y = this.mouseY - top;
    if (!(x >= 0 && x < this.width && y >= 0 && y < this.height)) {
      this.mouseX = NaN;
      this.inspect(this.pinned, redraw);
      return;
    }
    const hit = this.screenHit(x, y, false, this.hitColumn, this.hitStack);
    const mark = this.hitStack.hoverMark(hit?.mark, this.inspected);
    const hintChanged = this.detailStack.showHover(hit ? this.hitStack.count : 0, this.copy);
    if (hintChanged) this.detailSizeDirty = true;
    const movedAnchor = movedView || this.hitColumn.index !== this.detailColumnIndex;
    if (mark && (movedAnchor || mark !== this.inspected)) this.anchorDetail();
    const previous = this.inspected;
    this.inspect(mark, redraw);
    if (mark && this.detailCard?.slide) {
      this.detailCard.slide.select(this.slidePositionAt(y, this.hitColumn.index), !movedView);
    }
    if (mark && mark === previous && (movedAnchor || hintChanged)) this.positionDetail();
  }

  private slidePositionAt(y: number, index: number): number {
    const base = playheadBounds(this.model!.columns[index], index, 0, this.grid, this.slideHoverBase);
    return (base.y - (y - this.y) / this.scale) / TICK_HEIGHT;
  }

  private inspect(mark: OverviewMark | undefined, redraw = true, keepPosition = false): boolean {
    const previous = this.inspected;
    if (mark === previous) return false;
    const previousTick = previous?.tickIndex ?? -1;
    const tick = mark?.tickIndex ?? -1;
    this.inspected = mark;
    if (tick >= 0) this.updateRanges();
    if (redraw && this.layers.judge && previousTick !== tick) this.requestDraw();
    if (mark?.longJudgements && mark.longJudgements === previous?.longJudgements && this.detailCard) {
      this.updateDetailPoint(mark);
      if (this.pinned) this.detailCard.slide?.select(mark.resTick);
      if (tick !== previousTick) this.updateDetailWindow(mark);
      this.requestDetailPosition();
      return false;
    }
    if (!keepPosition) this.detailSide = undefined;
    this.renderDetail(keepPosition);
    return true;
  }

  private renderDetail(keepPosition = false): void {
    const model = this.model;
    const mark = this.inspected;
    const previousSlide = this.detailCard?.slide;
    this.detailSizeDirty = true;
    this.detailHoldPosition = keepPosition;
    this.detailWindow = undefined;
    this.cancelDetailPosition();
    previousSlide?.detach();
    previousSlide?.edit.remove();
    this.slideService.hide();
    this.detail.hidden = !mark;
    this.detail.toggleAttribute('data-long', !!mark?.longJudgements);
    if (!model || !mark) {
      this.detailStack.clear(this.copy);
      this.stackAnchor = undefined;
      this.cycleX = NaN;
      this.detailCard = undefined;
      this.detailExpanded = false;
      this.detail.removeAttribute('data-expanded');
      this.detail.removeAttribute('data-slide-guide');
      this.detail.removeAttribute('data-fallback-dock');
      this.detail.classList.remove('is-docked-left', 'is-docked-right');
      this.detailColumn = undefined;
      this.noteOutline.hidden = true;
      this.detailScrollHint.hidden = true;
      this.detailBody.replaceChildren();
      this.detailStatus.textContent = '';
      this.syncDetailPin();
      if (this.dockInset !== 0 || this.dockInsetX !== 0) {
        this.dockInset = 0;
        this.dockInsetX = 0;
        this.dockSide = null;
        this.constrain();
        this.requestDraw();
      }
      return;
    }
    const card = this.detailCard = overviewDetail(model, mark, this.copy, this.layers.groups);
    this.detail.toggleAttribute('data-slide-guide', !!card.slide);
    this.detailType.textContent = card.title;
    this.detailType.style.color = card.color;
    this.detailBody.replaceChildren(...card.content);
    this.updateDetailPoint(mark);
    this.updateDetailWindow(mark);
    this.detailBody.scrollTop = 0;
    setButtonLabel(this.detailSeek, this.copy.detailSeek);
    const slide = card.slide;
    if (slide) this.detailSeek.before(slide.edit);
    this.syncDetailPin();
    this.positionDetail();
    if (slide) {
      const play = this.host.getPlayOptions();
      const note = mark.longJudgements!.note;
      slide.attach(play);
      slide.select(previousSlide?.positionOn(note) ?? mark.resTick);
      this.slideService.configure(model.chart, play);
      slide.edit.disabled = true;
      slide.edit.addEventListener('click', () => {
        if (!this.pinned || this.detailCard?.slide !== slide) return;
        const opened = this.slideEditor.open({ chart: model.chart, note, plan: slide.heavenPlan, justicePlan: slide.justicePlan, target: slide.target, cursorMs: slide.selectionMs(), origin: slide.edit, inline: this.inline,
          onClose: () => { if (this.detailCard?.slide === slide) slide.setEditing(false); } }, play, this.copy);
        if (opened) slide.setEditing(true);
      });
      this.slideService.plan(note.id, plan => {
        slide.edit.disabled = false;
        slide.receive(plan);
        this.detailSizeDirty = true;
        this.requestDetailPosition();
      }, alternative => {
        slide.receiveJustice(alternative);
        this.slideEditor.receiveJustice(note, slide.justicePlan);
        if (slide.justicePlan) {
          this.detailSizeDirty = true;
          this.positionDetail();
        }
      });
    }
    if (this.pinned) this.announceDetail();
  }

  private updateDetailPoint(mark: OverviewMark): void {
    const card = this.detailCard!;
    const role = card.getRole(mark);
    const position = card.updateLocation(mark);
    const bpm = card.bpmFor(mark);
    if (this.detailRole.textContent !== role) this.detailRole.textContent = role;
    if (this.detailPosition.textContent !== position) this.detailPosition.textContent = position;
    if (this.detailBpm.textContent !== bpm) this.detailBpm.textContent = bpm;
  }

  private updateDetailWindow(mark: OverviewMark): void {
    const table = this.detailCard!.windowFor(mark);
    if (!table && !this.detailWindow) return;
    const wasOpen = this.detailWindow instanceof HTMLDetailsElement ? this.detailWindow.open : undefined;
    this.detailWindow?.remove();
    if (table) {
      if (this.inline && this.compactDetail && !this.layers.judge) {
        const disclosure = node('details', 'overview-judge-disclosure');
        disclosure.open = wasOpen ?? false;
        const summary = node('summary');
        summary.textContent = this.copy.window;
        disclosure.append(summary, table);
        disclosure.addEventListener('toggle', () => {
          this.detailSizeDirty = true;
          this.requestDetailPosition();
        });
        this.detailBody.append(disclosure);
        this.detailWindow = disclosure;
      } else {
        this.detailBody.append(table);
        this.detailWindow = table;
      }
    } else {
      this.detailWindow = undefined;
    }
    this.detailSizeDirty = true;
  }

  private syncDetailPin(): void {
    const isPinned = !!this.pinned;
    this.detail.dataset.pinned = String(isPinned);
    this.detail.toggleAttribute('data-stack', !this.detailStack.element.hidden);
    this.noteOutline.toggleAttribute('data-pinned', isPinned);
    const hideSeek = !isPinned;
    if (this.detailSeek.hidden !== hideSeek) {
      this.detailSeek.hidden = hideSeek;
      this.detailSizeDirty = true;
    }
    const hideClose = !isPinned;
    if (this.detailClose.hidden !== hideClose) {
      this.detailClose.hidden = hideClose;
      this.detailSizeDirty = true;
    }
    const hideExpand = !isPinned || !this.compactDetail || this.dockSide !== null;
    if (this.detailExpand.hidden !== hideExpand) {
      this.detailExpand.hidden = hideExpand;
      this.detailSizeDirty = true;
    }
    this.syncDetailExpandCopy();
    this.detailBody.tabIndex = isPinned ? 0 : -1;
    this.detailCard?.slide?.setPinned(isPinned);
  }

  private anchorDetail(): void {
    this.detailColumnIndex = this.hitColumn.index;
    this.detailColumn = this.model!.columns[this.detailColumnIndex];
  }

  private outlineColumn(columns: readonly OverviewColumn[], tick: number): number {
    const picked = this.detailColumn;
    if (picked && columns[this.detailColumnIndex] === picked) return this.detailColumnIndex;
    const main = findChartColumn(columns, tick);
    // Retain the extension if repacking preserves the seam where it was picked.
    if (picked && tick < picked.startTick && columns[main + 1]?.startTick === picked.startTick &&
      tick >= columns[main + 1].contextStart) return main + 1;
    if (picked && tick >= picked.endTick && columns[main - 1]?.endTick === picked.endTick &&
      tick <= columns[main - 1].contextEnd) return main - 1;
    return main;
  }

  private screenMarkBounds(mark: OverviewMark, bounds: OverviewMarkBounds): void {
    const columns = this.model!.columns;
    const col = this.outlineColumn(columns, mark.resTick);
    const ry = this.canvas.height / this.height;
    overviewMarkBounds(mark, columns[col], col, this.grid, this.scale, this.scale * ry,
      this.scale * this.canvas.width / this.width, this.y * ry, this.sprites, this.layers.ticks, bounds);
    bounds.left = this.x + bounds.left * this.scale;
    bounds.right = this.x + bounds.right * this.scale;
    bounds.top = this.y + bounds.top * this.scale;
    bounds.bottom = this.y + bounds.bottom * this.scale;
  }

  private updateNoteOutline(): void {
    const mark = this.inspected;
    if (!mark || !this.model || !this.width || !this.height) return;
    this.screenMarkBounds(mark, this.detailBounds);
    const { left, right, top, bottom } = this.detailBounds;
    const width = right - left;
    const height = bottom - top;
    this.noteOutline.hidden = width <= 0 || height <= 0 || right <= 0 || left >= this.width || bottom <= 0 || top >= this.height;
    if (this.noteOutline.hidden) return;
    const w = Math.max(8, width + 4);
    const h = Math.max(7, height + 4);
    this.noteOutline.style.transform = `translate(${(left + right - w) / 2}px, ${(top + bottom - h) / 2}px)`;
    this.noteOutline.style.width = `${w}px`;
    this.noteOutline.style.height = `${h}px`;
  }

  private readonly updateDetailScrollCue = (): void => {
    if (this.detailScrollHint.hidden) return;
    const { scrollTop, scrollHeight, clientHeight } = this.detailBody;
    const copy = scrollTop + clientHeight < scrollHeight - 1 ? this.copy.detailScrollMore : this.copy.detailScrollBack;
    if (this.detailScrollHint.textContent !== copy) this.detailScrollHint.textContent = copy;
  };

  private requestDetailPosition(): void {
    if (this.inspected && this.isOpen && !this.detailFrame) {
      this.detailFrame = requestAnimationFrame(this.positionDetailFrame);
    }
  }

  private readonly positionDetailFrame = (): void => {
    this.detailFrame = 0;
    this.positionDetail();
  };

  private cancelDetailPosition(): void {
    if (this.detailFrame) cancelAnimationFrame(this.detailFrame);
    this.detailFrame = 0;
  }

  private limitDetailHeight(height: number): void {
    if (height === this.detailHeightLimit) return;
    this.detailHeightLimit = height;
    if (height === Infinity) this.detail.style.removeProperty('--overview-detail-height');
    else this.detail.style.setProperty('--overview-detail-height', `${height}px`);
  }

  private measureDetail(): void {
    this.detailSizeDirty = false;
    this.detailStack.revealSelection();
    this.detailWidth = this.detail.offsetWidth;
    if (this.compactDetail) {
      const hint = this.detailScrollHint;
      hint.hidden = !this.pinned || this.detailBody.scrollHeight <= this.detailBody.clientHeight + hint.offsetHeight + 1;
      if (!hint.hidden) this.updateDetailScrollCue();
      this.dockInset = this.detail.offsetHeight + 2 * DETAIL_GAP;
    } else {
      this.detailScrollHint.hidden = true;
      this.limitDetailHeight(Infinity);
      this.detailHeight = this.detail.offsetHeight;
    }
  }

  private positionDetail(): void {
    this.cancelDetailPosition();
    const mark = this.inspected;
    if (!mark || !this.width || !this.height) return;
    this.inPositionDetail = true;
    try {
      this.updateNoteOutline();
      const anchor = this.detailStack.element.hidden ? undefined : this.stackAnchor;
      const anchorBounds = !anchor || anchor === mark || this.compactDetail ? this.detailBounds : this.stackAnchorBounds;
      if (anchor && anchorBounds === this.stackAnchorBounds) this.screenMarkBounds(anchor, anchorBounds);
      if (!this.compactDetail && this.detailHoldPosition && !this.detail.hasAttribute('data-fallback-dock')) {
        if (this.detailSizeDirty) {
          const prevW = this.detailWidth;
          this.measureDetail();
          if (this.detailWidth !== prevW || this.detailX + this.detailWidth > this.width - DETAIL_GAP) {
            const desiredX = this.detailSide === 'left' ? this.detailX - (this.detailWidth - prevW) : this.detailX;
            const clampedX = Math.round(Math.max(DETAIL_GAP, Math.min(this.width - this.detailWidth - DETAIL_GAP, desiredX)));
            if (clampedX !== this.detailX) {
              this.detailX = clampedX;
              this.detail.style.setProperty('--overview-detail-x', `${clampedX}px`);
            }
          }
          const bottom = this.detailSide === 'above' ? anchorBounds.top : this.height;
          let room = Math.max(0, bottom - this.detailY - DETAIL_GAP);
          if (room < this.detailHeight && this.detailSide !== 'below') {
            const shiftedY = Math.round(Math.max(DETAIL_GAP, bottom - this.detailHeight - DETAIL_GAP));
            if (shiftedY < this.detailY) {
              this.detailY = shiftedY;
              this.detail.style.setProperty('--overview-detail-y', `${shiftedY}px`);
              room = Math.max(0, bottom - this.detailY - DETAIL_GAP);
            }
          }
          this.limitDetailHeight(room < this.detailHeight ? Math.max(Math.min(DETAIL_MIN_HEIGHT, this.height - 2 * DETAIL_GAP), room) : Infinity);
        }
        return;
      }
      const keepPosition = this.pinned && this.noteOutline.hidden && Number.isFinite(this.detailX);
      if (keepPosition && !this.compactDetail && !this.detailSizeDirty) return;
      if (this.detailSizeDirty) this.measureDetail();
      const { left, right, top, bottom } = anchorBounds;
      if (this.compactDetail) {
        this.detail.removeAttribute('data-fallback-dock');
        const room = this.height - this.dockInset;
        // A card about as tall as the picture goes beside the note, on the side with more space.
        const beside = !this.detailExpanded && room < DETAIL_MIN_ROOM && this.width >= this.detailWidth + DETAIL_MIN_ROOM;
        const dockLeft = left + right > this.width;
        const nextSide: 'left' | 'right' | null = beside ? (dockLeft ? 'left' : 'right') : null;
        this.detail.classList.toggle('is-docked-left', nextSide === 'left');
        this.detail.classList.toggle('is-docked-right', nextSide === 'right');
        if (this.dockSide !== nextSide) {
          this.dockSide = nextSide;
          this.syncDetailPin();
        }
        if (beside) {
          this.dockInset = 0;
          const edge = this.detailWidth + 2 * DETAIL_GAP;
          this.dockInsetX = edge;
          const overlap = dockLeft ? Math.max(0, edge - left) : Math.min(0, this.width - edge - right);
          if (!overlap || right < 0 || left > this.width) return;
          const oldX = this.x;
          this.x += overlap;
          this.constrain();
          this.cycleX += this.x - oldX;
          this.updateNoteOutline();
          this.requestDraw();
          return;
        }
        this.dockInsetX = 0;
        if (bottom > room && top < this.height) {
          const oldY = this.y;
          this.y -= bottom - room;
          this.constrain();
          this.cycleY += this.y - oldY;
          this.updateNoteOutline();
          this.requestDraw();
        }
        return;
      }
      if (keepPosition) {
        this.placeDetailAt(this.detailX, this.detailY, this.detailHeight);
        return;
      }
      const w = this.detailWidth;
      const naturalHeight = this.detailHeight;
      const rightRoom = this.width - right - 2 * DETAIL_GAP;
      const leftRoom = left - 2 * DETAIL_GAP;
      const above = top - 2 * DETAIL_GAP;
      const below = this.height - bottom - 2 * DETAIL_GAP;
      const canSide = rightRoom >= w || leftRoom >= w;
      const minFloor = Math.min(DETAIL_MIN_HEIGHT, Math.max(96, this.height - 2 * DETAIL_GAP));
      if (!canSide && Math.max(above, below) < minFloor) {
        // Neither horizontal nor vertical floating slot has readable height; dock cleanly at bottom-right/left clear of note.
        this.detail.setAttribute('data-fallback-dock', '');
        const maxH = Math.max(96, Math.min(naturalHeight, this.height - 2 * DETAIL_GAP));
        this.limitDetailHeight(maxH < naturalHeight ? maxH : Infinity);
        const dockRight = left + right <= this.width;
        const fx = dockRight ? this.width - w - DETAIL_GAP : DETAIL_GAP;
        const fy = this.height - maxH - DETAIL_GAP;
        this.placeDetailAt(fx, fy, maxH);
        this.detailHoldPosition = false;
        return;
      }
      this.detail.removeAttribute('data-fallback-dock');
      let side = this.detailSide;
      if (!(side === 'right' && rightRoom >= w) && !(side === 'left' && leftRoom >= w)) {
        // Give up a working vertical position only when there is room to spare beside the note.
        const margin = (side === 'above' || side === 'below') && Math.max(above, below) >= naturalHeight ? DETAIL_SIDE_MARGIN : 0;
        if (rightRoom >= w + margin) side = 'right';
        else if (leftRoom >= w + margin) side = 'left';
        else {
          const stayAbove = side === 'above' && above > 0 && above + DETAIL_SIDE_MARGIN >= Math.min(naturalHeight, below);
          const stayBelow = side === 'below' && below > 0 && below + DETAIL_SIDE_MARGIN >= Math.min(naturalHeight, above);
          if (!stayAbove && !stayBelow) side = below >= Math.min(naturalHeight, above) ? 'below' : 'above';
        }
      }
      this.detailSide = side;
      const room = side === 'above' ? above : side === 'below' ? below : Infinity;
      const limit = Math.max(minFloor, Math.floor(room));
      this.limitDetailHeight(limit < naturalHeight ? limit : Infinity);
      const h = Math.min(limit, naturalHeight);
      const x = side === 'right' ? right + DETAIL_GAP : side === 'left' ? left - w - DETAIL_GAP : (left + right - w) / 2;
      const y = side === 'below' ? bottom + DETAIL_GAP : side === 'above' ? top - h - DETAIL_GAP : (top + bottom - h) / 2;
      this.placeDetailAt(x, y, h);
      this.detailHoldPosition = !!mark.longJudgements;
    } finally {
      this.inPositionDetail = false;
    }
  }

  private placeDetailAt(left: number, top: number, height: number): void {
    const x = Math.round(Math.max(DETAIL_GAP, Math.min(this.width - this.detailWidth - DETAIL_GAP, left)));
    const y = Math.round(Math.max(DETAIL_GAP, Math.min(this.height - height - DETAIL_GAP, top)));
    if (this.detailX !== x) {
      this.detailX = x;
      this.detail.style.setProperty('--overview-detail-x', `${x}px`);
    }
    if (this.detailY !== y) {
      this.detailY = y;
      this.detail.style.setProperty('--overview-detail-y', `${y}px`);
    }
  }

  private seek(tick: number): void {
    const model = this.model;
    if (!model) return;
    const end = Math.max(this.host.getDurationMs(), model.chart.finalMsec);
    const ms = model.axis.toMs(tick);
    this.host.seek(Math.max(0, Math.min(end, ms)));
  }

  private activateAt(x: number, y: number, touch = false): void {
    const hit = this.screenHit(x, y, touch, this.hitColumn, this.hitStack);
    const closeDock = (this.compactDetail || touch) && !!this.pinned && !hit?.mark;
    this.mouseX = NaN;
    if (this.pinned && hit?.mark && Math.hypot(x - this.cycleX, y - this.cycleY) <= (touch ? 12 : 5) &&
      this.detailStack.matches(this.hitStack)) {
      this.switchStack(this.detailStack.step(1));
      return;
    }
    if (hit?.mark) {
      if (!this.inspectedBefore) {
        this.inspectedBefore = true;
        try { localStorage.setItem('muniplay.studio.overview-inspected', '1'); }
        catch { /* Storage can be blocked. */ }
        this.syncExport();
      }
      this.detailStack.pin(this.hitStack, this.copy);
      this.stackAnchor = this.detailStack.first;
      this.stackPickX = (x - this.x) / this.scale;
      this.stackPickY = (y - this.y) / this.scale;
      this.stackPickTouch = touch;
      this.cycleX = x;
      this.cycleY = y;
    } else this.detailStack.clear(this.copy);
    this.detailSizeDirty = true;
    this.setPinned(hit?.mark && this.detailStack.first);
    if (this.pinned) this.anchorDetail();
    else if (this.dockInset || this.dockInsetX) {
      this.dockInset = 0;
      this.dockInsetX = 0;
      this.dockSide = null;
      this.constrain();
      this.requestDraw();
    }
    if (!this.inspect(this.pinned)) {
      this.syncDetailPin();
      if (this.pinned) {
        this.positionDetail();
        this.announceDetail();
      }
    }
    if (this.pinned) this.detailCard?.slide?.select(this.slidePositionAt(y, this.hitColumn.index));
    if (!this.pinned && hit && !closeDock) this.seek(hit.resTick);
  }

  private switchStack(mark: OverviewMark | undefined): void {
    if (!mark || !this.pinned) return;
    this.setPinned(mark);
    if (!this.inspect(mark, true, true)) {
      this.detail.toggleAttribute('data-stack', !this.detailStack.element.hidden);
      if (this.detailSizeDirty) this.positionDetail();
      this.announceDetail();
    }
  }

  private refreshPinnedStack(): void {
    const pinned = this.pinned;
    if (!pinned || this.model?.columns[this.detailColumnIndex] !== this.detailColumn) return;
    const hit = this.screenHit(this.x + this.stackPickX * this.scale, this.y + this.stackPickY * this.scale,
      this.stackPickTouch, this.hitColumn, this.hitStack);
    if (this.detailStack.element.hidden && (!hit?.mark || this.hitStack.count < 2)) return;
    for (let i = 0; hit?.mark && i < this.hitStack.count; i++) {
      if (!sameOverviewNote(pinned, this.hitStack.markAt(i))) continue;
      this.detailStack.pin(this.hitStack, this.copy, i);
      this.detailSizeDirty = true;
      this.switchStack(this.detailStack.current);
      return;
    }
    this.detailStack.clear(this.copy);
    this.detail.removeAttribute('data-stack');
    this.detailSizeDirty = true;
    this.announceDetail();
  }

  private announceDetail(): void {
    const status = [this.detailType.textContent, this.detailRole.textContent, this.detailPosition.textContent,
      this.detailStack.position].filter(Boolean).join(' · ');
    if (this.detailStatus.textContent !== status) this.detailStatus.textContent = status;
  }

  private readonly handleKey = (event: KeyboardEvent): void => {
    // Only a modal panel owns the whole keyboard.
    if (!this.inline) event.stopPropagation();
    if (event.key === 'Escape') {
      if (this.settings.open) this.closeSettings();
      else if (!this.inline) this.dismiss();
      else if (this.pinned) this.selectNote(null);
      else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Tab') this.viewport.setAttribute('data-keyboard', '');
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.pinned && !this.settings.open && (event.key === '[' || event.key === ']')) {
      const mark = this.detailStack.step(event.key === '[' ? -1 : 1);
      if (mark) {
        event.preventDefault();
        this.switchStack(mark);
      }
      return;
    }
    if (event.target !== this.canvas) return;
    switch (event.key) {
      case 'ArrowUp': this.pan(0, 64); break;
      case 'ArrowDown': this.pan(0, -64); break;
      case 'ArrowLeft': this.pan(64, 0); break;
      case 'ArrowRight': this.pan(-64, 0); break;
      case '=':
      case '+': this.zoom(1.35, this.width / 2, this.height / 2); break;
      case '-': this.zoom(1 / 1.35, this.width / 2, this.height / 2); break;
      case 'Home': this.fit('height'); break;
      case 'Enter': this.activateAt(this.width / 2, this.height / 2); break;
      default: return;
    }
    this.viewport.setAttribute('data-keyboard', '');
    event.preventDefault();
  };

  private readonly pointerDown = (event: PointerEvent): void => {
    if (!this.model || event.button !== 0 || this.pointers.size >= 2) return;
    if (event.pointerType !== 'mouse') this.clearHover();
    if (this.pointers.size === 0) {
      this.tapX = event.clientX;
      this.tapY = event.clientY;
      this.moved = false;
      this.touchScrollPassThrough = false;
    } else {
      this.moved = true;
      this.touchScrollPassThrough = false;
    }
    this.pointers.set(event.pointerId, event);
    this.syncCanvasTouchAction();
    if (event.pointerType === 'mouse' || this.pointers.size >= 2 || this.canvas.style.touchAction === 'none') {
      this.canvas.setPointerCapture(event.pointerId);
    }
  };

  private readonly pointerMove = (event: PointerEvent): void => {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      if (this.pointers.size === 0 && event.pointerType === 'mouse') this.hoverAt(event);
      return;
    }
    if (this.touchScrollPassThrough) return;
    if (event.pointerType === 'mouse') {
      this.mouseX = event.clientX;
      this.mouseY = event.clientY;
    }
    this.pointers.set(event.pointerId, event);
    if (this.pointers.size === 2) {
      const { left, top } = this.canvas.getBoundingClientRect();
      for (const other of this.pointers.values()) {
        if (other === event) continue;
        const oldDistance = Math.hypot(previous.clientX - other.clientX, previous.clientY - other.clientY);
        const distance = Math.hypot(event.clientX - other.clientX, event.clientY - other.clientY);
        const x = other.clientX / 2 - left;
        const y = other.clientY / 2 - top;
        this.zoom(distance / Math.max(1, oldDistance), x + previous.clientX / 2, y + previous.clientY / 2,
          x + event.clientX / 2, y + event.clientY / 2);
      }
    } else {
      const dx = event.clientX - this.tapX;
      const dy = event.clientY - this.tapY;
      if (!this.moved && Math.hypot(dx, dy) < 6) return;
      if (!this.moved && event.pointerType !== 'mouse' && this.inline &&
          !this.element.hasAttribute('data-fullscreen') && this.grid.height * this.scale <= this.height + 2) {
        if (Math.abs(dy) > Math.abs(dx) * 1.2) {
          this.touchScrollPassThrough = true;
          this.moved = true;
          this.pointers.delete(event.pointerId);
          return;
        }
        try { this.canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      }
      this.pan(event.clientX - (this.moved ? previous.clientX : this.tapX), event.clientY - (this.moved ? previous.clientY : this.tapY));
      this.moved = true;
    }
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    this.touchScrollPassThrough = false;
    const removed = this.pointers.delete(event.pointerId);
    this.syncCanvasTouchAction();
    if (!removed || this.moved) return;
    const { left, top } = this.canvas.getBoundingClientRect();
    this.activateAt(event.clientX - left, event.clientY - top, event.pointerType !== 'mouse');
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    this.touchScrollPassThrough = false;
    this.pointers.delete(event.pointerId);
    this.syncCanvasTouchAction();
  };

  private async savePng(): Promise<void> {
    if (!this.model || this.exportJob || !this.host.metadataReady()) return;
    const meta = this.host.getMetadata();
    const job = this.exportJob = new AbortController();
    this.exportFailed = false;
    this.syncExport();
    try {
      const blob = await this.renderPng(job.signal);
      if (blob) await this.host.saveFile(sanitizeExportFilename(meta.title, meta.difficultyLabel), blob, job.signal);
    } catch {
      if (this.exportJob === job) this.exportFailed = true;
    } finally {
      if (this.exportJob === job) {
        this.exportJob = null;
        this.syncExport();
      }
    }
  }

  /** The whole chart as a PNG with the layers on screen. Null when cancelled or without a chart. */
  async renderPng(signal: AbortSignal): Promise<Blob | null> {
    const model = this.model;
    if (!model) return null;
    const meta = this.host.getMetadata();
    await waitForExportFrame(signal);
    if (signal.aborted) return null;
    this.syncSpritePack();
    // A stalled download must not block the export. The drawn notes are ready by then.
    const deadline = performance.now() + ATLAS_EXPORT_WAIT_MS;
    let jacket: HTMLImageElement | null = null;
    const art = meta.jacketUrl ? loadImage(meta.jacketUrl).then((image) => { jacket = image; }) : null;
    for (;;) {
      // A pack can arrive while the art is baked, which starts the downloads again.
      const remaining = deadline - performance.now();
      const load = remaining > 0 ? this.atlasLoad ?? this.ribbonLoad : null;
      if (load) await waitForExportAtlas(load, remaining, signal);
      else if (this.sprites.ribbonSkin.hasPending && remaining > 0) {
        this.requestDraw();
        await waitForExportFrame(signal);
      } else break;
      if (signal.aborted) return null;
      this.syncSpritePack();
    }
    if (art) await waitForExportAtlas(art, Math.max(1200, deadline - performance.now()), signal);
    if (signal.aborted || model !== this.model) return null;
    const blob = await exportChartOverview(model, this.layers, meta, this.copy, this.sprites, jacket, {
      credit: this.host.getCredit?.(),
      signal,
    });
    return signal.aborted ? null : blob;
  }
}
