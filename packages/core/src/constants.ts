/**
 * Core verified constants and ground-truth tables for CHUNITHM (SDHD 2.50.00).
 * Zero runtime dependencies, zero DOM/WebGL/WebAudio references.
 */

export const FRAME_RATE = 60;
export const MS_PER_FRAME = 1000 / FRAME_RATE;
export const CHART_RESOLUTION = 384;

export const SPACE = {
  LANE_COUNT: 16,
  LANE_WIDTH: 4.0,
  FIELD_X_MIN: -32.0,
  FIELD_X_MAX: 32.0,
  AIR_HEIGHT_UNIT: 3.8934998512268066, // 15.574 / 4
  AIR_BAR_Y_OFFSET: 0.15,
  Z_JUDGE: -65.0,
  VISIBILITY_Z_MIN: -550.0,
  VISIBILITY_Z_MAX: 550.0,
  RIBBON_CLIP_Z_MIN: -600.0,
  RIBBON_CLIP_Z_MAX: 50.0,
  SCROLL_BASE_FACTOR: 1.5,
  SLIDE_GUIDE_HALF_WIDTH: 2.0,
  FIELD_WALL_X_MIN: -36.0,
  FIELD_WALL_X_MAX: 36.0,
  FIELD_WALL_Y_MIN: 0.0,
  FIELD_WALL_Y_MAX: 54.0,
  FIELD_WALL_FEATHER: 0.1,
} as const;

export const CAMERA_MOTION_0 = {
  eye: [0, 57, 44] as readonly [number, number, number],
  target: [0, 3, -146.5] as readonly [number, number, number],
  up: [0, 1, 0] as readonly [number, number, number],
  fovYDeg: 27.5,
  aspect: 16 / 9,
  near: 1.0,
  far: 1500.0,
} as const;

export interface SpeedTableEntry {
  readonly index: number;
  readonly label: string;
  readonly display: number | 'SONIC';
  readonly value: number;
}

/**
 * 62-entry SDHD PlayOptionSpeedTable:
 * - 1.00 .. 15.00 step 0.25 (57 entries): display * 0.8
 * - 16 -> 14.0, 17 -> 16.0, 18 -> 18.0, 19 -> 20.0, SONIC -> 60.0 (5 entries)
 */
export const PLAY_OPTION_SPEED_TABLE: readonly SpeedTableEntry[] = (() => {
  const entries: SpeedTableEntry[] = [];
  let idx = 0;
  for (let q = 4; q <= 60; q++) {
    const disp = q * 0.25;
    entries.push({
      index: idx++,
      label: disp.toFixed(2),
      display: disp,
      value: Math.round(disp * 0.8 * 1000) / 1000,
    });
  }
  const specials: ReadonlyArray<readonly [number | 'SONIC', string, number]> = [
    [16, '16', 14.0],
    [17, '17', 16.0],
    [18, '18', 18.0],
    [19, '19', 20.0],
    ['SONIC', 'SONIC', 60.0],
  ];
  for (const [display, label, value] of specials) {
    entries.push({ index: idx++, label, display, value });
  }
  return Object.freeze(entries);
})();

export function resolveSpeedValue(speed: number | 'SONIC'): number {
  if (speed === 'SONIC') return 60.0;
  if (!Number.isFinite(speed)) return 4.8; // default 6.00 -> 4.8
  if (speed === 16) return 14.0;
  if (speed === 17) return 16.0;
  if (speed === 18) return 18.0;
  if (speed === 19) return 20.0;
  if (speed > 19) return 60.0;
  if (speed < 1.0) return 0.8;
  // Exact lookup for quarter-step values 1.00..15.00
  if (speed <= 15.0) {
    return Math.round(speed * 0.8 * 10000) / 10000;
  }
  // Linear fallback between 15.0 and 16.0
  return 12.0 + (speed - 15.0) * 2.0;
}

/** 17 exact SDHD FieldWall Z positions (levels 0..16). */
export const FIELD_WALL_Z_TABLE: readonly number[] = Object.freeze([
  -460.0,
  -437.0,
  -414.0,
  -391.0,
  -368.0,
  -345.0,
  -322.0,
  -299.0,
  -276.0,
  -253.0,
  -230.0,
  -207.0,
  -179.4,
  -151.8,
  -110.4,
  -64.4,
  -55.2,
]);

