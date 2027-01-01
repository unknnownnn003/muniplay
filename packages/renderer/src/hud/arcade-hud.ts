import { prepareHudAtlas, type HudClipAtlas } from './clip-atlas.js';
import { getHudAvatarAtlas, prepareCanvasImage } from '../assets/asset-pack.js';
import { GAUGE_BOX_CUMULATIVE, gaugeStockBoxes, gaugeThresholdPoints, type SimulationSnapshot, type SkillRuntime } from '@muniplay/core';
import {
  AWARD_DELAY, READY_FRAMES, READY_OUT_FRAMES, setupFrames, playingHudStartFrame, gaugeDelay, resultDelay,
  INTERRUPT_OUT_FRAME, INTERRUPT_END_FRAME, SKILL_APPLY, SKILL_IN_FRAME, SKILL_WAIT, SKILL_WINDOW,
} from './flow.js';
import { AvatarMotion } from './avatar-motion.js';
import { normalizePlayerName, toFullWidth } from './player-name.js';
import type { GameAssetPack } from '../types.js';
import { HudBitmapFont, HudTextField, createSurface } from './bitmap-font.js';
import { sampleClipTrack, createHudClips, HudClip, type HudClipName, type HudClipParams } from './clip-player.js';
import { HudLayer } from './reduced-cache.js';
import type {
  ArcadeHudAvatarTextures,
  ArcadeHudFrameState,
  ArcadeHudFrameTheme,
  ArcadeHudPlayerProfile,
  ArcadeHudSkill,
  ArcadeHudSongInfo,
  ArcadeHudTrophyRarity,
  IArcadeHudRenderer,
} from './types.js';

export interface ArcadeHudRendererOptions {
  assetPack?: GameAssetPack | null;
  visible?: boolean;
  /** Cabinet updates per second for the gauge accumulator. Clip keys stay at 60 Hz. */
  gaugeUpdateHz?: 60 | 120;
}

export interface ClearGaugeVisualState {
  /** Number of completely filled stock boxes (0..spec.max). */
  filledBoxes: number;
  /** Fractional fill of the active 544px recessed main bar (0..1). */
  cellFrac: number;
  /** True once the clear box is filled or snapshot.cleared is true. */
  isCleared: boolean;
}

/** `Gauge.xml` quota: boxes needed to clear and boxes available, in units of 100 gauge points. */
export interface GaugeSpec {
  readonly norm: number;
  readonly max: number;
}

type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Logical SEGA Surfboard HUD design resolution. */
export const ARCADE_HUD_WIDTH = 1920;
export const ARCADE_HUD_HEIGHT = 1080;

/** Stock boxes drawn by the HUD; those beyond the chart's `GaugeSpec.max` are hatched as locked. */
export const TOTAL_GAUGE_STOCK_BOXES = 12;

/** Font parameters of the scrolling text casts (`scrollWait#2`, `scrollSpeed#40`), gap in ems. */
export const MARQUEE_PAUSE_MS = 2000;
export const MARQUEE_SPEED_PX_PER_SEC = 40;
const MARQUEE_GAP_EM = 3;

const TWO_PI = Math.PI * 2;
const SONG_CARD_CLIP_WIDTH = 340;

/** Default player title from Trophy.xml (000000, rareType 0). */
const DEFAULT_TROPHY = 'NEW COMER';

const FONT_VEC_TEXT = '700 20px "Noto Sans JP", "Yu Gothic UI", "Segoe UI", sans-serif';
const FONT_VEC_LABEL = '700 13px "Segoe UI", sans-serif';
const FONT_VEC_NUM = '800 24px "Segoe UI", sans-serif';
const FONT_VEC_SMALL_NUM = '700 15px "Segoe UI", sans-serif';
const FONT_VEC_DIFF = '900 26px "Segoe UI", sans-serif';
const FONT_VEC_LEVEL = '900 34px "Segoe UI", sans-serif';
const FONT_VEC_CLEAR = '900 40px "Segoe UI", sans-serif';
const FONT_VEC_BANNER = '900 96px "Segoe UI", sans-serif';

/**
 * Verified row Y offsets in `playing_00.png` (2048x1368) indexed by SDHD difficultyId:
 * 0=BASIC, 1=ADVANCED, 2=EXPERT, 3=MASTER, 4=ULTIMA, 5=WORLD'S END, 6=TUTORIAL.
 */
const DIFFICULTY_ROW_Y: readonly number[] = [0, 189, 379, 569, 1139, 759, 949];

const DIFFICULTY_NAMES: readonly string[] = [
  'BASIC',
  'ADVANCED',
  'EXPERT',
  'MASTER',
  'ULTIMA',
  "WORLD'S END",
  'TUTORIAL',
];

const DIFFICULTY_COLORS: readonly string[] = [
  '#02a076', // BASIC
  '#f07a00', // ADVANCED
  '#d92534', // EXPERT
  '#8c24c9', // MASTER
  '#1b1b24', // ULTIMA
  '#e040fb', // WORLD'S END
  '#e8be24', // TUTORIAL
];

const DIFFICULTY_ACCENTS: readonly string[] = [
  '#26d6a6',
  '#ffae34',
  '#ff5464',
  '#be62ff',
  '#ff1744',
  '#00e5ff',
  '#ffe566',
];

/** CLEAR letters, `C_gauge_box_success_00..04` in `playing_00.png` (y=2, h=70), centred on y=96. */
const CLEAR_LETTER_CROP_X: readonly number[] = [1682, 1748, 1809, 1868, 1937];
const CLEAR_LETTER_CROP_W: readonly number[] = [65, 60, 58, 68, 64];
// L_Playing_gauge_stock_box, cast 4, tracks 6/7 of both stock-in clips.
const STOCK_SCALE = new Float64Array([
  5, 0, 2, 0.20918269455432892, 0.20918269455432892,
  10, 1, 2, -0.10224439948797226, -0.10224439948797226,
]);
const CLEAR_LETTER_CENTERS_X: readonly number[] = [868, 914, 958, 1008, 1059];

// L_Playing_gauge/A_success_disp. Cast 6 has no second texture and
// therefore no A_gauge_up wipe. Its opaque crop switches to gold at key 1.
const BODY_ROWS = 24;
const LETTER_Y = BODY_ROWS * 58;
const LETTER_WIDTH = 319;

export function clearBodyAlpha(frame: number): number {
  const a = Math.max(0, Math.min(1, frame / 5, (25 - frame) / 10));
  return Math.trunc(Math.fround(a) * 255) / 255;
}

/** Modulate by cast colour, then add illumination (SimpleShaderPS.cg 63–72).
 * The input is straight RGBA. Alpha is applied separately at draw time. */
export function lightClearPixels(pixels: Uint8ClampedArray, frame: number, letters: boolean): void {
  let r: number, g: number, b: number;
  if (letters) {
    // Cast 53, inherited by casts 54, 56, 58, 60 and 62 (flag 0x80000).
    const t = Math.max(0, Math.min(1, (frame - 10) / 8));
    const weight = Math.max(0, Math.min(1, (26 - frame) / 8));
    r = Math.trunc(255 * weight);
    g = Math.trunc((255 - 86 * t) * weight);
    b = Math.trunc(255 * (1 - t));
  } else {
    r = g = Math.trunc(255 * Math.min(1, frame / 15));
    b = 0;
  }
  const blue = letters ? 255 : Math.trunc(255 * Math.min(1, (25 - frame) / 10));
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] += r;
    pixels[i + 1] += g;
    pixels[i + 2] = pixels[i + 2] * blue / 255 + b;
  }
}

export function hideBodyAlpha(frame: number): number {
  const a = Math.max(0, Math.min(frame / 7, (15 - frame) / 8));
  return Math.trunc(Math.fround(a) * 255) / 255;
}

// A_success_hide has only tracks 9 and 21 on cast 6. Stop (ac13c0)
// unregisters the previous motion without restoring crop or illumination.
export function lightHidePixels(pixels: Uint8ClampedArray, frame: number, previous: number): void {
  const t = Math.min(1, frame / 7);
  const green = Math.trunc(32 * (1 - t));
  const blue = Math.trunc(255 - 136 * t);
  const yellow = Math.trunc(255 * Math.min(1, previous / 15));
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = yellow;
    pixels[i + 1] = pixels[i + 1] * green / 255 + yellow;
    pixels[i + 2] *= blue / 255;
  }
}

function hideSurface(image: CanvasImageSource) {
  const surface = createSurface(544, 58);
  const ctx = surface?.getContext('2d') as Canvas2DContext | null | undefined;
  if (!surface || !ctx?.getImageData) return null;
  try {
    ctx.drawImage(image, 1190, 231, 544, 58, 0, 0, 544, 58);
    const cyan = ctx.getImageData(0, 0, 544, 58);
    ctx.clearRect(0, 0, 544, 58);
    ctx.drawImage(image, 1190, 293, 544, 58, 0, 0, 544, 58);
    const gold = ctx.getImageData(0, 0, 544, 58);
    const row = ctx.createImageData(544, 58);
    return (frame: number, previous: number) => {
      row.data.set((previous >= 1 ? gold : cyan).data);
      lightHidePixels(row.data, frame, previous);
      ctx.putImageData(row, 0, 0);
      return surface;
    };
  } catch {
    return null;
  }
}

/** Cache the two short colour sequences once, outside the frame loop. */
function clearSheet(image: CanvasImageSource): CanvasImageSource | null {
  const surface = createSurface(544, LETTER_Y + 25 * 70);
  const ctx = surface?.getContext('2d') as Canvas2DContext | null | undefined;
  if (!surface || !ctx?.getImageData) return null;
  ctx.drawImage(image, 1190, 293, 544, 58, 0, 0, 544, 58);
  ctx.drawImage(image, 1682, 2, LETTER_WIDTH, 70, 0, LETTER_Y, LETTER_WIDTH, 70);
  // Custom packs may use cross-origin images without readback permission.
  let body: ImageData, text: ImageData;
  try {
    body = ctx.getImageData(0, 0, 544, 58);
    text = ctx.getImageData(0, LETTER_Y, LETTER_WIDTH, 70);
  } catch {
    return null;
  }
  for (const letters of [false, true]) {
    const source = letters ? text : body;
    const row = ctx.createImageData(source.width, source.height);
    for (let f = 1; f <= (letters ? 25 : BODY_ROWS); f++) {
      row.data.set(source.data);
      lightClearPixels(row.data, f, letters);
      ctx.putImageData(row, 0, (letters ? LETTER_Y : 0) + (f - 1) * row.height);
    }
  }
  return surface;
}

/** Judge counters left to right: `NUM_*` centre X, tint, and the black `DIS_*_zero` cover's X / W. */
const JUDGE_COUNTER_X: readonly number[] = [802, 968, 1135, 1286];
const JUDGE_COUNTER_COLORS: readonly string[] = ['#f0ca22', '#fb8500', '#03d308', '#95a4a9'];
const JUDGE_COVER_X: readonly number[] = [580, 845, 1017, 1190];
const JUDGE_COVER_W: readonly number[] = [250, 150, 150, 150];

/** Stock-count numerals before and after the clear box. */
const STOCK_NUMBER_COLORS: readonly string[] = ['#00ffff', '#ffff53'];

/** Row Y of `common_01.png` rating glyphs; rows below bronze reuse the white one with a tint. */
const RATING_TIERS: ReadonlyArray<readonly [min: number, rowY: number, tint: string | null]> = [
  [17, 168, null],
  [16, 140, null],
  [15.25, 0, null],
  [14.5, 28, null],
  [13.25, 56, null],
  [12, 84, null],
  [10, 112, '#cd7aff'],
  [7, 112, '#ff0012'],
  [4, 112, '#ff9600'],
  [2, 112, '#4be600'],
  [0, 112, '#41afff'],
];
const RATING_ROW_X = 480;
const RATING_ROW_W = 322;
const RATING_ROW_H = 28;

/** Verified trophy plate row Y offsets in `title_rank_00.png` (608x72, stride 75px). */
const TROPHY_RARITY_ROW_Y: Record<ArcadeHudTrophyRarity, number> = {
  normal: 0,
  silver: 150,
  gold: 225,
  platinum: 300,
  rainbow: 375,
};

const FRAME_TEXTURES: Record<ArcadeHudFrameTheme, string> = {
  mate: 'frame_mate',
  verse: 'frame_verse',
  luminous: 'frame_luminous',
  sun: 'frame_sun',
  new: 'frame_new',
};

/** `DIS_skill` crops (208x208) in `skill_data_00.png`. */
const SKILL_CROPS: Record<ArcadeHudSkill, readonly [sx: number, sy: number]> = {
  none: [4, 4],
  boost: [4, 216],
  combo: [428, 216],
  hard: [4, 428],
  brave: [428, 428],
  absolute: [4, 640],
  catastrophy: [428, 640],
};

// L_SkillData.DIS_skill CREF order. DIS_PAT_skill_limit uses the adjacent column.
const CATEGORY_X = [4, 216, 216, 4, 428, 216, 4, 4, 216, 4, 428, 4, 428, 4, 4, 4, 428];
const CATEGORY_Y = [4, 4, 4, 216, 216, 4, 428, 428, 4, 640, 640, 852, 852, 852, 1064, 428, 428];

/** `PAT_version` corner tag X (94x94 at y=1910) in `skill_data_00.png`. */
const SKILL_TAG_X: Record<ArcadeHudFrameTheme, number> = {
  mate: 494, // MAT
  verse: 396, // VRS
  luminous: 298, // LMN
  sun: 200, // SUN
  new: 102, // NEW
};

/** The recordings start it two to three frames after the last judgement. */
const BANNER_DELAY_FRAMES = AWARD_DELAY;
const CLEAR_FLASH_START = [0, 4, 7, 10, 13];

/** ReadyGo lead in chart frames, excluding GameSetup. */
export const INTRO_FRAMES = READY_FRAMES;
// CHU_UI_Playing_01.A_start_skill_out: root 190->255, card and bust 100->255.
const CARD_FILTER = Array.from({ length: 16 }, (_, i) => `brightness(${(190 + 65 * i / 15) / 255})`);
const BUST_FILTER = Array.from({ length: 16 }, (_, i) =>
  `brightness(${(190 + 65 * i / 15) * (100 + 155 * i / 15) / 65025})`);
