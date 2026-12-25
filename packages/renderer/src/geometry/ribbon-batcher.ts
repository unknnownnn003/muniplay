import {
  AIR_COLOR_PALETTE,
  SPACE,
  calcPosXCenter,
  calcPosXEdge,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  type ChartData,
  type NoteData,
} from '@muniplay/core';
import { STANDARD_AIR_WORLD_Y, airHeightToWorldY } from '../math.js';

/**
 * Floats per ribbon vertex:
 * [x, y, z, u, v, r, g, b, a, flags, glow, guideHalfWidthNorm]
 */
export const RIBBON_VERTEX_FLOATS = 12;

export const RIBBON_FLAG = {
  HOLD: 0,
  SLIDE_WITH_GUIDE: 1,
  SLIDE_NO_GUIDE: 2, // slideMode === 1 (NCL)
  AIR_SHADOW: 3, // Layer 28 ground drop-shadow beneath AHD/ASD/ASC
  AIR_RIBBON: 4, // 3D AirHold / AirSlide translucent ribbon
  AIR_CRUSH_RAIL: 5, // 16-color Air-Crush (ALD) 3D rail
  SLIDE_JOINT: 6, // SLD/SXD interior relay joint bar (omitted on SLC/SXC)
} as const;

export type RibbonFlagCode = (typeof RIBBON_FLAG)[keyof typeof RIBBON_FLAG];

/**
 * Exact SDHD height-dependent width taper for 3D AirHold / AirSlide ribbons:
 * - Y <= 0      -> 0.75
 * - Y >= 15.574 -> 0.65
 * - linear interpolation between 0 and 15.574
 */
export function calcAirHeightTaper(worldY: number): number {
  if (worldY <= 0) return 0.75;
  if (worldY >= 15.574) return 0.65;
  return 0.65 + (1.0 - worldY / 15.574) * 0.1;
}

/**
 * Exact active-held sinusoidal glow pulse: `1.5 + 0.25 * sin(2 * PI * phase)`.
 */
export function calcActiveHoldGlow(phase: number): number {
  return 1.5 + 0.25 * Math.sin(2.0 * Math.PI * phase);
}

/**
 * Unpacks a 24-bit hex RGB color into normalized [0..1] RGB components without allocations.
 */
export function unpackRgbHex(hex: number, out: Float32Array, offset = 0): void {
  out[offset] = ((hex >>> 16) & 0xff) / 255.0;
  out[offset + 1] = ((hex >>> 8) & 0xff) / 255.0;
  out[offset + 2] = (hex & 0xff) / 255.0;
}

export interface RibbonSegmentInput {
  xL0: number;
  xR0: number;
  y0: number;
  z0: number;
  v0: number;
  xL1: number;
  xR1: number;
  y1: number;
  z1: number;
  v1: number;
  r: number;
  g: number;
  b: number;
  a: number;
  flags: RibbonFlagCode;
  glow: number;
  zClipMin?: number;
  zClipMax?: number;
}

/**
 * Zero-GC pre-allocated piecewise-linear ribbon mesh batcher.
 *
 * Guarantees:
 * - Zero heap allocations during steady-state `reset()` + `emit*()` calls.
 * - Exact analytical Z clipping to `[zMin, zMax]` (default `[-600.0, +50.0]`, and `zMax = -65.0` when held).
 * - Automatic triangle winding flip when `z1 > z0` (negative Soflan reverse scroll) so back-face culling
 *   never hides reversed ribbons.
 * - Continuous UV stretching and interior joint suppression for `SLC`/`SXC` (`isRelay === false`).
 * - `NCL` (`slideMode === 1`) flag hiding the `halfWidth = 2.0` center guide line.
 * - Air-Crush `NON` (`railInvisible`) rail suppression while keeping floating AirAction bars.
 */
export class RibbonBatcher {
  public vertices: Float32Array;
  public indices: Uint32Array;
  public vertexCount = 0;
  public indexCount = 0;
  public quadCount = 0;
  public jointCount = 0;
  public allocCount = 0;

  private maxQuads: number;
  private readonly colorScratch = new Float32Array(3);

  constructor(initialMaxQuads = 8192) {
    this.maxQuads = Math.max(64, initialMaxQuads);
    this.vertices = new Float32Array(this.maxQuads * 4 * RIBBON_VERTEX_FLOATS);
    this.indices = new Uint32Array(this.maxQuads * 6);
  }