/** Field color brightness tints for levels 0 down to -5. */
export const FIELD_COLOR_TINTS: Readonly<Record<number, number>> = Object.freeze({
  0: 1.0,
  [-1]: 0.8,
  [-2]: 0.6,
  [-3]: 0.4,
  [-4]: 0.2,
  [-5]: 0.0,
});

export const GUIDE_LINE_DIVISIONS: readonly number[] = Object.freeze([0, 2, 4, 8, 16]);

export const JUDGE_POS_Z_OFFSETS: readonly number[] = Object.freeze([0, -40.0, -80.0, -100.0]);

export type ScoreRank =
  | 'D'
  | 'C'
  | 'B'
  | 'BB'
  | 'BBB'
  | 'A'
  | 'AA'
  | 'AAA'
  | 'S'
  | 'S+'
  | 'SS'
  | 'SS+'
  | 'SSS'
  | 'SSS+';

export interface ScoreRankThreshold {
  readonly rank: ScoreRank;
  readonly minScore: number;
}

export const SCORE_RANK_THRESHOLDS: readonly ScoreRankThreshold[] = Object.freeze([
  { rank: 'D', minScore: 0 },
  { rank: 'C', minScore: 500000 },
  { rank: 'B', minScore: 600000 },
  { rank: 'BB', minScore: 700000 },
  { rank: 'BBB', minScore: 800000 },
  { rank: 'A', minScore: 900000 },
  { rank: 'AA', minScore: 925000 },
  { rank: 'AAA', minScore: 950000 },
  { rank: 'S', minScore: 975000 },
  { rank: 'S+', minScore: 990000 },
  { rank: 'SS', minScore: 1000000 },
  { rank: 'SS+', minScore: 1005000 },
  { rank: 'SSS', minScore: 1007500 },
  { rank: 'SSS+', minScore: 1009000 },
]);

/**
 * SE volume options `0..10` (`PlayOptionGuideSound` / `PlayOptionJudgeSound*` records): the value
 * written to the matching CRI AISAC control, not a gain.
 */
export const SE_VOLUME_CURVE: readonly number[] = Object.freeze([
  0.0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7,
]);

/** `SE_VOLUME_CURVE` through the `chu.acf` volume AISAC graph: amplitude per option step. */
export const SE_VOLUME_GAIN: readonly number[] = Object.freeze([
  0.0, 0.4, 0.55, 0.7, 0.85, 1.0, 1.1, 1.2, 1.35, 1.45, 1.55,
]);

// chu.acf GraphTable[8]. TapVolume differs from other SE at controls 0.3 and 0.4.
// As with SE_VOLUME_GAIN, interpolate linearly at half steps.
export const TAP_VOLUME_GAIN: readonly number[] = Object.freeze([
  0, 0.4, 0.55, 0.7, 0.848, 0.996, 1.0975, 1.199, 1.35, 1.45, 1.55,
]);

export interface TapJudgeWindow {
  readonly CUT: number;
  readonly MINIMALIZE: number;
  readonly FAST_MIS: number;
  readonly FAST_ATK: number;
  readonly FAST_JUS: number;
  readonly FAST_JCR: number;
  readonly FAST_FIX: number;
  readonly FAST_JHV: number;
  readonly LATE_JHV: number;
  readonly LATE_FIX: number;
  readonly LATE_JCR: number;
  readonly LATE_JUS: number;
  readonly LATE_ATK: number;
  readonly LATE_MIS: number;
}

export interface KeepJudgeWindow {
  readonly OFFSET: number;
  readonly SEOFFSET: number;
  readonly KEEP_JHV: number;
  readonly KEEP_JCR: number;
  readonly KEEP_JUS: number;
  readonly KEEP_ATK: number;
}

export interface MineJudgeWindow {
  readonly OFFSET: number;
  readonly IN: number;
  readonly OUT: number;
  readonly NG: number;
}

export interface SlideWidthEntry {
  readonly WIDTH: number;
  readonly TRIG_FAST: number;
  readonly AREA_FAST: number;
  readonly AREA_LATE: number;
  readonly TRIG_LATE: number;
}

