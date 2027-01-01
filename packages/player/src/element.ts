import {
  type ChartData,
  type JudgePresetName,
  type PlayOptions,
  type ReplayData,
  type SimulationMode,
  type SimulationSnapshot,
  type SpeedOption,
} from '@muniplay/core';
import type {
  AudioSourceInput,
  CustomSePackSource,
  PitchMode,
  SePresetId,
} from './audio/index.js';
import { DEFAULT_TOUCH_STROKE, type TouchStrokeConfig } from './input/touch-stroke.js';
import { VirtualTouchDeckAdapter } from './input/touch-deck.js';
import {
  type ChartSourceInput,
  type JudgeHistoryEntry,
  MuniPlayer,
  type MuniPlayerEventMap,
  type MuniPlayerOptions,
  type PlayerLocale,
  type PlayerQuality,
  isPlayerQuality,
  type PlayerTelemetry,
} from './player.js';
import {
  DEFAULT_JUDGE_RANGE_CONFIG,
  DEFAULT_TOUCH_AIR_OPTIONS,
  normalizeJudgeRangeConfig,
  normalizeTouchAirOptions,
  type TouchAirOptions,
  type ArcadeHudPlayerProfile,
  type ArcadeHudSongInfo,
  type AspectMode,
  type FieldInfoMode,
  type FieldRendererFactory,
  type FieldWallId,
  type GameAssetPack,
  type IFieldRenderer,
  type JudgeRangeConfig,
} from './renderer-bridge.js';

export const MUNI_PLAYER_OBSERVED_ATTRIBUTES = Object.freeze([
  'src',
  'audio',
  'mode',
  'aspect-mode',
  'speed',
  'mirror',
  'offset-a',
  'offset-b',
  'judge-preset',
  'field-wall',
  'field-color',
  'guide-line',
  'note-thickness',
  'judge-pos',
  'field-info',
  'quality',
  'best-score',
  'playback-rate',
  'controls',
  'touch-deck',
  'touch-stroke',
  'enable-keyboard',
  'enable-canvas-pointer',
  'lazy-hud',
] as const);

export type MuniPlayerAttributeName = (typeof MUNI_PLAYER_OBSERVED_ATTRIBUTES)[number];

const VALID_MODES = new Set<SimulationMode>(['play', 'autoplay', 'replay']);
const VALID_ASPECT_MODES = new Set<AspectMode>(['locked-16-9', 'wide-optical', 'fit-field']);
const VALID_PRESETS = new Set<JudgePresetName>(['normal', 'lv1', 'lv2', 'lv3', 'air', 'lv2air']);
const VALID_FIELD_INFO = new Set<FieldInfoMode>([
  'OFF',
  'COMBO',
  'SCORE',
  'SCORE_MINUS',
  'BORDER_S',
  'BORDER_S_PLUS',
  'BORDER_SS',
  'BORDER_SS_PLUS',
  'BORDER_SSS',
  'BORDER_SSS_PLUS',
  'BORDER_BEST',
  'FAST_LATE',
]);

const CONTROL_LABELS: Readonly<
  Record<
    PlayerLocale,
    {
      readonly play: string;
      readonly pause: string;
      readonly stop: string;
      readonly fullscreen: string;
      readonly exitFullscreen: string;
    }
  >
> = Object.freeze({
  en: { play: 'Play', pause: 'Pause', stop: 'Stop', fullscreen: 'Fullscreen', exitFullscreen: 'Exit fullscreen' },
  'zh-CN': { play: '播放', pause: '暂停', stop: '停止', fullscreen: '全屏', exitFullscreen: '退出全屏' },
  ja: { play: '再生', pause: '一時停止', stop: '停止', fullscreen: '全画面', exitFullscreen: '全画面を終了' },
});

function parseBooleanAttr(val: string | null): boolean {
  if (val === null) return false;
  const norm = val.trim().toLowerCase();
  return norm !== 'false' && norm !== '0' && norm !== 'off';
}

function parseSpeedAttr(val: string | null): SpeedOption | undefined {
  if (val === null) return undefined;
  const trimmed = val.trim().toUpperCase();
  if (trimmed === 'SONIC') return 'SONIC';
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : undefined;
}

