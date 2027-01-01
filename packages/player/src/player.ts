import { ResultScreen, type ResultLabels } from '@muniplay/renderer';
import {
  type ChartData,
  type ChartFormat,
  DEFAULT_PLAY_OPTIONS,
  type FrameInputEvent,
  type JudgeEvent,
  type JudgeGrade,
  type JudgeRangeTable,
  type JudgeTickCategory,
  type JudgeTimingSide,
  MS_PER_FRAME,
  type PlayOptions,
  type ReplayData,
  type ReplayVerificationResult,
  SimulationEngine,
  type SkillEngineInput,
  type SkillDefinition,
  type SimulationEngineOptions,
  type SimulationMode,
  type SimulationSnapshot,
  type StepResult,
  buildJudgeRanges,
  detectAndParseChart,
  detectChartFormat,
  normalizePlayOptions,
  resolveMapGaugeConfig,
  summarizeResultJudgements,
} from '@muniplay/core';
import {
  ArcadeHudRenderer, loadHudClipPages, reloadUploadedFieldImages, INTERRUPT_END_FRAME, SKILL_IN_FRAME, SKILL_WAIT, SKILL_WINDOW,
  gaugeDelay, prepareCanvasImage, resultDelay, resolveStageId,
} from '@muniplay/renderer';
import {
  AudioEngine,
  type AudioSourceInput,
  type CustomSePackSource,
  type PitchMode,
  type PllDiagnostics,
  type SePresetId,
} from './audio/index.js';
import type { OfflineTimeline } from './audio/offline-timeline.js';
import {
  CanvasPointerAdapter,
  InputHub,
  KeyboardAdapter,
  type KeyboardBindingConfig,
  type TouchContactStats,
  type TouchStrokeConfig,
} from './input/index.js';
import {
  type ArcadeHudFrameState,
  type ArcadeHudPlayerProfile,
  type ArcadeHudSongInfo,
  type AspectMode,
  type FieldInfoMode,
  type FieldRendererFactory,
  type FieldRendererOptions,
  type FieldWallId,
  type GameAssetPack,
  type IArcadeHudRenderer,
  type IFieldRenderer,
  type JudgeRangeConfig,
  type RenderFrameState,
  type RenderQuality,
  type RendererBackendType,
  type RendererTelemetry,
  type TouchAirOptions,
  type TouchUnprojection,
  DEFAULT_JUDGE_RANGE_CONFIG,
  DEFAULT_TOUCH_AIR_OPTIONS,
  normalizeJudgeRangeConfig,
  normalizeTouchAirOptions,
  unprojectCameraRay,
  TOUCH_JUDGE_Y,
  computeOpticalViewport,
  createFieldRendererSync,
} from './renderer-bridge.js';
import { FrameIntervals, HudCadence, isPlayerQuality, QUALITY_LEVELS, QualityController, type PlayerQuality } from './quality.js';

export { isPlayerQuality, type PlayerQuality } from './quality.js';

export type PlayerLocale = 'zh-CN' | 'en' | 'ja';

export type ChartSourceInput =
  | ChartData
  | string
  | {
      text: string;
      filename?: string;
      format?: ChartFormat;
    };

export type PlayerPlaybackState = 'idle' | 'ready' | 'playing' | 'paused' | 'ended';

export interface JudgeHistoryEntry {
  readonly tickId: number;
  readonly noteId: number;
  readonly frame: number;
  readonly curMs: number;
  readonly deltaFrames: number;
  readonly deltaMs: number;
  readonly grade: JudgeGrade;
  readonly fastLate: JudgeTimingSide;
  readonly noteKind: JudgeTickCategory;
}

/** Displays from about 100 Hz up present the low tiers at about 60 Hz. */
const FAST_REFRESH_MS = 10.1;

export interface PlayerTelemetry {
  readonly state: PlayerPlaybackState;
  readonly mode: SimulationMode;
  readonly fps: number;
  readonly quality: PlayerQuality;
  readonly activeQuality: RenderQuality;
  readonly qualityPending: boolean;
  readonly rafHz: number;
  readonly presentHz: number;
  /** 95th percentile of recent rAF intervals during playback. */
  readonly frameP95Ms: number;
  readonly longFrameRatio: number;
  /** CPU wall time of the last playback callback, or the last explicit frame while idle. */
  readonly cpuFrameMs: number;
  /** CPU time submitting the HUD, zero when the picture is reused. */
  readonly hudCpuMs: number;
  readonly hudWidth: number;
  readonly hudHeight: number;
  readonly hudHz: number;
  readonly chromiumMajor: number | null;
  readonly playbackRate: number;
  readonly pitchMode: PitchMode;
  readonly renderer: RendererTelemetry;
  readonly clock: PllDiagnostics;
}

function prepareHudProfile(profile: ArcadeHudPlayerProfile): ArcadeHudPlayerProfile {
  const avatar = profile.avatarTextures;
  return {
    ...profile,
    characterBust: prepareCanvasImage(profile.characterBust),
    characterArt: prepareCanvasImage(profile.characterArt),
    characterIcon: prepareCanvasImage(profile.characterIcon),
    nameplateImage: prepareCanvasImage(profile.nameplateImage),
    trophyImage: prepareCanvasImage(profile.trophyImage),
    avatarTextures: avatar ? {
      skin: prepareCanvasImage(avatar.skin),
      wear: prepareCanvasImage(avatar.wear),
      head: prepareCanvasImage(avatar.head),
      face: prepareCanvasImage(avatar.face),
      item: prepareCanvasImage(avatar.item),
      front: prepareCanvasImage(avatar.front),
      back: prepareCanvasImage(avatar.back),
    } : avatar,
  };
}

export interface MuniPlayerOptions {
  backend?: RendererBackendType;
  maxDpr?: number;
  /** Rendering preset. Defaults to high. */
  quality?: PlayerQuality;
  /** Size the field canvas in whole device pixels inside its container. */
  snapCanvasToDevicePixels?: boolean;
  /** The container already fits a 16:9 frame. Keep its backing rasters exactly 16:9. */
  fixedFrame?: boolean;
  stagePalette?: number; // 0..9
  aspectMode?: AspectMode;
  /** Release the 2D HUD canvas backing store while Arcade HUD and result screen are inactive. */
  lazyHudSurface?: boolean;
  mode?: SimulationMode;
  playOptions?: Partial<PlayOptions>;
  fieldInfoMode?: FieldInfoMode;
  /** Map.xml area gaugeName.id. Defaults to the core's set 34 when no map is selected. */
  gaugeSetId?: 31 | 32 | 34;
  /** Gauge update rate of the emulated cabinet. Defaults to 120 Hz. */
  gaugeUpdateHz?: 60 | 120;
  noteThickness?: number;
  sePreset?: SePresetId;
  playbackRate?: number;
  pitchMode?: PitchMode;
  bgmVolume?: number;
  masterSeVolume?: number;
  enableKeyboard?: boolean;
  keyboardBindings?: Partial<KeyboardBindingConfig>;
  enableCanvasPointer?: boolean;
  canvasTouchSurface?: HTMLElement;
  /** Optional surface for touch diagnostics, with no gameplay output. */
  canvasTouchTestSurface?: HTMLElement;
  touchAirOptions?: Partial<TouchAirOptions>;
  /** Canvas touch defaults to Stroke. Pass false for Classic AIR bands. */
  touchStroke?: TouchStrokeConfig;
  /** Optional 2D overlay canvas locked to the 16:9 optical viewport for `ArcadeHudRenderer`. */
  hudCanvas?: HTMLCanvasElement;
  /** Optional pre-created 2D HUD renderer instance (useful for custom overlays or testing). */
  hudRenderer?: IArcadeHudRenderer;
  /** Optional pre-loaded SDHD `GameAssetPack`. */
  assetPack?: GameAssetPack | null;
  /** Optional initial visibility for the 2D Arcade HUD overlay. */
  arcadeHudVisible?: boolean;
  /** Optional initial HUD song metadata. */
  hudSongInfo?: Partial<ArcadeHudSongInfo>;
  /** Play the arcade HUD's song start sequence ahead of the song (default `true`). */
  songIntro?: boolean;
  /** Show the result on the HUD canvas after eligible playback (default false). */
  autoResult?: boolean;
  /** Optional initial HUD player profile. */
  hudPlayerProfile?: Partial<ArcadeHudPlayerProfile>;
  /** Optional SDHD stage backdrop ID (e.g. `'000012'`). */
  stageId?: string | null;
  /** Optional SDHD field wall texture ID (`'0001' | '0002' | '0003'`). */
  fieldWallId?: FieldWallId;
  /** Optional UI locale (`'en'` default, `'zh-CN'` supported). */
  locale?: PlayerLocale;
  /** Optional pre-created renderer instance (useful for custom backends or testing). */
  renderer?: IFieldRenderer;
  /** Optional custom renderer factory (e.g. `createFieldRenderer` from `@muniplay/renderer`). */
  createRenderer?: FieldRendererFactory;
  /** @internal Time and sound of a video export. The host steps the player with `stepOffline()`. */
  timeline?: OfflineTimeline;
}

export interface MuniPlayerEventMap {
  ready: { backend: 'webgl2' | 'canvas2d' };
  load: { chart: ChartData };
  play: { curMs: number };
  pause: { curMs: number };
  stop: undefined;
  seek: { curMs: number };
  /** Manual stepping, or enabling a loop or nonstandard rate during a run. */
  practice: undefined;
  ended: { snapshot: SimulationSnapshot };
  resultchange: { visible: boolean };
  judge: JudgeHistoryEntry;
  snapshot: SimulationSnapshot;
  optionschange: PlayOptions;
  touchcontactschange: TouchContactStats;
  touchstroke: undefined;
  modechange: { mode: SimulationMode };
  contextlost: undefined;
  contextrestored: { backend: 'webgl2' | 'canvas2d' };
  error: Error;
}

type EventHandler<T> = (payload: T) => void;

/** SDK music tail. The award and skill timers impose their own lower bound. */
const END_SEQUENCE_MS = 3300;
const MAX_RECENT_JUDGES = 24;
const RECENT_JUDGE_TTL_FRAMES = 32;
const EMPTY_TOUCH_CONTACT_STATS: TouchContactStats = Object.freeze({ current: 0, peak: 0, interruptions: 0 });

const RESULT_VOICE_DELAY_SEC = 0.05;

const DIFFICULTY_NAMES: Readonly<Record<number, string>> = Object.freeze({
  0: 'BASIC',
  1: 'ADVANCED',
  2: 'EXPERT',
  3: 'MASTER',
  4: 'ULTIMA',
  5: "WORLD'S END",
});

function createDefaultHudSongInfo(): ArcadeHudSongInfo {
  return {
    title: '',
    artist: '',
    difficultyId: 3,
    difficultyName: 'MASTER',
    level: 0,
    levelDecimal: 0,
    levelDisplay: '',
    worldsEnd: null,
    trackNumber: 1,
    jacketImage: null,
    jacketUrl: null,
  };
}