export interface AirGlobalConfig {
  readonly OFFSET: number;
  readonly DIS_LOG: number;
  readonly DIS_LIMIT: number;
}

export interface AirHoldJudgeWindow {
  readonly OFFSET: number;
  readonly HEIGHT_UP: number;
  readonly HEIGHT_DOWN: number;
  readonly KEEP_JHV: number;
  readonly KEEP_JCR: number;
  readonly KEEP_JUS: number;
  readonly KEEP_ATK: number;
}

export interface AirMotionJudgeWindow {
  readonly OFFSET: number;
  readonly LOG: number;
  readonly HEIGHT_ABS: number;
  readonly HEIGHT_UP: number;
  readonly HEIGHT_DOWN: number;
  readonly FAST_MIS: number;
  readonly FAST_ATK: number;
  readonly FAST_JUS: number;
  readonly FAST_JCR: number;
  readonly FAST_JHV: number;
  readonly LATE_JHV: number;
  readonly LATE_JCR: number;
  readonly LATE_JUS: number;
  readonly LATE_ATK: number;
  readonly LATE_MIS: number;
}

export interface AirLadderJudgeWindow {
  readonly OFFSET: number;
  readonly FAST_MIS: number;
  readonly FAST_ATK: number;
  readonly FAST_JUS: number;
  readonly FAST_JCR: number;
  readonly FAST_JHV: number;
  readonly LATE_JHV: number;
  readonly LATE_JCR: number;
  readonly LATE_JUS: number;
  readonly LATE_ATK: number;
  readonly LATE_MIS: number;
}

export interface FlickWidthEntry {
  readonly WIDTH: number;
  readonly WIDTH_MOVE: number;
}

export interface JudgeOffsetConfig {
  readonly MUSIC: number;
  readonly DRAW: number;
  readonly JUDGE: number;
  readonly ANSWER: number;
  readonly AUTOPLAY: number;
}

export interface JudgeTimingPreset {
  readonly TAP: {
    readonly EASY: TapJudgeWindow;
    readonly HARD: TapJudgeWindow;
  };
  readonly EXT: {
    readonly EASY: TapJudgeWindow;
    readonly HARD: TapJudgeWindow;
  };
  readonly KEEP: KeepJudgeWindow;
  readonly MINE: MineJudgeWindow;
  readonly SLIDE: Readonly<Record<number, SlideWidthEntry>>;
  readonly AIR: AirGlobalConfig & {
    readonly KEEPUP: AirMotionJudgeWindow;
    readonly KEEPDOWN: AirMotionJudgeWindow;
    readonly TAPUP: AirMotionJudgeWindow;
    readonly TAPDOWN: AirMotionJudgeWindow;
    readonly FLICKUP: AirMotionJudgeWindow;
    readonly FLICKDOWN: AirMotionJudgeWindow;
    readonly ACTION: AirMotionJudgeWindow;
    readonly LADDER: AirLadderJudgeWindow;
  };
  readonly AIRHOLD: AirHoldJudgeWindow;
  readonly FLICK: {
    readonly TAP: TapJudgeWindow;
    readonly SLASH: TapJudgeWindow;
    readonly WIDTHS: Readonly<Record<number, FlickWidthEntry>>;
  };
  readonly OFFSET: JudgeOffsetConfig;
}

export type JudgePresetName = 'normal' | 'lv1' | 'lv2' | 'lv3' | 'air' | 'lv2air';

