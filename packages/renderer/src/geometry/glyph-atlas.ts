import { EffectSlots } from './effect-slots.js';
import {
  JUDGE_POS_Z_OFFSETS,
  SPACE,
  type FastLateDisplayMode,
  type JudgeDisplayMode,
  type JudgeEvent,
  type JudgeTick,
  type NoteData,
  type PlayOptions,
  type SimulationSnapshot,
} from '@muniplay/core';
import type {
  ArcadeGlyphEntry,
  ArcadeGlyphSubRect,
  FieldInfoMode,
  GameAssetPack,
} from '../types.js';

export const ATLAS_WIDTH = 1024;
export const ATLAS_HEIGHT = 512;

/** Stride in floats for glyph quad vertices: [x, y, z, u, v, r, g, b, a] */
export const GLYPH_VERTEX_FLOATS = 9;

export interface GlyphUV {
  readonly key: string;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
  readonly aspect: number; // width / height in pixels
}

export interface GlyphAtlasData {
  readonly width: number;
  readonly height: number;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas | null;
  readonly glyphs: Readonly<Record<string, GlyphUV>>;
}

interface GlyphSpec {
  key: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  weight: string;
  italic?: boolean;
}

const GLYPH_SPECS: readonly GlyphSpec[] = (() => {
  const list: GlyphSpec[] = [];
  // Row 0: Tabular digits 0..9 + signs (+, -, ,, ., /)
  const chars = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', ',', '.', '/'];
  const cellW = 64;
  const cellH = 96;
  for (let i = 0; i < chars.length; i++) {
    list.push({
      key: chars[i],
      text: chars[i],
      x: i * cellW,
      y: 0,
      w: cellW,
      h: cellH,
      fontSize: 74,
      weight: '900',
    });
  }

  // Row 1: Primary judge words
  list.push(
    { key: 'CRITICAL', text: 'CRITICAL', x: 0, y: 104, w: 320, h: 88, fontSize: 60, weight: '900', italic: true },
    { key: 'JUSTICE', text: 'JUSTICE', x: 328, y: 104, w: 280, h: 88, fontSize: 60, weight: '900', italic: true },
    { key: 'ATTACK', text: 'ATTACK', x: 616, y: 104, w: 256, h: 88, fontSize: 60, weight: '900', italic: true },
    { key: 'MISS', text: 'MISS', x: 880, y: 104, w: 144, h: 88, fontSize: 60, weight: '900', italic: true },
  );

  // Row 2: FAST / LATE / FieldInfo labels
  list.push(
    { key: 'FAST', text: 'FAST', x: 0, y: 204, w: 168, h: 72, fontSize: 48, weight: '900', italic: true },
    { key: 'LATE', text: 'LATE', x: 176, y: 204, w: 168, h: 72, fontSize: 48, weight: '900', italic: true },
    { key: 'COMBO', text: 'COMBO', x: 352, y: 204, w: 224, h: 72, fontSize: 48, weight: '800' },
    { key: 'SCORE', text: 'SCORE', x: 584, y: 204, w: 212, h: 72, fontSize: 48, weight: '800' },
    { key: 'BORDER', text: 'BORDER', x: 800, y: 204, w: 224, h: 72, fontSize: 48, weight: '800' },
  );

  // Row 3: Rank badges
  list.push(
    { key: 'S', text: 'S', x: 0, y: 292, w: 80, h: 72, fontSize: 48, weight: '900' },
    { key: 'S+', text: 'S+', x: 88, y: 292, w: 104, h: 72, fontSize: 48, weight: '900' },
    { key: 'SS', text: 'SS', x: 200, y: 292, w: 112, h: 72, fontSize: 48, weight: '900' },
    { key: 'SS+', text: 'SS+', x: 320, y: 292, w: 136, h: 72, fontSize: 48, weight: '900' },
    { key: 'SSS', text: 'SSS', x: 464, y: 292, w: 148, h: 72, fontSize: 48, weight: '900' },
    { key: 'SSS+', text: 'SSS+', x: 620, y: 292, w: 176, h: 72, fontSize: 48, weight: '900' },
    { key: 'BEST', text: 'BEST', x: 804, y: 292, w: 212, h: 72, fontSize: 48, weight: '900' },
  );

  // Row 4: Full arcade JUSTICE CRITICAL badge
  list.push({
    key: 'JUSTICE CRITICAL',
    text: 'JUSTICE CRITICAL',
    x: 0,
    y: 380,
    w: 560,
    h: 88,
    fontSize: 52,
    weight: '900',
    italic: true,
  });

  return list;
})();

/**
 * Generates the procedural high-DPI Canvas2D glyph texture atlas at boot time.
 * Safe in headless Node/Vitest environments (returns deterministic UV map with `canvas: null`).
 */
export function createGlyphAtlas(): GlyphAtlasData {
  const glyphs: Record<string, GlyphUV> = {};
  for (let i = 0; i < GLYPH_SPECS.length; i++) {
    const s = GLYPH_SPECS[i];
    glyphs[s.key] = {
      key: s.key,
      u0: s.x / ATLAS_WIDTH,
      v0: s.y / ATLAS_HEIGHT,
      u1: (s.x + s.w) / ATLAS_WIDTH,
      v1: (s.y + s.h) / ATLAS_HEIGHT,
      aspect: s.w / s.h,
    };
  }

  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      canvas = new OffscreenCanvas(ATLAS_WIDTH, ATLAS_HEIGHT);
      ctx = canvas.getContext('2d');
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const el = document.createElement('canvas');
      el.width = ATLAS_WIDTH;
      el.height = ATLAS_HEIGHT;
      canvas = el;
      ctx = el.getContext('2d');
    }
  } catch {
    canvas = null;
    ctx = null;
  }

  if (ctx) {
    ctx.clearRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (let i = 0; i < GLYPH_SPECS.length; i++) {
      const s = GLYPH_SPECS[i];
      const cx = s.x + s.w * 0.5;
      const cy = s.y + s.h * 0.52;
      const style = s.italic ? 'italic ' : '';
      ctx.font = `${style}${s.weight} ${s.fontSize}px "Segoe UI", "Inter", "Roboto", system-ui, sans-serif`;

      // Crisp dark outline + subtle outer glow + pure white fill (tinted dynamically per vertex)
      ctx.lineWidth = Math.max(4, Math.round(s.fontSize * 0.14));
      ctx.strokeStyle = 'rgba(8, 12, 24, 0.92)';
      ctx.strokeText(s.text, cx, cy, s.w - 6);

      ctx.fillStyle = '#ffffff';
      ctx.fillText(s.text, cx, cy, s.w - 6);
    }
  }

  return { width: ATLAS_WIDTH, height: ATLAS_HEIGHT, canvas, glyphs };
}