function parseNumberAttr(val: string | null): number | undefined {
  if (val === null || val.trim() === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(safe / 60);
  const sec = safe % 60;
  return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

const SHADOW_STYLES = `
:host {
  display: block;
  position: relative;
  width: 100%;
  min-height: var(--muni-player-min-height, 0px);
  background: #070b14;
  color: #e8eef8;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  box-sizing: border-box;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
}

:host(:fullscreen),
:host(:-webkit-full-screen),
:host([data-fullscreen]) {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  width: 100dvw !important;
  height: 100vh !important;
  height: 100dvh !important;
  z-index: 2147483647 !important;
}

.mp-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.mp-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  background: #050810;
  overflow: hidden;
}

.mp-canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  -webkit-touch-callout: none;
  user-select: none;
  outline: none;
}

:host([enable-canvas-pointer="false"]) .mp-canvas,
:host([enable-canvas-pointer="0"]) .mp-canvas {
  touch-action: pan-y;
}

.mp-hud-canvas {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
  z-index: 2;
}

.mp-touch-deck {
  display: none;
  flex: 0 0 auto;
  gap: 6px;
  padding: 6px;
  background: #0b1120;
  border-top: 1px solid rgba(120, 160, 220, 0.2);
}

:host([touch-deck]:not([touch-deck="false"]):not([touch-deck="0"])) .mp-touch-deck {
  display: flex;
}

.mp-deck-ground {
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: repeat(16, 1fr);
  grid-template-rows: repeat(2, 34px);
  gap: 2px;
  touch-action: none;
}

.mp-deck-cell {
  background: linear-gradient(180deg, rgba(40, 56, 84, 0.72), rgba(20, 28, 46, 0.85));
  border: 1px solid rgba(110, 160, 235, 0.25);
  border-radius: 3px;
  transition: background-color 40ms linear;
}

.mp-deck-cell[data-active="true"] {
  background: linear-gradient(180deg, #38e8ff, #0098e6);
  border-color: #a6f6ff;
  box-shadow: 0 0 8px rgba(0, 216, 255, 0.65);
}

.mp-deck-air {
  flex: 0 0 42px;
  display: flex;
  flex-direction: column-reverse;
  gap: 2px;
  touch-action: none;
}

.mp-deck-beam {
  flex: 1 1 0;
  background: rgba(45, 70, 58, 0.45);
  border: 1px solid rgba(74, 222, 128, 0.25);
  border-radius: 2px;
}

.mp-deck-beam[data-active="true"] {
  background: #34d399;
  border-color: #bbf7d0;
  box-shadow: 0 0 6px rgba(52, 211, 153, 0.7);
}

:host(:fullscreen) .mp-touch-deck,
:host(:-webkit-full-screen) .mp-touch-deck,
:host([data-fullscreen]) .mp-touch-deck {
  padding: 6px calc(6px + env(safe-area-inset-right, 0px)) calc(6px + env(safe-area-inset-bottom, 0px)) calc(6px + env(safe-area-inset-left, 0px));
}

.mp-controls {
  display: none;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: #0d1424;
  border-top: 1px solid rgba(148, 163, 184, 0.2);
  font-size: 12px;
}

:host(:fullscreen) .mp-controls,
:host(:-webkit-full-screen) .mp-controls,
:host([data-fullscreen]) .mp-controls {
  padding: 6px calc(10px + env(safe-area-inset-right, 0px)) calc(6px + env(safe-area-inset-bottom, 0px)) calc(10px + env(safe-area-inset-left, 0px));
}

:host([controls]:not([controls="false"]):not([controls="0"])) .mp-controls {
  display: flex;
}

.mp-btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.85);
  color: #f1f5f9;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  touch-action: manipulation;
}

.mp-btn:hover {
  background: rgba(51, 65, 85, 0.95);
}

.mp-scrub {
  flex: 1 1 auto;
  min-width: 80px;
  accent-color: #38bdf8;
}

.mp-readout {
  font-variant-numeric: tabular-nums;
  color: #94a3b8;
  white-space: nowrap;
}
`;

const BaseHTMLElement = (
  typeof HTMLElement !== 'undefined' ? HTMLElement : class {}
) as typeof HTMLElement;

/**
 * Shadow DOM `<muni-player>` Custom Element.
 * Exposes CSS parts (`::part(stage)`, `::part(canvas)`, `::part(hud)`, `::part(touch-deck)`, `::part(controls)`),
 * declarative HTML attributes, responsive `ResizeObserver`, optional built-in touch deck & controls,
 * optical-viewport-locked 2D `ArcadeHudRenderer`, `webglcontextlost` recovery, and composed `muni-*` CustomEvents.
 */
export class MuniPlayerElement extends BaseHTMLElement {
  static get observedAttributes(): readonly string[] {
    return MUNI_PLAYER_OBSERVED_ATTRIBUTES;
  }

  private readonly root: ShadowRoot;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly hudCanvasEl: HTMLCanvasElement;
  private readonly touchDeckEl: HTMLDivElement;
  private readonly deckGroundEl: HTMLDivElement;
  private readonly deckAirEl: HTMLDivElement;
  private readonly controlsEl: HTMLDivElement;
  private readonly playPauseBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly scrubInput: HTMLInputElement;
  private readonly readoutEl: HTMLSpanElement;
  private pseudoFullscreen = false;

  private playerInstance: MuniPlayer | null = null;
  private touchDeckAdapter: VirtualTouchDeckAdapter | null = null;
  private unsubscribers: Array<() => void> = [];
  private customRenderer?: IFieldRenderer;
  private customRendererFactory?: FieldRendererFactory;
  private pendingLoadToken = 0;

  // Pre-connect / mirrored state for JS API methods
  private currentLocale: PlayerLocale = 'en';
  private pendingAssetPack: GameAssetPack | null = null;
  private pendingFieldInfo?: FieldInfoMode;
  private quality: PlayerQuality = 'high';
  private diagnostics = false;
  private pendingBestScore?: number;
  private judgeRanges = DEFAULT_JUDGE_RANGE_CONFIG;
  private pendingArcadeHudVisible?: boolean;
  private pendingHudSongInfo?: Partial<ArcadeHudSongInfo>;
  private pendingHudPlayerProfile?: Partial<ArcadeHudPlayerProfile>;
  private pendingStageId: string | null = null;
  private pendingFieldWallId?: FieldWallId;
  private pendingAspectMode?: AspectMode;

  /** Optional touch surface surrounding the canvas. Set before connecting the element. */
  canvasTouchSurface?: HTMLElement;
  /** Optional diagnostics surface. Set before connecting the element. */
  canvasTouchTestSurface?: HTMLElement;
  private touchStrokeOptions: TouchStrokeConfig = DEFAULT_TOUCH_STROKE;
  private touchAirOptions = DEFAULT_TOUCH_AIR_OPTIONS;

  /** Pass false for Classic or undefined to restore the default. */
  get touchStroke(): TouchStrokeConfig {
    return this.playerInstance?.getTouchStrokeOptions() ?? this.touchStrokeOptions;
  }

  set touchStroke(options: TouchStrokeConfig | undefined) {
    this.touchStrokeOptions = options ?? DEFAULT_TOUCH_STROKE;
    this.playerInstance?.setTouchStrokeOptions(this.touchStrokeOptions);
  }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = SHADOW_STYLES;

    const wrapper = document.createElement('div');
    wrapper.className = 'mp-root';

    const stage = document.createElement('div');
    stage.className = 'mp-stage';
    stage.setAttribute('part', 'stage');

    const canvas = document.createElement('canvas');
    canvas.className = 'mp-canvas';
    canvas.setAttribute('part', 'canvas');
    canvas.tabIndex = 0;
    stage.appendChild(canvas);

    const hudCanvas = document.createElement('canvas');
    hudCanvas.className = 'mp-hud-canvas';
    hudCanvas.setAttribute('part', 'hud');
    stage.appendChild(hudCanvas);

    const overlaySlot = document.createElement('slot');
    overlaySlot.name = 'overlay';
    stage.appendChild(overlaySlot);

    // Built-in 16x2 capacitive touch deck + 6-IR air strip
    const touchDeck = document.createElement('div');
    touchDeck.className = 'mp-touch-deck';
    touchDeck.setAttribute('part', 'touch-deck');

    const groundGrid = document.createElement('div');
    groundGrid.className = 'mp-deck-ground';
    for (let row = 0; row < 2; row++) {
      for (let lane = 0; lane < 16; lane++) {
        const cell = document.createElement('div');
        cell.className = 'mp-deck-cell';
        cell.dataset.lane = String(lane);
        cell.dataset.row = String(row);
        groundGrid.appendChild(cell);
      }
    }

    const airStrip = document.createElement('div');
    airStrip.className = 'mp-deck-air';
    for (let beam = 0; beam < 6; beam++) {
      const beamEl = document.createElement('div');
      beamEl.className = 'mp-deck-beam';
      beamEl.dataset.airBeam = String(beam);
      airStrip.appendChild(beamEl);
    }

    const deckSlot = document.createElement('slot');
    deckSlot.name = 'touch-deck';
    touchDeck.appendChild(groundGrid);
    touchDeck.appendChild(airStrip);
    touchDeck.appendChild(deckSlot);

    // Minimal transport controls
    const controls = document.createElement('div');
    controls.className = 'mp-controls';
    controls.setAttribute('part', 'controls');

    const playPauseBtn = document.createElement('button');
    playPauseBtn.type = 'button';
    playPauseBtn.className = 'mp-btn';
    playPauseBtn.textContent = CONTROL_LABELS.en.play;

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'mp-btn';
    stopBtn.textContent = CONTROL_LABELS.en.stop;

    const scrubInput = document.createElement('input');
    scrubInput.type = 'range';
    scrubInput.className = 'mp-scrub';
    scrubInput.min = '0';
    scrubInput.max = '1000';
    scrubInput.value = '0';

    const readout = document.createElement('span');
    readout.className = 'mp-readout';
    readout.textContent = '0:00';

    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'mp-btn';
    fullscreenBtn.textContent = CONTROL_LABELS.en.fullscreen;

    const controlsSlot = document.createElement('slot');
    controlsSlot.name = 'controls';
    controls.appendChild(playPauseBtn);
    controls.appendChild(stopBtn);
    controls.appendChild(scrubInput);
    controls.appendChild(readout);
    controls.appendChild(fullscreenBtn);
    controls.appendChild(controlsSlot);

    wrapper.appendChild(stage);
    wrapper.appendChild(touchDeck);
    wrapper.appendChild(controls);

    this.root.appendChild(style);
    this.root.appendChild(wrapper);

    this.canvasEl = canvas;
    this.hudCanvasEl = hudCanvas;
    this.touchDeckEl = touchDeck;
    this.deckGroundEl = groundGrid;
    this.deckAirEl = airStrip;
    this.controlsEl = controls;
    this.playPauseBtn = playPauseBtn;
    this.stopBtn = stopBtn;
    this.fullscreenBtn = fullscreenBtn;
    this.scrubInput = scrubInput;
    this.readoutEl = readout;

    this.playPauseBtn.addEventListener('click', () => {
      if (!this.playerInstance) return;
      if (this.playerInstance.getState() === 'playing') {
        this.playerInstance.pause();
      } else {
        void this.playerInstance.play();
      }
    });

    this.stopBtn.addEventListener('click', () => {
      this.playerInstance?.stop();
    });

    this.fullscreenBtn.addEventListener('click', () => {
      void this.toggleFullscreen();
    });

    this.scrubInput.addEventListener('input', () => {
      const ms = Number(this.scrubInput.value);
      if (Number.isFinite(ms)) {
        this.playerInstance?.seek(ms);
      }
    });
  }

  /** Access the underlying imperative `MuniPlayer` instance (available once connected). */
  get player(): MuniPlayer | null {
    return this.playerInstance;
  }

  /** Current UI locale for Shadow DOM built-in controls (`'en'` default, `'zh-CN'` supported). */
  get locale(): PlayerLocale {
    return this.currentLocale;
  }

  set locale(value: PlayerLocale) {
    this.setLocale(value);
  }

  /** Optional pre-mount renderer override (set before connecting or swap live). */
  set renderer(r: IFieldRenderer | undefined) {
    this.customRenderer = r;
    if (r && this.playerInstance) {
      this.playerInstance.setRenderer(r);
    }
  }

  set createRenderer(factory: FieldRendererFactory | undefined) {
    this.customRendererFactory = factory;
  }

  connectedCallback(): void {
    if (this.playerInstance) return;

    const initOpts = this.buildInitialOptions();
    const player = new MuniPlayer(this.canvasEl, initOpts);
    if (this.diagnostics) player.setDiagnostics(true);
    this.playerInstance = player;
    if (this.judgeRanges !== DEFAULT_JUDGE_RANGE_CONFIG) player.setJudgeRanges(this.judgeRanges);

    this.touchDeckAdapter = new VirtualTouchDeckAdapter(this.deckGroundEl, player.getInputHub(), {
      groundElement: this.deckGroundEl,
      airElement: this.deckAirEl,
    });
    this.touchDeckAdapter.attach();

    this.wirePlayerEvents(player);
    this.syncControlLabels();
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', this.onFullscreenChange);
      document.addEventListener('webkitfullscreenchange', this.onFullscreenChange);
    }

    this.dispatchMuniEvent('ready', { backend: player.getRenderer().backend });

    // Auto-load if `src` attribute was set prior to connection
    const srcAttr = this.getAttribute('src');
    if (srcAttr) {
      void this.loadFromAttributes();
    }
  }

  disconnectedCallback(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', this.onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);
    }
    if (this.pseudoFullscreen) {
      this.pseudoFullscreen = false;
      this.removeAttribute('data-fullscreen');
    }
    for (let i = 0; i < this.unsubscribers.length; i++) {
      this.unsubscribers[i]();
    }
    this.unsubscribers.length = 0;

    if (this.touchDeckAdapter) {
      this.touchDeckAdapter.dispose();
      this.touchDeckAdapter = null;
    }
    if (this.playerInstance) {
      this.playerInstance.destroy();
      this.playerInstance = null;
    }
  }

  attributeChangedCallback(
    name: string,
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (oldValue === newValue) return;
    if (name === 'touch-stroke') {
      this.touchStroke = newValue === null ? undefined
        : newValue.trim().toLowerCase() !== 'classic' && parseBooleanAttr(newValue);
      return;
    }
    if (name === 'quality') {
      this.quality = isPlayerQuality(newValue) ? newValue : 'high';
      this.playerInstance?.setQuality(this.quality);
      return;
    }
    if (name === 'best-score') {
      this.setBestScore(parseNumberAttr(newValue) ?? 0);
      return;
    }
    if (name === 'field-info') {
      const mode = (newValue ?? 'COMBO').trim().toUpperCase() as FieldInfoMode;
      if (VALID_FIELD_INFO.has(mode)) this.setFieldInfoMode(mode);
      return;
    }
    if (name === 'aspect-mode') {
      const mode = (newValue ?? 'locked-16-9').trim().toLowerCase() as AspectMode;
      if (VALID_ASPECT_MODES.has(mode)) this.setAspectMode(mode);
      return;
    }
    if (!this.playerInstance) return;

    const p = this.playerInstance;

    switch (name as MuniPlayerAttributeName) {
      case 'src':
      case 'audio':
        if (this.getAttribute('src')) {
          void this.loadFromAttributes();
        }
        break;
      case 'mode': {
        const m = (newValue ?? '').trim().toLowerCase() as SimulationMode;
        if (VALID_MODES.has(m)) p.setMode(m);
        break;
      }
      case 'speed': {
        const speed = parseSpeedAttr(newValue);
        if (speed !== undefined) p.setPlayOptions({ speed });
        break;
      }
      case 'mirror':
        p.setPlayOptions({ mirror: parseBooleanAttr(newValue) });
        break;
      case 'offset-a': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ offsetA: v });
        break;
      }
      case 'offset-b': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ offsetB: v });
        break;
      }
      case 'judge-preset': {
        const preset = (newValue ?? '').trim().toLowerCase() as JudgePresetName;
        if (VALID_PRESETS.has(preset)) p.setPlayOptions({ judgePreset: preset });
        break;
      }
      case 'field-wall': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ fieldWallLevel: v });
        break;
      }
      case 'field-color': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ fieldColorLevel: v });
        break;
      }
      case 'guide-line': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ guideLineDivision: v });
        break;
      }
      case 'note-thickness': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setNoteThickness(v);
        break;
      }
      case 'judge-pos': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlayOptions({ judgePosIndex: v });
        break;
      }
      case 'playback-rate': {
        const v = parseNumberAttr(newValue);
        if (v !== undefined) p.setPlaybackRate(v);
        break;
      }
      case 'controls':
      case 'touch-deck':
        // Styled reactively via :host([controls]) / :host([touch-deck]); trigger resize
        p.resize();
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Proxied Public Methods
  // ---------------------------------------------------------------------------

  async load(chartSourceOrIR: ChartSourceInput, bgm?: AudioSourceInput | null): Promise<ChartData> {
    if (!this.playerInstance) {
      throw new Error('<muni-player> must be connected to the DOM before calling load().');
    }
    return this.playerInstance.load(chartSourceOrIR, bgm);
  }

  async play(): Promise<void> {
    await this.playerInstance?.play();
  }

  pause(): void {
    this.playerInstance?.pause();
  }

  stop(): void {
    this.playerInstance?.stop();
  }

  seek(ms: number): void {
    this.playerInstance?.seek(ms);
  }

  setMode(mode: SimulationMode, replay?: ReplayData): void {
    this.playerInstance?.setMode(mode, replay);
  }

  setPlayOptions(partial: Partial<PlayOptions>): void {
    this.playerInstance?.setPlayOptions(partial);
  }

  setJudgeRanges(config: Partial<JudgeRangeConfig>): void {
    this.judgeRanges = normalizeJudgeRangeConfig({ ...this.getJudgeRanges(), ...config });
    this.playerInstance?.setJudgeRanges(this.judgeRanges);
  }

  getJudgeRanges(): JudgeRangeConfig {
    return this.playerInstance?.getJudgeRanges() ?? { ...this.judgeRanges };
  }

  setQuality(quality: PlayerQuality): void {
    if (!isPlayerQuality(quality)) return;
    if (this.getAttribute('quality') === quality) this.playerInstance?.setQuality(quality);
    else this.setAttribute('quality', quality);
  }

  getQuality(): PlayerQuality {
    return this.playerInstance?.getQuality() ?? this.quality;
  }

  setPlaybackRate(rate: number): void {
    this.playerInstance?.setPlaybackRate(rate);
  }

  setPitchMode(mode: PitchMode): void {
    this.playerInstance?.setPitchMode(mode);
  }

  setLoopRange(startMs: number | null, endMs: number | null): void {
    this.playerInstance?.setLoopRange(startMs, endMs);
  }

  setStagePalette(id: number): void {
    this.playerInstance?.setStagePalette(id);
  }

  setBestScore(score: number): void {
    this.pendingBestScore = score;
    this.playerInstance?.setBestScore(score);
  }

  setFieldInfoMode(mode: FieldInfoMode): void {
    this.pendingFieldInfo = mode;
    this.playerInstance?.setFieldInfoMode(mode);
  }

  setNoteThickness(thickness: number): void {
    this.playerInstance?.setNoteThickness(thickness);
  }

  setAssetPack(pack: GameAssetPack | null): void {
    this.pendingAssetPack = pack;
    this.playerInstance?.setAssetPack(pack);
  }

  getAssetPack(): GameAssetPack | null {
    return this.playerInstance ? this.playerInstance.getAssetPack() : this.pendingAssetPack;
  }

  setTouchAirOptions(options: Partial<TouchAirOptions>): void {
    this.touchAirOptions = normalizeTouchAirOptions({ ...this.getTouchAirOptions(), ...options });
    this.playerInstance?.setTouchAirOptions(this.touchAirOptions);
  }

  getTouchAirOptions(): TouchAirOptions {
    return this.playerInstance?.getTouchAirOptions() ?? this.touchAirOptions;
  }

  setTouchStrokeOptions(options: TouchStrokeConfig): void {
    this.touchStroke = options;
  }

  getTouchStrokeOptions(): TouchStrokeConfig {
    return this.touchStroke;
  }

  setArcadeHudVisible(visible: boolean): void {
    this.pendingArcadeHudVisible = Boolean(visible);
    this.playerInstance?.setArcadeHudVisible(this.pendingArcadeHudVisible);
  }

  isArcadeHudVisible(): boolean {
    if (this.playerInstance) return this.playerInstance.isArcadeHudVisible();
    if (this.pendingArcadeHudVisible !== undefined) return this.pendingArcadeHudVisible;
    return this.pendingAssetPack !== null;
  }

  setHudSongInfo(info: Partial<ArcadeHudSongInfo>): void {
    this.pendingHudSongInfo = { ...(this.pendingHudSongInfo ?? {}), ...info };
    this.playerInstance?.setHudSongInfo(info);
  }

  setHudPlayerProfile(profile: Partial<ArcadeHudPlayerProfile>): void {
    this.pendingHudPlayerProfile = { ...(this.pendingHudPlayerProfile ?? {}), ...profile };
    this.playerInstance?.setHudPlayerProfile(profile);
  }

  setStageId(stageId: string | null): void {
    this.pendingStageId = stageId;
    this.playerInstance?.setStageId(stageId);
  }

  setStagePack(pack: GameAssetPack, stageId?: string | null): void {
    this.pendingAssetPack = pack;
    this.pendingStageId = stageId ?? null;
    this.playerInstance?.setStagePack(pack, stageId);
  }

  setAspectMode(mode: AspectMode): void {
    if (!VALID_ASPECT_MODES.has(mode)) return;
    this.pendingAspectMode = mode;
    this.playerInstance?.setAspectMode(mode);
  }

  getAspectMode(): AspectMode {
    return this.playerInstance?.getAspectMode() ?? this.pendingAspectMode ?? 'locked-16-9';
  }

  isFullscreen(): boolean {
    if (this.pseudoFullscreen) return true;
    if (typeof document === 'undefined') return false;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    return active === this;
  }

  async enterFullscreen(): Promise<void> {
    if (this.isFullscreen()) return;
    const el = this as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const doc = typeof document !== 'undefined'
      ? (document as Document & { webkitFullscreenEnabled?: boolean })
      : undefined;
    const canNative = Boolean(doc && (doc.fullscreenEnabled || doc.webkitFullscreenEnabled));
    if (canNative && (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function')) {
      try {
        if (typeof el.requestFullscreen === 'function') await el.requestFullscreen();
        else await el.webkitRequestFullscreen!();
        this.syncControlLabels();
        this.playerInstance?.resize();
        return;
      } catch {
        // Fall through to CSS pseudo-fullscreen fallback
      }
    }
    this.pseudoFullscreen = true;
    this.setAttribute('data-fullscreen', 'pseudo');
    this.syncControlLabels();
    this.playerInstance?.resize();
  }

  async exitFullscreen(): Promise<void> {
    if (this.pseudoFullscreen) {
      this.pseudoFullscreen = false;
      this.removeAttribute('data-fullscreen');
      this.syncControlLabels();
      this.playerInstance?.resize();
      return;
    }
    if (typeof document === 'undefined') return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (active === this) {
      try {
        if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
        else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
      } catch {
        // ignore
      }
    }
    this.syncControlLabels();
    this.playerInstance?.resize();
  }

  async toggleFullscreen(): Promise<void> {
    if (this.isFullscreen()) await this.exitFullscreen();
    else await this.enterFullscreen();
  }

  setFieldWallId(wallId: FieldWallId): void {
    this.pendingFieldWallId = wallId;
    this.playerInstance?.setFieldWallId(wallId);
  }

  setLocale(locale: PlayerLocale): void {
    this.currentLocale = locale === 'zh-CN' || locale === 'ja' ? locale : 'en';
    this.playerInstance?.setLocale(this.currentLocale);
    this.syncControlLabels();
  }

  async setSePreset(preset: SePresetId): Promise<void> {
    await this.playerInstance?.setSePreset(preset);
  }

  async loadCustomSePack(pack: CustomSePackSource): Promise<void> {
    await this.playerInstance?.loadCustomSePack(pack);
  }

  async loadSePackManifest(manifestUrl: string): Promise<boolean> {
    if (!this.playerInstance) return false;
    return this.playerInstance.loadSePackManifest(manifestUrl);
  }

  exportReplay(): ReplayData | null {
    return this.playerInstance?.exportReplay() ?? null;
  }

  getSnapshot(): SimulationSnapshot | null {
    return this.playerInstance?.getSnapshot() ?? null;
  }

  setDiagnostics(enabled: boolean): void {
    this.diagnostics = enabled;
    this.playerInstance?.setDiagnostics(enabled);
  }

  getTelemetry(): PlayerTelemetry | null {
    return this.playerInstance?.getTelemetry() ?? null;
  }

  getJudgeHistory(): readonly JudgeHistoryEntry[] {
    return this.playerInstance?.getJudgeHistory() ?? [];
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private readonly onFullscreenChange = (): void => {
    this.syncControlLabels();
    this.playerInstance?.resize();
  };

  private syncControlLabels(isPlaying?: boolean): void {
    const labels = CONTROL_LABELS[this.currentLocale];
    const playing = isPlaying ?? this.playerInstance?.getState() === 'playing';
    this.playPauseBtn.textContent = playing ? labels.pause : labels.play;
    this.stopBtn.textContent = labels.stop;
    const fs = this.isFullscreen();
    this.fullscreenBtn.textContent = fs ? labels.exitFullscreen : labels.fullscreen;
    this.fullscreenBtn.setAttribute('aria-pressed', String(fs));
  }

  private buildInitialOptions(): MuniPlayerOptions {
    const playOptions: Partial<PlayOptions> = {};
    if (this.pendingBestScore !== undefined) playOptions.trackSkipBestScore = this.pendingBestScore;
    const speed = parseSpeedAttr(this.getAttribute('speed'));
    if (speed !== undefined) playOptions.speed = speed;
    if (this.hasAttribute('mirror')) {
      playOptions.mirror = parseBooleanAttr(this.getAttribute('mirror'));
    }
    const offsetA = parseNumberAttr(this.getAttribute('offset-a'));
    if (offsetA !== undefined) playOptions.offsetA = offsetA;
    const offsetB = parseNumberAttr(this.getAttribute('offset-b'));
    if (offsetB !== undefined) playOptions.offsetB = offsetB;
    const preset = (this.getAttribute('judge-preset') ?? '').trim().toLowerCase() as JudgePresetName;
    if (VALID_PRESETS.has(preset)) playOptions.judgePreset = preset;
    const wall = parseNumberAttr(this.getAttribute('field-wall'));
    if (wall !== undefined) playOptions.fieldWallLevel = wall;
    const color = parseNumberAttr(this.getAttribute('field-color'));
    if (color !== undefined) playOptions.fieldColorLevel = color;
    const guide = parseNumberAttr(this.getAttribute('guide-line'));
    if (guide !== undefined) playOptions.guideLineDivision = guide;
    const judgePos = parseNumberAttr(this.getAttribute('judge-pos'));
    if (judgePos !== undefined) playOptions.judgePosIndex = judgePos;

    const modeAttr = (this.getAttribute('mode') ?? '').trim().toLowerCase() as SimulationMode;
    const mode: SimulationMode = VALID_MODES.has(modeAttr) ? modeAttr : 'play';

    const fiAttr = (this.getAttribute('field-info') ?? '').trim().toUpperCase() as FieldInfoMode;
    const fieldInfoMode: FieldInfoMode = this.pendingFieldInfo ?? (VALID_FIELD_INFO.has(fiAttr) ? fiAttr : 'COMBO');

    const noteThickness = parseNumberAttr(this.getAttribute('note-thickness'));
    const playbackRate = parseNumberAttr(this.getAttribute('playback-rate'));
    const aspectAttr = (this.getAttribute('aspect-mode') ?? '').trim().toLowerCase() as AspectMode;
    const aspectMode = this.pendingAspectMode ?? (VALID_ASPECT_MODES.has(aspectAttr) ? aspectAttr : undefined);
    const enableKeyboard = this.hasAttribute('enable-keyboard')
      ? parseBooleanAttr(this.getAttribute('enable-keyboard'))
      : undefined;
    const enableCanvasPointer = this.hasAttribute('enable-canvas-pointer')
      ? parseBooleanAttr(this.getAttribute('enable-canvas-pointer'))
      : undefined;
    const lazyHudSurface = this.hasAttribute('lazy-hud')
      ? parseBooleanAttr(this.getAttribute('lazy-hud'))
      : false;

    return {
      mode,
      aspectMode,
      lazyHudSurface,
      enableKeyboard,
      enableCanvasPointer,
      playOptions,
      fieldInfoMode,
      quality: this.quality,
      noteThickness,
      playbackRate,
      hudCanvas: this.hudCanvasEl,
      snapCanvasToDevicePixels: true,
      fixedFrame: this.hasAttribute('fixed-frame'),
      canvasTouchSurface: this.canvasTouchSurface,
      canvasTouchTestSurface: this.canvasTouchTestSurface,
      touchAirOptions: this.touchAirOptions,
      touchStroke: this.touchStroke,
      assetPack: this.pendingAssetPack,
      arcadeHudVisible: this.pendingArcadeHudVisible,
      hudSongInfo: this.pendingHudSongInfo,
      hudPlayerProfile: this.pendingHudPlayerProfile,
      stageId: this.pendingStageId,
      fieldWallId: this.pendingFieldWallId,
      locale: this.currentLocale,
      renderer: this.customRenderer,
      createRenderer: this.customRendererFactory,
    };
  }

  private async loadFromAttributes(): Promise<void> {
    const src = this.getAttribute('src');
    if (!src || !this.playerInstance) return;
    const audio = this.getAttribute('audio');
    const token = ++this.pendingLoadToken;
    try {
      await this.playerInstance.load(src, audio ?? undefined);
      if (token !== this.pendingLoadToken) return;
    } catch {
      // Error already emitted by MuniPlayer as 'error' -> 'muni-error'
    }
  }

  private wirePlayerEvents(player: MuniPlayer): void {
    const forward = <K extends keyof MuniPlayerEventMap>(name: K): void => {
      const unsub = player.on(name, (detail) => {
        if (name === 'load') {
          const chart = (detail as MuniPlayerEventMap['load']).chart;
          const totalMs = Math.max(
            1000,
            Math.ceil(chart.finalMsec),
            Math.ceil(player.getAudioEngine().getDurationMs()),
          );
          this.scrubInput.max = String(totalMs);
          this.scrubInput.value = '0';
          this.readoutEl.textContent = `0:00 / ${formatMs(totalMs)}`;
        } else if (name === 'play') {
          this.syncControlLabels(true);
        } else if (name === 'stop') {
          this.syncControlLabels(false);
          this.scrubInput.value = '0';
          const totalMs = Number(this.scrubInput.max) || 0;
          this.readoutEl.textContent = `0:00 / ${formatMs(totalMs)}`;
        } else if (name === 'pause' || name === 'ended') {
          this.syncControlLabels(false);
        } else if (name === 'snapshot') {
          const snap = detail as SimulationSnapshot;
          this.scrubInput.value = String(Math.max(0, Math.round(snap.curMs)));
          const totalMs = Number(this.scrubInput.max) || 0;
          this.readoutEl.textContent = `${formatMs(snap.curMs)} / ${formatMs(totalMs)}`;
        }
        this.dispatchMuniEvent(name, detail);
      });
      this.unsubscribers.push(unsub);
    };

    forward('load');
    forward('play');
    forward('pause');
    forward('stop');
    forward('seek');
    forward('ended');
    forward('judge');
    forward('snapshot');
    forward('optionschange');
    forward('touchcontactschange');
    forward('touchstroke');
    forward('modechange');
    forward('contextlost');
    forward('contextrestored');
    forward('error');
  }

  private dispatchMuniEvent<K extends keyof MuniPlayerEventMap>(
    name: K,
    detail: MuniPlayerEventMap[K],
  ): void {
    if (typeof CustomEvent === 'undefined') return;
    this.dispatchEvent(
      new CustomEvent(`muni-${name}`, {
        bubbles: true,
        composed: true,
        detail,
      }),
    );
  }
}

/**
 * Registers the `<muni-player>` custom element idempotently.
 */
export function defineMuniPlayer(tagName = 'muni-player'): boolean {
  if (typeof customElements === 'undefined') return false;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, MuniPlayerElement);
    return true;
  }
  return false;
}