  /** Resets draw counters with zero allocations. */
  reset(): void {
    this.vertexCount = 0;
    this.indexCount = 0;
    this.quadCount = 0;
    this.jointCount = 0;
  }

  private ensureCapacity(additionalQuads: number): void {
    if (this.quadCount + additionalQuads <= this.maxQuads) return;
    let nextCap = this.maxQuads;
    while (nextCap < this.quadCount + additionalQuads) {
      nextCap *= 2;
    }
    const nextVerts = new Float32Array(nextCap * 4 * RIBBON_VERTEX_FLOATS);
    nextVerts.set(this.vertices.subarray(0, this.vertexCount * RIBBON_VERTEX_FLOATS));
    const nextInds = new Uint32Array(nextCap * 6);
    nextInds.set(this.indices.subarray(0, this.indexCount));
    this.vertices = nextVerts;
    this.indices = nextInds;
    this.maxQuads = nextCap;
    this.allocCount++;
  }

  /**
   * Analytically clips a piecewise-linear ribbon segment to `Z in [zMin, zMax]` and emits
   * a properly wound quad (flipping triangle winding whenever `z1 > z0` under reverse scroll).
   * Returns `true` if a visible clipped quad was emitted.
   */
  emitClippedQuad(
    xL0: number,
    xR0: number,
    y0: number,
    z0: number,
    v0: number,
    xL1: number,
    xR1: number,
    y1: number,
    z1: number,
    v1: number,
    r: number,
    g: number,
    b: number,
    a: number,
    flags: RibbonFlagCode,
    glow: number,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
    zClipMax: number = SPACE.RIBBON_CLIP_Z_MAX,
  ): boolean {
    // Reject segments completely outside [zClipMin, zClipMax]
    if ((z0 < zClipMin && z1 < zClipMin) || (z0 > zClipMax && z1 > zClipMax)) {
      return false;
    }

    let t0 = 0.0;
    let t1 = 1.0;
    const dz = z1 - z0;

    if (Math.abs(dz) > 1e-6) {
      // Clip against z >= zClipMin
      if (z0 < zClipMin) {
        const t = (zClipMin - z0) / dz;
        if (t > t0) t0 = t;
      } else if (z1 < zClipMin) {
        const t = (zClipMin - z0) / dz;
        if (t < t1) t1 = t;
      }

      // Clip against z <= zClipMax
      if (z0 > zClipMax) {
        const t = (zClipMax - z0) / dz;
        if (t > t0) t0 = t;
      } else if (z1 > zClipMax) {
        const t = (zClipMax - z0) / dz;
        if (t < t1) t1 = t;
      }
    }

    if (t0 >= t1 - 1e-6) {
      return false;
    }

    const cxL0 = xL0 + (xL1 - xL0) * t0;
    const cxR0 = xR0 + (xR1 - xR0) * t0;
    const cy0 = y0 + (y1 - y0) * t0;
    const cz0 = z0 + dz * t0;
    const cv0 = v0 + (v1 - v0) * t0;

    const cxL1 = xL0 + (xL1 - xL0) * t1;
    const cxR1 = xR0 + (xR1 - xR0) * t1;
    const cy1 = y0 + (y1 - y0) * t1;
    const cz1 = z0 + dz * t1;
    const cv1 = v0 + (v1 - v0) * t1;

    // Normalize guide half-width (2.0 world units) to UV [0..1] half-span for each end
    const w0 = Math.max(0.01, Math.abs(cxR0 - cxL0));
    const w1 = Math.max(0.01, Math.abs(cxR1 - cxL1));
    const guideNorm0 = Math.min(0.49, SPACE.SLIDE_GUIDE_HALF_WIDTH / w0);
    const guideNorm1 = Math.min(0.49, SPACE.SLIDE_GUIDE_HALF_WIDTH / w1);

    this.ensureCapacity(1);

    const baseV = this.vertexCount;
    let vo = baseV * RIBBON_VERTEX_FLOATS;
    const buf = this.vertices;

    // v0: start-left
    buf[vo++] = cxL0; buf[vo++] = cy0; buf[vo++] = cz0;
    buf[vo++] = 0.0;  buf[vo++] = cv0;
    buf[vo++] = r;    buf[vo++] = g;   buf[vo++] = b; buf[vo++] = a;
    buf[vo++] = flags; buf[vo++] = glow; buf[vo++] = guideNorm0;

    // v1: start-right
    buf[vo++] = cxR0; buf[vo++] = cy0; buf[vo++] = cz0;
    buf[vo++] = 1.0;  buf[vo++] = cv0;
    buf[vo++] = r;    buf[vo++] = g;   buf[vo++] = b; buf[vo++] = a;
    buf[vo++] = flags; buf[vo++] = glow; buf[vo++] = guideNorm0;

    // v2: end-left
    buf[vo++] = cxL1; buf[vo++] = cy1; buf[vo++] = cz1;
    buf[vo++] = 0.0;  buf[vo++] = cv1;
    buf[vo++] = r;    buf[vo++] = g;   buf[vo++] = b; buf[vo++] = a;
    buf[vo++] = flags; buf[vo++] = glow; buf[vo++] = guideNorm1;

    // v3: end-right
    buf[vo++] = cxR1; buf[vo++] = cy1; buf[vo++] = cz1;
    buf[vo++] = 1.0;  buf[vo++] = cv1;
    buf[vo++] = r;    buf[vo++] = g;   buf[vo++] = b; buf[vo++] = a;
    buf[vo++] = flags; buf[vo++] = glow; buf[vo++] = guideNorm1;

    let io = this.indexCount;
    const idx = this.indices;

    // CRITICAL: Flip triangle winding when cz1 > cz0 (negative Soflan reverse scroll)
    // Normal forward scroll (cz1 <= cz0): (v1-v0)x(v2-v0) has +Y upward normal -> (0, 1, 2), (2, 1, 3)
    // Reverse scroll (cz1 > cz0): flip winding -> (0, 2, 1), (2, 3, 1) so normal stays +Y upward!
    if (cz1 > cz0) {
      idx[io++] = baseV;
      idx[io++] = baseV + 2;
      idx[io++] = baseV + 1;
      idx[io++] = baseV + 2;
      idx[io++] = baseV + 3;
      idx[io++] = baseV + 1;
    } else {
      idx[io++] = baseV;
      idx[io++] = baseV + 1;
      idx[io++] = baseV + 2;
      idx[io++] = baseV + 2;
      idx[io++] = baseV + 1;
      idx[io++] = baseV + 3;
    }

    this.vertexCount = baseV + 4;
    this.indexCount = io;
    this.quadCount++;
    return true;
  }