// Numeric grade constants matching @muniplay/core JudgeGrade (avoids ambient const-enum access under isolatedModules)
export const GRADE_GUILTY = 0;
export const GRADE_ATTACK = 1;
export const GRADE_JUSTICE = 2;
export const GRADE_JCR = 3;
export const GRADE_JHV = 4;

export interface JudgePopupDecision {
  showMain: boolean;
  mainKey: 'CRITICAL' | 'JUSTICE' | 'ATTACK' | 'MISS' | '';
  isHeaven: boolean;
  showSub: boolean;
  subKey: 'FAST' | 'LATE' | '';
  worldZ: number;
}

/**
 * Evaluates exact SDHD judge popup visibility & FAST/LATE suppression rules:
 * - `JHV` (grade 4) UNCONDITIONALLY suppresses FAST/LATE regardless of `fastLateMode`.
 * - An explicit native matrix takes precedence over both legacy filters. MISS stays visible.
 * - Honors `JudgeDisplayMode` (`ALL`, `NO_JHV`, `ERROR_ONLY`, `OFF`).
 * - Honors `FastLateDisplayMode` (`OFF`, `ALL`, `JUSTICE_BELOW`, `ATTACK_BELOW`).
 * - Places popup at exact world Z `Z_JUDGE + JUDGE_POS_Z_OFFSETS[judgePosIndex]`.
 */
export function evaluateJudgePopupDisplay(
  grade: number,
  timingSide: 'NONE' | 'FAST' | 'LATE',
  judgeDisplayMode: JudgeDisplayMode,
  fastLateMode: FastLateDisplayMode,
  judgePosIndex: number,
  out: JudgePopupDecision = {
    showMain: false,
    mainKey: '',
    isHeaven: false,
    showSub: false,
    subKey: '',
    worldZ: SPACE.Z_JUDGE,
  },
  detail?: PlayOptions['judgeDetail'],
): JudgePopupDecision {
  const zOff = JUDGE_POS_Z_OFFSETS[judgePosIndex] ?? 0;
  out.worldZ = SPACE.Z_JUDGE + zOff;
  out.isHeaven = grade === GRADE_JHV;

  let showMain: boolean;
  let allowSide: boolean;
  if (detail) {
    // 0xc406a4..0xc40816. Grade 4 shares only the main-text mask with grade 3.
    const tier = grade >= GRADE_JCR ? detail.jcr : grade === GRADE_JUSTICE ? detail.jus
      : grade === GRADE_ATTACK ? detail.atk : 'JUDGE';
    showMain = tier === 'JUDGE' || tier === 'ALL';
    allowSide = tier === 'ALL' || tier === 'FASTLATE';
  } else {
    showMain = judgeDisplayMode !== 'OFF' &&
      !(judgeDisplayMode === 'NO_JHV' && grade === GRADE_JHV) &&
      !(judgeDisplayMode === 'ERROR_ONLY' && grade >= GRADE_JCR);
    allowSide = judgeDisplayMode !== 'OFF' && (
      fastLateMode === 'ALL' ||
      (fastLateMode === 'JUSTICE_BELOW' && grade <= GRADE_JUSTICE) ||
      (fastLateMode === 'ATTACK_BELOW' && grade <= GRADE_ATTACK)
    );
  }

  let mainKey: JudgePopupDecision['mainKey'] = '';
  if (showMain) {
    if (grade >= GRADE_JCR) mainKey = 'CRITICAL';
    else if (grade === GRADE_JUSTICE) mainKey = 'JUSTICE';
    else if (grade === GRADE_ATTACK) mainKey = 'ATTACK';
    else mainKey = 'MISS';
  }

  const showSub = allowSide && grade !== GRADE_JHV && grade !== GRADE_GUILTY &&
    (timingSide === 'FAST' || timingSide === 'LATE');
  out.showMain = showMain;
  out.mainKey = mainKey;
  out.showSub = showSub;
  out.subKey = showSub ? timingSide : '';
  return out;
}

export interface ActiveJudgePopup {
  active: boolean;
  startMs: number;
  worldX: number;
  worldZ: number;
  grade: number;
  timingSide: 'NONE' | 'FAST' | 'LATE';
  tickId: number;
  isSubTick: boolean;
  category: JudgeEvent['category'];
}

export function isSubTickCategory(category: JudgeEvent['category']): boolean {
  return (
    category === 'HOLD_TICK' ||
    category === 'SLIDE_TICK' ||
    category === 'AIR_HOLD_TICK' ||
    category === 'AIR_SLIDE_TICK' ||
    category === 'AIR_CRUSH_TICK'
  );
}

export const BORDER_TARGETS: Readonly<Record<string, { label: string; score: number }>> = {
  // The actual BEST target comes from the current chart's PlayOptions.
  BORDER_BEST: { label: 'BEST', score: 0 },
  BORDER_S: { label: 'S', score: 975_000 },
  BORDER_S_PLUS: { label: 'S+', score: 990_000 },
  BORDER_SS: { label: 'SS', score: 1_000_000 },
  BORDER_SS_PLUS: { label: 'SS+', score: 1_005_000 },
  BORDER_SSS: { label: 'SSS', score: 1_007_500 },
  BORDER_SSS_PLUS: { label: 'SSS+', score: 1_009_000 },
};

const SEEN_TICK_RING_SIZE = 64;

/**
 * Zero-GC pre-allocated quad batcher for Layer 14 On-Track FieldInfo (11 native modes plus FAST_LATE)
 * and 3D World-Z JudgePos popups in a single batched draw call each.
 */
