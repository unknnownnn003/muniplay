import { Canvas2DFallbackRenderer } from './canvas2d/renderer.js';
import type { FieldRendererOptions, IFieldRenderer } from './types.js';
import { WebGL2FieldRenderer } from './webgl2/renderer.js';

export * from './types.js';
export { DEFAULT_JUDGE_RANGE_CONFIG, normalizeJudgeRangeConfig } from './geometry/judge-ranges.js';
export * from './assets/asset-pack.js';
export { copyCanvasImage, createSurface, type CanvasSurface } from './assets/canvas-image.js';
export { isSwappedAirColor } from './geometry/note-model-batcher.js';
export * from './hud/types.js';
export { DEFAULT_PLAYER_NAME, PLAYER_NAME_MAX_LENGTH, normalizePlayerName } from './hud/player-name.js';
export * from './hud/flow.js';
export * from './hud/result-screen.js';
export { ArcadeHudRenderer, INTERRUPT_END_FRAME, type ArcadeHudRendererOptions } from './hud/arcade-hud.js';
export * from './math.js';
export * from './geometry/note-mesh.js';
export * from './geometry/ribbon-batcher.js';
export * from './geometry/glyph-atlas.js';
export * from './webgl2/palettes.js';
export * from './webgl2/particles.js';
export * from './webgl2/acroarts.js';
export * from './webgl2/shaders.js';
export { WebGL2FieldRenderer } from './webgl2/renderer.js';
export { Canvas2DFallbackRenderer } from './canvas2d/renderer.js';

/**
 * Creates a clean-room 3D CHUNITHM field renderer.
 * - `'auto'` (default): initializes `WebGL2FieldRenderer`, falling back cleanly to `Canvas2DFallbackRenderer`
 *   if WebGL2 is unavailable on the host canvas/device.
 * - `'webgl2'`: strictly creates `WebGL2FieldRenderer` (throws if unavailable).
 * - `'canvas2d'`: creates `Canvas2DFallbackRenderer`.
 */
export function createFieldRenderer(options: FieldRendererOptions): IFieldRenderer {
  const mode = options.backend ?? 'auto';
  if (mode === 'canvas2d') {
    return new Canvas2DFallbackRenderer(options);
  }
  if (mode === 'webgl2') {
    return new WebGL2FieldRenderer(options);
  }

  try {
    return new WebGL2FieldRenderer(options);
  } catch {
    return new Canvas2DFallbackRenderer(options);
  }
}

export { paginateHudAtlas, type HudClipAtlas } from './hud/clip-atlas.js';
