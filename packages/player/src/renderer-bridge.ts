import { CAMERA_MOTION_0, type ChartData, type JudgeEvent, type PlayOptions, SPACE, type SimulationSnapshot } from '@muniplay/core';
import { computeOpticalViewport, createFieldRenderer } from '@muniplay/renderer';

export type ChartIR = ChartData;
export type RendererBackendType = 'auto' | 'webgl2' | 'canvas2d';
export type AspectMode = 'locked-16-9' | 'wide-optical';

export type FieldInfoMode =
  | 'OFF'
  | 'COMBO'
  | 'SCORE'
  | 'SCORE_MINUS'
  | 'BORDER_S'
  | 'BORDER_S_PLUS'
  | 'BORDER_SS'
  | 'BORDER_SS_PLUS'
  | 'BORDER_SSS'
  | 'BORDER_SSS_PLUS'
  | 'FAST_LATE';

export interface FieldRendererOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  backend?: RendererBackendType;
  maxDpr?: number;
  stagePalette?: number; // 0..9
  aspectMode?: AspectMode;
}

export interface RenderInputVisualState {
  /** 32-bit bitmask: bit (lane * 2 + row), lane 0..15 left-to-right, row 0=upper, 1=lower */
  groundMask: number;
  /** Optional 32-element normalized pressure [0..1] */
  groundPressure?: Float32Array;
  /** 6-bit IR air beam mask: bit 0 (lowest) .. bit 5 (highest) */
  airMask: number;
}

export interface RenderFrameState {
  curFrame: number;
  curMs: number;
  options: PlayOptions;
  snapshot: SimulationSnapshot;
  recentJudges: readonly JudgeEvent[];
  input: RenderInputVisualState;
  stagePalette?: number;
  fieldInfoMode?: FieldInfoMode;
  noteThickness?: number;
}

export interface RendererTelemetry {
  backend: 'webgl2' | 'canvas2d';
  drawCalls: number;
  activeNotes: number;
  activeRibbonQuads: number;
  resourceAllocCount: number;
}

export interface PointerUnprojection {
  /** Continuous lane coordinate [0..16] (clamped or unclamped rawLane) */
  rawLane: number;
  /** Discrete lane 0..15, or -1 if outside field */
  lane: number;
  /** 0 = upper half, 1 = lower half */
  row: 0 | 1;
  /** 0 = ground zone, 1..6 = air IR beam zone */
  airZone: number;
}

export interface IFieldRenderer {
  readonly backend: 'webgl2' | 'canvas2d';
  setChart(chart: ChartIR | null): void;
  resize(widthCssPx: number, heightCssPx: number, dpr?: number): void;
  render(state: RenderFrameState): void;
  unprojectPointer(normX: number, normY: number): PointerUnprojection;
  getTelemetry(): RendererTelemetry;
  dispose(): void;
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
): PointerUnprojection {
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
  const ndcY = 1 - normY * 2;

  const tanHalfFov = Math.tan((CAMERA_MOTION_0.fovYDeg * Math.PI) / 360);
  const camX = ndcX * aspect * tanHalfFov;
  const camY = ndcY * tanHalfFov;

  const dx = fx + rx * camX + ux * camY;
  const dy = fy + ry * camX + uy * camY;
  const dz = fz + rz * camX + uz * camY;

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

  return { rawLane, lane, row, airZone };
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
  private drawCalls = 0;
  private activeNotes = 0;

  constructor(options: FieldRendererOptions) {
    this.canvas = options.canvas;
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

  resize(widthCssPx: number, heightCssPx: number, dpr = 1): void {
    this.cssWidth = Math.max(1, widthCssPx);
    this.cssHeight = Math.max(1, heightCssPx);
    this.dpr = Math.max(1, Math.min(this.maxDpr, dpr));
    this.canvas.width = Math.round(this.cssWidth * this.dpr);
    this.canvas.height = Math.round(this.cssHeight * this.dpr);
  }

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

  getTelemetry(): RendererTelemetry {
    return {
      backend: this.backend,
      drawCalls: this.drawCalls,
      activeNotes: this.activeNotes,
      activeRibbonQuads: 0,
      resourceAllocCount: 0,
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