  /**
   * Emits a Ground Hold (`HLD`/`HXD`) ribbon with consumed-head clipping at `Z_JUDGE`.
   */
  emitGroundHold(
    chart: ChartData,
    note: NoteData,
    curFrame: number,
    curMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    isHeld: boolean,
    glowPhase: number,
    clipAtJudge = isHeld,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
  ): void {
    const df0 = getEffectiveDeltaFrame(chart, note.timelineId, curMs, note.msec, true);
    const df1 = getEffectiveDeltaFrame(chart, note.endTimelineId, curMs, note.endMsec, true);
    const dcm0 = getDcmMultiplier(chart, curFrame, df0, applyOffset, applyDcm);
    const dcm1 = getDcmMultiplier(chart, curFrame, df1, applyOffset, applyDcm);
    const z0 = calcPosZ(df0, speedValue, dcm0);
    const z1 = calcPosZ(df1, speedValue, dcm1);

    const xL = calcPosXEdge(note.lane) + 0.28;
    const xR = calcPosXEdge(note.lane + note.width) - 0.28;
    const zMax = clipAtJudge ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
    const glow = isHeld ? calcActiveHoldGlow(glowPhase) : 1.0;

    // Warm golden-amber Hold body (brighter gold for HXD; dimmed if passing unheld)
    const r = 1.0;
    const g = note.isEx ? 0.84 : 0.66;
    const b = note.isEx ? 0.24 : 0.12;
    const a = clipAtJudge && !isHeld ? 0.48 : 0.86;

    this.emitClippedQuad(
      xL, xR, 0.08, z0, 0.0,
      xL, xR, 0.08, z1, 1.0,
      r, g, b, a,
      RIBBON_FLAG.HOLD,
      glow,
      zClipMin,
      zMax,
    );
  }

