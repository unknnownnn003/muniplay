import {
  type ChartFormat,
  DEFAULT_PLAY_OPTIONS,
  type FastLateDisplayMode,
  type JudgeDisplayMode,
  type JudgeDetailMatrix,
  type MusicMetadata,
  type PlayOptions,
  type SimulationMode,
  normalizePlayOptions,
} from '@muniplay/core';
import {
  DEFAULT_KEYBOARD_BINDINGS,
  DEFAULT_JUDGE_RANGE_CONFIG,
  DEFAULT_TOUCH_AIR_OPTIONS,
  DEFAULT_TOUCH_JUDGEMENT,
  type TouchJudgementOptions,
  normalizeTouchAirOptions,
  normalizeJudgeRangeConfig,
  type JudgeRangeConfig,
  type TouchAirOptions,
  type FieldInfoMode,
  type KeyboardBindingConfig,
  type PitchMode,
  type PlayerQuality,
  isPlayerQuality,
  type SePresetId,
} from '@muniplay/player';
import { DEFAULT_PLAYER_NAME, normalizePlayerName, type ArcadeHudFrameTheme, type FieldWallId } from '@muniplay/renderer';
import type { OverviewNoteSkin } from '@muniplay/overview';
import type { StudioLocale } from './i18n/index.js';

export type DrawerTab = 'options' | 'charts' | 'analytics' | 'input';
export type StudioQuality = PlayerQuality | 'minimal';
export { DEFAULT_TOUCH_JUDGEMENT, type TouchJudgementOptions, type TouchJudgementScheme } from '@muniplay/player';

function normalizeTouchJudgement(options?: Partial<TouchJudgementOptions>): TouchJudgementOptions {
  const coverage = options?.coverageMm;
  const travel = options?.minTravelMm;
  const scale = options?.cssPxPerMm;
  return {
    scheme: options?.scheme === 'classic' || options?.scheme === 'stroke' ? options.scheme : DEFAULT_TOUCH_JUDGEMENT.scheme,
    coverageMm: typeof coverage === 'number' && Number.isFinite(coverage)
      ? Math.max(0, Math.min(4, Math.round(coverage * 2) / 2)) : undefined,
    minTravelMm: typeof travel === 'number' && Number.isFinite(travel)
      ? Math.max(2, Math.min(6, Math.round(travel * 2) / 2)) : DEFAULT_TOUCH_JUDGEMENT.minTravelMm,
    cssPxPerMm: typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : undefined,
  };
}

export type { JudgeTierDetail, JudgeDetailMatrix } from '@muniplay/core';

export interface ActiveChartMetadata {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly artist: string;
  readonly designer: string;
  readonly difficulty: number;
  readonly difficultyLabel: string;
  readonly level: number;
  readonly levelDecimal?: number;
  readonly levelDisplay?: string;
  readonly bpmDisplay: string;
  readonly format: ChartFormat;
  readonly isDemo: boolean;
  readonly demoId?: 'prism-calibration' | 'parallax-paradox' | 'hyperion-120';
  readonly isOfficial?: boolean;
  readonly musicId?: string;
  readonly officialDiffId?: number;
  readonly stageId?: string;
  readonly stageName?: string;
  readonly jacketUrl?: string | null;
  readonly musicXml?: MusicMetadata;
}

