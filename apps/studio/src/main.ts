import './styles/tokens.css';
import './styles/studio.css';
import '@muniplay/overview/overview.css';

import {
  CAMERA_MOTION_0,
  type ChartData,
  type ChartFormat,
  type FrameInputEvent,
  JudgeGrade,
  MS_PER_FRAME,
  type PlayOptions,
  type ReplayData,
  type ReplayVerificationResult,
  type SimulationMode,
  type SimulationSnapshot,
  type StepResult,
} from '@muniplay/core';
import {
  type AudioSourceInput,
  type CustomSePackSource,
  DEFAULT_TOUCH_JUDGEMENT,
  type JudgeHistoryEntry,
  type MuniPlayer,
  type MuniPlayerElement,
  type PlayerTelemetry,
  SYSTEM_VOICE_GAIN,
  defineMuniPlayer,
  getTouchAirBeamY,
} from '@muniplay/player';
import {
  DEFAULT_STAGE_ID,
  type ArcadeHudAvatarTextures,
  type ArcadeHudPlayerProfile,
  type GameAssetPack,
  type OfficialChartMeta,
  type ProjectedPoint,
  createCameraMatrices,
  loadGameAssetPack,
  loadStageBackdropImage,
  resolveStageId,
  projectWorldToScreen,
} from '@muniplay/renderer';
import {
  DEMO_CATALOG,
  type DemoAudioPcm,
  type DemoEntry,
  demoSubtitle,
  getDemoById,
} from './demos/index.js';
import { type I18nKey, type StudioLocale, t } from './i18n/index.js';
import {
  DEFAULT_GAME_ASSETS_BASE_URL,
  encodePcmToWavBlob,
  formatChartLevel,
  loadOfficialChart,
  loadOfficialChartCatalog,
  resolveGameAssetUrl,
} from './official-charts.js';
import {
  EMPTY_CATALOG,
  type StudioCatalog,
  loadCatalogImage,
  loadStudioCatalog,
  mapSkillHudIcon,
  mapTrophyRarity,
  resolveCatalogProfile,
  loadSystemVoiceSource,
} from './catalog.js';
import { BestScores, localChartKey } from './best-scores.js';
import { judgementChanged, judgementOptions, presentationOptions } from './play-option-scope.js';
import { ChartOverview } from './panels/chart-overview.js';
import { AnalyticsPanel } from './panels/analytics-panel.js';
import { BottomDock } from './panels/bottom-dock.js';
import { ControllerPanel } from './panels/controller-panel.js';
import { HeaderBar } from './panels/header-bar.js';
import { PortraitSong } from './panels/portrait-song.js';
import { LoaderPanel, extractDroppedFiles, type LocalChartRead } from './panels/loader-panel.js';
import { SongPackControls } from './song-pack/controls.js';
import { isPackSong, libraryChartId } from './song-pack/indexer.js';
import { OptionsPanel } from './panels/options-drawer.js';
import type { StudioTelemetry } from './panels/performance-panel.js';
import {
  applyPlayerAssetPack,
  applyPlayerFieldWallId,
  applyPlayerHudProfile,
  applyPlayerHudSongInfo,
  applyPlayerHudVisible,
  applyPlayerLocale,
  applyPlayerStageId,
} from './player-bridge.js';
import {
  type ActiveChartMetadata,
  type DrawerTab,
  type StudioState,
  type TouchJudgementOptions,
  StudioStore,
  lastStudioChart,
  noteThicknessStepToMultiplier,
} from './store.js';
import { mountJudgeRangeLegend } from './ui/judge-range-legend.js';
import { ShortcutHelp } from './ui/shortcut-help.js';
import { getDifficultyCode, getDifficultyLabel } from './ui/primitives.js';

export interface StepToEndReport {
  readonly snapshot: SimulationSnapshot;
  readonly maxDrawCalls: number;
  readonly minDrawCalls: number;
  readonly resourceAllocBefore: number;
  readonly resourceAllocAfter: number;
  readonly resourceAllocDelta: number;
  readonly framesStepped: number;
  readonly renderedFrames: number;
  readonly elapsedMs: number;
}

export interface CanvasPixelSample {
  readonly width: number;
  readonly height: number;
  readonly backend: 'webgl2' | 'canvas2d';
  readonly nonBlackPixels: number;
  readonly totalSampled: number;
  readonly uniqueColors: number;
  readonly avgLuma: number;
}

export interface MuniPlayStudioHandle {
  readonly player: MuniPlayer;
  readonly element: MuniPlayerElement;
  readonly store: StudioStore;
  readonly readyPromise: Promise<void>;
  loadDemo(id: DemoEntry['id'], format?: ChartFormat): Promise<ChartData>;
  loadOfficial(musicId: string, diffId?: number): Promise<ChartData | null>;
  getOfficialCatalog(): readonly OfficialChartMeta[];
  getAssetPack(): GameAssetPack | null;
  setMode(mode: SimulationMode, replay?: ReplayData): void;
  stepFrame(curFrame: number, input?: FrameInputEvent, render?: boolean): StepResult | null;
  stepToEnd(stepFrames?: number, renderEvery?: number): StepToEndReport;
  getSnapshot(): SimulationSnapshot | null;
  getTelemetry(): PlayerTelemetry;
  getJudgeHistory(): readonly JudgeHistoryEntry[];
  getChart(): ChartData | null;
  getPlayOptions(): PlayOptions;
  getActiveChartMeta(): ActiveChartMetadata;
  verifyCurrentReplay(): ReplayVerificationResult | null;
  projectLandmark(x: number, y: number, z: number, width?: number, height?: number): ProjectedPoint;
  sampleCanvasPixels(): CanvasPixelSample;
}

declare global {
  interface Window {
    __MUNIPLAY__?: MuniPlayStudioHandle;
  }
}

function pcmToAudioSource(pcm: DemoAudioPcm): AudioSourceInput {
  if (typeof AudioBuffer === 'function') {
    try {
      const buf = new AudioBuffer({
        length: pcm.left.length,
        numberOfChannels: 2,
        sampleRate: pcm.sampleRate,
      });
      buf.getChannelData(0).set(pcm.left);
      buf.getChannelData(1).set(pcm.right);
      return buf;
    } catch {
      // Fallback to WAV Blob below
    }
  }
  return encodePcmToWavBlob(pcm);
}

function computeAutoplayVisualMasks(
  chart: ChartData | null,
  curMs: number,
  activeHits: ReadonlyArray<{ lane: number; width: number; isAir: boolean; expirePerfMs: number }>,
  nowPerfMs: number,
  masks: { groundMask: number; airMask: number },
): void {
  let groundMask = 0;
  let airMask = 0;

  for (let i = 0; i < activeHits.length; i++) {
    const h = activeHits[i];
    if (nowPerfMs > h.expirePerfMs) continue;
    if (h.isAir) {
      airMask |= 0b001111;
    } else {
      const start = Math.max(0, Math.floor(h.lane));
      const end = Math.min(16, Math.ceil(h.lane + h.width));
      for (let l = start; l < end; l++) {
        groundMask = (groundMask | (1 << (l * 2)) | (1 << (l * 2 + 1))) >>> 0;
      }
    }
  }

  if (chart) {
    const notes = chart.notes;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.msec > curMs + 20) break;
      if (n.endMsec >= curMs - 10 && n.endMsec > n.msec) {
        if (n.kind === 'HOLD' || n.kind === 'SLIDE') {
          const start = Math.max(0, Math.floor(n.lane));
          const end = Math.min(16, Math.ceil(n.lane + n.width));
          for (let l = start; l < end; l++) {
            groundMask = (groundMask | (1 << (l * 2)) | (1 << (l * 2 + 1))) >>> 0;
          }
        }
      }
      if (
        (n.airEndMsec !== undefined && n.msec <= curMs && curMs <= n.airEndMsec) ||
        (n.kind === 'AIR_CRUSH' && n.msec <= curMs && curMs <= n.endMsec)
      ) {
        airMask |= 0b011111;
      }
    }
  }

  masks.groundMask = groundMask >>> 0;
  masks.airMask = airMask & 0x3f;
}