const FIELD_INFO_Y = 0.01;
const FIELD_LABEL_Z = -165.5;
// chu_count_combo.afb, root and digit group. The 11.5-unit leaf offset scales too.
const COMBO_BASE_Z = SPACE.Z_JUDGE - 5 - 55;
export const NUMBER_ROW_Z = -131.5;
const NUMBER_ROW_STEP = 8.4;
/** The field shows no combo below this count. */
export const COMBO_SHOWN_FROM = 5;
/** Centre of the ones digit and digit spacing for 1..5 combo digits. */
const COMBO_ONES_X = [0, 9, 17, 24, 30];
const COMBO_STEP = [18, 18, 17, 16, 15];

// chu_count_border_s.afb, two nodes labelled 900. Tracks 402 and 100.
const BORDER_ROWS: Readonly<Record<string, number>> = {
  BORDER_BEST: 0, BORDER_S: 1, BORDER_S_PLUS: 4, BORDER_SS: 2, BORDER_SS_PLUS: 5, BORDER_SSS: 3, BORDER_SSS_PLUS: 6,
};
const BORDER_ROW_X = [-2.3, 0.2, 1.6, 3.4, 1.8, 3.2, 5.2];
const BORDER_LABEL_X = [-0.02, 0.32, 0.31, 0.30, 0.32, 0.30, 0.31];
const BORDER_V0 = [0, 0.14453, 0.28516, 0.42188, 0.5625, 0.70313, 0.84375];
const BORDER_V1 = [0.13281, 0.27344, 0.411016, 0.55078, 0.69141, 0.83203, 0.96875];
// Mini counter node 100, children 201..207 and punctuation 208..209.
const MINI_ONES_X = [0, 4.2, 8.4, 12.6, 16.8, 21.5, 26.2];
const MINI_DIGIT_X = [0, -8.4, -16.8, -26.2, -34.6, -43, -52.4];
export const MINI_ROOT_Z = SPACE.Z_JUDGE - 128.5;

/** World size, vertical offset and texture cell of one judgement sprite. */
interface JudgeSprite {
  w: number;
  h: number;
  offsetY: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

function judgeSprite(
  w: number, h: number, offsetY: number, u0: number, u1: number, v0: number, v1: number,
): JudgeSprite {
  return { w, h, offsetY, u0, v0, u1, v1 };
}

export const JUDGE_TEXT_FRAMES = 25;
export const AIR_TEXT_FRAMES = 30;

/** Height of a ground judgement text, `CHU_EF_Tap_text`. */
export function judgeTextY(age: number): number {
  return 18 * Math.pow(Math.min(1, age / 25), 0.15);
}

export function judgeTextAlpha(age: number): number {
  if (age < 3) return (age / 3) * (129 / 255);
  if (age < 20) return 129 / 255 + ((age - 3) / 17) * (126 / 255);
  return Math.max(0, (25 - age) / 5);
}

/** Height of an Air judgement text, `CHU_EF_Tap_textAirAction`: it rises, rests, and rises again from frame 24. */
export function airTextY(age: number): number {
  return 7 + 6 * Math.pow(Math.min(1, age / 8), 0.4) + 6 * Math.pow(Math.min(1, Math.max(0, age - 24) / 10), 0.4);
}

export function airTextAlpha(age: number): number {
  return Math.max(0, Math.min(1, age / 3, (AIR_TEXT_FRAMES - age) / 3));
}

/** Air Hold compares the action index, Air Slide tests the segment's end flag. */
export function isLastAirAction(ev: JudgeEvent, note: NoteData | undefined, tick?: JudgeTick): boolean {
  if (tick?.category === 'AIR_ACTION' && tick.noteId === ev.noteId) {
    // 0xc488ad and 0xc4664d. An AHX tail adds no checker after the last AHD.
    if (note?.airType === 5 && note.airEndAction === false && note.airHoldNodes) {
      for (let i = note.airHoldNodes.length - 1; i >= 0; i--) {
        const action = note.airHoldNodes[i];
        if (action.hasAction) return tick.resTick === action.resTick;
      }
    }
    return tick.isEndTick;
  }
  // Compatibility for events supplied without a chart.
  if (note?.airEndMsec === undefined) return true;
  return ev.frame - ev.deltaFrame >= (note.airEndMsec * 60) / 1000 - 1;
}

/** Depth offset of a judgement text by note type, added to the Judge Position option. */
function judgeTextZ(ev: JudgeEvent, note: NoteData | undefined, tick?: JudgeTick): number {
  switch (ev.category) {
    case 'AIR':
      return note && note.airType >= 5 ? -40 : -30;
    case 'AIR_HOLD_TICK':
    case 'AIR_SLIDE_TICK':
    case 'MINE':
      return -40;
    case 'AIR_ACTION':
      return isLastAirAction(ev, note, tick) ? 0 : -40;
    default:
      return 0;
  }
}

/** Cells of `chu_ef_textset`, keyed by judgement text ('' = hidden) and FAST / LATE side. */
const JUDGE_SPRITES: Readonly<Record<JudgePopupDecision['mainKey'], Partial<Record<JudgePopupDecision['subKey'], JudgeSprite>>>> = {
  CRITICAL: {
    '': judgeSprite(12, 3.537, 0.06, 0.477, 1, 0.111, 0.266),
    LATE: judgeSprite(12, 4.612, -0.49, 0.477, 1, 0.598, 0.799),
    FAST: judgeSprite(12, 4.612, -0.49, 0.477, 1, 0.799, 1),
  },
  JUSTICE: {
    '': judgeSprite(12, 2.552, 0.52, 0.477, 1, 0, 0.111),
    LATE: judgeSprite(12, 3.806, -0.12, 0.477, 1, 0.266, 0.432),
    FAST: judgeSprite(12, 3.806, -0.12, 0.477, 1, 0.432, 0.598),
  },
  ATTACK: {
    '': judgeSprite(9, 2.102, 0.45, 0, 0.477, 0.111, 0.223),
    LATE: judgeSprite(9, 3.135, -0.1, 0, 0.477, 0.266, 0.432),
    FAST: judgeSprite(9, 3.135, -0.1, 0, 0.477, 0.432, 0.598),
  },
  MISS: { '': judgeSprite(4.813, 1.781, 0.41, 0.088, 0.389, 0, 0.111) },
  '': {
    FAST: judgeSprite(5.46, 1.88, -1.85, 0.238, 0.477, 0.596, 0.68),
    LATE: judgeSprite(5.46, 1.88, -1.85, 0, 0.238, 0.596, 0.68),
  },
};
// Without the composite texture, place the two labels at their individual cast centres.
export function groundLabelOffset(key: JudgePopupDecision['mainKey'] | JudgePopupDecision['subKey']): number {
  if (!key) return 0;
  return key === 'FAST' || key === 'LATE' ? JUDGE_SPRITES[''][key]!.offsetY : JUDGE_SPRITES[key]['']!.offsetY;
}

/** Text scale, text offset, badge scale and badge offset of each `CHU_EF_Tap_textAirAction` variant. */
interface AirTextLayout {
  scale: number;
  offsetY: number;
  sideOffsetY: number;
  badgeScale: number;
  badgeOffsetY: number;
}
const AIR_TEXT_LAYOUTS: Readonly<Record<JudgePopupDecision['mainKey'], AirTextLayout>> = {
  CRITICAL: { scale: 0.8, offsetY: 0, sideOffsetY: -0.4, badgeScale: 0.9, badgeOffsetY: 2.2 },
  JUSTICE: { scale: 0.8, offsetY: 0.5, sideOffsetY: 0, badgeScale: 0.9, badgeOffsetY: 2.2 },
  ATTACK: { scale: 1, offsetY: 0.445, sideOffsetY: -0.1, badgeScale: 0.9, badgeOffsetY: 2.2 },
  MISS: { scale: 1, offsetY: 0.35, sideOffsetY: 0.35, badgeScale: 0.7, badgeOffsetY: 1.7 },
  '': { scale: 1.25, offsetY: 0.4375, sideOffsetY: 0.4375, badgeScale: 0.9, badgeOffsetY: 2.2 },
};
const HEAVEN_SPRITE = judgeSprite(12, 3.537, 0.06, 0, 1, 0.02, 0.96);
const AIR_BADGES: Readonly<Record<JudgePopupDecision['mainKey'], JudgeSprite | null>> = {
  CRITICAL: judgeSprite(12, 9, 0, 0, 0.5, 0, 0.5),
  JUSTICE: judgeSprite(12, 9, 0, 0.5, 1, 0, 0.5),
  ATTACK: judgeSprite(12, 9, 0, 0, 0.5, 0.5, 1),
  MISS: judgeSprite(12, 9, 0, 0.5, 1, 0.5, 1),
  '': null,
};

export class GlyphQuadBatcher {
  public readonly atlas: GlyphAtlasData;
  public readonly vertices: Float32Array;
  public readonly indices: Uint32Array;
  public vertexCount = 0;
  public indexCount = 0;
  public quadCount = 0;

