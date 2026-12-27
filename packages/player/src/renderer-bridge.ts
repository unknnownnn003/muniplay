import { CAMERA_MOTION_0, SPACE } from '@muniplay/core';
import {
  type AspectMode,
  type ChartIR,
  type FieldRendererOptions,
  type FieldWallId,
  type GameAssetPack,
  type IFieldRenderer,
  type IArcadeHudRenderer as RendererHud,
  type PointerUnprojection,
  type RenderFrameState,
  type RenderQuality,
  type RendererTelemetry,
  computeOpticalViewport,
  createFieldRenderer,
} from '@muniplay/renderer';

export { computeOpticalViewport };
export { DEFAULT_JUDGE_RANGE_CONFIG, normalizeJudgeRangeConfig } from '@muniplay/renderer';

export type {
  ArcadeHudFrameState,
  ArcadeHudFrameTheme,
  ArcadeHudPlayerProfile,
  ArcadeHudSongInfo,
  ArcadeHudTrophyRarity,
  AspectMode,
  ChartIR,
  FieldInfoMode,
  FieldRendererOptions,
  FieldWallId,
  GameAssetManifest,
  GameAssetPack,
  IFieldRenderer,
  JudgeRangeConfig,
  OfficialChartDifficultyMeta,
  OfficialChartManifestEntry,
  OfficialChartMeta,
  OpticalViewport,
  PointerUnprojection,
  RenderFrameState,
  RenderInputVisualState,
  RenderQuality,
  RendererBackendType,
  RendererTelemetry,
  StageManifestEntry,
  StageMetadata,
} from '@muniplay/renderer';

export interface IArcadeHudRenderer extends RendererHud {
  setReduced?(reduced: boolean): void;
}

export type FieldRendererFactory = (options: FieldRendererOptions) => IFieldRenderer;

let registeredRendererFactory: FieldRendererFactory | null = createFieldRenderer;

/**
 * Registers a default `IFieldRenderer` factory (e.g. `createFieldRenderer` from `@muniplay/renderer`).
 */
export function registerFieldRendererFactory(factory: FieldRendererFactory | null): void {
  registeredRendererFactory = factory;
}

export function getRegisteredFieldRendererFactory(): FieldRendererFactory | null {
  return registeredRendererFactory;
}

const cameraFy = CAMERA_MOTION_0.target[1] - CAMERA_MOTION_0.eye[1];
const cameraFz = CAMERA_MOTION_0.target[2] - CAMERA_MOTION_0.eye[2];
const cameraTanHalfFov = Math.tan(CAMERA_MOTION_0.fovYDeg * Math.PI / 360);

function projectFieldY(height: number, worldZ: number = SPACE.Z_JUDGE): number {
  const y = height - CAMERA_MOTION_0.eye[1];
  const z = worldZ - CAMERA_MOTION_0.eye[2];
  return 0.5 - (-cameraFz * y + cameraFy * z) /
    (2 * cameraTanHalfFov * (cameraFy * y + cameraFz * z));
}

export interface TouchAirOptions {
  /** Height above the judge line as a percentage of the optical frame height. */
  readonly startPercent: number;
  /** Distance from beam 1 to beam 6 as a percentage of the optical frame height. */
  readonly rangePercent: number;
}

export const TOUCH_AIR_LIMITS = {
  minStartPercent: 1,
  maxStartPercent: 20,
  minRangePercent: 3,
  maxRangePercent: 65,
} as const;

const touchJudgeY = projectFieldY(0);
export { touchJudgeY as TOUCH_JUDGE_Y };
const touchFarY = projectFieldY(0, SPACE.VISIBILITY_Z_MIN);
const firstBeamY = projectFieldY(SPACE.AIR_HEIGHT_UNIT);
const lastBeamY = projectFieldY(6 * SPACE.AIR_HEIGHT_UNIT);
const touchBeamFractions = Array.from({ length: 6 }, (_, i) =>
  (firstBeamY - projectFieldY((i + 1) * SPACE.AIR_HEIGHT_UNIT)) / (firstBeamY - lastBeamY));