function buildSongInfoFromChart(chart: ChartData): ArcadeHudSongInfo {
  const h = chart.header;
  const rawLevel = Number.isFinite(h.level) ? Math.max(0, h.level) : 0;
  const levelInt = Math.floor(rawLevel);
  const levelDecimal = Math.round((rawLevel - levelInt) * 100);
  const levelDisplay =
    levelInt > 0 ? (levelDecimal >= 50 ? `${levelInt}+` : `${levelInt}`) : '';

  return {
    musicId: h.musicId,
    title: h.title?.trim() || (h.musicId ? `Music #${h.musicId}` : 'Untitled'),
    artist: h.artist?.trim() || h.creator?.trim() || '',
    difficultyId: h.difficulty,
    difficultyName: DIFFICULTY_NAMES[h.difficulty] ?? 'MASTER',
    level: levelInt,
    levelDecimal,
    levelDisplay,
    worldsEnd: null,
    trackNumber: 1,
    jacketImage: null,
    jacketUrl: h.jacketFile ?? null,
  };
}

function isChartDataObject(src: unknown): src is ChartData {
  return (
    typeof src === 'object' &&
    src !== null &&
    'header' in src &&
    'judgeTicks' in src &&
    Array.isArray((src as ChartData).judgeTicks)
  );
}

function looksLikeChartUrl(str: string): boolean {
  const trimmed = str.trim();
  if (trimmed.includes('\n') || trimmed.includes('\r')) return false;
  if (
    /^(https?:\/\/|blob:|data:|\/|\.\.?\/)/i.test(trimmed) ||
    /\.(c2s|sus|ugc)(\?.*)?$/i.test(trimmed)
  ) {
    return detectChartFormat(trimmed) === 'unknown' || /\.(c2s|sus|ugc)(\?.*)?$/i.test(trimmed);
  }
  return false;
}

/** @internal Fetches and parses a chart given as an address, text or `{ text }`. Parsed charts pass through. */
export async function readChart(
  source: ChartSourceInput,
  susAirDownDirMode: PlayOptions['susAirDownDirMode'],
): Promise<ChartData> {
  if (isChartDataObject(source)) return source;
  if (typeof source !== 'string') {
    return detectAndParseChart(source.text, { filename: source.filename, format: source.format, susAirDownDirMode });
  }
  if (!looksLikeChartUrl(source)) return detectAndParseChart(source, { susAirDownDirMode });
  const resp = await fetch(source);
  if (!resp.ok) throw new Error(`Failed to fetch chart from "${source}": ${resp.status}`);
  return detectAndParseChart(await resp.text(), { filename: source, susAirDownDirMode });
}

function createEmptySnapshot(mode: SimulationMode): SimulationSnapshot {
  return {
    mode,
    curFrame: 0,
    curMs: 0,
    score: 0,
    ceilingScore: 1_010_000,
    maxScore: 1_010_000,
    combo: 0,
    maxCombo: 0,
    rank: 'D',
    lamp: 'NONE',
    gauge: 0,
    cleared: false,
    trackSkipped: false,
    judgedCount: 0,
    totalCount: 0,
    counts: { jhv: 0, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 },
    holdLoopActive: false,
    slideLoopActive: false,
    airHoldLoopActive: false,
    finished: false,
  };
}

/**
 * Imperative, framework-free embeddable MuniPlay SDK player.
 * Orchestrates `@muniplay/core` (`SimulationEngine`), `IFieldRenderer`,
 * optional 2D `ArcadeHudRenderer`, `AudioEngine` (`PllAudioClock` + `SynthSeBank`), and `InputHub`.
 */
export class MuniPlayer {
  private readonly container: HTMLElement | null;
  private canvas: HTMLCanvasElement;
  private readonly ownsCanvas: boolean;
  private readonly hudCanvas: HTMLCanvasElement | null;
  private readonly lazyHudSurface: boolean;
  private readonly rendererOptions: Omit<FieldRendererOptions, 'canvas'>;
  private readonly rendererFactory?: FieldRendererFactory;