  private readonly maxQuads: number;
  private readonly digitBuf = new Int8Array(16);
  private readonly decisionScratch: JudgePopupDecision = {
    showMain: false,
    mainKey: '',
    isHeaven: false,
    showSub: false,
    subKey: '',
    worldZ: SPACE.Z_JUDGE,
  };

  // Pre-allocated ring buffer of active 3D judge popups + zero-GC seen-tick dedup ring
  public readonly popups: ActiveJudgePopup[];
  private readonly popupSlots: EffectSlots;
  private readonly seenTickIds = new Int32Array(SEEN_TICK_RING_SIZE);
  private seenTickCursor = 0;
  private lastIngestMs = -1e9;

  constructor(atlas: GlyphAtlasData, maxQuads = 512, maxPopups = 24) {
    this.atlas = atlas;
    this.maxQuads = maxQuads;
    this.vertices = new Float32Array(maxQuads * 4 * GLYPH_VERTEX_FLOATS);
    this.indices = new Uint32Array(maxQuads * 6);
    this.seenTickIds.fill(-1);
    this.popups = [];
    this.popupSlots = new EffectSlots(Math.min(24, Math.max(0, maxPopups)));
    for (let i = 0; i < Math.min(24, maxPopups); i++) {
      this.popups.push({
        active: false,
        startMs: 0,
        worldX: 0,
        worldZ: SPACE.Z_JUDGE,
        grade: GRADE_JHV,
        timingSide: 'NONE',
        tickId: -1,
        isSubTick: false,
        category: 'TAP',
      });
    }
  }

  reset(): void {
    this.vertexCount = 0;
    this.indexCount = 0;
    this.quadCount = 0;
  }

  clearPopups(): void {
    for (let i = 0; i < this.popups.length; i++) {
      this.popups[i].active = false;
    }
    this.popupSlots.reset();
    this.seenTickIds.fill(-1);
    this.seenTickCursor = 0;
    this.lastIngestMs = -1e9;
  }

  private hasSeenTick(tickId: number): boolean {
    for (let i = 0; i < SEEN_TICK_RING_SIZE; i++) {
      if (this.seenTickIds[i] === tickId) return true;
    }
    return false;
  }

  /**
   * Ingests new JudgeEvents into the zero-GC ring buffer of 3D world-Z popups,
   * deduplicating by tickId. Every judgement, ticks included, starts its own text; the oldest of
   * the 24 makes room.
   */
  ingestJudges(
    recentJudges: readonly JudgeEvent[],
    curMs: number,
    options: PlayOptions,
    notes?: readonly NoteData[],
    delayFrames = 0,
    ticks?: readonly JudgeTick[],
  ): void {
    if (curMs < this.lastIngestMs - 100) {
      this.clearPopups();
    }
    this.lastIngestMs = curMs;

    const zOff = JUDGE_POS_Z_OFFSETS[options.judgePosIndex] ?? 0;
    const worldZ = SPACE.Z_JUDGE + zOff;

    for (let i = 0; i < recentJudges.length; i++) {
      const ev = recentJudges[i];
      if (this.hasSeenTick(ev.tickId)) continue;

      this.seenTickIds[this.seenTickCursor] = ev.tickId;
      this.seenTickCursor = (this.seenTickCursor + 1) & (SEEN_TICK_RING_SIZE - 1);

      const newWorldX = SPACE.FIELD_X_MIN + (ev.lane + ev.width * 0.5) * SPACE.LANE_WIDTH;
      if (!this.popups.length) continue;
      const start = curMs + (delayFrames * 1000) / 60;
      const air = ev.category === 'AIR' || ev.category === 'AIR_ACTION';
      const duration = (air ? AIR_TEXT_FRAMES : JUDGE_TEXT_FRAMES) * 1000 / 60;
      const targetSlot = this.popups[this.popupSlots.acquire(start, duration)];
      targetSlot.active = true;
      targetSlot.startMs = start;
      targetSlot.worldX = newWorldX;
      targetSlot.worldZ = worldZ + judgeTextZ(ev, notes?.[ev.noteId], ticks?.[ev.tickId]);
      targetSlot.grade = ev.grade;
      targetSlot.timingSide = ev.timingSide;
      targetSlot.tickId = ev.tickId;
      targetSlot.isSubTick = isSubTickCategory(ev.category);
      targetSlot.category = ev.category;
    }
  }

