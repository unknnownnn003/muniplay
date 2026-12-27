import './styles/tokens.css';
import './styles/studio.css';

import {
  CAMERA_MOTION_0,
  type ChartData,
  type ChartFormat,
  type FrameInputEvent,
  MS_PER_FRAME,
  type PlayOptions,
  type ReplayData,
  type ReplayVerificationResult,
  type SimulationMode,
  type SimulationSnapshot,
  type StepResult,
  detectChartFormat,
} from '@muniplay/core';
import {
  type AudioSourceInput,
  type CustomSePackSource,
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
  getDemoById,
} from './demos/index.js';
import { type StudioLocale, t } from './i18n/index.js';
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
import { AnalyticsPanel } from './panels/analytics-panel.js';
import { BottomDock } from './panels/bottom-dock.js';
import { ControllerPanel } from './panels/controller-panel.js';
import { HeaderBar } from './panels/header-bar.js';
import { LoaderPanel, extractDroppedFiles } from './panels/loader-panel.js';
import { SongPackControls } from './song-pack/controls.js';
import { isPackSong, libraryChartId } from './song-pack/indexer.js';
import { OptionsPanel } from './panels/options-drawer.js';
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
  StudioStore,
  noteThicknessStepToMultiplier,
} from './store.js';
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

function computeMeasureMs(chart: ChartData | null, curMs: number, deltaBars: number): number {
  if (!chart || chart.bpmTable.length === 0) {
    return Math.max(0, curMs + deltaBars * 2000);
  }
  const bpms = chart.bpmTable;
  let lo = 0;
  let hi = bpms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (bpms[mid].msec <= curMs) lo = mid;
    else hi = mid - 1;
  }
  const seg = bpms[lo];
  const bpm = Math.max(10, seg.bpm);
  const msPerBar = (60000 / bpm) * 4;
  const elapsedBars = Math.round((curMs - seg.msec) / msPerBar);
  const targetMs = seg.msec + (elapsedBars + deltaBars) * msPerBar;
  return Math.max(0, Math.min(chart.finalMsec + 1500, targetMs));
}

function computeAutoplayVisualMasks(
  chart: ChartData | null,
  curMs: number,
  activeHits: ReadonlyArray<{ lane: number; width: number; isAir: boolean; expirePerfMs: number }>,
  nowPerfMs: number,
): { groundMask: number; airMask: number } {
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

  return { groundMask: groundMask >>> 0, airMask: airMask & 0x3f };
}