const BASE_SLIDE_WIDTHS: Readonly<Record<number, SlideWidthEntry>> = Object.freeze({
  1: { WIDTH: 1.9, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  2: { WIDTH: 2.9, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  3: { WIDTH: 3.9, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  4: { WIDTH: 4.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  5: { WIDTH: 5.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  6: { WIDTH: 6.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  7: { WIDTH: 7.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  8: { WIDTH: 8.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  9: { WIDTH: 9.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  10: { WIDTH: 10.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  11: { WIDTH: 11.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  12: { WIDTH: 12.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  13: { WIDTH: 13.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  14: { WIDTH: 14.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  15: { WIDTH: 15.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
  16: { WIDTH: 16.0, TRIG_FAST: -9.0, AREA_FAST: -3.0, AREA_LATE: 3.0, TRIG_LATE: 9.0 },
});

const BASE_FLICK_WIDTHS: Readonly<Record<number, FlickWidthEntry>> = Object.freeze({
  1: { WIDTH: 3, WIDTH_MOVE: 0.5 },
  2: { WIDTH: 4, WIDTH_MOVE: 0.625 },
  3: { WIDTH: 5, WIDTH_MOVE: 0.7 },
  4: { WIDTH: 6, WIDTH_MOVE: 1.0 },
  5: { WIDTH: 7, WIDTH_MOVE: 1.0 },
  6: { WIDTH: 8, WIDTH_MOVE: 1.0 },
  7: { WIDTH: 9, WIDTH_MOVE: 1.0 },
  8: { WIDTH: 10, WIDTH_MOVE: 1.5 },
  9: { WIDTH: 11, WIDTH_MOVE: 1.5 },
  10: { WIDTH: 12, WIDTH_MOVE: 1.5 },
  11: { WIDTH: 13, WIDTH_MOVE: 1.5 },
  12: { WIDTH: 14, WIDTH_MOVE: 1.5 },
  13: { WIDTH: 15, WIDTH_MOVE: 1.5 },
  14: { WIDTH: 16, WIDTH_MOVE: 1.5 },
  15: { WIDTH: 17, WIDTH_MOVE: 1.5 },
  16: { WIDTH: 16, WIDTH_MOVE: 1.5 },
});

const BASE_KEEP: KeepJudgeWindow = Object.freeze({
  OFFSET: -0.5,
  SEOFFSET: -2.0,
  KEEP_JHV: 3.0,
  KEEP_JCR: 3.0,
  KEEP_JUS: 6.0,
  KEEP_ATK: 9.0,
});

const BASE_MINE: MineJudgeWindow = Object.freeze({
  OFFSET: 0.00001,
  IN: -2.1,
  OUT: 1.0,
  NG: 2.1,
});

const BASE_AIRHOLD: AirHoldJudgeWindow = Object.freeze({
  OFFSET: -0.5,
  HEIGHT_UP: 205,
  HEIGHT_DOWN: 75,
  KEEP_JHV: 12.0,
  KEEP_JCR: 12.0,
  KEEP_JUS: 24.0,
  KEEP_ATK: 36.0,
});

const BASE_FLICK_TAP: TapJudgeWindow = Object.freeze({
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -5.0,
  FAST_ATK: -5.0,
  FAST_JUS: -5.0,
  FAST_JCR: -2.0,
  FAST_FIX: -2.0,
  FAST_JHV: -2.0,
  LATE_JHV: 2.0,
  LATE_FIX: 2.0,
  LATE_JCR: 2.0,
  LATE_JUS: 5.0,
  LATE_ATK: 5.0,
  LATE_MIS: 5.0,
});

const BASE_FLICK_SLASH: TapJudgeWindow = Object.freeze({
  CUT: 0,
  MINIMALIZE: 0,
  FAST_MIS: -10.0,
  FAST_ATK: -10.0,
  FAST_JUS: -10.0,
  FAST_JCR: -5.0,
  FAST_FIX: -999.0,
  FAST_JHV: -5.0,
  LATE_JHV: 5.0,
  LATE_FIX: 999.0,
  LATE_JCR: 5.0,
  LATE_JUS: 10.0,
  LATE_ATK: 10.0,
  LATE_MIS: 10.0,
});

const BASE_OFFSET: JudgeOffsetConfig = Object.freeze({
  MUSIC: 0.0,
  DRAW: 0.0,
  JUDGE: 0.0,
  ANSWER: -1.0,
  AUTOPLAY: -0.5,
});

const BASE_AIR_LADDER: AirLadderJudgeWindow = Object.freeze({
  OFFSET: 0.0,
  FAST_MIS: -16.0,
  FAST_ATK: -16.0,
  FAST_JUS: -16.0,
  FAST_JCR: -16.0,
  FAST_JHV: -16.0,
  LATE_JHV: 16.0,
  LATE_JCR: 16.0,
  LATE_JUS: 16.0,
  LATE_ATK: 16.0,
  LATE_MIS: 16.0,
});

const NORMAL_AIR: JudgeTimingPreset['AIR'] = Object.freeze({
  OFFSET: 0.0,
  DIS_LOG: 15,
  DIS_LIMIT: 14,
  KEEPUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -10.0,
    FAST_ATK: -10.0,
    FAST_JUS: -5.0,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 9.0,
    LATE_JCR: 9.0,
    LATE_JUS: 14.0,
    LATE_ATK: 19.0,
    LATE_MIS: 19.0,
  }),
  KEEPDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -16.0,
    FAST_ATK: -16.0,
    FAST_JUS: -11.0,
    FAST_JCR: -6.0,
    FAST_JHV: -6.0,
    LATE_JHV: 6.0,
    LATE_JCR: 6.0,
    LATE_JUS: 11.0,
    LATE_ATK: 16.0,
    LATE_MIS: 16.0,
  }),
  TAPUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -10.0,
    FAST_ATK: -10.0,
    FAST_JUS: -5.0,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 9.0,
    LATE_JCR: 9.0,
    LATE_JUS: 14.0,
    LATE_ATK: 19.0,
    LATE_MIS: 19.0,
  }),
  TAPDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -16.0,
    FAST_ATK: -16.0,
    FAST_JUS: -11.0,
    FAST_JCR: -6.0,
    FAST_JHV: -6.0,
    LATE_JHV: 6.0,
    LATE_JCR: 6.0,
    LATE_JUS: 11.0,
    LATE_ATK: 16.0,
    LATE_MIS: 16.0,
  }),
  FLICKUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -10.0,
    FAST_ATK: -10.0,
    FAST_JUS: -5.0,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 12.0,
    LATE_JCR: 12.0,
    LATE_JUS: 17.0,
    LATE_ATK: 22.0,
    LATE_MIS: 22.0,
  }),
  FLICKDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -16.0,
    FAST_ATK: -16.0,
    FAST_JUS: -11.0,
    FAST_JCR: -6.0,
    FAST_JHV: -6.0,
    LATE_JHV: 9.0,
    LATE_JCR: 9.0,
    LATE_JUS: 14.0,
    LATE_ATK: 19.0,
    LATE_MIS: 19.0,
  }),
  ACTION: Object.freeze({
    OFFSET: 0.0,
    LOG: 6,
    HEIGHT_ABS: 25,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -16.0,
    FAST_ATK: -16.0,
    FAST_JUS: -11.0,
    FAST_JCR: -6.0,
    FAST_JHV: -6.0,
    LATE_JHV: 6.0,
    LATE_JCR: 6.0,
    LATE_JUS: 11.0,
    LATE_ATK: 16.0,
    LATE_MIS: 16.0,
  }),
  LADDER: BASE_AIR_LADDER,
});

const STRICT_AIR: JudgeTimingPreset['AIR'] = Object.freeze({
  OFFSET: 0.0,
  DIS_LOG: 15,
  DIS_LIMIT: 14,
  KEEPUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -5.0,
    FAST_ATK: -5.0,
    FAST_JUS: -2.5,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 3.5,
    LATE_JCR: 3.5,
    LATE_JUS: 6.0,
    LATE_ATK: 8.5,
    LATE_MIS: 8.5,
  }),
  KEEPDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -7.5,
    FAST_ATK: -7.5,
    FAST_JUS: -5.0,
    FAST_JCR: -2.5,
    FAST_JHV: -2.5,
    LATE_JHV: 2.5,
    LATE_JCR: 2.5,
    LATE_JUS: 5.0,
    LATE_ATK: 7.5,
    LATE_MIS: 7.5,
  }),
  TAPUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -5.0,
    FAST_ATK: -5.0,
    FAST_JUS: -2.5,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 3.5,
    LATE_JCR: 3.5,
    LATE_JUS: 6.0,
    LATE_ATK: 8.5,
    LATE_MIS: 8.5,
  }),
  TAPDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -7.5,
    FAST_ATK: -7.5,
    FAST_JUS: -5.0,
    FAST_JCR: -2.5,
    FAST_JHV: -2.5,
    LATE_JHV: 2.5,
    LATE_JCR: 2.5,
    LATE_JUS: 5.0,
    LATE_ATK: 7.5,
    LATE_MIS: 7.5,
  }),
  FLICKUP: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -5.0,
    FAST_ATK: -5.0,
    FAST_JUS: -2.5,
    FAST_JCR: 0.0,
    FAST_JHV: 0.0,
    LATE_JHV: 5.0,
    LATE_JCR: 5.0,
    LATE_JUS: 7.5,
    LATE_ATK: 10.0,
    LATE_MIS: 10.0,
  }),
  FLICKDOWN: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -7.5,
    FAST_ATK: -7.5,
    FAST_JUS: -5.0,
    FAST_JCR: -2.5,
    FAST_JHV: -2.5,
    LATE_JHV: 4.5,
    LATE_JCR: 4.5,
    LATE_JUS: 7.0,
    LATE_ATK: 9.5,
    LATE_MIS: 9.5,
  }),
  ACTION: Object.freeze({
    OFFSET: 0.0,
    LOG: 4,
    HEIGHT_ABS: 20,
    HEIGHT_UP: 999,
    HEIGHT_DOWN: 999,
    FAST_MIS: -7.5,
    FAST_ATK: -7.5,
    FAST_JUS: -5.0,
    FAST_JCR: -2.5,
    FAST_JHV: -2.5,
    LATE_JHV: 2.5,
    LATE_JCR: 2.5,
    LATE_JUS: 5.0,
    LATE_ATK: 7.5,
    LATE_MIS: 7.5,
  }),
  LADDER: BASE_AIR_LADDER,
});