  /**
   * Emits a flat horizontal quad lying on the track deck at `Y = worldY` (Layer 14 FieldInfo).
   */
  private emitTrackGlyph(
    key: string,
    cx: number,
    y: number,
    cz: number,
    w: number,
    d: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    if (this.quadCount >= this.maxQuads) return;
    const uv = this.atlas.glyphs[key];
    if (!uv) return;

    const hw = w * 0.5;
    const hd = d * 0.5;
    const base = this.vertexCount;
    let vo = base * GLYPH_VERTEX_FLOATS;
    const buf = this.vertices;

    // Far-left (v0 -> uv.v0), Far-right, Near-left (uv.v1), Near-right
    buf[vo++] = cx - hw; buf[vo++] = y; buf[vo++] = cz - hd;
    buf[vo++] = uv.u0;   buf[vo++] = uv.v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = y; buf[vo++] = cz - hd;
    buf[vo++] = uv.u1;   buf[vo++] = uv.v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx - hw; buf[vo++] = y; buf[vo++] = cz + hd;
    buf[vo++] = uv.u0;   buf[vo++] = uv.v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = y; buf[vo++] = cz + hd;
    buf[vo++] = uv.u1;   buf[vo++] = uv.v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    let io = this.indexCount;
    const idx = this.indices;
    idx[io++] = base;
    idx[io++] = base + 2;
    idx[io++] = base + 1;
    idx[io++] = base + 1;
    idx[io++] = base + 2;
    idx[io++] = base + 3;

    this.vertexCount = base + 4;
    this.indexCount = io;
    this.quadCount++;
  }

  /**
   * Emits a vertical billboard-aligned quad facing camera (+Z) at 3D world position (cx, cy, cz).
   */
  private emitVerticalGlyph(
    key: string,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    if (this.quadCount >= this.maxQuads) return;
    const uv = this.atlas.glyphs[key];
    if (!uv) return;

    const hw = w * 0.5;
    const hh = h * 0.5;
    const base = this.vertexCount;
    let vo = base * GLYPH_VERTEX_FLOATS;
    const buf = this.vertices;

    // Top-left, Top-right, Bottom-left, Bottom-right
    buf[vo++] = cx - hw; buf[vo++] = cy + hh; buf[vo++] = cz;
    buf[vo++] = uv.u0;   buf[vo++] = uv.v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = cy + hh; buf[vo++] = cz;
    buf[vo++] = uv.u1;   buf[vo++] = uv.v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx - hw; buf[vo++] = cy - hh; buf[vo++] = cz;
    buf[vo++] = uv.u0;   buf[vo++] = uv.v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = cy - hh; buf[vo++] = cz;
    buf[vo++] = uv.u1;   buf[vo++] = uv.v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    let io = this.indexCount;
    const idx = this.indices;
    idx[io++] = base;
    idx[io++] = base + 2;
    idx[io++] = base + 1;
    idx[io++] = base + 1;
    idx[io++] = base + 2;
    idx[io++] = base + 3;

    this.vertexCount = base + 4;
    this.indexCount = io;
    this.quadCount++;
  }

  /**
   * Emits a signed/unsigned integer as tabular digits flat on the track deck with ZERO allocations.
   */
  private emitTrackNumber(
    value: number,
    showPlusSign: boolean,
    minDigits: number,
    cx: number,
    y: number,
    cz: number,
    digitW: number,
    digitD: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    let v = Math.round(value);
    const neg = v < 0;
    if (neg) v = -v;

    let count = 0;
    if (v === 0) {
      this.digitBuf[count++] = 0;
    } else {
      while (v > 0 && count < 12) {
        this.digitBuf[count++] = v % 10;
        v = Math.floor(v / 10);
      }
    }
    while (count < minDigits && count < 12) {
      this.digitBuf[count++] = 0;
    }

    const hasSign = neg || showPlusSign;
    const totalChars = count + (hasSign ? 1 : 0);
    const step = digitW * 0.88;
    let curX = cx - ((totalChars - 1) * step) * 0.5;

    if (hasSign) {
      this.emitTrackGlyph(neg ? '-' : '+', curX, y, cz, digitW, digitD, r, g, b, a);
      curX += step;
    }

    for (let i = count - 1; i >= 0; i--) {
      const d = this.digitBuf[i];
      const key =
        d === 0 ? '0' : d === 1 ? '1' : d === 2 ? '2' : d === 3 ? '3' : d === 4 ? '4' :
        d === 5 ? '5' : d === 6 ? '6' : d === 7 ? '7' : d === 8 ? '8' : '9';
      this.emitTrackGlyph(key, curX, y, cz, digitW, digitD, r, g, b, a);
      curX += step;
    }
  }