const touchJudgeDistance = (CAMERA_MOTION_0.eye[1] * -cameraFy +
  (CAMERA_MOTION_0.eye[2] - SPACE.Z_JUDGE) * -cameraFz) / Math.hypot(cameraFy, cameraFz);

export const DEFAULT_TOUCH_AIR_OPTIONS: TouchAirOptions = Object.freeze({
  startPercent: (touchJudgeY - firstBeamY) * 100,
  rangePercent: (firstBeamY - lastBeamY) * 100,
});

export function normalizeTouchAirOptions(options?: Partial<TouchAirOptions>): TouchAirOptions {
  const { startPercent, rangePercent } = options ?? DEFAULT_TOUCH_AIR_OPTIONS;
  return {
    startPercent: startPercent !== undefined && Number.isFinite(startPercent)
      ? Math.max(TOUCH_AIR_LIMITS.minStartPercent, Math.min(TOUCH_AIR_LIMITS.maxStartPercent, startPercent))
      : DEFAULT_TOUCH_AIR_OPTIONS.startPercent,
    rangePercent: rangePercent !== undefined && Number.isFinite(rangePercent)
      ? Math.max(TOUCH_AIR_LIMITS.minRangePercent, Math.min(TOUCH_AIR_LIMITS.maxRangePercent, rangePercent))
      : DEFAULT_TOUCH_AIR_OPTIONS.rangePercent,
  };
}

/** Normalized optical Y of the lower boundary of beam 1 through 6. */
export function getTouchAirBeamY(options: TouchAirOptions, beam: number): number {
  return touchJudgeY - (options.startPercent + options.rangePercent * touchBeamFractions[beam - 1]) / 100;
}

export interface TouchUnprojection extends PointerUnprojection {
  laneRadius?: number;
}

/**
 * Analytical inverse camera ray unprojection matching SDHD `CAMERA_MOTION_0`
 * (`eye = [0, 57, 44]`, `target = [0, 3, -146.5]`, `fovY = 27.5 deg`, `aspect = 16/9`).
 * Maps normalized viewport coordinates `(normX, normY)` in `[0..1]` onto the `y = 0` ground plane
 * and vertical Air IR beam height bands.
 */
export function unprojectCameraRay(
  normX: number,
  normY: number,
  aspect = CAMERA_MOTION_0.aspect,
  touch = false,
  out: TouchUnprojection = { rawLane: 0, lane: -1, row: 0, airZone: 0 },
  touchAir = DEFAULT_TOUCH_AIR_OPTIONS,
): TouchUnprojection {
  const [ex, ey, ez] = CAMERA_MOTION_0.eye;
  const [tx, ty, tz] = CAMERA_MOTION_0.target;

  // Camera forward basis
  let fx = tx - ex;
  let fy = ty - ey;
  let fz = tz - ez;
  const fLen = Math.hypot(fx, fy, fz);
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  // Camera right = normalize(forward x up), up = [0, 1, 0]
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, ry, rz);
  rx /= rLen;
  rz /= rLen;

  // Camera true up = right x forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const ndcX = normX * 2 - 1;
  const ndcY = 1 - (touch ? Math.max(touchFarY, normY) : normY) * 2;

  const tanHalfFov = cameraTanHalfFov;
  const camX = ndcX * aspect * tanHalfFov;
  const camY = ndcY * tanHalfFov;

  const dx = fx + rx * camX + ux * camY;
  const dy = fy + ry * camX + uy * camY;
  const dz = fz + rz * camX + uz * camY;

  if (touch) {
    const tFar = (SPACE.VISIBILITY_Z_MIN - ez) / dz;
    const t = dy < 0 ? Math.min(-ey / dy, tFar) : tFar;
    const rawLane = (ex + dx * t - SPACE.FIELD_X_MIN) / SPACE.LANE_WIDTH;
    let airZone = 6;
    while (airZone > 0 && normY > getTouchAirBeamY(touchAir, airZone)) airZone--;
    out.rawLane = rawLane;
    out.lane = rawLane >= 0 && rawLane < SPACE.LANE_COUNT ? Math.floor(rawLane) : -1;
    out.row = normY > touchJudgeY ? 1 : 0;
    out.airZone = airZone;
    out.laneRadius = Math.min(0.95, 0.35 * t / touchJudgeDistance);
    return out;
  }

  let worldX = 0;
  let worldZ = SPACE.Z_JUDGE;
  let airZone = 0;

  if (dy < -1e-4) {
    // Intersect ground plane y = 0
    const tGround = -ey / dy;
    worldX = ex + dx * tGround;
    worldZ = ez + dz * tGround;

    // Upper region of viewport (higher in screen -> smaller normY / deeper negative Z)
    // maps to Air IR beams when ray crosses z = Z_JUDGE at height y > 1.5
    if (dz < -1e-4) {
      const tJudge = (SPACE.Z_JUDGE - ez) / dz;
      if (tJudge > 0) {
        const yAtJudge = ey + dy * tJudge;
        if (yAtJudge > 2.0) {
          const beam = Math.ceil((yAtJudge - 2.0) / SPACE.AIR_HEIGHT_UNIT);
          airZone = beam < 1 ? 1 : beam > 6 ? 6 : beam;
        }
      }
    }
  } else {
    // Ray points upward above horizon -> top Air IR beam
    airZone = 6;
    worldX = ndcX * SPACE.FIELD_X_MAX;
    worldZ = SPACE.Z_JUDGE;
  }

  const rawLane = (worldX - SPACE.FIELD_X_MIN) / SPACE.LANE_WIDTH;
  const lane = rawLane >= 0 && rawLane < SPACE.LANE_COUNT ? Math.floor(rawLane) : -1;
  const row: 0 | 1 = worldZ < SPACE.Z_JUDGE ? 0 : 1;

  out.rawLane = rawLane;
  out.lane = lane;
  out.row = row;
  out.airZone = airZone;
  return out;
}