function bootstrapStudio(): void {
  const root = document.getElementById('app');
  if (!root) return;

  defineMuniPlayer('muni-player');

  const store = new StudioStore();
  const initialState = store.getState();
  const compactTouch = window.matchMedia?.('(pointer: coarse) and (max-height: 600px)');
  const portraitTouch = window.matchMedia?.('(pointer: coarse) and (orientation: portrait)');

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
  toastEl.className = 'stage-status-toast mono';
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

  const stageFrame = document.createElement('div');
  stageFrame.className = 'stage-frame';
  stageFrame.dataset.testid = 'stage-frame';
  stageViewport.append(stageFrame);

  const playerEl = document.createElement('muni-player') as MuniPlayerElement;
  if (window.matchMedia?.('(pointer: coarse)').matches) playerEl.setAttribute('fixed-frame', '');
  playerEl.canvasTouchSurface = stageViewport;
  playerEl.setTouchAirOptions(initialState.touchAirOptions);
  playerEl.setAttribute('mode', initialState.mode);
  playerEl.setQuality(initialState.quality);
  playerEl.setAttribute('field-info', initialState.fieldInfoMode);
  playerEl.setAttribute('lang', initialState.locale);

  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'stage-drop-overlay';
  const dropTitleEl = document.createElement('div');
  dropTitleEl.className = 'stage-drop-title';
  const dropSubEl = document.createElement('div');
  dropSubEl.className = 'stage-drop-sub';
  dropOverlay.appendChild(dropTitleEl);
  dropOverlay.appendChild(dropSubEl);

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

  const rotatePrompt = document.createElement('p');
  rotatePrompt.className = 'stage-rotate-prompt';

  // --- Right Slide-Over Drawer (380px, 4 Tabs) ---
  const drawerEl = document.createElement('aside');
  drawerEl.className = 'studio-drawer';
  drawerEl.dataset.open = 'false';
  drawerEl.dataset.testid = 'studio-drawer';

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
  async function syncStageForChart(chartStageId?: string): Promise<void> {
    const override = store.getState().stageIdOverride;
    const targetStageId = resolveStageId(assetPack, override !== 'auto' ? override : chartStageId);
    wantedStageId = targetStageId;
    if (targetStageId === appliedStageId) return;
    if (assetPack) {
      await loadStageBackdropImage(assetPack, targetStageId);
      if (wantedStageId !== targetStageId) return; // a later choice took over while loading
    }
    appliedStageId = targetStageId;
    applyPlayerStageId(player, targetStageId);
    if (player.getState() !== 'playing') {
      player.renderNow();
    }
  }

  // One song at a time: music decodes slowly enough for two loads to mix chart and sound.
  let songLoad: Promise<unknown> = Promise.resolve();
  let songLoadToken = 0;

  /** Resolves to null when another song was chosen before this one began to load. */
  function loadOfficialSong(
    song: OfficialChartMeta,
    difficultyIndex: number,
    attachedBgm?: File | null,
    fromPicker = false,
  ): Promise<ChartData | null> {
    return queueSongLoad(() => loadOfficialSongNow(song, difficultyIndex, attachedBgm), fromPicker);
  }

  function queueSongLoad(loadChart: () => Promise<ChartData>, fromPicker: boolean): Promise<ChartData | null> {
    const autoStart = fromPicker && compactTouch?.matches;
    if (autoStart) void player.getAudioEngine().unlock();
    const token = ++songLoadToken;
    const load = songLoad.then(async () => {
      if (token !== songLoadToken) return null;
      const chart = await loadChart();
      if (autoStart && token === songLoadToken && compactTouch?.matches && !portraitTouch?.matches) {
        await player.play();
      }
      return chart;
    });
    songLoad = load.catch(() => undefined);
    return load;
  }

  async function loadOfficialSongNow(
    song: OfficialChartMeta,
    difficultyIndex: number,
    attachedBgm?: File | null,
  ): Promise<ChartData> {
    try {
      const pack = isPackSong(song) ? song : null;
      const bgmFile = attachedBgm ?? loaderPanel.getAttachedOfficialBgm(song.musicId);
      const res = await loadOfficialChart(song, difficultyIndex, {
        player,
        assetPack,
        stageIdOverride: store.getState().stageIdOverride,
        attachedBgmFile: bgmFile,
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
      headerBar.updateSnapshot(player.getSnapshot());
      analyticsPanel.update(player.getSnapshot());
      const loaded = t(locale, pack ? 'packsLoaded' : 'toastLoadedOfficial', {
        title: song.title, diff: getDifficultyCode(diff.id), lv: levelDisplay,
      });
      showToast(pack && res.usedGuideAudio ? `${loaded} ${t(locale, 'packsGuide')}` : loaded);
      return res.chart;
    } catch (err) {
      const locale = store.getState().locale;
      showToast(isPackSong(song)
        ? t(locale, 'packsLoadError')
        : t(locale, 'toastOfficialLoadError', { msg: (err as Error).message }));
      throw err;
    }
  }

  const headerBar = new HeaderBar(initialState, {
    onModeChange: (mode) => {
      store.setMode(mode);
    },
    onToggleDrawer: (tab) => store.toggleDrawerTab(tab),
    onToggleTheater: () => store.setTheaterMode(!store.getState().theaterMode),
    onToggleLocale: () => {
      const next: StudioLocale = store.getState().locale === 'zh-CN' ? 'en' : 'zh-CN';
      store.setLocale(next);
    },
    onSelectOfficialChart: (song, diffIdx) => {
      void loadOfficialSong(song, diffIdx, undefined, true).catch(() => undefined);
    },
  }, songPacks);

  const bottomDock = new BottomDock(initialState, {
    onTogglePlay: () => {
      if (player.getState() === 'playing') {
        player.pause();
      } else {
        void player.play();
      }
    },
    onRestart: () => {
      const wasPlaying = player.getState() === 'playing';
      player.stop();
      if (wasPlaying) void player.play();
    },
    onStepMeasure: (deltaBars) => {
      const curMs = player.getAudioEngine().getMediaMs();
      const targetMs = computeMeasureMs(player.getChart(), curMs, deltaBars);
      player.seek(targetMs);
    },
    onSeek: (ms) => {
      player.seek(ms);
    },
    onSetLoopA: () => {
      const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
      const curB = store.getState().loopEndMs;
      const nextB = curB !== null && curB > curMs + 250 ? curB : null;
      store.setLoopRange(curMs, nextB);
      showToast(t(store.getState().locale, 'toastLoopASet', { sec: (curMs / 1000).toFixed(2) }));
    },
    onSetLoopB: () => {
      const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
      const curA = store.getState().loopStartMs ?? 0;
      if (curMs > curA + 250) {
        store.setLoopRange(curA, curMs);
        showToast(
          t(store.getState().locale, 'toastLoopABActive', {
            a: (curA / 1000).toFixed(2),
            b: (curMs / 1000).toFixed(2),
          }),
        );
      } else {
        showToast(t(store.getState().locale, 'toastLoopBError'));
      }
    },
    onClearLoop: () => {
      store.setLoopRange(null, null);
      showToast(t(store.getState().locale, 'toastLoopCleared'));
    },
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
  const optionsPanel = new OptionsPanel(store, {
    onTouchAirPreview: previewTouchAir,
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

  async function loadDemoByEntry(demo: DemoEntry, format: ChartFormat): Promise<ChartData> {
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
    const chart = await player.load(
      { text: srcText, format: actualFormat, filename: `${demo.id}.${actualFormat}` },
      bgm,
    );

    best.select(chart, `demo.${demo.id}.${actualFormat}.${demo.difficulty}`);
    const activeStageId =
      store.getState().stageIdOverride !== 'auto'
        ? store.getState().stageIdOverride
        : DEFAULT_STAGE_ID;
    await syncStageForChart(DEFAULT_STAGE_ID);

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
      subtitle: demo.subtitle,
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
    headerBar.updateSnapshot(player.getSnapshot());
    analyticsPanel.update(player.getSnapshot());
    showToast(
      t(store.getState().locale, 'toastLoadedDemo', {
        title: demo.title,
        fmt: actualFormat.toUpperCase(),
      }),
    );
    return chart;
  }

  const loaderPanel = new LoaderPanel(initialState, {
    onLoadOfficialChart: async (song, diffIdx, attachedBgm) => {
      await loadOfficialSong(song, diffIdx, attachedBgm, true).catch(() => undefined);
    },
    onAttachOfficialBgm: async (song, audioFile) => {
      const active = store.getState().activeChart;
      if (active.musicId === song.musicId) {
        await player.getAudioEngine().loadBgm(audioFile);
        bottomDock.setChart(player.getChart(), player.getAudioEngine().getDurationMs());
      }
      showToast(t(store.getState().locale, 'toastAttachedBgm', { name: audioFile.name }));
    },
    onLoadDemo: async (demo, format) => {
      if (compactTouch?.matches) {
        await queueSongLoad(() => loadDemoByEntry(demo, format), true);
      } else {
        await loadDemoByEntry(demo, format);
      }
    },
    onLoadLocalChart: async (text, filename, metaOverride, audioFile) => {
      const detected = detectChartFormat(text, filename);
      const format: ChartFormat = detected === 'unknown' ? 'c2s' : detected;
      const chart = await player.load(
        { text, filename, format },
        audioFile !== undefined ? audioFile : undefined,
      );
      const bpm0 = chart.bpmTable[0]?.bpm ?? chart.header.bpmDef[0] ?? 120;
      const diff = metaOverride?.difficulty ?? chart.header.difficulty ?? 3;
      best.select(chart, localChartKey(text, format, diff));
      const title =
        metaOverride?.title ?? chart.header.title ?? filename.replace(/\.(c2s|sus|ugc)$/i, '');
      const artist =
        metaOverride?.artist ?? chart.header.artist ?? t(store.getState().locale, 'localChartArtist');
      const level = metaOverride?.level ?? chart.header.level ?? 0;

      await syncStageForChart(DEFAULT_STAGE_ID);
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
        subtitle: filename,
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
      headerBar.updateSnapshot(player.getSnapshot());
      analyticsPanel.update(player.getSnapshot());
      showToast(t(store.getState().locale, 'toastLoadedLocal', { name: filename }));
    },
    onLoadLocalAudio: async (audioFile) => {
      await player.getAudioEngine().loadBgm(audioFile);
      bottomDock.setChart(player.getChart(), player.getAudioEngine().getDurationMs());
      showToast(t(store.getState().locale, 'toastAttachedBgm', { name: audioFile.name }));
    },
    onImportSongPacks: async (files) => {
      store.setDrawerTab('charts');
      await songPacks.importFiles(files);
    },
  }, songPacks);

  function publishSongLibrary() {
    const songs = [...songPacks.songs, ...officialCatalog];
    loaderPanel.setOfficialCatalog(songs);
    headerBar.setOfficialCatalog(songs);
  }
  songPacks.onCatalogChange(publishSongLibrary);

  const analyticsPanel = new AnalyticsPanel(initialState.locale, {
    getChart: () => player.getChart(),
    getJudgeHistory: () => player.getJudgeHistory(),
    getOffsetB: () => store.getState().playOptions.offsetB,
    onApplyOffsetB: (nextOffsetB) => {
      store.setPlayOptions({ offsetB: nextOffsetB });
      const formatted = `${nextOffsetB >= 0 ? '+' : ''}${nextOffsetB.toFixed(1)}`;
      showToast(t(store.getState().locale, 'toastAppliedOffsetB', { val: formatted }));
    },
    onExportReplay: () => {
      const replay = player.exportReplay();
      // Only a BEST skip needs the target to reproduce the run.
      if (replay && replay.options.trackSkip !== 'BEST') delete replay.options.trackSkipBestScore;
      return replay;
    },
    onImportReplay: (replay) => {
      player.setMode('replay', replay);
      store.setMode('replay');
      showToast(t(store.getState().locale, 'toastLoadedReplay', { count: replay.inputs.length }));
    },
    onVerifyReplay: (replay) => player.verifyReplay(replay),
  });

  const controllerPanel = new ControllerPanel(store);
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
  root.appendChild(rotatePrompt);

  // Now `<muni-player>` is connected and owns the real WebGL2 MuniPlayer instance
  player = playerEl.player!;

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
  stageFrame.append(resultActions);

  let showResultDetails = false;
  let previousResultFocus: HTMLElement | null = null;
  const updateResultControls = (locale: StudioLocale) => {
    resultActions.setAttribute('aria-label', t(locale, 'resultActions'));
    resultDetails.textContent = t(locale, showResultDetails ? 'resultSummary' : 'resultNotes');
    resultDetails.setAttribute('aria-pressed', String(showResultDetails));
    resultRetry.textContent = t(locale, 'resultRetry');
    resultBack.textContent = t(locale, 'resultBack');
  };
  const toggleResultDetails = () => {
    showResultDetails = !showResultDetails;
    player.setResultDetails(showResultDetails);
    updateResultControls(store.getState().locale);
  };
  const exitResult = () => {
    player.stop();
    if (store.getState().theaterMode) store.setTheaterMode(false);
    store.setDrawerTab('charts');
  };
  resultDetails.addEventListener('click', toggleResultDetails);
  resultRetry.addEventListener('click', () => { void player.play(); });
  resultBack.addEventListener('click', exitResult);

  // Apply persisted preferences onto the live player
  player.setPlayOptions(initialState.playOptions);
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
    const st = store.getState();
    const profile = await buildHudProfileFromState();
    if (gen !== profileApplyGen) return;
    applyPlayerHudProfile(player, profile);
    if (st.skillId === '000000') {
      player.setSkill(null, 1);
    } else {
      const def = studioCatalog.skills.find((sk) => sk.id === st.skillId);
      if (def) player.setSkill(def, st.skillGrade);
      else player.setSkill(st.skillId, st.skillGrade);
    }
    if (player.getState() !== 'playing') player.renderNow();
  }

  function showOpeningSequence(): void {
    const st = store.getState();
    const meta = st.activeChart;
    const assetUrl = (rel: string | null | undefined) =>
      rel ? resolveGameAssetUrl(DEFAULT_GAME_ASSETS_BASE_URL, rel) : '';
    const skillDef = studioCatalog.skills.find((sk) => sk.id === st.skillId);
    const hudSkill = mapSkillHudIcon(skillDef ?? ({ id: st.skillId } as never));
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
      st.skillId === '000000'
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
    theaterExitBtn.innerHTML = `${t(locale, 'exitTheater')} <span class="kbd-hint">F</span>`;
    touchPause.setAttribute('aria-label', t(locale, 'touchPause'));
    rotatePrompt.textContent = t(locale, 'rotatePrompt');
    dropTitleEl.textContent = t(locale, 'dropOverlayTitle');
    dropSubEl.textContent = t(locale, 'dropOverlaySub');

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

  applyShellLocale(initialState.locale);

  // Wire optical touch deck & hardware controllers into MuniPlayer's InputHub
  bottomDock.attachInputHub(player.getInputHub());
  controllerPanel.attachInputHub(player.getInputHub());
  player.on('touchcontactschange', stats => controllerPanel.updateTouchStats(stats));

  // Sync optical 16x2 deck width to match the 16:9 playfield width cleanly
  const syncOpticalDeckSize = () => {
    const rect = stageViewport.getBoundingClientRect();
    bottomDock.syncOpticalWidth(rect.width, rect.height);
    if (!compactTouch?.matches || !store.getState().theaterMode) return;
    const frame = stageFrame.getBoundingClientRect();
    const style = getComputedStyle(touchPause);
    const width = touchPause.offsetWidth + 8;
    const left = frame.left - rect.left - parseFloat(style.marginLeft);
    const right = rect.right - frame.right - parseFloat(style.marginRight);
    touchPause.dataset.side = right < width && left >= width ? 'left' : 'right';
  };
  if (typeof ResizeObserver !== 'undefined') {
    const stageRo = new ResizeObserver(() => syncOpticalDeckSize());
    stageRo.observe(stageViewport);
  }
  syncOpticalDeckSize();

  // --- Subscribe Store Changes -> Player & Panels ---
  const syncKeyboardEnabled = () => {
    const s = store.getState();
    const shouldCapture = !player.isResultVisible() && (s.mode === 'play' || s.activeDrawerTab === 'input');
    player.getKeyboardAdapter()?.setEnabled(shouldCapture);
  };

  const syncDrawerDom = (tab: DrawerTab | null) => {
    const isOpen = tab !== null;
    root.dataset.drawerOpen = String(isOpen);
    drawerEl.dataset.open = String(isOpen);
    for (const [id, btn] of drawerTabBtns) {
      btn.setAttribute('aria-selected', String(tab === id));
    }
    optionsPanel.element.dataset.active = String(tab === 'options');
    loaderPanel.element.dataset.active = String(tab === 'charts');
    analyticsPanel.element.dataset.active = String(tab === 'analytics');
    controllerPanel.element.dataset.active = String(tab === 'input');
  };

  root.dataset.theater = String(initialState.theaterMode);
  syncDrawerDom(initialState.activeDrawerTab);
  syncKeyboardEnabled();

  store.subscribe((next, prev) => {
    root.dataset.theater = String(next.theaterMode);
    if (next.activeDrawerTab !== prev.activeDrawerTab) {
      syncDrawerDom(next.activeDrawerTab);
      if (next.activeDrawerTab === 'analytics') analyticsPanel.update(player.getSnapshot());
    }
    if (next.quality !== prev.quality) playerEl.setQuality(next.quality);
    if (next.touchAirOptions !== prev.touchAirOptions) playerEl.setTouchAirOptions(next.touchAirOptions);

    if (next.locale !== prev.locale) {
      applyShellLocale(next.locale);
    }
    if (next.mode !== prev.mode && player.getMode() !== next.mode) {
      player.setMode(next.mode);
    }
    if (next.playOptions !== prev.playOptions || (next.mode !== prev.mode && next.mode !== 'replay')) {
      // A replay owns its recorded skip target. Restore this chart's local target on exit.
      const target = next.mode === 'replay' ? player.getPlayOptions().trackSkipBestScore : best.score;
      player.setPlayOptions({ ...next.playOptions, trackSkipBestScore: target });
    }
    if (next.mode !== prev.mode || next.activeDrawerTab !== prev.activeDrawerTab) {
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
      next.theaterMode !== prev.theaterMode ||
      next.touchDeckVisible !== prev.touchDeckVisible ||
      next.activeDrawerTab !== prev.activeDrawerTab
    ) {
      requestAnimationFrame(() => {
        player.resize();
        syncOpticalDeckSize();
      });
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
    optionsPanel.syncState(next);
    loaderPanel.syncState(next);
    controllerPanel.syncState(next);
  });

  // --- Wire Player Events -> HUD & Autoplay Touch-Deck Highlights ---
  const activeAutoHits: Array<{ lane: number; width: number; isAir: boolean; expirePerfMs: number }> =
    [];
  let batchStepping = false;
  let touchHintShown = false;
  const showTouchInterruptionHint = () => {
    if (touchHintShown || player.getTouchContactStats().interruptions === 0) return;
    touchHintShown = true;
    showToast(t(store.getState().locale, 'touchInterrupted'), 6500);
  };

  player.on('play', () => {
    if (portraitTouch?.matches) {
      player.pause();
      return;
    }
    if (compactTouch?.matches) {
      headerBar.setPopoverOpen(false);
      store.setDrawerTab(null);
      store.setTheaterMode(true);
    }
    root.dataset.playing = 'true';
    bottomDock.setPlaying(true);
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
  portraitTouch?.addEventListener?.('change', () => {
    if (portraitTouch.matches) player.pause();
  });
  player.on('pause', () => {
    showTouchInterruptionHint();
    root.dataset.playing = 'false';
    bottomDock.setPlaying(false);
    if (compactTouch?.matches || portraitTouch?.matches) store.setTheaterMode(false);
  });
  player.on('stop', () => {
    root.dataset.playing = 'false';
    bottomDock.setPlaying(false);
    activeAutoHits.length = 0;
    bottomDock.updatePlaybackTime(0);
    headerBar.updateSnapshot(player.getSnapshot());
    analyticsPanel.update(player.getSnapshot());
  });
  player.on('ended', ({ snapshot }) => {
    showTouchInterruptionHint();
    root.dataset.playing = 'false';
    if (compactTouch?.matches) {
      queueMicrotask(() => {
        if (player.getState() === 'ended' && !player.isResultVisible()) store.setTheaterMode(false);
      });
    }
    bottomDock.setPlaying(false);
    bottomDock.updatePlaybackTime(snapshot.curMs);
    headerBar.updateSnapshot(snapshot);
    analyticsPanel.update(snapshot);
  });
  player.on('seek', ({ curMs }) => {
    activeAutoHits.length = 0;
    bottomDock.updatePlaybackTime(curMs);
    headerBar.updateSnapshot(player.getSnapshot());
    analyticsPanel.update(player.getSnapshot());
  });
  player.on('snapshot', (snap) => {
    if (!batchStepping && player.getState() !== 'playing') bottomDock.updatePlaybackTime(snap.curMs);
    headerBar.updateSnapshot(snap);
    if (!batchStepping && store.getState().activeDrawerTab === 'analytics') {
      analyticsPanel.update(snap);
    }
  });
  player.on('judge', (entry) => {
    if (player.getMode() !== 'play') {
      const chart = player.getChart();
      const tick = chart?.judgeTicks[entry.tickId];
      if (tick) {
        const isAir =
          tick.category === 'AIR' ||
          tick.category === 'AIR_ACTION' ||
          tick.category === 'AIR_HOLD_TICK' ||
          tick.category === 'AIR_SLIDE_TICK' ||
          tick.category === 'AIR_CRUSH_TICK';
        activeAutoHits.push({
          lane: tick.lane,
          width: tick.width,
          isAir,
          expirePerfMs: performance.now() + 95,
        });
        if (activeAutoHits.length > 48) {
          activeAutoHits.splice(0, activeAutoHits.length - 48);
        }
      }
    }
  });

  // The minimap and sensor lights have their own UI cadence.
  let lastUiBucket = -1;
  let lastTimeBucket = -1;
  const uiLoop = (nowPerfMs: number) => {
    requestAnimationFrame(uiLoop);
    const bucket = Math.floor(nowPerfMs * 60 / 1000);
    if (bucket === lastUiBucket) return;
    lastUiBucket = bucket;
    const playing = player.getState() === 'playing';
    const curMs = playing ? player.getAudioEngine().getMediaMs(nowPerfMs) : 0;
    const timeBucket = Math.floor(bucket / 2);
    if (playing && timeBucket !== lastTimeBucket) {
      lastTimeBucket = timeBucket;
      bottomDock.updatePlaybackTime(curMs);
    }

    const vis = player.getInputHub().getVisualState();
    let autoGround = 0;
    let autoAir = 0;
    if (player.getMode() !== 'play' && playing) {
      const autoMasks = computeAutoplayVisualMasks(
        player.getChart(),
        curMs,
        activeAutoHits,
        nowPerfMs,
      );
      autoGround = autoMasks.groundMask;
      autoAir = autoMasks.airMask;
    }
    bottomDock.updateSensorLights(vis.groundMask, vis.airMask, autoGround, autoAir);

    const activeTab = store.getState().activeDrawerTab;
    if (activeTab === 'input') {
      controllerPanel.updateLiveMonitor(vis.groundMask, vis.airMask);
    }
  };
  requestAnimationFrame(uiLoop);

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
    void extractDroppedFiles(ev.dataTransfer).then((files) => {
      if (files.length > 0) {
        void loaderPanel.handleFiles(files);
      }
    });
  });

  // --- Keyboard Shortcuts (Gameplay-Safe in PLAY mode; never hijacks browser Ctrl/Cmd/Alt) ---
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (controllerPanel.isListeningForKey()) return;
    const target = ev.target as HTMLElement | null;
    if (player.isResultVisible()) {
      if (ev.code === 'Escape') {
        ev.preventDefault();
        exitResult();
      } else if (!ev.repeat && ev.code === 'KeyD') {
        ev.preventDefault();
        toggleResultDetails();
      } else if (!ev.repeat && ev.code === 'KeyR') {
        ev.preventDefault();
        void player.play();
      }
      return;
    }
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const state = store.getState();
    const isPlayMode = state.mode === 'play';
    const isPlaying = player.getState() === 'playing';
    const kb = player.getKeyboardAdapter()?.getBindings();
    const isGameplayKey = Boolean(kb && (kb.lanes[ev.code] || kb.air[ev.code]));

    if (ev.code === 'Escape') {
      if (headerBar.isPopoverOpen()) {
        headerBar.setPopoverOpen(false);
      } else if (state.theaterMode) {
        store.setTheaterMode(false);
      } else if (state.activeDrawerTab !== null) {
        store.setDrawerTab(null);
      } else if (isPlaying) {
        player.pause();
      }
      return;
    }

    if (isPlayMode && isPlaying) {
      if (ev.code === 'KeyP' && !isGameplayKey) {
        ev.preventDefault();
        player.pause();
      }
      return;
    }

    if (ev.code === 'Space' && isPlayMode && !isPlaying && state.activeDrawerTab !== 'input') {
      ev.preventDefault();
      void player.play();
      return;
    }

    if (isPlayMode && isGameplayKey) {
      return;
    }

    switch (ev.code) {
      case 'Space':
        ev.preventDefault();
        if (isPlaying) player.pause();
        else void player.play();
        break;
      case 'KeyP':
        ev.preventDefault();
        if (isPlaying) player.pause();
        else void player.play();
        break;
      case 'KeyR': {
        ev.preventDefault();
        player.stop();
        if (isPlaying) void player.play();
        break;
      }
      case 'ArrowLeft':
        ev.preventDefault();
        player.seek(computeMeasureMs(player.getChart(), player.getAudioEngine().getMediaMs(), -1));
        break;
      case 'ArrowRight':
        ev.preventDefault();
        player.seek(computeMeasureMs(player.getChart(), player.getAudioEngine().getMediaMs(), 1));
        break;
      case 'BracketLeft': {
        ev.preventDefault();
        const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
        const curB = store.getState().loopEndMs;
        store.setLoopRange(curMs, curB !== null && curB > curMs + 250 ? curB : null);
        break;
      }
      case 'BracketRight': {
        ev.preventDefault();
        const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
        const curA = store.getState().loopStartMs ?? 0;
        if (curMs > curA + 250) store.setLoopRange(curA, curMs);
        break;
      }
      case 'Backslash':
        ev.preventDefault();
        store.setLoopRange(null, null);
        break;
      case 'KeyO':
        ev.preventDefault();
        store.toggleDrawerTab('options');
        break;
      case 'KeyL':
        ev.preventDefault();
        store.toggleDrawerTab('charts');
        break;
      case 'KeyA':
        ev.preventDefault();
        store.toggleDrawerTab('analytics');
        break;
      case 'KeyI':
        ev.preventDefault();
        store.toggleDrawerTab('input');
        break;
      case 'KeyF':
        ev.preventDefault();
        store.setTheaterMode(!state.theaterMode);
        break;
    }
  });

  // --- Boot: Load Real Game-Asset Pack + Official Catalog + Prism Calibration BEFORE readyPromise resolves ---
  // All WebGL2 textures are uploaded BEFORE frame 0 telemetry baselines are recorded (resourceAllocDelta === 0).
  const readyPromise = (async () => {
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
    optionsPanel.setCatalog(studioCatalog);
    publishSongLibrary();

    if (pack?.manifest.seManifest) {
      try {
        await player.getAudioEngine().loadSePackManifest(resolveGameAssetUrl(pack.baseUrl, pack.manifest.seManifest));
      } catch {
        // The procedural SynthSeBank stays active.
      }
    }
    if (pack) await applySystemVoice(false);
    await applyProfileFromState();

    if (songLoadToken === 0 && catalog.length > 0) {
      try {
        await loadOfficialSong(catalog[0], catalog[0].difficulties.length - 1);
      } catch {
        await loadDemoByEntry(DEMO_CATALOG[0], 'c2s');
      }
    } else if (songLoadToken === 0) {
      await loadDemoByEntry(DEMO_CATALOG[0], 'c2s');
    } else {
      await songLoad;
      if (!player.getChart()) await loadDemoByEntry(DEMO_CATALOG[0], 'c2s');
    }

    // Synchronous baseline render ensures all GPU textures & VAOs are uploaded before readyPromise resolves
    player.renderNow(0);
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
      return loadDemoByEntry(entry, format);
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
      headerBar.updateSnapshot(snap);
      analyticsPanel.update(snap);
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
