import { imageWidth } from '../assets/canvas-image.js';
import {
  AIR_COLOR_PALETTE,
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  MS_PER_FRAME,
  SPACE,
  calcPosXCenter,
  calcPosXEdge,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  getPlayFrame,
  resolveSpeedValue,
  sampleAirSlideStateInto,
  sampleSlideLaneWidthInto,
  type AirSlideSample,
  type JudgeRangeTable,
  type SlideSample,
} from '@muniplay/core';
import {
  BORDER_TARGETS,
  COMBO_SHOWN_FROM,
  MINI_ROOT_Z,
  JUDGE_TEXT_FRAMES,
  AIR_TEXT_FRAMES,
  airTextAlpha,
  airTextY,
  judgeTextAlpha,
  judgeTextY,
  groundLabelOffset,
  NUMBER_ROW_Z,
  GRADE_GUILTY,
  GlyphQuadBatcher,
  createGlyphAtlas,
  evaluateJudgePopupDisplay,
  type JudgePopupDecision,
} from '../geometry/glyph-atlas.js';
import {
  AIR_CAP_MIN_PX, AIR_CAP_PX, AIR_STRIP_FRACTION, AIR_STRIP_MAX_WORLD, AIR_STRIP_MIN, BAND_COLORS,
  JUDGE_BAND_FLOATS, JUDGE_COLLAPSED_PX, JUDGE_FRAME_CAP_PX, JUDGE_FRAME_DIVIDER_HALF_PX, JUDGE_FRAME_FILL_ALPHA,
  JUDGE_FRAME_INSET_PX, JUDGE_FRAME_SHADE_ALPHA, JUDGE_FRAME_SIDE_PX,
  JudgeBandEdge, JudgeBandPart, JudgeRangeGeometry,
} from '../geometry/judge-ranges.js';
import { NOTE_Z_MAX, NOTE_Z_MIN } from '../geometry/note-mesh.js';
import {
  RIBBON_FLAG,
  RIBBON_VERTEX_FLOATS,
  RibbonBatcher,
  holdGlowPhase,
  noteAnimationFrame,
} from '../geometry/ribbon-batcher.js';
import {
  STANDARD_AIR_WORLD_Y,
  airHeightToWorldY,
  airHeightToWorldYBar,
  computeOpticalViewport,
  createCameraMatrices,
  projectWorldToScreen,
  unprojectPointer as unprojectPointerMath,
  updateCameraMatrices,
  type CameraMatrices,
} from '../math.js';
import {
  DEFAULT_STAGE_ID,
  getNoteAtlasRect,
  loadStageBackdropImage,
  prepareCanvasImage,
  resolveStageId,
} from '../assets/asset-pack.js';
import { prepareHudAtlas, type HudClipAtlas } from '../hud/clip-atlas.js';
import type {
  AspectMode,
  ChartIR,
  FieldRendererOptions,
  FieldWallId,
  GameAssetPack,
  IFieldRenderer,
  NoteAtlasRect,
  JudgeRangeConfig,
  OpticalViewport,
  PointerUnprojection,
  ProjectedPoint,
  RenderFrameState,
  RendererTelemetry,
  RenderQuality,
} from '../types.js';
import { getStagePalette } from '../webgl2/palettes.js';

