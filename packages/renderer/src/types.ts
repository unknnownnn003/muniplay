import type { ChartData, JudgeEvent, PlayOptions, SimulationSnapshot } from '@muniplay/core';

/** Alias for `@muniplay/core`'s ChartData IR to match the shared renderer contract. */
export type ChartIR = ChartData;

export type RendererBackendType = 'auto' | 'webgl2' | 'canvas2d';
export type AspectMode = 'locked-16-9' | 'wide-optical';

/**
 * All 11 SDHD Layer 14 on-track FieldInfo display modes.
 */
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
  /** Optional Layer 14 on-track FieldInfo mode (defaults to 'COMBO'). */
  fieldInfoMode?: FieldInfoMode;
  /** Optional note Z-thickness multiplier (defaults to 1.0). */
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

export interface ProjectedPoint {
  x: number;
  y: number;
  z: number;
  w: number;
  ndcX: number;
  ndcY: number;
  ndcZ: number;
  visible: boolean;
}

export interface OpticalViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  aspect: number;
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
