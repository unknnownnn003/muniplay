import { DEFAULT_PLAY_OPTIONS, PLAY_OPTION_SPEED_TABLE, type PlayOptions, type SpeedOption } from '@muniplay/core';
import type { Layers, OverviewSettings } from '@muniplay/overview';
import {
  DEFAULT_JUDGE_RANGE_CONFIG, normalizeJudgeRangeConfig, type FieldInfoMode, type FieldWallId, type JudgeRangeConfig,
} from '@muniplay/renderer';

/** What one user chose. Plain JSON, so a site can keep it with the account. */
export interface ViewerSettings {
  /** Scroll speed as the game shows it, 1.00 to 19 or `SONIC`. */
  speed: SpeedOption;
  /** 0 hides the field wall, 1 to 16 raise it. */
  fieldWallLevel: number;
  fieldWallId: FieldWallId;
  /** 0 to -5, darker. */
  fieldColorLevel: number;
  /** 0, 2, 4, 8 or 16 divisions. */
  guideLineDivision: number;
  /** -10 to 10. */
  noteThickness: number;
  judgeText: boolean;
  /** 0 low to 3 high. */
  judgePosIndex: number;
  showJusticeHeaven: boolean;
  fieldInfo: FieldInfoMode;
  /** Per-note 3D judgement range overlay in live preview. */
  judgeRanges: JudgeRangeConfig;
  /** 0 to 1. */
  musicVolume: number;
  seVolume: number;
  /** Steps 0 to 10 as in the game. */
  guideSeVolume: number;
  tapSeVolume: number;
  exTapSeVolume: number;
  slideHoldSeVolume: number;
  airSeVolume: number;
  flickSeVolume: number;
  /** The picture follows the music when it starts. */
  follow: boolean;
  /** Column length of the picture. Null follows the size of the window. */
  measuresPerColumn: number | null;
  skin: OverviewSettings['skin'];
  showHeaven: boolean;
  showAir: boolean;
  layers: Partial<Layers>;
}

const { speed, guideLineDivision, judgePosIndex, fieldColorLevel } = DEFAULT_PLAY_OPTIONS;
export const DEFAULT_VIEWER_SETTINGS: Readonly<ViewerSettings> = Object.freeze({
  speed, fieldWallLevel: 0, fieldWallId: '0001', fieldColorLevel, guideLineDivision, noteThickness: 0,
  judgeText: true, judgePosIndex, showJusticeHeaven: false, fieldInfo: 'COMBO', judgeRanges: DEFAULT_JUDGE_RANGE_CONFIG,
  musicVolume: 1, seVolume: 1, guideSeVolume: 5, tapSeVolume: 5, exTapSeVolume: 5, slideHoldSeVolume: 5, airSeVolume: 5, flickSeVolume: 5,
  follow: true, measuresPerColumn: null, skin: 'flat', showHeaven: false, showAir: false, layers: {},
});

export const FIELD_WALLS = ['0001', '0002', '0003'] as const;
export const GUIDE_LINES = [0, 2, 4, 8, 16] as const;
/** The modes that say something in autoplay. */
export const FIELD_INFO = ['OFF', 'COMBO', 'SCORE'] as const;
export const COLUMN_LENGTHS = [1, 2, 3, 4, 6, 8, 12, 16] as const;
const RANGES = {
  fieldWallLevel: [0, 16], fieldColorLevel: [-5, 0], noteThickness: [-10, 10], judgePosIndex: [0, 3],
  guideSeVolume: [0, 10], tapSeVolume: [0, 10], exTapSeVolume: [0, 10], slideHoldSeVolume: [0, 10], airSeVolume: [0, 10], flickSeVolume: [0, 10],
} as const;
const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'groups', 'density', 'ticks', 'judge'] as const;

/** Reads stored settings. Anything missing, unknown or out of range gets its default. */
export function readViewerSettings(stored: unknown): ViewerSettings {
  const from = (stored && typeof stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const rawRanges = (from.judgeRanges && typeof from.judgeRanges === 'object' ? from.judgeRanges : undefined) as Partial<JudgeRangeConfig> | undefined;
  const settings: ViewerSettings = { ...DEFAULT_VIEWER_SETTINGS, judgeRanges: normalizeJudgeRangeConfig(rawRanges), layers: {} };
  const out = settings as unknown as Record<string, unknown>;
  for (const [key, [low, high]] of Object.entries(RANGES)) {
    const value = from[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.max(low, Math.min(high, Math.round(value)));
  }
  for (const key of ['musicVolume', 'seVolume'] as const) {
    const value = from[key];
    if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.max(0, Math.min(1, value));
  }
  for (const key of ['judgeText', 'showJusticeHeaven', 'follow', 'showHeaven', 'showAir'] as const) {
    if (typeof from[key] === 'boolean') settings[key] = from[key];
  }
  const pick = <T>(key: string, choices: readonly T[], use: (value: T) => void) => {
    if (choices.includes(from[key] as T)) use(from[key] as T);
  };
  pick('speed', PLAY_OPTION_SPEED_TABLE.map(({ display }) => display), (value) => { settings.speed = value; });
  pick('fieldWallId', FIELD_WALLS, (value) => { settings.fieldWallId = value; });
  pick('guideLineDivision', GUIDE_LINES, (value) => { settings.guideLineDivision = value; });
  pick('fieldInfo', FIELD_INFO, (value) => { settings.fieldInfo = value; });
  pick('measuresPerColumn', COLUMN_LENGTHS, (value) => { settings.measuresPerColumn = value; });
  pick('skin', ['flat', 'official'] as const, (value) => { settings.skin = value; });
  const layers = (from.layers && typeof from.layers === 'object' ? from.layers : {}) as Record<string, unknown>;
  settings.layers = Object.fromEntries(LAYERS.filter((layer) => typeof layers[layer] === 'boolean').map((layer) => [layer, layers[layer]]));
  return settings;
}

export function playOptionsOf(settings: ViewerSettings): Partial<PlayOptions> {
  const { judgeText } = settings;
  return {
    speed: settings.speed, fieldWallLevel: settings.fieldWallLevel, fieldColorLevel: settings.fieldColorLevel,
    guideLineDivision: settings.guideLineDivision, judgePosIndex: settings.judgePosIndex, showJusticeHeaven: settings.showJusticeHeaven,
    judgeDisplayMode: judgeText ? 'ALL' : 'OFF', fastLateMode: judgeText ? 'ALL' : 'OFF',
    guideSeVolume: settings.guideSeVolume, tapSeVolume: settings.tapSeVolume, exTapSeVolume: settings.exTapSeVolume,
    slideHoldSeVolume: settings.slideHoldSeVolume, airSeVolume: settings.airSeVolume, flickSeVolume: settings.flickSeVolume,
  };
}
