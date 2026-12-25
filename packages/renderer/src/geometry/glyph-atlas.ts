import {
  JUDGE_POS_Z_OFFSETS,
  SPACE,
  type FastLateDisplayMode,
  type JudgeDisplayMode,
  type JudgeEvent,
  type PlayOptions,
  type SimulationSnapshot,
} from '@muniplay/core';
import type { FieldInfoMode } from '../types.js';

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
): JudgePopupDecision {
  const zOff = JUDGE_POS_Z_OFFSETS[judgePosIndex] ?? 0;
  out.worldZ = SPACE.Z_JUDGE + zOff;
  out.isHeaven = grade === GRADE_JHV;

  if (judgeDisplayMode === 'OFF') {
    out.showMain = false;
    out.mainKey = '';
    out.showSub = false;
    out.subKey = '';
    return out;
  }

  let showMain = true;
  if (judgeDisplayMode === 'NO_JHV' && grade === GRADE_JHV) {
    showMain = false;
  } else if (judgeDisplayMode === 'ERROR_ONLY' && grade >= GRADE_JCR) {
    showMain = false;
  }

  let mainKey: JudgePopupDecision['mainKey'] = '';
  if (showMain) {
    if (grade >= GRADE_JCR) mainKey = 'CRITICAL';
    else if (grade === GRADE_JUSTICE) mainKey = 'JUSTICE';
    else if (grade === GRADE_ATTACK) mainKey = 'ATTACK';
    else mainKey = 'MISS';
  }

  // CRITICAL RULE: JHV unconditionally suppresses FAST/LATE!
  let showSub = false;
  let subKey: JudgePopupDecision['subKey'] = '';
  if (
    grade !== GRADE_JHV &&
    grade !== GRADE_GUILTY &&
    (timingSide === 'FAST' || timingSide === 'LATE') &&
    fastLateMode !== 'OFF'
  ) {
    if (
      fastLateMode === 'ALL' ||
      (fastLateMode === 'JUSTICE_BELOW' && grade <= GRADE_JUSTICE) ||
      (fastLateMode === 'ATTACK_BELOW' && grade <= GRADE_ATTACK)
    ) {
      showSub = true;
      subKey = timingSide;
    }
  }

  out.showMain = showMain;
  out.mainKey = mainKey;
  out.showSub = showSub;
  out.subKey = subKey;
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
  BORDER_S: { label: 'S', score: 975_000 },
  BORDER_S_PLUS: { label: 'S+', score: 990_000 },
  BORDER_SS: { label: 'SS', score: 1_000_000 },
  BORDER_SS_PLUS: { label: 'SS+', score: 1_005_000 },
  BORDER_SSS: { label: 'SSS', score: 1_007_500 },
  BORDER_SSS_PLUS: { label: 'SSS+', score: 1_009_000 },
};

const SEEN_TICK_RING_SIZE = 64;
const POPUP_NEIGHBORHOOD_WORLD_X = 14.5; // Guarantees zero horizontal overlap for 13.6-wide JUSTICE CRITICAL quads