function makePreset(
  tapEasy: TapJudgeWindow,
  tapHard: TapJudgeWindow,
  extEasy: TapJudgeWindow,
  extHard: TapJudgeWindow,
  air: JudgeTimingPreset['AIR'],
): JudgeTimingPreset {
  return Object.freeze({
    TAP: Object.freeze({ EASY: Object.freeze(tapEasy), HARD: Object.freeze(tapHard) }),
    EXT: Object.freeze({ EASY: Object.freeze(extEasy), HARD: Object.freeze(extHard) }),
    KEEP: BASE_KEEP,
    MINE: BASE_MINE,
    SLIDE: BASE_SLIDE_WIDTHS,
    AIR: air,
    AIRHOLD: BASE_AIRHOLD,
    FLICK: Object.freeze({
      TAP: BASE_FLICK_TAP,
      SLASH: BASE_FLICK_SLASH,
      WIDTHS: BASE_FLICK_WIDTHS,
    }),
    OFFSET: BASE_OFFSET,
  });
}

const NORMAL_TAP_EASY: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -6.0,
  FAST_ATK: -6.0,
  FAST_JUS: -4.0,
  FAST_JCR: -2.0,
  FAST_FIX: -2.0,
  FAST_JHV: -1.0,
  LATE_JHV: 1.0,
  LATE_FIX: 2.0,
  LATE_JCR: 2.0,
  LATE_JUS: 4.0,
  LATE_ATK: 6.0,
  LATE_MIS: 6.0,
};