/**
 * Lightweight zero-dependency Canvas2D fallback renderer conforming strictly to `IFieldRenderer`.
 * Used automatically in headless/jsdom tests or whenever `@muniplay/renderer` is not attached.
 */
export class FallbackFieldRenderer implements IFieldRenderer {
  readonly backend = 'canvas2d' as const;
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly maxDpr: number;
  private readonly aspectMode: AspectMode;
  private ctx2d: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  private chart: ChartIR | null = null;
  private cssWidth = 640;
  private cssHeight = 360;
  private dpr = 1;
  private qualityPlan: RenderQuality | 'auto';
  private drawCalls = 0;
  private activeNotes = 0;

  constructor(options: FieldRendererOptions) {
    this.canvas = options.canvas;
    this.qualityPlan = options.quality ?? 'high';
    this.maxDpr = options.maxDpr ?? 2;
    this.aspectMode = options.aspectMode ?? 'locked-16-9';
    const isJsdom =
      typeof navigator !== 'undefined' && /\bjsdom\b/i.test(navigator.userAgent ?? '');
    if (!isJsdom) {
      try {
        this.ctx2d = this.canvas.getContext('2d') as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null;
      } catch {
        this.ctx2d = null;
      }
    }
  }

  setChart(chart: ChartIR | null): void {
    this.chart = chart;
  }

  setAssetPack(_pack: GameAssetPack | null): void {
    // No-op in lightweight Canvas2D fallback renderer
  }

  setStageId(_stageId: string | null): void {
    // No-op in lightweight Canvas2D fallback renderer
  }

  setFieldWallId(_wallId: FieldWallId): void {
    // No-op in lightweight Canvas2D fallback renderer
  }

  prepareQuality(quality: RenderQuality | 'auto'): void {
    if (this.qualityPlan === quality) return;
    this.qualityPlan = quality;
    this.resize(this.cssWidth, this.cssHeight, this.dpr);
  }

  supportsQuality(quality: RenderQuality): boolean {
    return this.qualityPlan === 'auto' || this.qualityPlan === quality ||
      ((this.qualityPlan === 'high' || this.qualityPlan === 'medium') && (quality === 'high' || quality === 'medium'));
  }