export interface StudioState {
  readonly locale: StudioLocale;
  readonly overviewNoteSkin: OverviewNoteSkin;
  readonly overviewShowHeaven: boolean;
  readonly overviewShowAir: boolean;
  readonly quality: StudioQuality;
  readonly debugOverlay: boolean;
  readonly arcadeHudVisible: boolean;
  readonly arcadeHudWingVisible: boolean;
  readonly stageIdOverride: string | 'auto';
  readonly fieldWallTheme: FieldWallId;
  readonly hudFrameTheme: ArcadeHudFrameTheme;
  readonly playOptions: PlayOptions;
  readonly judgeDetail: JudgeDetailMatrix;
  readonly judgeRanges: JudgeRangeConfig;
  readonly mode: SimulationMode;
  readonly stagePalette: number;
  readonly fieldInfoMode: FieldInfoMode;
  readonly noteThicknessStep: number; // -10 .. +10 -> 0.50x .. 1.50x
  readonly bgmVolume: number; // 0 .. 1
  readonly masterSeVolume: number; // 0 .. 1
  readonly sePreset: SePresetId;
  readonly playbackRate: number; // 0.25 .. 2.00
  readonly pitchMode: PitchMode;
  readonly touchDeckVisible: boolean;
  readonly touchAirOptions: TouchAirOptions;
  readonly touchJudgement: TouchJudgementOptions;
  readonly keyboardBindings: KeyboardBindingConfig;
  readonly brokenithmUrl: string;
  readonly activeDrawerTab: DrawerTab | null;
  readonly theaterMode: boolean;
  readonly loopStartMs: number | null;
  readonly loopEndMs: number | null;
  readonly activeChart: ActiveChartMetadata;
  /** Character skill id from `skills.json` (`'000000'` = no skill) and grade (1..maxLv). */
  readonly skillId: string;
  readonly skillGrade: number;
  /** Selected character (`catalog/characters.json` id) and optional art variation (ddsImage id). */
  readonly characterId: string;
  readonly characterImageId: string | null;
  /** Chuni Penguin costume selections: avatar accessory category (1..7) -> accessory id. */
  readonly avatarSelections: Readonly<Record<number, string>>;
  readonly playerName: string;
  readonly nameplateId: string;
  readonly titleId: string;
  readonly systemVoiceId: string;
}

interface PersistedPreferences {
  locale?: StudioLocale;
  overviewNoteSkin?: OverviewNoteSkin;
  overviewShowHeaven?: boolean;
  overviewShowAir?: boolean;
  quality?: StudioQuality;
  debugOverlay?: boolean;
  arcadeHudVisible?: boolean;
  arcadeHudWingVisible?: boolean;
  stageIdOverride?: string | 'auto';
  fieldWallTheme?: FieldWallId;
  hudFrameTheme?: ArcadeHudFrameTheme;
  playOptions?: Partial<PlayOptions>;
  judgeDetail?: Partial<JudgeDetailMatrix>;
  judgeRanges?: Partial<JudgeRangeConfig>;
  judgeRangeStyle?: 2;
  stagePalette?: number;
  fieldInfoMode?: FieldInfoMode;
  noteThicknessStep?: number;
  bgmVolume?: number;
  masterSeVolume?: number;
  sePreset?: SePresetId;
  touchDeckVisible?: boolean;
  touchDeckChoice?: boolean;
  touchAirOptions?: Partial<TouchAirOptions>;
  touchJudgement?: Partial<TouchJudgementOptions>;
  keyboardBindings?: KeyboardBindingConfig;
  brokenithmUrl?: string;
  skillId?: string;
  skillGrade?: number;
  characterId?: string;
  characterImageId?: string | null;
  avatarSelections?: Record<number, string>;
  playerName?: string;
  nameplateId?: string;
  titleId?: string;
  systemVoiceId?: string;
}

const STORAGE_KEY = 'muniplay.studio.prefs.v1';

const VALID_LOCALES = new Set<StudioLocale>(['zh-CN', 'en']);
const LAST_CHART_KEY = 'muniplay.studio.last-chart.v1';

export function lastStudioChart(): string | null {
  try {
    return window.localStorage.getItem(LAST_CHART_KEY);
  } catch {
    return null;
  }
}

function rememberStudioChart(chart: ActiveChartMetadata): void {
  try {
    if (chart.demoId || chart.musicId) window.localStorage.setItem(LAST_CHART_KEY, chart.id);
  } catch {
    // Storage can be disabled.
  }
}
const VALID_FIELD_WALL_THEMES = new Set<FieldWallId>(['0001', '0002', '0003']);
const VALID_HUD_FRAME_THEMES = new Set<ArcadeHudFrameTheme>(['mate', 'verse', 'sun']);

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

const VALID_SE_PRESETS = new Set<SePresetId>(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);

export function noteThicknessStepToMultiplier(step: number): number {
  const clamped = Math.max(-10, Math.min(10, Math.round(step)));
  return Math.round((1.0 + clamped * 0.05) * 100) / 100;
}

/**
 * Preserve the matrix and project it onto the legacy filters for older clients.
 * Note: JHV unconditionally suppresses FAST/LATE in the renderer & engine.
 */