  /**
   * Emits a Ground Slide (`SLD`/`SXD`/`SLC`/`SXC`) piecewise-linear ribbon chain.
   * - `SLC`/`SXC` (`isRelay === false` on interior nodes): omits interior joint markers and
   *   stretches `uv.v` continuously across the entire chain.
   * - `slideMode === 1` (`NCL`): uses `RIBBON_FLAG.SLIDE_NO_GUIDE` hiding the `halfWidth=2.0` guide line.
   * - Consumed geometry clips cleanly at `Z_JUDGE`.
   */
  emitGroundSlide(
    chart: ChartData,
    note: NoteData,
    curFrame: number,
    curMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    isHeld: boolean,
    glowPhase: number,
    clipAtJudge = isHeld,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
  ): void {
    const nodes = note.slideNodes;
    if (!nodes || nodes.length < 2) return;

    const zMax = clipAtJudge ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
    const glow = isHeld ? calcActiveHoldGlow(glowPhase) : 1.0;
    const flags: RibbonFlagCode =
      note.slideMode === 1 ? RIBBON_FLAG.SLIDE_NO_GUIDE : RIBBON_FLAG.SLIDE_WITH_GUIDE;

    const firstMs = nodes[0].msec;
    const totalSpan = Math.max(1e-3, nodes[nodes.length - 1].msec - firstMs);

    // Electric cyan-blue Slide body (dimmed if passing unheld)
    const r = note.isEx ? 0.35 : 0.1;
    const g = note.isEx ? 0.88 : 0.72;
    const b = 1.0;
    const a = clipAtJudge && !isHeld ? 0.48 : 0.84;

    const count = nodes.length;
    let prevNode = nodes[0];
    let prevDf = getEffectiveDeltaFrame(chart, prevNode.timelineId, curMs, prevNode.msec, true);
    let prevZ = calcPosZ(
      prevDf,
      speedValue,
      getDcmMultiplier(chart, curFrame, prevDf, applyOffset, applyDcm),
    );
    let prevV = 0.0;

    for (let i = 1; i < count; i++) {
      const curNode = nodes[i];
      const curDf = getEffectiveDeltaFrame(chart, curNode.timelineId, curMs, curNode.msec, true);
      const curZ = calcPosZ(
        curDf,
        speedValue,
        getDcmMultiplier(chart, curFrame, curDf, applyOffset, applyDcm),
      );

      // Continuous UV along chain for SLC/SXC (`!isRelay`), segmented or continuous across chain
      const curV = (curNode.msec - firstMs) / totalSpan;

      const xL0 = calcPosXEdge(prevNode.lane) + 0.25;
      const xR0 = calcPosXEdge(prevNode.lane + prevNode.width) - 0.25;
      const xL1 = calcPosXEdge(curNode.lane) + 0.25;
      const xR1 = calcPosXEdge(curNode.lane + curNode.width) - 0.25;

      this.emitClippedQuad(
        xL0, xR0, 0.09, prevZ, prevV,
        xL1, xR1, 0.09, curZ, curV,
        r, g, b, a,
        flags,
        glow,
        zClipMin,
        zMax,
      );

      // Emit interior joint marker ONLY for SLD/SXD relay joints (`isRelay === true`), NEVER for SLC/SXC (`isRelay === false`)
      if (i < count - 1 && curNode.isRelay) {
        const jHalfZ = 1.35;
        if (
          this.emitClippedQuad(
            xL1, xR1, 0.14, curZ + jHalfZ, 0.0,
            xL1, xR1, 0.14, curZ - jHalfZ, 1.0,
            0.78, 0.96, 1.0, 0.92,
            RIBBON_FLAG.SLIDE_JOINT,
            glow,
            zClipMin,
            zMax,
          )
        ) {
          this.jointCount++;
        }
      }

      prevNode = curNode;
      prevDf = curDf;
      prevZ = curZ;
      prevV = curV;
    }
  }

