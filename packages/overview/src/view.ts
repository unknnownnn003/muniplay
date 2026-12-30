import { DEFAULT_PLAY_OPTIONS, transformChartMirror, type ChartData, type PlayOptions } from '@muniplay/core';
import type { CompareSide, OverviewComparison } from './compare.js';
import type { Layer, Layers } from './draw.js';
import { EMPTY_METADATA } from './host.js';
import type {
  OverviewAssets, OverviewHost, OverviewListener, OverviewMetadata, OverviewPosition, OverviewSelection, OverviewSettings,
} from './host.js';
import styles from './overview.css?inline';
import { OverviewPanel } from './panel.js';
import type { OverviewLocale } from './text.js';
import type { OverviewText } from './text.js';
import baseStyles from './theme.css?inline';
import type { OverviewTheme } from './theme.js';

export interface ChartOverviewOptions {
  chart?: ChartData | null;
  metadata?: Partial<OverviewMetadata>;
  locale?: OverviewLocale;
  /** Game art from `loadOverviewAssets`. Without it the flat skin is drawn. */
  assets?: OverviewAssets | null;
  settings?: Partial<OverviewSettings>;
  layers?: Partial<Layers>;
  mirror?: boolean;
  /** Set to false when the page already names the song. Exported pictures always do. */
  showTitle?: boolean;
  /** Set to false when the page draws its own buttons. Everything they do has a method here. */
  toolbar?: boolean;
  /** Colours, font and corners. */
  theme?: OverviewTheme;
  /** Wording that replaces the built-in text of the locale. */
  text?: Partial<OverviewText>;
  /** Column length in measures. Follows the size of the target when left out. */
  measuresPerColumn?: number;
  /** Judge offsets and preset for the judgement ranges and SLIDE routes. */
  playOptions?: PlayOptions;
  /** Text at the top right of exported pictures. It never shows on the page. */
  credit?: string;
  onSelect?: (selection: OverviewSelection | null) => void;
  /** The user asked to go to a time: a click on empty chart, or the button on a card. */
  onSeek?: (ms: number) => void;
  onSettings?: (settings: OverviewSettings) => void;
  onLayers?: (layers: Layers) => void;
  onMeasuresPerColumn?: (measures: number) => void;
  /** Following the playhead was switched, with the button or because the user moved the picture away. */
  onFollow?: (follow: boolean, by: 'button' | 'pan') => void;
  /** Replaces the browser download of the PNG button. */
  onExport?: (blob: Blob, name: string) => void | Promise<void>;
}

function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** The chart picture as a component. It fills its target, which needs a height, and keeps its styles to itself. */
export class ChartOverviewView {
  private readonly root = document.createElement('div');
  private readonly panel: OverviewPanel;
  private readonly listeners = new Set<OverviewListener>();
  private readonly options: ChartOverviewOptions;
  private source: ChartData | null = null;
  private comparison: OverviewComparison | null = null;
  private chart: ChartData | null = null;
  private metadata: OverviewMetadata;
  private settings: OverviewSettings;
  private ms = 0;

  constructor(target: HTMLElement, options: ChartOverviewOptions = {}) {
    this.options = { ...options };
    this.metadata = { ...EMPTY_METADATA, ...options.metadata };
    this.settings = { skin: 'official', showHeaven: false, showAir: false, ...options.settings };
    const host: OverviewHost = {
      getChart: () => this.chart,
      getAssetPack: () => this.options.assets ?? null,
      getPlayOptions: () => this.options.playOptions ?? DEFAULT_PLAY_OPTIONS,
      getMediaMs: () => this.ms,
      getDurationMs: () => this.chart?.finalMsec ?? 0,
      seek: (ms) => {
        this.setTime(ms);
        this.options.onSeek?.(ms);
      },
      getLocale: () => this.options.locale ?? 'zh-CN',
      getMetadata: () => this.metadata,
      metadataReady: () => true,
      getSettings: () => this.settings,
      updateSettings: (change) => {
        this.setSettings(change);
        this.options.onSettings?.(this.settings);
      },
      saveFile: async (name, blob) => {
        if (this.options.onExport) await this.options.onExport(blob, name);
        else download(name, blob);
      },
      getCredit: () => this.options.credit,
      getTheme: () => this.options.theme,
      getText: () => this.options.text,
      layersChanged: (layers) => this.options.onLayers?.(layers),
      columnsChanged: (measures) => {
        this.options.measuresPerColumn = measures;
        this.options.onMeasuresPerColumn?.(measures);
      },
      followChanged: (follow, by) => this.options.onFollow?.(follow, by),
      selected: (selection) => this.options.onSelect?.(selection),
      subscribe: (listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      },
    };
    this.panel = new OverviewPanel(host, true);
    this.panel.element.toggleAttribute('data-untitled', options.showTitle === false);
    this.panel.element.toggleAttribute('data-bare', options.toolbar === false);
    this.panel.updateTheme();
    if (options.measuresPerColumn) this.panel.setColumns(options.measuresPerColumn);
    for (const [layer, on] of Object.entries(options.layers ?? {})) if (on !== undefined) this.panel.setLayer(layer as Layer, on);
    const style = document.createElement('style');
    style.textContent = baseStyles + styles;
    this.root.attachShadow({ mode: 'open' }).append(style, this.panel.element);
    target.append(this.root);
    this.setChart(options.chart ?? null);
    this.panel.open(null);
  }