export function resolveJudgeDetailToPlayOptions(
  matrix: JudgeDetailMatrix,
): Pick<PlayOptions, 'judgeDetail' | 'judgeDisplayMode' | 'fastLateMode'> {
  const anyJudge =
    matrix.jcr === 'ALL' ||
    matrix.jcr === 'JUDGE' ||
    matrix.jus === 'ALL' ||
    matrix.jus === 'JUDGE' ||
    matrix.atk === 'ALL' ||
    matrix.atk === 'JUDGE';

  let judgeDisplayMode: JudgeDisplayMode = 'ALL';
  if (!anyJudge && matrix.jcr === 'OFF' && matrix.jus === 'OFF' && matrix.atk === 'OFF') {
    judgeDisplayMode = 'OFF';
  } else if (matrix.jcr === 'OFF' || matrix.jcr === 'FASTLATE') {
    // Critical options 2 and 3 hide the main label. JHV has no timing side (0xc406bf).
    judgeDisplayMode = 'ERROR_ONLY';
  } else {
    judgeDisplayMode = 'ALL';
  }

  let fastLateMode: FastLateDisplayMode = 'OFF';
  if (matrix.jcr === 'ALL' || matrix.jcr === 'FASTLATE') {
    fastLateMode = 'ALL';
  } else if (matrix.jus === 'ALL' || matrix.jus === 'FASTLATE') {
    fastLateMode = 'JUSTICE_BELOW';
  } else if (matrix.atk === 'ALL' || matrix.atk === 'FASTLATE') {
    fastLateMode = 'ATTACK_BELOW';
  }

  return { judgeDetail: matrix, judgeDisplayMode, fastLateMode };
}

function cloneBindings(src: KeyboardBindingConfig): KeyboardBindingConfig {
  const lanes: KeyboardBindingConfig['lanes'] = {};
  for (const [k, v] of Object.entries(src.lanes)) {
    if (k !== 'Tab' && k !== 'Escape') lanes[k] = { lanes: [...v.lanes], row: v.row };
  }
  const air = { ...src.air };
  delete air.Tab;
  delete air.Escape;
  return { lanes, air };
}

function loadPersisted(): PersistedPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedPreferences;
    // A record belongs to a chart, never to global preferences.
    if (parsed?.playOptions) delete parsed.playOptions.trackSkipBestScore;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePersisted(state: StudioState): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: PersistedPreferences = {
      locale: state.locale,
      overviewNoteSkin: state.overviewNoteSkin,
      overviewShowHeaven: state.overviewShowHeaven,
      overviewShowAir: state.overviewShowAir,
      quality: state.quality,
      debugOverlay: state.debugOverlay,
      arcadeHudVisible: state.arcadeHudVisible,
      arcadeHudWingVisible: state.arcadeHudWingVisible,
      stageIdOverride: state.stageIdOverride,
      fieldWallTheme: state.fieldWallTheme,
      hudFrameTheme: state.hudFrameTheme,
      playOptions: state.playOptions,
      judgeDetail: state.playOptions.judgeDetail,
      judgeRanges: state.judgeRanges,
      judgeRangeStyle: 2,
      stagePalette: state.stagePalette,
      fieldInfoMode: state.fieldInfoMode,
      noteThicknessStep: state.noteThicknessStep,
      bgmVolume: state.bgmVolume,
      masterSeVolume: state.masterSeVolume,
      sePreset: state.sePreset,
      touchDeckChoice: state.touchDeckVisible,
      touchAirOptions: state.touchAirOptions,
      touchJudgement: state.touchJudgement,
      keyboardBindings: state.keyboardBindings,
      brokenithmUrl: state.brokenithmUrl,
      skillId: state.skillId,
      skillGrade: state.skillGrade,
      characterId: state.characterId,
      characterImageId: state.characterImageId,
      avatarSelections: { ...state.avatarSelections },
      playerName: state.playerName,
      nameplateId: state.nameplateId,
      titleId: state.titleId,
      systemVoiceId: state.systemVoiceId,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload, (key, value) =>
      key === 'trackSkipBestScore' ? undefined : value));
  } catch {
    // Storage quota or private browsing mode
  }
}

/** The arcade shows the grade alone unless the player asks for FAST / LATE. */
const ARCADE_JUDGE_DETAIL: JudgeDetailMatrix = { jcr: 'JUDGE', jus: 'JUDGE', atk: 'JUDGE' };

type StoreListener = (state: StudioState, prev: StudioState) => void;