  /**
   * Emits Layer 14 On-Track `FieldInfo` for all 11 modes into this batcher (1 draw call!).
   */
  emitFieldInfo(mode: FieldInfoMode, snapshot: SimulationSnapshot, bestScore = 0): void {
    if (mode === 'OFF') return;

    const y = 0.06;
    const labelZ = -238.0;
    const valueZ = -195.0;

    if (mode !== 'FAST_LATE' && snapshot.combo >= COMBO_SHOWN_FROM) {
      // Live mid-song pace coloring: luminous gold on AJ/AJC pace, cyan on FC pace, white otherwise
      let r = 0.92, g = 0.97, b = 1.0;
      const isAjPace =
        snapshot.lamp === 'AJC' ||
        snapshot.lamp === 'AJ' ||
        (snapshot.counts.mis === 0 && snapshot.counts.atk === 0);
      const isFcPace = snapshot.lamp === 'FC' || snapshot.counts.mis === 0;
      if (isAjPace) {
        r = 1.0; g = 0.88; b = 0.32;
      } else if (isFcPace) {
        r = 0.38; g = 0.92; b = 1.0;
      }
      this.emitTrackGlyph('COMBO', 0, y, labelZ, 20.0, 14.0, r, g, b, 0.68);
      this.emitTrackNumber(snapshot.combo, false, 1, 0, y, valueZ, 11.5, 36.0, r, g, b, 0.86);
    }
    if (mode === 'COMBO') return;
    if (mode === 'SCORE' || mode === 'SCORE_MINUS') {
      const value = mode === 'SCORE' ? snapshot.score : snapshot.ceilingScore;
      this.emitTrackGlyph('SCORE', -20.5, y, MINI_ROOT_Z - 3.5, 19, 8, 1, 1, 1, 1);
      this.emitTrackNumber(value, false, 1, 10, y, MINI_ROOT_Z - 4.27, 5.85, 10.14, 1, 1, 1, 1);
      return;
    }

    if (mode === 'FAST_LATE') {
      this.emitTrackGlyph('FAST', -12.0, y, labelZ, 13.0, 13.0, 0.25, 0.72, 1.0, 0.62);
      this.emitTrackNumber(snapshot.counts.fast, false, 1, -12.0, y, valueZ, 7.8, 24.0, 0.35, 0.82, 1.0, 0.72);
      this.emitTrackGlyph('LATE', 12.0, y, labelZ, 13.0, 13.0, 1.0, 0.32, 0.45, 0.62);
      this.emitTrackNumber(snapshot.counts.late, false, 1, 12.0, y, valueZ, 7.8, 24.0, 1.0, 0.42, 0.52, 0.72);
      return;
    }

    const border = BORDER_TARGETS[mode];
    if (border) {
      const margin = snapshot.ceilingScore - (mode === 'BORDER_BEST' ? bestScore : border.score);
      if (margin < 0) return;
      const row = BORDER_ROWS[mode];
      const x = 0.35 - 20.5 + 23.5 * BORDER_LABEL_X[row];
      // Centre the existing procedural glyph pair about the AFB label.
      this.emitTrackGlyph('BORDER', x - 5.5, y, MINI_ROOT_Z - 3.8, 17, 8.6, 1, 1, 1, 1);
      this.emitTrackGlyph(border.label, x + 8.5, y, MINI_ROOT_Z - 3.8, 11, 8.6, 1, 1, 1, 1);
      this.emitTrackNumber(margin, false, 1, 12.35 + BORDER_ROW_X[row], y, MINI_ROOT_Z - 4.27,
        5.85, 10.14, 1, 1, 1, 1);
    }
  }

  /**
   * Emits all live 3D World-Z `JudgePos` popups into this batcher (1 draw call!).
   */
  emitJudgePopups(curMs: number, options: PlayOptions): void {
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[this.popupSlots.drawOrder[i]];
      if (!p.active) continue;
      const air = p.category === 'AIR' || p.category === 'AIR_ACTION';
      const age = (curMs - p.startMs) * 60 / 1000;
      if (age < 0) continue;
      if (age >= (air ? AIR_TEXT_FRAMES : JUDGE_TEXT_FRAMES)) {
        p.active = false;
        continue;
      }

      const dec = evaluateJudgePopupDisplay(
        p.grade,
        p.timingSide,
        options.judgeDisplayMode,
        options.fastLateMode,
        options.judgePosIndex,
        this.decisionScratch,
        options.judgeDetail,
      );

      const alpha = air ? airTextAlpha(age) : judgeTextAlpha(age);
      const liftY = air ? airTextY(age) : judgeTextY(age);
      const cz = p.worldZ;

      if (dec.showMain && dec.mainKey !== '') {
        let r = 1.0, g = 0.92, b = 0.35;
        let glyphKey: string = dec.mainKey;
        if (dec.mainKey === 'CRITICAL') {
          glyphKey = 'JUSTICE CRITICAL';
          if (dec.isHeaven && options.showJusticeHeaven) {
            // Luminous pearl-gold JHV highlight
            r = 1.0; g = 0.98; b = 0.78;
          } else {
            r = 1.0; g = 0.84; b = 0.18;
          }
        } else if (dec.mainKey === 'JUSTICE') {
          r = 1.0; g = 0.56; b = 0.15;
        } else if (dec.mainKey === 'ATTACK') {
          r = 0.25; g = 0.88; b = 0.45;
        } else {
          r = 0.65; g = 0.68; b = 0.78;
        }
        const uv = this.atlas.glyphs[glyphKey] ?? this.atlas.glyphs[dec.mainKey];
        const sprite = JUDGE_SPRITES[dec.mainKey]['']!;
        const w = uv ? Math.min(sprite.w, sprite.h * uv.aspect) : sprite.w;
        this.emitVerticalGlyph(glyphKey, p.worldX, liftY + sprite.offsetY, cz, w, sprite.h, r, g, b, alpha);
      }

      if (dec.showSub && dec.subKey !== '') {
        const isFast = dec.subKey === 'FAST';
        const r = isFast ? 0.22 : 1.0;
        const g = isFast ? 0.76 : 0.28;
        const b = isFast ? 1.0 : 0.42;
        const sprite = JUDGE_SPRITES[''][dec.subKey]!;
        this.emitVerticalGlyph(dec.subKey, p.worldX, liftY + sprite.offsetY, cz, sprite.w, sprite.h, r, g, b, alpha);
      }
    }
  }

  /**
   * Emits a flat track-lying quad sampling an explicit UV rect from `texArcadeGlyphs`.
   */
  private emitTrackUvRect(
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    cx: number,
    y: number,
    cz: number,
    w: number,
    d: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    if (this.quadCount >= this.maxQuads) return;

    const hw = w * 0.5;
    const hd = d * 0.5;
    const base = this.vertexCount;
    let vo = base * GLYPH_VERTEX_FLOATS;
    const buf = this.vertices;

    buf[vo++] = cx - hw; buf[vo++] = y; buf[vo++] = cz - hd;
    buf[vo++] = u0;      buf[vo++] = v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = y; buf[vo++] = cz - hd;
    buf[vo++] = u1;      buf[vo++] = v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx - hw; buf[vo++] = y; buf[vo++] = cz + hd;
    buf[vo++] = u0;      buf[vo++] = v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = y; buf[vo++] = cz + hd;
    buf[vo++] = u1;      buf[vo++] = v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    let io = this.indexCount;
    const idx = this.indices;
    idx[io++] = base;
    idx[io++] = base + 2;
    idx[io++] = base + 1;
    idx[io++] = base + 1;
    idx[io++] = base + 2;
    idx[io++] = base + 3;

    this.vertexCount = base + 4;
    this.indexCount = io;
    this.quadCount++;
  }