const NORMAL_TAP_HARD: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -5.0,
  FAST_ATK: -5.0,
  FAST_JUS: -4.0,
  FAST_JCR: -2.0,
  FAST_FIX: -2.0,
  FAST_JHV: -1.0,
  LATE_JHV: 1.0,
  LATE_FIX: 2.0,
  LATE_JCR: 2.0,
  LATE_JUS: 4.0,
  LATE_ATK: 5.0,
  LATE_MIS: 5.0,
};

const NORMAL_EXT_EASY: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -6.0,
  FAST_ATK: -6.0,
  FAST_JUS: -6.0,
  FAST_JCR: -6.0,
  FAST_FIX: -2.0,
  FAST_JHV: -6.0,
  LATE_JHV: 6.0,
  LATE_FIX: 2.0,
  LATE_JCR: 6.0,
  LATE_JUS: 6.0,
  LATE_ATK: 6.0,
  LATE_MIS: 6.0,
};

const NORMAL_EXT_HARD: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -5.0,
  FAST_ATK: -5.0,
  FAST_JUS: -5.0,
  FAST_JCR: -5.0,
  FAST_FIX: -2.0,
  FAST_JHV: -5.0,
  LATE_JHV: 5.0,
  LATE_FIX: 2.0,
  LATE_JCR: 5.0,
  LATE_JUS: 5.0,
  LATE_ATK: 5.0,
  LATE_MIS: 5.0,
};

