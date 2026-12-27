import {
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  GUIDE_LINE_DIVISIONS,
  JUDGE_POS_Z_OFFSETS,
  type JudgePresetName,
  JUDGE_TIMING_PRESETS,
  TAP_VOLUME_GAIN,
  SE_VOLUME_GAIN,
  resolveSpeedValue,
} from './constants.js';

export type SpeedOption = number | 'SONIC';

export type JudgeAppendSeMode = 'SKILL' | 'OFF' | 'MISS' | 'ATTACK' | 'JUSTICE' | 'ALL';

export type TrackSkipMode =
  | 'OFF'
  | 'BEST'
  | 'BORDER'
  | 'S'
  | 'S+'
  | 'SS'
  | 'SS+'
  | 'SSS'
  | 'SSS+'
  | 'FC'
  | 'AJ'
  | 'AJC';

export type SusAirDownDirMode = 'auto' | 'standard' | 'seaurchin';

export type JudgeDisplayMode = 'ALL' | 'NO_JHV' | 'ERROR_ONLY' | 'OFF';

export type FastLateDisplayMode = 'OFF' | 'ALL' | 'JUSTICE_BELOW' | 'ATTACK_BELOW';

export type JudgeTierDetail = 'JUDGE' | 'ALL' | 'FASTLATE' | 'OFF';

export interface JudgeDetailMatrix {
  readonly jcr: JudgeTierDetail;
  readonly jus: JudgeTierDetail;
  readonly atk: JudgeTierDetail;
}

function isTier(value: unknown): value is JudgeTierDetail {
  return value === 'JUDGE' || value === 'ALL' || value === 'FASTLATE' || value === 'OFF';
}

function normalizeJudgeDetail(value?: JudgeDetailMatrix): JudgeDetailMatrix | undefined {
  if (!value || !isTier(value.jcr) || !isTier(value.jus) || !isTier(value.atk)) return undefined;
  return Object.freeze({ jcr: value.jcr, jus: value.jus, atk: value.atk });
}

export interface PlayOptions {
  /** Note scroll speed display value (1.00..15.00 step 0.25, 16..19, or 'SONIC'). */
  speed: SpeedOption;
  /** Mirror chart horizontally (lossless involution). */
  mirror: boolean;
  /** Play timing A in frames. Positive values delay the play clock. */
  offsetA: number;
  /** Judgement timing offset B in frames (-2.0 .. +2.0, step 0.1). Shifts hit window only. */
  offsetB: number;
  /** Field wall level (0..16 indexing FIELD_WALL_Z_TABLE). */
  fieldWallLevel: number;
  /** Field brightness tint level (0 down to -5). */
  fieldColorLevel: number;
  /** Lane guide line division count (0 | 2 | 4 | 8 | 16). */
  guideLineDivision: number;
  /** Judge text Z-position index (0..3 indexing JUDGE_POS_Z_OFFSETS). */
  judgePosIndex: number;
  /** Judge timing preset (normal, lv1, lv2, lv3, air, lv2air). */
  judgePreset: JudgePresetName;
  /** Native per-grade display. Omit or clear to use the two legacy filters below. */
  judgeDetail?: JudgeDetailMatrix;
  /** Show FAST/LATE indicator mode. */
  fastLateMode: FastLateDisplayMode;
  /** Judge popup verbosity. */
  judgeDisplayMode: JudgeDisplayMode;
  /** Show Justice Critical / Justice Heaven split. */
  showJusticeHeaven: boolean;
  /** Error append SE trigger threshold. */
  judgeAppendSe: JudgeAppendSeMode;
  /** Guide/answer SE volume step (0..10 indexing SE_VOLUME_GAIN). */
  guideSeVolume: number;
  /** Tap SE volume step. */
  tapSeVolume: number;
  /** ExTap accent SE volume step. */
  exTapSeVolume: number;
  /** Hold / Slide loop and end SE volume step. */
  slideHoldSeVolume: number;
  /** Air SE volume step. */
  airSeVolume: number;
  /** Flick SE volume step. */
  flickSeVolume: number;
  /** Skill action and additional judgement sound, steps 0..10. */
  skillSeVolume?: number;
  /** Track skip trigger mode. */
  trackSkip: TrackSkipMode;
  /** Best score for this chart and difficulty. Zero when no record is available. */
  trackSkipBestScore?: number;
  /** Apply DCM speed multiplier curves during rendering/kinematics. */
  applyDcm: boolean;
  /** Apply offsetA to the play clock shared by judgement, cues and visuals. */
  applyOffsetA: boolean;
  /** Air down direction mode for `.sus` parsing. */
  susAirDownDirMode: SusAirDownDirMode;
  /** Input polling rate in Hz (60 or 120) for AirInput substep scaling. */
  inputRateHz: 60 | 120;
}

/** Binary32 play clock shared by simulation and field rendering (SPEC §5). */
export function getPlayFrame(mediaFrame: number, options: Pick<PlayOptions, 'applyOffsetA' | 'offsetA'>): number {
  return Math.fround(Math.fround(mediaFrame) - (options.applyOffsetA ? Math.fround(options.offsetA) : 0));
}