// C_character_head COLOR runs from black to white during the first ten frames.
const ART_FILTER = Array.from({ length: 11 }, (_, i) => `brightness(${i / 10})`);
// Playing_01 entry keys, relative to each cast's settled position.
const CHARACTER_IN_X = [0, -612, 1, 0, 0, 15, 8, 1, 0, 0, 20, 0, 1, 0, 0];
const AVATAR_IN_X = [10, -358, 2, 0, 0, 24, 41, 2, 0, 0, 30, 0, 2, 0, 0];
const AVATAR_IN_ALPHA = [10, 0, 2, 0, 0, 30, 1, 2, 0, 0];
const AVATAR_LINK_X = [20, -28, 2, 0, 0, 25, 62, 2, 0, 0, 35, 0, 2, 0, 0];
const AVATAR_IN_LENGTH = 35;
const AVATAR_CACHE_FRAMES = 3.5;
const REDUCED_CACHE_MAX_SCALE = 1280 / ARCADE_HUD_WIDTH;
export { INTERRUPT_OUT_FRAME, INTERRUPT_END_FRAME } from './flow.js';

const DEG = Math.PI / 180;
/** Advance of the thousands separator in unscaled digit pixels. */
const COMMA_ADVANCE = 12;

const VEC_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const VEC_JUDGE_LABELS: readonly string[] = ['JUSTICE CRITICAL :', 'JUSTICE :', 'ATTACK :', 'MISS :'];

/** Width of the star strip per `starDifType` (A_WE_level_change, cast 15, track 11). */
const WE_STAR_WIDTHS: readonly number[] = [8, 14, 21, 28, 35, 42, 49, 55, 62, 70];

function hasLevelPlus(song: ArcadeHudSongInfo): boolean {
  return (song.levelDecimal ?? 0) >= 50 || (song.levelDisplay?.includes('+') ?? false);
}

/** Closed-eye frames of the 800-frame `PAT_Face` track. */
function isBlinking(f: number): boolean {
  return (
    (f >= 60 && f < 70) ||
    (f >= 170 && f < 180) ||
    (f >= 380 && f < 390) ||
    (f >= 636 && f < 642) ||
    (f >= 648 && f < 654)
  );
}

/** Copies a sprite rect multiplied by `color`, or returns `null` without an offscreen canvas. */
function tintedCopy(
  img: CanvasImageSource,
  sx: number,
  sy: number,
  w: number,
  h: number,
  color: string,
): CanvasImageSource | null {
  const surface = createSurface(w, h);
  const ctx = surface?.getContext('2d') as Canvas2DContext | null | undefined;
  if (!surface || !ctx) return null;
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  return surface;
}