  /**
   * Emits a vertical billboard quad sampling an explicit UV rect from `texArcadeGlyphs`.
   */
  private emitVerticalUvRect(
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    if (this.quadCount >= this.maxQuads) return;

    const hw = w * 0.5;
    const hh = h * 0.5;
    const base = this.vertexCount;
    let vo = base * GLYPH_VERTEX_FLOATS;
    const buf = this.vertices;

    buf[vo++] = cx - hw; buf[vo++] = cy + hh; buf[vo++] = cz;
    buf[vo++] = u0;      buf[vo++] = v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = cy + hh; buf[vo++] = cz;
    buf[vo++] = u1;      buf[vo++] = v0;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx - hw; buf[vo++] = cy - hh; buf[vo++] = cz;
    buf[vo++] = u0;      buf[vo++] = v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    buf[vo++] = cx + hw; buf[vo++] = cy - hh; buf[vo++] = cz;
    buf[vo++] = u1;      buf[vo++] = v1;
    buf[vo++] = r; buf[vo++] = g; buf[vo++] = b; buf[vo++] = a;

    let io = this.indexCount;
    const idx = this.indices;
    idx[io++] = base;
    idx[io++] = base + 2;
    idx[io++] = base + 1;
    idx[io++] = base + 1;
    idx[io++] = base + 2;
    idx[io++] = base + 3;

    this.vertexCount = base + 4;
    this.indexCount = io;
    this.quadCount++;
  }

  /** Splits a value into `digitBuf`, ones digit first, and returns the digit count. */
  private splitDigits(value: number, minDigits: number): number {
    let v = Math.abs(Math.round(value));
    let count = 0;
    do {
      this.digitBuf[count++] = v % 10;
      v = Math.floor(v / 10);
    } while ((v > 0 || count < minDigits) && count < 12);
    return count;
  }

  private emitTrackSprite(
    rect: ArcadeGlyphSubRect | undefined,
    cx: number,
    cz: number,
    w: number,
    d: number,
  ): void {
    if (rect) this.emitTrackUvRect(rect.u0, rect.v0, rect.u1, rect.v1, cx, FIELD_INFO_Y, cz, w, d, 1, 1, 1, 1);
  }

  private emitTrackDigit(strip: ArcadeGlyphEntry, digit: number, cx: number, cz: number, w: number, d: number): void {
    const slot = (strip.u1 - strip.u0) * 0.1;
    const u0 = strip.u0 + digit * slot;
    this.emitTrackUvRect(u0, strip.v0, u0 + slot, strip.v1, cx, FIELD_INFO_Y, cz, w, d, 1, 1, 1, 1);
  }

  private lastCounterValue = -1;
  private lastCounterMode: FieldInfoMode = 'OFF';
  private counterStart = 0;
  private lastCounterFrame = -Infinity;

  /** d67113 and d67127 always request the small score and border variants. */
  private emitMiniCounter(
    glyphs: Record<string, ArcadeGlyphEntry>, mode: FieldInfoMode, value: number, frame: number,
  ): void {
    const row = BORDER_ROWS[mode];
    let cx = 10;
    if (row !== undefined) {
      const sheet = glyphs.border_labels;
      if (!sheet) return;
      const du = sheet.u1 - sheet.u0;
      const dv = sheet.v1 - sheet.v0;
      cx = 0.35 + BORDER_ROW_X[row] + 12;
      this.emitTrackUvRect(
        sheet.u0 + du * 0.0625, sheet.v0 + dv * BORDER_V0[row],
        sheet.u0 + du * 0.9375, sheet.v0 + dv * BORDER_V1[row],
        0.35 - 20.5 + 23.5 * BORDER_LABEL_X[row], FIELD_INFO_Y, MINI_ROOT_Z - 3.8,
        1.4 * 23.5, 8.6, 1, 1, 1, 1,
      );
    } else {
      this.emitTrackSprite(glyphs.score_text_small ?? glyphs.score_text, -20.5, MINI_ROOT_Z - 3.5, 19, 8);
    }
    if (mode !== this.lastCounterMode || this.lastCounterValue !== value || frame < this.lastCounterFrame) {
      this.counterStart = frame;
      this.lastCounterValue = value;
      this.lastCounterMode = mode;
    }
    this.lastCounterFrame = frame;
    const rise = Math.max(0, 1 - Math.abs(frame - this.counterStart - 6) / 6);
    const bounce = rise * rise * (3 - 2 * rise);
    const sx = 0.65 * (1 + 0.1 * bounce);
    const sz = 0.78 * (1 + 0.15 * bounce);
    const z = MINI_ROOT_Z + 0.8 - 0.78 * 2 * bounce;
    const count = this.splitDigits(value, 1);
    const ones = cx + 0.65 * MINI_ONES_X[count - 1];
    for (let i = 0; i < count; i++) {
      this.emitTrackDigit(glyphs.white_digits, this.digitBuf[i], ones + 0.65 * MINI_DIGIT_X[i],
        z - 6.5 * sz, 9 * sx, 13 * sz);
      if (i === 3 || i === 6) {
        const x = ones - 0.65 * (i === 3 ? 21.5 : 47.7);
        this.emitTrackSprite(glyphs.comma, x, z + 2 * (0.78 - sz), 2 * sx, 4 * sz);
      }
    }
  }

  /** Number row for the FAST / LATE extension. */
  private emitTrackNumberRow(
    strip: ArcadeGlyphEntry,
    comma: ArcadeGlyphSubRect | undefined,
    value: number,
    minDigits: number,
    cx: number,
  ): void {
    const count = this.splitDigits(value, minDigits);
    const onesX = cx + (NUMBER_ROW_STEP * (count - 1)) / 2;
    for (let i = 0; i < count; i++) {
      const x = onesX - i * NUMBER_ROW_STEP;
      this.emitTrackDigit(strip, this.digitBuf[i], x, NUMBER_ROW_Z, 9, 13);
      if (i > 0 && i % 3 === 0) this.emitTrackSprite(comma, x + NUMBER_ROW_STEP / 2, NUMBER_ROW_Z + 6.5, 2, 4);
    }
  }