function bootstrapStudio(): void {
  const root = document.getElementById('app');
  if (!root) return;

  defineMuniPlayer('muni-player');

  const touch = window.matchMedia?.('(pointer: coarse)');
  const compactTouch = window.matchMedia?.('(pointer: coarse) and (max-height: 600px)');
  const portraitTouch = window.matchMedia?.('(pointer: coarse) and (orientation: portrait) and (max-width: 600px)');
  const store = new StudioStore(!touch?.matches, navigator.language);
  const initialState = store.getState();
  const restoredChart = lastStudioChart();
  const shortcutHelp = new ShortcutHelp();
  let assetsReady: Promise<void>;
  let catalogReady = false;
  let booting = true;
  let songBusy = false;
  let loadingTitle = '';
  let manualHintsSeen = 0;
  const hintKey = 'muniplay.studio.manual-hint.v1';
  try {
    manualHintsSeen = Number(localStorage.getItem(hintKey)) || 0;
  } catch {
    // Storage can be disabled.
  }

  let assetPack: GameAssetPack | null = null;
  let officialCatalog: OfficialChartMeta[] = [];
  const songPacks = new SongPackControls();
  let packJacketUrl: string | null = null;
  let appliedStageId: string | null = null;
  let studioCatalog: StudioCatalog = EMPTY_CATALOG;
  let profileApplyGen = 0;
  let openingTimer: number | null = null;

  // Audio cache for bundled clean-room demos
  const demoAudioCache = new Map<string, AudioSourceInput>();
  const getDemoAudio = (demo: DemoEntry): AudioSourceInput => {
    let cached = demoAudioCache.get(demo.id);
    if (!cached) {
      cached = pcmToAudioSource(demo.synthesizePcm(44100));
      demoAudioCache.set(demo.id, cached);
    }
    return cached;
  };

  // --- Toast Helper ---
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const toastEl = document.createElement('div');
  toastEl.className = 'stage-status-toast';
  toastEl.setAttribute('role', 'status');
  const hideToast = () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastEl.dataset.visible = 'false';
  };
  const showToast = (msg: string, duration = 1800) => {
    toastEl.textContent = msg;
    toastEl.dataset.visible = 'true';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.dataset.visible = 'false';
      toastTimer = null;
    }, duration);
  };

  // --- Mount `<muni-player>` inside Central Stage ---
  const workspace = document.createElement('main');
  workspace.className = 'studio-workspace';

  const stageViewport = document.createElement('div');
  stageViewport.className = 'stage-viewport';
  stageViewport.dataset.testid = 'stage-viewport';
  stageViewport.setAttribute('role', 'region');
  stageViewport.tabIndex = 0;

  const stageFrame = document.createElement('div');
  stageFrame.className = 'stage-frame';
  stageFrame.dataset.testid = 'stage-frame';
  stageViewport.append(stageFrame);

  const playerEl = document.createElement('muni-player') as MuniPlayerElement;
  if (touch?.matches) playerEl.setAttribute('fixed-frame', '');
  playerEl.canvasTouchSurface = stageViewport;
  playerEl.setTouchAirOptions(initialState.touchAirOptions);
  const applyTouchJudgement = ({ scheme, coverageMm, minTravelMm, cssPxPerMm }: TouchJudgementOptions) => {
    playerEl.setTouchStrokeOptions(scheme === 'stroke' ? { coverageMm, minTravelMm, cssPxPerMm } : false);
  };
  applyTouchJudgement(initialState.touchJudgement);
  playerEl.setAttribute('mode', initialState.mode);
  playerEl.setAttribute('quality', initialState.quality);
  playerEl.setAttribute('field-info', initialState.fieldInfoMode);
  playerEl.setAttribute('lang', initialState.locale);

  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'stage-drop-overlay';
  const dropTitleEl = document.createElement('div');
  dropTitleEl.className = 'stage-drop-title';
  dropOverlay.appendChild(dropTitleEl);

  const openingOverlay = document.createElement('div');
  openingOverlay.className = 'opening-overlay';
  openingOverlay.dataset.testid = 'opening-overlay';
  openingOverlay.dataset.visible = 'false';
  openingOverlay.innerHTML = `
    <div class="opening-card">
      <img class="opening-jacket" alt="" />
      <div class="opening-info">
        <div class="opening-kicker mono"></div>
        <div class="opening-title"></div>
        <div class="opening-artist"></div>
        <div class="opening-chips">
          <span class="opening-diff mono"></span>
          <span class="opening-level mono"></span>
          <span class="opening-stage"></span>
        </div>
      </div>
    </div>`;
  const airPreview = document.createElement('div');
  airPreview.className = 'stage-air-preview';
  airPreview.dataset.testid = 'stage-air-preview';
  airPreview.setAttribute('aria-hidden', 'true');
  const airBands = Array.from({ length: 6 }, () => document.createElement('div'));
  airPreview.append(...airBands);
  let airPreviewTimer: ReturnType<typeof setTimeout> | undefined;
  let strokeFlashTimer: ReturnType<typeof setTimeout> | undefined;
  const clearStrokeFlash = () => {
    clearTimeout(strokeFlashTimer);
    strokeFlashTimer = undefined;
    delete airPreview.dataset.stroke;
  };
  const previewTouchAir = (mode: 'show' | 'hide' | 'flash') => {
    clearTimeout(airPreviewTimer);
    if (mode !== 'hide') {
      const options = store.getState().touchAirOptions;
      for (let i = 0; i < airBands.length; i++) {
        const top = i === 5 ? 0 : getTouchAirBeamY(options, i + 2);
        const bottom = getTouchAirBeamY(options, i + 1);
        airBands[i].style.top = `${top * 100}%`;
        airBands[i].style.height = `${(bottom - top) * 100}%`;
      }
    }
    airPreview.dataset.visible = String(mode !== 'hide');
    if (mode === 'flash') airPreviewTimer = setTimeout(() => previewTouchAir('hide'), 900);
  };
  stageFrame.append(playerEl, openingOverlay, airPreview);
  stageViewport.appendChild(dropOverlay);
  stageViewport.appendChild(toastEl);

  // Theater Exit Pill
  const theaterExitBtn = document.createElement('button');
  theaterExitBtn.type = 'button';
  theaterExitBtn.className = 'theater-exit-pill';
  theaterExitBtn.addEventListener('click', () => store.setTheaterMode(false));

  const touchPause = document.createElement('button');
  touchPause.type = 'button';
  touchPause.className = 'stage-touch-pause';
  touchPause.dataset.testid = 'touch-pause';
  touchPause.textContent = 'Ⅱ';
  touchPause.addEventListener('click', () => {
    player.pause();
    store.setTheaterMode(false);
  });
  stageViewport.append(touchPause);

  const portraitSong = new PortraitSong(openOverview, (origin) => headerBar.toggleSongPicker(origin));
  const loadingStatus = document.createElement('div');
  loadingStatus.className = 'stage-loading';
  loadingStatus.dataset.testid = 'studio-loading';
  loadingStatus.setAttribute('role', 'status');
  const manualHint = document.createElement('p');
  manualHint.className = 'stage-manual-hint';
  manualHint.hidden = true;
  stageViewport.append(portraitSong.element, loadingStatus, manualHint);

  // --- Right Slide-Over Drawer (380px, 4 Tabs) ---
  const drawerEl = document.createElement('aside');
  drawerEl.className = 'studio-drawer';
  drawerEl.dataset.open = 'false';
  drawerEl.dataset.testid = 'studio-drawer';
  drawerEl.id = 'studio-sidebar';
  let drawerOrigin: HTMLElement | null = null;

  const drawerHeader = document.createElement('div');
  drawerHeader.className = 'drawer-header';

  const drawerTabList = document.createElement('div');
  drawerTabList.className = 'drawer-tabs';
  drawerTabList.setAttribute('role', 'tablist');

  const drawerTabBtns = new Map<DrawerTab, HTMLButtonElement>();
  const drawerTabIds: readonly DrawerTab[] = ['options', 'charts', 'analytics', 'input'];

  for (const id of drawerTabIds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'drawer-tab-btn';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.dataset.testid = `drawer-tab-${id}`;
    btn.id = `studio-tab-${id}`;
    btn.setAttribute('aria-controls', `studio-panel-${id}`);
    btn.addEventListener('keydown', (event) => {
      let index = drawerTabIds.indexOf(id);
      switch (event.key) {
        case 'ArrowRight': index++; break;
        case 'ArrowLeft': index--; break;
        case 'Home': index = 0; break;
        case 'End': index = drawerTabIds.length - 1; break;
        default: return;
      }
      event.preventDefault();
      if (event.repeat) return;
      store.setDrawerTab(drawerTabIds[(index + drawerTabIds.length) % drawerTabIds.length]);
    });
    btn.addEventListener('click', () => store.setDrawerTab(id));
    drawerTabBtns.set(id, btn);
    drawerTabList.appendChild(btn);
  }

  const closeDrawerBtn = document.createElement('button');
  closeDrawerBtn.type = 'button';
  closeDrawerBtn.className = 'btn btn-ghost btn-icon';
  closeDrawerBtn.textContent = '×';
  closeDrawerBtn.addEventListener('click', () => store.setDrawerTab(null));

  drawerHeader.appendChild(drawerTabList);
  drawerHeader.appendChild(closeDrawerBtn);

  const drawerBody = document.createElement('div');
  drawerBody.className = 'drawer-body';

  drawerEl.appendChild(drawerHeader);
  drawerEl.appendChild(drawerBody);

  workspace.appendChild(stageViewport);
  workspace.appendChild(drawerEl);

  // --- Header & Bottom Dock ---
  let player!: MuniPlayer;

  let wantedStageId: string | null = null;
  async function prepareStageForChart(chartStageId?: string): Promise<() => void> {
    const override = store.getState().stageIdOverride;
    const targetStageId = resolveStageId(assetPack, override !== 'auto' ? override : chartStageId);
    wantedStageId = targetStageId;
    if (assetPack && targetStageId !== appliedStageId) await loadStageBackdropImage(assetPack, targetStageId);
    return () => {
      if (wantedStageId !== targetStageId || targetStageId === appliedStageId) return;
      appliedStageId = targetStageId;
      applyPlayerStageId(player, targetStageId);
      if (player.getState() !== 'playing') player.renderNow();
    };
  }

  async function syncStageForChart(chartStageId?: string): Promise<void> {
    const apply = await prepareStageForChart(chartStageId);
    apply();
  }

  // One song at a time: music decodes slowly enough for two loads to mix chart and sound.
  let songLoad: Promise<unknown> = Promise.resolve();
  let songLoadToken = 0;
  let currentLoad: LocalChartRead | undefined;
  let loadingTimer: ReturnType<typeof setTimeout> | undefined;
  let loadingVisible = false;

  function startSongLoad(title = ''): LocalChartRead {
    const token = ++songLoadToken;
    currentLoad?.finish();
    const controller = new AbortController();
    let resolve!: () => void;
    const done = new Promise<void>(finish => { resolve = finish; });
    const request: LocalChartRead = {
      done,
      signal: controller.signal,
      isCurrent: () => token === songLoadToken,
      finish: () => {
        resolve();
        if (token !== songLoadToken) controller.abort();
        if (currentLoad !== request || token !== songLoadToken) return;
        currentLoad = undefined;
        songBusy = false;
        loadingTitle = '';
        syncStageActions();
      },
    };
    currentLoad = request;
    loadingTitle = title;
    songBusy = true;
    player.pause();
    syncStageActions();
    return request;
  }

  /** Resolves to null when another song was chosen before this one began to load. */
  function loadOfficialSong(
    song: OfficialChartMeta,
    difficultyIndex: number,
    attachedBgm?: File | null,
    fromPicker = false,
  ): Promise<ChartData | null> {
    return queueSongLoad(signal => loadOfficialSongNow(song, difficultyIndex, attachedBgm, signal), fromPicker, song.title);
  }

  function syncStageActions(): void {
    const state = store.getState();
    const available = !!player.getChart() && !songBusy && !booting;
    const loading = booting || songBusy;
    headerBar.setChartAvailable(available);
    bottomDock.setReady(available && !portraitTouch?.matches);
    if (!loading) {
      clearTimeout(loadingTimer);
      loadingTimer = undefined;
      loadingVisible = false;
    } else if (booting || !player.getChart()) {
      loadingVisible = true;
    } else if (!loadingVisible && loadingTimer === undefined) {
      loadingTimer = setTimeout(() => {
        loadingTimer = undefined;
        loadingVisible = true;
        syncStageActions();
      }, 200);
    }
    stageViewport.dataset.loading = String(loading && loadingVisible);
    loadingStatus.hidden = available || (loading && !loadingVisible);
    loadingStatus.textContent = loadingStatus.hidden ? '' : t(state.locale, loading
      ? loadingTitle ? 'shellLoadingSong' : 'shellLoading' : 'shellLoadError', { title: loadingTitle });
    chartOverview?.syncExport();
    if (portraitTouch?.matches) {
      portraitSong.update(available || (loading && !loadingVisible) ? state.activeChart : null,
        state.locale, loadingStatus.textContent, available);
    }
    manualHint.hidden = !available || state.theaterMode || state.mode !== 'play' ||
      player.getState() !== 'ready' || manualHintsSeen >= 3;
    if (!manualHint.hidden) {
      const { lanes, air } = state.keyboardBindings;
      const defaultKeys = air.Space === 'hold-raise' && Array.from({ length: 8 }, (_, i) => {
        const pair = lanes[`Digit${i + 1}`]?.lanes;
        return pair?.length === 2 && pair[0] === 2 * i && pair[1] === 2 * i + 1;
      }).every(Boolean);
      const stroke = state.touchJudgement.scheme === 'stroke';
      const touchHint = state.touchDeckVisible
        ? stroke ? 'shellManualStrokeDeck' : 'shellManualDeck'
        : stroke ? 'shellManualStroke' : 'shellManualTouch';
      manualHint.textContent = t(state.locale, touch?.matches ? touchHint
        : defaultKeys ? 'shellManualKeys' : 'shellManualInput');
    }
  }

  function queueSongLoad(
    loadChart: (signal: AbortSignal) => Promise<ChartData>, fromPicker: boolean, title = '',
    request = startSongLoad(title),
  ): Promise<ChartData | null> {
    if (!request.isCurrent()) return Promise.resolve(null);
    loadingTitle = title;
    syncStageActions();
    const autoStart = fromPicker && compactTouch?.matches && !portraitTouch?.matches &&
      store.getState().mode === 'autoplay';
    if (autoStart) void player.getAudioEngine().unlock();
    const load = songLoad.then(async () => {
      let chart: ChartData;
      try {
        await assetsReady;
        if (!request.isCurrent()) return null;
        if (store.getState().mode === 'replay') store.setMode('autoplay');
        chart = await loadChart(request.signal);
        if (!request.isCurrent()) return null;
      } catch (error) {
        if (!request.isCurrent()) return null;
        throw error;
      } finally {
        request.finish();
      }
      if (autoStart && !portraitTouch?.matches && store.getState().mode === 'autoplay') {
        await player.play();
      } else if (fromPicker && (compactTouch?.matches || portraitTouch?.matches) &&
          store.getState().activeDrawerTab === 'charts') {
        store.setDrawerTab(null);
      }
      return chart;
    });
    songLoad = load.catch(() => undefined);
    return load;
  }

  function togglePlay(): void {
    if (!player.getChart() || songBusy || booting || portraitTouch?.matches) return;
    if (player.getState() === 'playing') player.pause();
    else void playFromStudio();
  }

  function manualRunActive(): boolean {
    const playback = player.getState();
    return store.getState().mode === 'play' && (playback === 'playing' || playback === 'paused' || playback === 'ended');
  }

  function playFromStudio(): Promise<void> {
    const state = store.getState();
    if (state.mode === 'play' && player.getState() === 'ended') {
      player.setPlayOptions({ ...state.playOptions, trackSkipBestScore: best.score });
      applySkillFromState();
    }
    return player.play();
  }

  function stepMeasure(direction: number): void {
    player.seek(bottomDock.stepMeasure(player.getAudioEngine().getMediaMs(), direction));
  }

  async function finishSongLoads(): Promise<void> {
    for (;;) {
      const pending = songLoad;
      await currentLoad?.done;
      await pending;
      if (pending === songLoad && !currentLoad) return;
    }
  }

  async function loadOfficialSongNow(
    song: OfficialChartMeta,
    difficultyIndex: number,
    attachedBgm: File | null | undefined,
    signal: AbortSignal,
  ): Promise<ChartData> {
    try {
      const pack = isPackSong(song) ? song : null;
      const bgmFile = attachedBgm ?? loaderPanel.getAttachedOfficialBgm(song.musicId);
      const res = await loadOfficialChart(song, difficultyIndex, {
        player,
        assetPack,
        stageIdOverride: store.getState().stageIdOverride,
        attachedBgmFile: bgmFile,
        signal,
        baseUrl: DEFAULT_GAME_ASSETS_BASE_URL,
        source: pack ? songPacks.library.source(pack) : undefined,
      });
      appliedStageId = res.stageId;
      const diff = res.difficulty;
      const chartId = libraryChartId(song, song.difficulties.indexOf(diff));
      best.select(res.chart, pack ? chartId : `official.${song.musicId}.${diff.id}`);
      const bpm = pack ? res.chart.bpmTable[0]?.bpm ?? res.chart.header.bpmDef[0] : diff.bpmDef;
      const levelDisplay = formatChartLevel(song, diff);
      if (packJacketUrl) URL.revokeObjectURL(packJacketUrl);
      packJacketUrl = pack ? res.jacketUrl : null;
      const locale = store.getState().locale;
      store.setActiveChart({
        id: chartId,
        title: song.title,
        subtitle: pack ? pack.packName : song.stageName || `Stage ${song.stageId}`,
        artist: song.artist,
        designer: diff.creator,
        difficulty: diff.id,
        difficultyLabel: getDifficultyLabel(diff.id),
        level: diff.constant,
        levelDecimal: diff.levelDecimal,
        levelDisplay,
        bpmDisplay: bpm > 0 ? String(Math.round(bpm)) : '—',
        format: res.chart.header.format,
        isDemo: false,
        isOfficial: !pack,
        musicId: song.musicId,
        officialDiffId: diff.id,
        stageId: pack ? DEFAULT_STAGE_ID : song.stageId,
        stageName: pack ? '' : song.stageName,
        jacketUrl: res.jacketUrl,
      });
      bottomDock.setChart(res.chart, player.getAudioEngine().getDurationMs());
      loaderPanel.updateChartTelemetry(res.chart);
      loaderPanel.setAudioSource(res.usedGuideAudio ? 'guide' : res.attachedBgmFile ?? 'song', song.musicId);
      refreshSnapshot();
      const loaded = t(locale, 'toastLoadedLibrary', {
        title: song.title, diff: getDifficultyCode(diff.id), lv: levelDisplay,
      });
      showToast(res.usedGuideAudio ? `${loaded} ${t(locale, 'packsGuide')}` : loaded);
      return res.chart;
    } catch (err) {
      const locale = store.getState().locale;
      if (!signal.aborted) showToast(t(locale, 'chartsLibraryLoadFailed', { title: song.title }));
      throw err;
    }
  }

  let chartOverview: ChartOverview | undefined;
  // The chart loads before its title and difficulty reach the store.
  let metadataPending = false;
  let importedReplay: ReplayData | undefined;
  function activateReplay(replay: ReplayData): void {
    player.stop();
    player.setMode('replay', replay);
    store.setMode('replay');
    player.setPresentationOptions(presentationOptions(store.getState().playOptions));
  }
  store.subscribe((next, prev) => {
    if (next.activeChart !== prev.activeChart) metadataPending = false;
  });
  function openOverview(origin: HTMLElement): void {
    if (!chartOverview) {
      chartOverview = new ChartOverview(player, store, () => !metadataPending && !songBusy, showToast);
      root!.append(chartOverview.element);
    }
    chartOverview.open(origin);
  }
  const headerBar = new HeaderBar(initialState, {
    onOpenOverview: openOverview,
    onModeChange: (mode) => {
      if (mode === 'replay') {
        if (importedReplay && !songBusy) activateReplay(importedReplay);
      } else {
        store.setMode(mode);
      }
    },
    onToggleDrawer: (tab, origin) => {
      if (store.getState().activeDrawerTab !== tab) drawerOrigin = origin;
      store.toggleDrawerTab(tab);
    },
    onOpenLibrary: (query, origin) => {
      drawerOrigin = origin;
      store.setDrawerTab('charts');
      loaderPanel.setLibrarySearch(query);
      drawerTabBtns.get('charts')?.focus();
    },
    onOpenShortcuts: (origin) => openShortcuts(origin),
    onToggleTheater: () => store.setTheaterMode(!store.getState().theaterMode),
    onToggleLocale: () => {
      const next: StudioLocale = store.getState().locale === 'zh-CN' ? 'en' : 'zh-CN';
      store.setLocale(next);
    },
    onSelectOfficialChart: (song, diffIdx) => {
      void loadOfficialSong(song, diffIdx, undefined, true).catch(() => undefined);
    },
  }, songPacks);
  headerBar.connectSongPicker(portraitSong.picker);

  function setLoopA(): void {
    const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
    const curB = store.getState().loopEndMs;
    const nextB = curB !== null && curB >= curMs + 250 ? curB : null;
    store.setLoopRange(curMs, nextB);
    showToast(t(store.getState().locale, 'toastLoopASet', { sec: (curMs / 1000).toFixed(2) }));
  }

  function setLoopB(): void {
    const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
    const curA = store.getState().loopStartMs ?? 0;
    if (curMs >= curA + 250) {
      store.setLoopRange(curA, curMs);
      showToast(t(store.getState().locale, 'toastLoopABActive', {
        a: (curA / 1000).toFixed(2), b: (curMs / 1000).toFixed(2),
      }));
    } else {
      showToast(t(store.getState().locale, 'toastLoopBError'));
    }
  }

  function clearLoop(): void {
    store.setLoopRange(null, null);
    showToast(t(store.getState().locale, 'toastLoopCleared'));
  }

  const bottomDock = new BottomDock(initialState, {
    onTogglePlay: togglePlay,
    onRestart: () => {
      const wasPlaying = player.getState() === 'playing';
      player.stop();
      if (wasPlaying) void player.play();
    },
    onStepMeasure: stepMeasure,
    onSeek: (ms) => {
      player.seek(ms);
    },
    onSetLoopA: setLoopA,
    onSetLoopB: setLoopB,
    onClearLoop: clearLoop,
    onLoopRangeDrag: (startMs, endMs) => {
      store.setLoopRange(startMs, endMs);
    },
    onPlaybackRateChange: (rate) => {
      store.setPlaybackRate(rate);
    },
    onPitchModeToggle: () => {
      const next = store.getState().pitchMode === 'preserve-pitch' ? 'varispeed' : 'preserve-pitch';
      store.setPitchMode(next);
      showToast(
        next === 'preserve-pitch'
          ? t(store.getState().locale, 'toastPitchOn')
          : t(store.getState().locale, 'toastPitchOff'),
      );
    },
  });

  // --- Drawer Panels ---
  let reportGpuTiming = false;
  let diagnosticsEnabled = false;
  function syncDiagnostics(): void {
    const enabled = reportGpuTiming || store.getState().debugOverlay;
    if (enabled === diagnosticsEnabled) return;
    diagnosticsEnabled = enabled;
    const element = playerEl as MuniPlayerElement & { setDiagnostics?(enabled: boolean): void };
    element.setDiagnostics?.(enabled);
  }
  const optionsPanel = new OptionsPanel(store, {
    onOpenInput: section => controllerPanel.openSection(section),
    onDiagnostics: enabled => {
      reportGpuTiming = enabled;
      syncDiagnostics();
    },
    onPreviewSe: (preset) => {
      void player
        .getAudioEngine()
        .unlock()
        .then(async () => {
          await player.setSePreset(preset);
          player.getAudioEngine().playCue('tap', store.getState().playOptions);
        });
    },
  });

  async function loadDemoByEntry(demo: DemoEntry, format: ChartFormat, signal: AbortSignal): Promise<ChartData> {
    const srcText =
      format === 'sus' && demo.sources.sus
        ? demo.sources.sus
        : format === 'ugc' && demo.sources.ugc
          ? demo.sources.ugc
          : demo.sources.c2s;
    const actualFormat: ChartFormat =
      format === 'sus' && demo.sources.sus
        ? 'sus'
        : format === 'ugc' && demo.sources.ugc
          ? 'ugc'
          : 'c2s';

    const bgm = getDemoAudio(demo);
    const applyStage = await prepareStageForChart(DEFAULT_STAGE_ID);
    const chart = await player.load(
      { text: srcText, format: actualFormat, filename: `${demo.id}.${actualFormat}` },
      bgm, signal,
    );
    applyStage();

    best.select(chart, `demo.${demo.id}.${actualFormat}.${demo.difficulty}`);
    const activeStageId =
      store.getState().stageIdOverride !== 'auto'
        ? store.getState().stageIdOverride
        : DEFAULT_STAGE_ID;
    applyPlayerHudSongInfo(player, {
      title: demo.title,
      artist: demo.artist,
      difficultyId: demo.difficulty,
      difficultyName: demo.difficultyLabel,
      level: Math.floor(demo.level),
      levelDecimal: Math.round((demo.level % 1) * 100),
      levelDisplay: demo.level.toFixed(1),
      stageId: activeStageId,
      jacketImage: null,
      jacketUrl: null,
    });

    store.setActiveChart({
      id: `${demo.id}.${actualFormat}`,
      title: demo.title,
      subtitle: demoSubtitle(demo, store.getState().locale),
      artist: demo.artist,
      designer: demo.artist,
      difficulty: demo.difficulty,
      difficultyLabel: demo.difficultyLabel,
      level: demo.level,
      bpmDisplay: demo.bpmDisplay,
      format: actualFormat,
      isDemo: true,
      demoId: demo.id,
      stageId: DEFAULT_STAGE_ID,
    });
    bottomDock.setChart(chart, player.getAudioEngine().getDurationMs());
    loaderPanel.updateChartTelemetry(chart);
    loaderPanel.setAudioSource('demo');
    refreshSnapshot();
    showToast(
      t(store.getState().locale, 'toastLoadedDemo', {
        title: demo.title,
      }),
    );
    return chart;
  }

  function replaceCurrentAudio(file: File, target: typeof initialState.activeChart): Promise<boolean> {
    const token = songLoadToken;
    const replace = songLoad.then(async () => {
      if (!player.getChart() || store.getState().activeChart !== target || token !== songLoadToken) return false;
      const audio = player.getAudioEngine();
      songBusy = true;
      player.pause();
      syncStageActions();
      const position = audio.getMediaMs();
      try {
        await audio.loadBgm(file);
        if (store.getState().activeChart !== target) return false;
        if (player.getState() === 'playing') player.pause();
        audio.seek(position);
        bottomDock.updateAudioDuration(audio.getDurationMs(), position);
        loaderPanel.setAudioSource(file, target.musicId);
        analyticsPanel.resetTiming();
        return true;
      } finally {
        if (token === songLoadToken) {
          songBusy = false;
          syncStageActions();
        }
      }
    });
    songLoad = replace.catch(() => undefined);
    return replace;
  }

  const loaderPanel = new LoaderPanel(initialState, {
    onReadLocalCharts: startSongLoad,
    onLoadOfficialChart: (song, diffIdx) => loadOfficialSong(song, diffIdx, null, true),
    onLoadDemo: async (demo, format) => {
      await queueSongLoad(signal => loadDemoByEntry(demo, format, signal), true, demo.title);
    },
    onLoadLocalChart: async (entry, metaOverride, audioFile, request) => {
      let audioRejected = false;
      const loaded = await queueSongLoad(async (signal) => {
        const { name: filename, parsed, text } = entry;
        const format = parsed.header.format;
        const applyStage = await prepareStageForChart(DEFAULT_STAGE_ID);
        let chart: ChartData;
        try {
          chart = await player.load(parsed, audioFile, signal);
        } catch (error) {
          if (signal.aborted || !audioFile || (error instanceof Error && error.name === 'AbortError')) throw error;
          audioRejected = true;
          chart = await player.load(parsed, null, signal);
        }
        applyStage();
        const bpm0 = chart.bpmTable[0]?.bpm ?? chart.header.bpmDef[0] ?? 120;
        const diff = metaOverride?.difficulty ?? chart.header.difficulty ?? 3;
        best.select(chart, localChartKey(text, format, diff));
        const title =
          metaOverride.title || chart.header.title || (filename.split('/').pop() ?? filename).replace(/\.(c2s|sus|ugc)$/i, '');
        const artist =
          metaOverride?.artist ?? chart.header.artist ?? t(store.getState().locale, 'localChartArtist');
        const level = metaOverride?.level ?? chart.header.level ?? 0;

        applyPlayerHudSongInfo(player, {
          title,
          artist,
          difficultyId: diff,
          difficultyName: metaOverride?.difficultyLabel ?? getDifficultyLabel(diff),
          level: Math.floor(level),
          levelDecimal: Math.round((level % 1) * 100),
          levelDisplay: level > 0 ? level.toFixed(1) : '—',
          stageId:
            store.getState().stageIdOverride !== 'auto'
              ? store.getState().stageIdOverride
              : DEFAULT_STAGE_ID,
          jacketImage: null,
          jacketUrl: null,
        });

        store.setActiveChart({
          id: filename,
          title,
          subtitle: '',
          artist,
          designer: metaOverride?.designer ?? chart.header.creator ?? '',
          difficulty: diff,
          difficultyLabel: metaOverride?.difficultyLabel ?? getDifficultyLabel(diff),
          level,
          bpmDisplay: metaOverride?.bpmDisplay ?? String(Math.round(bpm0)),
          format,
          isDemo: false,
          stageId: DEFAULT_STAGE_ID,
          musicXml: metaOverride?.musicXml,
        });
        bottomDock.setChart(chart, player.getAudioEngine().getDurationMs());
        loaderPanel.updateChartTelemetry(chart);
        loaderPanel.setAudioSource(audioRejected ? 'silent' : audioFile ?? 'silent');
        refreshSnapshot();
        return chart;
      }, false, metaOverride.title || entry.parsed.header.title, request);
      return loaded ? { audioRejected } : null;
    },
    onLoadLocalAudio: replaceCurrentAudio,
    onImportSongPacks: async (files) => {
      store.setDrawerTab('charts');
      await songPacks.importFiles(files);
    },
  }, songPacks);

  function publishSongLibrary() {
    const songs = [...songPacks.songs, ...officialCatalog];
    loaderPanel.setOfficialCatalog(songs, catalogReady);
    headerBar.setOfficialCatalog(songs, catalogReady);
  }
  songPacks.onCatalogChange(publishSongLibrary);

  const analyticsPanel = new AnalyticsPanel(initialState.locale, {
    getChart: () => player?.getBaseChart() ?? null,
    getAudioDuration: () => player.getAudioEngine().getDurationMs(),
    getReplayName: () => {
      const chart = store.getState().activeChart;
      return `${chart.title} - ${getDifficultyCode(chart.difficulty)}`;
    },
    getJudgeHistory: () => player.getJudgeHistory(),
    getOffsetB: () => store.getState().playOptions.offsetB,
    getAppliedOffsetB: () => player?.getPlayOptions().offsetB ?? initialState.playOptions.offsetB,
    onApplyOffsetB: (offsetB) => store.setPlayOptions({ offsetB }),
    onExportReplay: () => {
      const replay = player.exportReplay();
      // Only a BEST skip needs the target to reproduce the run.
      if (replay && replay.options.trackSkip !== 'BEST') delete replay.options.trackSkipBestScore;
      return replay;
    },
    onImportReplay: (replay) => {
      if (songBusy) throw new Error('Chart selection in progress');
      activateReplay(replay);
      importedReplay = replay;
    },
    onVerifyReplay: (replay) => player.verifyReplay(replay),
    onReplayAvailabilityChange: (available) => {
      headerBar.setReplayAvailable(available);
      if (!available) {
        importedReplay = undefined;
        if (store.getState().mode === 'replay') store.setMode('autoplay');
      }
    },
  });

  const controllerPanel = new ControllerPanel(store, previewTouchAir);
  playerEl.canvasTouchTestSurface = controllerPanel.touchTestSurface;

  drawerBody.appendChild(optionsPanel.element);
  drawerBody.appendChild(loaderPanel.element);
  drawerBody.appendChild(analyticsPanel.element);
  drawerBody.appendChild(controllerPanel.element);

  // Assemble DOM shell (connecting `<muni-player>` triggers `connectedCallback`!)
  root.appendChild(headerBar.element);
  root.appendChild(workspace);
  root.appendChild(bottomDock.element);
  root.appendChild(theaterExitBtn);
  root.appendChild(shortcutHelp.element);
  stageViewport.append(optionsPanel.performance.overlay);

  // Now `<muni-player>` is connected and owns the real WebGL2 MuniPlayer instance
  player = playerEl.player!;
  mountJudgeRangeLegend(playerEl, store);
  player.on('load', () => {
    metadataPending = true;
    analyticsPanel.replay.chartChanged();
    const state = store.getState();
    if (state.mode === 'play') {
      player.setPlayOptions({ ...state.playOptions, trackSkipBestScore: 0 });
      applySkillFromState();
    }
    analyticsPanel.resetTiming();
  });
  syncDiagnostics();

  player.on('ended', ({ snapshot }) => {
    if (snapshot.mode === 'play' && snapshot.finished) analyticsPanel.replay.captureFinishedRun();
  });
  const best = new BestScores(player);
  player.setAutoResult(true);
  const resultActions = document.createElement('div');
  resultActions.className = 'stage-result-actions';
  resultActions.hidden = true;
  resultActions.setAttribute('role', 'group');
  const resultDetails = document.createElement('button');
  const resultRetry = document.createElement('button');
  const resultBack = document.createElement('button');
  for (const button of [resultDetails, resultRetry, resultBack]) {
    button.type = 'button';
    resultActions.append(button);
  }
  const resultAnnouncement = document.createElement('p');
  resultAnnouncement.className = 'result-announcement';
  resultAnnouncement.setAttribute('role', 'status');
  stageFrame.append(resultActions, resultAnnouncement);

  let showResultDetails = false;
  let previousResultFocus: HTMLElement | null = null;
  const updateResultControls = (locale: StudioLocale) => {
    resultActions.setAttribute('aria-label', t(locale, 'resultActions'));
    resultDetails.textContent = t(locale, showResultDetails ? 'resultSummary' : 'resultNotes');
    resultDetails.setAttribute('aria-pressed', String(showResultDetails));
    resultRetry.textContent = t(locale, 'resultRetry');
    resultBack.textContent = t(locale, 'resultBack');
    const snapshot = resultActions.hidden ? null : player.getSnapshot();
    resultAnnouncement.textContent = snapshot ? t(locale, 'resultAnnouncement', {
      score: snapshot.score.toLocaleString(locale),
      combo: snapshot.maxCombo,
      result: t(locale, snapshot.cleared ? 'resultClear' : 'resultFailed'),
    }) : '';
  };
  const toggleResultDetails = () => {
    showResultDetails = !showResultDetails;
    player.setResultDetails(showResultDetails);
    updateResultControls(store.getState().locale);
  };
  const exitResult = () => {
    player.stop();
    if (store.getState().theaterMode) store.setTheaterMode(false);
    openLibraryFromStage();
  };
  resultDetails.addEventListener('click', toggleResultDetails);
  resultRetry.addEventListener('click', () => { void playFromStudio(); });
  resultBack.addEventListener('click', exitResult);

  // Apply persisted preferences onto the live player
  player.setPlayOptions(initialState.playOptions);
  playerEl.setJudgeRanges(initialState.judgeRanges);
  store.subscribe((next, prev) => {
    if (next.judgeRanges !== prev.judgeRanges) playerEl.setJudgeRanges(next.judgeRanges);
  });
  player.setStagePalette(initialState.stagePalette);
  player.setFieldInfoMode(initialState.fieldInfoMode);
  player.setNoteThickness(noteThicknessStepToMultiplier(initialState.noteThicknessStep));
  player.getAudioEngine().setBgmVolume(initialState.bgmVolume);
  player.getAudioEngine().setMasterSeVolume(initialState.masterSeVolume);
  void player.setSePreset(initialState.sePreset);
  player.getKeyboardAdapter()?.setBindings(initialState.keyboardBindings);
  applyPlayerFieldWallId(player, initialState.fieldWallTheme);
  applyPlayerHudVisible(player, initialState.arcadeHudVisible);
  applyPlayerHudProfile(player, {
    frameTheme: initialState.hudFrameTheme,
    showCharacterWing: initialState.arcadeHudWingVisible,
    playerName: initialState.playerName,
  });

  async function buildHudProfileFromState(): Promise<Partial<ArcadeHudPlayerProfile>> {
    const st = store.getState();
    const assetUrl = (rel: string | null | undefined) =>
      rel ? resolveGameAssetUrl(DEFAULT_GAME_ASSETS_BASE_URL, rel) : null;
    const { character: ch, imageId, nameplate: plate, trophy: trophyEntry } = resolveCatalogProfile(studioCatalog, st);
    const hudTextures = player.getAssetPack()?.hudTextures;
    const mainArt = imageId === '000000' ? hudTextures?.chara_main
      : imageId === '026600' ? hudTextures?.chara_mate_main : undefined;
    const [bust, icon, nameplate, trophyImage, art] = await Promise.all([
      imageId ? loadCatalogImage(assetUrl(`catalog/chara/${imageId}_bust.png`)) : Promise.resolve(null),
      imageId ? loadCatalogImage(assetUrl(`catalog/chara/${imageId}_icon.png`)) : Promise.resolve(null),
      loadCatalogImage(assetUrl(plate?.image)),
      trophyEntry?.image ? loadCatalogImage(assetUrl(trophyEntry.image)) : Promise.resolve(null),
      mainArt ?? (imageId ? loadCatalogImage(assetUrl(`catalog/chara/${imageId}_main.png`), false)
        .then((full) => full ?? (imageId === ch?.defaultImageId
          ? loadCatalogImage(assetUrl(`catalog/chara/${imageId}_art.png`)) : null)) : null),
    ]);

    const avatar: ArcadeHudAvatarTextures = {};
    const keyByCategory: Record<number, keyof ArcadeHudAvatarTextures> = {
      1: 'wear',
      2: 'head',
      3: 'face',
      4: 'skin',
      5: 'item',
      6: 'front',
      7: 'back',
    };
    await Promise.all(
      Object.entries(st.avatarSelections).map(async ([catKey, accessoryId]) => {
        const key = keyByCategory[Number(catKey)];
        const acc = studioCatalog.avatars.find((a) => a.category === Number(catKey) && a.id === accessoryId);
        if (!key || !acc?.texture) return;
        const img = await loadCatalogImage(assetUrl(acc.texture));
        if (img) avatar[key] = img;
      }),
    );

    const skillDef = studioCatalog.skills.find((sk) => sk.id === st.skillId);
    return {
      frameTheme: st.hudFrameTheme,
      showCharacterWing: st.arcadeHudWingVisible,
      characterBust: bust,
      characterArt: imageId ? art : undefined,
      characterIcon: icon,
      nameplateImage: nameplate,
      trophyImage,
      trophyText: trophyEntry?.name,
      trophyRarity: trophyEntry ? mapTrophyRarity(trophyEntry.rareType) : undefined,
      avatarTextures: avatar,
      skill: mapSkillHudIcon(skillDef ?? ({ id: st.skillId } as never)),
    };
  }

  async function applyProfileFromState(): Promise<void> {
    const gen = ++profileApplyGen;
    const profile = await buildHudProfileFromState();
    if (gen !== profileApplyGen) return;
    applyPlayerHudProfile(player, profile);
    if (player.getState() !== 'playing') player.renderNow();
  }

  function applySkillFromState(): void {
    const { skillId, skillGrade } = store.getState();
    const def = studioCatalog.skills.find((sk) => sk.id === skillId);
    if (skillId === '000000') player.setSkill(null, 1);
    else player.setSkill(def ?? skillId, skillGrade);
  }

  function showOpeningSequence(): void {
    const st = store.getState();
    const meta = st.activeChart;
    const assetUrl = (rel: string | null | undefined) =>
      rel ? resolveGameAssetUrl(DEFAULT_GAME_ASSETS_BASE_URL, rel) : '';
    const hudSkill = player.getSkill()?.hudSkill ?? 'none';
    const q = <T extends Element>(sel: string) => openingOverlay.querySelector<T>(sel);
    const jacketEl = q<HTMLImageElement>('.opening-jacket');
    const kicker = q<HTMLDivElement>('.opening-kicker');
    const title = q<HTMLDivElement>('.opening-title');
    const artist = q<HTMLDivElement>('.opening-artist');
    const diff = q<HTMLSpanElement>('.opening-diff');
    const level = q<HTMLSpanElement>('.opening-level');
    const stage = q<HTMLSpanElement>('.opening-stage');
    if (!jacketEl || !kicker || !title || !artist || !diff || !level || !stage) return;

    const loc = st.locale;
    kicker.textContent = `${t(loc, 'openingTrackStart')} · TRACK ${meta.officialDiffId ?? 1}`;
    title.textContent = meta.title;
    artist.textContent = meta.artist;
    diff.textContent = meta.difficultyLabel;
    level.textContent = meta.levelDisplay ?? (meta.level > 0 ? meta.level.toFixed(1) : '—');
    stage.textContent = meta.stageName ?? meta.subtitle ?? '';
    if (meta.jacketUrl) jacketEl.src = meta.jacketUrl;
    else jacketEl.removeAttribute('src');
    jacketEl.style.visibility = meta.jacketUrl ? 'visible' : 'hidden';
    openingOverlay.dataset.visible = 'true';
    if (openingTimer !== null) window.clearTimeout(openingTimer);
    openingTimer = window.setTimeout(() => {
      openingOverlay.dataset.visible = 'false';
      openingTimer = null;
    }, 2500);

    const audio = player.getAudioEngine();
    const cue =
      hudSkill === 'none'
        ? 'transition'
        : hudSkill === 'hard'
          ? 'skillStartDanger'
          : hudSkill === 'combo'
            ? 'skillStartSupport'
            : hudSkill === 'brave' || hudSkill === 'absolute' || hudSkill === 'catastrophy'
              ? 'skillStartDanger'
              : 'skillStart';
    audio.playUiCue(cue);
  }

  let voiceLoad: Promise<void> = Promise.resolve();
  let voicePreviewGen = 0;

  /** Loads the FULL COMBO / ALL JUSTICE lines of the selected system voice. */
  async function applySystemVoice(preview: boolean): Promise<void> {
    const id = store.getState().systemVoiceId;
    const audio = player.getAudioEngine();
    if (preview) {
      const gen = ++voicePreviewGen;
      void loadSystemVoiceSource(studioCatalog, id, 'preview').then((source) => {
        if (source && gen === voicePreviewGen) return audio.playSystemVoice(source);
      });
    }
    // Loads run in order so that a quick second selection wins.
    voiceLoad = voiceLoad.then(async () => {
      const [fullCombo, allJustice] = await Promise.all([
        loadSystemVoiceSource(studioCatalog, id, 'fullCombo'),
        loadSystemVoiceSource(studioCatalog, id, 'allJustice'),
      ]);
      if (!fullCombo && !allJustice) return;
      const pack: CustomSePackSource = {};
      if (fullCombo) pack.resultFullCombo = { source: fullCombo, gain: SYSTEM_VOICE_GAIN };
      if (allJustice) pack.resultAllJustice = { source: allJustice, gain: SYSTEM_VOICE_GAIN };
      await audio.loadCustomSePack(pack);
    }).catch(() => undefined);
    await voiceLoad;
  }

  const applyShellLocale = (locale: StudioLocale) => {
    document.documentElement.lang = locale;
    document.title = t(locale, 'pageTitle');
    drawerEl.setAttribute('aria-label', t(locale, 'drawerAriaLabel'));
    closeDrawerBtn.title = t(locale, 'closeDrawerTitle');
    closeDrawerBtn.setAttribute('aria-label', t(locale, 'closeDrawerAria'));
    theaterExitBtn.textContent = t(locale, 'exitTheater');
    stageViewport.setAttribute('aria-label', t(locale, 'shellPlayfield'));
    touchPause.setAttribute('aria-label', t(locale, 'touchPause'));
    dropTitleEl.textContent = t(locale, 'dropOverlayTitle');

    const tabKeys: Record<DrawerTab, 'tabOptions' | 'tabCharts' | 'tabAnalytics' | 'tabInput'> = {
      options: 'tabOptions',
      charts: 'tabCharts',
      analytics: 'tabAnalytics',
      input: 'tabInput',
    };
    for (const [id, btn] of drawerTabBtns) {
      btn.textContent = t(locale, tabKeys[id]);
    }
    analyticsPanel.setLocale(locale);
    updateResultControls(locale);
    player.setResultLabels({
      score: t(locale, 'resultScore'), best: t(locale, 'resultBest'),
      newRecord: t(locale, 'resultNewRecord'), combo: t(locale, 'resultCombo'),
      skill: t(locale, 'resultSkill'), clear: t(locale, 'resultClear'),
      failed: t(locale, 'resultFailed'), notes: t(locale, 'resultNotes'),
    });
    applyPlayerLocale(player, playerEl, locale);
  };

  function syncTouchMarker(state: StudioState): void {
    const tab = drawerTabBtns.get('input')!;
    const options = state.touchJudgement;
    const changed = options.scheme !== DEFAULT_TOUCH_JUDGEMENT.scheme ||
      options.minTravelMm !== DEFAULT_TOUCH_JUDGEMENT.minTravelMm || options.coverageMm !== undefined;
    tab.dataset.modified = String(changed);
    if (changed) tab.setAttribute('aria-label', t(state.locale, 'optCategoryModified', { name: t(state.locale, 'tabInput') }));
    else tab.removeAttribute('aria-label');
  }

  applyShellLocale(initialState.locale);
  syncTouchMarker(initialState);

  // Wire optical touch deck & hardware controllers into MuniPlayer's InputHub
  bottomDock.attachInputHub(player.getInputHub());
  controllerPanel.attachInputHub(player.getInputHub());
  player.on('touchcontactschange', stats => {
    if (inputVisible) controllerPanel.updateTouchStats(stats);
  });
  player.on('touchstroke', () => {
    if (player.getMode() === 'replay' || player.isResultVisible()) return;
    clearTimeout(strokeFlashTimer);
    airPreview.dataset.stroke = 'true';
    strokeFlashTimer = setTimeout(clearStrokeFlash, 100);
  });
  player.on('judge', hit => {
    if (strokeFlashTimer !== undefined && hit.grade !== JudgeGrade.GUILTY &&
        (hit.noteKind === 'AIR' || hit.noteKind === 'AIR_ACTION' || hit.noteKind === 'AIR_CRUSH_TICK')) clearStrokeFlash();
  });

  const syncPausePosition = () => {
    if (!touch?.matches || !store.getState().theaterMode || player.getState() !== 'playing') return;
    const rect = stageViewport.getBoundingClientRect();
    const frame = stageFrame.getBoundingClientRect();
    const style = getComputedStyle(touchPause);
    const right = rect.right - frame.right - parseFloat(style.marginRight);
    const left = frame.left - rect.left - parseFloat(style.marginLeft);
    const top = frame.top - rect.top - parseFloat(style.marginTop);
    const bottom = rect.bottom - frame.bottom - parseFloat(style.marginBottom);
    const side = right >= 48 ? 'right' : left >= 48 ? 'left' : top >= 48 ? 'top' : bottom >= 48 ? 'bottom' : 'corner';
    if (touchPause.dataset.side !== side) touchPause.dataset.side = side;
  };

  const positionDebugOverlay = () => {
    const panel = optionsPanel.performance;
    if (panel.overlay.hidden) return;
    // On desktop the field canvas includes its letterbox, while the HUD fits the optical viewport.
    const frame = player.getHudCanvas()?.getBoundingClientRect();
    panel.positionOverlay(frame?.width && frame.height ? frame : stageFrame.getBoundingClientRect(),
      [touchPause.getBoundingClientRect(), theaterExitBtn.getBoundingClientRect()]);
  };

  let debugLayoutObserver: ResizeObserver | undefined;
  const syncDebugOverlay = () => {
    const show = store.getState().debugOverlay && player.getState() === 'playing' &&
      !player.isResultVisible() && !document.hidden && !portraitTouch?.matches;
    optionsPanel.performance.setOverlayVisible(show);
    const hud = player.getHudCanvas();
    if (show && hud && !debugLayoutObserver && typeof ResizeObserver !== 'undefined') {
      debugLayoutObserver = new ResizeObserver(positionDebugOverlay);
      debugLayoutObserver.observe(hud);
    } else if (!show && debugLayoutObserver) {
      debugLayoutObserver.disconnect();
      debugLayoutObserver = undefined;
    }
    positionDebugOverlay();
  };

  const containerUnits = window.CSS?.supports?.('width', '1cqw') && window.CSS.supports('height', '1cqh');
  const syncStageSize = (width: number, height: number) => {
    if (!containerUnits) {
      stageViewport.style.setProperty('--stage-width', `${width}px`);
      stageViewport.style.setProperty('--stage-height', `${height}px`);
    }
    if (deckVisible) bottomDock.syncOpticalWidth(width, height);
    syncPausePosition();
    positionDebugOverlay();
  };
  const measureStageSize = () => {
    const { width, height } = stageViewport.getBoundingClientRect();
    syncStageSize(width, height);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const stageRo = new ResizeObserver(([{ contentRect }]) => syncStageSize(contentRect.width, contentRect.height));
    stageRo.observe(stageViewport);
  } else {
    window.addEventListener('resize', measureStageSize);
  }

  // --- Subscribe Store Changes -> Player & Panels ---
  const syncKeyboardEnabled = () => {
    const s = store.getState();
    const shouldCapture = !player.isResultVisible() && !controllerPanel.isListeningForKey() &&
      !document.querySelector('dialog[open]') &&
      (s.mode === 'play' || s.activeDrawerTab === 'input' && drawerEl.contains(document.activeElement));
    player.getKeyboardAdapter()?.setEnabled(shouldCapture);
  };

  const drawerPanels = {
    options: optionsPanel.element, charts: loaderPanel.element,
    analytics: analyticsPanel.element, input: controllerPanel.element,
  };
  for (const id of drawerTabIds) {
    drawerPanels[id].id = `studio-panel-${id}`;
    drawerPanels[id].setAttribute('aria-labelledby', `studio-tab-${id}`);
    drawerPanels[id].setAttribute('role', 'tabpanel');
  }

  const syncDrawerDom = (tab: DrawerTab | null) => {
    const isOpen = tab !== null;
    root.dataset.drawerOpen = String(isOpen);
    drawerEl.dataset.open = String(isOpen);
    drawerBody.dataset.tab = tab ?? '';
    drawerEl.toggleAttribute('inert', !isOpen);
    drawerEl.setAttribute('aria-hidden', String(!isOpen));
    for (const [id, btn] of drawerTabBtns) {
      btn.setAttribute('aria-selected', String(tab === id));
      btn.tabIndex = tab === id ? 0 : -1;
      drawerPanels[id].dataset.active = String(tab === id);
      drawerPanels[id].hidden = tab !== id;
    }
  };

  function openLibraryFromStage(): void {
    if (store.getState().activeDrawerTab === null) drawerOrigin = stageViewport;
    store.setDrawerTab('charts');
    drawerTabBtns.get('charts')?.focus();
  }

  function toggleDrawerFromStage(tab: DrawerTab): void {
    if (store.getState().activeDrawerTab !== tab) drawerOrigin = stageViewport;
    store.toggleDrawerTab(tab);
  }

  root.dataset.theater = String(initialState.theaterMode);
  syncDrawerDom(initialState.activeDrawerTab);
  syncKeyboardEnabled();
  document.addEventListener('focusin', syncKeyboardEnabled);
  document.addEventListener('pointerdown', () => { drawerEl.dataset.focusInput = 'pointer'; }, true);
  document.addEventListener('keydown', () => { drawerEl.dataset.focusInput = 'keyboard'; }, true);
  headerBar.setReplayAvailable(false);
  syncStageActions();

  store.subscribe((next, prev) => {
    if (next.theaterMode !== prev.theaterMode) {
      root.dataset.theater = String(next.theaterMode);
      if (next.theaterMode) {
        headerBar.closePopover(false);
        bottomDock.closeLoop(false);
        shortcutHelp.close(false);
        if (player.getState() !== 'playing') theaterExitBtn.focus();
        else stageViewport.focus({ preventScroll: true });
      } else if (document.activeElement === theaterExitBtn) {
        headerBar.restoreTheaterFocus();
      }
    }
    if (next.activeDrawerTab !== prev.activeDrawerTab) {
      syncDrawerDom(next.activeDrawerTab);
      if (next.activeDrawerTab) {
        if (next.activeDrawerTab === 'charts') drawerBody.scrollTop = 0;
        drawerTabBtns.get(next.activeDrawerTab)?.focus();
      } else {
        if (!next.theaterMode) {
          drawerOrigin?.focus({ preventScroll: true });
          if (!drawerOrigin || document.activeElement !== drawerOrigin) headerBar.focusSongPicker();
        }
        drawerOrigin = null;
      }
    }
    if (next.quality !== prev.quality) {
      playerEl.setAttribute('quality', next.quality);
      const telemetry: StudioTelemetry = player.getTelemetry();
      optionsPanel.setQualityPending(!!telemetry.qualityPending);
    }
    if (next.touchJudgement !== prev.touchJudgement || next.locale !== prev.locale) syncTouchMarker(next);
    if (next.touchAirOptions !== prev.touchAirOptions) playerEl.setTouchAirOptions(next.touchAirOptions);
    if (next.touchJudgement !== prev.touchJudgement) {
      applyTouchJudgement(next.touchJudgement);
      clearStrokeFlash();
      if (next.touchJudgement.scheme === 'stroke') previewTouchAir('hide');
    }

    if (next.locale !== prev.locale) {
      applyShellLocale(next.locale);
    }
    if (next.mode !== prev.mode && player.getMode() !== next.mode) {
      player.setMode(next.mode);
    }
    const modeChanged = next.mode !== prev.mode;
    const skillChanged = next.skillId !== prev.skillId || next.skillGrade !== prev.skillGrade;
    const ongoingManual = !modeChanged && manualRunActive();
    if (modeChanged || skillChanged) {
      if (next.mode !== 'replay' && !ongoingManual) applySkillFromState();
      else if (skillChanged) showToast(t(next.locale, ongoingManual ? 'judgementNextRun' : 'replayJudgementLocked'));
    }
    if (next.playOptions !== prev.playOptions || (modeChanged && next.mode !== 'replay')) {
      const changedJudgement = judgementChanged(prev.playOptions, next.playOptions);
      if (next.mode === 'replay') {
        player.setPresentationOptions(presentationOptions(next.playOptions));
        if (changedJudgement) showToast(t(next.locale, 'replayJudgementLocked'));
      } else {
        const options = { ...next.playOptions, trackSkipBestScore: best.score };
        if (ongoingManual) {
          Object.assign(options, judgementOptions(player.getPlayOptions()));
          if (changedJudgement) showToast(t(next.locale, 'judgementNextRun'));
        }
        player.setPlayOptions(options);
      }
    }
    if (modeChanged || next.activeDrawerTab !== prev.activeDrawerTab) {
      if (modeChanged && next.mode === 'play' && player.getState() === 'playing') {
        stageViewport.focus({ preventScroll: true });
      }
      syncKeyboardEnabled();
    }
    if (next.stagePalette !== prev.stagePalette) {
      player.setStagePalette(next.stagePalette);
    }
    if (next.fieldInfoMode !== prev.fieldInfoMode) {
      player.setFieldInfoMode(next.fieldInfoMode);
    }
    if (next.noteThicknessStep !== prev.noteThicknessStep) {
      player.setNoteThickness(noteThicknessStepToMultiplier(next.noteThicknessStep));
    }
    if (next.arcadeHudVisible !== prev.arcadeHudVisible) {
      applyPlayerHudVisible(player, next.arcadeHudVisible);
      if (player.getState() !== 'playing') player.renderNow();
    }
    if (
      next.playerName !== prev.playerName ||
      next.arcadeHudWingVisible !== prev.arcadeHudWingVisible ||
      next.hudFrameTheme !== prev.hudFrameTheme
    ) {
      applyPlayerHudProfile(player, {
        frameTheme: next.hudFrameTheme,
        showCharacterWing: next.arcadeHudWingVisible,
        playerName: next.playerName,
      });
      if (player.getState() !== 'playing') player.renderNow();
    }
    if (next.fieldWallTheme !== prev.fieldWallTheme) {
      applyPlayerFieldWallId(player, next.fieldWallTheme);
      if (player.getState() !== 'playing') player.renderNow();
    }
    if (next.stageIdOverride !== prev.stageIdOverride) {
      void syncStageForChart(next.activeChart.stageId);
    }
    if (next.bgmVolume !== prev.bgmVolume) {
      player.getAudioEngine().setBgmVolume(next.bgmVolume);
    }
    if (next.masterSeVolume !== prev.masterSeVolume) {
      player.getAudioEngine().setMasterSeVolume(next.masterSeVolume);
    }
    if (next.systemVoiceId !== prev.systemVoiceId) {
      void applySystemVoice(true);
    }
    if (next.sePreset !== prev.sePreset) {
      void player.setSePreset(next.sePreset);
    }
    if (next.playbackRate !== prev.playbackRate) {
      player.setPlaybackRate(next.playbackRate);
    }
    if (next.pitchMode !== prev.pitchMode) {
      player.setPitchMode(next.pitchMode);
    }
    if (next.loopStartMs !== prev.loopStartMs || next.loopEndMs !== prev.loopEndMs) {
      player.setLoopRange(next.loopStartMs, next.loopEndMs);
    }
    if (next.keyboardBindings !== prev.keyboardBindings) {
      player.getKeyboardAdapter()?.setBindings(next.keyboardBindings);
    }
    if (
      next.skillId !== prev.skillId ||
      next.skillGrade !== prev.skillGrade ||
      next.characterId !== prev.characterId ||
      next.characterImageId !== prev.characterImageId ||
      next.avatarSelections !== prev.avatarSelections ||
      next.nameplateId !== prev.nameplateId ||
      next.titleId !== prev.titleId ||
      next.systemVoiceId !== prev.systemVoiceId ||
      next.hudFrameTheme !== prev.hudFrameTheme ||
      next.arcadeHudWingVisible !== prev.arcadeHudWingVisible
    ) {
      void applyProfileFromState();
    }

    if (packJacketUrl && next.activeChart.jacketUrl !== packJacketUrl) {
      URL.revokeObjectURL(packJacketUrl);
      packJacketUrl = null;
    }
    headerBar.syncState(next);
    bottomDock.syncState(next);
    syncStageActions();
    optionsPanel.syncState(next);
    loaderPanel.syncState(next);
    const now = next.playOptions;
    const before = prev.playOptions;
    if (now.offsetA !== before.offsetA || now.applyOffsetA !== before.applyOffsetA ||
        now.offsetB !== before.offsetB || now.judgePreset !== before.judgePreset ||
        now.inputRateHz !== before.inputRateHz || now.mirror !== before.mirror ||
        next.playbackRate !== prev.playbackRate || next.pitchMode !== prev.pitchMode) {
      analyticsPanel.resetTiming();
    }
    controllerPanel.syncState(next);
    if (next.debugOverlay !== prev.debugOverlay) {
      syncDiagnostics();
      syncDebugOverlay();
    }
    if (next.theaterMode !== prev.theaterMode ||
        next.touchDeckVisible !== prev.touchDeckVisible ||
        next.activeDrawerTab !== prev.activeDrawerTab) {
      syncLiveUi();
      requestAnimationFrame(measureStageSize);
    }
  });

  // --- Wire Player Events -> HUD & Autoplay Touch-Deck Highlights ---
  const activeAutoHits = Array.from({ length: 48 }, () => ({
    lane: 0, width: 0, isAir: false, expirePerfMs: -Infinity,
  }));
  let nextAutoHit = 0;
  let batchStepping = false;
  const autoMasks = { groundMask: 0, airMask: 0 };
  let touchHintShown = false;
  let headerVisible = false;
  let deckVisible = false;
  let analyticsVisible = false;
  let inputVisible = false;
  let unsubscribeSnapshot: (() => void) | undefined;
  let unsubscribeJudge: (() => void) | undefined;
  let uiRaf: number | null = null;
  let lastUiBucket = -1;
  let lastTimeBucket = -1;

  function refreshSnapshot(snapshot?: SimulationSnapshot | null): void {
    if (!headerVisible && !analyticsVisible) return;
    const current = snapshot === undefined ? player.getSnapshot() : snapshot;
    if (headerVisible) headerBar.updateSnapshot(current);
    if (analyticsVisible) analyticsPanel.update(current);
  }

  function onSnapshot(snapshot: SimulationSnapshot): void {
    if (batchStepping) return;
    if (player.getState() !== 'playing') bottomDock.updatePlaybackTime(snapshot.curMs);
    refreshSnapshot(snapshot);
  }

  function onJudge(entry: JudgeHistoryEntry): void {
    if (batchStepping || player.getState() !== 'playing' || player.getMode() === 'play') return;
    const tick = player.getChart()?.judgeTicks[entry.tickId];
    if (!tick) return;
    const hit = activeAutoHits[nextAutoHit];
    hit.lane = tick.lane;
    hit.width = tick.width;
    hit.isAir = tick.category === 'AIR' || tick.category === 'AIR_ACTION' ||
      tick.category === 'AIR_HOLD_TICK' || tick.category === 'AIR_SLIDE_TICK' || tick.category === 'AIR_CRUSH_TICK';
    hit.expirePerfMs = performance.now() + 95;
    nextAutoHit = (nextAutoHit + 1) % activeAutoHits.length;
  }

  function clearAutoHits(): void {
    for (let i = 0; i < activeAutoHits.length; i++) activeAutoHits[i].expirePerfMs = -Infinity;
    nextAutoHit = 0;
  }

  function updateInputLights(now: number, playing: boolean, curMs: number): void {
    if (!deckVisible && !inputVisible) return;
    const { groundMask, airMask } = player.getInputHub().getVisualState();
    if (inputVisible) controllerPanel.updateLiveMonitor(groundMask, airMask);
    if (!deckVisible) return;
    if (playing && player.getMode() !== 'play') {
      computeAutoplayVisualMasks(player.getChart(), curMs, activeAutoHits, now, autoMasks);
      bottomDock.updateSensorLights(groundMask, airMask, autoMasks.groundMask, autoMasks.airMask);
    } else {
      bottomDock.updateSensorLights(groundMask, airMask, 0, 0);
    }
  }

  function uiLoop(now: number): void {
    uiRaf = requestAnimationFrame(uiLoop);
    const bucket = Math.floor(now * 60 / 1000);
    if (bucket === lastUiBucket) return;
    lastUiBucket = bucket;
    const playing = player.getState() === 'playing';
    const curMs = playing ? player.getAudioEngine().getMediaMs(now) : 0;
    const timeBucket = Math.floor(bucket / 2);
    if (headerVisible && playing && timeBucket !== lastTimeBucket) {
      lastTimeBucket = timeBucket;
      bottomDock.updatePlaybackTime(curMs);
    }
    updateInputLights(now, playing, curMs);
  }

  function syncLiveUi(): void {
    const state = store.getState();
    const visible = !state.theaterMode && !portraitTouch?.matches && !document.hidden;
    headerVisible = visible;
    deckVisible = visible && state.touchDeckVisible;
    const drawerVisible = !state.theaterMode && !document.hidden;
    const nextAnalyticsVisible = drawerVisible && state.activeDrawerTab === 'analytics';
    if (analyticsVisible !== nextAnalyticsVisible) analyticsPanel.setVisible(nextAnalyticsVisible);
    analyticsVisible = nextAnalyticsVisible;
    inputVisible = drawerVisible && state.activeDrawerTab === 'input';
    optionsPanel.performance.setVisible(drawerVisible && state.activeDrawerTab === 'options');
    syncDebugOverlay();
    bottomDock.setTimelineVisibility(visible);
    if (visible || analyticsVisible) {
      unsubscribeSnapshot ??= player.on('snapshot', onSnapshot);
      refreshSnapshot();
    } else {
      unsubscribeSnapshot?.();
      unsubscribeSnapshot = undefined;
    }
    if (visible) {
      const playing = player.getState() === 'playing';
      const now = performance.now();
      const curMs = player.getAudioEngine().getMediaMs(now);
      bottomDock.updatePlaybackTime(curMs);
      updateInputLights(now, playing, curMs);
    }
    if (inputVisible) controllerPanel.updateTouchStats(player.getTouchContactStats());
    if (deckVisible) unsubscribeJudge ??= player.on('judge', onJudge);
    else {
      unsubscribeJudge?.();
      unsubscribeJudge = undefined;
      clearAutoHits();
    }
    const animate = deckVisible || inputVisible || (visible && player.getState() === 'playing');
    if (animate) uiRaf ??= requestAnimationFrame(uiLoop);
    else if (uiRaf !== null) {
      cancelAnimationFrame(uiRaf);
      uiRaf = null;
    }
  }

  let unsubscribePerformance: (() => void) | undefined;
  let nextPerformanceSample = -Infinity;
  const samplePerformance = () => {
    if (player.getState() !== 'playing') return;
    const now = performance.now();
    if (now < nextPerformanceSample) return;
    nextPerformanceSample = now + 1000;
    const telemetry: StudioTelemetry = player.getTelemetry();
    optionsPanel.performance.update(telemetry, store.getState().quality, player.getCanvas());
    optionsPanel.setQualityPending(!!telemetry.qualityPending);
  };
  const showTouchInterruptionHint = () => {
    if (touchHintShown || player.getTouchContactStats().interruptions === 0) return;
    touchHintShown = true;
    showToast(t(store.getState().locale, 'touchInterrupted'), 6500);
  };

  player.on('modechange', () => {
    analyticsPanel.resetTiming();
    refreshSnapshot();
  });
  player.on('play', () => {
    loaderPanel.setPlaybackActive(true);
    if (player.getMode() === 'play' && !player.getJudgeHistory().length) {
      analyticsPanel.resetTiming();
    }
    if (portraitTouch?.matches) {
      player.pause();
      return;
    }
    root.dataset.playing = 'true';
    const mode = store.getState().mode;
    if (mode === 'play') {
      // Input previews while paused must not become presses on the play clock.
      player.getKeyboardAdapter()?.releaseAll();
      player.getInputHub().drainEvents();
      if (!manualHint.hidden) {
        manualHintsSeen++;
        try { localStorage.setItem(hintKey, String(manualHintsSeen)); } catch { /* Storage can be disabled. */ }
      }
      stageViewport.focus({ preventScroll: true });
    }
    syncStageActions();
    syncKeyboardEnabled();
    bottomDock.setPlaying(true);
    if (compactTouch?.matches) store.setDrawerTab(null); // here the drawer floats over the field
    if (touch?.matches && !store.getState().touchDeckVisible) {
      headerBar.closePopover(false);
      store.setTheaterMode(true);
      requestAnimationFrame(measureStageSize);
    }
    syncLiveUi();
    unsubscribePerformance ??= player.on('snapshot', samplePerformance);
    hideToast();
    const mediaMs = player.getAudioEngine().getMediaMs();
    // Negative media time already belongs to the native READY or skill sequence.
    if (mediaMs < 0) {
      if (openingTimer !== null) window.clearTimeout(openingTimer);
      openingTimer = null;
      openingOverlay.dataset.visible = 'false';
    } else if (mediaMs < 120) {
      showOpeningSequence();
    }
  });
  player.on('resultchange', ({ visible }) => {
    resultActions.hidden = !visible;
    syncDebugOverlay();
    showResultDetails = false;
    updateResultControls(store.getState().locale);
    syncKeyboardEnabled();
    if (visible) {
      previousResultFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      resultRetry.focus();
    } else {
      previousResultFocus?.focus();
      previousResultFocus = null;
    }
  });
  for (const query of [touch, compactTouch, portraitTouch]) {
    query?.addEventListener?.('change', () => {
      if (query === portraitTouch && portraitTouch?.matches) {
        player.pause();
        store.setTheaterMode(false);
        bottomDock.closeLoop(false);
      }
      syncStageActions();
      syncLiveUi();
    });
  }
  document.addEventListener('visibilitychange', syncLiveUi);
  const leaveTouchTheater = () => {
    if (touch?.matches && store.getState().theaterMode) store.setTheaterMode(false);
  };
  const finishPlaybackUi = (curMs: number, snapshot?: SimulationSnapshot) => {
    unsubscribePerformance?.();
    unsubscribePerformance = undefined;
    optionsPanel.setQualityPending(false);
    root.dataset.playing = 'false';
    bottomDock.setPlaying(false);
    syncKeyboardEnabled();
    syncStageActions();
    clearAutoHits();
    syncLiveUi();
    bottomDock.updatePlaybackTime(curMs);
    refreshSnapshot(snapshot);
  };
  player.on('pause', ({ curMs }) => {
    loaderPanel.setPlaybackActive(false);
    player.getKeyboardAdapter()?.releaseAll();
    showTouchInterruptionHint();
    leaveTouchTheater();
    finishPlaybackUi(curMs);
  });
  player.on('stop', () => {
    loaderPanel.setPlaybackActive(false);
    const state = store.getState();
    if (state.mode === 'play') {
      player.setPlayOptions({ ...state.playOptions, trackSkipBestScore: best.score });
      applySkillFromState();
    }
    analyticsPanel.resetTiming();
    leaveTouchTheater();
    finishPlaybackUi(0);
  });
  player.on('ended', ({ snapshot }) => {
    loaderPanel.setPlaybackActive(false);
    showTouchInterruptionHint();
    finishPlaybackUi(snapshot.curMs, snapshot);
    // The result screen opens after this event and keeps the theater.
    queueMicrotask(() => {
      if (player.getState() === 'ended' && !player.isResultVisible()) leaveTouchTheater();
    });
  });
  player.on('seek', ({ curMs }) => {
    analyticsPanel.resetTiming();
    clearAutoHits();
    bottomDock.updatePlaybackTime(curMs);
    refreshSnapshot();
  });
  syncLiveUi();
  measureStageSize();

  // --- Global Drag-and-Drop Chart / Music.xml / Audio ---
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    ev.preventDefault();
    dragDepth++;
    dropOverlay.dataset.visible = 'true';
  });
  window.addEventListener('dragover', (ev) => {
    ev.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.dataset.visible = 'false';
  });
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dropOverlay.dataset.visible = 'false';
    const target = store.getState().activeChart;
    let request: LocalChartRead | undefined;
    void extractDroppedFiles(ev.dataTransfer, () => { request = startSongLoad(); }).then((files) => {
      if (files.length > 0) {
        store.setDrawerTab('charts');
        drawerBody.scrollTop = 0;
      }
      return loaderPanel.handleFiles(files, target, request);
    }).catch(() => {
      request?.finish();
      showToast(t(store.getState().locale, 'chartsImportFailed'));
    });
  });

  type Shortcut = readonly [code: string, key: string, label: I18nKey, run: () => void];
  const uiShortcuts: readonly Shortcut[] = [
    ['KeyL', 'L', 'tabCharts', openLibraryFromStage],
    ['KeyO', 'O', 'tabOptions', () => toggleDrawerFromStage('options')],
    ['KeyA', 'A', 'tabAnalytics', () => toggleDrawerFromStage('analytics')],
    ['KeyI', 'I', 'tabInput', () => toggleDrawerFromStage('input')],
  ];
  const playbackShortcuts: readonly Shortcut[] = [
    ['Space', '', 'transportPlay', togglePlay],
    ['KeyP', 'P', 'transportPlay', togglePlay],
    ['KeyR', 'R', 'restartAria', () => {
      const wasPlaying = player.getState() === 'playing';
      player.stop();
      if (wasPlaying) void player.play();
    }],
    ['ArrowLeft', '←', 'prevBarAria', () => stepMeasure(-1)],
    ['ArrowRight', '→', 'nextBarAria', () => stepMeasure(1)],
    ['BracketLeft', '[', 'loopATitle', setLoopA],
    ['BracketRight', ']', 'loopBTitle', setLoopB],
    ['Backslash', '\\', 'loopClearTitle', clearLoop],
    ['KeyF', 'F', 'theaterBtn', () => store.setTheaterMode(!store.getState().theaterMode)],
  ];
  const resultShortcuts: readonly Shortcut[] = [
    ['KeyD', 'D', 'resultNotes', toggleResultDetails],
    ['KeyR', 'R', 'resultRetry', () => { void playFromStudio(); }],
  ];
  const pauseShortcut: Shortcut = ['KeyP', 'P', 'shortcutPauseInPlay', () => player.pause()];

  function boundInManual(code: string): boolean {
    const { mode, keyboardBindings: { lanes, air } } = store.getState();
    return mode === 'play' && !!(lanes[code] || air[code]);
  }

  function availableShortcuts(): readonly Shortcut[] {
    const state = store.getState();
    const playing = player.getState() === 'playing';
    const ready = player.getChart() && !booting && !songBusy && !portraitTouch?.matches;
    const shortcuts = player.isResultVisible() ? resultShortcuts
      : state.mode === 'play' && playing ? [pauseShortcut]
        : state.theaterMode ? ready ? playbackShortcuts : []
          : ready ? [...uiShortcuts, ...playbackShortcuts] : uiShortcuts;
    return shortcuts.filter(([code]) => !boundInManual(code) || (code === 'Space' && !playing));
  }

  function isStageKeyTarget(target: EventTarget | null): boolean {
    return !target || target === document.body || target === stageViewport || target === playerEl;
  }

  // Keep transport Space ahead of the keyboard adapter while a manual run is stopped.
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey ||
        ev.code !== 'Space' || store.getState().mode !== 'play' || player.isResultVisible() ||
        player.getState() === 'playing' || !isStageKeyTarget(ev.target)) return;
    ev.preventDefault();
    if (!ev.repeat) togglePlay();
  }, true);

  function openShortcuts(origin: HTMLElement): void {
    if (shortcutHelp.close()) return;
    headerBar.closePopover(false);
    bottomDock.closeLoop(false);
    const state = store.getState();
    const playing = player.getState() === 'playing';
    const exitLabel = state.activeDrawerTab ? 'closeDrawerAria' : state.theaterMode ? 'exitTheater'
      : player.isResultVisible() ? 'resultBack' : playing ? 'transportPause' : 'shortcutClose';
    const rows: [string, string][] = [['Esc', t(state.locale, exitLabel)]];
    for (const [code, key, label] of availableShortcuts()) {
      const copy = code === 'Space' && boundInManual(code) && state.keyboardBindings.air.Space
        ? 'shortcutSpacePlayAir' : label === 'transportPlay' && playing ? 'transportPause'
        : code === 'KeyF' && state.theaterMode ? 'exitTheater'
        : code === 'KeyD' && showResultDetails ? 'resultSummary' : label;
      rows.push([code === 'Space' ? t(state.locale, 'shortcutSpace') : key, t(state.locale, copy)]);
    }
    shortcutHelp.open(state.locale, origin, rows);
  }

  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey ||
        controllerPanel.isListeningForKey()) return;
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    if (ev.repeat) {
      if ((ev.key === 'Enter' || ev.key === ' ') && target?.closest('button')) ev.preventDefault();
      return;
    }
    const state = store.getState();
    if (ev.code === 'Escape') {
      if (shortcutHelp.close() || headerBar.closePopover() || bottomDock.closeLoop()) {
        ev.preventDefault();
        return;
      }
      if (state.activeDrawerTab === 'options' && optionsPanel.clearSearch()) ev.preventDefault();
      else if (state.activeDrawerTab !== null) store.setDrawerTab(null);
      else if (state.theaterMode) store.setTheaterMode(false);
      else if (player.isResultVisible()) exitResult();
      else if (player.getState() === 'playing') player.pause();
      else return;
      ev.preventDefault();
      return;
    }

    if (target?.isContentEditable || target?.closest('input, textarea, select, [role="slider"]')) return;
    const onStage = isStageKeyTarget(target);
    const manualPlay = state.mode === 'play' && player.getState() === 'playing';
    if (ev.key === '?' && !manualPlay && !boundInManual(ev.code)) {
      ev.preventDefault();
      openShortcuts(target && target !== document.body ? target : stageViewport);
      return;
    }
    if (!onStage && !resultActions.contains(target)) return;
    const shortcut = availableShortcuts().find(([code]) => code === ev.code);
    if (!shortcut) return;
    ev.preventDefault();
    shortcut[3]();
  });

  // Apply assets before any queued chart commits or the initial chart is chosen.
  assetsReady = (async () => {
    const renderer = player.getRenderer();
    const pack = location.protocol === 'file:' && !('muniplayAssets' in window) ? null : await loadGameAssetPack(DEFAULT_GAME_ASSETS_BASE_URL, {
      preloadHudClips: store.getState().arcadeHudVisible,
      streamWebGL: renderer.backend === 'webgl2',
      loadStageScenes: renderer.supportsQuality?.('medium') !== false || renderer.supportsQuality?.('high') !== false,
    });
    assetPack = pack;
    if (pack) {
      const initialStageId = resolveStageId(
        pack, initialState.stageIdOverride !== 'auto' ? initialState.stageIdOverride : null,
      );
      await loadStageBackdropImage(pack, initialStageId);
      applyPlayerStageId(player, initialStageId);
      applyPlayerAssetPack(player, pack);
      applyPlayerFieldWallId(player, initialState.fieldWallTheme);
      appliedStageId = initialStageId;
      applyPlayerHudVisible(player, initialState.arcadeHudVisible);
      applyPlayerHudProfile(player, {
        frameTheme: initialState.hudFrameTheme,
        showCharacterWing: initialState.arcadeHudWingVisible,
      });
    }

    const catalog = pack ? await loadOfficialChartCatalog(DEFAULT_GAME_ASSETS_BASE_URL, pack) : [];
    officialCatalog = catalog;

    studioCatalog = pack
      ? await loadStudioCatalog(DEFAULT_GAME_ASSETS_BASE_URL, catalog, pack.manifest)
      : EMPTY_CATALOG;
    optionsPanel.setCatalog(studioCatalog, !!pack);
    publishSongLibrary();

    if (pack?.manifest.seManifest) {
      try {
        await player.getAudioEngine().loadSePackManifest(resolveGameAssetUrl(pack.baseUrl, pack.manifest.seManifest));
      } catch {
        // The procedural SynthSeBank stays active.
      }
    }
    if (pack) await applySystemVoice(false);
    applySkillFromState();
    await applyProfileFromState();
  })().catch((error: unknown) => {
    console.warn('Could not initialize Studio assets', error);
  });

  const readyPromise = (async () => {
    await assetsReady;
    await songPacks.library.ready;
    catalogReady = true;
    publishSongLibrary();
    let bootToken = 0;
    if (songLoadToken === 0) {
      try {
        const song = [...songPacks.songs, ...officialCatalog].find((entry) =>
          entry.difficulties.some((_, i) => libraryChartId(entry, i) === restoredChart));
        if (song) {
          bootToken = 1;
          const idx = song.difficulties.findIndex((_, i) => libraryChartId(song, i) === restoredChart);
          await loadOfficialSong(song, idx);
        } else {
          const demo = DEMO_CATALOG.find((entry) => restoredChart?.startsWith(entry.id + '.'));
          const format = restoredChart?.endsWith('.sus') ? 'sus' : restoredChart?.endsWith('.ugc') ? 'ugc' : 'c2s';
          if (demo) {
            bootToken = 1;
            await queueSongLoad(signal => loadDemoByEntry(demo, format, signal), false, demo.title);
          }
        }
      } catch {
        // Restore the default chart if the saved chart can no longer be loaded.
      }
    }
    if (bootToken === songLoadToken && !player.getChart() && officialCatalog.length) {
      const song = officialCatalog[0];
      await loadOfficialSong(song, song.difficulties.length - 1).catch(() => null);
    }
    await finishSongLoads();
    try {
      if (!player.getChart()) {
        const demo = DEMO_CATALOG[0];
        await queueSongLoad(signal => loadDemoByEntry(demo, 'c2s', signal), false, demo.title);
      }
      await finishSongLoads();
      if (player.getState() !== 'playing') player.renderNow();
    } finally {
      booting = false;
      syncStageActions();
    }
  })();

  // --- Expose `window.__MUNIPLAY__` SDK & E2E Telemetry Handle ---
  const camOracle = createCameraMatrices(CAMERA_MOTION_0.aspect);

  window.__MUNIPLAY__ = {
    player,
    element: playerEl,
    store,
    readyPromise,
    async loadDemo(id, format = 'c2s') {
      const entry = getDemoById(id);
      if (!entry) throw new Error(`Unknown demo id "${id}"`);
      const chart = await queueSongLoad(signal => loadDemoByEntry(entry, format, signal), false, entry.title);
      if (!chart) throw new DOMException('Load superseded', 'AbortError');
      return chart;
    },
    async loadOfficial(musicId, diffId = 3) {
      const song = officialCatalog.find((s) => s.musicId === String(musicId));
      if (!song) throw new Error(`Unknown official musicId "${musicId}"`);
      const idx = song.difficulties.findIndex((d) => d.id === diffId);
      return loadOfficialSong(song, idx >= 0 ? idx : song.difficulties.length - 1);
    },
    getOfficialCatalog: () => officialCatalog,
    getAssetPack: () => assetPack,
    setMode(mode, replay) {
      player.setMode(mode, replay);
      store.setMode(mode);
    },
    stepFrame(curFrame, input, render = true) {
      return player.stepFrame(curFrame, input, render);
    },
    stepToEnd(stepFrames = 1, renderEvery = 30): StepToEndReport {
      const chart = player.getChart();
      if (!chart) {
        throw new Error('No chart loaded in MuniPlay Studio');
      }
      player.pause();
      player.stop();
      player.renderNow(0);
      const resourceAllocBefore = player.getTelemetry().renderer.resourceAllocCount;

      const endFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 24;
      const step = Math.max(0.5, stepFrames);
      let maxDrawCalls = 0;
      let minDrawCalls = Number.POSITIVE_INFINITY;
      let framesStepped = 0;
      let renderedFrames = 0;

      const t0 = performance.now();
      batchStepping = true;
      try {
        for (let f = -60; f <= endFrame; f += step) {
          const shouldRender = renderEvery > 0 && framesStepped % renderEvery === 0;
          player.stepFrame(f, undefined, shouldRender);
          framesStepped++;
          if (shouldRender) {
            renderedFrames++;
            const dc = player.getTelemetry().renderer.drawCalls;
            if (dc > maxDrawCalls) maxDrawCalls = dc;
            if (dc < minDrawCalls) minDrawCalls = dc;
          }
        }
      } finally {
        batchStepping = false;
      }
      player.renderNow(endFrame * MS_PER_FRAME);
      renderedFrames++;
      const finalTel = player.getTelemetry().renderer;
      if (finalTel.drawCalls > maxDrawCalls) maxDrawCalls = finalTel.drawCalls;
      if (finalTel.drawCalls < minDrawCalls) minDrawCalls = finalTel.drawCalls;

      const elapsedMs = performance.now() - t0;
      const snap = player.getSnapshot()!;
      refreshSnapshot(snap);
      bottomDock.updatePlaybackTime(chart.finalMsec);

      return {
        snapshot: { ...snap, counts: { ...snap.counts } },
        maxDrawCalls,
        minDrawCalls: Number.isFinite(minDrawCalls) ? minDrawCalls : 0,
        resourceAllocBefore,
        resourceAllocAfter: finalTel.resourceAllocCount,
        resourceAllocDelta: finalTel.resourceAllocCount - resourceAllocBefore,
        framesStepped,
        renderedFrames,
        elapsedMs,
      };
    },
    getSnapshot: () => player.getSnapshot(),
    getTelemetry: () => player.getTelemetry(),
    getJudgeHistory: () => player.getJudgeHistory(),
    getChart: () => player.getChart(),
    getPlayOptions: () => player.getPlayOptions(),
    getActiveChartMeta: () => store.getState().activeChart,
    verifyCurrentReplay() {
      const replay = player.exportReplay();
      if (!replay) return null;
      return player.verifyReplay(replay);
    },
    projectLandmark(x, y, z, width = 1920, height = 1080) {
      return projectWorldToScreen(x, y, z, width, height, camOracle.viewProj);
    },
    sampleCanvasPixels(): CanvasPixelSample {
      const canvas = player.getCanvas();
      const backend = player.getRenderer().backend;
      const w = canvas.width;
      const h = canvas.height;
      player.renderNow();

      const unique = new Set<number>();
      let nonBlack = 0;
      let lumaSum = 0;
      let totalSampled = 0;

      if (backend === 'webgl2') {
        const gl = canvas.getContext('webgl2');
        if (gl && w > 0 && h > 0) {
          const patchW = Math.min(w, 160);
          const patchH = Math.min(h, 90);
          const ox = Math.floor((w - patchW) / 2);
          const oy = Math.floor((h - patchH) / 2);
          const buf = new Uint8Array(patchW * patchH * 4);
          gl.finish();
          gl.readPixels(ox, oy, patchW, patchH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          totalSampled = patchW * patchH;
          for (let i = 0; i < buf.length; i += 4) {
            const r = buf[i];
            const g = buf[i + 1];
            const b = buf[i + 2];
            if (r > 3 || g > 3 || b > 3) nonBlack++;
            lumaSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
            unique.add(((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2));
          }
        }
      }

      return {
        width: w,
        height: h,
        backend,
        nonBlackPixels: nonBlack,
        totalSampled,
        uniqueColors: unique.size,
        avgLuma: totalSampled > 0 ? lumaSum / totalSampled : 0,
      };
    },
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapStudio);
} else {
  bootstrapStudio();
}