/** Draws one avatar sprite rotated by `deg` about its pivot, which lands on `(x, y)`. */
function drawPart(
  ctx: Canvas2DContext,
  img: CanvasImageSource,
  sx: number,
  sy: number,
  w: number,
  h: number,
  x: number,
  y: number,
  pivotX: number,
  pivotY: number,
  deg: number,
): void {
  if (deg === 0) {
    ctx.drawImage(img, sx, sy, w, h, x - pivotX, y - pivotY, w, h);
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(deg * DEG);
  ctx.drawImage(img, sx, sy, w, h, -pivotX, -pivotY, w, h);
  ctx.restore();
}

/** Smoothstep ramp between two animation keys. */
function ramp(frame: number, from: number, to: number, a: number, b: number): number {
  const t = frame <= from ? 0 : frame >= to ? 1 : (frame - from) / (to - from);
  return a + (b - a) * t * t * (3 - 2 * t);
}

/** Loops `[0, k1, k2, period]` keys whose first and last values are zero. */
function sway(frame: number, k1: number, v1: number, k2: number, v2: number, period: number): number {
  const f = ((frame % period) + period) % period;
  if (f < k1) return ramp(f, 0, k1, 0, v1);
  if (f < k2) return ramp(f, k1, k2, v1, v2);
  return ramp(f, k2, period, v2, 0);
}

/**
 * Legacy approximation for snapshots that predate gaugeSpec. Current runs get their
 * quota from the map area's gauge set and chart difficulty.
 */
export function resolveGaugeSpec(difficultyId: number, level: number): GaugeSpec {
  const master = difficultyId >= 3;
  if (level >= 13) return master ? GAUGE_31_MASTER : GAUGE_31;
  return master ? GAUGE_32_MASTER : GAUGE_32;
}

const GAUGE_31: GaugeSpec = { norm: 2, max: 9 };
const GAUGE_31_MASTER: GaugeSpec = { norm: 2, max: 10 };
const GAUGE_32: GaugeSpec = { norm: 3, max: 9 };
const GAUGE_32_MASTER: GaugeSpec = { norm: 3, max: 10 };

/**
 * Computes the Clear Gauge visual state (zero heap allocations). `gauge` in `[0..1]` spans
 * `spec.max` stock boxes; the main bar shows the progress within the current box and stays full
 * once every box is filled.
 */
export function computeGaugeState(
  gauge: number,
  cleared: boolean,
  spec: GaugeSpec,
  out: ClearGaugeVisualState,
): ClearGaugeVisualState {
  const g = !Number.isFinite(gauge) || gauge <= 0 ? 0 : gauge >= 1 ? 1 : gauge;
  const units = g * spec.max + 1e-9;
  const filled = Math.min(spec.max, Math.floor(units));
  out.filledBoxes = filled;
  out.cellFrac = filled === spec.max ? 1 : Math.max(0, units - filled);
  out.isCleared = cleared || filled >= spec.norm;
  return out;
}

/**
 * Exact CHUNITHM MATE Clear Gauge box state from raw gauge points: boxes fill at
 * 12,000 / 12,000 / 18,000 x 6 / 24,000 x 2 / 30,000 x 2 points (see `Gauge.xml` + LUMINOUS+ table).
 * `filledBoxes` counts completed boxes up to `spec.max`; `cellFrac` is the fill of the active box
 * (or the completed fraction of the next box, clamped to 1 once every available box is full).
 */
export function computeGaugeVisualStateFromPoints(
  points: number,
  cleared: boolean,
  spec: GaugeSpec,
  out: ClearGaugeVisualState,
): ClearGaugeVisualState {
  const p = !Number.isFinite(points) || points <= 0 ? 0 : points;
  const filled = Math.min(gaugeStockBoxes(p), Math.floor(spec.max));
  let frac = 0;
  if (filled < spec.max) {
    const base = GAUGE_BOX_CUMULATIVE[filled];
    const span = GAUGE_BOX_CUMULATIVE[filled + 1] - base;
    frac = span > 0 ? (p - base) / span : 0;
    if (frac < 0) frac = 0;
    if (frac > 1) frac = 1;
  } else {
    frac = 1;
  }
  out.filledBoxes = filled;
  out.cellFrac = frac;
  out.isCleared = cleared || filled >= spec.norm;
  return out;
}

function resolveSnapshotGaugeState(
  snapshot: SimulationSnapshot,
  spec: GaugeSpec,
  out: ClearGaugeVisualState,
): ClearGaugeVisualState {
  if (typeof snapshot.gaugePoints === 'number' && Number.isFinite(snapshot.gaugePoints)) {
    computeGaugeVisualStateFromPoints(snapshot.gaugePoints, snapshot.cleared, spec, out);
    if (snapshot.gaugeSpec) out.isCleared = snapshot.cleared;
    return out;
  }
  return computeGaugeState(snapshot.gauge, snapshot.cleared, spec, out);
}

/**
 * Computes smooth arcade marquee horizontal scroll offset (in logical pixels) for overflowing text.
 * Returns `0` when `textWidth <= clipWidth` or during pre-roll (`curMs <= 0`) / initial hold pause.
 */
export function computeMarqueeOffset(
  textWidth: number,
  clipWidth: number,
  gap: number,
  curMs: number,
): number {
  if (!Number.isFinite(textWidth) || !Number.isFinite(clipWidth) || textWidth <= clipWidth || clipWidth <= 0) {
    return 0;
  }
  if (!Number.isFinite(curMs) || curMs <= 0) {
    return 0;
  }

  const loopSpan = textWidth + gap;
  const scrollDurationMs = (loopSpan / MARQUEE_SPEED_PX_PER_SEC) * 1000;
  const cycleMs = MARQUEE_PAUSE_MS + scrollDurationMs;
  const cycleTime = curMs % cycleMs;

  if (cycleTime <= MARQUEE_PAUSE_MS) {
    return 0;
  }
  return ((cycleTime - MARQUEE_PAUSE_MS) / 1000) * MARQUEE_SPEED_PX_PER_SEC;
}

/** Downward bob of the avatar and its stand: `A_Avatar_loop`, 0 -> 10 -> 0 px over 120 frames. */
export function computeAvatarBobOffset(curFrame: number): number {
  return Number.isFinite(curFrame) ? sway(curFrame, 60, 10, 60, 10, 120) : 0;
}

/**
 * Resolves the verified row Y offset in `playing_00.png` (2048x1368) for a chart difficulty.
 */
export function resolveDifficultyRowY(difficultyId: number, difficultyName?: string): number {
  if (difficultyName === 'TUTORIAL' || difficultyName === 'Tutorial') return 949;
  if (difficultyName === "WORLD'S END" || difficultyName === "World's End") return 759;
  if (difficultyName === 'ULTIMA' || difficultyName === 'Ultima') return 1139;
  const idx = difficultyId | 0;
  if (idx >= 0 && idx < DIFFICULTY_ROW_Y.length) {
    return DIFFICULTY_ROW_Y[idx];
  }
  return 569; // MASTER fallback
}

function resolveDifficultyIndex(difficultyId: number, difficultyName?: string): number {
  if (difficultyName === 'TUTORIAL' || difficultyName === 'Tutorial') return 6;
  if (difficultyName === "WORLD'S END" || difficultyName === "World's End") return 5;
  if (difficultyName === 'ULTIMA' || difficultyName === 'Ultima') return 4;
  const idx = difficultyId | 0;
  return idx >= 0 && idx < DIFFICULTY_NAMES.length ? idx : 3;
}

const HEADER_SONG_KEYS = [
  'title', 'artist', 'difficultyId', 'difficultyName', 'level', 'levelDecimal', 'levelDisplay',
  'trackNumber', 'jacketImage',
] as const;
const HEADER_OPTION_KEYS = ['speed', 'mirror'] as const;
const WORLD_END_KEYS = ['tag', 'stars'] as const;
const NAME_PLATE_KEYS = [
  'playerName', 'playerLevel', 'rating', 'trophyText', 'trophyRarity', 'teamName', 'ticketName',
  'characterIcon', 'nameplateImage', 'trophyImage',
] as const;
const CHARACTER_CARD_KEYS = ['characterBust', 'skill', 'frameTheme'] as const;
const AVATAR_COSTUME_KEYS = ['skin', 'wear', 'head', 'face', 'item', 'back'] as const;
const CREDIT_KEYS = ['credits'] as const;

class ReducedHudCache {
  readonly header = new HudLayer(0, 0, ARCADE_HUD_WIDTH, 182);
  readonly name = new HudLayer(0, 0, 576, 228);
  readonly character = new HudLayer(0, 220, 603, 303);
  // Leave extra room for the translated entrance and combo effects.
  readonly avatar = new HudLayer(-256, 280, 1024, 820);
  readonly credits = new HudLayer(1472, 1008, 426, 64);
  readonly layers = [this.header, this.name, this.character, this.avatar, this.credits];
  skillLimit = false;
  avatarSample = -Infinity;
  avatarLastFrame = -Infinity;
  avatarAction = '';
  avatarStart = -Infinity;
}

/**
 * Pixel-exact 1920x1080 SEGA Surfboard 2D Arcade Gameplay HUD Renderer.
 *
 * Positions, sizes, tints, crops and animation keys are the values stored in the game's `.srd`
 * layouts (`CHU_UI_Playing_00`, `CHU_UI_Playing_01`, `CHU_UI_PlayerData_00`, `CHU_UI_Common_00`,
 * `CHU_UI_Common_Avatar`). Steady-state `render()` performs zero heap allocations. A vector
 * fallback is drawn when `assetPack` is `null` and visibility is explicitly enabled.
 */
export class ArcadeHudRenderer implements IArcadeHudRenderer {
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: Canvas2DContext | null;
  private assetPack: GameAssetPack | null;
  private visible: boolean;
  private visibleExplicit: boolean;
  private reduced: ReducedHudCache | null = null;

  private widthPx = 0;
  private heightPx = 0;
  private scaleX = 1;
  private scaleY = 1;

  /** Pre-allocated digit scratch buffer (zero per-frame heap allocation). */
  private readonly digitBuf = new Int8Array(16);
  private hudTextures: Record<string, CanvasImageSource> = {};
  private clipAtlas?: HudClipAtlas;
  private readonly gaugeScratch: ClearGaugeVisualState = {
    filledBoxes: 0,
    cellFrac: 0,
    isCleared: false,
  };

  /** Game typeface by point size; empty when the pack has none. */
  private fonts: Partial<Record<14 | 18 | 24 | 32 | 60, HudBitmapFont>> = {};
  private readonly titleText = new HudTextField({ size: 24, color: '#323228' });
  private readonly artistText = new HudTextField({ size: 14, color: '#5a5a50' });
  // T_music_box_jacket_level_world_end: 60 pt at 0.7 with four vertex colours.
  private readonly tagText = new HudTextField({
    size: 60, color: '#6e6d4c', corners: [31, 133, 20, 172, 176, 0, 194, 14, 126, 40, 72, 158],
  });
  private readonly nameText = new HudTextField({ size: 32, color: '#010000' });
  private readonly trophyText = new HudTextField({ size: 32, color: '#000000' });
  private readonly teamText = new HudTextField({ size: 18, color: '#ffffff', outline: true });
  private readonly ticketText = new HudTextField({ size: 14, color: '#ffffff' });
  private readonly creditText = new HudTextField({ size: 18, color: '#ffffff', outline: true });
  private playerNameSource: string | null | undefined = null;
  private playerNameWide = '';
  private teamNameSource = '';
  private teamNameWide = '';
  private credits = -1;
  private creditString = '';

  /** Tinted copies of the judge / stock digit strips, built once per asset pack. */
  private judgeDigits: Array<CanvasImageSource | null> = [];
  private stockDigits: Array<CanvasImageSource | null> = [];
  private hideLight: ReturnType<typeof hideSurface> = null;
  private stoppedClearAge = Infinity;
  private clearLight: CanvasImageSource | null = null;
  private gaugeGlow: CanvasImageSource | null = null;
  private ratingStrips: Array<CanvasImageSource | null> = [];

  /** Cached gradient (created lazily once per context; zero per-frame allocation). */
  private jacketGrad: CanvasGradient | null = null;

  /** Frame at which the ALL JUSTICE / FULL COMBO animation started. */
  private gaugeFrame = -Infinity;
  private gaugeNorm = 0;
  private gaugeMax = 0;
  private displayedBoxes = 0;
  private previousBoxes = 0;
  private readonly gaugeSteps: number;
  private stockFrame = -Infinity;
  private stockWait = 0;
  private barFrame = 0;
  private lastPoints = 0;
  private clearFrame = -Infinity;
  private displayedClear = false;

  private bannerStartFrame = -1;
  private skill: SkillRuntime | null = null;
  private readonly skillName = new HudTextField({ size: 18, color: '#fffbe6' });
  private readonly skillLines = Array.from({ length: 4 }, () => new HudTextField({ size: 14, color: '#2c4056' }));
  private lineCount = 0;
  private skillAge = -1;
  private artSurface: ReturnType<typeof createSurface> = null;
  private artContext: Canvas2DContext | null = null;
  private lastArt: CanvasImageSource | null = null;

  get hasSkillIntro(): boolean {
    const s = this.skill;
    return !!(s && (s.rules.length || s.guards.length || s.keeps.length || s.deathPenalties.length)
      && this.clips?.skillFront && this.clips.skillBack && this.clips.startIn);
  }

  setSkill(skill: SkillRuntime | null): void {
    this.skill = skill;
    this.reduced?.character.invalidate();
    if (!this.ctx) return;
    this.skillName.set(this.ctx, skill?.name ?? '', this.fonts[18]);
    const lines = skill?.description?.split('$n');
    this.lineCount = lines ? Math.min(lines.length, this.skillLines.length) : 0;
    for (let i = 0; i < this.lineCount; i++) this.skillLines[i].set(this.ctx, lines![i], this.fonts[14]);
  }

  private clips: Partial<Record<HudClipName, HudClip>> | null = null;
  private readonly forcedText = new HudTextField({ size: 24, color: '#000000' });
  private readonly clipParams: HudClipParams = {
    difficulty: 0, track: 1, norm: 0,
    paintRole: (ctx, role) => {
      if (role === 'forcedText') {
        this.forcedText.draw(ctx, -this.forcedText.width / 2, -12);
        return;
      }
      const state = this.avatarState;
      if (!state) return;
      const tex = this.hudTextures;
      if (role === 'character' && tex) {
        const art = state.profile?.characterArt === undefined
          ? tex.chara_mate_main ?? tex.chara_main : state.profile.characterArt;
        if (!art) return;
        const mask = tex.chara_mask;
        const work = this.artContext;
        if (work && mask && this.lastArt !== art) {
          work.globalCompositeOperation = 'copy';
          work.drawImage(art, 0, 0, 1080, 1080);
          work.globalCompositeOperation = 'destination-in';
          work.drawImage(mask, 0, 1, 1080, 2, 0, 0, 1080, 1080);
          this.lastArt = art;
        }
        if (this.skillAge < 10) ctx.filter = ART_FILTER[Math.floor(this.skillAge)];
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.lastArt === art && this.artSurface ? this.artSurface : art, -540, -540, 1080, 1080);
      } else if (role === 'skillIcon' && tex?.skill_data_00) {
        this.drawSkillIcon(ctx, tex.skill_data_00, state);
      } else if (role === 'skillName') {
        this.skillName.draw(ctx, 0, 9, Math.min(0.9, 336 / this.skillName.width));
      } else if (role === 'skillDetail') {
        for (let i = 0; i < this.lineCount; i++) {
          const line = this.skillLines[i];
          const scale = Math.min(1, 360 / line.width);
          line.draw(ctx, -line.width * scale / 2, (i - this.lineCount / 2) * 16 + 14, scale);
        }
      }
    },
  };
  /** Figure drawn by the clips' avatar cast; bound once so that drawing stays allocation-free. */
  private readonly avatarMotion = new AvatarMotion();
  private avatarClips: Record<string, HudClip> = {};
  private costume: ArcadeHudAvatarTextures | null = null;
  private readonly avatarParams: HudClipParams = {
    difficulty: 0, track: 1, norm: 0,
    paintRole: (ctx, role, node) => {
      const tex = this.hudTextures;
      const image = this.costume?.[role as keyof ArcadeHudAvatarTextures] ??
        (role === 'skin' ? tex.avatar_skin : role === 'wear' ? tex.avatar_wear :
          role === 'head' ? tex.avatar_head : null);
      if (!image || !node.source) return;
      const r = node.source;
      ctx.drawImage(image, r[0], r[1], r[2] - r[0], r[3] - r[1], -node.px!, -node.py!, node.w!, node.h!);
    },
  };
  private avatarState: ArcadeHudFrameState | null = null;
  private readonly paintClipAvatar = (ctx: Canvas2DContext): void => {
    const tex = this.hudTextures;
    if (tex && this.avatarState) {
      // 0xd06a68 / 0xd06b3d enqueue a separate, non-looping avatar
      // on the clear layer. A seek must use the banner clock too.
      const state = this.avatarState;
      const award = this.avatarClips[state.snapshot.lamp === 'FC' ? 'fullCombo' : 'allJustice'];
      if (award) {
        this.costume = state.profile?.avatarTextures ?? null;
        award.draw(ctx, this.bannerFrame(state), this.avatarParams, null, ctx.globalAlpha);
        this.costume = null;
      } else {
        this.renderAvatarFigure(ctx, state.curFrame, tex, state.profile?.avatarTextures);
      }
    }
  };

  private readonly vectorDigitWidths = new Float64Array(3);
  /** Vector-fallback string caches (updated only when values change -> zero steady-state allocs). */
  private lastVecScore = -1;
  private vecScoreStr = '0';
  private lastVecMaxCombo = -1;
  private vecMaxComboStr = '0';
  private readonly lastVecJudge = [-1, -1, -1, -1];
  private readonly vecJudge = ['', '', '', ''];
  private lastVecSpeedKey = -999;
  private vecSpeedStr = '6.00';
  private lastVecLevelKey = -999;
  private vecLevelStr = '14';
  private lastVecTrack = -1;
  private vecTrackStr = 'TRACK 01';
  private lastVecPlayerLevel = -2;
  private vecPlayerLevelStr = 'Lv.**';
  private lastVecRatingKey = -999;
  private vecRatingStr = '*****';

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options?: ArcadeHudRendererOptions) {
    this.gaugeSteps = options?.gaugeUpdateHz === 60 ? 1 : 2;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d') as Canvas2DContext | null;
    this.assetPack = options?.assetPack ?? null;
    this.prepareTextures();
    this.preparePack();
    if (options?.visible !== undefined) {
      this.visible = options.visible;
      this.visibleExplicit = true;
    } else {
      this.visible = this.assetPack !== null;
      this.visibleExplicit = false;
    }

    if (canvas.width > 0 && canvas.height > 0) {
      this.widthPx = canvas.width;
      this.heightPx = canvas.height;
      this.scaleX = canvas.width / ARCADE_HUD_WIDTH;
      this.scaleY = canvas.height / ARCADE_HUD_HEIGHT;
    }
  }

  setAssetPack(pack: GameAssetPack | null): void {
    this.assetPack = pack;
    this.prepareTextures();
    this.resizeReducedLayers();
    this.preparePack();
    if (!this.visibleExplicit) {
      const nextVisible = pack !== null;
      if (this.visible && !nextVisible) {
        this.clearCanvas();
      }
      this.visible = nextVisible;
    }
  }

  setReduced(reduced: boolean): void {
    const cache = this.reduced;
    if (reduced && !cache) {
      this.reduced = new ReducedHudCache();
      this.resizeReducedLayers();
    } else if (!reduced && cache) {
      for (const layer of cache.layers) layer.dispose();
      this.reduced = null;
    }
  }

  setVisible(visible: boolean): void {
    this.visibleExplicit = true;
    this.visible = visible;
    if (!visible) {
      this.clearCanvas();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  get introLeadMs(): number {
    const lead = INTRO_FRAMES + setupFrames(this.hasSkillIntro);
    return this.visible && this.clips?.startIn ? (lead * 1000) / 60 : 0;
  }

  /** Releases the Canvas2D backing surface when HUD and result overlays are inactive. */
  releaseSurface(): void {
    if (this.widthPx === 0 && this.heightPx === 0 && this.canvas.width === 0 && this.canvas.height === 0) return;
    this.widthPx = 0;
    this.heightPx = 0;
    if (this.canvas.width !== 0) this.canvas.width = 0;
    if (this.canvas.height !== 0) this.canvas.height = 0;
  }

  resize(viewportWidthCss: number, viewportHeightCss: number, dpr = 1): void {
    const safeCssW = Math.max(1, Number.isFinite(viewportWidthCss) ? viewportWidthCss : ARCADE_HUD_WIDTH);
    const safeCssH = Math.max(1, Number.isFinite(viewportHeightCss) ? viewportHeightCss : ARCADE_HUD_HEIGHT);
    const safeDpr = Math.max(1, Number.isFinite(dpr) ? dpr : 1);

    const w = Math.max(1, Math.round(safeCssW * safeDpr));
    const h = Math.max(1, Math.round(safeCssH * safeDpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.widthPx = w;
    this.heightPx = h;

    const rawScaleX = (safeCssW * safeDpr) / ARCADE_HUD_WIDTH;
    const rawScaleY = (safeCssH * safeDpr) / ARCADE_HUD_HEIGHT;
    const uniform = Math.abs(rawScaleX - rawScaleY) <= 1e-3 ? rawScaleX : Math.min(rawScaleX, rawScaleY);
    const scaleX = Math.abs(rawScaleX - rawScaleY) <= 1e-3 ? rawScaleX : uniform;
    const scaleY = Math.abs(rawScaleX - rawScaleY) <= 1e-3 ? rawScaleY : uniform;
    if (scaleX !== this.scaleX || scaleY !== this.scaleY) {
      this.scaleX = scaleX;
      this.scaleY = scaleY;
      this.resizeReducedLayers();
    }
  }

  private resizeReducedLayers(): void {
    const cache = this.reduced;
    if (!cache || !this.ctx) return;
    const sx = Math.min(this.scaleX, REDUCED_CACHE_MAX_SCALE);
    const sy = Math.min(this.scaleY, REDUCED_CACHE_MAX_SCALE);
    cache.header.resize(sx, sy);
    cache.name.resize(sx, sy);
    cache.credits.resize(sx, sy);
    if (this.hudTextures.playing_00) {
      cache.avatar.resize(Math.min(sx, 0.5), Math.min(sy, 0.5));
      if (this.hudTextures.playing_01) cache.character.resize(sx, sy);
      else cache.character.dispose();
    } else {
      cache.character.dispose();
      cache.avatar.dispose();
    }
  }

  render(state: ArcadeHudFrameState): void {
    if (!this.visible || !this.ctx || this.widthPx <= 0 || this.heightPx <= 0) return;
    const ctx = this.ctx;

    // Clear full backing buffer, then set logical 1920x1080 Surfboard transform (centered uniformly off-16:9)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.widthPx, this.heightPx);
    const ox = Math.max(0, (this.widthPx - ARCADE_HUD_WIDTH * this.scaleX) * 0.5);
    const oy = Math.max(0, (this.heightPx - ARCADE_HUD_HEIGHT * this.scaleY) * 0.5);
    ctx.setTransform(this.scaleX, 0, 0, this.scaleY, ox, oy);

    // Update banner pop-in timer
    if (state.snapshot.finished && state.snapshot.finishFrame !== undefined) {
      this.bannerStartFrame = state.snapshot.finishFrame;
    } else if (!state.snapshot.finished || state.curFrame < this.bannerStartFrame) {
      this.bannerStartFrame = -1;
    } else if (this.bannerStartFrame < 0) {
      this.bannerStartFrame = state.curFrame;
    }

    this.skillAge = -1;
    if (!state.practice && !state.snapshot.skillFailed && this.clips?.skillFront && this.clips.skillBack) {
      if (state.snapshot.finished && state.snapshot.afterSkillCount) {
        this.skillAge = this.gaugeResultFrame(state) - SKILL_WAIT;
      } else if (state.snapshot.startSkillCount && state.curFrame < -INTRO_FRAMES) {
        this.skillAge = state.curFrame - SKILL_IN_FRAME;
      }
    }

    const pack = this.assetPack;
    const playing00 = this.hudTextures.playing_00;

    if (pack && playing00) {
      this.renderSurfboardHud(ctx, state, pack, playing00);
    } else {
      this.renderVectorFallbackHud(ctx, state);
    }

    if (!(pack && playing00)) this.renderSequences(ctx, state);
  }

  renderResultHeader(ctx: Canvas2DContext, state: ArcadeHudFrameState): void {
    const playing = this.hudTextures.playing_00;
    if (playing && this.assetPack) {
      this.renderSurfboardHeader(ctx, state, playing, this.hudTextures, true);
      this.renderTopLeftNamePlate(ctx, state, this.hudTextures);
    } else {
      this.renderVectorFallbackHud(ctx, state, true);
    }
  }

  renderResultAvatar(ctx: Canvas2DContext, state: ArcadeHudFrameState, action: string, age: number): void {
    const textures = this.hudTextures;
    if (!textures || state.profile?.showCharacterWing === false) return;
    const clip = this.avatarClips[action];
    const idle = this.avatarClips.idle;
    const props = state.profile?.avatarTextures;
    if (clip && age < clip.length) {
      this.costume = props ?? null;
      clip.draw(ctx, age, this.avatarParams, null, ctx.globalAlpha);
    } else if (idle) {
      this.costume = props ?? null;
      idle.draw(ctx, Math.max(0, age - (clip?.length ?? 0)) % Math.max(1, idle.length),
        this.avatarParams, null, ctx.globalAlpha);
    } else {
      this.renderAvatarFigure(ctx, age, textures, props);
    }
    this.costume = null;
  }

  reset(): void {
    this.avatarMotion.reset();
    this.reduced?.avatar.invalidate();
    this.gaugeFrame = -Infinity;
    this.bannerStartFrame = -1;
    this.clearCanvas();
  }

  dispose(): void {
    this.reset();
    this.setReduced(false);
    this.assetPack = null;
    this.prepareTextures();
    this.artContext = this.artSurface = this.avatarState = null;
    this.ctx = null;
    this.jacketGrad = null;
    this.preparePack();
  }

  /** Builds everything derived from the asset pack: fonts and tinted digit strips. */
  private preparePack(): void {
    this.avatarMotion.reset();
    const fonts = this.assetPack?.hudLayout?.fonts;
    this.fonts = {};
    for (const size of [14, 18, 24, 32, 60] as const) {
      const data = fonts?.[size];
      if (data) this.fonts[size] = new HudBitmapFont(data);
    }
    const playing00 = this.hudTextures.playing_00;
    // C_gauge_eff_00 has ARGB (255, 255, 255, 93). The last channel tints blue.
    this.hideLight = playing00 ? hideSurface(playing00) : null;
    this.clearLight = playing00 ? clearSheet(playing00) : null;
    this.gaugeGlow = playing00 ? tintedCopy(playing00, 1592, 45, 82, 4, '#ffff5d') : null;
    this.judgeDigits = JUDGE_COUNTER_COLORS.map((c) =>
      playing00 ? tintedCopy(playing00, 1187, 41, 138, 14, c) : null,
    );
    this.stockDigits = STOCK_NUMBER_COLORS.map((c) =>
      playing00 ? tintedCopy(playing00, 1186, 157, 189, 20, c) : null,
    );
    const common01 = this.hudTextures.common_01;
    this.ratingStrips = RATING_TIERS.map(([, rowY, tint]) =>
      common01 && tint ? tintedCopy(common01, RATING_ROW_X, rowY, RATING_ROW_W, RATING_ROW_H, tint) : null,
    );
    this.setSkill(this.skill);
    if (this.ctx && this.hudTextures.chara_mask && !this.artSurface) {
      this.artSurface = createSurface(1080, 1080);
      this.artContext = this.artSurface?.getContext('2d') as Canvas2DContext | null;
    }
    this.lastArt = null;
    if (this.ctx && this.assetPack?.hudLayout?.clips) this.forcedText.set(this.ctx, 'ゲームを強制終了します', this.fonts[24]);
    this.avatarClips = {};
    const layout = this.assetPack?.hudLayout;
    const avatarAtlas = this.assetPack && getHudAvatarAtlas(this.assetPack);
    const avatarImage = this.hudTextures.avatar;
    if (layout?.avatarMotions && layout.avatarSprites && (avatarAtlas || avatarImage)) {
      for (const [name, pose] of Object.entries(layout.avatarMotions)) {
        if (pose.clip) this.avatarClips[name] = new HudClip(pose.clip, avatarAtlas?.rects ?? layout.avatarSprites,
          avatarImage, null, avatarAtlas ?? undefined);
      }
    }
    this.clips = createHudClips(layout?.clips, this.hudTextures.clips, this.clipAtlas);
  }

  private prepareTextures(): void {
    this.hudTextures = {};
    this.clipAtlas = undefined;
    if (!this.assetPack) return;
    const { hudTextures, hudLayout, hudClipAtlas } = this.assetPack;
    const avatarAtlas = getHudAvatarAtlas(this.assetPack);
    this.clipAtlas = hudClipAtlas ?? (hudLayout?.clips && hudTextures.clips
      ? prepareHudAtlas(hudLayout.clips.sprites, hudTextures.clips) ?? undefined : undefined);
    for (const [key, image] of Object.entries(hudTextures)) {
      if ((key === 'avatar' && avatarAtlas) || (key === 'clips' && this.clipAtlas)) continue;
      this.hudTextures[key] = prepareCanvasImage(image);
    }
  }

  private clearCanvas(): void {
    if (this.ctx && this.widthPx > 0 && this.heightPx > 0) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.widthPx, this.heightPx);
    }
  }

  // ============================================================================
  // Zero-GC Digit Extraction Helpers
  // ============================================================================

  /** Writes non-negative integer digits left-to-right into `this.digitBuf` and returns count. */
  private fillIntDigits(value: number, minDigits = 1, maxDigits = 10): number {
    let n = value <= 0 || !Number.isFinite(value) ? 0 : Math.floor(value);
    let len = 0;
    do {
      this.digitBuf[len++] = n % 10;
      n = Math.floor(n / 10);
    } while (n > 0 && len < maxDigits);

    while (len < minDigits && len < maxDigits) {
      this.digitBuf[len++] = 0;
    }

    // Reverse in-place so index 0 is most-significant digit
    for (let i = 0, j = len - 1; i < j; i++, j--) {
      const tmp = this.digitBuf[i];
      this.digitBuf[i] = this.digitBuf[j];
      this.digitBuf[j] = tmp;
    }
    return len;
  }

  /** Writes the digits of `value * 100` (at least three) into `this.digitBuf`. */
  private fillHundredths(value: number): number {
    return this.fillIntDigits(Math.round(Math.max(0, value) * 100), 3, 6);
  }

  // ============================================================================
  // Surfboard Sprite-Sheet HUD Rendering (1920x1080)
  // ============================================================================

  private renderSurfboardHud(
    ctx: Canvas2DContext,
    state: ArcadeHudFrameState,
    pack: GameAssetPack,
    playing00: CanvasImageSource,
  ): void {
    const { profile } = state;
    const tex = this.hudTextures;

    if (this.renderCachedHeader(ctx, state, playing00)) {
      this.renderTopCenterPanel(ctx, state, playing00, tex);
    } else {
      this.renderSurfboardHeader(ctx, state, playing00, tex);
    }
    if (profile?.showCharacterWing !== false) {
      const skillWindow = !!state.snapshot.startSkillCount && !state.practice &&
        !!this.clips?.skillFront && !!this.clips.skillBack;
      const start = playingHudStartFrame(skillWindow);
      const age = state.curFrame - start;
      const motions = pack.hudLayout?.avatarMotions;
      if (motions) this.avatarMotion.update(motions, state.curFrame, state.snapshot, start);
      if (age >= 0) {
        if (!this.renderCachedCharacter(ctx, state, tex, age)) {
          const entering = age < 20;
          if (entering) {
            ctx.save();
            ctx.translate(sampleClipTrack(CHARACTER_IN_X, age), 0);
          }
          this.renderCharacterCard(ctx, profile, tex, state);
          if (entering) ctx.restore();
        }
        // Playing_01 continues A_Avatar_out behind Playing_00's dimmer.
        const exit = state.snapshot.finished ? state.curFrame - this.bannerStartFrame : -1;
        if (age > 10 && exit < 80 && (!motions || this.avatarMotion.currentAction)) {
          this.renderAvatar(ctx, state.curFrame, tex, profile?.avatarTextures, age, exit);
        }
      }
    }
    this.renderCredits(ctx, profile, tex.common_01);
    this.renderSequences(ctx, state);
    // The name plate stays above the end sequence's dimmer
    this.renderName(ctx, state, tex);
  }

  private renderSurfboardHeader(
    ctx: Canvas2DContext, state: ArcadeHudFrameState, playing00: CanvasImageSource,
    tex: Record<string, CanvasImageSource>, result = false,
  ): void {
    this.renderSurfboardWings(ctx, state.song, playing00);
    this.renderCenterBacking(ctx, playing00);
    this.renderTopCenterPanel(ctx, state, playing00, tex, result);
    this.renderTopRightSongCard(ctx, state, playing00);
  }

  private renderSurfboardWings(ctx: Canvas2DContext, song: ArcadeHudSongInfo, playing00: CanvasImageSource): void {
    // Top difficulty wings (the left one is squeezed from 598 to 586 px in the layout)
    const diffRowY = resolveDifficultyRowY(song.difficultyId, song.difficultyName);
    ctx.drawImage(playing00, 0, diffRowY, 598, 182, 0, 0, 586, 182);
    ctx.drawImage(playing00, 598, diffRowY, 586, 182, 1334, 0, 586, 182);
  }

  private renderCenterBacking(ctx: Canvas2DContext, playing00: CanvasImageSource): void {
    ctx.drawImage(playing00, 1186, 576, 16, 152, 568, 36, 16, 128);
    ctx.drawImage(playing00, 1203, 576, 6, 152, 584, 36, 752, 128);
    ctx.drawImage(playing00, 1210, 576, 16, 152, 1336, 36, 16, 128);
    ctx.drawImage(playing00, 2, 1330, 764, 36, 578, 0, 764, 36);
  }

  private renderCachedHeader(ctx: Canvas2DContext, state: ArcadeHudFrameState, playing00?: CanvasImageSource): boolean {
    const layer = this.reduced?.header;
    if (!layer?.available) return false;
    layer.watch(state.song, HEADER_SONG_KEYS);
    layer.watch(state.options, HEADER_OPTION_KEYS, HEADER_SONG_KEYS.length);
    layer.watch(state.song.worldsEnd, WORLD_END_KEYS, HEADER_SONG_KEYS.length + HEADER_OPTION_KEYS.length);
    const work = layer.begin();
    if (work) {
      if (playing00) {
        this.renderSurfboardWings(work, state.song, playing00);
        this.renderCenterBacking(work, playing00);
        this.renderTopRightSongCard(work, state, playing00, NaN);
      } else {
        const diffIdx = resolveDifficultyIndex(state.song.difficultyId, state.song.difficultyName);
        this.renderVectorWings(work, diffIdx);
        this.renderVectorSongCard(work, state, diffIdx, NaN);
      }
    }
    layer.draw(ctx);
    // The layer holds only text that fits. Longer text scrolls on top.
    if (this.titleText.width * 0.9 > SONG_CARD_CLIP_WIDTH) this.renderTitle(ctx, state.song.title, state.curMs);
    if (this.artistText.width > SONG_CARD_CLIP_WIDTH) this.renderArtist(ctx, state.song.artist, state.curMs);
    return true;
  }

  /** Frame of the running ALL JUSTICE / FULL COMBO animation, or -1. */
  private bannerFrame(state: ArcadeHudFrameState): number {
    const { finished, lamp } = state.snapshot;
    if (!finished || state.snapshot.skillFailed || (lamp !== 'AJC' && lamp !== 'AJ' && lamp !== 'FC')) return -1;
    const frame = state.curFrame - this.bannerStartFrame - BANNER_DELAY_FRAMES;
    const clip = lamp === 'FC' ? this.clips?.fullCombo : this.clips?.allJustice;
    // Only the vector fallback ends at the main group fade (key 190).
    return frame >= 0 && frame < (clip?.length ?? 190) ? frame : -1;
  }

  /** End-state clock, separate from the during-play quota crossing. */
  private gaugeResultFrame(state: ArcadeHudFrameState): number {
    const { finished, lamp, skillFailed } = state.snapshot;
    if (!finished || this.bannerStartFrame < 0) return -1;
    const age = state.curFrame - this.bannerStartFrame;
    if (skillFailed) return age;
    const clip = lamp === 'FC' ? this.clips?.fullCombo : this.clips?.allJustice;
    return age - gaugeDelay(state.snapshot, clip?.length);
  }

  private drawClearFlash(ctx: Canvas2DContext, sheet: CanvasImageSource, frame: number): void {
    if (frame < 0 || frame >= 70) return;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 5; i++) {
      let t = frame - CLEAR_FLASH_START[i];
      if (t >= 37) t -= 37;
      if (t <= 0 || t >= 20) continue;
      const scale = 1 + 0.1 * t / 20;
      const w = CLEAR_LETTER_CROP_W[i];
      ctx.globalAlpha = Math.min(t / 5, (20 - t) / 15);
      ctx.drawImage(sheet, CLEAR_LETTER_CROP_X[i], 2, w, 70,
        CLEAR_LETTER_CENTERS_X[i] - 0.5 * w * scale, 96 - 35 * scale, w * scale, 70 * scale);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** `ARE YOU READY?` / `START!!` ahead of the song and the lamp banner after its last note. */
  private renderSequences(ctx: Canvas2DContext, state: ArcadeHudFrameState): void {
    if (state.snapshot.skillFailed) {
      const age = state.curFrame - this.bannerStartFrame;
      if (age >= 0 && age < INTERRUPT_END_FRAME && !state.practice) {
        const out = age >= INTERRUPT_OUT_FRAME;
        const clip = state.snapshot.trackSkipped
          ? (out ? this.clips?.skipOut : this.clips?.skipIn)
          : (out ? this.clips?.deathOut : this.clips?.deathIn);
        if (clip) {
          ctx.save();
          ctx.imageSmoothingQuality = 'high';
          clip.draw(ctx, out ? age - INTERRUPT_OUT_FRAME : Math.min(age, clip.length), this.clipParams);
          ctx.restore();
        }
      }
      return;
    }
    if (this.skillAge >= 0 && this.skillAge < SKILL_WINDOW) {
      this.avatarState = state;
      this.clips?.skillBack?.draw(ctx, this.skillAge, this.clipParams);
      this.clips?.skillRings?.draw(ctx, this.skillAge, this.clipParams);
      this.clips?.skillFront?.draw(ctx, this.skillAge, this.clipParams);
      return;
    }
    const banner = this.bannerFrame(state);
    const intro = state.curFrame + INTRO_FRAMES;
    if (banner < 0 && !(intro >= 0 && state.curFrame < 0)) return;
    const allJustice = state.snapshot.lamp !== 'FC';
    if (!this.clips) {
      if (banner >= 0) this.renderVectorBanner(ctx, banner, allJustice);
      return;
    }
    const { song, profile } = state;
    const params = this.clipParams;
    params.difficulty = resolveDifficultyIndex(song.difficultyId, song.difficultyName);
    params.track = song.trackNumber ?? 1;
    params.norm = state.snapshot.gaugeSpec?.norm ?? resolveGaugeSpec(song.difficultyId, song.level).norm;
    this.avatarState = state;
    if (banner >= 0) {
      const clip = allJustice ? this.clips.allJustice : this.clips.fullCombo;
      clip?.draw(ctx, banner, params, profile?.showCharacterWing !== false ? this.paintClipAvatar : null);
    } else {
      const out = state.curFrame + READY_OUT_FRAMES;
      if (out < 0) this.clips.startIn?.draw(ctx, intro, params);
      else this.clips.startOut?.draw(ctx, out, params);
    }
  }

  private judgeCount(counts: ArcadeHudFrameState['snapshot']['counts'], index: number): number {
    if (index === 0) return counts.jhv + counts.jcr;
    return index === 1 ? counts.jus : index === 2 ? counts.atk : counts.mis;
  }

  /**
   * PlayMusicInfoObject 0xd07360, normal play. The counter at +0x2e4 decrements once per update (0x7dfa70).
   * A seek has no intervening snapshot history, so initialize at the sampled value.
   */
  private updateGauge(frame: number, gauge: ClearGaugeVisualState, spec: GaugeSpec, points: number): void {
    // The logic runs at 60 or 120 Hz (0xd0f15d). Keep timestamps in clip frames.
    const now = Math.floor(frame * this.gaugeSteps) / this.gaugeSteps;
    const dt = now - this.gaugeFrame;
    const boxes = gauge.filledBoxes;
    const full = boxes === spec.max;
    const target = full ? 1000 : Math.fround(Math.fround(1000 /
      (GAUGE_BOX_CUMULATIVE[boxes + 1] - GAUGE_BOX_CUMULATIVE[boxes])) *
      Math.max(0, Math.floor(points + 1e-6) - GAUGE_BOX_CUMULATIVE[boxes]));
    const reset = dt < 0 || dt > 25 || this.gaugeNorm !== spec.norm || this.gaugeMax !== spec.max ||
      (dt === 0 && this.stockWait === 0 && (this.lastPoints !== points || this.displayedClear !== gauge.isCleared));
    this.gaugeFrame = now;
    if (reset) {
      this.gaugeMax = spec.max;
      this.gaugeNorm = spec.norm;
      this.displayedBoxes = this.previousBoxes = boxes;
      this.stockFrame = this.clearFrame = -Infinity;
      this.displayedClear = gauge.isCleared;
      this.stockWait = 0;
      this.barFrame = target;
      this.lastPoints = points;
      return;
    }
    if (!dt) return;
    let steps = dt * this.gaugeSteps;
    if (this.stockWait > 0) {
      // d07b54 updates only the internal value. The layer is sampled on the next normal update.
      steps = (now - this.stockFrame) * this.gaugeSteps - this.stockWait;
      if (steps <= 0) return;
      this.stockWait = 0;
      if (this.displayedBoxes > this.previousBoxes && this.displayedBoxes < spec.max) {
        this.barFrame = 0;
      }
    }
    if (boxes !== this.displayedBoxes) {
      this.previousBoxes = this.displayedBoxes;
      this.displayedBoxes = boxes;
      this.stockFrame = now;
      // Even normal stock uses the success clip's end frame (0xd07755).
      this.stockWait = boxes > this.previousBoxes ? 25 : 15;
      this.barFrame = 1000;
    } else if (points < this.lastPoints || target <= this.barFrame) {
      this.barFrame = target;
    } else {
      for (let i = 0; i < steps && this.barFrame < target; i++) {
        const diff = Math.fround(target - this.barFrame);
        const step = Math.fround(20 + Math.fround(diff * Math.fround(0.01)));
        this.barFrame = Math.min(target, Math.fround(this.barFrame + step));
      }
    }
    this.lastPoints = points;
    if (this.displayedClear !== gauge.isCleared) {
      // Sample-and-hold between HUD updates, even when the caller skips rendering.
      if (this.displayedClear) this.stoppedClearAge = Math.max(0, now - this.clearFrame - 1 / this.gaugeSteps);
      this.displayedClear = gauge.isCleared;
      this.clearFrame = now;
    }
  }

  private renderTopCenterPanel(
    ctx: Canvas2DContext,
    state: ArcadeHudFrameState,
    playing00: CanvasImageSource,
    tex: Record<string, CanvasImageSource>,
    result = false,
  ): void {
    const { snapshot, song, profile } = state;

    // Labels whose count is zero are covered in black.
    ctx.fillStyle = '#000000';
    for (let i = 0; i < 4; i++) {
      const count = this.judgeCount(snapshot.counts, i);
      if (count === 0) {
        ctx.fillRect(JUDGE_COVER_X[i], 13, JUDGE_COVER_W[i], 14);
        continue;
      }
      const strip = this.judgeDigits[i];
      const len = this.fillIntDigits(count, 1, 5);
      let x = JUDGE_COUNTER_X[i] - (len * 10 + 2) * 0.5;
      for (let k = 0; k < len; k++, x += 10) {
        const sx = 14 * this.digitBuf[k];
        if (strip) ctx.drawImage(strip, sx, 0, 12, 14, x, 13, 12, 14);
        else ctx.drawImage(playing00, 1187 + sx, 41, 12, 14, x, 13, 12, 14);
      }
    }

    // Gauge bar, drawn before the theme frame so that it shows through its cut-out. The fill
    // texture is anchored to the leading edge.
    const spec = snapshot.gaugeSpec ?? resolveGaugeSpec(song.difficultyId, song.level);
    // The score tracker already knows the outcome. Reveal the grouped points at d02a8c / d03687.
    const before = snapshot.beforeAfterPoints;
    const holding = !result && !!snapshot.afterSkillCount && before !== undefined &&
      this.gaugeResultFrame(state) < SKILL_WAIT + SKILL_APPLY;
    const entering = !result && state.curFrame < SKILL_IN_FRAME + SKILL_APPLY && !!snapshot.startSkillCount;
    const points = entering ? 0 : holding ? before : snapshot.gaugePoints;
    const gauge = entering || holding
      ? computeGaugeVisualStateFromPoints(points!, false, spec, this.gaugeScratch)
      : resolveSnapshotGaugeState(snapshot, spec, this.gaugeScratch);
    if (!result && points !== undefined && Number.isFinite(points)) {
      if (snapshot.skillFailed) this.gaugeFrame = -Infinity;
      this.updateGauge(state.curFrame, gauge, spec, points);
      gauge.filledBoxes = this.displayedBoxes;
      gauge.cellFrac = this.barFrame / 1000;
      gauge.isCleared = this.displayedClear;
    } else {
      this.gaugeFrame = this.stockFrame = this.clearFrame = -Infinity;
    }
    const age = state.curFrame - this.clearFrame;
    const gold = gauge.isCleared ? age >= 11 : age < 8;
    ctx.fillStyle = '#1e1e1e';
    ctx.fillRect(660, 60, 600, 80);
    const fillW = 544 * gauge.cellFrac;
    if (fillW >= 0.5) {
      ctx.drawImage(playing00, 1734 - fillW, gold ? 293 : 231, fillW, 58, 689, 70, fillW, 58);
    }
    const flash = gauge.isCleared ? Math.floor(age) : Infinity;
    if (!gauge.isCleared && age > 0 && age < 15 && this.hideLight) {
      ctx.globalAlpha = hideBodyAlpha(age);
      ctx.drawImage(this.hideLight(age, this.stoppedClearAge), 689, 70);
      ctx.globalAlpha = 1;
    }
    if (flash >= 1 && flash <= BODY_ROWS) {
      ctx.globalAlpha = clearBodyAlpha(flash);
      if (this.clearLight) ctx.drawImage(this.clearLight, 0, (flash - 1) * 58, 544, 58, 689, 70, 544, 58);
      else ctx.drawImage(playing00, 1190, 293, 544, 58, 689, 70, 544, 58);
      ctx.globalAlpha = 1;
    }
    if (fillW > 0) {
      // A_gauge_up, tracks 0 and 6. The 83px glow expands to full size at key 147.
      const f = gauge.cellFrac * 1000;
      const glowW = 83 * Math.min(1, f / 147);
      const glowX = 982 + (f < 147 ? -293 - 3 * f / 147 : -296 + 464 * (f - 147) / 853);
      ctx.globalCompositeOperation = 'lighter';
      if (this.gaugeGlow) ctx.drawImage(this.gaugeGlow, glowX, 70, glowW, 58);
      else ctx.drawImage(playing00, 1592, 45, 82, 4, glowX, 70, glowW, 58);
      ctx.globalCompositeOperation = 'source-over';
    }

    const frame = tex[FRAME_TEXTURES[profile?.frameTheme ?? 'mate']] ?? tex.frame_mate;
    if (frame) ctx.drawImage(frame, 0, 0, 764, 140, 578, 36, 764, 140);

    this.renderStockBoxes(ctx, playing00, gauge.filledBoxes, spec);
    this.drawScoreDigits(ctx, playing00, snapshot.maxCombo, 905, false);
    this.drawScoreDigits(ctx, playing00, snapshot.score, 1150, true);

    // Exclusively own the result casts (35..69) once their animation starts. This also
    // covers the blue FAILED illumination and the CrossEff flipbooks absent in older packs.
    if (result) {
      if (snapshot.cleared && !snapshot.skillFailed) {
        for (let i = 0; i < CLEAR_LETTER_CROP_X.length; i++) {
          const w = CLEAR_LETTER_CROP_W[i];
          ctx.drawImage(playing00, CLEAR_LETTER_CROP_X[i], 2, w, 70,
            CLEAR_LETTER_CENTERS_X[i] - w / 2, 61, w, 70);
        }
      } else {
        ctx.drawImage(playing00, 1682, 74, 216, 64, 856, 70, 216, 64);
      }
      return;
    }

    if (snapshot.finished && this.clips && !state.practice) {
      const game = this.gaugeResultFrame(state);
      const result = state.curFrame - (snapshot.skillFailed
        ? this.bannerStartFrame + INTERRUPT_OUT_FRAME
        : state.resultAt ?? (this.bannerStartFrame + resultDelay(snapshot)));
      // d03463 selects the game clip once, before d03687 credits the bonus.
      // d0252a makes a separate result decision using the updated gauge.
      const preBonus = result < 0 && snapshot.afterSkillCount && before !== undefined;
      const success = !snapshot.skillFailed && (preBonus
        ? Math.trunc(before * 100) >= Math.trunc(gaugeThresholdPoints(spec.norm * 100) * 100)
        : snapshot.cleared);
      const clip = result >= 0
        ? (success ? this.clips.resultSuccess : this.clips.resultFailed)
        : (success ? this.clips.gameSuccess : this.clips.gameFailed);
      if (clip && (game >= 0 || result >= 0)) {
        clip.draw(ctx, Math.min(clip.length, result >= 0 ? result : game), this.clipParams);
        return;
      }
    }
    if (gauge.isCleared || (age < 15 && !snapshot.finished)) {
      // A_success_disp / A_success_hide. The second letter starts at x = -3.
      const letterAge = gauge.isCleared ? age : this.stoppedClearAge;
      const spread = Math.min(1, letterAge / 7);
      const letterFrame = Math.max(1, Math.floor(letterAge));
      ctx.globalAlpha = gauge.isCleared ? Math.min(1, age / 5) : 1 - age / 15;
      for (let i = 0; i < CLEAR_LETTER_CROP_X.length; i++) {
        const w = CLEAR_LETTER_CROP_W[i];
        const from = i === 1 ? 957 : 960;
        const x = from + (CLEAR_LETTER_CENTERS_X[i] - from) * spread - w * 0.5;
        if (this.clearLight && letterFrame <= 25) {
          ctx.drawImage(this.clearLight, CLEAR_LETTER_CROP_X[i] - 1682, LETTER_Y + (letterFrame - 1) * 70, w, 70, x, 61, w, 70);
        } else {
          ctx.drawImage(playing00, CLEAR_LETTER_CROP_X[i], 2, w, 70, x, 61, w, 70);
        }
      }
      ctx.globalAlpha = 1;
    } else if (snapshot.finished) {
      const f = this.gaugeResultFrame(state);
      if (f <= 0) return;
      // L_Playing_gauge, A_game_failed casts 36 and 37. The parent is at y=96.
      ctx.globalAlpha = Math.min(1, f / 15);
      ctx.drawImage(playing00, 1682, 74, 216, 64, 856, 62 + 8 * Math.min(1, f / 10), 216, 64);
      if (f > 10 && f < 30) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = (150 / 255) * Math.min((f - 10) / 8, (30 - f) / 12);
        ctx.drawImage(playing00, 1682, 74, 216, 64, 856, 70, 216, 64);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = 1;
    }
    if (gauge.isCleared && snapshot.finished) this.drawClearFlash(ctx, playing00, this.gaugeResultFrame(state));
  }

  /** `L_Playing_gauge_stock_box` instances: 37 px pitch from x=741, centred on y=153. */
  private renderStockBoxes(
    ctx: Canvas2DContext,
    playing00: CanvasImageSource,
    filled: number,
    spec: GaugeSpec,
  ): void {
    for (let i = 0; i < TOTAL_GAUGE_STOCK_BOXES; i++) {
      const x = 709 + 37 * i;
      if (i >= spec.max) {
        ctx.drawImage(playing00, 1446, 179, 64, 46, x - 1, 129, 64, 46);
        continue;
      }
      const clearBox = i >= spec.norm - 1;
      ctx.drawImage(playing00, clearBox ? 1316 : 1186, 179, 64, 46, x, 130, 64, 46);
      const age = this.stockFrame === -Infinity ? Infinity : this.gaugeFrame - this.stockFrame;
      const entering = i < filled && i >= this.previousBoxes && age < 10;
      const leaving = i >= filled && i < this.previousBoxes && age < 14;
      if (i < filled || leaving) {
        let scale = 1;
        if (entering) scale = sampleClipTrack(STOCK_SCALE, age);
        if (leaving) {
          ctx.globalAlpha = Math.min(1, (14 - age) / 9);
          scale = age < 5 ? 1 + 0.15 * age / 5 : 1.15 * ctx.globalAlpha;
        }
        if (scale > 0) ctx.drawImage(playing00, clearBox ? 1381 : 1251, 179, 64, 46,
          x + 32 * (1 - scale), 130 + 23 * (1 - scale), 64 * scale, 46 * scale);
        if (leaving) {
          // A_gauge_stock_hide also animates additive sibling 5, with its own alpha ramp.
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.min(age / 5, (14 - age) / 9);
          ctx.drawImage(playing00, clearBox ? 1381 : 1251, 179, 64, 46,
            x + 32 * (1 - scale), 130 + 23 * (1 - scale), 64 * scale, 46 * scale);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
        }
      }
      if (i === spec.norm - 1) ctx.drawImage(playing00, 1377, 157, 51, 20, x + 15.5, 122, 51, 20);
      // C_eff is a sibling of the box group and precedes the stock numerals.
      if (i >= this.previousBoxes && i < filled) {
        const effect = clearBox ? this.clips?.stockSuccess : this.clips?.stockNormal;
        if (effect && age < effect.length) {
          ctx.save();
          ctx.translate(x + 32, 153);
          effect.draw(ctx, age, this.clipParams);
          ctx.restore();
        }
      }
    }
    if (filled === 0) return;

    const clearBox = filled >= spec.norm;
    const strip = this.stockDigits[clearBox ? 1 : 0];
    const len = this.fillIntDigits(filled, 1, 2);
    const cx = 741 + 37 * (filled - 1) + (clearBox ? -2 : -5);
    const y = (clearBox ? 149 : 153) - 10;
    let x = cx - (len * 11 + 7) * 0.5;
    for (let k = 0; k < len; k++, x += 11) {
      const sx = 19 * this.digitBuf[k];
      if (strip) ctx.drawImage(strip, sx, 0, 18, 20, x, y, 18, 20);
      else ctx.drawImage(playing00, 1186 + sx, 157, 18, 20, x, y, 18, 20);
    }
  }

  private renderTopRightSongCard(
    ctx: Canvas2DContext,
    state: ArcadeHudFrameState,
    playing00: CanvasImageSource,
    marqueeMs = state.curMs,
  ): void {
    const { options, song } = state;

    // Option bar; its values are tinted 0xC8, which on the black bar equals a 0xC8 alpha
    ctx.drawImage(playing00, 1187, 2, 489, 36, 1362, 0, 489, 36);
    ctx.globalAlpha = 200 / 255;
    if (options.speed === 'SONIC') {
      ctx.drawImage(playing00, 1263, 58, 54, 16, 1508, 13, 54, 16);
    } else {
      const len = this.fillHundredths(options.speed);
      let x = 1527 - (len * 10 + 8) * 0.5;
      for (let k = 0; k < len; k++) {
        if (k === len - 2) {
          ctx.drawImage(playing00, 1335, 47, 6, 8, x + 2, 23, 6, 8);
          x += 6;
        }
        ctx.drawImage(playing00, 1187 + 14 * this.digitBuf[k], 41, 12, 14, x, 13, 12, 14);
        x += 10;
      }
    }
    ctx.drawImage(playing00, options.mirror ? 1187 : 1225, 58, 36, 16, 1768, 13, 36, 16);
    ctx.globalAlpha = 1;

    this.renderJacket(ctx, song, 1373, 51, 116);

    const trackLen = this.fillIntDigits(song.trackNumber ?? 1, 1, 2);
    for (let k = 0; k < trackLen; k++) {
      ctx.drawImage(playing00, 1344 + 16 * this.digitBuf[k], 60, 14, 18, 1572 + k * 12, 47, 14, 18);
    }

    if (song.worldsEnd) {
      // 0xd05d37..0xd05dc9 hides the number and shows the tag and A_WE_level_change at starDifType.
      const w = WE_STAR_WIDTHS[Math.max(0, Math.min(9, song.worldsEnd.stars | 0))];
      ctx.drawImage(playing00, 1590, 57, w, 16, 1765, 44, w, 16);
      this.tagText.set(ctx, song.worldsEnd.tag, this.fonts[60]);
      this.tagText.draw(ctx, 1799 - this.tagText.width * 0.35, 66 + (this.fonts[60]?.ascent ?? 53) * 0.7, 0.7);
    } else {
      const levelLen = this.fillIntDigits(song.level, 1, 2);
      const levelX = 1798 - (levelLen * 24 + 4) * 0.5;
      for (let k = 0; k < levelLen; k++) {
        ctx.drawImage(playing00, 1186 + 30 * this.digitBuf[k], 80, 28, 42, levelX + k * 24, 72, 28, 42);
      }
      if (hasLevelPlus(song)) ctx.drawImage(playing00, 1486, 80, 18, 18, 1820, 65, 18, 18);
    }

    this.renderMarqueeMetadata(ctx, song.title, song.artist, marqueeMs);
  }

  private getDisplayPlayerName(name: string | undefined): string {
    if (name !== this.playerNameSource) {
      this.playerNameSource = name;
      this.playerNameWide = toFullWidth(normalizePlayerName(name));
    }
    return this.playerNameWide;
  }

  private renderTopLeftNamePlate(
    ctx: Canvas2DContext,
    state: ArcadeHudFrameState,
    tex: Record<string, CanvasImageSource>,
    curMs = state.curMs,
  ): void {
    const { profile } = state;
    const common01 = tex.common_01;
    const nameplate = profile?.nameplateImage ?? tex.nameplate;
    if (nameplate) ctx.drawImage(nameplate, 0, 0, 576, 228, 0, 0, 576, 228);
    if (tex.common_rating) ctx.drawImage(tex.common_rating, 11, 4, 328, 90, 140, 83, 328, 90);

    // Play ticket strip (3-slice) with its name centred while it fits
    if (profile?.ticketName && common01) {
      ctx.drawImage(common01, 1, 78, 26, 26, 143, 168, 26, 26);
      ctx.drawImage(common01, 27, 78, 4, 26, 169, 168, 270, 26);
      ctx.drawImage(common01, 31, 78, 26, 26, 439, 168, 26, 26);
      this.ticketText.set(ctx, profile.ticketName, this.fonts[14]);
      this.drawMarquee(ctx, this.ticketText, 226, 168, 214, 186, 1, 14, true, curMs);
    }

    const rarity: ArcadeHudTrophyRarity = profile?.trophyRarity ?? 'normal';
    if (profile?.trophyImage) {
      // CHU_UI_Trophy_dummy crop 0. The bottom of the sheet holds two small plates.
      ctx.drawImage(profile.trophyImage, 0, 0, 608, 72, 135.2, 38.8, 425.6, 50.4);
    } else {
      if (tex.title_rank_00) {
        ctx.drawImage(tex.title_rank_00, 0, TROPHY_RARITY_ROW_Y[rarity], 608, 72, 135.2, 38.8, 425.6, 50.4);
      }
      this.trophyText.set(ctx, profile?.trophyText ?? DEFAULT_TROPHY, this.fonts[32]);
      this.drawMarquee(ctx, this.trophyText, 152, 40, 392, 73, 0.7, 32, true, curMs);
    }

    // T_player_name is 226 px wide at 32 pt. Fit the measured text inside the cast.
    this.nameText.set(ctx, this.getDisplayPlayerName(profile?.playerName), this.fonts[32]);
    ctx.save();
    ctx.beginPath();
    ctx.rect(229, 90, 226, 50);
    ctx.clip();
    ctx.translate(232, 129);
    const availableWidth = 229 + 226 - 232;
    if (this.nameText.width > availableWidth) ctx.scale(availableWidth / this.nameText.width, 1);
    this.nameText.draw(ctx, 0, 0);
    ctx.restore();

    if (tex.common_01) ctx.drawImage(tex.common_01, 384, 75, 88, 88, 465, 84, 88, 88);
    const icon = profile?.characterIcon ?? tex.chara_mate_icon ?? tex.chara_icon;
    if (icon) ctx.drawImage(icon, 0, 0, 128, 128, 468.04, 87.04, 81.92, 81.92);

    if (common01) {
      ctx.drawImage(common01, 430, 0, 40, 36, 143, 104, 40, 36);
      if (profile?.playerLevel !== undefined) {
        const len = this.fillIntDigits(profile.playerLevel, 1, 3);
        for (let k = 0; k < len; k++) {
          ctx.drawImage(common01, 122 + 28 * this.digitBuf[k], 0, 28, 36, 168 + k * 20, 100, 28, 36);
        }
      } else {
        ctx.drawImage(common01, 439, 39, 32, 32, 172, 104, 32, 32);
        ctx.drawImage(common01, 439, 39, 32, 32, 193, 104, 32, 32);
      }
      this.renderRating(ctx, common01, profile?.rating);
    }

    if (profile?.teamName && tex.team_emblem) {
      ctx.drawImage(tex.team_emblem, 2, 2, 440, 52, 118, -1, 440, 52);
      if (profile.teamName !== this.teamNameSource) {
        this.teamNameSource = profile.teamName;
        this.teamNameWide = toFullWidth(profile.teamName);
      }
      this.teamText.set(ctx, this.teamNameWide, this.fonts[18]);
      this.drawMarquee(ctx, this.teamText, 234, 8, 310, 32, 1, 18, false, curMs);
    }
  }

  private renderName(ctx: Canvas2DContext, state: ArcadeHudFrameState, tex?: Record<string, CanvasImageSource>): void {
    const layer = this.reduced?.name;
    if (!layer?.available) {
      if (tex) this.renderTopLeftNamePlate(ctx, state, tex);
      else this.renderVectorNamePlate(ctx, state.profile);
      return;
    }
    layer.watch(state.profile, NAME_PLATE_KEYS);
    const work = layer.begin();
    if (work) {
      if (tex) this.renderTopLeftNamePlate(work, state, tex, 0);
      else {
        work.textBaseline = 'middle';
        this.renderVectorNamePlate(work, state.profile);
      }
    }
    layer.draw(ctx);
  }

  private renderRating(ctx: Canvas2DContext, common01: CanvasImageSource, rating: number | undefined): void {
    if (rating === undefined) {
      ctx.drawImage(common01, 480, 112, 68, 28, 148, 144, 68, 28);
      ctx.drawImage(common01, 313, 47, 96, 20, 214, 148, 86, 17);
      return;
    }
    let tier = RATING_TIERS.length - 1;
    while (tier > 0 && rating >= RATING_TIERS[tier - 1][0]) tier--;
    const rowY = RATING_TIERS[tier][1];
    const strip = this.ratingStrips[tier];
    const src = strip ?? common01;
    const ox = strip ? 0 : RATING_ROW_X;
    const oy = strip ? 0 : rowY;
    ctx.drawImage(src, ox, oy, 68, 28, 148, 144, 68, 28);
    const len = this.fillHundredths(rating);
    let x = 212;
    for (let k = 0; k < len; k++) {
      if (k === len - 2) {
        // L_CHU_UI_Common_Rating_00 casts 12/13 have their dot one texel lower than 14..18.
        ctx.drawImage(src, ox + 312, oy + (rowY >= 140 ? 6 : 5), 10, 20, x, 148, 10, 20);
        x += 10;
      }
      ctx.drawImage(src, ox + 71 + 24 * this.digitBuf[k], oy, 18, 26, x, 142, 18, 26);
      x += 18;
    }
  }

  /** `L_Playing_character`: card, bust, title tab and skill tile. */
  private renderCharacterCard(
    ctx: Canvas2DContext,
    profile: ArcadeHudPlayerProfile | undefined,
    tex: Record<string, CanvasImageSource>,
    state: ArcadeHudFrameState,
    simplified = false,
  ): void {
    const playing01 = tex.playing_01;
    if (!playing01) return;

    const restore = simplified || this.skillAge < 0 ? 15 : Math.max(0, Math.floor(this.skillAge - SKILL_WINDOW));
    if (restore < 15) {
      ctx.save();
      ctx.filter = CARD_FILTER[restore];
    }
    // 9-slice frame (38 px corners, 42 px at the bottom) at (0, 220, 476, 303)
    for (let r = 0; r < 3; r++) {
      const sy = r === 0 ? 0 : r === 1 ? 38 : 114;
      const sh = r === 0 ? 38 : r === 1 ? 76 : 40;
      const dy = r === 0 ? 220 : r === 1 ? 258 : 481;
      const dh = r === 0 ? 38 : r === 1 ? 223 : 42;
      ctx.drawImage(playing01, 260, sy, 38, sh, 0, dy, 38, dh);
      ctx.drawImage(playing01, 298, sy, 78, sh, 38, dy, 400, dh);
      ctx.drawImage(playing01, 376, sy, 38, sh, 438, dy, 38, dh);
    }
    if (restore < 15) {
      ctx.filter = BUST_FILTER[restore];
      ctx.globalAlpha = (150 + 105 * restore / 15) / 255;
    }
    if (tex.chara_base) ctx.drawImage(tex.chara_base, 0, 0, 378, 225, 24, 239, 428.04, 254.2);
    const bust = profile?.characterBust ?? tex.chara_mate_bust ?? tex.chara_bust;
    if (bust) ctx.drawImage(bust, 4, 22, 504, 300, 24, 238, 428.4, 255);
    if (restore < 15) {
      ctx.globalAlpha = 1;
      ctx.filter = CARD_FILTER[restore];
    }
    ctx.drawImage(playing01, 0, 0, 258, 32, 13, 229, 258, 32);

    ctx.drawImage(playing01, 260, 0, 154, 154, 449, 220, 154, 154);
    if (tex.skill_data_00) {
      ctx.save();
      ctx.translate(526, 292);
      ctx.scale(0.54, 0.54);
      this.drawSkillIcon(ctx, tex.skill_data_00, state, !simplified);
      ctx.restore();
    }
    if (restore < 15) ctx.restore();
  }

  private renderCachedCharacter(
    ctx: Canvas2DContext, state: ArcadeHudFrameState, tex: Record<string, CanvasImageSource>, age: number,
  ): boolean {
    const cache = this.reduced;
    if (!cache?.character.available) return false;
    const layer = cache.character;
    layer.watch(state.profile, CHARACTER_CARD_KEYS);
    const remaining = state.snapshot.skillRemaining;
    if (cache.skillLimit !== (remaining !== undefined)) {
      cache.skillLimit = remaining !== undefined;
      layer.refresh();
    }
    const work = layer.begin();
    if (work) this.renderCharacterCard(work, state.profile, tex, state, true);
    const x = age < 20 ? sampleClipTrack(CHARACTER_IN_X, age) : 0;
    layer.draw(ctx, x);
    if (tex.skill_data_00 && remaining !== undefined) {
      this.drawSkillLimit(ctx, tex.skill_data_00, remaining, x + 526, 292, 0.54);
    }
    return true;
  }

  private drawSkillIcon(
    ctx: Canvas2DContext, sheet: CanvasImageSource, state: ArcadeHudFrameState, drawLimit = true,
  ): void {
    const skill = this.skill;
    const family = skill?.hudSkill ?? state.profile?.skill ?? 'none';
    const category = skill?.categoryId ?? -1;
    const crop = SKILL_CROPS[family];
    const remaining = state.snapshot.skillRemaining;
    let sx = CATEGORY_X[category] ?? crop[0];
    const sy = CATEGORY_Y[category] ?? crop[1];
    if (remaining !== undefined && sx !== 216) sx += 212;
    ctx.drawImage(sheet, sx, sy, 208, 208, -104, -104, 208, 208);
    if (family !== 'none' || category > 0) {
      const version = skill?.skillVersion;
      const tagX = version !== undefined && version >= 0 && version < 7
        ? 4 + version * 98 : SKILL_TAG_X[state.profile?.frameTheme ?? 'mate'];
      ctx.drawImage(sheet, tagX, 1910, 94, 94, 10, -104, 94, 94);
    }
    if (drawLimit && remaining !== undefined) this.drawSkillLimit(ctx, sheet, remaining);
  }

  private drawSkillLimit(
    ctx: Canvas2DContext, sheet: CanvasImageSource, remaining: number, x = 0, y = 0, scale = 1,
  ): void {
    // d0b530 caps the live DIS_NUM_limit value at 999.
    const len = this.fillIntDigits(Math.min(remaining, 999), 1, 3);
    for (let i = 0; i < len; i++) {
      ctx.drawImage(sheet, 4 + this.digitBuf[i] * 26, 2014, 22, 30,
        x + (22 * i - len * 11) * scale, y + 55 * scale, 22 * scale, 30 * scale);
    }
  }

  /**
   * `L_Playing_Avatar` + `L_Common_Avatar_00` with `001_Default_loop` as the legacy fallback: the body rocks
   * about the hips, feet stay flat, knees bend, crest and flippers trail, eyes blink.
   */
  private renderAvatar(
    ctx: Canvas2DContext,
    curFrame: number,
    tex: Record<string, CanvasImageSource>,
    avatarTextures: ArcadeHudPlayerProfile['avatarTextures'],
    age: number,
    exit = -1,
  ): void {
    // L_Playing_Avatar/A_Avatar_out holds y and moves Avatar_POS from -790 to -1180.
    const entering = age < AVATAR_IN_LENGTH;
    const bob = exit < 0 && !entering ? computeAvatarBobOffset(age - AVATAR_IN_LENGTH) : 0;
    if (this.reduced?.avatar.available) {
      this.renderCachedAvatar(ctx, this.reduced, curFrame, tex, avatarTextures, age, exit, bob);
      return;
    }
    if (entering) {
      ctx.save();
      ctx.translate(sampleClipTrack(AVATAR_IN_X, age), 0);
      ctx.globalAlpha = sampleClipTrack(AVATAR_IN_ALPHA, age);
    } else if (exit > 70) {
      const t = (exit - 70) / 10;
      ctx.save();
      ctx.translate(-390 * t * t * (3 - 2 * t), 0);
      ctx.globalAlpha = 1 - t;
    }
    this.renderAvatarOnBoard(ctx, curFrame, tex, avatarTextures, bob,
      entering ? sampleClipTrack(AVATAR_LINK_X, age) : 0);
    if (entering || exit > 70) ctx.restore();
  }

  private renderAvatarOnBoard(
    ctx: Canvas2DContext, curFrame: number, tex: Record<string, CanvasImageSource>,
    avatarTextures: ArcadeHudPlayerProfile['avatarTextures'], bob: number, linkX: number,
  ): void {
    if (tex.playing_01) ctx.drawImage(tex.playing_01, 0, 34, 210, 72, 61, 984 + bob, 210, 72);
    ctx.save();
    ctx.translate(170 + linkX, 840 + bob);
    ctx.scale(0.7, 0.7);
    this.renderAvatarFigure(ctx, curFrame, tex, avatarTextures);
    ctx.restore();
  }

  private renderCachedAvatar(
    ctx: Canvas2DContext, cache: ReducedHudCache, frame: number, tex: Record<string, CanvasImageSource>,
    costume: ArcadeHudPlayerProfile['avatarTextures'], age: number, exit: number, bob: number,
  ): void {
    const layer = cache.avatar;
    const action = this.avatarMotion.currentAction;
    const start = this.avatarMotion.startFrame;
    layer.watch(costume, AVATAR_COSTUME_KEYS);
    if (frame - cache.avatarSample >= AVATAR_CACHE_FRAMES || frame < cache.avatarLastFrame ||
        action !== cache.avatarAction || start !== cache.avatarStart) {
      layer.refresh();
    }
    cache.avatarLastFrame = frame;
    const work = layer.begin();
    if (work) {
      cache.avatarSample = frame;
      cache.avatarAction = action;
      cache.avatarStart = start;
      this.renderAvatarOnBoard(work, frame, tex, costume, 0, 0);
    }

    if (age < AVATAR_IN_LENGTH) {
      ctx.globalAlpha = sampleClipTrack(AVATAR_IN_ALPHA, age);
      layer.draw(ctx, sampleClipTrack(AVATAR_IN_X, age) + sampleClipTrack(AVATAR_LINK_X, age));
      ctx.globalAlpha = 1;
    } else if (exit > 70) {
      const t = (exit - 70) / 10;
      ctx.globalAlpha = 1 - t;
      layer.draw(ctx, -390 * t * t * (3 - 2 * t));
      ctx.globalAlpha = 1;
    } else {
      layer.draw(ctx, 0, bob);
    }
  }

  /** The avatar alone, around its own origin. */
  private renderAvatarFigure(
    ctx: Canvas2DContext,
    curFrame: number,
    tex: Record<string, CanvasImageSource>,
    avatarTextures?: ArcadeHudPlayerProfile['avatarTextures'],
  ): void {
    const clip = this.avatarClips[this.avatarMotion.currentAction];
    if (clip) {
      this.costume = avatarTextures ?? null;
      clip.draw(ctx, this.avatarMotion.localFrame, this.avatarParams, null, ctx.globalAlpha);
      this.costume = null;
      return;
    }
    const body = tex.avatar_body;
    const skinBase = avatarTextures?.skin ?? tex.avatar_skin;
    const face = tex.avatar_face;
    const wear = avatarTextures?.wear ?? tex.avatar_wear;
    const head = avatarTextures?.head ?? tex.avatar_head;
    const customFace = avatarTextures?.face ?? null;
    const customItem = avatarTextures?.item ?? null;
    // Playing_01 leaves accessory slot 8 (front) unbound, 0xd082b0 / 0xc5dd66.
    const customBack = avatarTextures?.back ?? null;
    const skin = skinBase;
    if (!body || !skin || !face) return;

    const f = Number.isFinite(curFrame) ? curFrame : 0;
    const pose = this.assetPack?.hudLayout?.avatarMotions ? this.avatarMotion : null;
    const roll = pose?.roll ?? sway(f, 60, 2, 140, -2, 200);
    const knee = pose?.knee ?? 120 + sway(f % 100, 50, 5, 50, 5, 100);
    const crest = pose?.crest ?? sway(f, 50, -10, 140, 10, 200);
    const arm = sway(f, 50, 5, 140, -5, 200);
    const blink = isBlinking(((f % 800) + 800) % 800);

    ctx.save();
    ctx.translate(pose?.x ?? 0, pose ? 257 + pose.y : 75);
    ctx.rotate(roll * DEG);
    // L_Common_Avatar_00, Pos_Knee_back follows the same keys as Pos_Knee.
    if (customBack) {
      ctx.save();
      if (pose?.kneeAngle) {
        ctx.translate(0, knee);
        ctx.rotate(pose.kneeAngle * DEG);
        ctx.translate(0, -knee);
      }
      drawPart(ctx, customBack, 0, 0, 544, 588, -3, knee - 224, 272, 294, 0);
      ctx.restore();
    }
    drawPart(ctx, skin, 0, 408, 84, 104, -48, 130, 56, 20, pose?.foot0 ?? -roll);
    drawPart(ctx, skin, 84, 408, 84, 104, 48, 130, 28, 20, pose?.foot1 ?? -roll);
    ctx.translate(0, knee);
    if (pose?.kneeAngle) ctx.rotate(pose.kneeAngle * DEG);
    drawPart(ctx, body, 2, 156, 96, 164, 0, -347, 59, 164, crest);
    drawPart(ctx, skin, 0, 0, 256, 408, -2, -179, 128, 204, 0);
    drawPart(ctx, body, 84, 100, 100, 48, -2, -265, 50, 24, 0);
    drawPart(ctx, face, pose?.faceX ?? (blink ? 224 : 0), pose?.faceY ?? 0, 224, 140, -1, -300, 112, 70, 0);
    drawPart(ctx, body, 101, 150, 64, 64, -1, -337, 32, 32, 0);
    if (wear) drawPart(ctx, wear, 0, 0, (wear as { width?: number }).width || 516, (wear as { height?: number }).height || 436, -2.5, -139, 258, 218, 0);
    // PAT_FaceCover (82) overlays the blinking face and clothing, below PAT_Head.
    if (customFace) drawPart(ctx, customFace, 0, 0, 232, 208, -3, -273, 116, 104, 0);
    if (head) drawPart(ctx, head, 0, 0, (head as { width?: number }).width || 400, (head as { height?: number }).height || 300, 0.5, -362, 200, 150, 0);
    // Compact packs predate the clips. DISPLAY is constant within each
    // action. Play uses 88/94 instead of 87/93. Only idle shows 91/97.
    const playing = pose?.currentAction.startsWith('play');
    for (let hand = 0; hand < 2; hand++) {
      ctx.save();
      ctx.translate(hand === 0 ? -105 : 99, -207);
      ctx.rotate((pose ? (hand === 0 ? pose.arm0 : pose.arm1) : arm) * DEG);
      if (hand === 1) ctx.scale(-1, 1);
      if (playing) {
        ctx.drawImage(body, 84, 2, 115, 96, hand === 0 ? 26 - 68 : 59 + 12 - 115, -10, 115, 96);
      } else {
        ctx.drawImage(body, 2, 2, 80, 152, -68, -10, 80, 152);
      }
      if (customItem && (!pose || pose.currentAction === 'idle')) {
        if (hand === 1) ctx.scale(-1, 1);
        const side = hand === 0 ? -1 : 1;
        ctx.translate(side * 42, 119);
        ctx.rotate(side * 910 * TWO_PI / 65536);
        ctx.drawImage(customItem, hand * 200, 0, 200, 544, -100, -109 - 272, 200, 544);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** `L_Common_network`: credit counter, in-shop matching seat and network status. */
  private renderCredits(
    ctx: Canvas2DContext,
    profile: ArcadeHudPlayerProfile | undefined,
    common01: CanvasImageSource | undefined,
  ): void {
    const layer = this.reduced?.credits;
    if (!layer?.available) {
      this.paintCredits(ctx, profile, common01);
      return;
    }
    layer.watch(profile, CREDIT_KEYS);
    const work = layer.begin();
    if (work) this.paintCredits(work, profile, common01);
    layer.draw(ctx);
  }

  private paintCredits(
    ctx: Canvas2DContext, profile: ArcadeHudPlayerProfile | undefined, common01: CanvasImageSource | undefined,
  ): void {
    const credits = profile?.credits ?? 0;
    if (credits !== this.credits) {
      this.credits = credits;
      this.creditString = `CREDIT(S) : ${credits}`;
    }
    this.creditText.set(ctx, this.creditString, this.fonts[18]);
    this.creditText.draw(ctx, 1807 - this.creditText.width, 1048);
    if (common01) {
      ctx.drawImage(common01, 297, 81, 40, 40, 1813, 1019, 40, 40);
      ctx.drawImage(common01, 1, 2, 40, 38, 1854, 1021, 40, 38);
    }
  }

  // ============================================================================
  // Shared Song Jacket & Marquee Metadata Rendering
  // ============================================================================

  private renderJacket(
    ctx: Canvas2DContext,
    song: ArcadeHudSongInfo,
    x: number,
    y: number,
    size: number,
  ): void {
    if (song.jacketImage) {
      ctx.drawImage(song.jacketImage, x, y, size, size);
    } else {
      if (!this.jacketGrad) {
        const g = ctx.createLinearGradient(x, y, x + size, y + size);
        g.addColorStop(0, '#1e2c52');
        g.addColorStop(0.5, '#3b2566');
        g.addColorStop(1, '#12182b');
        this.jacketGrad = g;
      }
      ctx.fillStyle = this.jacketGrad;
      ctx.fillRect(x, y, size, size);

      // Stylized beamed eighth-note music emblem
      const cx = x + size * 0.5;
      const cy = y + size * 0.5;
      ctx.fillStyle = '#ffd84d';
      ctx.beginPath();
      ctx.arc(cx - 14, cy + 16, 10, 0, TWO_PI);
      ctx.arc(cx + 14, cy + 10, 10, 0, TWO_PI);
      ctx.fill();
      ctx.fillRect(cx - 6, cy - 22, 5, 38);
      ctx.fillRect(cx + 22, cy - 28, 5, 38);
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy - 22);
      ctx.lineTo(cx + 27, cy - 28);
      ctx.lineTo(cx + 27, cy - 18);
      ctx.lineTo(cx - 6, cy - 12);
      ctx.closePath();
      ctx.fill();
    }
  }

  private renderMarqueeMetadata(
    ctx: Canvas2DContext,
    title: string,
    artist: string,
    curMs: number,
  ): void {
    this.renderTitle(ctx, title, curMs);
    this.renderArtist(ctx, artist, curMs);
  }

  private renderTitle(ctx: Canvas2DContext, title: string, curMs: number): void {
    this.titleText.set(ctx, title, this.fonts[24]);
    this.drawMarquee(ctx, this.titleText, 1502, 113, SONG_CARD_CLIP_WIDTH, 141.7, 0.9, 24, false, curMs);
  }

  private renderArtist(ctx: Canvas2DContext, artist: string, curMs: number): void {
    this.artistText.set(ctx, artist, this.fonts[14]);
    this.drawMarquee(ctx, this.artistText, 1502, 148, SONG_CARD_CLIP_WIDTH, 163, 1, 14, false, curMs);
  }

  /** Draws a text field in the box at `x`, scrolling it when it does not fit. A NaN time leaves such text out. */
  private drawMarquee(
    ctx: Canvas2DContext,
    field: HudTextField,
    x: number,
    top: number,
    boxW: number,
    baseline: number,
    scale: number,
    size: number,
    centered: boolean,
    curMs: number,
  ): void {
    const w = field.width * scale;
    if (w <= boxW) {
      field.draw(ctx, centered ? x + (boxW - w) * 0.5 : x + 3, baseline, scale);
      return;
    }
    if (Number.isNaN(curMs)) return;
    const gap = MARQUEE_GAP_EM * size * scale;
    const offset = computeMarqueeOffset(w, boxW, gap, curMs);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, boxW, size * scale + 12);
    ctx.clip();
    field.draw(ctx, x + 3 - offset, baseline, scale);
    if (offset > 0) field.draw(ctx, x + 3 - offset + w + gap, baseline, scale);
    ctx.restore();
  }

  // ============================================================================
  // Sprite Drawing Primitives (Zero-GC)
  // ============================================================================

  /** MAX COMBO / SCORE digits: 24x32 at 0.9 scale with a 20 px advance, centred on `cx`. */
  private drawScoreDigits(
    ctx: Canvas2DContext,
    playing00: CanvasImageSource,
    value: number,
    cx: number,
    separators: boolean,
  ): void {
    const len = this.fillIntDigits(value, 1, 7);
    const commas = separators ? Math.floor((len - 1) / 3) : 0;
    let x = cx - (len * 20 + 4 + commas * COMMA_ADVANCE) * 0.45;
    for (let i = 0; i < len; i++) {
      ctx.drawImage(playing00, 1186 + 25 * this.digitBuf[i], 124, 24, 32, x, 41.6, 21.6, 28.8);
      x += 18;
      if (commas > 0 && i < len - 1 && (len - 1 - i) % 3 === 0) {
        ctx.drawImage(playing00, 1439, 124, 12, 32, x, 46, 10.8, 28.8);
        x += COMMA_ADVANCE * 0.9;
      }
    }
  }

  // ============================================================================
  // ALL JUSTICE / FULL COMBO fallback
  // ============================================================================

  /** Plain text stand-in used when the pack has no clips. */
  private renderVectorBanner(ctx: Canvas2DContext, frame: number, allJustice: boolean): void {
    const fade = ramp(frame, 0, 10, 0, 1) * ramp(frame, 180, 190, 1, 0);
    ctx.globalAlpha = 0.5882 * fade;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ARCADE_HUD_WIDTH, ARCADE_HUD_HEIGHT);

    const settle = ramp(frame, 10, 180, 0.9, 1);
    const label = allJustice ? 'ALL JUSTICE' : 'FULL COMBO';
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(960, 540);
    ctx.scale(frame < 10 ? ramp(frame, 0, 10, 0, 0.9) : settle + ramp(frame, 180, 190, 0, 1), settle);
    ctx.font = FONT_VEC_BANNER;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#3b2400';
    ctx.strokeText(label, 0, 0);
    ctx.fillStyle = '#ffe066';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  // ============================================================================
  // Vector Fallback HUD (when assetPack === null & visible explicitly enabled)
  // ============================================================================

  private renderVectorFallbackHud(ctx: Canvas2DContext, state: ArcadeHudFrameState, result = false): void {
    const { snapshot, song, profile, curFrame } = state;
    const diffIdx = resolveDifficultyIndex(song.difficultyId, song.difficultyName);
    const cachedHeader = !result && this.renderCachedHeader(ctx, state);
    const digitWidths = cachedHeader ? this.getVectorDigitWidths(ctx) : null;
    if (!digitWidths) {
      // Refresh cached numeric strings only on value change (zero steady-state allocs)
      for (let i = 0; i < 4; i++) {
        const count = this.judgeCount(snapshot.counts, i);
        if (count !== this.lastVecJudge[i]) {
          this.lastVecJudge[i] = count;
          this.vecJudge[i] = String(count);
        }
      }
      if (snapshot.maxCombo !== this.lastVecMaxCombo) {
        this.lastVecMaxCombo = snapshot.maxCombo;
        this.vecMaxComboStr = String(snapshot.maxCombo);
      }
      if (snapshot.score !== this.lastVecScore) {
        this.lastVecScore = snapshot.score;
        this.vecScoreStr = snapshot.score.toLocaleString('en-US');
      }

    }
    if (!cachedHeader) this.renderVectorWings(ctx, diffIdx);

    // 2. Top-Center Judge Breakdown, Recessed 2-State Gauge & 12 Stock Boxes
    ctx.fillStyle = '#0e121c';
    ctx.fillRect(578, 0, 764, 36);
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 4; i++) {
      if (this.judgeCount(snapshot.counts, i) === 0) continue;
      ctx.fillStyle = JUDGE_COUNTER_COLORS[i];
      ctx.font = FONT_VEC_LABEL;
      ctx.textAlign = 'right';
      ctx.fillText(VEC_JUDGE_LABELS[i], JUDGE_COUNTER_X[i] - 36, 19);
      ctx.font = FONT_VEC_SMALL_NUM;
      ctx.textAlign = 'center';
      if (digitWidths) this.drawVectorNumber(ctx, this.judgeCount(snapshot.counts, i), JUDGE_COUNTER_X[i], 20, digitWidths[0]);
      else ctx.fillText(this.vecJudge[i], JUDGE_COUNTER_X[i], 20);
    }

    // Center frame backdrop
    ctx.fillStyle = '#fff3b0';
    ctx.fillRect(578, 36, 764, 140);
    ctx.strokeStyle = '#d49a1a';
    ctx.lineWidth = 3;
    ctx.strokeRect(579.5, 37.5, 761, 137);

    // Recessed gauge cavity
    const gaugeSpec = snapshot.gaugeSpec ?? resolveGaugeSpec(song.difficultyId, song.level);
    const gaugeState = resolveSnapshotGaugeState(snapshot, gaugeSpec, this.gaugeScratch);
    ctx.fillStyle = '#141923';
    ctx.fillRect(688, 70, 544, 58);

    const fillW = 544 * gaugeState.cellFrac;
    if (fillW >= 0.5) {
      ctx.fillStyle = gaugeState.isCleared ? '#ffab1a' : '#18c8ff';
      ctx.fillRect(689, 70, fillW, 58);
    }

    // Staff lines + quarter dividers over cavity
    ctx.fillStyle = '#0d1018';
    ctx.globalAlpha = 0.55;
    ctx.fillRect(824, 70, 2, 58);
    ctx.fillRect(960, 70, 2, 58);
    ctx.fillRect(1096, 70, 2, 58);
    ctx.fillRect(688, 82, 544, 1);
    ctx.fillRect(688, 93, 544, 1);
    ctx.fillRect(688, 104, 544, 1);
    ctx.fillRect(688, 115, 544, 1);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#1e2430';
    ctx.lineWidth = 3;
    ctx.strokeRect(688, 70, 544, 58);

    // MAX COMBO & SCORE
    ctx.font = FONT_VEC_LABEL;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#2b3040';
    ctx.fillText('MAX COMBO :', 840, 56);
    ctx.fillText('SCORE :', 1058, 56);
    ctx.font = FONT_VEC_NUM;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#141824';
    if (digitWidths) {
      this.drawVectorNumber(ctx, snapshot.maxCombo, 905, 56, digitWidths[1]);
      this.drawVectorNumber(ctx, snapshot.score, 1150, 56, digitWidths[1], digitWidths[2]);
    } else {
      ctx.fillText(this.vecMaxComboStr, 905, 56);
      ctx.fillText(this.vecScoreStr, 1150, 56);
    }

    // CLEAR / FAILED text
    if (gaugeState.isCleared) {
      ctx.font = FONT_VEC_CLEAR;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#3a2200';
      ctx.strokeText('C L E A R', 960, 99);
      ctx.fillStyle = '#ffe159';
      ctx.fillText('C L E A R', 960, 99);
    } else if (result || this.gaugeResultFrame(state) > 0) {
      ctx.font = FONT_VEC_CLEAR;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#101420';
      ctx.strokeText('FAILED', 960, 99);
      ctx.fillStyle = '#9aa7c0';
      ctx.fillText('FAILED', 960, 99);
    }

    // Dual-height stock boxes
    for (let i = 0; i < Math.min(TOTAL_GAUGE_STOCK_BOXES, gaugeSpec.max); i++) {
      const cx = 741 + 37 * i;
      const isClearBox = i >= gaugeSpec.norm - 1;
      const bh = isClearBox ? 32 : 22;
      const by = 153 + (isClearBox ? -16 : -6);
      const isFilled = i < gaugeState.filledBoxes;
      ctx.fillStyle = isFilled ? (isClearBox ? '#ffb824' : '#26c6ff') : '#242b3a';
      ctx.fillRect(cx - 16, by, 32, bh);
      ctx.strokeStyle = isClearBox ? '#ffd54f' : '#b8c4d9';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 16, by, 32, bh);
    }

    if (!cachedHeader) this.renderVectorSongCard(ctx, state, diffIdx);
    if (result) this.renderVectorNamePlate(ctx, profile);
    else this.renderName(ctx, state);

    if (result) return;

    // 5. Optional Left-Wing Avatar Pedestal & Footer
    if (profile?.showCharacterWing !== false) {
      const bobY = computeAvatarBobOffset(curFrame);
      ctx.fillStyle = '#173770';
      ctx.fillRect(61, 1002, 210, 36);
      ctx.font = FONT_VEC_LABEL;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffe04d';
      ctx.fillText('YOUR AVATAR', 166, 1020);
      ctx.fillStyle = '#33425c';
      ctx.beginPath();
      ctx.arc(166, 976 + bobY, 22, 0, TWO_PI);
      ctx.fill();
    }

    this.renderCredits(ctx, profile, undefined);
  }

  private getVectorDigitWidths(ctx: Canvas2DContext): Float64Array {
    const widths = this.vectorDigitWidths;
    if (widths[0] === 0) {
      ctx.font = FONT_VEC_SMALL_NUM;
      widths[0] = ctx.measureText('0').width;
      ctx.font = FONT_VEC_NUM;
      widths[1] = ctx.measureText('0').width;
      widths[2] = ctx.measureText(',').width;
    }
    return widths;
  }

  private drawVectorNumber(
    ctx: Canvas2DContext, value: number, cx: number, y: number, digitWidth: number, commaWidth = 0,
  ): void {
    const len = this.fillIntDigits(value);
    const commas = commaWidth ? Math.floor((len - 1) / 3) : 0;
    let x = cx - ((len - 1) * digitWidth + commas * commaWidth) * 0.5;
    for (let i = 0; i < len; i++, x += digitWidth) {
      ctx.fillText(VEC_DIGITS[this.digitBuf[i]], x, y);
      if (commas && i < len - 1 && (len - 1 - i) % 3 === 0) {
        ctx.fillText(',', x + (digitWidth + commaWidth) * 0.5, y);
        x += commaWidth;
      }
    }
  }

  private renderVectorWings(ctx: Canvas2DContext, diffIdx: number): void {
    const diffColor = DIFFICULTY_COLORS[diffIdx];
    // 1. Top Difficulty Backing Wings
    ctx.fillStyle = diffColor;
    ctx.fillRect(0, 0, 586, 182);
    ctx.fillRect(1334, 0, 586, 182);
    ctx.fillStyle = '#111520';
    ctx.fillRect(0, 174, 586, 8);
    ctx.fillRect(1334, 174, 586, 8);
  }

  private renderVectorSongCard(
    ctx: Canvas2DContext, state: ArcadeHudFrameState, diffIdx: number, curMs = state.curMs,
  ): void {
    const { options, song } = state;
    const diffColor = DIFFICULTY_COLORS[diffIdx];
    const diffAccent = DIFFICULTY_ACCENTS[diffIdx];
    const diffLabel = DIFFICULTY_NAMES[diffIdx];
    // 3. Top-Right Option Bar & Song Card
    ctx.fillStyle = '#111622';
    ctx.fillRect(1362, 0, 489, 36);
    ctx.font = FONT_VEC_SMALL_NUM;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const speedKey = options.speed === 'SONIC' ? -1 : Math.round(options.speed * 100);
    if (speedKey !== this.lastVecSpeedKey) {
      this.lastVecSpeedKey = speedKey;
      this.vecSpeedStr = options.speed === 'SONIC' ? 'SONIC' : options.speed.toFixed(2);
    }
    ctx.fillStyle = '#9db2d4';
    ctx.fillText('SPEED', 1456, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.vecSpeedStr, 1534, 20);
    ctx.fillStyle = '#9db2d4';
    ctx.fillText('MIRROR', 1712, 20);
    ctx.fillStyle = options.mirror ? '#4ce8a0' : '#ff6b7a';
    ctx.fillText(options.mirror ? 'ON' : 'OFF', 1786, 20);

    // Song Card upper band + white metadata card
    ctx.fillStyle = diffColor;
    ctx.fillRect(1364, 40, 486, 72);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(1364, 112, 486, 62);
    ctx.fillStyle = diffAccent;
    ctx.fillRect(1502, 141, 340, 2);

    this.renderJacket(ctx, song, 1373, 51, 116);

    const trackNum = song.trackNumber ?? 1;
    if (trackNum !== this.lastVecTrack) {
      this.lastVecTrack = trackNum;
      this.vecTrackStr = `TRACK ${trackNum}`;
    }
    ctx.font = FONT_VEC_LABEL;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.vecTrackStr, 1504, 56);

    ctx.font = FONT_VEC_DIFF;
    ctx.fillText(diffLabel, 1502, 88);

    // LEVEL box (1750, 40, 98, 80)
    ctx.fillStyle = '#f5f0dc';
    ctx.fillRect(1750, 40, 98, 22);
    ctx.fillStyle = '#153242';
    ctx.fillRect(1750, 62, 98, 58);
    ctx.font = FONT_VEC_LABEL;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1c2432';
    ctx.fillText('LEVEL', 1799, 52);

    const hasPlus = hasLevelPlus(song);
    const levelKey = song.level * 2 + (hasPlus ? 1 : 0);
    if (levelKey !== this.lastVecLevelKey) {
      this.lastVecLevelKey = levelKey;
      this.vecLevelStr = hasPlus ? `${song.level}+` : String(song.level);
    }
    ctx.font = FONT_VEC_LEVEL;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(song.worldsEnd?.tag ?? this.vecLevelStr, 1799, 93);

    this.renderMarqueeMetadata(ctx, song.title, song.artist, curMs);
  }

  private renderVectorNamePlate(ctx: Canvas2DContext, profile: ArcadeHudPlayerProfile | undefined): void {
    // 4. Top-Left Player NamePlate
    ctx.fillStyle = '#ffd633';
    ctx.fillRect(12, 8, 552, 166);
    ctx.strokeStyle = '#1c202c';
    ctx.lineWidth = 3;
    ctx.strokeRect(12, 8, 552, 166);

    // Trophy pill
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(156, 40, 384, 44);
    ctx.strokeStyle = '#8aa0c8';
    ctx.lineWidth = 2;
    ctx.strokeRect(156, 40, 384, 44);
    ctx.font = FONT_VEC_TEXT;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1c2233';
    ctx.fillText(profile?.trophyText ?? DEFAULT_TROPHY, 348, 63, 360);

    // Lv + Player Name + Rating
    const playerLevel = profile?.playerLevel ?? -1;
    if (playerLevel !== this.lastVecPlayerLevel) {
      this.lastVecPlayerLevel = playerLevel;
      this.vecPlayerLevelStr = playerLevel < 0 ? 'Lv.**' : `Lv.${playerLevel}`;
    }
    ctx.font = FONT_VEC_TEXT;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1a1f2b';
    ctx.fillText(this.vecPlayerLevelStr, 196, 108);
    ctx.fillText(this.getDisplayPlayerName(profile?.playerName), 274, 108, 184);

    const rating = profile?.rating ?? -1;
    const ratingKey = Math.round(rating * 100);
    if (ratingKey !== this.lastVecRatingKey) {
      this.lastVecRatingKey = ratingKey;
      this.vecRatingStr = rating < 0 ? '*****' : rating.toFixed(2);
    }
    ctx.fillStyle = '#232c45';
    ctx.fillRect(198, 128, 252, 36);
    ctx.font = FONT_VEC_SMALL_NUM;
    ctx.fillStyle = '#ffd84d';
    ctx.fillText('RATING', 214, 146);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.vecRatingStr, 294, 146);
  }
}
