import {
  JUDGE_GRADE_COLORS, JUDGE_TIMING_PRESETS, MS_PER_FRAME, PLAY_OPTION_SPEED_TABLE,
  selectAirWindow, selectTapWindow, type ChartData,
} from '@muniplay/core';
import {
  ChartOverviewView, DEFAULT_OVERVIEW_LAYERS, applyTheme, loadOverviewAssets, type Layers, type OverviewAssets,
  type OverviewLocale, type OverviewMetadata, type OverviewText, type OverviewTheme,
} from '@muniplay/overview';
import type { MuniPlayerElement } from '@muniplay/player';
import baseStyles from '../../../packages/overview/src/theme.css?inline';
import { songStage } from './catalog.js';
import { ChartRequestError, chartId, keyFrom, loadChart, loadSong, type ChartRevision, type ChartSource, type Song, type SongChart } from './chart.js';
import {
  DEFAULT_VIEWER_SETTINGS, FIELD_INFO, FIELD_WALLS, GUIDE_LINES, playOptionsOf, readViewerSettings, type ViewerSettings,
} from './viewer-settings.js';
import { SongList, type SongListOptions } from './song-list.js';
import { createStepper, readNumber, type StepperOptions } from './stepper.js';
import { fill, viewerText, type ViewerText } from './viewer-text.js';
import styles from './viewer.css?inline';

export type ViewerView = 'chart' | 'preview';
export type ViewerFullscreenMode = 'module' | 'preview';
export type ViewerFullscreenMethod = 'native' | 'popover' | 'pseudo';

export interface ViewerFullscreenState {
  readonly active: boolean;
  readonly mode: ViewerFullscreenMode | null;
  readonly method: ViewerFullscreenMethod | null;
}

export interface ChartViewerOptions {
  /** Folder of the kit, with `assets/`, `charts/` and `songs/`. */
  baseUrl: string;
  /** Optional, separately published stage and HUD folder under assets/. */
  previewAssets?: string;
  /** Address of the key endpoint. */
  keyUrl: string;
  /** Address of the music of a song, or null without music. */
  musicUrl(song: Song): string | null;
  /** Square picture of a song for the exported image. Another origin has to allow it with CORS headers. */
  jacketUrl?(song: Song): string | null;
  locale?: OverviewLocale;
  theme?: OverviewTheme;
  /** Set to false when the page names the song itself. */
  showTitle?: boolean;
  /** Set to false to hide the zoom, layer and export buttons of the picture. `getOverview()` has a method for each. */
  toolbar?: boolean;
  /** Set to true when the viewer occupies the full browser viewport edge-to-edge (applies hardware safe-area insets). */
  fullBleed?: boolean;
  /** Wording that replaces the text of the locale. */
  text?: Partial<ViewerText>;
  overviewText?: Partial<OverviewText>;
  /** Text on the right of the heading of exported pictures, below the BPM. */
  credit?: string;
  /** Shows a button that lists the songs. Leave it out when the page has a search of its own and calls `open()`. */
  songList?: SongListOptions | boolean;
  /** Settings from an earlier visit. Bad or missing values fall back to the defaults. */
  settings?: unknown;
  /** The user changed a setting. Store the object and hand it back as `settings` next time. */
  onSettings?(settings: ViewerSettings): void;
  /** Another chart, version or view is open, for the address bar or a heading of the page. */
  onChange?(state: ViewerState): void;
  /** Notifies host pages when fullscreen state changes (e.g. to relax ancestor `transform`/`overflow` on iOS 15–16). */
  onFullscreenChange?(state: ViewerFullscreenState): void;
  onExport?(blob: Blob, name: string): void | Promise<void>;
}

export interface ViewerTarget {
  /** `0063_03`. Or give the song and the difficulty. */
  id?: string;
  musicId?: number | string;
  /** 0 BASIC to 4 ULTIMA, 5 WORLD'S END. The nearest one opens when the song has no such chart. */
  difficulty?: number;
  /** The newest one when left out. */
  revision?: string;
  compare?: boolean;
  mirror?: boolean;
  view?: ViewerView;
  ms?: number;
}

export interface ViewerState {
  readonly song: Song;
  readonly chart: SongChart;
  readonly revision: ChartRevision;
  readonly compare: boolean;
  readonly mirror: boolean;
  readonly view: ViewerView;
}

const DIFFICULTIES = ['BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'ULTIMA', "WORLD'S END"];
const SHORT_DIFFICULTIES = ['BAS', 'ADV', 'EXP', 'MAS', 'ULT', 'WE'];
const SETTINGS_ICON = 'M6.81 3.04L6.94 0.98L9.06 0.98L9.19 3.04L10.67 3.65L12.21 2.29L13.71 3.79L12.35 5.33L12.96 6.81L15.02 6.94L15.02 9.06L12.96 9.19L12.35 10.67L13.71 12.21L12.21 13.71L10.67 12.35L9.19 12.96L9.06 15.02L6.94 15.02L6.81 12.96L5.33 12.35L3.79 13.71L2.29 12.21L3.65 10.67L3.04 9.19L0.98 9.06L0.98 6.94L3.04 6.81L3.65 5.33L2.29 3.79L3.79 2.29L5.33 3.65ZM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Z';
const PLAY_ICON = 'M5 3.2v9.6L12.6 8Z';
const PAUSE_ICON = 'M5.2 3.4v9.2M10.8 3.4v9.2';
const CLOSE_ICON = 'M4 4l8 8m0-8-8 8';
const EXPAND_ICON = 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10';
const SHRINK_ICON = 'M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5';
const CINEMA_IDLE_MS = 2500;

type Attributes = Record<string, string | boolean>;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', attributes: Attributes = {}): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) element.setAttribute(name, '');
    else if (value !== false) element.setAttribute(name, value);
  }
  return element;
}

