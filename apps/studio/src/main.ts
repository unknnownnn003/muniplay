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
  type JudgeHistoryEntry,
  type MuniPlayer,
  type MuniPlayerElement,
  type PlayerTelemetry,
  defineMuniPlayer,
} from '@muniplay/player';
import {
  type ProjectedPoint,
  createCameraMatrices,
  projectWorldToScreen,
} from '@muniplay/renderer';
import {
  DEMO_CATALOG,
  type DemoAudioPcm,
  type DemoEntry,
  getDemoById,
} from './demos/index.js';
import { AnalyticsPanel } from './panels/analytics-panel.js';
import { BottomDock } from './panels/bottom-dock.js';
import { ControllerPanel } from './panels/controller-panel.js';
import { HeaderBar } from './panels/header-bar.js';
import { LoaderPanel, extractDroppedFiles } from './panels/loader-panel.js';
import { OptionsPanel } from './panels/options-drawer.js';
import {
  type ActiveChartMetadata,
  type DrawerTab,
  StudioStore,
  noteThicknessStepToMultiplier,
} from './store.js';
import { getDifficultyLabel } from './ui/primitives.js';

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
  loadDemo(
    id: DemoEntry['id'],
    format?: ChartFormat,
  ): Promise<ChartData>;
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

  // Fallback PCM16 WAV Blob
  const numFrames = pcm.left.length;
  const dataSize = numFrames * 4;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, pcm.left[i]));
    const r = Math.max(-1, Math.min(1, pcm.right[i]));
    view.setInt16(off, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(off + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    off += 4;
  }
  return new Blob([ab], { type: 'audio/wav' });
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

  // Register `<muni-player>` Web Component (uses `@muniplay/renderer` WebGL2 default factory out of the box)
  defineMuniPlayer('muni-player');

  const store = new StudioStore();
  const initialState = store.getState();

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
  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.dataset.visible = 'true';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.dataset.visible = 'false';
      toastTimer = null;
    }, 1800);
  };

  // --- Mount `<muni-player>` inside Central Stage ---
  const workspace = document.createElement('main');
  workspace.className = 'studio-workspace';

  const stageViewport = document.createElement('div');
  stageViewport.className = 'stage-viewport';
  stageViewport.dataset.testid = 'stage-viewport';

  const playerEl = document.createElement('muni-player') as MuniPlayerElement;
  playerEl.setAttribute('mode', initialState.mode);
  playerEl.setAttribute('field-info', initialState.fieldInfoMode);

  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'stage-drop-overlay';
  dropOverlay.innerHTML =
    '<div class="stage-drop-title">Drop CHUNITHM Chart, Music.xml, or Audio</div><div class="stage-drop-sub">.c2s · .sus · .ugc · Music.xml · .mp3 / .ogg / .wav / .flac / .m4a</div>';

  stageViewport.appendChild(playerEl);
  stageViewport.appendChild(dropOverlay);
  stageViewport.appendChild(toastEl);

  // Theater Exit Pill
  const theaterExitBtn = document.createElement('button');
  theaterExitBtn.type = 'button';
  theaterExitBtn.className = 'theater-exit-pill';
  theaterExitBtn.innerHTML = 'Exit Theater <span class="kbd-hint">F</span>';
  theaterExitBtn.addEventListener('click', () => store.setTheaterMode(false));

  // --- Right Slide-Over Drawer (380px, 4 Tabs) ---
  const drawerEl = document.createElement('aside');
  drawerEl.className = 'studio-drawer';
  drawerEl.dataset.open = 'false';
  drawerEl.dataset.testid = 'studio-drawer';
  drawerEl.setAttribute('aria-label', 'Workbench inspector drawer');

  const drawerHeader = document.createElement('div');
  drawerHeader.className = 'drawer-header';

  const drawerTabList = document.createElement('div');
  drawerTabList.className = 'drawer-tabs';
  drawerTabList.setAttribute('role', 'tablist');

  const drawerTabBtns = new Map<DrawerTab, HTMLButtonElement>();
  const drawerTabDefs: ReadonlyArray<{ id: DrawerTab; label: string }> = [
    { id: 'options', label: 'Options' },
    { id: 'charts', label: 'Charts' },
    { id: 'analytics', label: 'Analytics' },
    { id: 'input', label: 'Input' },
  ];

  for (const t of drawerTabDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'drawer-tab-btn';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.textContent = t.label;
    btn.dataset.testid = `drawer-tab-${t.id}`;
    btn.addEventListener('click', () => store.setDrawerTab(t.id));
    drawerTabBtns.set(t.id, btn);
    drawerTabList.appendChild(btn);
  }

  const closeDrawerBtn = document.createElement('button');
  closeDrawerBtn.type = 'button';
  closeDrawerBtn.className = 'btn btn-ghost btn-icon';
  closeDrawerBtn.title = 'Close Drawer (Esc)';
  closeDrawerBtn.setAttribute('aria-label', 'Close drawer');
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

  const headerBar = new HeaderBar(initialState, {
    onModeChange: (mode) => {
      store.setMode(mode);
    },
    onToggleDrawer: (tab) => store.toggleDrawerTab(tab),
    onToggleTheater: () => store.setTheaterMode(!store.getState().theaterMode),
  });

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
      showToast(`Loop A set at ${(curMs / 1000).toFixed(2)}s`);
    },
    onSetLoopB: () => {
      const curMs = Math.max(0, player.getAudioEngine().getMediaMs());
      const curA = store.getState().loopStartMs ?? 0;
      if (curMs > curA + 250) {
        store.setLoopRange(curA, curMs);
        showToast(`Loop A–B active (${(curA / 1000).toFixed(2)}s – ${(curMs / 1000).toFixed(2)}s)`);
      } else {
        showToast('Loop B must be after Loop A');
      }
    },
    onClearLoop: () => {
      store.setLoopRange(null, null);
      showToast('A–B Loop cleared');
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
      showToast(next === 'preserve-pitch' ? 'Pitch Preservation ON' : 'Varispeed Mode');
    },
  });

  // --- Drawer Panels ---
  const optionsPanel = new OptionsPanel(store, {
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
    });
    bottomDock.setChart(chart, player.getAudioEngine().getDurationMs());
    loaderPanel.updateChartTelemetry(chart);
    headerBar.updateSnapshot(player.getSnapshot());
    analyticsPanel.update(player.getSnapshot());
    showToast(`Loaded ${demo.title} (.${actualFormat.toUpperCase()})`);
    return chart;
  }

  const loaderPanel = new LoaderPanel(initialState, {
    onLoadDemo: async (demo, format) => {
      await loadDemoByEntry(demo, format);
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
      store.setActiveChart({
        id: filename,
        title: metaOverride?.title ?? chart.header.title ?? filename.replace(/\.(c2s|sus|ugc)$/i, ''),
        subtitle: filename,
        artist: metaOverride?.artist ?? chart.header.artist ?? 'Local Chart',
        designer: metaOverride?.designer ?? chart.header.creator ?? '',
        difficulty: diff,
        difficultyLabel: metaOverride?.difficultyLabel ?? getDifficultyLabel(diff),
        level: metaOverride?.level ?? chart.header.level ?? 0,
        bpmDisplay: metaOverride?.bpmDisplay ?? String(Math.round(bpm0)),
        format,
        isDemo: false,
        musicXml: metaOverride?.musicXml,
      });
      bottomDock.setChart(chart, player.getAudioEngine().getDurationMs());
      loaderPanel.updateChartTelemetry(chart);
      headerBar.updateSnapshot(player.getSnapshot());
      analyticsPanel.update(player.getSnapshot());
      showToast(`Loaded ${filename}`);
    },
    onLoadLocalAudio: async (audioFile) => {
      await player.getAudioEngine().loadBgm(audioFile);
      bottomDock.setChart(player.getChart(), player.getAudioEngine().getDurationMs());
      showToast(`Attached BGM: ${audioFile.name}`);
    },
  });

  const analyticsPanel = new AnalyticsPanel({
    getChart: () => player.getChart(),
    getJudgeHistory: () => player.getJudgeHistory(),
    getOffsetB: () => store.getState().playOptions.offsetB,
    onApplyOffsetB: (nextOffsetB) => {
      store.setPlayOptions({ offsetB: nextOffsetB });
      showToast(`Applied Offset B = ${nextOffsetB >= 0 ? '+' : ''}${nextOffsetB.toFixed(1)}f`);
    },
    onExportReplay: () => player.exportReplay(),
    onImportReplay: (replay) => {
      player.setMode('replay', replay);
      store.setMode('replay');
      showToast(`Loaded Replay (${replay.inputs.length} inputs)`);
    },
    onVerifyReplay: (replay) => player.verifyReplay(replay),
  });

  const controllerPanel = new ControllerPanel(store);

  drawerBody.appendChild(optionsPanel.element);
  drawerBody.appendChild(loaderPanel.element);
  drawerBody.appendChild(analyticsPanel.element);
  drawerBody.appendChild(controllerPanel.element);

  // Assemble DOM shell (connecting `<muni-player>` triggers `connectedCallback`!)
  root.appendChild(headerBar.element);
  root.appendChild(workspace);
  root.appendChild(bottomDock.element);
  root.appendChild(theaterExitBtn);

  // Now `<muni-player>` is connected and owns the real WebGL2 MuniPlayer instance
  player = playerEl.player!;

  // Apply persisted preferences onto the live player
  player.setPlayOptions(initialState.playOptions);
  player.setStagePalette(initialState.stagePalette);
  player.setFieldInfoMode(initialState.fieldInfoMode);
  player.setNoteThickness(noteThicknessStepToMultiplier(initialState.noteThicknessStep));
  player.getAudioEngine().setBgmVolume(initialState.bgmVolume);
  player.getAudioEngine().setMasterSeVolume(initialState.masterSeVolume);
  void player.setSePreset(initialState.sePreset);
  player.getKeyboardAdapter()?.setBindings(initialState.keyboardBindings);

  // Wire optical touch deck & hardware controllers into MuniPlayer's InputHub
  bottomDock.attachInputHub(player.getInputHub());
  controllerPanel.attachInputHub(player.getInputHub());

  // Sync optical 16x2 deck width to match the 16:9 playfield width cleanly
  const syncOpticalDeckSize = () => {
    const rect = stageViewport.getBoundingClientRect();
    bottomDock.syncOpticalWidth(rect.width, rect.height);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const stageRo = new ResizeObserver(() => syncOpticalDeckSize());
    stageRo.observe(stageViewport);
  }
  syncOpticalDeckSize();

  // --- Subscribe Store Changes -> Player & Panels ---
  const syncKeyboardEnabled = () => {
    const s = store.getState();
    const shouldCapture = s.mode === 'play' || s.activeDrawerTab === 'input';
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

  syncDrawerDom(initialState.activeDrawerTab);
  syncKeyboardEnabled();

  store.subscribe((next, prev) => {
    root.dataset.theater = String(next.theaterMode);
    syncDrawerDom(next.activeDrawerTab);

    if (next.playOptions !== prev.playOptions) {
      player.setPlayOptions(next.playOptions);
    }
    if (next.mode !== prev.mode) {
      player.setMode(next.mode);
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
    if (next.bgmVolume !== prev.bgmVolume) {
      player.getAudioEngine().setBgmVolume(next.bgmVolume);
    }
    if (next.masterSeVolume !== prev.masterSeVolume) {
      player.getAudioEngine().setMasterSeVolume(next.masterSeVolume);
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

  player.on('play', () => {
    bottomDock.setPlaying(true);
    hideToast();
  });
  player.on('pause', () => bottomDock.setPlaying(false));
  player.on('stop', () => {
    bottomDock.setPlaying(false);
    activeAutoHits.length = 0;
    bottomDock.updatePlaybackTime(0);
    headerBar.updateSnapshot(player.getSnapshot());
    analyticsPanel.update(player.getSnapshot());
  });
  player.on('ended', ({ snapshot }) => {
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
    if (!batchStepping) {
      bottomDock.updatePlaybackTime(snap.curMs);
    }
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

  // --- 60fps UI Telemetry & Touch-Deck Sensor Sync Loop ---
  let lastAnalyticsSync = 0;
  const uiLoop = (nowPerfMs: number) => {
    const curMs = player.getAudioEngine().getMediaMs(nowPerfMs);
    if (player.getState() === 'playing') {
      bottomDock.updatePlaybackTime(curMs);
    }

    const vis = player.getInputHub().getVisualState();
    let autoGround = 0;
    let autoAir = 0;
    if (player.getMode() !== 'play' && player.getState() === 'playing') {
      const autoMasks = computeAutoplayVisualMasks(player.getChart(), curMs, activeAutoHits, nowPerfMs);
      autoGround = autoMasks.groundMask;
      autoAir = autoMasks.airMask;
    }
    bottomDock.updateSensorLights(vis.groundMask, vis.airMask, autoGround, autoAir);

    const activeTab = store.getState().activeDrawerTab;
    if (activeTab === 'input') {
      controllerPanel.updateLiveMonitor(vis.groundMask, vis.airMask);
    } else if (activeTab === 'analytics' && nowPerfMs - lastAnalyticsSync > 120) {
      lastAnalyticsSync = nowPerfMs;
      analyticsPanel.update(player.getSnapshot());
    }

    requestAnimationFrame(uiLoop);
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

    // Always allow Escape to exit theater, close drawer, or pause
    if (ev.code === 'Escape') {
      if (state.theaterMode) {
        store.setTheaterMode(false);
      } else if (state.activeDrawerTab !== null) {
        store.setDrawerTab(null);
      } else if (isPlaying) {
        player.pause();
      }
      return;
    }

    // During active PLAY gameplay, suppress ALL single-key Studio hotkeys (Space/R/O/L/A/I/F/arrows/brackets)
    // so gameplay keys never pause or open drawers mid-song; allow dedicated KeyP pause if unbound.
    if (isPlayMode && isPlaying) {
      if (ev.code === 'KeyP' && !isGameplayKey) {
        ev.preventDefault();
        player.pause();
      }
      return;
    }

    // In PLAY mode while paused, allow Space to start/resume playback unless the Input drawer is open for testing
    if (ev.code === 'Space' && isPlayMode && !isPlaying && state.activeDrawerTab !== 'input') {
      ev.preventDefault();
      void player.play();
      return;
    }

    // Otherwise in PLAY mode, never hijack keys bound to gameplay lanes/air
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

  // --- Load Initial Showcase Demo 1 (Prism Calibration .c2s) ---
  const readyPromise = loadDemoByEntry(DEMO_CATALOG[0], 'c2s').then(() => {
    player.renderNow(0);
  });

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
      // Force one baseline render so all steady-state GPU resources are already initialized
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
      // Final render at chart end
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
      // Render synchronously in this turn before reading framebuffer pixels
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