  /** Shows another chart. The metadata is replaced only when given. */
  setChart(chart: ChartData | null, metadata?: Partial<OverviewMetadata>): void {
    this.source = chart;
    this.chart = chart && this.options.mirror ? transformChartMirror(chart) : chart;
    if (this.comparison) {
      this.comparison = null;
      this.panel.setComparison(null);
    }
    if (metadata) {
      this.metadata = { ...EMPTY_METADATA, ...metadata };
      this.notify((listener) => listener.metadata());
    }
    this.notify((listener) => listener.chart());
  }

  /**
   * Shows what changed between two revisions, with switches for either side and steps through the changes.
   * `null` returns to the chart. The panel stays mirrored when the view is.
   */
  setComparison(comparison: OverviewComparison | null, side: CompareSide = 'both'): void {
    this.comparison = comparison;
    this.panel.setComparison(this.shownComparison(), side);
  }

  private shownComparison(): OverviewComparison | null {
    const { comparison } = this;
    // Lanes differ in a mirrored chart, so its difference is computed again.
    return comparison && this.options.mirror ? {
      ...comparison, before: transformChartMirror(comparison.before), after: transformChartMirror(comparison.after), diff: undefined,
    } : comparison;
  }

  setCompareSide(side: CompareSide): void { this.panel.setCompareSide(side); }
  /** The difference on screen and the region last stepped to, or null. */
  getComparison(): ReturnType<OverviewPanel['getComparison']> { return this.panel.getComparison(); }
  showRegion(index: number): void { this.panel.showRegion(index); }

  setMetadata(metadata: Partial<OverviewMetadata>): void {
    this.metadata = { ...this.metadata, ...metadata };
    this.notify((listener) => listener.metadata());
  }

  setLocale(locale: OverviewLocale): void {
    this.options.locale = locale;
    this.notify((listener) => listener.metadata());
  }

  /** The panel picks up new art by itself within half a second. */
  setAssets(assets: OverviewAssets | null): void {
    this.options.assets = assets;
  }

  setPlayOptions(playOptions: PlayOptions): void {
    this.options.playOptions = playOptions;
    this.notify((listener) => listener.options());
  }

  /** Mirrors the chart. Place and zoom stay. */
  setMirror(mirror: boolean): void {
    if (!!this.options.mirror === mirror) return;
    this.options.mirror = mirror;
    this.chart = this.source && mirror ? transformChartMirror(this.source) : this.source;
    this.panel.mirrored(this.shownComparison());
  }

  setSettings(change: Partial<OverviewSettings>): void {
    const previous = this.settings;
    this.settings = { ...previous, ...change };
    this.notify((listener) => listener.settings(this.settings, previous));
  }

  setTheme(theme: OverviewTheme | undefined): void {
    this.options.theme = theme;
    this.panel.updateTheme();
  }

  setMeasuresPerColumn(measures: number | null): void { this.panel.setColumns(measures); }
  /** Keeps the playhead in view while `setTime` moves it. Moving the picture by hand switches this off. */
  setFollow(follow: boolean): void { this.panel.setFollow(follow); }
  setLayer(layer: Layer, on: boolean): void { this.panel.setLayer(layer, on); }
  getLayers(): Layers { return { ...this.panel.getLayers() }; }

  /** Moves the playhead, for example on every frame of a preview. */
  setTime(ms: number): void {
    this.ms = ms;
    for (const listener of this.listeners) listener.time(ms);
  }

  /** Scrolls the view to a time. */
  showTime(ms: number): void { this.panel.showTime(ms); }
  /** The time in the middle of the view. */
  centerTime(): number | null { return this.panel.centerTime(); }
  fit(mode: 'height' | 'whole' = 'height'): void { this.panel.fitView(mode); }
  zoomBy(factor: number): void { this.panel.zoomBy(factor); }
  selectNote(noteId: number | null): boolean { return this.panel.selectNote(noteId); }
  timeToPosition(ms: number): OverviewPosition | null { return this.panel.timeToPosition(ms); }
  positionToTime(measure: number, beat = 1): number | null { return this.panel.positionToTime(measure, beat); }
  positionAtPoint(clientX: number, clientY: number): OverviewPosition | null { return this.panel.positionAtPoint(clientX, clientY); }

  async exportPng(signal: AbortSignal = new AbortController().signal): Promise<Blob | null> {
    return this.panel.renderPng(signal);
  }

  destroy(): void {
    this.panel.dismiss();
    this.listeners.clear();
    this.root.remove();
  }

  private notify(call: (listener: OverviewListener) => void): void {
    for (const listener of this.listeners) call(listener);
  }
}