const LV1_TAP: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -4.5,
  FAST_ATK: -4.5,
  FAST_JUS: -3.0,
  FAST_JCR: -1.5,
  FAST_FIX: -2.0,
  FAST_JHV: -1.0,
  LATE_JHV: 1.0,
  LATE_FIX: 2.0,
  LATE_JCR: 1.5,
  LATE_JUS: 3.0,
  LATE_ATK: 4.5,
  LATE_MIS: 4.5,
};

const LV1_EXT_EASY: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -4.5,
  FAST_ATK: -4.5,
  FAST_JUS: -4.5,
  FAST_JCR: -4.5,
  FAST_FIX: -2.0,
  FAST_JHV: -6.0,
  LATE_JHV: 6.0,
  LATE_FIX: 2.0,
  LATE_JCR: 4.5,
  LATE_JUS: 4.5,
  LATE_ATK: 4.5,
  LATE_MIS: 4.5,
};

const LV1_EXT_HARD: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -4.5,
  FAST_ATK: -4.5,
  FAST_JUS: -4.5,
  FAST_JCR: -4.5,
  FAST_FIX: -2.0,
  FAST_JHV: -5.0,
  LATE_JHV: 5.0,
  LATE_FIX: 2.0,
  LATE_JCR: 4.5,
  LATE_JUS: 4.5,
  LATE_ATK: 4.5,
  LATE_MIS: 4.5,
};

const LV2_TAP: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -3.0,
  FAST_ATK: -3.0,
  FAST_JUS: -2.0,
  FAST_JCR: -1.0,
  FAST_FIX: -2.0,
  FAST_JHV: -1.0,
  LATE_JHV: 1.0,
  LATE_FIX: 2.0,
  LATE_JCR: 1.0,
  LATE_JUS: 2.0,
  LATE_ATK: 3.0,
  LATE_MIS: 3.0,
};

const LV2_EXT_EASY: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -3.0,
  FAST_ATK: -3.0,
  FAST_JUS: -3.0,
  FAST_JCR: -3.0,
  FAST_FIX: -2.0,
  FAST_JHV: -6.0,
  LATE_JHV: 6.0,
  LATE_FIX: 2.0,
  LATE_JCR: 3.0,
  LATE_JUS: 3.0,
  LATE_ATK: 3.0,
  LATE_MIS: 3.0,
};

const LV2_EXT_HARD: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -3.0,
  FAST_ATK: -3.0,
  FAST_JUS: -3.0,
  FAST_JCR: -3.0,
  FAST_FIX: -2.0,
  FAST_JHV: -5.0,
  LATE_JHV: 5.0,
  LATE_FIX: 2.0,
  LATE_JCR: 3.0,
  LATE_JUS: 3.0,
  LATE_ATK: 3.0,
  LATE_MIS: 3.0,
};

const LV2AIR_EXT: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -3.0,
  FAST_ATK: -3.0,
  FAST_JUS: -3.0,
  FAST_JCR: -3.0,
  FAST_FIX: -2.0,
  FAST_JHV: -3.0,
  LATE_JHV: 3.0,
  LATE_FIX: 2.0,
  LATE_JCR: 3.0,
  LATE_JUS: 3.0,
  LATE_ATK: 3.0,
  LATE_MIS: 3.0,
};

const LV3_TAP: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 1,
  FAST_MIS: -1.5,
  FAST_ATK: -1.5,
  FAST_JUS: -1.0,
  FAST_JCR: -0.5,
  FAST_FIX: -2.0,
  FAST_JHV: -0.5,
  LATE_JHV: 0.5,
  LATE_FIX: 2.0,
  LATE_JCR: 0.5,
  LATE_JUS: 1.0,
  LATE_ATK: 1.5,
  LATE_MIS: 1.5,
};

const LV3_EXT: TapJudgeWindow = {
  CUT: 1,
  MINIMALIZE: 0,
  FAST_MIS: -1.5,
  FAST_ATK: -1.5,
  FAST_JUS: -1.5,
  FAST_JCR: -1.5,
  FAST_FIX: -2.0,
  FAST_JHV: -1.5,
  LATE_JHV: 1.5,
  LATE_FIX: 2.0,
  LATE_JCR: 1.5,
  LATE_JUS: 1.5,
  LATE_ATK: 1.5,
  LATE_MIS: 1.5,
};