export class StudioStore {
  private state: StudioState;
  private readonly listeners = new Set<StoreListener>();

  constructor(defaultTouchDeckVisible = true, browserLanguage = 'zh-CN') {
    const saved = loadPersisted();
    const detail = saved.judgeDetail ?? saved.playOptions?.judgeDetail;
    const defaults: JudgeDetailMatrix = { jcr: 'ALL', jus: 'ALL', atk: 'ALL' };

    const playOptions = normalizePlayOptions({
      ...DEFAULT_PLAY_OPTIONS,
      ...(saved.playOptions ?? {}),
      // v1 saved the full matrix separately from its lossy global projection.
      judgeDetail: detail ? { ...defaults, ...detail } : saved.playOptions ? undefined : ARCADE_JUDGE_DETAIL,
    });
    const judgeDetail = playOptions.judgeDetail ?? defaults;

    const stagePalette =
      typeof saved.stagePalette === 'number' && Number.isFinite(saved.stagePalette)
        ? Math.max(0, Math.min(9, Math.round(saved.stagePalette)))
        : 0;

    const fieldInfoMode: FieldInfoMode =
      saved.fieldInfoMode && VALID_FIELD_INFO.has(saved.fieldInfoMode)
        ? saved.fieldInfoMode
        : 'COMBO';

    const noteThicknessStep =
      typeof saved.noteThicknessStep === 'number' && Number.isFinite(saved.noteThicknessStep)
        ? Math.max(-10, Math.min(10, Math.round(saved.noteThicknessStep)))
        : 0;

    const sePreset: SePresetId =
      saved.sePreset && VALID_SE_PRESETS.has(saved.sePreset) ? saved.sePreset : 'A';

    const keyboardBindings =
      saved.keyboardBindings?.lanes && saved.keyboardBindings?.air
        ? cloneBindings(saved.keyboardBindings)
        : cloneBindings(DEFAULT_KEYBOARD_BINDINGS);

    const locale: StudioLocale = saved.locale && VALID_LOCALES.has(saved.locale)
      ? saved.locale : /^zh(?:-|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';

    const fieldWallTheme: FieldWallId =
      saved.fieldWallTheme && VALID_FIELD_WALL_THEMES.has(saved.fieldWallTheme)
        ? saved.fieldWallTheme
        : '0001';

    const hudFrameTheme: ArcadeHudFrameTheme =
      saved.hudFrameTheme && VALID_HUD_FRAME_THEMES.has(saved.hudFrameTheme)
        ? saved.hudFrameTheme
        : 'mate';

    const stageIdOverride: string | 'auto' =
      typeof saved.stageIdOverride === 'string' && saved.stageIdOverride.length > 0
        ? saved.stageIdOverride
        : 'auto';

    this.state = {
      locale,
      overviewNoteSkin: saved.overviewNoteSkin === 'official' ? 'official' : 'flat',
      overviewShowHeaven: saved.overviewShowHeaven === true,
      overviewShowAir: saved.overviewShowAir === true,
      quality: saved.quality === 'minimal' || isPlayerQuality(saved.quality) ? saved.quality : 'auto',
      debugOverlay: saved.debugOverlay === true,
      arcadeHudVisible: saved.arcadeHudVisible ?? true,
      arcadeHudWingVisible: saved.arcadeHudWingVisible ?? true,
      stageIdOverride,
      fieldWallTheme,
      hudFrameTheme,
      playOptions,
      judgeDetail,
      // Opacity saved for the earlier translucent bands would turn the solid columns muddy.
      judgeRanges: normalizeJudgeRangeConfig(saved.judgeRangeStyle === 2 ? saved.judgeRanges
        : { ...saved.judgeRanges, opacity: undefined }),
      mode: 'autoplay',
      stagePalette,
      fieldInfoMode,
      noteThicknessStep,
      bgmVolume:
        typeof saved.bgmVolume === 'number' ? Math.max(0, Math.min(1, saved.bgmVolume)) : 0.85,
      masterSeVolume:
        typeof saved.masterSeVolume === 'number'
          ? Math.max(0, Math.min(1, saved.masterSeVolume))
          : 0.85,
      sePreset,
      playbackRate: 1.0,
      pitchMode: 'varispeed',
      // Versions up to 0.1.2 saved the old default on touch devices along with every other setting.
      touchDeckVisible: saved.touchDeckChoice ?? (defaultTouchDeckVisible ? saved.touchDeckVisible ?? true : false),
      touchAirOptions: normalizeTouchAirOptions(saved.touchAirOptions),
      touchJudgement: normalizeTouchJudgement(saved.touchJudgement),
      keyboardBindings,
      brokenithmUrl: saved.brokenithmUrl || 'ws://localhost:1606',
      activeDrawerTab: null,
      theaterMode: false,
      loopStartMs: null,
      loopEndMs: null,
      skillId: typeof saved.skillId === 'string' && saved.skillId ? saved.skillId : '000000',
      skillGrade:
        typeof saved.skillGrade === 'number' && Number.isFinite(saved.skillGrade)
          ? Math.max(1, Math.min(500, Math.floor(saved.skillGrade)))
          : 1,
      characterId:
        typeof saved.characterId === 'string' && saved.characterId ? saved.characterId : '000000',
      characterImageId: typeof saved.characterImageId === 'string' ? saved.characterImageId : null,
      avatarSelections:
        saved.avatarSelections && typeof saved.avatarSelections === 'object'
          ? Object.fromEntries(
              Object.entries(saved.avatarSelections).filter(
                ([k, v]) => /^[1-7]$/.test(k) && typeof v === 'string' && v.length > 0,
              ),
            )
          : {},
      playerName: normalizePlayerName(saved.playerName),
      nameplateId:
        typeof saved.nameplateId === 'string' && saved.nameplateId
          ? saved.nameplateId
          : '00000001',
      titleId: typeof saved.titleId === 'string' && saved.titleId ? saved.titleId : '000000',
      systemVoiceId:
        typeof saved.systemVoiceId === 'string' && saved.systemVoiceId ? saved.systemVoiceId : '0001',
      activeChart: {
        id: 'prism-calibration',
        title: 'Prism Calibration',
        subtitle: 'Full Note-Type & Format Parity Suite',
        artist: 'MuniPlay Sound Lab',
        designer: 'MuniPlay Sound Lab',
        difficulty: 2,
        difficultyLabel: 'EXPERT',
        level: 12.5,
        bpmDisplay: '140',
        format: 'c2s',
        isDemo: true,
        demoId: 'prism-calibration',
      },
    };
  }

  getState(): StudioState {
    return this.state;
  }

  subscribe(fn: StoreListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private commit(next: StudioState, persist = false): void {
    const prev = this.state;
    this.state = next;
    if (persist) {
      savePersisted(next);
    }
    for (const fn of this.listeners) {
      fn(next, prev);
    }
  }

  setPlayOptions(partial: Partial<PlayOptions>): void {
    const playOptions = normalizePlayOptions({ ...this.state.playOptions, ...partial });
    this.commit({ ...this.state, playOptions, judgeDetail: playOptions.judgeDetail ?? this.state.judgeDetail }, true);
  }

  setJudgeDetail(partial: Partial<JudgeDetailMatrix>): void {
    const judgeDetail: JudgeDetailMatrix = { ...this.state.judgeDetail, ...partial };
    const mapped = resolveJudgeDetailToPlayOptions(judgeDetail);
    const playOptions = normalizePlayOptions({ ...this.state.playOptions, ...mapped });
    this.commit({ ...this.state, judgeDetail, playOptions }, true);
  }

  setJudgeRanges(partial: Partial<JudgeRangeConfig>): void {
    const judgeRanges = normalizeJudgeRangeConfig({ ...this.state.judgeRanges, ...partial });
    this.commit({ ...this.state, judgeRanges }, true);
  }

  resetPlayOptions({ preserveInput = false } = {}): void {
    const judgeDetail = ARCADE_JUDGE_DETAIL;
    this.commit(
      {
        ...this.state,
        quality: 'auto',
        debugOverlay: false,
        arcadeHudVisible: true,
        arcadeHudWingVisible: true,
        stageIdOverride: 'auto',
        fieldWallTheme: '0001',
        hudFrameTheme: 'mate',
        playOptions: normalizePlayOptions({
          ...DEFAULT_PLAY_OPTIONS,
          ...resolveJudgeDetailToPlayOptions(judgeDetail),
          inputRateHz: preserveInput ? this.state.playOptions.inputRateHz : DEFAULT_PLAY_OPTIONS.inputRateHz,
        }),
        judgeDetail,
        judgeRanges: DEFAULT_JUDGE_RANGE_CONFIG,
        stagePalette: 0,
        fieldInfoMode: 'COMBO',
        noteThicknessStep: 0,
        bgmVolume: 0.85,
        masterSeVolume: 0.85,
        sePreset: 'A',
        touchAirOptions: preserveInput ? this.state.touchAirOptions : DEFAULT_TOUCH_AIR_OPTIONS,
        touchJudgement: { ...DEFAULT_TOUCH_JUDGEMENT, cssPxPerMm: this.state.touchJudgement.cssPxPerMm },
        skillId: '000000',
        skillGrade: 1,
        characterId: '000000',
        characterImageId: null,
        avatarSelections: {},
        playerName: DEFAULT_PLAYER_NAME,
        nameplateId: '00000001',
        titleId: '000000',
        systemVoiceId: '0001',
      },
      true,
    );
  }

  setQuality(quality: StudioQuality): void {
    if (quality === this.state.quality || (quality !== 'minimal' && !isPlayerQuality(quality))) return;
    this.commit({ ...this.state, quality }, true);
  }

  setDebugOverlay(debugOverlay: boolean): void {
    if (debugOverlay === this.state.debugOverlay) return;
    this.commit({ ...this.state, debugOverlay }, true);
  }

  setLocale(locale: StudioLocale): void {
    if (locale === this.state.locale || !VALID_LOCALES.has(locale)) return;
    this.commit({ ...this.state, locale }, true);
  }

  setOverviewNoteSkin(overviewNoteSkin: OverviewNoteSkin): void {
    if (overviewNoteSkin === this.state.overviewNoteSkin) return;
    this.commit({ ...this.state, overviewNoteSkin }, true);
  }

  setOverviewShowHeaven(overviewShowHeaven: boolean): void {
    if (overviewShowHeaven === this.state.overviewShowHeaven) return;
    this.commit({ ...this.state, overviewShowHeaven }, true);
  }

  setOverviewShowAir(overviewShowAir: boolean): void {
    if (overviewShowAir === this.state.overviewShowAir) return;
    this.commit({ ...this.state, overviewShowAir }, true);
  }

  setArcadeHudVisible(arcadeHudVisible: boolean): void {
    this.commit({ ...this.state, arcadeHudVisible }, true);
  }

  setArcadeHudWingVisible(arcadeHudWingVisible: boolean): void {
    this.commit({ ...this.state, arcadeHudWingVisible }, true);
  }

  setStageIdOverride(stageIdOverride: string | 'auto'): void {
    this.commit({ ...this.state, stageIdOverride }, true);
  }

  setFieldWallTheme(fieldWallTheme: FieldWallId): void {
    if (!VALID_FIELD_WALL_THEMES.has(fieldWallTheme)) return;
    this.commit({ ...this.state, fieldWallTheme }, true);
  }

  setHudFrameTheme(hudFrameTheme: ArcadeHudFrameTheme): void {
    if (!VALID_HUD_FRAME_THEMES.has(hudFrameTheme)) return;
    this.commit({ ...this.state, hudFrameTheme }, true);
  }

  setMode(mode: SimulationMode): void {
    if (mode === this.state.mode) return;
    this.commit({ ...this.state, mode }, false);
  }

  setStagePalette(stagePalette: number): void {
    const clamped = Math.max(0, Math.min(9, Math.round(stagePalette)));
    this.commit({ ...this.state, stagePalette: clamped }, true);
  }

  setFieldInfoMode(fieldInfoMode: FieldInfoMode): void {
    this.commit({ ...this.state, fieldInfoMode }, true);
  }

  setNoteThicknessStep(step: number): void {
    const clamped = Math.max(-10, Math.min(10, Math.round(step)));
    this.commit({ ...this.state, noteThicknessStep: clamped }, true);
  }

  setBgmVolume(bgmVolume: number): void {
    this.commit({ ...this.state, bgmVolume: Math.max(0, Math.min(1, bgmVolume)) }, true);
  }

  setMasterSeVolume(masterSeVolume: number): void {
    this.commit({ ...this.state, masterSeVolume: Math.max(0, Math.min(1, masterSeVolume)) }, true);
  }

  setSePreset(sePreset: SePresetId): void {
    this.commit({ ...this.state, sePreset }, true);
  }

  setPlaybackRate(playbackRate: number): void {
    const clamped = Math.max(0.25, Math.min(2.0, Math.round(playbackRate * 100) / 100));
    this.commit({ ...this.state, playbackRate: clamped }, false);
  }

  setPitchMode(pitchMode: PitchMode): void {
    this.commit({ ...this.state, pitchMode }, false);
  }

  setTouchAirOptions(options: Partial<TouchAirOptions>): void {
    const touchAirOptions = normalizeTouchAirOptions({ ...this.state.touchAirOptions, ...options });
    this.commit({ ...this.state, touchAirOptions }, true);
  }

  setTouchJudgement(options: Partial<TouchJudgementOptions>): void {
    const prev = this.state.touchJudgement;
    const touchJudgement = normalizeTouchJudgement({ ...prev, ...options });
    if (touchJudgement.scheme === prev.scheme && touchJudgement.coverageMm === prev.coverageMm &&
        touchJudgement.minTravelMm === prev.minTravelMm && touchJudgement.cssPxPerMm === prev.cssPxPerMm) return;
    this.commit({ ...this.state, touchJudgement }, true);
  }

  setTouchDeckVisible(touchDeckVisible: boolean): void {
    this.commit({ ...this.state, touchDeckVisible }, true);
  }

  setKeyboardBindings(keyboardBindings: KeyboardBindingConfig): void {
    this.commit({ ...this.state, keyboardBindings: cloneBindings(keyboardBindings) }, true);
  }

  resetKeyboardBindings(): void {
    this.commit(
      { ...this.state, keyboardBindings: cloneBindings(DEFAULT_KEYBOARD_BINDINGS) },
      true,
    );
  }

  setBrokenithmUrl(brokenithmUrl: string): void {
    this.commit({ ...this.state, brokenithmUrl }, true);
  }

  setDrawerTab(tab: DrawerTab | null): void {
    if (tab === this.state.activeDrawerTab) return;
    this.commit({ ...this.state, activeDrawerTab: tab }, false);
  }

  toggleDrawerTab(tab: DrawerTab): void {
    const next = this.state.activeDrawerTab === tab ? null : tab;
    this.commit({ ...this.state, activeDrawerTab: next }, false);
  }

  setTheaterMode(theaterMode: boolean): void {
    if (theaterMode === this.state.theaterMode) return;
    this.commit(
      {
        ...this.state,
        theaterMode,
        activeDrawerTab: theaterMode ? null : this.state.activeDrawerTab,
      },
      false,
    );
  }

  setLoopRange(loopStartMs: number | null, loopEndMs: number | null): void {
    this.commit({ ...this.state, loopStartMs, loopEndMs }, false);
  }

  setActiveChart(activeChart: ActiveChartMetadata): void {
    rememberStudioChart(activeChart);
    this.commit({ ...this.state, activeChart, loopStartMs: null, loopEndMs: null }, false);
  }

  setSkill(skillId: string, skillGrade = this.state.skillGrade): void {
    const grade = Math.max(1, Math.min(500, Math.floor(Number.isFinite(skillGrade) ? skillGrade : 1)));
    this.commit({ ...this.state, skillId, skillGrade: grade }, true);
  }

  setSkillGrade(skillGrade: number): void {
    const grade = Math.max(1, Math.min(500, Math.floor(Number.isFinite(skillGrade) ? skillGrade : 1)));
    this.commit({ ...this.state, skillGrade: grade }, true);
  }

  setCharacter(characterId: string, characterImageId: string | null = null): void {
    this.commit({ ...this.state, characterId, characterImageId }, true);
  }

  setAvatarPart(category: number, accessoryId: string | null): void {
    const next = { ...this.state.avatarSelections };
    if (accessoryId) next[category] = accessoryId;
    else delete next[category];
    this.commit({ ...this.state, avatarSelections: next }, true);
  }

  setPlayerName(value: string): void {
    this.commit({ ...this.state, playerName: normalizePlayerName(value) }, true);
  }

  setNameplateId(nameplateId: string): void {
    this.commit({ ...this.state, nameplateId }, true);
  }

  setTitleId(titleId: string): void {
    this.commit({ ...this.state, titleId }, true);
  }

  setSystemVoiceId(systemVoiceId: string): void {
    this.commit({ ...this.state, systemVoiceId }, true);
  }
}