function icon(path: string, filled = false): string {
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="${filled ? 'currentColor' : 'none'}" fill-rule="evenodd" stroke="currentColor" stroke-width="${filled ? 0.8 : 1.6}"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

/** The step of the game nearest to a typed speed. */
function speedIndex(typed: string): number | null {
  if (/^s(?:onic)?$/i.test(typed)) return PLAY_OPTION_SPEED_TABLE.length - 1;
  const speed = readNumber(typed);
  if (speed === null) return null;
  let best = 0;
  PLAY_OPTION_SPEED_TABLE.forEach(({ display }, i) => {
    if (typeof display === 'number' && Math.abs(display - speed) < Math.abs(Number(PLAY_OPTION_SPEED_TABLE[best].display) - speed)) best = i;
  });
  return best;
}

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** What the user opens a chart with: the picture, the preview, the comparison of versions, playback and settings. */
export class ChartViewer {
  private readonly root = make('div');
  private readonly element = make('section', 'chart-overview viewer');
  private readonly title = make('h2', 'title');
  private readonly artist = make('p', 'artist');
  private readonly difficulties = make('div', 'group difficulties', { role: 'group' });
  private readonly picks = make('div', 'picks', { hidden: true });
  private readonly revisions = make('select', 'btn revisions');
  private readonly compareButton = make('button', 'btn compare', { type: 'button', 'aria-pressed': 'false' });
  private readonly mirrorButton = make('button', 'btn', { type: 'button', 'aria-pressed': 'false' });
  private readonly views = make('div', 'group views', { role: 'group' });
  private readonly headFullscreenButton = make('button', 'btn icon', { type: 'button', 'aria-pressed': 'false' });
  private readonly transportFullscreenButton = make('button', 'btn icon', { type: 'button', 'aria-pressed': 'false' });
  private readonly cinemaPill = make('button', 'btn cinema-pill', { type: 'button' });
  private readonly note = make('div', 'note', { role: 'status', hidden: true });
  private readonly noteText = make('span');
  private readonly retry = make('button', 'btn', { type: 'button' });
  private readonly noteDismiss = make('button', 'btn note-dismiss', { type: 'button', hidden: true });
  private readonly body = make('div', 'body');
  private readonly chartStage = make('div', 'stage', { hidden: true });
  private readonly previewStage = make('div', 'stage preview', { hidden: true });
  private readonly judgeLegend = make('aside', 'judge-legend', { hidden: true });
  private readonly transport = make('footer', 'transport');
  private readonly playButton = make('button', 'btn play', { type: 'button' });
  private readonly seekBar = make('input', 'seek', { type: 'range', min: '0', max: '1', step: 'any', value: '0' });
  private readonly time = make('span', 'time');
  private readonly settingsButton = make('button', 'btn icon', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
  private readonly sheet = make('div', 'sheet', { role: 'dialog', hidden: true, tabindex: '-1' });
  private readonly pickButton = make('button', 'btn pick', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
  private readonly songList: SongList | null;
  private readonly source: ChartSource;
  private readonly text: ViewerText;
  private readonly locale: OverviewLocale;
  private settings: ViewerSettings;
  private activeSong: Song | null = null;
  private state: { song: Song; chart: SongChart; revision: ChartRevision } | null = null;
  private data: ChartData | null = null;
  private compare = false;
  private mirror = false;
  private view: ViewerView = 'chart';
  private job = new AbortController();
  private previewJob = new AbortController();
  /** What each part has to say. A message about the chart covers those of the views. */
  private readonly notes: Partial<Record<'load' | ViewerView, { message: string; again?: () => void; dismissible?: boolean }>> = {};
  /** Chart, revision and comparison of the picture, and chart and revision of `data`. */
  private shown = '';
  private dataKey = '';
  private overview: ChartOverviewView | null = null;
  private assets: Promise<OverviewAssets | null> | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private fullscreenMode: ViewerFullscreenMode | null = null;
  private fullscreenMethod: ViewerFullscreenMethod | null = null;
  private savedBodyOverflow = '';
  private orientationLocked = false;
  private cinemaIdleTimer = 0;

  private readonly audio = new Audio();
  private readonly silence = { ms: 0, since: 0, running: false };
  private audioUsable = false;
  private playing = false;
  /** Playback waits for the preview to load. */
  private resume = false;
  /** Grows with every start and stop, so that late answers of the browser are recognised. */
  private playRequest = 0;
  private frame = 0;
  private seekFrame = 0;
  private pendingSeekMs: number | null = null;
  private ms = 0;
  private smooth = { ms: 0, at: 0 };
  private player: MuniPlayerElement | null = null;
  private playerLoad: Promise<void> | null = null;
  private playerChart = '';
  private plainPack: import('./player.js').GameAssetPack | null = null;
  private stage: string | null = null;
  private hud = false;
  private pendingVisual?: 'stage' | 'hud';
  private failedVisual?: 'stage' | 'hud';
  /** Address of the music in the player. Undefined when unknown. */
  private playerMusic: string | null | undefined;
  private destroyed = false;
  private settingsTimer = 0;
  private pendingSettings: ViewerSettings | null = null;

  constructor(target: HTMLElement, private readonly options: ChartViewerOptions) {
    this.locale = options.locale ?? 'zh-CN';
    this.text = { ...viewerText(this.locale), ...options.text };
    this.settings = readViewerSettings(options.settings);
    this.source = { baseUrl: `${options.baseUrl.replace(/\/+$/, '')}/charts`, getKey: keyFrom(options.keyUrl) };
    const { songList } = options;
    this.songList = songList ? new SongList(options.baseUrl, this.text, songList === true ? {} : songList,
      () => this.state?.song.id ?? this.activeSong?.id, (musicId, difficulty) => void this.open({ musicId, difficulty })) : null;
    this.audio.preload = 'none';
    this.applyPlayback();
    this.build();
    this.listen();
    applyTheme(this.element, options.theme);
    const style = document.createElement('style');
    style.textContent = baseStyles + styles;
    this.root.attachShadow({ mode: 'open' }).append(style, this.element);
    target.append(this.root);
    this.observeContainer(target);
  }

  /* Public */

  /** Opens a chart directly. Resolves to false when it does not exist or did not load. */
  async open(target: ViewerTarget): Promise<boolean> {
    const songId = target.id?.split('_')[0] ?? target.musicId;
    if (songId === undefined) throw new TypeError('Give the id of a chart or the id of a song');
    const wanted = target.id ? Number(target.id.split('_')[1]) : target.difficulty ?? 3;
    const signal = this.start();
    const again = () => void this.open(target);
    this.say('load', this.text.loadingChart);
    // The key and the file of a known version need not wait for the song.
    if (target.revision) void loadChart(this.source, target.id ?? chartId(songId, wanted), target.revision, signal).catch(() => {});
    this.assets ??= loadOverviewAssets(`${this.options.baseUrl.replace(/\/+$/, '')}/assets`);
    let song = this.activeSong;
    try {
      if (!song || Number(song.id) !== Number(songId)) song = await loadSong(this.options.baseUrl, songId, signal);
    } catch (error) {
      if (!signal.aborted) this.fail(error, again);
      return false;
    }
    if (signal.aborted) return false;
    const { charts } = song;
    const chart = charts.find(({ difficulty }) => difficulty === wanted) ??
      [...charts].sort((a, b) => Math.abs(a.difficulty - wanted) - Math.abs(b.difficulty - wanted) || b.difficulty - a.difficulty)[0];
    if (song !== this.activeSong) this.useSong(song);
    this.compare = !!target.compare;
    if (target.mirror !== undefined) this.setMirror(target.mirror);
    if (target.view) this.switchView(target.view);
    return this.show(song, chart, target.revision, target.ms);
  }

  /** Opens the list of songs, for a page that starts without a chart. Needs the `songList` option. */
  openSongList(): void {
    if (!this.songList) return;
    if (!this.sheet.hidden) this.toggleSettings(false);
    void this.songList.open();
    this.pickButton.setAttribute('aria-expanded', 'true');
  }

  getState(): ViewerState | null {
    return this.state && { ...this.state, compare: this.compare, mirror: this.mirror, view: this.view };
  }

  getSettings(): ViewerSettings {
    return { ...this.settings, judgeRanges: { ...this.settings.judgeRanges }, layers: { ...this.settings.layers } };
  }

  /** Replaces settings, for example when those of the account arrive late. Does not call `onSettings`. */
  setSettings(change: Partial<ViewerSettings>): void {
    const old = this.settings;
    const settings = this.settings = readViewerSettings({ ...old, ...change });
    this.applyPlayback();
    this.renderSettings();
    const { overview } = this;
    if (!overview) return;
    overview.setSettings({ skin: settings.skin, showHeaven: settings.showHeaven, showAir: settings.showAir });
    for (const [layer, on] of Object.entries({ ...DEFAULT_OVERVIEW_LAYERS, ...settings.layers })) overview.setLayer(layer as keyof Layers, on);
    if (settings.follow !== old.follow) overview.setFollow(settings.follow);
    if (settings.measuresPerColumn !== old.measuresPerColumn) overview.setMeasuresPerColumn(settings.measuresPerColumn);
  }

  setTheme(theme: OverviewTheme | undefined): void {
    this.options.theme = theme;
    applyTheme(this.element, theme);
    this.overview?.setTheme(theme);
  }

  setView(view: ViewerView): void {
    if (this.view === view) return;
    // Synchronously unlock WebAudio inside the user gesture before async preview fetches expire activation.
    if (view === 'preview' && (this.playing || this.resume) && this.player?.player) {
      void this.player.player.getAudioEngine().unlock();
    }
    if (view === 'chart' && this.fullscreenMode === 'preview') {
      this.fullscreenMode = 'module';
      this.unlockOrientation();
      this.syncFullscreenUi();
    }
    this.switchView(view);
    this.changed();
    if (!this.data) return;
    if (view === 'chart') {
      this.seek(this.ms);
      this.overview?.showTime(this.ms);
    }
    void this.goOn();
  }

  isFullscreen(): boolean {
    return this.fullscreenMethod !== null;
  }

  getFullscreenMode(): ViewerFullscreenMode | null {
    return this.fullscreenMode;
  }

  async enterFullscreen(mode: ViewerFullscreenMode = this.view === 'preview' ? 'preview' : 'module'): Promise<void> {
    if (this.destroyed) return;
    if (mode === 'preview' && this.view !== 'preview') {
      this.setView('preview');
    }
    if (this.fullscreenMethod !== null) {
      if (this.fullscreenMode !== mode) {
        this.fullscreenMode = mode;
        if (mode === 'preview') this.tryLockLandscape();
        else this.unlockOrientation();
        this.syncFullscreenUi();
        this.notifyFullscreen();
      }
      return;
    }

    const doc = typeof document !== 'undefined'
      ? (document as Document & { webkitFullscreenEnabled?: boolean })
      : undefined;
    const host = this.root as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const canNative = Boolean(doc && (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) &&
      (typeof host.requestFullscreen === 'function' || typeof host.webkitRequestFullscreen === 'function'));

    let method: ViewerFullscreenMethod | null = null;
    if (canNative) {
      try {
        if (typeof host.requestFullscreen === 'function') await host.requestFullscreen();
        else await host.webkitRequestFullscreen!();
        method = 'native';
      } catch {
        method = null;
      }
    }

    if (!method) {
      const popEl = this.element as HTMLElement & { showPopover?: () => void };
      if (typeof popEl.showPopover === 'function') {
        try {
          const songOpen = Boolean(this.songList?.dialog.open);
          if (songOpen) this.songList!.dialog.close();
          this.element.setAttribute('popover', 'manual');
          popEl.showPopover();
          if (songOpen) void this.songList!.open();
          method = 'popover';
        } catch {
          this.element.removeAttribute('popover');
          method = null;
        }
      }
    }

    if (!method) {
      method = 'pseudo';
    }

    this.fullscreenMethod = method;
    this.fullscreenMode = mode;
    if (method !== 'native' && typeof document !== 'undefined') {
      this.savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      document.addEventListener('keydown', this.onGlobalFullscreenKey, true);
    }
    if (mode === 'preview') this.tryLockLandscape();
    this.syncFullscreenUi();
    this.notifyFullscreen();
  }

  async exitFullscreen(): Promise<void> {
    const method = this.fullscreenMethod;
    if (!method) return;
    this.clearCinemaIdle();
    this.unlockOrientation();
    this.fullscreenMethod = null;
    this.fullscreenMode = null;

    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', this.onGlobalFullscreenKey, true);
      if (method !== 'native') {
        document.body.style.overflow = this.savedBodyOverflow;
      }
    }

    if (method === 'native' && typeof document !== 'undefined') {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      if (active === this.root) {
        try {
          if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
          else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
        } catch {
          // ignore
        }
      }
    } else if (method === 'popover') {
      const popEl = this.element as HTMLElement & { hidePopover?: () => void };
      try { popEl.hidePopover?.(); } catch { /* ignore */ }
      this.element.removeAttribute('popover');
    }

    this.syncFullscreenUi();
    this.notifyFullscreen();
  }

  async toggleFullscreen(mode?: ViewerFullscreenMode): Promise<void> {
    if (this.isFullscreen()) {
      if (mode && this.fullscreenMode !== mode) {
        await this.enterFullscreen(mode);
      } else {
        await this.exitFullscreen();
      }
      return;
    }
    await this.enterFullscreen(mode);
  }

  /** Stops the old view. `resume` remembers that it was playing. */
  private switchView(view: ViewerView): void {
    if (this.view === view) return;
    const playing = this.playing || this.resume;
    this.pause();
    this.resume = playing;
    this.previewJob.abort();
    this.view = view;
    this.renderNote();
    this.syncView();
  }

  /** Hands the chart to the view on screen and plays it there if it was playing before. */
  private goOn(): Promise<void> | void {
    const playing = this.playing || this.resume;
    if (this.view === 'preview') return this.openPreview(playing);
    this.resume = false;
    if (playing) this.play();
  }

  private setMirror(on: boolean): void {
    this.mirror = on;
    this.mirrorButton.setAttribute('aria-pressed', String(on));
    this.overview?.setMirror(on);
    this.player?.setPlayOptions({ mirror: on });
  }

  play(): void {
    if (!this.data || this.playing) return;
    if (this.view === 'preview') {
      if (!this.player || this.playerChart !== this.dataKey) {
        this.resume = true;
        return;
      }
      const request = ++this.playRequest;
      this.setPlaying(true);
      void this.player.play().catch(() => { if (request === this.playRequest) this.setPlaying(false); });
      return;
    }
    if (this.ms >= this.duration() - 50) this.seek(0);
    this.overview?.setFollow(this.settings.follow);
    this.setPlaying(true);
    this.startMusic();
  }

  /** The chart can be longer than its music. Past the end a clock without sound takes over. */
  private get silentHere(): boolean {
    return !this.audioUsable || this.ms >= this.audio.duration * 1000 - 20;
  }

  private startMusic(): void {
    const request = ++this.playRequest;
    if (this.silentHere) {
      this.startSilence();
      this.audio.pause();
      return;
    }
    this.silence.running = false;
    void this.audio.play().catch(() => {
      if (request !== this.playRequest || this.silence.running) return;
      // The music is missing, not the permission to play: go on without it.
      if (this.audio.error) this.startSilence();
      else this.setPlaying(false);
    });
  }

  pause(): void {
    this.playRequest++;
    this.resume = false;
    if (this.silence.running) this.ms = this.now();
    this.silence.running = false;
    this.audio.pause();
    this.player?.pause();
    this.setPlaying(false);
  }

  seek(ms: number): void {
    const at = Math.max(0, Math.min(this.duration(), ms));
    this.ms = at;
    if (this.view === 'chart') {
      this.smooth = { ms: at, at: performance.now() };
      if (this.audioUsable) this.audio.currentTime = at / 1000;
      if (this.playing && (this.silence.running || this.silentHere)) this.startMusic();
    } else if (this.player && this.playerChart) this.player.seek(at);
    this.syncTime();
  }

  exportPng(signal?: AbortSignal): Promise<Blob | null> {
    return this.overview ? this.overview.exportPng(signal) : Promise.resolve(null);
  }

  /** The picture, for bookmarks and anything else its own methods offer. Null before the first chart. */
  getOverview(): ChartOverviewView | null { return this.overview; }

  destroy(): void {
    this.destroyed = true;
    void this.exitFullscreen();
    if (this.seekFrame) {
      cancelAnimationFrame(this.seekFrame);
      this.seekFrame = 0;
    }
    if (this.settingsTimer) {
      window.clearTimeout(this.settingsTimer);
      this.reportSettings();
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', this.onNativeFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', this.onNativeFullscreenChange);
      document.removeEventListener('keydown', this.onGlobalFullscreenKey, true);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.job.abort();
    this.previewJob.abort();
    this.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.songList?.destroy();
    this.overview?.destroy();
    this.player?.remove();
    this.root.remove();
  }

  /* Structure */

  private build(): void {
    const { text } = this;
    if (this.options.fullBleed) this.element.setAttribute('data-full-bleed', '');
    const head = make('header', 'head');
    const song = make('div', 'song');
    song.append(this.title, this.artist);
    song.hidden = this.options.showTitle === false;
    this.revisions.setAttribute('aria-label', text.revision);
    const compareLong = make('span', 'compare-long');
    compareLong.textContent = text.compare;
    const compareShort = make('span', 'compare-short');
    compareShort.textContent = text.compareCompact;
    this.compareButton.append(compareLong, compareShort);
    this.compareButton.title = text.compare;
    this.mirrorButton.textContent = text.mirror;
    for (const view of ['chart', 'preview'] as const) {
      const button = make('button', 'btn', { type: 'button', 'data-view': view });
      button.textContent = text[view];
      button.addEventListener('click', () => this.setView(view));
      this.views.append(button);
    }
    // Starts the big downloads while the pointer is still on its way.
    this.views.lastElementChild!.addEventListener('pointerenter', () => { if (this.data) void this.loadPlayer().catch(() => {}); }, { once: true });
    const { picks } = this;
    picks.append(this.difficulties, this.revisions, this.compareButton, this.mirrorButton);
    const headEnd = make('div', 'head-end');
    headEnd.append(this.views, this.headFullscreenButton);
    head.append(song, picks, headEnd);
    if (this.songList) {
      const { dialog } = this.songList;
      const pick = this.pickButton;
      pick.textContent = text.songs;
      pick.addEventListener('click', () => this.openSongList());
      dialog.addEventListener('close', () => pick.setAttribute('aria-expanded', String(dialog.open)));
      head.prepend(pick);
      this.element.append(dialog);
      this.title.textContent = text.songsHint;
    }
    this.retry.textContent = text.retry;
    this.retry.hidden = true;
    this.noteDismiss.innerHTML = icon(CLOSE_ICON);
    this.noteDismiss.title = text.songsClose;
    this.noteDismiss.setAttribute('aria-label', text.songsClose);
    const noteCard = make('div', 'note-card');
    noteCard.append(this.noteText, this.retry, this.noteDismiss);
    this.note.append(noteCard);

    this.cinemaPill.innerHTML = `${icon(EXPAND_ICON)}<span>${text.previewFullscreen}</span>`;
    this.previewStage.append(this.judgeLegend);
    const { body } = this;
    body.append(this.chartStage, this.previewStage, this.cinemaPill, this.note, this.sheet);

    this.seekBar.setAttribute('aria-label', text.position);
    this.settingsButton.innerHTML = icon(SETTINGS_ICON, true);
    this.settingsButton.title = text.settings;
    this.settingsButton.setAttribute('aria-label', text.settings);
    this.transport.append(this.playButton, this.seekBar, this.time, this.settingsButton, this.transportFullscreenButton);
    this.element.prepend(head, body, this.transport);
    this.setPlaying(false);
    this.syncFullscreenUi();
    this.syncView();
    this.syncTime();
  }

  private observeContainer(hostTarget: HTMLElement): void {
    const update = (w: number, h: number) => {
      if (this.destroyed || w <= 0) return;
      const coarse = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
      this.element.toggleAttribute('data-medium', w <= 1000);
      this.element.toggleAttribute('data-compact', w <= 720 || (coarse && w <= 860));
      this.element.toggleAttribute('data-narrow', w <= 400);
      this.element.toggleAttribute('data-short', h > 0 && h <= 500 && w > h);
      this.element.toggleAttribute('data-portrait-preview', h > 0 && w < h * 0.96);
      this.element.toggleAttribute('data-ultrawide', h > 0 && (w - (h * 16) / 9) >= 680);
      this.element.toggleAttribute('data-has-height', h >= 180);
      if (!this.options.fullBleed && typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
        const bleed = Math.abs(w - window.innerWidth) <= 2 && Math.abs(h - window.innerHeight) <= 2;
        this.element.toggleAttribute('data-full-bleed', bleed);
      }
    };
    const rect = hostTarget.getBoundingClientRect?.();
    if (rect && rect.width > 0) update(rect.width, rect.height);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          update(entry.contentRect.width, entry.contentRect.height);
        }
      });
      this.resizeObserver.observe(this.element);
    }
  }

  private listen(): void {
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', this.onNativeFullscreenChange);
      document.addEventListener('webkitfullscreenchange', this.onNativeFullscreenChange);
    }
    this.headFullscreenButton.addEventListener('click', () => void this.toggleFullscreen('module'));
    this.transportFullscreenButton.addEventListener('click', () =>
      void this.toggleFullscreen(this.view === 'preview' ? 'preview' : 'module'));
    this.cinemaPill.addEventListener('click', () => void this.enterFullscreen('preview'));
    this.noteDismiss.addEventListener('click', () => {
      this.notes[this.view] = undefined;
      this.renderNote();
    });
    this.retry.addEventListener('click', () => this.currentNote()?.again?.());
    this.revisions.addEventListener('change', () => {
      if (this.state) void this.show(this.state.song, this.state.chart, this.revisions.value);
    });
    this.compareButton.addEventListener('click', () => {
      if (!this.state) return;
      this.compare = !this.compare;
      const { song, chart, revision } = this.state;
      void this.show(song, chart, revision.revision);
    });
    this.mirrorButton.addEventListener('click', () => {
      this.setMirror(!this.mirror);
      this.changed();
    });
    this.playButton.addEventListener('click', () => (this.playing ? this.pause() : this.play()));
    this.seekBar.addEventListener('input', () => {
      const target = Number(this.seekBar.value);
      if (this.view === 'preview' && this.player && this.playerChart) {
        this.pendingSeekMs = target;
        if (!this.seekFrame) {
          this.seekFrame = requestAnimationFrame(() => {
            this.seekFrame = 0;
            if (this.pendingSeekMs !== null) {
              const next = this.pendingSeekMs;
              this.pendingSeekMs = null;
              this.seek(next);
            }
          });
        }
        return;
      }
      this.seek(target);
    });
    this.settingsButton.addEventListener('click', () => this.toggleSettings(this.sheet.hidden));
    this.element.addEventListener('pointermove', this.wakeCinemaControls, { passive: true });
    this.element.addEventListener('pointerdown', this.wakeCinemaControls, { passive: true });
    this.previewStage.addEventListener('click', () => {
      if (this.fullscreenMode === 'preview') this.wakeCinemaControls();
    });
    this.transport.addEventListener('focusin', this.wakeCinemaControls);
    this.element.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        if (!this.sheet.hidden) {
          event.preventDefault();
          event.stopPropagation();
          this.toggleSettings(false);
          return;
        }
        if (this.fullscreenMethod && this.fullscreenMethod !== 'native') {
          event.preventDefault();
          event.stopPropagation();
          void this.exitFullscreen();
        }
        return;
      }
      const origin = event.composedPath()[0];
      const el = origin instanceof Element ? origin : null;
      if (event.key === ' ') {
        if (el?.closest('button, input, select, textarea, a, [contenteditable="true"], [role="slider"]')) return;
        event.preventDefault();
        this.playButton.click();
        return;
      }
      if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (el?.closest('input, select, textarea, [contenteditable="true"]')) return;
        event.preventDefault();
        void this.toggleFullscreen(this.view === 'preview' ? 'preview' : 'module');
      }
    });
    this.audio.addEventListener('error', () => {
      if (!this.audio.getAttribute('src')) return;
      this.audioUsable = false;
      this.say('chart', this.text.musicFailed, undefined, true);
      if (this.playing && this.view === 'chart') this.startSilence();
      this.syncTime();
    });
    this.audio.addEventListener('ended', () => {
      if (this.view !== 'chart' || !this.playing) return;
      this.ms = Math.max(this.ms, this.audio.duration * 1000 || 0);
      // Notes can go on after the music.
      if (this.ms < (this.data?.finalMsec ?? 0)) this.startSilence();
      else this.pause();
    });
    this.audio.addEventListener('durationchange', () => this.syncTime());
    this.audio.addEventListener('pause', () => {
      // A headset or the system can pause the music on its own.
      const { audio } = this;
      if (this.playing && this.view === 'chart' && this.audioUsable && !this.silence.running && audio.paused && !audio.ended) this.pause();
    });
  }

  private readonly onNativeFullscreenChange = (): void => {
    if (this.destroyed || this.fullscreenMethod !== 'native' || typeof document === 'undefined') return;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (active !== this.root) {
      this.clearCinemaIdle();
      this.unlockOrientation();
      this.fullscreenMethod = null;
      this.fullscreenMode = null;
      this.syncFullscreenUi();
      this.notifyFullscreen();
    }
  };

  private readonly onGlobalFullscreenKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || !this.fullscreenMethod || this.fullscreenMethod === 'native') return;
    if (this.songList?.dialog.open) return;
    if (!this.sheet.hidden) {
      event.preventDefault();
      this.toggleSettings(false);
      return;
    }
    event.preventDefault();
    void this.exitFullscreen();
  };

  private tryLockLandscape(): void {
    const coarse = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    if (!coarse || typeof screen === 'undefined') return;
    const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
    if (typeof orient?.lock === 'function') {
      this.orientationLocked = true;
      void orient.lock('landscape').catch(() => {});
    }
  }

  private unlockOrientation(): void {
    if (!this.orientationLocked) return;
    this.orientationLocked = false;
    if (typeof screen === 'undefined') return;
    const orient = screen.orientation as ScreenOrientation & { unlock?: () => void };
    try { orient?.unlock?.(); } catch { /* ignore */ }
  }

  private readonly wakeCinemaControls = (): void => {
    this.element.removeAttribute('data-idle');
    this.armCinemaIdle();
  };

  private armCinemaIdle(): void {
    this.clearCinemaIdle();
    if (this.fullscreenMode !== 'preview' || !this.playing || !this.sheet.hidden) return;
    if (this.transport.matches(':focus-within')) return;
    this.cinemaIdleTimer = window.setTimeout(() => {
      this.cinemaIdleTimer = 0;
      if (this.fullscreenMode === 'preview' && this.playing && this.sheet.hidden && !this.transport.matches(':focus-within')) {
        this.element.setAttribute('data-idle', '');
      }
    }, CINEMA_IDLE_MS);
  }

  private clearCinemaIdle(): void {
    if (this.cinemaIdleTimer) {
      window.clearTimeout(this.cinemaIdleTimer);
      this.cinemaIdleTimer = 0;
    }
    this.element.removeAttribute('data-idle');
  }

  private syncFullscreenUi(): void {
    const active = this.isFullscreen();
    const { text } = this;
    if (this.fullscreenMethod) {
      this.root.dataset.fullscreen = this.fullscreenMethod;
      this.element.dataset.fullscreen = this.fullscreenMethod;
    } else {
      delete this.root.dataset.fullscreen;
      delete this.element.dataset.fullscreen;
    }
    if (this.fullscreenMode) this.element.dataset.fullscreenMode = this.fullscreenMode;
    else delete this.element.dataset.fullscreenMode;

    const headActive = active && this.fullscreenMode === 'module';
    const headLabel = active ? text.exitFullscreen : text.fullscreen;
    this.headFullscreenButton.innerHTML = icon(active ? SHRINK_ICON : EXPAND_ICON);
    this.headFullscreenButton.title = headLabel;
    this.headFullscreenButton.setAttribute('aria-label', headLabel);
    this.headFullscreenButton.setAttribute('aria-pressed', String(headActive));

    const transportLabel = active
      ? text.exitFullscreen
      : (this.view === 'preview' ? text.previewFullscreen : text.fullscreen);
    this.transportFullscreenButton.innerHTML = icon(active ? SHRINK_ICON : EXPAND_ICON);
    this.transportFullscreenButton.title = transportLabel;
    this.transportFullscreenButton.setAttribute('aria-label', transportLabel);
    this.transportFullscreenButton.setAttribute('aria-pressed', String(active));

    this.overview?.setFullscreen(active);
    this.player?.player?.resize();
    if (this.fullscreenMode === 'preview') this.armCinemaIdle();
    else this.clearCinemaIdle();
  }

  private notifyFullscreen(): void {
    this.options.onFullscreenChange?.({
      active: this.isFullscreen(),
      mode: this.fullscreenMode,
      method: this.fullscreenMethod,
    });
  }

  /* Charts */

  /** Ends what is still loading. */
  private start(): AbortSignal {
    this.job.abort();
    this.job = new AbortController();
    return this.job.signal;
  }

  private currentNote() {
    return this.notes.load ?? this.notes[this.view];
  }

  private say(part: 'load' | ViewerView, message: string, again?: () => void, dismissible = false): void {
    this.notes[part] = message ? { message, again, dismissible } : undefined;
    this.renderNote();
  }

  private renderNote(): void {
    const note = this.currentNote();
    this.note.hidden = !note;
    this.noteText.textContent = note?.message ?? '';
    this.retry.hidden = !note?.again;
    this.noteDismiss.hidden = !note?.dismissible || !!note?.again;
  }

  private fail(error: unknown, again: () => void): void {
    const { text } = this;
    let message = error instanceof TypeError ? text.failed : text.broken;
    if (error instanceof ChartRequestError) {
      const wait = Number(error.retryAfter);
      message = error.status === 404 ? text.missing : text.failed;
      if (error.status === 429) message = wait > 0 && wait <= 90 ? fill(text.busy, { seconds: wait }) : text.busySoon;
    } else if (error instanceof Error && /failed with 404$/.test(error.message)) message = text.missing;
    this.clear();
    this.say('load', message, message === text.missing ? undefined : again);
  }

  /** Takes the chart away. The old picture must not stand under a new heading. */
  private clear(): void {
    this.pause();
    this.previewJob.abort();
    this.data = null;
    this.shown = this.dataKey = '';
    this.syncView();
  }

  private useSong(song: Song): void {
    this.activeSong = song;
    this.picks.hidden = false;
    this.clear();
    // Reset optional per-song Stage & HUD overlays cleanly without tearing down the WebGL2 player.
    if ((this.stage || this.hud) && this.player && this.plainPack) {
      this.player.setStagePack(this.plainPack, null);
      this.player.setArcadeHudVisible(false);
      this.player.setAspectMode('fit-field');
      this.stage = null;
      this.hud = false;
    }
    this.failedVisual = undefined;
    this.title.textContent = this.title.title = song.title;
    this.artist.textContent = song.artist;
    this.difficulties.replaceChildren(...song.charts.map((chart) => {
      const button = make('button', 'btn', { type: 'button', 'data-difficulty': String(chart.difficulty) });
      const long = make('span', 'long');
      const short = make('span', 'short');
      long.textContent = DIFFICULTIES[chart.difficulty];
      short.textContent = SHORT_DIFFICULTIES[chart.difficulty];
      button.append(long, short, ` ${chart.level}`);
      button.addEventListener('click', () => {
        if (this.activeSong === song) void this.show(song, chart);
      });
      return button;
    }));
    const music = this.options.musicUrl(song);
    this.audioUsable = !!music;
    if (music) this.audio.src = music;
    else this.audio.removeAttribute('src');
    this.say('chart', music ? '' : this.text.noMusic, undefined, !music);
    this.say('preview', '');
    this.ms = 0;
    this.syncTime();
  }

  private revisionName({ version, date, precision }: ChartRevision): string {
    const { text } = this;
    if (!date) return `${version} · ${text.dateUnknown}`;
    if (precision === 'version') return fill(text.launched, { version, date });
    return `${version} · ${precision === 'not_after' ? fill(text.notAfter, { date }) : date}`;
  }

  private metadata(song: Song, chart: SongChart, data: ChartData): Partial<OverviewMetadata> {
    const bpms = data.bpmTable.map(({ bpm }) => +bpm.toFixed(2));
    const low = Math.min(...bpms);
    const high = Math.max(...bpms);
    return {
      title: song.title, artist: song.artist, designer: chart.designer, difficulty: chart.difficulty,
      difficultyLabel: DIFFICULTIES[chart.difficulty], levelDisplay: chart.level,
      bpmDisplay: bpms.length ? low === high ? String(low) : `${low}–${high}` : '',
      jacketUrl: this.options.jacketUrl?.(song) ?? null,
    };
  }

  private async show(song: Song, chart: SongChart, wanted?: string, ms?: number): Promise<boolean> {
    const { revisions } = chart;
    const revision = revisions.find((item) => item.revision === wanted) ?? revisions[revisions.length - 1];
    const signal = this.start();
    const previous = revisions[revisions.indexOf(revision) - 1];
    const before = this.compare ? previous : undefined;
    const key = `${chart.id}/${revision.revision}/${before?.revision ?? ''}`;
    const keepPlace = this.shown.startsWith(`${chart.id}/`);
    this.syncPicksFor(chart, revision, !!previous);
    if (this.shown !== key) {
      this.say('load', this.text.loadingChart);
      try {
        const [data, old] = await Promise.all([
          loadChart(this.source, chart.id, revision.revision, signal),
          before && loadChart(this.source, chart.id, before.revision, signal),
        ]);
        if (signal.aborted) return false;
        // The old chart played on until here. Go on from where the user has taken it.
        const playing = this.playing || this.resume;
        this.pause();
        this.resume = playing;
        this.data = data;
        this.dataKey = `${chart.id}/${revision.revision}`;
        this.shown = key;
        this.showPicture(data, this.metadata(song, chart, data));
        if (old) {
          this.overview!.setComparison({ before: old, after: data, beforeLabel: this.revisionName(before!), afterLabel: this.revisionName(revision) });
        }
      } catch (error) {
        if (!signal.aborted) {
          if (this.state) {
            const prevIdx = this.state.chart.revisions.indexOf(this.state.revision);
            this.syncPicksFor(this.state.chart, this.state.revision, prevIdx > 0);
          }
          this.fail(error, () => void this.show(song, chart, wanted, ms));
        }
        return false;
      }
    }
    this.state = { song, chart, revision };
    this.syncPicksFor(chart, revision, !!previous);
    this.changed();
    this.say('load', '');
    this.syncView();
    this.seek(ms ?? this.ms);
    if (ms !== undefined || keepPlace) this.overview!.showTime(this.ms);
    await this.goOn();
    return !signal.aborted;
  }

  private showPicture(data: ChartData, metadata: Partial<OverviewMetadata>): void {
    if (this.overview) {
      this.overview.setMirror(this.mirror);
      this.overview.setChart(data, metadata);
      return;
    }
    const { settings, options } = this;
    this.chartStage.hidden = this.view !== 'chart';
    this.overview = new ChartOverviewView(this.chartStage, {
      chart: data, metadata, locale: this.locale, theme: options.theme, credit: options.credit, showTitle: false, mirror: this.mirror,
      toolbar: options.toolbar, text: options.overviewText,
      settings: { skin: settings.skin, showHeaven: settings.showHeaven, showAir: settings.showAir },
      layers: settings.layers, measuresPerColumn: settings.measuresPerColumn ?? undefined,
      onExport: options.onExport && ((blob, name) => options.onExport!(blob, name)),
      onSeek: (ms) => this.seek(ms),
      onSettings: ({ skin, showHeaven, showAir }) => this.change({ skin, showHeaven, showAir }),
      onLayers: (layers) => this.change({ layers }),
      onMeasuresPerColumn: (measuresPerColumn) => this.change({ measuresPerColumn }),
      onFollow: (follow, by) => { if (by === 'button') this.change({ follow }); },
    });
    this.overview.setFollow(settings.follow);
    this.overview.setFullscreen(this.isFullscreen());
    void this.assets?.then((assets) => { if (!this.destroyed) this.overview?.setAssets(assets); });
  }

  private syncPicksFor(chart: SongChart, revision: ChartRevision, hasPrevious: boolean): void {
    for (const button of this.difficulties.children) {
      button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.difficulty === String(chart.difficulty)));
    }
    this.revisions.replaceChildren(...[...chart.revisions].reverse().map((item) => {
      const option = make('option');
      option.value = item.revision;
      option.textContent = this.revisionName(item) + (item.impact === 'visual' ? this.text.visualOnly : '');
      return option;
    }));
    this.revisions.value = revision.revision;
    const singleRev = chart.revisions.length < 2;
    this.revisions.hidden = this.compareButton.hidden = singleRev;
    this.picks.toggleAttribute('data-single-rev', singleRev);
    this.compareButton.disabled = !hasPrevious;
    this.compareButton.setAttribute('aria-pressed', String(this.compare && hasPrevious));
    this.mirrorButton.setAttribute('aria-pressed', String(this.mirror));
  }

  private syncView(): void {
    const ready = !!this.data;
    this.element.toggleAttribute('data-ready', ready);
    this.element.dataset.view = this.view;
    this.chartStage.hidden = !ready || this.view !== 'chart';
    const showPreview = ready && this.view === 'preview';
    const wasHidden = this.previewStage.hidden;
    this.previewStage.hidden = !showPreview;
    if (showPreview && wasHidden) {
      this.player?.player?.resize();
    }
    for (const button of this.views.children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.view === this.view));
    this.seekBar.disabled = !ready;
    this.playButton.disabled = !ready || (this.view === 'preview' && this.playerChart !== this.dataKey);
    this.renderJudgeLegend();
    this.syncFullscreenUi();
    if (!this.sheet.hidden && this.options.previewAssets) this.renderSettings();
  }

  private changed(): void {
    const state = this.getState();
    if (state) this.options.onChange?.(state);
  }

  /* Preview */

  /** One player for the viewer, however often the user switches while it loads. */
  private loadPlayer(): Promise<void> {
    this.playerLoad ??= this.createPlayer().catch((error) => {
      this.playerLoad = null;
      throw error;
    });
    return this.playerLoad;
  }

  private async createPlayer(): Promise<void> {
    const base = `${this.options.baseUrl.replace(/\/+$/, '')}/assets`;
    const { loadGameAssetPack } = await import('./player.js');
    const pack = await loadGameAssetPack(base, { streamWebGL: true });
    if (this.destroyed) return;
    const element = document.createElement('muni-player') as MuniPlayerElement;
    element.setAttribute('mode', 'autoplay');
    element.setAttribute('quality', 'auto');
    element.setAttribute('enable-keyboard', 'false');
    element.setAttribute('enable-canvas-pointer', 'false');
    element.setAttribute('lazy-hud', '');
    element.setAttribute('aspect-mode', 'fit-field');
    element.setLocale(this.locale);
    this.previewStage.append(element);
    this.plainPack = pack;
    if (pack) {
      element.setAssetPack(pack);
      element.setArcadeHudVisible(false);
      if (pack.manifest.seManifest) void element.loadSePackManifest(`${base}/${pack.manifest.seManifest}`);
    }
    const player = element.player!;
    player.setAutoResult(false);
    player.on('snapshot', ({ curMs }) => {
      if (this.view !== 'preview' || this.playerChart === '') return;
      this.ms = Math.max(0, curMs);
      this.syncTime();
    });
    player.on('pause', () => { if (this.view === 'preview') this.setPlaying(false); });
    player.on('ended', () => { if (this.view === 'preview') this.setPlaying(false); });
    this.player = element;
    this.applyPlayback();
  }

  /** Brings the chart into the player. Another call, a new chart or leaving the preview ends it. */
  private async openPreview(playing: boolean): Promise<void> {
    const { text } = this;
    this.previewJob.abort();
    const { signal } = this.previewJob = new AbortController();
    const again = () => void this.openPreview(false);
    this.resume = playing;
    this.syncView();
    if (!this.player) this.say('preview', text.loadingPlayer);
    try {
      await this.loadPlayer();
    } catch {
      if (!signal.aborted) this.say('preview', text.playerFailed, again);
      return;
    }
    const { player, data, dataKey, state } = this;
    if (signal.aborted || !player || !data || !state) return;
    player.player?.resize();
    if (this.playerChart !== dataKey) {
      const core = player.player!;
      const music = this.options.musicUrl(state.song);
      const fresh = music !== this.playerMusic;
      this.playerChart = '';
      this.syncView();
      this.say('preview', music && fresh ? text.loadingMusic : '');
      let message = music ? '' : text.noMusic;
      try {
        if (fresh) this.playerMusic = undefined;
        try {
          await core.load(data, fresh ? music : undefined, signal);
          this.playerMusic = music;
        } catch (error) {
          if (signal.aborted || !music || !fresh) throw error;
          await core.load(data, null, signal);
          message = text.musicFailed;
        }
      } catch {
        if (!signal.aborted) this.say('preview', text.broken, again);
        return;
      }
      if (signal.aborted) return;
      // A page may already have registered an older player element in another tool.
      core.getAudioEngine().setPreviewChart?.(data, core.getPlayOptions());
      const { song, chart } = state;
      const jacketUrl = this.options.jacketUrl?.(song) ?? null;
      player.setHudSongInfo({
        jacketUrl, jacketImage: null,
        title: song.title, artist: song.artist, difficultyId: chart.difficulty, difficultyName: DIFFICULTIES[chart.difficulty],
        level: parseInt(chart.level, 10) || 0, levelDisplay: chart.level,
      });
      this.playerChart = dataKey;
      // The loaded player survives switching back to the chart while the image loads.
      if (jacketUrl) {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => {
          if (!this.destroyed && this.playerChart === dataKey) player.setHudSongInfo({ jacketImage: image });
        };
        image.src = jacketUrl;
      }
      this.say('preview', message, undefined, Boolean(message));
      this.syncView();
    }
    player.seek(this.ms);
    if (!this.resume) return;
    this.resume = false;
    this.play();
  }

  /* Playback */

  private duration(): number {
    const music = this.audioUsable && Number.isFinite(this.audio.duration) ? this.audio.duration * 1000 : 0;
    return Math.max(music, this.data?.finalMsec ?? 0, 1);
  }

  private startSilence(): void {
    this.silence.ms = this.ms;
    this.silence.since = performance.now();
    this.silence.running = true;
  }

  private now(): number {
    if (this.silence.running) return this.silence.ms + performance.now() - this.silence.since;
    // Some browsers move `currentTime` in steps, which would make the line stutter.
    const at = performance.now();
    const actual = this.audio.currentTime * 1000;
    const { smooth } = this;
    const expected = smooth.ms + (this.audio.paused || this.audio.readyState < 3 ? 0 : at - smooth.at);
    const drift = actual - expected;
    smooth.ms = Math.abs(drift) > 80 ? actual : expected + drift * 0.08;
    smooth.at = at;
    return smooth.ms;
  }

  private readonly tick = (): void => {
    this.frame = 0;
    if (!this.playing || this.view !== 'chart') return;
    this.ms = this.now();
    if (this.ms >= this.duration()) {
      this.pause();
      return;
    }
    this.syncTime();
    this.frame = requestAnimationFrame(this.tick);
  };

  private setPlaying(playing: boolean): void {
    this.playing = playing;
    const label = playing ? this.text.pause : this.text.play;
    this.playButton.innerHTML = icon(playing ? PAUSE_ICON : PLAY_ICON, !playing);
    this.playButton.title = label;
    this.playButton.setAttribute('aria-label', label);
    if (playing) this.armCinemaIdle();
    else this.clearCinemaIdle();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (!playing || this.view !== 'chart') return;
    this.smooth = { ms: this.ms, at: performance.now() };
    this.frame = requestAnimationFrame(this.tick);
  }

  private syncTime(): void {
    const duration = this.duration();
    this.seekBar.max = String(duration);
    this.seekBar.value = String(this.ms);
    const text = `${clock(this.ms)} / ${clock(duration)}`;
    if (this.time.textContent !== text) {
      this.time.textContent = text;
      this.seekBar.setAttribute('aria-valuetext', text);
    }
    if (this.view === 'chart') this.overview?.setTime(this.ms);
  }

  /* Settings */

  private change(change: Partial<ViewerSettings>): void {
    this.settings = { ...this.settings, ...change };
    this.applyPlayback();
    this.pendingSettings = this.getSettings();
    // Holding a button sends dozens of values on its way. The page hears about the last one.
    window.clearTimeout(this.settingsTimer);
    this.settingsTimer = window.setTimeout(this.reportSettings, 250);
  }

  private readonly reportSettings = (): void => {
    this.settingsTimer = 0;
    if (this.pendingSettings) this.options.onSettings?.(this.pendingSettings);
    this.pendingSettings = null;
  };

  private applyPlayback(): void {
    const { settings, player } = this;
    this.audio.volume = settings.musicVolume;
    this.renderJudgeLegend();
    if (!player) return;
    player.setPlayOptions({ ...playOptionsOf(settings), mirror: this.mirror });
    player.setJudgeRanges(settings.judgeRanges);
    player.setFieldWallId(settings.fieldWallId);
    player.setNoteThickness(Math.round((1 + settings.noteThickness * 0.05) * 100) / 100);
    player.setFieldInfoMode(settings.fieldInfo);
    const audio = player.player!.getAudioEngine();
    audio.setPreviewOptions?.(player.player!.getPlayOptions());
    audio.setBgmVolume(settings.musicVolume);
    audio.setMasterSeVolume(settings.seVolume);
  }

  private renderJudgeLegend(): void {
    const { judgeRanges, showJusticeHeaven } = this.settings;
    const active = this.view === 'preview' && !!this.data && judgeRanges.enabled && judgeRanges.opacity > 0 &&
      (judgeRanges.ground || judgeRanges.flick || judgeRanges.air || judgeRanges.mine);
    this.judgeLegend.hidden = !active;
    if (!active) return;

    const { text } = this;
    const kind = judgeRanges.ground ? 'ground' : judgeRanges.flick ? 'flick' : judgeRanges.air ? 'air' : 'mine';
    const heading = make('div', 'judge-legend-head');
    heading.textContent = kind === 'ground' ? text.judgeScaleGround
      : kind === 'flick' ? text.judgeScaleFlick
        : kind === 'air' ? text.judgeScaleAir : text.judgeScaleMine;

    const list = make('ul');
    const swatchColor = (grade: keyof typeof JUDGE_GRADE_COLORS) => {
      const rgb = JUDGE_GRADE_COLORS[grade].map((c) => Math.round(c * 255));
      return `rgb(${rgb.join(', ')})`;
    };
    const fmtMs = (ms: number, signed = false) => {
      const r = Number(ms.toFixed(1));
      const s = r < 0 ? '−' : signed && r > 0 ? '+' : '';
      return `${s}${Math.abs(r)}`;
    };
    const addRow = (grade: keyof typeof JUDGE_GRADE_COLORS, label: string, timing: string) => {
      const li = make('li');
      const sw = make('span', 'judge-legend-swatch');
      sw.style.background = swatchColor(grade);
      const name = make('span');
      name.textContent = label;
      const ms = make('span', 'judge-legend-ms');
      ms.textContent = timing;
      li.append(sw, name, ms);
      list.append(li);
    };

    if (kind !== 'mine') {
      const preset = JUDGE_TIMING_PRESETS.normal;
      const diff = this.state?.chart.difficulty ?? 3;
      const win = kind === 'air' ? selectAirWindow(preset, undefined, false)
        : kind === 'flick' ? preset.FLICK.TAP : selectTapWindow(preset, diff, false);
      const rows: Array<[keyof typeof JUDGE_GRADE_COLORS, string, number, number]> = [];
      if (showJusticeHeaven && win.LATE_JHV > win.FAST_JHV) rows.push(['heaven', 'JHV', win.FAST_JHV, win.LATE_JHV]);
      rows.push(
        ['critical', 'JC', win.FAST_JCR, win.LATE_JCR],
        ['justice', 'JUSTICE', win.FAST_JUS, win.LATE_JUS],
        ['attack', 'ATTACK', win.FAST_ATK, win.LATE_ATK],
        ['miss', 'MISS', win.FAST_ATK, win.LATE_ATK],
      );
      for (const [grade, label, fast, late] of rows) {
        const lower = fast * MS_PER_FRAME;
        const upper = late * MS_PER_FRAME;
        const isMiss = grade === 'miss';
        const timing = lower === -upper
          ? `${isMiss ? '>' : '±'}${fmtMs(upper)}`
          : `${isMiss ? '<' : ''}${fmtMs(lower, true)} / ${isMiss ? '>' : ''}${fmtMs(upper, true)}`;
        addRow(grade, label, timing);
      }
    }
    if (judgeRanges.mine) {
      addRow('mine', text.judgeRangeMine, '');
    }
    this.judgeLegend.replaceChildren(heading, list);
  }

  private async toggleVisual(kind: 'stage' | 'hud'): Promise<void> {
    const { player, state, plainPack, previewJob: { signal }, options: { previewAssets } } = this;
    if (!state || !plainPack || !player || !previewAssets || this.pendingVisual || signal.aborted) return;
    const stage = kind === 'stage' ? (this.stage ? null : songStage(state.song, state.chart.difficulty)?.id ?? null) : this.stage;
    const hud = kind === 'hud' ? !this.hud : this.hud;
    if (kind === 'hud' && player.getAssetPack()?.hudLayout) {
      player.setAspectMode(hud ? 'locked-16-9' : 'fit-field');
      player.setArcadeHudVisible(hud);
      this.hud = hud;
      this.renderSettings();
      this.sheet.querySelector<HTMLButtonElement>('[data-visual="hud"]')?.focus({ preventScroll: true });
      return;
    }
    this.pause();
    this.pendingVisual = kind;
    this.sheet.focus({ preventScroll: true });
    this.failedVisual = undefined;
    this.renderSettings();
    try {
      const { previewPack } = await import('./player.js');
      const pack = await previewPack(plainPack, previewAssets, stage, hud, signal);
      if (signal.aborted || this.playing) return;
      if (!pack) throw Error('Incomplete preview');
      player.setStagePack(pack, stage);
      player.setAspectMode(hud ? 'locked-16-9' : 'fit-field');
      this.stage = stage;
      this.hud = hud;
      await player.player!.getRenderer().whenStageReady?.();
      if (signal.aborted) return;
      player.setArcadeHudVisible(hud);
    } catch {
      if (!signal.aborted) this.failedVisual = kind;
    } finally {
      this.pendingVisual = undefined;
      if (!this.destroyed && !this.sheet.hidden) {
        this.renderSettings();
        if (this.sheet.matches(':focus')) this.sheet.querySelector<HTMLButtonElement>(`[data-visual="${kind}"]`)?.focus({ preventScroll: true });
      }
    }
  }

  private toggleSettings(open: boolean): void {
    if (open) {
      this.clearCinemaIdle();
      this.renderSettings();
    }
    this.sheet.hidden = !open;
    this.body.toggleAttribute('data-settings', open);
    this.settingsButton.setAttribute('aria-expanded', String(open));
    this.player?.player?.resize();
    if (open) this.sheet.focus({ preventScroll: true });
    else {
      this.settingsButton.focus({ preventScroll: true });
      this.armCinemaIdle();
    }
  }

  private renderSettings(): void {
    const { text, settings } = this;
    const scroll = this.sheet.querySelector('.sheet-body')?.scrollTop ?? 0;
    const heading = make('div', 'sheet-head');
    const title = make('h3');
    title.textContent = text.settings;
    title.id = 'viewer-settings-title';
    this.sheet.setAttribute('aria-labelledby', title.id);
    const reset = make('button', 'btn btn-ghost', { type: 'button' });
    reset.textContent = text.reset;
    reset.addEventListener('click', () => {
      const { follow, measuresPerColumn, skin, showHeaven, showAir, layers } = this.settings;
      this.change({ ...DEFAULT_VIEWER_SETTINGS, follow, measuresPerColumn, skin, showHeaven, showAir, layers });
      this.renderSettings();
      this.sheet.querySelector<HTMLElement>('.btn-ghost')!.focus();
    });
    const close = make('button', 'btn icon', { type: 'button', title: text.close, 'aria-label': text.close });
    close.innerHTML = icon(CLOSE_ICON);
    close.addEventListener('click', () => this.toggleSettings(false));
    heading.append(title, reset, close);
    const body = make('div', 'sheet-body');
    const section = (name: string, ...rows: HTMLElement[]) => {
      const group = make('fieldset');
      const legend = make('legend');
      legend.textContent = name;
      group.append(legend, ...rows);
      body.append(group);
    };
    const stepper = (label: string, value: number, [min, max]: readonly [number, number], show: (value: number) => string,
      use: (value: number) => Partial<ViewerSettings>, more: Partial<StepperOptions> = {}) => {
      const row = make('div', 'row');
      const name = make('span');
      name.textContent = label;
      row.append(name, createStepper({
        label, value, min, max, less: text.less, more: text.more, show, change: (next) => this.change(use(next)), ...more,
      }));
      return row;
    };
    const choice = <T extends string | number>(label: string, value: T, choices: readonly T[], names: readonly string[],
      use: (value: T) => Partial<ViewerSettings>) => {
      const row = make('div', 'row');
      const name = make('span');
      name.textContent = label;
      const group = make('div', 'group', { role: 'group', 'aria-label': label });
      choices.forEach((item, i) => {
        const button = make('button', 'btn', { type: 'button', 'aria-pressed': String(item === value) });
        button.textContent = names[i];
        button.addEventListener('click', () => {
          for (const other of group.children) other.setAttribute('aria-pressed', String(other === button));
          this.change(use(item));
        });
        group.append(button);
      });
      row.append(name, group);
      return row;
    };
    const toggle = (label: string, value: boolean, use: (value: boolean) => Partial<ViewerSettings>) => {
      const row = make('label', 'row');
      const name = make('span');
      name.textContent = label;
      const input = make('input', 'switch', { type: 'checkbox', role: 'switch' });
      input.checked = value;
      input.addEventListener('change', () => this.change(use(input.checked)));
      row.append(name, input);
      return row;
    };
    const speeds = PLAY_OPTION_SPEED_TABLE;
    const number = (value: number) => String(value);
    const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
    const percent = (value: number) => `${value}%`;
    const orOff = (value: number) => (value ? String(value) : text.off);
    if (this.options.previewAssets && this.view === 'preview' && this.state && this.plainPack && this.playerChart === this.dataKey && this.data) {
      const stage = songStage(this.state.song, this.state.chart.difficulty);
      const control = (kind: 'stage' | 'hud', label: string, enabled: boolean) => {
        const row = make('div', 'row');
        const name = make('span');
        name.textContent = label;
        const button = make('button', 'btn', { type: 'button', 'data-visual': kind });
        button.disabled = !!this.pendingVisual;
        button.textContent = this.pendingVisual === kind ? text.loading : this.failedVisual === kind ? text.retry
          : enabled ? text.hide : this.playing ? text.pauseLoad : text.load;
        button.setAttribute('aria-label', label + ' · ' + button.textContent);
        button.addEventListener('click', () => void this.toggleVisual(kind));
        row.append(name, button);
        return row;
      };
      section(text.visuals, ...(stage ? [control('stage', text.stage + ' · ' + stage.name, !!this.stage)] : []),
        control('hud', text.hud, this.hud));
    }
    section(text.field,
      stepper(text.speed, Math.max(0, speeds.findIndex(({ display }) => display === settings.speed)), [0, speeds.length - 1],
        (index) => speeds[index].label, (index) => ({ speed: speeds[index].display }), { parse: speedIndex }),
      stepper(text.wall, settings.fieldWallLevel, [0, 16], orOff, (fieldWallLevel) => ({ fieldWallLevel })),
      choice(text.wallStyle, settings.fieldWallId, FIELD_WALLS, text.walls, (fieldWallId) => ({ fieldWallId })),
      stepper(text.brightness, settings.fieldColorLevel, [-5, 0], signed, (fieldColorLevel) => ({ fieldColorLevel })),
      choice(text.guides, settings.guideLineDivision, GUIDE_LINES, GUIDE_LINES.map(orOff), (guideLineDivision) => ({ guideLineDivision })),
      stepper(text.thickness, settings.noteThickness, [-10, 10], signed, (noteThickness) => ({ noteThickness })));
    const judgeRangeToggle = (() => {
      const row = make('label', 'row');
      const name = make('span');
      name.textContent = text.judgeRanges;
      const input = make('input', 'switch', { type: 'checkbox', role: 'switch', 'data-setting': 'judge-ranges' });
      input.checked = settings.judgeRanges.enabled;
      input.addEventListener('change', () => {
        this.change({ judgeRanges: { ...this.settings.judgeRanges, enabled: input.checked } });
        this.renderSettings();
        this.sheet.querySelector<HTMLElement>('[data-setting="judge-ranges"]')?.focus({ preventScroll: true });
      });
      row.append(name, input);
      return row;
    })();
    const judgeRangeSubRows: HTMLElement[] = [];
    if (settings.judgeRanges.enabled) {
      const typesRow = make('div', 'row');
      const typesName = make('span');
      typesName.textContent = text.judgeRangeTypes;
      const typesGroup = make('div', 'group', { role: 'group', 'aria-label': text.judgeRangeTypes });
      for (const [key, label] of [
        ['ground', text.judgeRangeGround],
        ['flick', text.judgeRangeFlick],
        ['air', text.judgeRangeAir],
        ['mine', text.judgeRangeMine],
      ] as const) {
        const button = make('button', 'btn', { type: 'button', 'aria-pressed': String(settings.judgeRanges[key]) });
        button.textContent = label;
        button.addEventListener('click', () => {
          const next = !this.settings.judgeRanges[key];
          button.setAttribute('aria-pressed', String(next));
          this.change({ judgeRanges: { ...this.settings.judgeRanges, [key]: next } });
        });
        typesGroup.append(button);
      }
      typesRow.append(typesName, typesGroup);
      judgeRangeSubRows.push(
        typesRow,
        stepper(text.judgeRangeOpacity, Math.round(settings.judgeRanges.opacity * 100), [5, 100], percent,
          (v) => ({ judgeRanges: { ...this.settings.judgeRanges, opacity: v / 100 } }), { step: 5 }),
      );
    }
    section(text.judge,
      judgeRangeToggle,
      ...judgeRangeSubRows,
      toggle(text.judgeText, settings.judgeText, (judgeText) => ({ judgeText })),
      choice(text.judgePos, settings.judgePosIndex, [0, 1, 2, 3], text.positions, (judgePosIndex) => ({ judgePosIndex })),
      toggle(text.heaven, settings.showJusticeHeaven, (showJusticeHeaven) => ({ showJusticeHeaven })),
      choice(text.info, settings.fieldInfo, FIELD_INFO, text.infos, (fieldInfo) => ({ fieldInfo })));
    section(text.sound,
      stepper(text.music, Math.round(settings.musicVolume * 100), [0, 100], percent,
        (musicVolume) => ({ musicVolume: musicVolume / 100 }), { step: 5 }),
      stepper(text.se, Math.round(settings.seVolume * 100), [0, 100], percent,
        (seVolume) => ({ seVolume: seVolume / 100 }), { step: 5 }),
      stepper(text.guideSe, settings.guideSeVolume, [0, 10], number, (guideSeVolume) => ({ guideSeVolume })),
      stepper(text.tapSe, settings.tapSeVolume, [0, 10], number, (tapSeVolume) => ({ tapSeVolume })),
      stepper(text.exTapSe, settings.exTapSeVolume, [0, 10], number, (exTapSeVolume) => ({ exTapSeVolume })),
      stepper(text.slideHoldSe, settings.slideHoldSeVolume, [0, 10], number, (slideHoldSeVolume) => ({ slideHoldSeVolume })),
      stepper(text.airSe, settings.airSeVolume, [0, 10], number, (airSeVolume) => ({ airSeVolume })),
      stepper(text.flickSe, settings.flickSeVolume, [0, 10], number, (flickSeVolume) => ({ flickSeVolume })));
    this.sheet.replaceChildren(heading, body);
    body.scrollTop = scroll;
  }
}