export const DEFAULT_PLAY_OPTIONS: Readonly<PlayOptions> = Object.freeze({
  speed: 6.0,
  mirror: false,
  offsetA: 0.0,
  offsetB: 0.0,
  fieldWallLevel: 0,
  fieldColorLevel: 0,
  guideLineDivision: 4,
  judgePosIndex: 1,
  judgePreset: 'normal',
  fastLateMode: 'ALL',
  judgeDisplayMode: 'ALL',
  showJusticeHeaven: false,
  judgeAppendSe: 'SKILL',
  guideSeVolume: 5,
  tapSeVolume: 5,
  exTapSeVolume: 5,
  slideHoldSeVolume: 5,
  airSeVolume: 5,
  flickSeVolume: 5,
  skillSeVolume: 5,
  trackSkip: 'OFF',
  applyDcm: true,
  applyOffsetA: true,
  susAirDownDirMode: 'auto',
  inputRateHz: 60,
});

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function roundTenth(v: number): number {
  return Math.round(v * 10) / 10;
}

function seStep(v: number): number {
  return Number.isFinite(v) ? clamp(Math.round(v), 0, SE_VOLUME_GAIN.length - 1) : 5;
}

export function normalizePlayOptions(partial?: Partial<PlayOptions>): PlayOptions {
  const src = { ...DEFAULT_PLAY_OPTIONS, ...(partial ?? {}) };

  let speed: SpeedOption = src.speed;
  if (speed !== 'SONIC') {
    if (!Number.isFinite(speed)) {
      speed = DEFAULT_PLAY_OPTIONS.speed;
    } else if (speed >= 16) {
      speed = clamp(Math.round(speed), 16, 19);
    } else {
      speed = Math.round(clamp(speed, 1.0, 15.0) * 4) / 4;
    }
  }

  const fieldWallLevel = clamp(Math.round(src.fieldWallLevel), 0, FIELD_WALL_Z_TABLE.length - 1);
  const fieldColorLevel = clamp(Math.round(src.fieldColorLevel), -5, 0);
  const guideLineDivision = GUIDE_LINE_DIVISIONS.includes(src.guideLineDivision)
    ? src.guideLineDivision
    : DEFAULT_PLAY_OPTIONS.guideLineDivision;
  const judgePosIndex = clamp(Math.round(src.judgePosIndex), 0, JUDGE_POS_Z_OFFSETS.length - 1);
  const judgePreset: JudgePresetName =
    src.judgePreset in JUDGE_TIMING_PRESETS ? src.judgePreset : 'normal';

  return {
    speed,
    mirror: Boolean(src.mirror),
    offsetA: roundTenth(clamp(Number.isFinite(src.offsetA) ? src.offsetA : 0, -2.0, 2.0)),
    offsetB: roundTenth(clamp(Number.isFinite(src.offsetB) ? src.offsetB : 0, -2.0, 2.0)),
    fieldWallLevel,
    fieldColorLevel,
    guideLineDivision,
    judgePosIndex,
    judgePreset,
    judgeDetail: normalizeJudgeDetail(src.judgeDetail),
    fastLateMode: src.fastLateMode,
    judgeDisplayMode: src.judgeDisplayMode,
    showJusticeHeaven: Boolean(src.showJusticeHeaven),
    judgeAppendSe: src.judgeAppendSe,
    guideSeVolume: seStep(src.guideSeVolume),
    tapSeVolume: seStep(src.tapSeVolume),
    exTapSeVolume: seStep(src.exTapSeVolume),
    slideHoldSeVolume: seStep(src.slideHoldSeVolume),
    airSeVolume: seStep(src.airSeVolume),
    flickSeVolume: seStep(src.flickSeVolume),
    skillSeVolume: seStep(src.skillSeVolume ?? 5),
    trackSkip: src.trackSkip,
    trackSkipBestScore: Number.isFinite(src.trackSkipBestScore)
      ? clamp(Math.trunc(src.trackSkipBestScore!), 0, 1_010_000) : 0,
    applyDcm: Boolean(src.applyDcm),
    applyOffsetA: Boolean(src.applyOffsetA),
    susAirDownDirMode: src.susAirDownDirMode,
    inputRateHz: src.inputRateHz === 120 ? 120 : 60,
  };
}

export function getResolvedOptionsMetrics(options: PlayOptions) {
  return {
    speedValue: resolveSpeedValue(options.speed),
    fieldWallZ: FIELD_WALL_Z_TABLE[options.fieldWallLevel] ?? FIELD_WALL_Z_TABLE[0],
    fieldColorTint: FIELD_COLOR_TINTS[options.fieldColorLevel] ?? 1.0,
    judgePosZOffset: JUDGE_POS_Z_OFFSETS[options.judgePosIndex] ?? 0,
    guideSeGain: SE_VOLUME_GAIN[options.guideSeVolume] ?? 1,
    tapSeGain: TAP_VOLUME_GAIN[options.tapSeVolume] ?? TAP_VOLUME_GAIN[5],
    timingPreset: JUDGE_TIMING_PRESETS[options.judgePreset],
  };
}

/** 5bab6ec exports the complete options but predates the skill-volume setting.
 * Its judge clock was media + B, and its rank skips were advisory only. */
export function replayOptions(raw?: Partial<PlayOptions>): PlayOptions {
  if (!raw || raw.skillSeVolume !== undefined || raw.applyOffsetA === undefined ||
      raw.inputRateHz === undefined || raw.trackSkipBestScore !== undefined) {
    return normalizePlayOptions(raw);
  }
  const rank = raw.trackSkip;
  return normalizePlayOptions({
    ...raw,
    offsetA: 0,
    offsetB: -(raw.offsetB ?? 0) || 0,
    trackSkip: typeof rank === 'string' && rank.startsWith('S') ? 'OFF' : rank,
  });
}