  resize(widthCssPx: number, heightCssPx: number, dpr = 1): void {
    this.cssWidth = Math.max(1, widthCssPx);
    this.cssHeight = Math.max(1, heightCssPx);
    this.dpr = Math.max(1, Math.min(this.maxDpr, dpr));
    const rawW = Math.round(this.cssWidth * this.dpr);
    const rawH = Math.round(this.cssHeight * this.dpr);
    const reduction = this.qualityPlan === 'low' ? Math.min(1, 1280 / rawW, 720 / rawH)
      : this.qualityPlan === 'minimal' ? Math.min(1, 960 / rawW, 540 / rawH) : 1;
    const w = Math.max(1, Math.round(rawW * reduction));
    const h = Math.max(1, Math.round(rawH * reduction));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  advanceEffects(): void {}

  render(state: RenderFrameState): void {
    this.drawCalls = 0;
    this.activeNotes = 0;
    const ctx = this.ctx2d;
    if (!ctx) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.save();
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);
    this.drawCalls++;

    // Minimal 16-lane judge line feedback
    const laneW = w / 16;
    const judgeY = h * 0.84;
    for (let lane = 0; lane < 16; lane++) {
      const upper = (state.input.groundMask & (1 << (lane * 2))) !== 0;
      const lower = (state.input.groundMask & (1 << (lane * 2 + 1))) !== 0;
      if (upper || lower) {
        ctx.fillStyle = 'rgba(0, 216, 255, 0.25)';
        ctx.fillRect(lane * laneW, 0, laneW, h);
        this.drawCalls++;
      }
    }

    ctx.strokeStyle = '#ffbe3b';
    ctx.lineWidth = Math.max(2, this.dpr * 2);
    ctx.beginPath();
    ctx.moveTo(0, judgeY);
    ctx.lineTo(w, judgeY);
    ctx.stroke();
    this.drawCalls++;

    if (this.chart) {
      const notes = this.chart.notes;
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const dt = n.msec - state.curMs;
        if (dt >= -120 && dt <= 1600) {
          this.activeNotes++;
        }
      }
    }

    ctx.restore();
  }

  unprojectPointer(normX: number, normY: number): PointerUnprojection {
    const vp = computeOpticalViewport(this.cssWidth, this.cssHeight, this.aspectMode);
    const px = normX * this.cssWidth;
    const py = normY * this.cssHeight;
    const vpNormX = (px - vp.x) / vp.width;
    const vpNormY = (py - vp.y) / vp.height;
    if (vpNormX < 0 || vpNormX > 1 || vpNormY < 0 || vpNormY > 1) {
      return { rawLane: -1, lane: -1, row: 0, airZone: 0 };
    }
    return unprojectCameraRay(vpNormX, vpNormY, vp.aspect);
  }

  getViewportPixels(): ReturnType<typeof computeOpticalViewport> {
    return computeOpticalViewport(this.canvas.width, this.canvas.height, this.aspectMode);
  }

  getTelemetry(): RendererTelemetry {
    return {
      backend: this.backend,
      drawCalls: this.drawCalls,
      activeNotes: this.activeNotes,
      activeRibbonQuads: 0,
      resourceAllocCount: 0,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
    };
  }

  dispose(): void {
    this.chart = null;
    this.ctx2d = null;
  }
}

/**
 * Resolves a renderer synchronously using an explicit factory, registered factory
 * (defaulting to `@muniplay/renderer`'s `createFieldRenderer`), or the built-in
 * `FallbackFieldRenderer` in headless/jsdom environments.
 */
export function createFieldRendererSync(
  options: FieldRendererOptions,
  explicitFactory?: FieldRendererFactory,
): IFieldRenderer {
  if (explicitFactory) {
    return explicitFactory(options);
  }
  const factory = registeredRendererFactory;
  if (factory) {
    const isJsdom =
      typeof navigator !== 'undefined' && /\bjsdom\b/i.test(navigator.userAgent ?? '');
    if (isJsdom && factory === createFieldRenderer) {
      return new FallbackFieldRenderer(options);
    }
    try {
      return factory(options);
    } catch {
      return new FallbackFieldRenderer(options);
    }
  }
  return new FallbackFieldRenderer(options);
}