  private renderer: IFieldRenderer;
  private hudRenderer: IArcadeHudRenderer | null = null;
  private readonly audio: AudioEngine;
  private readonly inputHub: InputHub;
  private readonly queuedInputs = new Array<FrameInputEvent>(InputHub.DEFAULT_QUEUE_LENGTH);
  private readonly heldInput: FrameInputEvent = {
    frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0, pointers: undefined, strokeBaseMask: undefined },
    air: { irMask: 0, touchStroke: undefined },
  };
  private readonly pointerAdapter: CanvasPointerAdapter | null;
  private touchAirOptions = DEFAULT_TOUCH_AIR_OPTIONS;
  private touchStrokeOptions: TouchStrokeConfig;
  private touchViewport = computeOpticalViewport(1, 1);
  private readonly touchHit: TouchUnprojection = { rawLane: 0, lane: -1, row: 0, airZone: 0 };
  private readonly keyboardAdapter: KeyboardAdapter | null;

  private readonly snapCanvasToDevicePixels: boolean;
  private readonly fixedFrame: boolean;
  private resolutionQuery: MediaQueryList | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private layoutWidth = 640;
  private layoutHeight = 360;
  private layoutDpr = 1;
  private sim: SimulationEngine | null = null;
  private chartLoadId = 0;
  private baseChart: ChartData | null = null;
  private mode: SimulationMode;
  private playOptions: PlayOptions;
  private judgeRanges = DEFAULT_JUDGE_RANGE_CONFIG;
  private judgeRangeTable: JudgeRangeTable | null = null;
  private skillInput: SkillEngineInput = null;
  private skillGrade = 1;
  private readonly gaugeSetId: 31 | 32 | 34;
  private stagePalette: number;
  private fieldInfoMode: FieldInfoMode;
  private noteThickness: number;
  private state: PlayerPlaybackState = 'idle';

  private assetPack: GameAssetPack | null = null;
  private arcadeHudVisible = false;
  private arcadeHudUserToggled = false;
  private hudSongInfo: ArcadeHudSongInfo;
  private readonly songIntro: boolean;
  private hudPlayerProfile: ArcadeHudPlayerProfile;
  private stageId: string | null = null;
  private fieldWallId: FieldWallId = '0001';
  private locale: PlayerLocale = 'en';

  private readonly quality: QualityController;
  private qualityFloor = 0;
  private qualityCeiling = QUALITY_LEVELS.length - 1;
  private diagnostics = false;
  private readonly rafIntervals = new FrameIntervals();
  private readonly presentIntervals = new FrameIntervals();
  private readonly hudIntervals = new FrameIntervals();
  private readonly hudCadence = new HudCadence();
  private readonly chromiumMajor = Number(/\b(?:Headless)?Chrome\/(\d+)/.exec(
    typeof navigator === 'undefined' ? '' : navigator.userAgent,
  )?.[1]) || null;
  private lastPresentPerfMs = NaN;
  private presentedThisFrame = false;
  private presentedCpuMs = 0;
  private dividingPresentation = false;
  private cpuFrameMs = 0;
  private hudCpuMs = 0;
  private hudDirty = true;
  private hudOpticalWidth = 1;
  private hudOpticalHeight = 1;
  private hudDeviceScale = 1;
  private hudQuality: RenderQuality | null = null;
  private hudReducedQuality: RenderQuality | null = null;
  private pendingQuality?: PlayerQuality;
  private qualityLayoutPending = false;
  private hudBucket = NaN;
  private lastHudPerfMs = -Infinity;
  private hudScore = -1;
  private hudMaxCombo = -1;
  private hudJudgedCount = -1;
  private hudGauge = -1;
  private hudGaugePoints?: number;
  private hudCleared = false;
  private hudFinished = false;
  private hudSkillRemaining?: number;
  private firstRaf = true;
  private rafId: number | null = null;
  private lastRafPerfMs = 0;
  private smoothedFps = 60;
  private lastSnapshotEmitPerfMs = 0;
  /** True while `play()` waits for the audio. A seek meanwhile only moves the target. */
  private audioStarting = false;
  private startTarget: number | null = null;
  private playGeneration = 0;
  private lastSteppedFrame = -120;
  private wasFinished = false;
  // Negative outside a solo interruption. The music clock remains paused through the out clip.
  private interruptMs = -1;
  private startCuePending = false;
  private afterCuePending = false;
  private resultAt = Infinity;
  private autoResult = false;
  private resultPractice = false;
  private resultScreen: ResultScreen | null = null;
  private resultLabels?: ResultLabels;
  private bestScore?: number;
  private previousResultBest?: number;
  private openingSkillWindow?: boolean;
  private resultPlayed = false;

  private interruptSnapshot: SimulationSnapshot | null = null;
  private contextLost = false;
  private destroyed = false;
  private readonly timeline?: OfflineTimeline;
  private skipRender = false;

  private readonly judgeHistory: JudgeHistoryEntry[] = [];
  private readonly recentJudges: JudgeEvent[] = [];
  private readonly listeners = new Map<keyof MuniPlayerEventMap, Set<EventHandler<unknown>>>();

  // Reusable zero-GC render frame state
  private readonly renderFrameScratch: RenderFrameState;
  private readonly hudFrameScratch: ArcadeHudFrameState;

  constructor(
    containerOrCanvas: HTMLElement | HTMLCanvasElement,
    options?: MuniPlayerOptions,
  ) {
    if (
      typeof HTMLCanvasElement !== 'undefined' &&
      containerOrCanvas instanceof HTMLCanvasElement
    ) {
      this.canvas = containerOrCanvas;
      this.container = containerOrCanvas.parentElement;
      this.ownsCanvas = false;
    } else {
      this.container = containerOrCanvas;
      const doc = containerOrCanvas.ownerDocument ?? document;
      const canvas = doc.createElement('canvas');
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      containerOrCanvas.appendChild(canvas);
      this.canvas = canvas;
      this.ownsCanvas = true;
    }

    this.timeline = options?.timeline;
    this.hudCanvas = options?.hudCanvas ?? null;
    this.lazyHudSurface = options?.lazyHudSurface ?? false;
    this.snapCanvasToDevicePixels = options?.snapCanvasToDevicePixels ?? false;
    this.fixedFrame = options?.fixedFrame ?? false;
    this.mode = options?.mode ?? 'play';
    this.gaugeSetId = options?.gaugeSetId ?? 34;
    this.playOptions = normalizePlayOptions(options?.playOptions ?? DEFAULT_PLAY_OPTIONS);
    this.stagePalette = Math.max(0, Math.min(9, Math.round(options?.stagePalette ?? 0)));
    this.fieldInfoMode = options?.fieldInfoMode ?? 'COMBO';
    this.noteThickness =
      options?.noteThickness !== undefined && Number.isFinite(options.noteThickness)
        ? Math.max(0.25, Math.min(3.0, options.noteThickness))
        : 1.0;

    this.assetPack = options?.assetPack ?? null;
    if (options?.arcadeHudVisible !== undefined) {
      this.arcadeHudVisible = Boolean(options.arcadeHudVisible);
      this.arcadeHudUserToggled = true;
    } else {
      this.arcadeHudVisible = this.assetPack !== null;
    }
    this.songIntro = options?.songIntro ?? true;
    this.hudSongInfo = { ...createDefaultHudSongInfo(), ...(options?.hudSongInfo ?? {}) };
    this.hudSongInfo.jacketImage = prepareCanvasImage(this.hudSongInfo.jacketImage);
    this.hudPlayerProfile = prepareHudProfile(options?.hudPlayerProfile ?? {});
    this.stageId = options?.stageId ?? null;
    this.fieldWallId = options?.fieldWallId ?? '0001';
    this.locale = options?.locale ?? 'en';
    this.autoResult = options?.autoResult ?? false;

    this.rendererFactory = options?.createRenderer;
    this.rendererOptions = {
      backend: options?.backend ?? 'auto',
      maxDpr: options?.maxDpr ?? 2,
      stagePalette: this.stagePalette,
      quality: options?.quality,
      aspectMode: this.fixedFrame ? 'locked-16-9' : options?.aspectMode ?? 'locked-16-9',
    };

    this.renderer =
      options?.renderer ??
      createFieldRendererSync(
        { canvas: this.canvas, ...this.rendererOptions },
        this.rendererFactory,
      );
    const quality = options?.quality;
    this.quality = new QualityController('high');
    this.quality.set(isPlayerQuality(quality) ? quality : 'high', this.renderer.getInitialQuality?.() ?? 'high');
    this.renderer.prepareQuality?.(this.quality.preference);
    this.syncPreparedQuality();

    if (this.assetPack) {
      this.renderer.setAssetPack?.(this.assetPack);
    }
    this.applyRendererStage();
    if (options?.fieldWallId !== undefined) {
      this.renderer.setFieldWallId?.(this.fieldWallId);
    }

    if (options?.hudRenderer) {
      this.hudRenderer = options.hudRenderer;
      if (this.assetPack) {
        this.hudRenderer.setAssetPack(this.assetPack);
      }
      if (this.arcadeHudUserToggled) {
        this.hudRenderer.setVisible(this.arcadeHudVisible);
      }
    } else if (this.hudCanvas) {
      const isJsdom =
        typeof navigator !== 'undefined' && /\bjsdom\b/i.test(navigator.userAgent ?? '');
      const suppressJsdomNotImpl =
        isJsdom && !Object.prototype.hasOwnProperty.call(this.hudCanvas, 'getContext');
      if (suppressJsdomNotImpl) {
        Object.defineProperty(this.hudCanvas, 'getContext', {
          value: () => null,
          configurable: true,
          writable: true,
        });
      }
      try {
        this.hudRenderer = new ArcadeHudRenderer(
          this.hudCanvas,
          {
            assetPack: this.assetPack,
            visible: this.arcadeHudUserToggled ? this.arcadeHudVisible : undefined,
            gaugeUpdateHz: options?.gaugeUpdateHz,
          },
        );
      } catch {
        this.hudRenderer = null;
      } finally {
        if (suppressJsdomNotImpl) {
          delete (this.hudCanvas as { getContext?: unknown }).getContext;
        }
      }
    }

    this.audio = new AudioEngine({
      timeline: this.timeline,
      sePreset: options?.sePreset ?? 'A',
      playbackRate: options?.playbackRate ?? 1.0,
      pitchMode: options?.pitchMode ?? 'varispeed',
      bgmVolume: options?.bgmVolume,
      masterSeVolume: options?.masterSeVolume,
      onLoopWrap: (loopStartMs) => {
        if (this.sim) {
          this.inputHub.drainEvents();
          this.lastSteppedFrame = loopStartMs / MS_PER_FRAME;
          this.sim.seek(this.lastSteppedFrame);
          this.renderer.resetTimeline?.();
          this.hudDirty = true;
          this.lastPresentPerfMs = NaN;
          this.wasFinished = this.sim.getSnapshot().finished;
          this.sim.seedHeldLanes(this.inputHub.getLanesMask(), this.inputHub.getGroundMask());
          this.recentJudges.length = 0;
        }
      },
    });

    this.setTouchAirOptions(options?.touchAirOptions ?? {});
    this.inputHub = new InputHub({
      touchStroke: options?.touchStroke,
      perfTimeToFrame: (ts) => this.audio.perfTimeToFrame(ts),
      onQueueInput: count => this.sim?.reserveInputSamples(count),
    });
    this.touchStrokeOptions = this.inputHub.defaultTouchStroke;

    if (options?.enableCanvasPointer !== false) {
      this.pointerAdapter = new CanvasPointerAdapter(this.canvas, this.inputHub, {
        unprojectPointer: (nx, ny) => this.renderer.unprojectPointer(nx, ny),
        touchSurface: options?.canvasTouchSurface,
        touchTestSurface: options?.canvasTouchTestSurface,
        unprojectTouchFixed: nx => {
          const vp = this.touchViewport;
          return unprojectCameraRay((nx * this.canvas.width - vp.x) / vp.width,
            TOUCH_JUDGE_Y, vp.aspect, true, this.touchHit);
        },
        onTouchContactsChange: stats => this.emit('touchcontactschange', stats),
        onTouchStroke: () => this.emit('touchstroke', undefined),
        unprojectTouch: (nx, ny) => {
          const vp = this.touchViewport;
          const x = (nx * this.canvas.width - vp.x) / vp.width;
          const y = Math.max(0, Math.min(1, (ny * this.canvas.height - vp.y) / vp.height));
          return unprojectCameraRay(x, y, vp.aspect, true, this.touchHit, this.touchAirOptions);
        },
      });
      this.pointerAdapter.attach();
    } else {
      this.pointerAdapter = null;
    }

    if (options?.enableKeyboard !== false) {
      this.keyboardAdapter = new KeyboardAdapter(this.inputHub, {
        bindings: options?.keyboardBindings,
      });
      this.keyboardAdapter.attach();
    } else {
      this.keyboardAdapter = null;
    }

    const emptySnap = createEmptySnapshot(this.mode);
    this.renderFrameScratch = {
      curFrame: 0,
      curMs: 0,
      options: this.playOptions,
      snapshot: emptySnap,
      recentJudges: this.recentJudges,
      input: this.inputHub.getVisualState(),
      stagePalette: this.stagePalette,
      fieldInfoMode: this.fieldInfoMode,
      noteThickness: this.noteThickness,
    };

    this.hudFrameScratch = {
      curFrame: 0,
      curMs: 0,
      options: this.playOptions,
      snapshot: emptySnap,
      song: this.hudSongInfo,
      profile: this.hudPlayerProfile,
    };

    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    // An export keeps its size and goes on while the page is hidden.
    if (!this.timeline) {
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.onDocumentVisibilityChange);
      }
      this.setupResizeObserver();
      this.watchResolution();
    }
    this.resize();
    this.emit('ready', { backend: this.renderer.backend });
  }

  /** Loads a chart (URL, raw `.c2s`/`.sus`/`.ugc` text, or parsed `ChartData`) and optional BGM. */
  async load(
    chartSourceOrIR: ChartSourceInput,
    bgm?: AudioSourceInput | null,
    signal?: AbortSignal,
  ): Promise<ChartData> {
    this.assertNotDestroyed();
    if (signal?.aborted) throw new DOMException('Load superseded', 'AbortError');
    this.hideResult();
    this.pause();
    const id = ++this.chartLoadId;
    const checkCurrent = () => {
      if (this.destroyed || id !== this.chartLoadId || signal?.aborted) throw new DOMException('Load superseded', 'AbortError');
    };

    try {
      const chart = isChartDataObject(chartSourceOrIR) ? chartSourceOrIR
        : await readChart(chartSourceOrIR, this.playOptions.susAirDownDirMode);
      checkCurrent();
      if (bgm !== undefined) {
        await this.audio.loadBgm(bgm, signal);
        checkCurrent();
      }

      this.releaseInput();
      this.openingSkillWindow = undefined;
      this.baseChart = chart;
      this.sim = new SimulationEngine(chart, {
        mode: this.mode,
        playOptions: this.playOptions,
        gaugeConfig: resolveMapGaugeConfig(this.gaugeSetId, chart.header.difficulty),
        skill: this.skillInput,
        skillGrade: this.skillGrade,
      });
      this.sim.reserveRecording(this.audio.getPlaybackRate());
      this.hudRenderer?.setSkill?.(this.sim.getSkill());
      this.judgeHistory.length = 0;
      this.recentJudges.length = 0;
      this.lastSteppedFrame = -120;
      this.wasFinished = false;
      this.interruptMs = -1;
      this.resetSequence();
      this.playGeneration++;

      // Auto-populate HUD song info defaults from the loaded ChartData.header
      const defaults = buildSongInfoFromChart(chart);
      this.hudSongInfo = {
        ...defaults,
        stageId: this.stageId ?? undefined,
      };
      this.hudRenderer?.reset();

      this.renderer.setChart(this.sim.getChart());
      this.syncJudgeRanges(true);
      this.audio.setMusicOffsetMs(chart.header.waveOffsetMs ?? 0);
      this.audio.stop();
      this.state = 'ready';
      this.resultPractice = false;
      this.bestScore = this.previousResultBest = undefined;
      this.renderCurrentFrame(0);
      this.emit('load', { chart: this.sim.getChart() });
      this.emit('snapshot', this.sim.getSnapshot());
      return this.sim.getChart();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (!signal?.aborted) this.emit('error', error);
      throw error;
    }
  }

  async play(): Promise<void> {
    this.assertNotDestroyed();
    if (!this.sim) return;

    this.hideResult();
    const gen = ++this.playGeneration;
    const pack = this.assetPack;
    const needsClips = pack && this.arcadeHudVisible && !pack.hudClipAtlas && !pack.hudTextures.clips &&
      !!pack.manifest?.hud?.textures.clips;
    const stage = this.renderer.whenStageReady?.();
    // Preserve the browser user gesture while deferred assets are being prepared.
    if (needsClips || stage) void this.audio.unlock();
    if (needsClips) {
      const loaded = await loadHudClipPages(pack);
      if (this.destroyed || gen !== this.playGeneration) return;
      if (loaded && this.assetPack === pack) this.hudRenderer?.setAssetPack(pack);
    }
    if (stage) {
      await stage;
      if (this.destroyed || gen !== this.playGeneration) return;
    }
    if (this.state === 'ended') {
      this.resultPractice = false;
      this.interruptMs = -1;
      this.releaseInput();
      this.sim.reset();
      this.renderer.resetTimeline?.();
      this.judgeHistory.length = 0;
      this.recentJudges.length = 0;
      this.lastSteppedFrame = -120;
      this.wasFinished = false;
      this.hudRenderer?.reset();
      await this.startAudio(() => this.startSong());
    } else if (this.state === 'ready' && this.audio.getMediaMs() === 0) {
      await this.startAudio(() => this.startSong());
    } else if (this.interruptMs < 0) {
      await this.startAudio(() => this.audio.play());
    }

    if (this.destroyed || gen !== this.playGeneration) return;

    this.resultPractice ||= this.audio.getPlaybackRate() !== 1 || !!this.audio.getLoopRange();
    this.state = 'playing';
    this.startLoop();
    this.emit('play', { curMs: this.audio.getMediaMs() });
  }

  private resetSequence(): void {
    this.startCuePending = this.afterCuePending = this.resultPlayed = false;
    this.resultAt = Infinity;
    this.interruptSnapshot = null;
  }

  private async startAudio(start: () => Promise<void>): Promise<void> {
    const gen = this.playGeneration;
    this.audioStarting = true;
    this.startTarget = null;
    try {
      await start();
      while (this.startTarget !== null && gen === this.playGeneration) {
        const target: number = this.startTarget;
        this.startTarget = null;
        await this.audio.play(target);
      }
    } finally {
      if (gen === this.playGeneration) this.audioStarting = false;
    }
  }

  private startSong(): Promise<void> {
    this.resetSequence();
    const lead = this.introLeadMs();
    this.startCuePending = lead > 0 && !!this.hudRenderer?.hasSkillIntro;
    this.openingSkillWindow = this.startCuePending;
    this.lastSteppedFrame = -lead / MS_PER_FRAME;
    return this.audio.play(-lead);
  }

  private introLeadMs(): number {
    // Pitch-preserving playback cannot start ahead of the audio
    if (this.audio.getPitchMode() === 'preserve-pitch') return 0;
    if (!this.songIntro || !this.arcadeHudVisible || this.audio.getLoopRange()) return 0;
    return this.hudRenderer?.introLeadMs ?? 0;
  }

  pause(): void {
    if (this.destroyed) return;
    this.playGeneration++;
    const starting = this.audioStarting;
    this.audioStarting = false;
    if (this.state !== 'playing') {
      // The audio may still be waiting for the browser to unlock it.
      if (starting) this.audio.pause();
      return;
    }
    const curMs = this.audio.pause();
    this.stopLoop();
    this.releaseInput();
    this.state = 'paused';
    if (this.pendingQuality || this.qualityLayoutPending) this.prepareSelectedQuality();
    this.renderCurrentFrame(curMs);
    this.emit('pause', { curMs });
  }

  stop(): void {
    if (this.destroyed) return;
    this.hideResult();
    this.resultPractice = false;
    this.previousResultBest = undefined;
    this.playGeneration++;
    this.audioStarting = false;
    this.stopLoop();
    this.openingSkillWindow = undefined;
    this.resetSequence();
    this.audio.stop();
    this.releaseInput();
    if (this.sim) {
      this.sim.reset();
      this.renderer.resetTimeline?.();
      this.state = 'ready';
    } else {
      this.state = 'idle';
    }
    this.judgeHistory.length = 0;
    this.recentJudges.length = 0;
    this.lastSteppedFrame = -120;
    this.wasFinished = false;
    this.interruptMs = -1;
    this.hudRenderer?.reset();
    this.renderCurrentFrame(0);
    if (this.sim) {
      this.emit('snapshot', this.sim.getSnapshot());
    }
    if (this.pendingQuality || this.qualityLayoutPending) this.prepareSelectedQuality();
    this.emit('stop', undefined);
  }

  seek(ms: number): void {
    this.assertNotDestroyed();
    this.hideResult();
    this.resultPractice = true;
    const targetMs = Number.isFinite(ms) ? ms : 0;
    this.inputHub.drainEvents();
    const resume = this.interruptMs >= 0 && this.state === 'playing';
    this.interruptMs = -1;
    this.hudRenderer?.reset();
    this.resetSequence();
    if (this.audioStarting) {
      this.audio.pause();
      this.startTarget = targetMs;
    }
    this.audio.seek(targetMs);
    if (resume && !this.audioStarting) void this.audio.play(targetMs);
    if (this.sim) {
      const targetFrame = targetMs / MS_PER_FRAME;
      this.sim.seek(targetFrame);
      this.renderer.resetTimeline?.();
      this.lastSteppedFrame = targetFrame;
      this.sim.seedHeldLanes(this.inputHub.getLanesMask(), this.inputHub.getGroundMask());
      const snapshot = this.sim.getSnapshot();
      this.wasFinished = snapshot.finished;
      this.startCuePending = !!this.hudRenderer?.hasSkillIntro && targetFrame < SKILL_IN_FRAME;
      if (snapshot.finished && !snapshot.skillFailed && !this.audio.getLoopRange()) {
        this.prepareResult(snapshot, targetFrame);
        this.resultPlayed = targetFrame >= this.resultAt;
      }
      this.recentJudges.length = 0;
      if (this.state === 'ended') {
        this.state = 'paused';
      }
    }
    this.renderCurrentFrame(targetMs);
    if (this.sim) {
      this.emit('snapshot', this.sim.getSnapshot());
    }
    this.emit('seek', { curMs: targetMs });
  }

  /**
   * Sets the character skill (`Skill.xml` id, `SkillDefinition` or prebuilt `SkillRuntime`) and
   * grade used by the Clear Gauge. Applies to subsequent `load()` calls immediately; when a chart
   * is already loaded the gauge tracker is reconfigured in place.
   */
  setSkill(skill: SkillEngineInput, grade = 1): void {
    this.assertNotDestroyed();
    const level = Math.max(1, Math.floor(Number.isFinite(grade) ? grade : 1));
    if (this.skillInput === (skill ?? null) && this.skillGrade === level) return;
    this.skillInput = skill ?? null;
    this.skillGrade = level;
    if (this.sim) {
      if (this.interruptMs >= 0) this.seek(this.audio.getMediaMs());
      this.resetSequence();
      this.wasFinished = false;
      this.sim.setSkill(this.skillInput, this.skillGrade);
      this.hudRenderer?.setSkill?.(this.sim.getSkill());
      if (this.state !== 'playing') this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getSkill(): ReturnType<SimulationEngine['getSkill']> {
    return this.sim ? this.sim.getSkill() : null;
  }

  setMode(mode: SimulationMode, replay?: ReplayData): void {
    this.assertNotDestroyed();
    this.hideResult();
    if (this.state === 'playing' || this.state === 'paused') this.resultPractice = true;
    if (this.interruptMs >= 0) this.seek(this.audio.getMediaMs());
    this.resetSequence();
    // Discard edges from the previous simulation while retaining live sensors.
    this.inputHub.drainEvents();
    this.mode = mode;
    if (this.sim) {
      const previous = this.playOptions;
      this.sim.setMode(mode, replay);
      this.hudRenderer?.setSkill?.(this.sim.getSkill());
      if (mode === 'replay' && replay) {
        this.playOptions = this.sim.getOptions();
        this.renderFrameScratch.options = this.playOptions;
      }
      this.renderer.setChart(this.sim.getChart());
      this.syncJudgeRanges(this.judgeRangeOptionsChanged(previous));
      this.judgeHistory.length = 0;
      this.recentJudges.length = 0;
      this.wasFinished = false;
      if (this.state === 'playing' || this.state === 'paused') {
        const curMs = this.audio.getMediaMs();
        this.lastSteppedFrame = curMs / MS_PER_FRAME;
        this.sim.seek(this.lastSteppedFrame);
        this.wasFinished = this.sim.getSnapshot().finished;
      }
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
    this.sim?.seedHeldLanes(this.inputHub.getLanesMask(), this.inputHub.getGroundMask());
    this.emit('modechange', { mode });
  }

  setPlayOptions(partial: Partial<PlayOptions>): void {
    this.applyPlayOptions(partial, true);
  }

  /** Apply display and audio options without updating the simulation. */
  setPresentationOptions(partial: Partial<PlayOptions>): void {
    this.applyPlayOptions(partial, false);
  }

  private applyPlayOptions(partial: Partial<PlayOptions>, updateSimulation: boolean): void {
    this.assertNotDestroyed();
    const previous = this.playOptions;
    this.playOptions = normalizePlayOptions({ ...this.playOptions, ...partial });
    if (this.sim && updateSimulation) {
      this.sim.updateOptions(this.playOptions);
      if (this.playOptions.mirror !== previous.mirror) {
        this.renderer.setChart(this.sim.getChart());
      }
      if (this.judgeRangeOptionsChanged(previous)) this.syncJudgeRanges(true);
    }
    this.renderFrameScratch.options = this.playOptions;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
    this.emit('optionschange', { ...this.playOptions });
  }

  getPlayOptions(): PlayOptions {
    return { ...this.playOptions };
  }

  setJudgeRanges(config: Partial<JudgeRangeConfig>): void {
    this.assertNotDestroyed();
    const wasEnabled = this.judgeRanges.enabled;
    this.judgeRanges = normalizeJudgeRangeConfig({ ...this.judgeRanges, ...config });
    this.syncJudgeRanges();
    if (this.sim && this.state !== 'playing' && (wasEnabled || this.judgeRanges.enabled)) {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getJudgeRanges(): JudgeRangeConfig {
    return { ...this.judgeRanges };
  }

  private judgeRangeOptionsChanged(previous: PlayOptions): boolean {
    const next = this.playOptions;
    return next.mirror !== previous.mirror || next.offsetB !== previous.offsetB || next.judgePreset !== previous.judgePreset;
  }

  private syncJudgeRanges(rebuild = false): void {
    if (rebuild || !this.judgeRanges.enabled) this.judgeRangeTable = null;
    const sim = this.judgeRanges.enabled ? this.sim : null;
    this.renderFrameScratch.judgeRangeState = sim ?? undefined;
    if (!this.renderer.setJudgeRanges) return;
    if (sim && !this.judgeRangeTable) this.judgeRangeTable = buildJudgeRanges(sim.getChart(), this.playOptions);
    this.renderer.setJudgeRanges(sim ? this.judgeRangeTable : null, this.judgeRanges);
  }

  setPlaybackRate(rate: number): void {
    this.assertNotDestroyed();
    this.audio.setPlaybackRate(rate);
    this.sim?.reserveRecording(this.audio.getPlaybackRate());
    if (this.audio.getPlaybackRate() !== 1 && (this.state === 'playing' || this.state === 'paused')) {
      this.resultPractice = true;
      this.emit('practice', undefined);
    }
  }

  setPitchMode(mode: PitchMode): void {
    this.assertNotDestroyed();
    this.audio.setPitchMode(mode);
  }

  setLoopRange(startMs: number | null, endMs: number | null): void {
    this.assertNotDestroyed();
    this.audio.setLoopRange(startMs, endMs);
    if (this.audio.getLoopRange()) this.resetSequence();
    if (this.interruptMs >= 0 && this.audio.getLoopRange()) this.seek(this.audio.getMediaMs());
    if (this.audio.getLoopRange() && (this.state === 'playing' || this.state === 'paused')) {
      this.resultPractice = true;
      this.emit('practice', undefined);
    }
  }

  setStagePalette(id: number): void {
    this.assertNotDestroyed();
    this.stagePalette = Math.max(0, Math.min(9, Math.round(id)));
    this.renderFrameScratch.stagePalette = this.stagePalette;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  /** Supply the current chart and difficulty's record for BORDER BEST and TRACK SKIP. */
  setBestScore(score: number | null): void {
    this.bestScore = score ?? undefined;
    this.setPlayOptions({ trackSkipBestScore: score ?? 0 });
  }

  setFieldInfoMode(mode: FieldInfoMode): void {
    this.assertNotDestroyed();
    this.fieldInfoMode = mode;
    this.renderFrameScratch.fieldInfoMode = mode;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  setNoteThickness(thickness: number): void {
    this.assertNotDestroyed();
    if (!Number.isFinite(thickness)) return;
    this.noteThickness = Math.max(0.25, Math.min(3.0, thickness));
    this.renderFrameScratch.noteThickness = this.noteThickness;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  /**
   * Attaches or clears an extracted SDHD `GameAssetPack` on both the 3D field renderer
   * and 2D `ArcadeHudRenderer`. Automatically enables the Arcade HUD when `pack` is non-null
   * unless `setArcadeHudVisible()` was explicitly called by the user.
   */
  setAssetPack(pack: GameAssetPack | null): void {
    this.assertNotDestroyed();
    this.assetPack = pack;
    this.renderer.setAssetPack?.(pack);
    if (pack?.manifest?.fallbackStageId) this.applyRendererStage();
    this.hudDirty = true;
    this.hudRenderer?.setAssetPack(pack);

    if (!this.arcadeHudUserToggled) {
      this.arcadeHudVisible = pack !== null;
      this.hudRenderer?.setVisible(this.arcadeHudVisible);
    }

    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getAssetPack(): GameAssetPack | null {
    return this.assetPack;
  }

  setArcadeHudVisible(visible: boolean): void {
    this.assertNotDestroyed();
    this.arcadeHudUserToggled = true;
    this.arcadeHudVisible = Boolean(visible);
    this.hudDirty = true;
    this.hudRenderer?.setVisible(this.arcadeHudVisible);
    if (this.lazyHudSurface) {
      this.resizeHud(this.quality.active);
    }
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  /**
   * Switches stage/HUD overlay metadata on an already-uploaded field asset pack without
   * re-uploading closed field `ImageBitmap`s or tearing down the WebGL2 context.
   */
  setStagePack(pack: GameAssetPack, stageId?: string | null): void {
    this.assertNotDestroyed();
    this.assetPack = pack;
    this.stageId = stageId ?? null;
    if (this.renderer.setStagePack) {
      this.renderer.setStagePack(pack, this.stageId);
    } else {
      this.renderer.setAssetPack?.(pack);
      this.applyRendererStage(true);
    }
    this.hudDirty = true;
    this.hudRenderer?.setAssetPack(pack.hudLayout ? pack : null);
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  setAspectMode(mode: AspectMode): void {
    this.assertNotDestroyed();
    const target = this.fixedFrame ? 'locked-16-9' : mode;
    if (this.rendererOptions.aspectMode === target) return;
    this.rendererOptions.aspectMode = target;
    this.renderer.setAspectMode?.(target);
    this.resizeViewport();
  }

  getAspectMode(): AspectMode {
    return this.rendererOptions.aspectMode ?? 'locked-16-9';
  }

  isArcadeHudVisible(): boolean {
    return this.arcadeHudVisible;
  }

  setHudSongInfo(info: Partial<ArcadeHudSongInfo>): void {
    this.assertNotDestroyed();
    this.hudSongInfo = { ...this.hudSongInfo, ...info };
    this.hudSongInfo.jacketImage = prepareCanvasImage(this.hudSongInfo.jacketImage);
    this.hudDirty = true;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getHudSongInfo(): ArcadeHudSongInfo {
    return { ...this.hudSongInfo };
  }

  setHudPlayerProfile(profile: Partial<ArcadeHudPlayerProfile>): void {
    this.assertNotDestroyed();
    this.hudPlayerProfile = prepareHudProfile({ ...this.hudPlayerProfile, ...profile });
    this.hudDirty = true;
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getHudPlayerProfile(): ArcadeHudPlayerProfile {
    return { ...this.hudPlayerProfile };
  }

  setStageId(stageId: string | null): void {
    this.assertNotDestroyed();
    this.stageId = stageId;
    this.applyRendererStage(true);
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  private applyRendererStage(force = false): void {
    const fallback = this.assetPack?.manifest?.fallbackStageId;
    if (!force && this.stageId === null && !fallback) return;
    this.renderer.setStageId?.(fallback ? resolveStageId(this.assetPack, this.stageId) : this.stageId);
  }

  getStageId(): string | null {
    return this.stageId;
  }

  setFieldWallId(wallId: FieldWallId): void {
    this.assertNotDestroyed();
    this.fieldWallId = wallId;
    this.renderer.setFieldWallId?.(wallId);
    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  getFieldWallId(): FieldWallId {
    return this.fieldWallId;
  }

  setLocale(locale: PlayerLocale): void {
    this.assertNotDestroyed();
    this.locale = locale === 'zh-CN' || locale === 'ja' ? locale : 'en';
  }

  getLocale(): PlayerLocale {
    return this.locale;
  }

  async setSePreset(preset: SePresetId): Promise<void> {
    this.assertNotDestroyed();
    await this.audio.setSePreset(preset);
  }

  /** Loads custom SE overrides onto the active `AudioEngine` / `SynthSeBank`. */
  async loadCustomSePack(pack: CustomSePackSource): Promise<void> {
    this.assertNotDestroyed();
    await this.audio.loadCustomSePack(pack);
  }

  /** Loads a JSON SE pack manifest (`se-manifest.json`) onto the active `AudioEngine`. */
  async loadSePackManifest(manifestUrl: string): Promise<boolean> {
    this.assertNotDestroyed();
    return this.audio.loadSePackManifest(manifestUrl);
  }

  exportReplay(): ReplayData | null {
    return this.sim ? this.sim.exportReplay() : null;
  }

  /**
   * Verifies a `ReplayData` deterministically against the unmirrored base chart
   * (avoiding double-mirroring when `playOptions.mirror === true`).
   */
  verifyReplay(replay: ReplayData): ReplayVerificationResult | null {
    return this.sim ? this.sim.verifyReplay(replay) : null;
  }

  getSnapshot(): SimulationSnapshot | null {
    return this.sim ? this.sim.getSnapshot() : null;
  }

  setQuality(quality: PlayerQuality): void {
    this.assertNotDestroyed();
    if (!isPlayerQuality(quality) || quality === this.getQuality()) return;
    if (this.state === 'playing') {
      this.pendingQuality = quality === this.quality.preference ? undefined : quality;
    } else {
      this.pendingQuality = quality;
      this.prepareSelectedQuality();
    }
  }

  /** Selected preference. Telemetry reports the resolved preset separately. */
  getQuality(): PlayerQuality {
    return this.pendingQuality ?? this.quality.preference;
  }

  setDiagnostics(enabled: boolean): void {
    this.diagnostics = enabled;
    this.updateGpuTiming();
  }

  private updateGpuTiming(): void {
    this.renderer.setGpuTiming?.(this.diagnostics || this.quality.preference === 'auto');
  }

  private syncPreparedQuality(): void {
    this.qualityFloor = 0;
    this.qualityCeiling = QUALITY_LEVELS.length - 1;
    while (this.qualityFloor < this.qualityCeiling &&
        this.renderer.supportsQuality?.(QUALITY_LEVELS[this.qualityFloor]) === false) this.qualityFloor++;
    while (this.qualityCeiling > this.qualityFloor &&
        this.renderer.supportsQuality?.(QUALITY_LEVELS[this.qualityCeiling]) === false) this.qualityCeiling--;
    if (this.quality.preference === 'auto' && this.renderer.supportsQuality?.(this.quality.active) === false) {
      this.quality.set('auto', this.renderer.getInitialQuality?.() ?? QUALITY_LEVELS[this.qualityCeiling]);
    }
    this.updateGpuTiming();
  }

  private applyQuality(preference: PlayerQuality, initial: RenderQuality): void {
    this.pendingQuality = undefined;
    this.quality.set(preference, initial);
    this.hudDirty = true;
    this.lastPresentPerfMs = NaN;
    this.updateGpuTiming();
  }

  private prepareSelectedQuality(): void {
    this.qualityLayoutPending = false;
    if (this.pendingQuality) {
      this.applyQuality(this.pendingQuality, this.renderer.getInitialQuality?.() ?? 'high');
    }
    this.renderer.prepareQuality?.(this.quality.preference);
    this.syncPreparedQuality();
    this.resizeViewport();
  }

  setAutoResult(enabled: boolean): void {
    this.autoResult = enabled;
  }

  setResultLabels(labels: ResultLabels): void {
    this.resultLabels = labels;
    this.resultScreen?.setLabels(labels);
  }

  isResultVisible(): boolean {
    return this.resultScreen?.visible ?? false;
  }

  setResultDetails(visible: boolean): void {
    this.resultScreen?.setDetails(visible);
  }

  showResult(): boolean {
    if (this.destroyed || this.state === 'playing' || !this.hudCanvas ||
        !this.sim || typeof requestAnimationFrame !== 'function') return false;
    const snapshot = this.sim.getSnapshot();
    if (!snapshot.finished && !snapshot.skillFailed) return false;
    if (!this.resultScreen) {
      try {
        this.resultScreen = new ResultScreen(this.hudCanvas, cue => this.audio.playCue(cue, this.playOptions));
      } catch {
        return false;
      }
    }
    if (this.resultScreen.visible) return true;
    const chart = this.sim.getChart();
    const skill = this.sim.getSkill();
    this.resultScreen.show({
      snapshot,
      hud: this.hudRenderer ? {
        renderer: this.hudRenderer,
        state: {
          curFrame: snapshot.curFrame, curMs: snapshot.curMs,
          options: this.playOptions, snapshot, song: this.hudSongInfo, profile: this.hudPlayerProfile,
        },
      } : undefined,
      previousBest: this.state === 'ended' ? this.previousResultBest : this.bestScore,
      recordEligible: this.state === 'ended' && this.mode === 'play' && !this.resultPractice &&
        !snapshot.skillFailed && !snapshot.trackSkipped && snapshot.totalCount > 0 &&
        snapshot.judgedCount === snapshot.totalCount,
      song: this.hudSongInfo,
      character: this.hudPlayerProfile.characterArt,
      skill: skill?.hudSkill,
      skillLimit: skill?.useLimit ? Math.min(999, Math.max(0, skill.useNum)) : undefined,
      detail: summarizeResultJudgements(chart.judgeTicks, this.judgeHistory),
    }, this.assetPack, this.resultLabels);
    this.emit('resultchange', { visible: true });
    return true;
  }

  hideResult(): void {
    if (!this.resultScreen?.visible) return;
    this.resultScreen.hide();
    this.renderCurrentFrame(this.audio.getMediaMs());
    this.emit('resultchange', { visible: false });
  }

  getTelemetry(): PlayerTelemetry {
    return {
      state: this.state,
      mode: this.mode,
      fps: this.smoothedFps,
      quality: this.getQuality(),
      activeQuality: this.quality.active,
      qualityPending: this.pendingQuality !== undefined,
      rafHz: this.rafIntervals.hz,
      presentHz: this.presentIntervals.hz,
      frameP95Ms: this.rafIntervals.p95Ms,
      longFrameRatio: this.rafIntervals.longRatio(this.quality.refreshPeriodMs),
      cpuFrameMs: this.cpuFrameMs,
      hudCpuMs: this.hudCpuMs,
      hudWidth: this.arcadeHudVisible || this.resultScreen?.visible ? this.hudCanvas?.width ?? 0 : 0,
      hudHeight: this.arcadeHudVisible || this.resultScreen?.visible ? this.hudCanvas?.height ?? 0 : 0,
      hudHz: this.resultScreen?.visible ? this.resultScreen.refreshHz : this.arcadeHudVisible ? this.hudIntervals.hz : 0,
      chromiumMajor: this.chromiumMajor,
      playbackRate: this.audio.getPlaybackRate(),
      pitchMode: this.audio.getPitchMode(),
      renderer: this.renderer.getTelemetry(),
      clock: this.audio.getDiagnostics(),
    };
  }

  getJudgeHistory(): readonly JudgeHistoryEntry[] {
    return this.judgeHistory;
  }

  getState(): PlayerPlaybackState {
    return this.state;
  }

  getMode(): SimulationMode {
    return this.mode;
  }

  getBaseChart(): ChartData | null {
    return this.baseChart;
  }

  getChart(): ChartData | null {
    return this.sim ? this.sim.getChart() : this.baseChart;
  }

  setTouchAirOptions(options: Partial<TouchAirOptions>): void {
    this.touchAirOptions = normalizeTouchAirOptions({ ...this.touchAirOptions, ...options });
  }

  getTouchAirOptions(): TouchAirOptions {
    return this.touchAirOptions;
  }

  /** Replace the stroke settings, or pass false to use touch AIR bands. */
  setTouchStrokeOptions(options: TouchStrokeConfig): void {
    this.touchStrokeOptions = options;
    this.pointerAdapter?.setTouchStrokeOptions(options);
  }

  getTouchStrokeOptions(): TouchStrokeConfig {
    return this.touchStrokeOptions;
  }

  /** Live touch totals for the lifetime of this player. */
  getTouchContactStats(): TouchContactStats {
    return this.pointerAdapter?.getTouchContactStats() ?? EMPTY_TOUCH_CONTACT_STATS;
  }

  getInputHub(): InputHub {
    return this.inputHub;
  }

  getAudioEngine(): AudioEngine {
    return this.audio;
  }

  getRenderer(): IFieldRenderer {
    return this.renderer;
  }

  getHudRenderer(): IArcadeHudRenderer | null {
    return this.hudRenderer;
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  getHudCanvas(): HTMLCanvasElement | null {
    return this.hudCanvas;
  }

  getKeyboardAdapter(): KeyboardAdapter | null {
    return this.keyboardAdapter;
  }

  getSimulationEngine(): SimulationEngine | null {
    return this.sim;
  }

  getFieldInfoMode(): FieldInfoMode {
    return this.fieldInfoMode;
  }

  getStagePalette(): number {
    return this.stagePalette;
  }

  getNoteThickness(): number {
    return this.noteThickness;
  }

  /**
   * Advances simulation deterministically to `curFrame` (with optional `input`),
   * processing judge events and optionally rendering both the 3D field and 2D Arcade HUD.
   */
  stepFrame(curFrame: number, input?: FrameInputEvent, render = true): StepResult | null {
    this.assertNotDestroyed();
    if (!this.sim) return null;
    this.hideResult();
    this.resultPractice = true;
    this.emit('practice', undefined);
    const res = this.sim.step(curFrame, input);
    this.lastSteppedFrame = curFrame;
    // Manual frame exports must observe the same music-tail gate as playback.
    if (res.snapshot.finished && !res.snapshot.skillFailed && !this.audio.getLoopRange() && this.resultAt === Infinity) {
      this.prepareResult(res.snapshot, curFrame);
    }
    this.handleStepResult(res.judgeEvents, res.seEvents, curFrame);
    this.pruneRecentJudges(curFrame);
    const curMs = curFrame * MS_PER_FRAME;
    if (this.state !== 'playing') {
      this.audio.seek(Math.max(0, curMs));
    }
    if (render) {
      this.renderCurrentFrame(curMs, res.snapshot);
    }
    this.emit('snapshot', res.snapshot);
    return res;
  }

  /**
   * @internal Plays on to the time of the export timeline. Steps between two pictures pass `render: false`.
   * Returns false once the song has ended.
   */
  stepOffline(render = true): boolean {
    this.assertNotDestroyed();
    if (this.contextLost) throw new Error('The graphics context was lost during the export.');
    if (!this.timeline || this.state !== 'playing') return false;
    const now = this.timeline.currentTime * 1000;
    this.skipRender = !render;
    try {
      this.advanceFrame(now, now - this.lastRafPerfMs);
    } finally {
      this.skipRender = false;
    }
    return (this.state as PlayerPlaybackState) === 'playing';
  }

  /** @internal Copies the field and the HUD over it. Call right after a render, before the field is presented. */
  drawTo(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.drawImage(this.canvas, 0, 0, width, height);
    const hud = this.hudCanvas;
    if (!hud || !this.arcadeHudVisible || !hud.width || !hud.height) return;
    const x = width / this.layoutWidth, y = height / this.layoutHeight;
    const { left, top, width: w, height: h } = hud.style;
    ctx.drawImage(hud, parseFloat(left) * x, parseFloat(top) * y, parseFloat(w) * x, parseFloat(h) * y);
  }

  /** Forces an immediate frame render at `curMs` (defaults to current audio clock time). */
  renderNow(curMs?: number): void {
    this.assertNotDestroyed();
    this.renderCurrentFrame(curMs ?? this.audio.getMediaMs());
  }

  /**
   * Swaps the active renderer dynamically (e.g. upgrading from fallback to `@muniplay/renderer`).
   */
  setRenderer(nextRenderer: IFieldRenderer): void {
    if (this.destroyed) return;
    const prev = this.renderer;
    this.renderer = nextRenderer;
    this.renderer.prepareQuality?.(this.quality.preference);
    this.syncPreparedQuality();
    this.pointerAdapter?.setUnprojector((nx, ny) => this.renderer.unprojectPointer(nx, ny));
    if (this.assetPack) {
      this.renderer.setAssetPack?.(this.assetPack);
    }
    this.applyRendererStage();
    this.renderer.setFieldWallId?.(this.fieldWallId);
    if (this.sim) {
      this.renderer.setChart(this.sim.getChart());
    }
    this.syncJudgeRanges();
    this.resizeViewport();
    this.renderCurrentFrame(this.audio.getMediaMs());
    if (prev !== nextRenderer) {
      prev.dispose();
    }
  }

  resize(widthCssPx?: number, heightCssPx?: number, dpr?: number): void {
    if (this.destroyed || this.contextLost) return;
    const target = this.container ?? this.canvas;
    const rect = widthCssPx === undefined || heightCssPx === undefined ? target.getBoundingClientRect?.() : undefined;
    const measuredW = widthCssPx ?? (rect && rect.width > 0 ? rect.width : this.canvas.clientWidth);
    const measuredH = heightCssPx ?? (rect && rect.height > 0 ? rect.height : this.canvas.clientHeight);
    const hasMeasured = measuredW > 0 && measuredH > 0;
    this.layoutWidth = measuredW > 0 ? measuredW : 640;
    this.layoutHeight = measuredH > 0 ? measuredH : 360;
    const requested = dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);
    this.layoutDpr = Number.isFinite(requested) && requested > 0 ? requested : 1;
    this.resizeViewport(hasMeasured);
  }

  private resizeViewport(hasMeasuredSize = true): void {
    if (this.contextLost || this.destroyed) return;
    let w = this.layoutWidth, h = this.layoutHeight;
    const ratio = this.layoutDpr;
    if (this.fixedFrame) {
      // Match the prepared compositor limits before the renderer rounds each dimension.
      const maxUnits = this.qualityCeiling === 3 ? 240 : this.qualityCeiling === 2 ? 120
        : this.qualityCeiling === 1 ? 80 : 60;
      const scale = Math.min(this.rendererOptions.maxDpr ?? 2, Math.max(1, ratio));
      const units = Math.max(1, Math.min(maxUnits, Math.floor(Math.min(w / 16, h / 9) * scale + 0.0001)));
      this.renderer.resize(units * 16, units * 9, 1);
      this.updateTouchViewport();
      if (this.hudCanvas) {
        this.hudCanvas.style.left = '0';
        this.hudCanvas.style.top = '0';
        this.hudCanvas.style.width = '100%';
        this.hudCanvas.style.height = '100%';
        this.hudOpticalWidth = units * 16;
        this.hudOpticalHeight = units * 9;
        this.hudDeviceScale = 1;
        this.hudDirty = true;
        this.resizeHud(this.quality.active);
      }
      if (this.state !== 'playing') this.renderCurrentFrame(this.audio.getMediaMs());
      return;
    }
    if (this.snapCanvasToDevicePixels && this.container) {
      if (hasMeasuredSize) {
        w = Math.max(1, Math.floor(w * ratio + 0.01)) / ratio;
        h = Math.max(1, Math.floor(h * ratio + 0.01)) / ratio;
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
      } else {
        this.canvas.style.width = '';
        this.canvas.style.height = '';
      }
    }
    this.renderer.resize(w, h, ratio);
    const actual = this.updateTouchViewport();

    if (this.hudCanvas) {
      this.hudDirty = true;
      const scale = Math.max(1, Math.min(this.rendererOptions.maxDpr ?? 2, ratio));
      const bw = Math.max(1, actual ? this.canvas.width : Math.round(w * scale));
      const bh = Math.max(1, actual ? this.canvas.height : Math.round(h * scale));
      const vp = actual ?? computeOpticalViewport(bw, bh, this.rendererOptions.aspectMode ?? 'locked-16-9');
      const top = !actual && this.renderer.backend === 'webgl2' ? bh - vp.y - vp.height : vp.y;
      // The device ratio and the rounded backing buffer's CSS scale can differ.
      this.hudCanvas.style.left = `${vp.x * w / bw}px`;
      this.hudCanvas.style.top = `${top * h / bh}px`;
      this.hudCanvas.style.width = `${vp.width * w / bw}px`;
      this.hudCanvas.style.height = `${vp.height * h / bh}px`;
      // Use CSS device pixels for the HUD even if the field's backing canvas is capped.
      this.hudOpticalWidth = vp.width * w * scale / bw;
      this.hudOpticalHeight = vp.height * h * scale / bh;
      if (this.quality.active === 'high') {
        this.hudOpticalWidth = vp.width;
        this.hudOpticalHeight = vp.height;
      }
      this.hudDeviceScale = scale;
      this.resizeHud(this.quality.active);
    }

    if (this.state !== 'playing') {
      this.renderCurrentFrame(this.audio.getMediaMs());
    }
  }

  private updateTouchViewport(): Readonly<ReturnType<typeof computeOpticalViewport>> | undefined {
    const actual = this.renderer.getViewportPixels?.();
    this.touchViewport = actual ?? computeOpticalViewport(
      this.canvas.width, this.canvas.height, this.rendererOptions.aspectMode,
    );
    return actual;
  }

  private readonly onDocumentVisibilityChange = (): void => {
    if (!this.destroyed && typeof document !== 'undefined' && document.hidden && this.state === 'playing') {
      this.pause();
    }
  };

  private releaseInput(): void {
    this.pointerAdapter?.clearTouches();
    this.inputHub.releaseAll();
  }

  on<K extends keyof MuniPlayerEventMap>(
    event: K,
    fn: EventHandler<MuniPlayerEventMap[K]>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as EventHandler<unknown>);
    return () => this.off(event, fn);
  }

  off<K extends keyof MuniPlayerEventMap>(
    event: K,
    fn: EventHandler<MuniPlayerEventMap[K]>,
  ): void {
    this.listeners.get(event)?.delete(fn as EventHandler<unknown>);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.resultScreen?.hide();
    this.destroyed = true;
    this.stopLoop();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.resolutionQuery?.removeEventListener?.('change', this.onResolutionChange);
    this.resolutionQuery = null;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onDocumentVisibilityChange);
    }

    this.pointerAdapter?.dispose();
    this.keyboardAdapter?.dispose();
    this.inputHub.releaseAll();
    this.audio.dispose();
    this.hudRenderer?.dispose();
    this.hudRenderer = null;
    this.renderer.dispose();

    if (this.ownsCanvas && this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }

    this.listeners.clear();
    this.sim = null;
    this.judgeRangeTable = null;
    this.renderFrameScratch.judgeRangeState = undefined;
    this.interruptSnapshot = null;
    this.baseChart = null;
  }

  // ---------------------------------------------------------------------------
  // Frame Loop & Context Recovery
  // ---------------------------------------------------------------------------

  private startLoop(): void {
    if (this.timeline) this.lastRafPerfMs = this.timeline.currentTime * 1000;
    if (this.timeline || this.rafId !== null || typeof requestAnimationFrame !== 'function') return;
    this.quality.resetCadence();
    this.rafIntervals.reset();
    this.presentIntervals.reset();
    this.hudIntervals.reset();
    this.lastPresentPerfMs = NaN;
    this.lastHudPerfMs = -Infinity;
    this.presentedCpuMs = 0;
    this.dividingPresentation = false;
    this.firstRaf = true;
    this.lastRafPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.rafId = requestAnimationFrame(this.tickFrame);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private readonly tickFrame = (nowPerfMs: number): void => {
    this.rafId = null;
    if (this.destroyed || this.state !== 'playing') return;

    const started = performance.now();
    const dt = nowPerfMs - this.lastRafPerfMs;
    const pending = this.pendingQuality;
    const initial = pending === 'auto' ? this.renderer.getInitialQuality?.() ?? 'high' : this.quality.active;
    const apply = pending !== undefined && this.renderer.supportsQuality?.(pending === 'auto' ? initial : pending) !== false;
    if (!this.firstRaf && !this.contextLost && (typeof document === 'undefined' || !document.hidden)) {
      this.rafIntervals.add(dt);
      const before = this.quality.active;
      if (!apply) {
        this.quality.sample(nowPerfMs, dt, Math.max(this.cpuFrameMs, this.presentedCpuMs),
          this.renderer.getGpuFrameMs?.() ?? null, this.qualityCeiling, this.qualityFloor, this.dividingPresentation);
      }
      if (before !== this.quality.active) {
        this.hudDirty = true;
        this.lastPresentPerfMs = NaN;
      }
    }
    if (apply) {
      this.applyQuality(pending, initial);
      this.qualityLayoutPending = true;
    }
    const active = this.quality.active;
    this.dividingPresentation = (active === 'low' || active === 'minimal') &&
      !!this.renderer.advanceEffects && this.quality.refreshPeriodMs <= FAST_REFRESH_MS;

    this.firstRaf = false;
    this.presentedThisFrame = false;
    this.hudCpuMs = 0;
    this.advanceFrame(nowPerfMs, dt);
    this.cpuFrameMs = performance.now() - started;
    if (this.presentedThisFrame) this.presentedCpuMs = this.cpuFrameMs;
  };

  private advanceFrame(nowPerfMs: number, dt: number): void {
    this.lastRafPerfMs = nowPerfMs;
    if (dt > 0.5 && Number.isFinite(dt)) {
      const instFps = 1000 / dt;
      this.smoothedFps = dt >= 1000 ? instFps : this.smoothedFps * 0.9 + instFps * 0.1;
    }

    if (this.interruptMs >= 0 && this.interruptSnapshot && this.sim) {
      this.interruptMs += Math.max(0, dt);
      this.inputHub.drainEventsInto(this.queuedInputs);
      if (!this.resultPlayed && this.interruptMs / MS_PER_FRAME >= resultDelay(this.interruptSnapshot)) {
        this.resultPlayed = true;
        this.audio.playCue('resultFailed', this.playOptions);
      }
      const snap = this.interruptSnapshot;
      const ending = this.interruptMs / MS_PER_FRAME >= INTERRUPT_END_FRAME;
      this.renderCurrentFrame(snap.curMs, snap, nowPerfMs, ending);
      if (ending) this.endPlayback();
      else this.startLoopAfterFrame();
      return;
    }
    // A busy main thread may run this callback well after the RAF timestamp.
    const curMs = this.audio.update(this.audio.schedulesPreview ? performance.now() : nowPerfMs);
    const curFrame = curMs / MS_PER_FRAME;

    if (this.sim) {
      const prevFinished = this.wasFinished;
      let snap: SimulationSnapshot;

      // Drain sub-frame timestamped events in play mode, then step steady-state curFrame
      if (this.mode === 'play') {
        const queued = this.inputHub.drainEventsInto(this.queuedInputs, curFrame);
        for (let i = 0; i < queued; i++) {
          const ev = this.queuedInputs[i];
          const clampedFrame = Math.max(this.lastSteppedFrame, Math.min(curFrame, ev.frame));
          const subRes = this.sim.step(clampedFrame, ev);
          this.lastSteppedFrame = clampedFrame;
          this.handleStepResult(subRes.judgeEvents, subRes.seEvents, clampedFrame);
        }
        const frameInput = this.inputHub.sampleInto(curFrame, this.heldInput);
        const res = this.sim.step(curFrame, frameInput);
        this.lastSteppedFrame = curFrame;
        this.handleStepResult(res.judgeEvents, res.seEvents, curFrame);
        snap = res.snapshot;
      } else {
        const res = this.sim.step(curFrame);
        this.lastSteppedFrame = curFrame;
        this.handleStepResult(res.judgeEvents, res.seEvents, curFrame);
        snap = res.snapshot;
      }

      this.audio.updateLoopVoices(snap, this.playOptions);
      if (this.startCuePending && curFrame >= SKILL_IN_FRAME) {
        this.startCuePending = false;
        if (snap.startSkillCount && curFrame < SKILL_IN_FRAME + SKILL_WINDOW && !snap.skillFailed) {
          this.audio.playCue('skillIn', this.playOptions);
        }
      }
      // FC / AJ system voice, 3 frames after the final judgement
      if (!prevFinished && snap.finished) {
        this.wasFinished = true;
        if (!snap.skillFailed && (snap.lamp === 'AJC' || snap.lamp === 'AJ')) {
          this.audio.playCue('resultAllJustice', this.playOptions, RESULT_VOICE_DELAY_SEC);
        } else if (!snap.skillFailed && snap.lamp === 'FC') {
          this.audio.playCue('resultFullCombo', this.playOptions, RESULT_VOICE_DELAY_SEC);
        }
      }

      if (snap.skillFailed && !this.audio.getLoopRange()) {
        this.audio.pause(); // dd29fd stops both music slots, leaving the penalty one-shot alone
        if (snap.trackSkipped) this.audio.playCue('trackSkip', this.playOptions);
        this.resultPlayed = false;
        this.interruptSnapshot = snap;
        this.interruptMs = 0;
        this.releaseInput();
      }

      if (snap.finished && !snap.skillFailed && !this.audio.getLoopRange()) {
        if (this.resultAt === Infinity) this.prepareResult(snap, curFrame);
        const skillAge = curFrame - (snap.finishFrame ?? curFrame) - gaugeDelay(snap) - SKILL_WAIT;
        if (this.afterCuePending && skillAge >= 0) {
          this.afterCuePending = false;
          if (skillAge < SKILL_WINDOW) this.audio.playCue('skillAfter', this.playOptions);
        }
        if (!this.resultPlayed && curFrame >= this.resultAt) {
          this.resultPlayed = true;
          // The SDK enters its result phase here (ceb880), separately from the award voice.
          this.audio.playCue(snap.cleared ? 'resultSuccess' : 'resultFailed', this.playOptions);
        }
      }
      // Prune expired recent judge popups
      this.pruneRecentJudges(curFrame);
      const ending = !snap.skillFailed && !this.audio.getLoopRange() && this.resultPlayed &&
        curFrame >= this.resultAt + (snap.cleared ? 65 : 20);
      this.renderCurrentFrame(curMs, snap, nowPerfMs, ending || this.interruptMs === 0);

      if (ending) {
        this.audio.pause();
        this.endPlayback();
        return;
      }

      // Renderer consumes the pooled step state. Only listeners need a durable copy.
      if (nowPerfMs - this.lastSnapshotEmitPerfMs >= 50 && this.listeners.get('snapshot')?.size) {
        this.lastSnapshotEmitPerfMs = nowPerfMs;
        this.emit('snapshot', this.sim.getSnapshot());
      }
    } else {
      this.renderCurrentFrame(curMs, undefined, nowPerfMs);
    }

    this.startLoopAfterFrame();
  }

  private startLoopAfterFrame(): void {
    if (this.state === 'playing' && !this.destroyed && !this.timeline) {
      this.rafId = requestAnimationFrame(this.tickFrame);
    }
  }

  private prepareResult(snapshot: SimulationSnapshot, frame: number): void {
    const finish = snapshot.finishFrame ?? frame;
    this.afterCuePending = !!snapshot.afterSkillCount && frame < finish + gaugeDelay(snapshot) + SKILL_WAIT;
    // Keep the SDK's existing music tail as a lower bound. A short file cannot truncate a group.
    this.resultAt = Math.max(
      (this.sim!.getChart().finalMsec + END_SEQUENCE_MS) / MS_PER_FRAME,
      this.audio.getDurationMs() / MS_PER_FRAME,
      finish + resultDelay(snapshot),
    );
  }

  private endPlayback(): void {
    this.state = 'ended';
    if (this.pendingQuality || this.qualityLayoutPending) this.prepareSelectedQuality();
    const final = this.sim!.getSnapshot();
    this.previousResultBest = this.bestScore;
    this.emit('snapshot', final);
    this.emit('ended', { snapshot: final });
    if (this.state === 'ended' && this.autoResult && !this.resultPractice && this.mode !== 'replay' &&
        !this.audio.getLoopRange()) this.showResult();
  }

  private handleStepResult(
    judgeEvents: readonly JudgeEvent[],
    seEvents: readonly import('@muniplay/core').SeEvent[],
    curFrame: number,
  ): void {
    if (seEvents.length > 0 && !this.audio.schedulesPreview) {
      this.audio.playSeEvents(seEvents, this.playOptions);
    }

    for (let i = 0; i < judgeEvents.length; i++) {
      const je = judgeEvents[i];
      // Clone since SimulationEngine pools JudgeEvent objects across steps
      const cloned: JudgeEvent = { ...je };
      this.recentJudges.push(cloned);
      if (this.recentJudges.length > MAX_RECENT_JUDGES) {
        this.recentJudges.shift();
      }

      const entry: JudgeHistoryEntry = {
        tickId: je.tickId,
        noteId: je.noteId,
        frame: je.frame,
        curMs: curFrame * MS_PER_FRAME,
        deltaFrames: je.deltaFrame,
        deltaMs: je.deltaFrame * MS_PER_FRAME,
        grade: je.grade,
        fastLate: je.timingSide,
        noteKind: je.category,
      };
      this.judgeHistory.push(entry);
      this.emit('judge', entry);
    }
  }

  private pruneRecentJudges(curFrame: number): void {
    let drop = 0;
    for (let i = 0; i < this.recentJudges.length; i++) {
      if (curFrame - this.recentJudges[i].frame > RECENT_JUDGE_TTL_FRAMES) {
        drop = i + 1;
      } else {
        break;
      }
    }
    if (drop > 0) {
      this.recentJudges.splice(0, drop);
    }
  }

  private updateHudReduction(quality: RenderQuality): void {
    if (this.hudReducedQuality === quality) return;
    this.hudReducedQuality = quality;
    this.hudRenderer?.setReduced?.(quality === 'low' || quality === 'minimal');
  }

  private resizeHud(quality: RenderQuality): void {
    this.updateHudReduction(quality);
    this.hudQuality = quality;
    this.lastHudPerfMs = -Infinity; // resizing clears the canvas
    if (this.lazyHudSurface && !this.arcadeHudVisible && !this.autoResult && !this.resultScreen?.visible) {
      if (this.hudRenderer instanceof ArcadeHudRenderer) {
        this.hudRenderer.releaseSurface();
      } else if (this.hudCanvas) {
        if (this.hudCanvas.width !== 0) this.hudCanvas.width = 0;
        if (this.hudCanvas.height !== 0) this.hudCanvas.height = 0;
      }
      return;
    }
    const w = this.hudOpticalWidth, h = this.hudOpticalHeight, dpr = this.hudDeviceScale;
    const limit = quality === 'high' ? 1 : quality === 'medium'
      ? Math.min(1, 1920 / w, 1080 / h) : quality === 'low' ? Math.min(1, 1280 / w, 720 / h)
        : Math.min(1, 960 / w, 540 / h);
    if (this.hudRenderer && limit < 1 && (quality !== 'medium' || this.hudRenderer instanceof ArcadeHudRenderer)) {
      this.hudRenderer.resize(w * limit, h * limit, 1);
    } else if (this.hudRenderer) {
      this.hudRenderer.resize(w / dpr, h / dpr, dpr);
    } else if (this.hudCanvas) {
      // The result screen draws here without an arcade HUD.
      const width = Math.round(w * limit), height = Math.round(h * limit);
      if (this.hudCanvas.width !== width) this.hudCanvas.width = width;
      if (this.hudCanvas.height !== height) this.hudCanvas.height = height;
    }
  }

  private renderCurrentFrame(curMs: number, snapshot?: SimulationSnapshot, nowPerfMs?: number, forceHud = false): void {
    if (this.resultScreen?.visible) {
      this.resultScreen.redraw();
      return;
    }
    if (this.contextLost || this.destroyed || this.skipRender) return;
    const started = performance.now();
    this.hudCpuMs = 0;
    const f = this.renderFrameScratch;
    f.quality = this.quality.active;
    this.updateHudReduction(f.quality);
    f.presentationMs = nowPerfMs;
    f.forceStageRefresh = nowPerfMs === undefined;
    f.curMs = curMs;
    f.curFrame = curMs / MS_PER_FRAME;
    f.options = this.playOptions;
    f.snapshot = snapshot ?? (this.sim ? this.sim.getSnapshot() : createEmptySnapshot(this.mode));
    f.input = this.inputHub.getVisualState();
    f.stagePalette = this.stagePalette;
    // Keep the stage phase when the HUD is toggled during playback.
    // Manual exports may seek without ever calling startSong().
    f.openingSkillWindow = this.openingSkillWindow ??
      (!!f.snapshot.startSkillCount && !!this.hudRenderer?.hasSkillIntro && this.introLeadMs() > 0);
    f.fieldInfoMode = this.fieldInfoMode;
    f.noteThickness = this.noteThickness;
    if (this.interruptMs >= 0 && f.snapshot.finishFrame !== undefined) {
      // PlayFinish advances the chart presentation time (dda772, dd7760..dd77b8).
      f.curFrame = f.snapshot.finishFrame + this.interruptMs / MS_PER_FRAME;
      f.curMs = f.curFrame * MS_PER_FRAME;
    }
    const ordinaryPlay = curMs >= 0 && !f.snapshot.finished && !f.snapshot.skillFailed && this.interruptMs < 0;
    // Aim at 60 pictures a second by elapsed time, so a loaded device that misses callbacks draws on each one.
    if (nowPerfMs !== undefined && ordinaryPlay && this.dividingPresentation &&
        nowPerfMs - this.lastPresentPerfMs < 1000 / 60 - this.quality.refreshPeriodMs / 2) {
      this.renderer.advanceEffects?.(f);
      return;
    }
    this.renderer.render(f);
    if (nowPerfMs !== undefined) {
      this.presentIntervals.add(nowPerfMs - (Number.isFinite(this.lastPresentPerfMs) ? this.lastPresentPerfMs : nowPerfMs));
      this.lastPresentPerfMs = nowPerfMs;
      this.presentedThisFrame = true;
    }

    const reducedHud = f.quality === 'low' || f.quality === 'minimal';
    if (this.hudQuality !== f.quality && !(this.hudRenderer && this.arcadeHudVisible)) this.resizeHud(f.quality);
    if (this.hudRenderer && this.arcadeHudVisible) {
      const hudStarted = performance.now();
      const hf = this.hudFrameScratch;
      const snap = f.snapshot;
      const bucket = nowPerfMs === undefined ? NaN : Math.floor(nowPerfMs * 60 / 1000);
      const reuseSlowHud = this.hudCadence.intervalMs > 0 && nowPerfMs !== undefined && !forceHud && !this.hudDirty &&
        !(hf.curFrame < this.resultAt && f.curFrame >= this.resultAt) &&
        snap.finished === this.hudFinished && f.curFrame >= hf.curFrame &&
        nowPerfMs - this.lastHudPerfMs < this.hudCadence.intervalMs;
      const reuseReduced = reducedHud && ordinaryPlay && nowPerfMs !== undefined &&
        f.curFrame >= hf.curFrame && nowPerfMs - this.lastHudPerfMs < 1000 / 30 - 1e-6;
      const reuseMedium = this.hudRenderer instanceof ArcadeHudRenderer && f.quality === 'medium' &&
        nowPerfMs !== undefined && ordinaryPlay && f.curFrame >= hf.curFrame && hf.curFrame >= 0 && !this.hudDirty &&
        bucket === this.hudBucket && f.options === hf.options && this.hudSongInfo === hf.song &&
        this.hudPlayerProfile === hf.profile && this.hudScore === snap.score &&
        this.hudMaxCombo === snap.maxCombo && this.hudJudgedCount === snap.judgedCount &&
        this.hudGauge === snap.gauge && this.hudGaugePoints === snap.gaugePoints &&
        this.hudCleared === snap.cleared && this.hudSkillRemaining === snap.skillRemaining;
      if (!reuseReduced && !reuseMedium && !reuseSlowHud) {
        if (this.hudQuality !== f.quality) this.resizeHud(f.quality);
        hf.practice = !!this.audio.getLoopRange();
        hf.resultAt = this.state === 'playing' || this.resultAt < Infinity ? this.resultAt : undefined;
        hf.curFrame = f.curFrame;
        hf.curMs = hf.curFrame * MS_PER_FRAME;
        hf.options = f.options;
        hf.snapshot = snap;
        hf.song = this.hudSongInfo;
        hf.profile = this.hudPlayerProfile;
        this.hudRenderer.render(hf);
        this.hudCpuMs = performance.now() - hudStarted;
        this.hudDirty = false;
        if (nowPerfMs !== undefined) {
          if (Number.isFinite(this.lastHudPerfMs)) this.hudIntervals.add(nowPerfMs - this.lastHudPerfMs);
          this.lastHudPerfMs = nowPerfMs;
          if (!this.timeline) this.hudCadence.sample(this.hudCpuMs);
        } else {
          this.lastHudPerfMs = -Infinity;
        }
        this.hudBucket = bucket;
        this.hudFinished = snap.finished;
        this.hudScore = snap.score;
        this.hudMaxCombo = snap.maxCombo;
        this.hudJudgedCount = snap.judgedCount;
        this.hudGauge = snap.gauge;
        this.hudGaugePoints = snap.gaugePoints;
        this.hudCleared = snap.cleared;
        this.hudSkillRemaining = snap.skillRemaining;
      }
    }
    if (nowPerfMs === undefined) this.cpuFrameMs = performance.now() - started;
  }

  private watchResolution(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.resolutionQuery.addEventListener?.('change', this.onResolutionChange, { once: true });
  }

  private readonly onResolutionChange = (): void => {
    if (this.destroyed) return;
    this.watchResolution();
    this.resize();
  };

  private setupResizeObserver(): void {
    if (typeof ResizeObserver === 'undefined') return;
    const observeTarget = this.container ?? this.canvas;
    this.resizeObserver = new ResizeObserver((entries) => {
      if (this.destroyed) return;
      for (let i = 0; i < entries.length; i++) {
        const cr = entries[i].contentRect;
        if (cr.width > 0 && cr.height > 0) {
          this.resize(cr.width, cr.height);
        }
      }
    });
    this.resizeObserver.observe(observeTarget);
  }

  private readonly onContextLost = (ev: Event): void => {
    ev.preventDefault();
    if (this.state === 'playing') {
      this.pause();
    }
    this.contextLost = true;
    this.emit('contextlost', undefined);
  };

  private readonly onContextRestored = (): void => {
    if (this.destroyed) return;
    const pack = this.assetPack;
    const pending = pack && reloadUploadedFieldImages(pack);
    if (pending) {
      void pending.then(() => {
        if (!this.destroyed && pack === this.assetPack) this.restoreRenderer();
      }, error => this.emit('error', error instanceof Error ? error : new Error(String(error))));
    } else {
      this.restoreRenderer();
    }
  };

  private restoreRenderer(): void {
    this.contextLost = false;
    const previous = this.renderer;
    try {
      this.renderer.dispose();
    } catch {
      // ignore
    }
    try {
      this.renderer = createFieldRendererSync(
        { canvas: this.canvas, ...this.rendererOptions, quality: this.quality.preference },
        this.rendererFactory,
      );
    } catch (err) {
      // A canvas that once bound a 'webgl2' context returns null for getContext('2d');
      // swap in a fresh <canvas> clone so Canvas2D fallback succeeds cleanly.
      const parent = this.canvas.parentElement;
      if (!parent) throw err;
      const replacement = this.canvas.cloneNode(false) as HTMLCanvasElement;
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
      parent.replaceChild(replacement, this.canvas);
      this.canvas = replacement;
      this.canvas.addEventListener('webglcontextlost', this.onContextLost);
      this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
      this.renderer = createFieldRendererSync(
        { canvas: this.canvas, ...this.rendererOptions, backend: 'canvas2d', quality: this.quality.preference },
        this.rendererFactory,
      );
    }
    this.syncPreparedQuality();
    this.renderer.restoreStageCamera?.(previous);
    this.pointerAdapter?.setUnprojector((nx, ny) => this.renderer.unprojectPointer(nx, ny));
    this.applyRendererStage();
    if (this.assetPack) {
      this.renderer.setAssetPack?.(this.assetPack);
    }
    this.applyRendererStage();
    this.renderer.setFieldWallId?.(this.fieldWallId);
    if (this.sim) {
      this.renderer.setChart(this.sim.getChart());
    }
    this.syncJudgeRanges();
    this.resize(); // the layout may have changed while the context was lost
    this.renderCurrentFrame(this.audio.getMediaMs());
    this.emit('contextrestored', { backend: this.renderer.backend });
  }

  private emit<K extends keyof MuniPlayerEventMap>(
    event: K,
    payload: MuniPlayerEventMap[K],
  ): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of set) {
      fn(payload);
    }
  }

  private assertNotDestroyed(): void {
    if (this.destroyed) {
      throw new Error('MuniPlayer instance has been destroyed.');
    }
  }
}

/**
 * Factory helper creating a `MuniPlayer` attached to a container `HTMLElement` or `HTMLCanvasElement`.
 */
export function createMuniPlayer(
  containerOrCanvas: HTMLElement | HTMLCanvasElement,
  options?: MuniPlayerOptions,
): MuniPlayer {
  return new MuniPlayer(containerOrCanvas, options);
}