/**
 * Zero-GC pre-allocated quad batcher for Layer 14 On-Track FieldInfo (11 modes)
 * and 3D World-Z JudgePos popups in a single batched draw call each.
 */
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
  private popupCursor = 0;
  private readonly seenTickIds = new Int32Array(SEEN_TICK_RING_SIZE);
  private seenTickCursor = 0;
  private lastIngestMs = -1e9;

  constructor(atlas: GlyphAtlasData, maxQuads = 512, maxPopups = 32) {
    this.atlas = atlas;
    this.maxQuads = maxQuads;
    this.vertices = new Float32Array(maxQuads * 4 * GLYPH_VERTEX_FLOATS);
    this.indices = new Uint32Array(maxQuads * 6);
    this.seenTickIds.fill(-1);
    this.popups = [];
    for (let i = 0; i < maxPopups; i++) {
      this.popups.push({
        active: false,
        startMs: 0,
        worldX: 0,
        worldZ: SPACE.Z_JUDGE,
        grade: GRADE_JHV,
        timingSide: 'NONE',
        tickId: -1,
        isSubTick: false,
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
    this.popupCursor = 0;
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
   * deduplicating by tickId and superseding overlapping popups within the same 2-lane neighborhood.
   */
  ingestJudges(recentJudges: readonly JudgeEvent[], curMs: number, options: PlayOptions): void {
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
      const isSub = isSubTickCategory(ev.category);

      // Deduplicate/supersede within same 2-lane neighborhood so popups never stack into unreadable text
      let targetSlot: ActiveJudgePopup | null = null;
      let skipSub = false;
      for (let j = 0; j < this.popups.length; j++) {
        const p = this.popups[j];
        if (!p.active) continue;
        const pLife = p.isSubTick ? 180 : 300;
        if (curMs - p.startMs > pLife) {
          p.active = false;
          continue;
        }
        if (Math.abs(p.worldX - newWorldX) <= POPUP_NEIGHBORHOOD_WORLD_X) {
          if (isSub && !p.isSubTick && curMs - p.startMs < 140) {
            skipSub = true;
            break;
          }
          if (!targetSlot) {
            targetSlot = p;
          } else {
            p.active = false;
          }
        }
      }
      if (skipSub) continue;

      if (!targetSlot) {
        targetSlot = this.popups[this.popupCursor];
        this.popupCursor = (this.popupCursor + 1) % this.popups.length;
      }

      targetSlot.active = true;
      targetSlot.startMs = curMs;
      targetSlot.worldX = newWorldX;
      targetSlot.worldZ = worldZ;
      targetSlot.grade = ev.grade;
      targetSlot.timingSide = ev.timingSide;
      targetSlot.tickId = ev.tickId;
      targetSlot.isSubTick = isSub;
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
  emitFieldInfo(mode: FieldInfoMode, snapshot: SimulationSnapshot): void {
    if (mode === 'OFF') return;

    const y = 0.06;
    const labelZ = -238.0;
    const valueZ = -195.0;

    if (mode === 'COMBO') {
      if (snapshot.combo <= 0) return;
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
      return;
    }

    if (mode === 'SCORE') {
      this.emitTrackGlyph('SCORE', 0, y, labelZ, 20.0, 14.0, 0.85, 0.95, 1.0, 0.52);
      this.emitTrackNumber(snapshot.score, false, 7, 0, y, valueZ, 7.6, 26.0, 0.95, 0.98, 1.0, 0.68);
      return;
    }

    if (mode === 'SCORE_MINUS') {
      const diff = snapshot.ceilingScore - snapshot.maxScore; // <= 0
      this.emitTrackGlyph('SCORE', 0, y, labelZ, 20.0, 14.0, 1.0, 0.82, 0.45, 0.52);
      this.emitTrackNumber(diff, false, 1, 0, y, valueZ, 8.2, 28.0, 1.0, 0.86, 0.48, 0.7);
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
      const margin = snapshot.ceilingScore - border.score;
      const safe = margin >= 0;
      const r = safe ? 0.38 : 1.0;
      const g = safe ? 0.96 : 0.36;
      const b = safe ? 0.68 : 0.42;
      this.emitTrackGlyph('BORDER', -6.5, y, labelZ, 17.0, 13.0, r, g, b, 0.55);
      this.emitTrackGlyph(border.label, 10.5, y, labelZ, 11.0, 13.0, 1.0, 0.9, 0.4, 0.62);
      this.emitTrackNumber(margin, true, 1, 0, y, valueZ, 8.0, 27.0, r, g, b, 0.72);
    }
  }

  /**
   * Emits all live 3D World-Z `JudgePos` popups into this batcher (1 draw call!).
   */
  emitJudgePopups(curMs: number, options: PlayOptions): void {
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      if (!p.active) continue;
      const lifetimeMs = p.isSubTick ? 180.0 : 300.0;
      const age = curMs - p.startMs;
      if (age < 0 || age > lifetimeMs) {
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
      );

      const t = age / lifetimeMs;
      const popScale = t < 0.16 ? 0.8 + (t / 0.16) * 0.25 : 1.05 - ((t - 0.16) / 0.84) * 0.09;
      const alpha = t < 0.65 ? 1.0 : 1.0 - (t - 0.65) / 0.35;
      const liftY = (p.isSubTick ? 5.2 : 5.8) + t * 2.2;
      const cz = dec.worldZ;
      let mainH = (p.isSubTick ? 2.4 : 3.15) * popScale;

      if (dec.showMain && dec.mainKey !== '') {
        let r = 1.0, g = 0.92, b = 0.35;
        let glyphKey: string = dec.mainKey;
        if (dec.mainKey === 'CRITICAL') {
          glyphKey = 'JUSTICE CRITICAL';
          mainH = (p.isSubTick ? 1.8 : 2.15) * popScale;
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
        const w = Math.min(13.6, mainH * (uv ? uv.aspect : 3.2));
        this.emitVerticalGlyph(glyphKey, p.worldX, liftY, cz, w, mainH, r, g, b, alpha);
      }

      if (dec.showSub && dec.subKey !== '') {
        const isFast = dec.subKey === 'FAST';
        const r = isFast ? 0.22 : 1.0;
        const g = isFast ? 0.76 : 0.28;
        const b = isFast ? 1.0 : 0.42;
        const uv = this.atlas.glyphs[dec.subKey];
        const h = 1.85 * popScale;
        const w = h * (uv ? uv.aspect : 2.3);
        this.emitVerticalGlyph(dec.subKey, p.worldX, liftY + mainH * 0.78, cz, w, h, r, g, b, alpha);
      }
    }
  }
}
