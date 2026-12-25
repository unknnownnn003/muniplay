import {
  type ChartFormat,
  DEFAULT_PLAY_OPTIONS,
  type FastLateDisplayMode,
  type JudgeDisplayMode,
  type MusicMetadata,
  type PlayOptions,
  type SimulationMode,
  normalizePlayOptions,
} from '@muniplay/core';
import {
  DEFAULT_KEYBOARD_BINDINGS,
  type FieldInfoMode,
  type KeyboardBindingConfig,
  type PitchMode,
  type SePresetId,
} from '@muniplay/player';

export type DrawerTab = 'options' | 'charts' | 'analytics' | 'input';

/**
 * CHUNITHM authentic Judge Detail per-tier display choice (`Judge | All | FastLate | OFF`).
 * Stored alongside PlayOptions so the JCR / JUS / ATK matrix drives `judgeDisplayMode` & `fastLateMode`.
 */
export type JudgeTierDetail = 'ALL' | 'JUDGE' | 'FASTLATE' | 'OFF';

export interface JudgeDetailMatrix {
  readonly jcr: JudgeTierDetail;
  readonly jus: JudgeTierDetail;
  readonly atk: JudgeTierDetail;
}

export interface ActiveChartMetadata {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly artist: string;
  readonly designer: string;
  readonly difficulty: number;
  readonly difficultyLabel: string;
  readonly level: number;
  readonly bpmDisplay: string;
  readonly format: ChartFormat;
  readonly isDemo: boolean;
  readonly demoId?: 'prism-calibration' | 'parallax-paradox' | 'hyperion-120';
  readonly musicXml?: MusicMetadata;
}

export interface StudioState {
  readonly playOptions: PlayOptions;
  readonly judgeDetail: JudgeDetailMatrix;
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
  readonly keyboardBindings: KeyboardBindingConfig;
  readonly brokenithmUrl: string;
  readonly activeDrawerTab: DrawerTab | null;
  readonly theaterMode: boolean;
  readonly loopStartMs: number | null;
  readonly loopEndMs: number | null;
  readonly activeChart: ActiveChartMetadata;
}

interface PersistedPreferences {
  playOptions?: Partial<PlayOptions>;
  judgeDetail?: Partial<JudgeDetailMatrix>;
  stagePalette?: number;
  fieldInfoMode?: FieldInfoMode;
  noteThicknessStep?: number;
  bgmVolume?: number;
  masterSeVolume?: number;
  sePreset?: SePresetId;
  touchDeckVisible?: boolean;
  keyboardBindings?: KeyboardBindingConfig;
  brokenithmUrl?: string;
}

const STORAGE_KEY = 'muniplay.studio.prefs.v1';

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
  'FAST_LATE',
]);

const VALID_SE_PRESETS = new Set<SePresetId>(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);

export function noteThicknessStepToMultiplier(step: number): number {
  const clamped = Math.max(-10, Math.min(10, Math.round(step)));
  return Math.round((1.0 + clamped * 0.05) * 100) / 100;
}

/**
 * Translates the authentic CHUNITHM JCR/JUS/ATK Judge Detail matrix into
 * `@muniplay/core` `judgeDisplayMode` + `fastLateMode`.
 * Note: JHV unconditionally suppresses FAST/LATE in the renderer & engine.
 */
export function resolveJudgeDetailToPlayOptions(
  matrix: JudgeDetailMatrix,
): Pick<PlayOptions, 'judgeDisplayMode' | 'fastLateMode'> {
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
  } else if (matrix.jcr === 'OFF' && (matrix.jus !== 'OFF' || matrix.atk !== 'OFF')) {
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

  return { judgeDisplayMode, fastLateMode };
}

function cloneBindings(src: KeyboardBindingConfig): KeyboardBindingConfig {
  const lanes: KeyboardBindingConfig['lanes'] = {};
  for (const [k, v] of Object.entries(src.lanes)) {
    lanes[k] = { lanes: [...v.lanes], row: v.row };
  }
  return {
    lanes,
    air: { ...src.air },
  };
}

function loadPersisted(): PersistedPreferences {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedPreferences;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePersisted(state: StudioState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: PersistedPreferences = {
      playOptions: state.playOptions,
      judgeDetail: state.judgeDetail,
      stagePalette: state.stagePalette,
      fieldInfoMode: state.fieldInfoMode,
      noteThicknessStep: state.noteThicknessStep,
      bgmVolume: state.bgmVolume,
      masterSeVolume: state.masterSeVolume,
      sePreset: state.sePreset,
      touchDeckVisible: state.touchDeckVisible,
      keyboardBindings: state.keyboardBindings,
      brokenithmUrl: state.brokenithmUrl,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage quota or private browsing mode
  }
}

type StoreListener = (state: StudioState, prev: StudioState) => void;

export class StudioStore {
  private state: StudioState;
  private readonly listeners = new Set<StoreListener>();

  constructor() {
    const saved = loadPersisted();
    const judgeDetail: JudgeDetailMatrix = {
      jcr: saved.judgeDetail?.jcr ?? 'ALL',
      jus: saved.judgeDetail?.jus ?? 'ALL',
      atk: saved.judgeDetail?.atk ?? 'ALL',
    };

    const playOptions = normalizePlayOptions({
      ...DEFAULT_PLAY_OPTIONS,
      ...(saved.playOptions ?? {}),
    });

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

    this.state = {
      playOptions,
      judgeDetail,
      mode: 'autoplay',
      stagePalette,
      fieldInfoMode,
      noteThicknessStep,
      bgmVolume:
        typeof saved.bgmVolume === 'number' ? Math.max(0, Math.min(1, saved.bgmVolume)) : 0.85,
      masterSeVolume:
        typeof saved.masterSeVolume === 'number'
          ? Math.max(0, Math.min(1, saved.masterSeVolume))
          : 0.9,
      sePreset,
      playbackRate: 1.0,
      pitchMode: 'varispeed',
      touchDeckVisible: saved.touchDeckVisible ?? true,
      keyboardBindings,
      brokenithmUrl: saved.brokenithmUrl || 'ws://localhost:1606',
      activeDrawerTab: null,
      theaterMode: false,
      loopStartMs: null,
      loopEndMs: null,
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
    this.commit({ ...this.state, playOptions }, true);
  }

  setJudgeDetail(partial: Partial<JudgeDetailMatrix>): void {
    const judgeDetail: JudgeDetailMatrix = { ...this.state.judgeDetail, ...partial };
    const mapped = resolveJudgeDetailToPlayOptions(judgeDetail);
    const playOptions = normalizePlayOptions({ ...this.state.playOptions, ...mapped });
    this.commit({ ...this.state, judgeDetail, playOptions }, true);
  }

  resetPlayOptions(): void {
    const judgeDetail: JudgeDetailMatrix = { jcr: 'ALL', jus: 'ALL', atk: 'ALL' };
    this.commit(
      {
        ...this.state,
        playOptions: normalizePlayOptions(DEFAULT_PLAY_OPTIONS),
        judgeDetail,
        stagePalette: 0,
        fieldInfoMode: 'COMBO',
        noteThicknessStep: 0,
        bgmVolume: 0.85,
        masterSeVolume: 0.9,
        sePreset: 'A',
      },
      true,
    );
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
    this.commit({ ...this.state, activeChart, loopStartMs: null, loopEndMs: null }, false);
  }
}