  /**
   * Emits the on-track read-out with the layout of the original `chu_count_*` effects: label and
   * digits lie flat on the lane, untinted; the combo digits bounce for 12 frames on every change
   * using the AFNC type 1003 curves on nodes 201 through 205.
   */
  emitArcadeFieldInfo(
    pack: GameAssetPack,
    mode: FieldInfoMode,
    snapshot: SimulationSnapshot,
    curFrame: number,
    comboChangedFrame: number,
    bestScore = 0,
  ): void {
    if (mode === 'OFF') return;
    const glyphs = pack.arcadeGlyphs.glyphs;
    const { combo_digits: comboDigits, white_digits: white, red_digits: red, comma } = glyphs;

    if (mode !== 'FAST_LATE' && snapshot.combo >= COMBO_SHOWN_FROM) {
      this.emitTrackSprite(glyphs.combo_text, 0, FIELD_LABEL_Z, 37, 17);
      const count = this.splitDigits(Math.min(99999, snapshot.combo), 1);
      const layout = Math.min(count, COMBO_ONES_X.length) - 1;
      const t = Math.max(0, Math.min(1, (curFrame - comboChangedFrame) / 12));
      const rise = 1 - Math.abs(2 * t - 1);
      const bounce = rise * rise * (3 - 2 * rise);
      for (let i = 0; i < count; i++) {
        this.emitTrackDigit(
          comboDigits,
          this.digitBuf[i],
          COMBO_ONES_X[layout] - i * COMBO_STEP[layout],
          COMBO_BASE_Z - 2 * bounce - 11.5 * (1 + 0.15 * bounce),
          20 * (1 + 0.1 * bounce),
          23 * (1 + 0.15 * bounce),
        );
      }
    }
    if (mode === 'COMBO') return;
    if (mode === 'SCORE' || mode === 'SCORE_MINUS') {
      this.emitMiniCounter(glyphs, mode, mode === 'SCORE' ? snapshot.score : snapshot.ceilingScore, curFrame);
      return;
    }

    if (mode === 'FAST_LATE') {
      const judgeSub = glyphs.judge_textset?.subRects;
      this.emitTrackSprite(judgeSub?.FAST, -16, FIELD_LABEL_Z, 18, 17);
      this.emitTrackSprite(judgeSub?.LATE, 16, FIELD_LABEL_Z, 18, 17);
      this.emitTrackNumberRow(white, undefined, snapshot.counts.fast, 1, -16);
      this.emitTrackNumberRow(red, undefined, snapshot.counts.late, 1, 16);
      return;
    }

    const border = BORDER_TARGETS[mode];
    if (border) {
      const margin = snapshot.ceilingScore - (mode === 'BORDER_BEST' ? bestScore : border.score);
      if (margin >= 0) this.emitMiniCounter(glyphs, mode, margin, curFrame);
    }
  }

  private emitJudgeSprite(
    sheet: ArcadeGlyphSubRect,
    sprite: JudgeSprite,
    scale: number,
    cx: number,
    cy: number,
    cz: number,
    alpha: number,
  ): void {
    const du = sheet.u1 - sheet.u0;
    const dv = sheet.v1 - sheet.v0;
    this.emitVerticalUvRect(
      sheet.u0 + sprite.u0 * du,
      sheet.v0 + sprite.v0 * dv,
      sheet.u0 + sprite.u1 * du,
      sheet.v0 + sprite.v1 * dv,
      cx,
      cy,
      cz,
      sprite.w * scale,
      sprite.h * scale,
      1, 1, 1, alpha,
    );
  }

  /** Emits the live judgement texts with the sprite cells and timing of `CHU_EF_Tap_text*`. */
  emitArcadeJudgePopups(pack: GameAssetPack, curMs: number, options: PlayOptions): void {
    const glyphs = pack.arcadeGlyphs.glyphs;
    const sheet = glyphs.judge_textset;
    if (!sheet) {
      this.emitJudgePopups(curMs, options);
      return;
    }

    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[this.popupSlots.drawOrder[i]];
      if (!p.active) continue;
      const age = ((curMs - p.startMs) * 60) / 1000;
      const isAir = p.category === 'AIR' || p.category === 'AIR_ACTION';
      if (age < 0) continue;
      if (age >= (isAir ? AIR_TEXT_FRAMES : JUDGE_TEXT_FRAMES)) {
        p.active = false;
        continue;
      }
      const dec = evaluateJudgePopupDisplay(
        p.grade, p.timingSide, options.judgeDisplayMode, options.fastLateMode, options.judgePosIndex, this.decisionScratch,
        options.judgeDetail,
      );
      if (!dec.showMain && !dec.showSub) continue;

      const side = dec.showSub ? dec.subKey : '';
      const alpha = isAir ? airTextAlpha(age) : judgeTextAlpha(age);
      const y = isAir ? airTextY(age) : judgeTextY(age);
      const air = isAir ? AIR_TEXT_LAYOUTS[dec.showMain ? dec.mainKey : ''] : null;
      const scale = air ? air.scale : 1;

      if (air) {
        const badge = dec.showMain ? AIR_BADGES[dec.mainKey] : dec.subKey === 'FAST' ? AIR_BADGES.CRITICAL : AIR_BADGES.JUSTICE;
        const badgeSheet = dec.showMain ? glyphs.air_action_text : glyphs.air_action_fl;
        if (badge && badgeSheet) this.emitJudgeSprite(badgeSheet, badge, air.badgeScale, p.worldX, y + air.badgeOffsetY, p.worldZ - 0.1, alpha);
      }
      if (!air && dec.showMain && dec.isHeaven && options.showJusticeHeaven && glyphs.judge_heaven) {
        this.emitJudgeSprite(glyphs.judge_heaven, HEAVEN_SPRITE, scale, p.worldX, y + HEAVEN_SPRITE.offsetY, p.worldZ, alpha);
        continue;
      }
      const sprite = JUDGE_SPRITES[dec.showMain ? dec.mainKey : ''][side];
      if (sprite) {
        const offsetY = air ? (side ? air.sideOffsetY : air.offsetY) : sprite.offsetY;
        this.emitJudgeSprite(sheet, sprite, scale, p.worldX, y + offsetY, p.worldZ, alpha);
      }
    }
  }
}