function rgbStr(c: readonly [number, number, number], mul = 1.0, alpha = 1.0): string {
  const r = Math.min(255, Math.max(0, Math.round(c[0] * 255 * mul)));
  const g = Math.min(255, Math.max(0, Math.round(c[1] * 255 * mul)));
  const b = Math.min(255, Math.max(0, Math.round(c[2] * 255 * mul)));
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function hexToCss(hex: number, alpha = 1.0): string {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

const JUDGE_BAND_CSS = BAND_COLORS.map(rgb => rgbStr(rgb));

function judgeAirStripWidth(width: number, worldWidth: number): number {
  return Math.min(width, Math.max(AIR_STRIP_MIN, width * Math.min(AIR_STRIP_FRACTION, AIR_STRIP_MAX_WORLD / worldWidth)));
}

/**
 * Clean Canvas2D fallback renderer projecting via the exact same `math.ts` 3D camera
 * matrices and `RibbonBatcher` when WebGL2 is unavailable or `backend: 'canvas2d'`.
 */
export class Canvas2DFallbackRenderer implements IFieldRenderer {
  private readonly judgeRangeGeometry = new JudgeRangeGeometry();
  public readonly backend = 'canvas2d' as const;

  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private readonly maxDpr: number;
  private aspectMode: AspectMode;
  private readonly defaultStagePalette: number;

  private chart: ChartIR | null = null;
  private assetPack: GameAssetPack | null = null;
  private stageBackdrop: CanvasImageSource | null = null;
  private readonly wallSurfaces: Partial<Record<FieldWallId, CanvasImageSource>> = {};
  private noteSurface: CanvasImageSource | null = null;
  private noteAtlas: HudClipAtlas | null = null;
  private readonly noteSpriteIds = new Map<NoteAtlasRect, number>();
  private stageId: string = DEFAULT_STAGE_ID;
  private fieldWallId: FieldWallId = '0001';
  private qualityPlan: RenderQuality | 'auto';
  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
  private bufferWidth = 1280;
  private bufferHeight = 720;
  private readonly viewport: OpticalViewport = { x: 0, y: 0, width: 1280, height: 720, aspect: 16 / 9 };
  private readonly camera: CameraMatrices;

  private readonly shadowBatcher = new RibbonBatcher(1024);
  private readonly groundRibbonBatcher = new RibbonBatcher(4096);
  private readonly airRibbonBatcher = new RibbonBatcher(2048);
  private readonly p0: ProjectedPoint = { x: 0, y: 0, z: 0, w: 1, ndcX: 0, ndcY: 0, ndcZ: 0, visible: false };
  private readonly p1: ProjectedPoint = { x: 0, y: 0, z: 0, w: 1, ndcX: 0, ndcY: 0, ndcZ: 0, visible: false };
  private readonly p2: ProjectedPoint = { x: 0, y: 0, z: 0, w: 1, ndcX: 0, ndcY: 0, ndcZ: 0, visible: false };
  private readonly p3: ProjectedPoint = { x: 0, y: 0, z: 0, w: 1, ndcX: 0, ndcY: 0, ndcZ: 0, visible: false };
  private readonly slideSampleScratch: SlideSample = { lane: 0, width: 1 };
  private readonly airSlideSampleScratch: AirSlideSample = { lane: 0, width: 1, height: 1 };

  private readonly judgePopupBatcher: GlyphQuadBatcher;
  private readonly decisionScratch: JudgePopupDecision = {
    showMain: false,
    mainKey: '',
    isHeaven: false,
    showSub: false,
    subKey: '',
    worldZ: SPACE.Z_JUDGE,
  };

  private disposed = false;
  private readonly telemetry: RendererTelemetry = {
    backend: 'canvas2d',
    drawCalls: 0,
    activeNotes: 0,
    activeRibbonQuads: 0,
    resourceAllocCount: 0,
  };

  constructor(options: FieldRendererOptions) {
    this.canvas = options.canvas;
    this.qualityPlan = options.quality ?? 'high';
    this.maxDpr = options.maxDpr ?? 2;
    this.aspectMode = options.aspectMode ?? 'locked-16-9';
    this.defaultStagePalette = options.stagePalette ?? 0;

    const ctx = this.canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      throw new Error('[renderer] Canvas2D context unavailable');
    }
    this.ctx = ctx;
    this.camera = createCameraMatrices();
    this.judgePopupBatcher = new GlyphQuadBatcher(createGlyphAtlas(), 16, 32);

    const initW = Math.max(1, this.canvas.width || 1280);
    const initH = Math.max(1, this.canvas.height || 720);
    this.resize(initW, initH, 1);
  }

  setChart(chart: ChartIR | null): void {
    if (chart !== this.chart) this.judgeRangeGeometry.clearChart();
    this.chart = chart;
    this.resetTimeline();
  }

  setJudgeRanges(table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.judgeRangeGeometry.configure(table ? this.chart : null, table, config);
  }

  private drawJudgeRanges(state: RenderFrameState, visualFrame: number, speed: number, zMin: number,
    noteZMax: number): number {
    const batch = this.judgeRangeGeometry;
    batch.collect(state, visualFrame, speed, zMin, noteZMax);
    if (!batch.count) return 0;
    const ctx = this.ctx;
    const data = batch.data;
    const matrix = this.camera.viewProj;
    let calls = 0;
    ctx.save();
    for (let i = 0; i < batch.count * JUDGE_BAND_FLOATS; i += JUDGE_BAND_FLOATS) {
      const x0 = data[i], x1 = data[i + 1], z0 = data[i + 2], z1 = data[i + 3];
      const y = data[i + 4];
      const css = JUDGE_BAND_CSS[data[i + 5]];
      const air = data[i + 6] === JudgeBandPart.AIR;
      const alpha = data[i + 7];
      const edges = data[i + 8];
      if (edges & JudgeBandEdge.COLLAPSED) {
        const a = this.proj(data[i + 9], y, z0, this.p0);
        const b = this.proj(data[i + 10], y, z0, this.p1);
        if (a.w <= 0) continue;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = css;
        ctx.fillRect(a.x, a.y - JUDGE_COLLAPSED_PX * 0.5, b.x - a.x, JUDGE_COLLAPSED_PX);
        calls++;
        continue;
      }
      const a = this.proj(x0, y, z0, this.p0);
      const b = this.proj(x1, y, z0, this.p1);
      const c = this.proj(x0, y, z1, this.p2);
      const d = this.proj(x1, y, z1, this.p3);
      if (a.w <= 0 || c.w <= 0 || a.y === c.y) continue;
      const startY = a.y, endY = c.y;
      const w0 = b.x - a.x, w1 = d.x - c.x;
      const judgeW = matrix[7] * y + matrix[11] * SPACE.Z_JUDGE + matrix[15];
      const scale0 = Math.min(1, judgeW / a.w), scale1 = Math.min(1, judgeW / c.w);
      const left = (edges & JudgeBandEdge.LEFT) !== 0;
      const right = (edges & JudgeBandEdge.RIGHT) !== 0;
      const inset0 = air ? 0 : Math.min(JUDGE_FRAME_INSET_PX * scale0, w0 * 0.1);
      const inset1 = air ? 0 : Math.min(JUDGE_FRAME_INSET_PX * scale1, w1 * 0.1);
      const left0 = a.x + (left ? inset0 : 0), left1 = c.x + (left ? inset1 : 0);
      const right0 = b.x - (right ? inset0 : 0), right1 = d.x - (right ? inset1 : 0);
      const side0 = air ? judgeAirStripWidth(w0, x1 - x0) : Math.min(JUDGE_FRAME_SIDE_PX * scale0, w0 * 0.35);
      const side1 = air ? judgeAirStripWidth(w1, x1 - x0) : Math.min(JUDGE_FRAME_SIDE_PX * scale1, w1 * 0.35);
      const innerLeft0 = left0 + (left ? side0 * (air ? 0.5 : 1) : 0);
      const innerLeft1 = left1 + (left ? side1 * (air ? 0.5 : 1) : 0);
      const innerRight0 = right0 - (right ? side0 : 0);
      const innerRight1 = right1 - (right ? side1 : 0);

      const clipX0 = data[i + 9], clipX1 = data[i + 10], clipZ0 = data[i + 11], clipZ1 = data[i + 12];
      const clipped = x0 !== clipX0 || x1 !== clipX1 || z0 !== clipZ0 || z1 !== clipZ1;
      if (clipped) {
        this.proj(clipX0, y, clipZ0, a);
        this.proj(clipX1, y, clipZ0, b);
        this.proj(clipX0, y, clipZ1, c);
        this.proj(clipX1, y, clipZ1, d);
        ctx.save();
        ctx.beginPath();
        this.judgeQuad(a.x, b.x, a.y, c.x, d.x, c.y);
        ctx.clip();
      }

      const cap0 = edges & JudgeBandEdge.START_CAP ? (air ? Math.max(AIR_CAP_MIN_PX, AIR_CAP_PX * scale0) : JUDGE_FRAME_CAP_PX * scale0)
        : edges & JudgeBandEdge.START ? JUDGE_FRAME_DIVIDER_HALF_PX * scale0 : 0;
      const cap1 = edges & JudgeBandEdge.END_CAP ? (air ? Math.max(AIR_CAP_MIN_PX, AIR_CAP_PX * scale1) : JUDGE_FRAME_CAP_PX * scale1)
        : edges & JudgeBandEdge.END ? JUDGE_FRAME_DIVIDER_HALF_PX * scale1 : 0;
      const dy = endY - startY;
      const t0 = Math.min(0.5, cap0 / Math.abs(dy));
      const t1 = Math.min(0.5, cap1 / Math.abs(dy));
      const midY0 = startY + t0 * dy, midY1 = endY - t1 * dy;
      const ml0 = left0 + t0 * (left1 - left0), ml1 = left1 + t1 * (left0 - left1);
      const mr0 = right0 + t0 * (right1 - right0), mr1 = right1 + t1 * (right0 - right1);
      const il0 = innerLeft0 + t0 * (innerLeft1 - innerLeft0), il1 = innerLeft1 + t1 * (innerLeft0 - innerLeft1);
      const ir0 = innerRight0 + t0 * (innerRight1 - innerRight0), ir1 = innerRight1 + t1 * (innerRight0 - innerRight1);
      if (!air && midY0 !== midY1) {
        ctx.beginPath();
        this.judgeQuad(il0, ir0, midY0, il1, ir1, midY1);
        ctx.globalAlpha = alpha * JUDGE_FRAME_SHADE_ALPHA;
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.globalAlpha = alpha * JUDGE_FRAME_FILL_ALPHA;
        ctx.fillStyle = css;
        ctx.fill();
        calls += 2;
      }
      if (cap0 || cap1 || left || right) {
        ctx.beginPath();
        if (cap0) this.judgeQuad(left0, right0, startY, ml0, mr0, midY0);
        if (left) this.judgeQuad(ml0, il0, midY0, ml1, il1, midY1);
        if (right) this.judgeQuad(ir0, mr0, midY0, ir1, mr1, midY1);
        if (cap1) this.judgeQuad(ml1, mr1, midY1, left1, right1, endY);
        ctx.fillStyle = css;
        ctx.globalAlpha = alpha;
        ctx.fill();
        calls++;
      }
      if (clipped) ctx.restore();
    }
    ctx.restore();
    return calls;
  }

  private judgeQuad(left0: number, right0: number, y0: number, left1: number, right1: number, y1: number): void {
    const ctx = this.ctx;
    ctx.moveTo(left0, y0);
    ctx.lineTo(right0, y0);
    ctx.lineTo(right1, y1);
    ctx.lineTo(left1, y1);
    ctx.closePath();
  }

  resetTimeline(): void {
    this.judgePopupBatcher.clearPopups();
  }

  prepareQuality(quality: RenderQuality | 'auto'): void {
    if (quality === this.qualityPlan) return;
    const wasPlain = this.qualityPlan === 'low' || this.qualityPlan === 'minimal';
    this.qualityPlan = quality;
    this.resize(this.cssWidth, this.cssHeight, this.dpr);
    if (wasPlain) this.setStageId(this.stageId);
  }

  supportsQuality(quality: RenderQuality): boolean {
    return this.qualityPlan === 'auto' || this.qualityPlan === quality ||
      ((this.qualityPlan === 'high' || this.qualityPlan === 'medium') && (quality === 'high' || quality === 'medium'));
  }

  setAssetPack(pack: GameAssetPack | null): void {
    if (this.assetPack !== pack) {
      this.assetPack = pack;
      this.noteSurface = null;
      this.noteAtlas = null;
      this.noteSpriteIds.clear();
      for (const id of ['0001', '0002', '0003'] as const) {
        this.wallSurfaces[id] = prepareCanvasImage(pack?.fieldWallImages?.[id]);
      }
      if (pack?.notesAtlasImage) {
        const rects = Object.values(pack.notesAtlas?.rects ?? {});
        // One full copy first: old Chromium converts the whole bitmap for every crop drawn from it.
        const sheet = prepareCanvasImage(pack.notesAtlasImage);
        this.noteAtlas = rects.length && imageWidth(sheet) === imageWidth(pack.notesAtlasImage)
          ? prepareHudAtlas(rects.map(r => [r.x, r.y, r.w, r.h]), sheet) : null;
        if (this.noteAtlas) {
          for (let i = 0; i < rects.length; i++) this.noteSpriteIds.set(rects[i], i);
        } else {
          this.noteSurface = prepareCanvasImage(pack.notesAtlasImage);
        }
      }
    }
    this.setStageId(this.stageId);
  }

  setStageId(stageId: string | null): void {
    const id = this.stageId = resolveStageId(null, stageId);
    this.stageBackdrop = null;
    const pack = this.assetPack;
    if (!pack || this.qualityPlan === 'low' || this.qualityPlan === 'minimal') return;
    this.prepareStageBackdrop(pack, id);
    void loadStageBackdropImage(pack, id).then(() => {
      if (!this.disposed && this.assetPack === pack && this.stageId === id) this.prepareStageBackdrop(pack, id);
    });
  }

  private prepareStageBackdrop(pack: GameAssetPack, id: string): void {
    const fallback = pack.manifest?.fallbackStageId ?? DEFAULT_STAGE_ID;
    this.stageBackdrop = prepareCanvasImage(pack.stageImages?.[id] ?? pack.stageImages?.[fallback] ??
      (pack.manifest?.fallbackStageId ? pack.stageScenes?.[fallback]?.textures.images[0] : null)) ?? null;
  }

  setStagePack(pack: GameAssetPack, stageId?: string | null): void {
    this.assetPack = pack;
    if (pack.manifest.noStage && !stageId) {
      this.stageId = DEFAULT_STAGE_ID;
      this.stageBackdrop = null;
      return;
    }
    this.setStageId(stageId ?? null);
  }

  setAspectMode(mode: AspectMode): void {
    if (this.disposed || this.aspectMode === mode) return;
    this.aspectMode = mode;
    computeOpticalViewport(this.bufferWidth, this.bufferHeight, this.aspectMode, this.viewport);
    updateCameraMatrices(this.camera, this.viewport.aspect);
  }

  setFieldWallId(wallId: FieldWallId): void {
    this.fieldWallId = wallId;
  }

  resize(widthCssPx: number, heightCssPx: number, dpr = 1): void {
    if (this.disposed) return;
    this.cssWidth = widthCssPx;
    this.cssHeight = heightCssPx;
    this.dpr = dpr;
    const clampedDpr = Math.max(1, Math.min(this.maxDpr, Number.isFinite(dpr) ? dpr : 1));
    const rawW = Math.max(1, Math.round(widthCssPx * clampedDpr));
    const rawH = Math.max(1, Math.round(heightCssPx * clampedDpr));
    const reduction = this.qualityPlan === 'low' ? Math.min(1, 1280 / rawW, 720 / rawH)
      : this.qualityPlan === 'minimal' ? Math.min(1, 960 / rawW, 540 / rawH) : 1;
    const w = Math.max(1, Math.round(rawW * reduction));
    const h = Math.max(1, Math.round(rawH * reduction));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.bufferWidth = w;
    this.bufferHeight = h;

    computeOpticalViewport(w, h, this.aspectMode, this.viewport);
    updateCameraMatrices(this.camera, this.viewport.aspect);
  }

  getViewportPixels(): Readonly<OpticalViewport> {
    return this.viewport;
  }

  unprojectPointer(normX: number, normY: number): PointerUnprojection {
    const px = normX * this.bufferWidth;
    const py = normY * this.bufferHeight;
    const vpNormX = (px - this.viewport.x) / this.viewport.width;
    const vpNormY = (py - this.viewport.y) / this.viewport.height;
    if (vpNormX < 0 || vpNormX > 1 || vpNormY < 0 || vpNormY > 1) {
      return { rawLane: -1, lane: -1, row: 0, airZone: 0 };
    }
    return unprojectPointerMath(vpNormX, vpNormY, this.camera.invViewProj);
  }

  getTelemetry(): RendererTelemetry {
    this.telemetry.resourceAllocCount =
      this.shadowBatcher.allocCount +
      this.groundRibbonBatcher.allocCount +
      this.airRibbonBatcher.allocCount;
    this.telemetry.canvasWidth = this.bufferWidth;
    this.telemetry.canvasHeight = this.bufferHeight;
    return { ...this.telemetry };
  }

  private drawProjectedRibbonBatch(batcher: RibbonBatcher): number {
    if (batcher.quadCount === 0) return 0;
    const ctx = this.ctx;
    const vBuf = batcher.vertices;
    for (let q = 0; q < batcher.quadCount; q++) {
      const b0 = q * 4 * RIBBON_VERTEX_FLOATS;
      const b1 = (q * 4 + 1) * RIBBON_VERTEX_FLOATS;
      const b2 = (q * 4 + 2) * RIBBON_VERTEX_FLOATS;
      const b3 = (q * 4 + 3) * RIBBON_VERTEX_FLOATS;

      const r = Math.min(255, Math.round(vBuf[b0 + 5] * vBuf[b0 + 10] * 255));
      const g = Math.min(255, Math.round(vBuf[b0 + 6] * vBuf[b0 + 10] * 255));
      const b = Math.min(255, Math.round(vBuf[b0 + 7] * vBuf[b0 + 10] * 255));
      const a = vBuf[b0 + 8];
      this.fillWorldQuad(
        vBuf[b0], vBuf[b0 + 1], vBuf[b0 + 2],
        vBuf[b1], vBuf[b1 + 1], vBuf[b1 + 2],
        vBuf[b2], vBuf[b2 + 1], vBuf[b2 + 2],
        vBuf[b3], vBuf[b3 + 1], vBuf[b3 + 2],
        `rgba(${r},${g},${b},${a.toFixed(2)})`,
      );

      if (Math.round(vBuf[b0 + 9]) === RIBBON_FLAG.SLIDE_WITH_GUIDE) {
        const cx0 = 0.5 * (vBuf[b0] + vBuf[b1]);
        const cx1 = 0.5 * (vBuf[b2] + vBuf[b3]);
        const s0 = this.proj(cx0, vBuf[b0 + 1] + 0.02, vBuf[b0 + 2], this.p0);
        const s1 = this.proj(cx1, vBuf[b2 + 1] + 0.02, vBuf[b2 + 2], this.p1);
        ctx.strokeStyle = 'rgba(240, 252, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y);
        ctx.lineTo(s1.x, s1.y);
        ctx.stroke();
      }
    }
    return 1;
  }

  private proj(x: number, y: number, z: number, out: ProjectedPoint): ProjectedPoint {
    const vp = this.viewport;
    projectWorldToScreen(x, y, z, vp.width, vp.height, this.camera.viewProj, out);
    out.x += vp.x;
    out.y += vp.y;
    return out;
  }

  private fillWorldQuad(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    fillStyle: string,
  ): void {
    const a = this.proj(x0, y0, z0, this.p0);
    const b = this.proj(x1, y1, z1, this.p1);
    const c = this.proj(x2, y2, z2, this.p2);
    const d = this.proj(x3, y3, z3, this.p3);
    if (a.w <= 0 || b.w <= 0 || c.w <= 0 || d.w <= 0) return;

    const ctx = this.ctx;
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(d.x, d.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
  }

  private drawTexturedNoteRect(
    pack: GameAssetPack,
    family: string,
    lane: number,
    width: number,
    z: number,
    zMinOff: number,
    zMaxOff: number,
  ): boolean {
    const rect = getNoteAtlasRect(pack, family, width);
    if (!rect) return false;
    const atlas = this.noteAtlas;
    const id = this.noteSpriteIds.get(rect);
    const crop = id === undefined ? undefined : atlas?.rects[id];
    const img = atlas && id !== undefined ? atlas.pages[atlas.pageBySprite[id]] : this.noteSurface;
    if (!img) return false;
    const xL = calcPosXEdge(lane);
    const xR = calcPosXEdge(lane + width);
    const nearL = this.proj(xL, 0.05, z + zMaxOff, this.p0);
    const nearR = this.proj(xR, 0.05, z + zMaxOff, this.p1);
    const farL = this.proj(xL, 0.05, z + zMinOff, this.p2);
    const farR = this.proj(xR, 0.05, z + zMinOff, this.p3);
    if (nearL.w <= 0 || nearR.w <= 0 || farL.w <= 0 || farR.w <= 0) return false;
    const minX = Math.min(nearL.x, farL.x);
    const maxX = Math.max(nearR.x, farR.x);
    const minY = Math.min(farL.y, farR.y);
    const maxY = Math.max(nearL.y, nearR.y);
    const dw = maxX - minX;
    const dh = Math.max(2, maxY - minY);
    if (dw <= 0.5) return false;
    this.ctx.drawImage(
      img,
      crop?.[0] ?? rect.x,
      crop?.[1] ?? rect.y,
      rect.w,
      rect.h,
      minX,
      minY,
      dw,
      dh,
    );
    return true;
  }

  advanceEffects(state: RenderFrameState): void {
    if (this.disposed) return;
    this.judgePopupBatcher.ingestJudges(state.recentJudges, state.curMs, state.options,
      this.chart?.notes, 0, this.chart?.judgeTicks);
  }

  render(state: RenderFrameState): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    const vp = this.viewport;
    const opts = state.options;
    const palette = getStagePalette(state.stagePalette ?? this.defaultStagePalette);

    const speedValue = resolveSpeedValue(opts.speed);
    // The field waits at chart time 0 while the song start sequence plays
    const visualFrame = getPlayFrame(Math.max(0, state.curFrame), opts);
    const visualMs = visualFrame * MS_PER_FRAME;
    const wallEnabled = opts.fieldWallLevel > 0;
    const wallZ = FIELD_WALL_Z_TABLE[opts.fieldWallLevel] ?? FIELD_WALL_Z_TABLE[0];
    const fieldColorTint = FIELD_COLOR_TINTS[opts.fieldColorLevel] ?? 1.0;
    const noteThickness = state.noteThickness ?? 1.0;
    const glowPhase = this.chart ? holdGlowPhase(noteAnimationFrame(this.chart, visualMs)) : 0;

    let drawCalls = 0;
    let activeNotes = 0;

    // Full canvas clear (pillarbox/letterbox black)
    ctx.fillStyle = '#030408';
    ctx.fillRect(0, 0, this.bufferWidth, this.bufferHeight);

    ctx.save();
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.width, vp.height);
    ctx.clip();

    // 1. Stage Backdrop (authentic stage image when assetPack loaded, else procedural gradient)
    const pack = this.assetPack;
    const canDrawImage = typeof (ctx as CanvasRenderingContext2D).drawImage === 'function';
    const stageImg = this.stageBackdrop;
    const quality = state.quality ?? this.qualityPlan;
    if (quality === 'low' || quality === 'minimal' || pack?.manifest?.noStage) {
      // The canvas already has a solid background.
    } else if (stageImg && canDrawImage) {
      ctx.drawImage(stageImg, vp.x, vp.y, vp.width, vp.height);
    } else {
      const grad = ctx.createLinearGradient(vp.x, vp.y, vp.x, vp.y + vp.height);
      grad.addColorStop(0, rgbStr(palette.skyTop));
      grad.addColorStop(0.22, rgbStr(palette.skyHorizon));
      grad.addColorStop(1, rgbStr(palette.skyTop, 0.5));
      ctx.fillStyle = grad;
      ctx.fillRect(vp.x, vp.y, vp.width, vp.height);
    }
    drawCalls++;

    // 2. 3D Field Deck & Side Rails
    this.fillWorldQuad(
      -34.8, 0, 50, 34.8, 0, 50,
      -34.8, 0, -600, 34.8, 0, -600,
      rgbStr(palette.railTrim, 0.55, 0.9),
    );
    this.fillWorldQuad(
      -32, 0, 50, 32, 0, 50,
      -32, 0, -600, 32, 0, -600,
      rgbStr(palette.deckBase, fieldColorTint, 0.94),
    );
    drawCalls += 2;
    const isAutoplay = state.snapshot.mode === 'autoplay';
    const singleNoteZMax = SPACE.Z_JUDGE + (isAutoplay ? 2 : 14);
    drawCalls += this.drawJudgeRanges(state, visualFrame, speedValue,
      wallEnabled ? Math.max(SPACE.VISIBILITY_Z_MIN, wallZ) : SPACE.VISIBILITY_Z_MIN, singleNoteZMax);

    // GuideLine dividers (OFF / 2 / 4 / 8 / 16)
    const divs = opts.guideLineDivision;
    if (divs >= 2) {
      ctx.strokeStyle = rgbStr(palette.railTrim, 0.85, 0.42);
      ctx.lineWidth = Math.max(1, vp.height * 0.0014);
      const step = 16 / divs;
      for (let l = step; l < 16; l += step) {
        const x = calcPosXEdge(l);
        const nearP = this.proj(x, 0, 50, this.p0);
        const farP = this.proj(x, 0, -600, this.p1);
        ctx.beginPath();
        ctx.moveTo(nearP.x, nearP.y);
        ctx.lineTo(farP.x, farP.y);
        ctx.stroke();
      }
      drawCalls++;
    }

    // 16-lane touch key-beams
    const gMask = state.input.groundMask;
    for (let lane = 0; lane < 16; lane++) {
      const lit = (((gMask >>> (lane * 2)) & 3) !== 0);
      if (!lit) continue;
      const xL = calcPosXEdge(lane);
      const xR = calcPosXEdge(lane + 1);
      this.fillWorldQuad(
        xL, 0.02, 20, xR, 0.02, 20,
        xL, 0.02, -320, xR, 0.02, -320,
        rgbStr(palette.keyBeam, 1.0, 0.34),
      );
      drawCalls++;
    }

    // 6-level IR Air side pillars
    const airMask = state.snapshot.mode === 'autoplay' ? 0 : state.input.airMask;
    for (let lvl = 0; lvl < 6; lvl++) {
      const lit = ((airMask >>> lvl) & 1) !== 0;
      const y0 = lvl * SPACE.AIR_HEIGHT_UNIT;
      const y1 = y0 + SPACE.AIR_HEIGHT_UNIT * 0.8;
      const col = lit ? 'rgba(64,255,184,0.88)' : rgbStr(palette.railTrim, 0.35, 0.25);
      this.fillWorldQuad(-35.2, y0, SPACE.Z_JUDGE, -33.8, y0, SPACE.Z_JUDGE, -35.2, y1, SPACE.Z_JUDGE, -33.8, y1, SPACE.Z_JUDGE, col);
      this.fillWorldQuad(33.8, y0, SPACE.Z_JUDGE, 35.2, y0, SPACE.Z_JUDGE, 33.8, y1, SPACE.Z_JUDGE, 35.2, y1, SPACE.Z_JUDGE, col);
    }
    drawCalls++;

    // Glowing GoalLine at Z = -65.0
    this.fillWorldQuad(
      -32, 0.03, SPACE.Z_JUDGE + 1.8, 32, 0.03, SPACE.Z_JUDGE + 1.8,
      -32, 0.03, SPACE.Z_JUDGE - 1.8, 32, 0.03, SPACE.Z_JUDGE - 1.8,
      rgbStr(palette.goalLine, 1.15, 0.92),
    );
    drawCalls++;

    // Layer 14 On-Track FieldInfo (skip when occluded behind FieldWall)
    const fiMode = state.fieldInfoMode ?? 'COMBO';
    const best = fiMode === 'BORDER_BEST';
    const scoreMode = fiMode === 'SCORE' || fiMode === 'SCORE_MINUS';
    const fieldZ = best || scoreMode ? NUMBER_ROW_Z : -210;
    if (fiMode !== 'OFF' && (!wallEnabled || fieldZ >= wallZ)) {
      const center = this.proj(0, 0.06, fieldZ, this.p0);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let fillStyle = 'rgba(235, 248, 255, 0.72)';
      ctx.font = `800 ${Math.round(vp.height * 0.052)}px system-ui, sans-serif`;
      let txt = '';
      if (fiMode === 'COMBO' && state.snapshot.combo >= COMBO_SHOWN_FROM) {
        const isAjPace =
          state.snapshot.lamp === 'AJC' ||
          state.snapshot.lamp === 'AJ' ||
          (state.snapshot.counts.mis === 0 && state.snapshot.counts.atk === 0);
        const isFcPace = state.snapshot.lamp === 'FC' || state.snapshot.counts.mis === 0;
        if (isAjPace) fillStyle = 'rgba(255, 224, 82, 0.86)';
        else if (isFcPace) fillStyle = 'rgba(97, 235, 255, 0.86)';
        txt = `${state.snapshot.combo}`;
      } else if (scoreMode || best) {
        if (state.snapshot.combo >= COMBO_SHOWN_FROM) {
          ctx.fillStyle = fillStyle;
          ctx.fillText(String(state.snapshot.combo), center.x, center.y);
          drawCalls++;
        }
        // 0xdda91a..0xdda938 feeds the attainable total to the same SCORE counter.
        const value = best ? state.snapshot.ceilingScore - (opts.trackSkipBestScore ?? 0)
          : fiMode === 'SCORE' ? state.snapshot.score : state.snapshot.ceilingScore;
        const z = best ? MINI_ROOT_Z : MINI_ROOT_Z - 4.27;
        if (value >= 0 && (!wallEnabled || z >= wallZ)) {
          this.proj(0, 0.06, z, center);
          ctx.font = `800 ${Math.round(vp.height * 0.052 * 0.78)}px system-ui, sans-serif`;
          txt = best ? `BEST ${value}` : `SCORE ${value.toLocaleString('en-US')}`;
        }
      } else if (fiMode === 'FAST_LATE') {
        txt = `F:${state.snapshot.counts.fast} L:${state.snapshot.counts.late}`;
      } else {
        const border = BORDER_TARGETS[fiMode];
        if (border) {
          const margin = state.snapshot.ceilingScore - border.score;
          const sign = margin >= 0 ? '+' : '';
          fillStyle = margin >= 0 ? 'rgba(97, 245, 173, 0.84)' : 'rgba(255, 92, 107, 0.84)';
          txt = `${border.label} ${sign}${margin}`;
        }
      }
      if (txt) {
        ctx.fillStyle = fillStyle;
        ctx.fillText(txt, center.x, center.y);
        drawCalls++;
      }
      ctx.restore();
    }

    // FieldWall 3D shutter drawn BEFORE foreground barlines, ribbons, notes, and air stems
    if (wallEnabled) {
      const wallImg = canDrawImage ? this.wallSurfaces[this.fieldWallId] ?? this.wallSurfaces['0001'] : null;
      if (wallImg) {
        const bl = this.proj(SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MIN, wallZ, this.p0);
        const br = this.proj(SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MIN, wallZ, this.p1);
        const tl = this.proj(SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MAX, wallZ, this.p2);
        if (bl.w > 0 && br.w > 0 && tl.w > 0) {
          ctx.drawImage(wallImg, tl.x, tl.y, br.x - bl.x, bl.y - tl.y);
        }
      } else {
        this.fillWorldQuad(
          SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MIN, wallZ,
          SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MIN, wallZ,
          SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MAX, wallZ,
          SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MAX, wallZ,
          'rgba(8, 13, 24, 0.86)',
        );
      }
      drawCalls++;
    }

    // Chart geometry (ordered passes: shadows -> ground ribbons -> ground notes -> air ribbons -> air stems/chevrons/bars)
    this.shadowBatcher.reset();
    this.groundRibbonBatcher.reset();
    this.airRibbonBatcher.reset();
    const zClipMin = wallEnabled ? Math.max(SPACE.RIBBON_CLIP_Z_MIN, wallZ) : SPACE.RIBBON_CLIP_Z_MIN;

    const chart = this.chart;
    if (chart) {
      // Barlines
      ctx.strokeStyle = 'rgba(220, 235, 255, 0.42)';
      for (let i = 0; i < chart.barLines.length; i++) {
        const bl = chart.barLines[i];
        const df = getEffectiveDeltaFrame(chart, bl.timelineId, visualMs, bl.msec);
        const z = calcPosZ(df, speedValue, getDcmMultiplier(chart, visualFrame, df, opts.applyOffsetA, opts.applyDcm));
        if (z < SPACE.VISIBILITY_Z_MIN || z > 20) continue;
        if (wallEnabled && z < wallZ) continue;
        const lP = this.proj(-32, 0.04, z, this.p0);
        const rP = this.proj(32, 0.04, z, this.p1);
        ctx.lineWidth = bl.isMajor ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(lP.x, lP.y);
        ctx.lineTo(rP.x, rP.y);
        ctx.stroke();
      }
      drawCalls++;

      // Collect ribbons into separate ordered batchers clipped smoothly to [zClipMin, Z_JUDGE]
      for (let i = 0; i < chart.notes.length; i++) {
        const note = chart.notes[i];
        if (note.noteType === 1) {
          const inProg = visualMs >= note.msec && visualMs <= note.endMsec;
          const isHeld = inProg && (isAutoplay || state.snapshot.holdLoopActive);
          this.groundRibbonBatcher.emitGroundHold(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, isHeld, zClipMin,
          );
        } else if (note.noteType === 2) {
          const inProg = visualMs >= note.msec && visualMs <= note.endMsec;
          const isHeld = inProg && (isAutoplay || state.snapshot.slideLoopActive);
          this.groundRibbonBatcher.emitGroundSlide(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, isHeld, zClipMin,
          );
        } else if (note.noteType === 9) {
          const railZMax = visualMs >= note.msec ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
          this.airRibbonBatcher.emitAirCrushRails(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm, zClipMin, railZMax,
          );
        }
        if (note.airType === 5 && note.airEndMsec !== undefined) {
          const inProg = visualMs >= note.endMsec && visualMs <= note.airEndMsec;
          const isHeld = inProg && (isAutoplay || state.snapshot.airHoldLoopActive);
          this.shadowBatcher.emitAirHold(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, true, false, visualMs >= note.endMsec, zClipMin,
          );
          this.airRibbonBatcher.emitAirHold(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, false, true, visualMs >= note.endMsec, zClipMin,
          );
        } else if (note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length >= 2) {
          const airEnd = note.airEndMsec ?? note.airSlideNodes[note.airSlideNodes.length - 1].msec;
          const inProg = visualMs >= note.endMsec && visualMs <= airEnd;
          const isHeld = inProg && (isAutoplay || state.snapshot.airHoldLoopActive);
          this.shadowBatcher.emitAirSlide(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, true, false, visualMs >= note.endMsec, zClipMin,
          );
          this.airRibbonBatcher.emitAirSlide(
            chart, note, visualFrame, visualMs, speedValue, opts.applyOffsetA, opts.applyDcm,
            isHeld, glowPhase, false, true, visualMs >= note.endMsec, zClipMin,
          );
        }
      }

      // Pass A: Layer 28 ground drop-shadows -> Pass B: Ground Hold/Slide ribbons
      drawCalls += this.drawProjectedRibbonBatch(this.shadowBatcher);
      drawCalls += this.drawProjectedRibbonBatch(this.groundRibbonBatcher);

      // Pass C: Ground Notes (including pinned Hold/Slide heads & tail caps)
      const zMinOff = NOTE_Z_MIN * noteThickness;
      const zMaxOff = NOTE_Z_MAX * noteThickness;
      const coreZPos = 1.8 * noteThickness;
      const coreZNeg = -1.5 * noteThickness;

      for (let i = 0; i < chart.notes.length; i++) {
        const note = chart.notes[i];
        if (note.noteType === 9) continue;

        const df = getEffectiveDeltaFrame(chart, note.timelineId, visualMs, note.msec);
        const z = calcPosZ(df, speedValue, getDcmMultiplier(chart, visualFrame, df, opts.applyOffsetA, opts.applyDcm));
        const inProgress = (note.noteType === 1 || note.noteType === 2) && visualMs >= note.msec && visualMs <= note.endMsec;

        let drawLane = note.lane;
        let drawWidth = note.width;
        if (note.noteType === 2 && inProgress && note.slideNodes && note.slideNodes.length > 0) {
          sampleSlideLaneWidthInto(note.slideNodes, visualMs, this.slideSampleScratch);
          drawLane = this.slideSampleScratch.lane;
          drawWidth = this.slideSampleScratch.width;
        }
        const zHeadDraw = inProgress ? SPACE.Z_JUDGE : z;

        if (zHeadDraw >= SPACE.VISIBILITY_Z_MIN && zHeadDraw <= singleNoteZMax && (!wallEnabled || zHeadDraw >= wallZ)) {
          let drewTex = false;
          if (pack && canDrawImage) {
            let fam = 'ntt_tap';
            if (note.isEx && !inProgress) fam = 'ntt_extap';
            else if (note.noteType === 4) fam = 'ntt_flick';
            else if (note.noteType === 11) fam = 'ntt_dmg';
            else if (note.noteType === 1) fam = 'ntt_hold';
            else if (note.noteType === 2) fam = 'ntt_slide';
            drewTex = this.drawTexturedNoteRect(pack, fam, drawLane, drawWidth, zHeadDraw, zMinOff, zMaxOff);
          }
          if (!drewTex) {
            const xL = calcPosXEdge(drawLane);
            const xR = calcPosXEdge(drawLane + drawWidth);
            let col = '#ff2e55';
            if (note.isEx && !inProgress) col = '#ffd633';
            else if (note.noteType === 4) col = '#66e3ff';
            else if (note.noteType === 11) col = '#3c1555';
            else if (note.noteType === 1) col = '#ff9e1b';
            else if (note.noteType === 2) col = '#19b5ff';

            this.fillWorldQuad(xL, 0.5, zHeadDraw + zMaxOff, xR, 0.5, zHeadDraw + zMaxOff, xL, 0.5, zHeadDraw + zMinOff, xR, 0.5, zHeadDraw + zMinOff, col);
            this.fillWorldQuad(xL + 0.7, 0.65, zHeadDraw + coreZPos, xR - 0.7, 0.65, zHeadDraw + coreZPos, xL + 0.7, 0.65, zHeadDraw + coreZNeg, xR - 0.7, 0.65, zHeadDraw + coreZNeg, '#ffffff');
          }
          activeNotes++;
        }

        // Hold / Slide tail cap
        if (note.noteType === 1 || note.noteType === 2) {
          const dfT = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec);
          const zT = calcPosZ(dfT, speedValue, getDcmMultiplier(chart, visualFrame, dfT, opts.applyOffsetA, opts.applyDcm));
          if (zT >= SPACE.VISIBILITY_Z_MIN && zT <= singleNoteZMax && (!wallEnabled || zT >= wallZ)) {
            let drewTail = false;
            if (pack && canDrawImage) {
              const tailFam = note.airType !== 0 ? 'ntt_ahtapend' : note.noteType === 1 ? 'ntt_holdend' : 'ntt_slideend';
              drewTail = this.drawTexturedNoteRect(pack, tailFam, note.endLane, note.endWidth, zT, zMinOff * 0.8, zMaxOff * 0.8);
            }
            if (!drewTail) {
              const xL = calcPosXEdge(note.endLane);
              const xR = calcPosXEdge(note.endLane + note.endWidth);
              const col = note.noteType === 1 ? '#ff9e1b' : '#19b5ff';
              this.fillWorldQuad(xL, 0.45, zT + zMaxOff * 0.7, xR, 0.45, zT + zMaxOff * 0.7, xL, 0.45, zT + zMinOff * 0.7, xR, 0.45, zT + zMinOff * 0.7, col);
            }
          }
        }
      }

      // Pass D: 3D Air ribbons & AirCrush rails ON TOP of ground notes
      drawCalls += this.drawProjectedRibbonBatch(this.airRibbonBatcher);

      // Pass E: Air stems, directional 6-way chevrons, AirHold/AirSlide/AirCrush floating AirAction bars
      for (let i = 0; i < chart.notes.length; i++) {
        const note = chart.notes[i];
        if (note.noteType === 9) {
          // AirCrush floating bars (piecewise segment interpolation across all nodes!)
          const nodes = note.airCrushNodes;
          if (nodes && nodes.length >= 2 && note.airCrushTicks) {
            const hex = AIR_COLOR_PALETTE[note.airCrushColor ?? 'DEF'] ?? 0x00d8ff;
            const css = hexToCss(note.airCrushColor === 'NON' ? 0x00d8ff : hex, 0.94);
            let seg = 0;
            const lastSeg = nodes.length - 2;
            for (let k = 0; k < note.airCrushTicks.length; k++) {
              const rt = note.airCrushTicks[k];
              while (seg < lastSeg && rt > nodes[seg + 1].resTick) seg++;
              const a = nodes[seg];
              const b = nodes[seg + 1];
              const span = Math.max(1, b.resTick - a.resTick);
              const u = Math.max(0, Math.min(1, (rt - a.resTick) / span));
              const tMs = a.msec + (b.msec - a.msec) * u;
              const tDf = getEffectiveDeltaFrame(chart, a.timelineId, visualMs, tMs);
              const tz = calcPosZ(tDf, speedValue, getDcmMultiplier(chart, visualFrame, tDf, opts.applyOffsetA, opts.applyDcm));
              if (tz < SPACE.VISIBILITY_Z_MIN || tz > singleNoteZMax || (wallEnabled && tz < wallZ)) continue;
              const lane = a.lane + (b.lane - a.lane) * u;
              const width = a.width + (b.width - a.width) * u;
              const height = a.height + (b.height - a.height) * u;
              const yBar = airHeightToWorldYBar(height);
              const xL = calcPosXEdge(lane);
              const xR = calcPosXEdge(lane + width);
              this.fillWorldQuad(xL, yBar, tz + 2.2, xR, yBar, tz + 2.2, xL, yBar, tz - 2.2, xR, yBar, tz - 2.2, css);
              activeNotes++;
            }
          }
          continue;
        }

        if (note.airType !== 0) {
          const dfA = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec);
          const zA = calcPosZ(dfA, speedValue, getDcmMultiplier(chart, visualFrame, dfA, opts.applyOffsetA, opts.applyDcm));
          if (zA >= SPACE.VISIBILITY_Z_MIN && zA <= singleNoteZMax && (!wallEnabled || zA >= wallZ)) {
            const cx = calcPosXCenter(note.endLane, note.endWidth);
            const dir = note.airDirection ?? 'AIR';
            const isDown = dir === 'ADW' || dir === 'ADL' || dir === 'ADR';
            const slant = dir === 'AUR' || dir === 'ADR' ? 1 : dir === 'AUL' || dir === 'ADL' ? -1 : 0;
            const chevY =
              note.airType === 8 && note.airSlideNodes?.[0]
                ? Math.max(4.5, airHeightToWorldY(note.airSlideNodes[0].height))
                : note.airType === 5
                  ? STANDARD_AIR_WORLD_Y * 0.65
                  : STANDARD_AIR_WORLD_Y * 0.58;
            const stemTopY = note.airType === 5 ? STANDARD_AIR_WORLD_Y : chevY;
            const stemBase = this.proj(cx, 0.2, zA, this.p0);
            const stemTop = this.proj(cx, stemTopY, zA, this.p1);
            const color = isDown ? '#ff2ea6' : '#1ce878';
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(2, vp.height * 0.004);
            ctx.beginPath();
            ctx.moveTo(stemBase.x, stemBase.y);
            ctx.lineTo(stemTop.x, stemTop.y);
            ctx.stroke();

            // Directional chevron arrowhead polygon (UP/DOWN/LEFT/RIGHT distinguishable!)
            const halfW = Math.max(2.2, note.endWidth * SPACE.LANE_WIDTH * 0.36);
            const flipY = isDown ? -1 : 1;
            const apex = this.proj(cx + slant * 2.2, chevY + flipY * 3.4, zA, this.p0);
            const leftW = this.proj(cx - halfW - slant * 0.8, chevY - flipY * 1.4, zA, this.p1);
            const rightW = this.proj(cx + halfW - slant * 0.8, chevY - flipY * 1.4, zA, this.p2);
            const inner = this.proj(cx, chevY + flipY * 0.6, zA, this.p3);
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(apex.x, apex.y);
            ctx.lineTo(rightW.x, rightW.y);
            ctx.lineTo(inner.x, inner.y);
            ctx.lineTo(leftW.x, leftW.y);
            ctx.closePath();
            ctx.fill();
            activeNotes++;
          }

          // Floating AirAction bars for AirHold & AirSlide + active cursor at Z_JUDGE
          if (note.airType === 5 && note.airEndMsec !== undefined) {
            const css = hexToCss(note.airColor && note.airColor !== 'DEF' ? (AIR_COLOR_PALETTE[note.airColor] ?? 0xff42b8) : 0xff42b8, 0.94);
            const yBar = STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET;
            const xL = calcPosXEdge(note.endLane);
            const xR = calcPosXEdge(note.endLane + note.endWidth);
            if (visualMs >= note.endMsec && visualMs <= note.airEndMsec) {
              this.fillWorldQuad(xL, yBar, SPACE.Z_JUDGE + 2.0, xR, yBar, SPACE.Z_JUDGE + 2.0, xL, yBar, SPACE.Z_JUDGE - 2.0, xR, yBar, SPACE.Z_JUDGE - 2.0, css);
            }
            if (note.airHoldNodes) {
              for (let j = 0; j < note.airHoldNodes.length; j++) {
                const ahn = note.airHoldNodes[j];
                if (!ahn.hasAction) continue;
                const dfAct = getEffectiveDeltaFrame(chart, ahn.timelineId, visualMs, ahn.msec);
                const zAct = calcPosZ(dfAct, speedValue, getDcmMultiplier(chart, visualFrame, dfAct, opts.applyOffsetA, opts.applyDcm));
                if (zAct < SPACE.VISIBILITY_Z_MIN || zAct > singleNoteZMax || (wallEnabled && zAct < wallZ)) continue;
                this.fillWorldQuad(xL, yBar, zAct + 2.0, xR, yBar, zAct + 2.0, xL, yBar, zAct - 2.0, xR, yBar, zAct - 2.0, css);
              }
            }
            if (note.airEndAction) {
              const dfE = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.airEndMsec);
              const zE = calcPosZ(dfE, speedValue, getDcmMultiplier(chart, visualFrame, dfE, opts.applyOffsetA, opts.applyDcm));
              if (zE >= SPACE.VISIBILITY_Z_MIN && zE <= singleNoteZMax && (!wallEnabled || zE >= wallZ)) {
                this.fillWorldQuad(xL, yBar, zE + 2.0, xR, yBar, zE + 2.0, xL, yBar, zE - 2.0, xR, yBar, zE - 2.0, css);
              }
            }
          } else if (note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length >= 2) {
            const nodes = note.airSlideNodes;
            const airEnd = note.airEndMsec ?? nodes[nodes.length - 1].msec;
            const css = hexToCss(note.airColor && note.airColor !== 'DEF' ? (AIR_COLOR_PALETTE[note.airColor] ?? 0xff42b8) : 0xff42b8, 0.94);
            if (visualMs >= note.endMsec && visualMs <= airEnd) {
              sampleAirSlideStateInto(nodes, visualMs, this.airSlideSampleScratch);
              const xL = calcPosXEdge(this.airSlideSampleScratch.lane);
              const xR = calcPosXEdge(this.airSlideSampleScratch.lane + this.airSlideSampleScratch.width);
              const yBar = airHeightToWorldYBar(this.airSlideSampleScratch.height);
              this.fillWorldQuad(xL, yBar, SPACE.Z_JUDGE + 2.0, xR, yBar, SPACE.Z_JUDGE + 2.0, xL, yBar, SPACE.Z_JUDGE - 2.0, xR, yBar, SPACE.Z_JUDGE - 2.0, css);
            }
            for (let j = 1; j < nodes.length; j++) {
              const asn = nodes[j];
              if (!asn.isRelay) continue;
              const dfAct = getEffectiveDeltaFrame(chart, asn.timelineId, visualMs, asn.msec);
              const zAct = calcPosZ(dfAct, speedValue, getDcmMultiplier(chart, visualFrame, dfAct, opts.applyOffsetA, opts.applyDcm));
              if (zAct < SPACE.VISIBILITY_Z_MIN || zAct > singleNoteZMax || (wallEnabled && zAct < wallZ)) continue;
              const xL = calcPosXEdge(asn.lane);
              const xR = calcPosXEdge(asn.lane + asn.width);
              const yBar = airHeightToWorldYBar(asn.height);
              this.fillWorldQuad(xL, yBar, zAct + 2.0, xR, yBar, zAct + 2.0, xL, yBar, zAct - 2.0, xR, yBar, zAct - 2.0, css);
            }
          }
        }
      }
      drawCalls += activeNotes > 0 ? 1 : 0;
    }

    // 3D World-Z JudgePos Popups (shared GlyphQuadBatcher)
    this.advanceEffects(state);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const popups = this.judgePopupBatcher.popups;
    for (let i = 0; i < popups.length; i++) {
      const p = popups[i];
      if (!p.active) continue;
      const air = p.category === 'AIR' || p.category === 'AIR_ACTION';
      const age = (state.curMs - p.startMs) * 60 / 1000;
      if (age < 0) continue;
      if (age >= (air ? AIR_TEXT_FRAMES : JUDGE_TEXT_FRAMES)) {
        p.active = false;
        continue;
      }
      const dec = evaluateJudgePopupDisplay(
        p.grade,
        p.timingSide,
        opts.judgeDisplayMode,
        opts.fastLateMode,
        opts.judgePosIndex,
        this.decisionScratch,
        opts.judgeDetail,
      );
      const alpha = air ? airTextAlpha(age) : judgeTextAlpha(age);
      const y = air ? airTextY(age) : judgeTextY(age);
      const sp = this.proj(p.worldX, y + groundLabelOffset(dec.mainKey), p.worldZ, this.p0);
      const fontScale = p.isSubTick ? 0.78 : 1.0;
      if (dec.showMain && dec.mainKey) {
        const displayLabel = dec.mainKey === 'CRITICAL' ? 'JUSTICE CRITICAL' : dec.mainKey;
        ctx.font = `italic 900 ${Math.round(vp.height * (dec.mainKey === 'CRITICAL' ? 0.022 : 0.028) * fontScale)}px system-ui, sans-serif`;
        ctx.fillStyle =
          p.grade === GRADE_GUILTY
            ? `rgba(170,180,200,${alpha.toFixed(2)})`
            : dec.mainKey === 'CRITICAL'
              ? dec.isHeaven && opts.showJusticeHeaven
                ? `rgba(255,250,198,${alpha.toFixed(2)})`
                : `rgba(255,220,60,${alpha.toFixed(2)})`
              : dec.mainKey === 'JUSTICE'
                ? `rgba(255,145,45,${alpha.toFixed(2)})`
                : `rgba(75,225,120,${alpha.toFixed(2)})`;
        ctx.fillText(displayLabel, sp.x, sp.y);
      }
      if (dec.showSub && dec.subKey) {
        ctx.font = `italic 900 ${Math.round(vp.height * 0.018 * fontScale)}px system-ui, sans-serif`;
        ctx.fillStyle =
          dec.subKey === 'FAST'
            ? `rgba(60,195,255,${alpha.toFixed(2)})`
            : `rgba(255,75,110,${alpha.toFixed(2)})`;
        this.proj(p.worldX, y + groundLabelOffset(dec.subKey), p.worldZ, sp);
        ctx.fillText(dec.subKey, sp.x, sp.y);
      }
    }

    ctx.restore();

    this.telemetry.drawCalls = drawCalls;
    this.telemetry.activeNotes = activeNotes;
    this.telemetry.activeRibbonQuads =
      this.shadowBatcher.quadCount +
      this.groundRibbonBatcher.quadCount +
      this.airRibbonBatcher.quadCount;
  }

  dispose(): void {
    this.setAssetPack(null);
    this.disposed = true;
  }
}