  /**
   * Emits a 3D AirHold (`AHD`/`AHX`) ribbon plus optional Layer 28 ground drop-shadow.
   */
  emitAirHold(
    chart: ChartData,
    note: NoteData,
    curFrame: number,
    curMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    isHeld: boolean,
    glowPhase: number,
    emitShadow = true,
    emitRibbon = true,
    clipAtJudge = isHeld,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
  ): void {
    if (note.airType !== 5 || note.airEndMsec === undefined) return;
    const df0 = getEffectiveDeltaFrame(chart, note.endTimelineId, curMs, note.endMsec, true);
    const df1 = getEffectiveDeltaFrame(chart, note.endTimelineId, curMs, note.airEndMsec, true);
    const z0 = calcPosZ(df0, speedValue, getDcmMultiplier(chart, curFrame, df0, applyOffset, applyDcm));
    const z1 = calcPosZ(df1, speedValue, getDcmMultiplier(chart, curFrame, df1, applyOffset, applyDcm));

    const y = STANDARD_AIR_WORLD_Y;
    const center = calcPosXCenter(note.endLane, note.endWidth);
    const rawHalfW = note.endWidth * SPACE.LANE_WIDTH * 0.5;
    const taperedHalfW = rawHalfW * calcAirHeightTaper(y);
    const zMax = clipAtJudge ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
    const glow = isHeld ? calcActiveHoldGlow(glowPhase) : 1.0;
    const ribbonAlpha = clipAtJudge && !isHeld ? 0.42 : 0.72;

    if (emitShadow) {
      this.emitClippedQuad(
        center - rawHalfW, center + rawHalfW, 0.04, z0, 0.0,
        center - rawHalfW, center + rawHalfW, 0.04, z1, 1.0,
        0.04, 0.08, 0.14, 0.42,
        RIBBON_FLAG.AIR_SHADOW,
        1.0,
        zClipMin,
        zMax,
      );
    }

    if (emitRibbon) {
      const colorHex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0x1ce878;
      unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? colorHex : 0x1ce878, this.colorScratch);
      this.emitClippedQuad(
        center - taperedHalfW, center + taperedHalfW, y, z0, 0.0,
        center - taperedHalfW, center + taperedHalfW, y, z1, 1.0,
        this.colorScratch[0], this.colorScratch[1], this.colorScratch[2], ribbonAlpha,
        RIBBON_FLAG.AIR_RIBBON,
        glow,
        zClipMin,
        zMax,
      );
    }
  }

  /**
   * Emits a 3D AirSlide (`ASD`/`ASC`) piecewise-linear ribbon with exact height taper
   * `calcAirHeightTaper(Y)` plus Layer 28 ground drop-shadow.
   */
  emitAirSlide(
    chart: ChartData,
    note: NoteData,
    curFrame: number,
    curMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    isHeld: boolean,
    glowPhase: number,
    emitShadow = true,
    emitRibbon = true,
    clipAtJudge = isHeld,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
  ): void {
    const nodes = note.airSlideNodes;
    if (note.airType !== 8 || !nodes || nodes.length < 2) return;

    const zMax = clipAtJudge ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
    const glow = isHeld ? calcActiveHoldGlow(glowPhase) : 1.0;
    const ribbonAlpha = clipAtJudge && !isHeld ? 0.42 : 0.72;
    const firstMs = nodes[0].msec;
    const totalSpan = Math.max(1e-3, nodes[nodes.length - 1].msec - firstMs);

    const colorHex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0x1ce878;
    unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? colorHex : 0x1ce878, this.colorScratch);
    const cr = this.colorScratch[0];
    const cg = this.colorScratch[1];
    const cb = this.colorScratch[2];

    let prev = nodes[0];
    let prevDf = getEffectiveDeltaFrame(chart, prev.timelineId, curMs, prev.msec, true);
    let prevZ = calcPosZ(prevDf, speedValue, getDcmMultiplier(chart, curFrame, prevDf, applyOffset, applyDcm));
    let prevY = airHeightToWorldY(prev.height);
    let prevV = 0.0;

    for (let i = 1; i < nodes.length; i++) {
      const cur = nodes[i];
      const curDf = getEffectiveDeltaFrame(chart, cur.timelineId, curMs, cur.msec, true);
      const curZ = calcPosZ(curDf, speedValue, getDcmMultiplier(chart, curFrame, curDf, applyOffset, applyDcm));
      const curY = airHeightToWorldY(cur.height);
      const curV = (cur.msec - firstMs) / totalSpan;

      const c0 = calcPosXCenter(prev.lane, prev.width);
      const rawHalf0 = prev.width * SPACE.LANE_WIDTH * 0.5;
      const tapHalf0 = rawHalf0 * calcAirHeightTaper(prevY);

      const c1 = calcPosXCenter(cur.lane, cur.width);
      const rawHalf1 = cur.width * SPACE.LANE_WIDTH * 0.5;
      const tapHalf1 = rawHalf1 * calcAirHeightTaper(curY);

      if (emitShadow) {
        this.emitClippedQuad(
          c0 - rawHalf0, c0 + rawHalf0, 0.04, prevZ, prevV,
          c1 - rawHalf1, c1 + rawHalf1, 0.04, curZ, curV,
          0.04, 0.08, 0.14, 0.42,
          RIBBON_FLAG.AIR_SHADOW,
          1.0,
          zClipMin,
          zMax,
        );
      }

      if (emitRibbon) {
        this.emitClippedQuad(
          c0 - tapHalf0, c0 + tapHalf0, prevY, prevZ, prevV,
          c1 - tapHalf1, c1 + tapHalf1, curY, curZ, curV,
          cr, cg, cb, ribbonAlpha,
          RIBBON_FLAG.AIR_RIBBON,
          glow,
          zClipMin,
          zMax,
        );
      }

      prev = cur;
      prevDf = curDf;
      prevZ = curZ;
      prevY = curY;
      prevV = curV;
    }
  }

  /**
   * Emits 16-color Air-Crush (`ALD`) 3D rails.
   * When `airCrushColor === 'NON'` (railInvisible), skips rail quads completely while
   * allowing the renderer to still emit the floating AirAction bars!
   */
  emitAirCrushRails(
    chart: ChartData,
    note: NoteData,
    curFrame: number,
    curMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    zClipMin: number = SPACE.RIBBON_CLIP_Z_MIN,
    zClipMax: number = SPACE.RIBBON_CLIP_Z_MAX,
  ): void {
    if (note.noteType !== 9) return;
    const colorToken = note.airCrushColor ?? 'DEF';
    if (colorToken === 'NON') return; // railInvisible!

    const nodes = note.airCrushNodes;
    if (!nodes || nodes.length < 2) return;

    const hex = AIR_COLOR_PALETTE[colorToken] ?? AIR_COLOR_PALETTE.DEF;
    unpackRgbHex(hex, this.colorScratch);
    const cr = this.colorScratch[0];
    const cg = this.colorScratch[1];
    const cb = this.colorScratch[2];

    const firstMs = nodes[0].msec;
    const totalSpan = Math.max(1e-3, nodes[nodes.length - 1].msec - firstMs);
    const railHalfW = 0.55;

    let prev = nodes[0];
    let prevDf = getEffectiveDeltaFrame(chart, prev.timelineId, curMs, prev.msec, true);
    let prevZ = calcPosZ(prevDf, speedValue, getDcmMultiplier(chart, curFrame, prevDf, applyOffset, applyDcm));
    let prevY = airHeightToWorldY(prev.height);
    let prevV = 0.0;

    for (let i = 1; i < nodes.length; i++) {
      const cur = nodes[i];
      const curDf = getEffectiveDeltaFrame(chart, cur.timelineId, curMs, cur.msec, true);
      const curZ = calcPosZ(curDf, speedValue, getDcmMultiplier(chart, curFrame, curDf, applyOffset, applyDcm));
      const curY = airHeightToWorldY(cur.height);
      const curV = (cur.msec - firstMs) / totalSpan;

      const xL0 = calcPosXEdge(prev.lane);
      const xR0 = calcPosXEdge(prev.lane + prev.width);
      const xL1 = calcPosXEdge(cur.lane);
      const xR1 = calcPosXEdge(cur.lane + cur.width);

      // Left rail + Right rail clipped cleanly at zClipMin..zClipMax
      this.emitClippedQuad(
        xL0 - railHalfW, xL0 + railHalfW, prevY, prevZ, prevV,
        xL1 - railHalfW, xL1 + railHalfW, curY, curZ, curV,
        cr, cg, cb, 0.92,
        RIBBON_FLAG.AIR_CRUSH_RAIL,
        1.25,
        zClipMin,
        zClipMax,
      );
      this.emitClippedQuad(
        xR0 - railHalfW, xR0 + railHalfW, prevY, prevZ, prevV,
        xR1 - railHalfW, xR1 + railHalfW, curY, curZ, curV,
        cr, cg, cb, 0.92,
        RIBBON_FLAG.AIR_CRUSH_RAIL,
        1.25,
        zClipMin,
        zClipMax,
      );

      prev = cur;
      prevDf = curDf;
      prevZ = curZ;
      prevY = curY;
      prevV = curV;
    }
  }
}