export const JUDGE_TIMING_PRESETS: Readonly<Record<JudgePresetName, JudgeTimingPreset>> =
  Object.freeze({
    normal: makePreset(
      NORMAL_TAP_EASY,
      NORMAL_TAP_HARD,
      NORMAL_EXT_EASY,
      NORMAL_EXT_HARD,
      NORMAL_AIR,
    ),
    lv1: makePreset(LV1_TAP, LV1_TAP, LV1_EXT_EASY, LV1_EXT_HARD, NORMAL_AIR),
    lv2: makePreset(LV2_TAP, LV2_TAP, LV2_EXT_EASY, LV2_EXT_HARD, NORMAL_AIR),
    lv3: makePreset(LV3_TAP, LV3_TAP, LV3_EXT, LV3_EXT, NORMAL_AIR),
    air: makePreset(
      NORMAL_TAP_EASY,
      NORMAL_TAP_HARD,
      NORMAL_EXT_EASY,
      NORMAL_EXT_HARD,
      STRICT_AIR,
    ),
    lv2air: makePreset(LV2_TAP, LV2_TAP, LV2AIR_EXT, LV2AIR_EXT, STRICT_AIR),
  });

/**
 * 16 verified SDHD AirCrush / Air color tokens -> RGB hex.
 */
export const AIR_COLOR_PALETTE: Readonly<Record<string, number>> = Object.freeze({
  DEF: 0x00d8ff,
  RED: 0xff3b3b,
  ORN: 0xff8c1a,
  YEL: 0xffe033,
  GRN: 0x33e055,
  CYN: 0x1ee6ff,
  BLU: 0x3380ff,
  VLT: 0xa64dff,
  PNK: 0xff55b8,
  PPL: 0x9933ff,
  AQA: 0x4df5e0,
  LIM: 0x99ff33,
  DGR: 0x1f8a3d,
  GRY: 0x99a0a8,
  BLK: 0x22262c,
  NON: 0x000000,
});

/**
 * Note-type Clear Gauge weights (`NotesSkillTypeTableRecord`, SDHD 2.50.00).
 *
 * Every judged tick is weighted by its chart note type (`chunithm::NotesSkillTypeTableRecord`
 * id 2 = Hold and id 3 = Slide weigh 50; every other type weighs 100). In `.c2s`/`.sus` terms:
 * - `HOLD` / `SLIDE` (50): every tick of a Hold/Slide note, including its head tick.
 * - Every other tick (100): Tap/ExTap, Flick, Mine, Air, AirHold, AirAction, AirCrush.
 *
 * The static weight table in `chusanApp.exe` (`0x1c269d4`) is `[100, 50, 50, 100, 100, 100,
 * 100, 100, 100]` for skill type indices Tap, Hold, Slide, Air, Chara, Flick, AirHold, AirAction,
 * All; chart note types 0..13 map to skill type indices `[0,1,2,3,4,5,6,7,5,7,7,8,7,7]`.
 */
export const CLEAR_GAUGE_WEIGHTS = Object.freeze({
  TAP: 100,
  EXTAP: 100,
  FLICK: 100,
  MINE: 100,
  HOLD: 50,
  SLIDE: 50,
  AIR: 100,
  AIR_HOLD: 100,
  AIR_ACTION: 100,
});

/**
 * Judge-grade gauge percentages from `NotesJudgeResultTableRecord` (id 1..5 / internal grade
 * index 0..4): Guilty `0`, Attack `10`, Justice `80`, JusticeCritical `100`, JusticeHeaven `100`.
 */
export const GAUGE_JUDGE_WEIGHTS = Object.freeze([0, 10, 80, 100, 100]);

/**
 * Guilty extra field of `NotesJudgeResultTableRecord` (`entry[+0x14]`): `-3` hundredths of the
 * active box increment (i.e. `-3%`, halved for the 50-weight Hold/Slide ticks).
 */
export const GAUGE_GUILTY_DAMAGE_PERMILLE = -3;
