export type CanvasSurface = HTMLCanvasElement | OffscreenCanvas;

type ImageRegion = { left: number; top: number; right: number; bottom: number };

const MAX_IMAGE_SIDE = 4096;
const prepared = new WeakMap<CanvasImageSource, CanvasSurface>();

export function imageWidth(image: CanvasImageSource): number {
  return 'naturalWidth' in image ? image.naturalWidth : (image as CanvasSurface).width;
}

export function imageHeight(image: CanvasImageSource): number {
  return 'naturalHeight' in image ? image.naturalHeight : (image as CanvasSurface).height;
}

export function createSurface(width: number, height: number): CanvasSurface | null {
  // Chromium 99 supports detached HTML canvases on the main thread.
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(width, height);
}

export function copyCanvasImage(image: CanvasImageSource, region?: ImageRegion): CanvasSurface | null {
  const sw = region ? region.right - region.left : imageWidth(image);
  const sh = region ? region.bottom - region.top : imageHeight(image);
  if (!(sw > 0 && sh > 0)) return null;
  const scale = Math.min(1, MAX_IMAGE_SIDE / sw, MAX_IMAGE_SIDE / sh);
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  try {
    const surface = createSurface(width, height);
    const ctx = surface?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!surface || !ctx) return null;
    ctx.drawImage(image, region?.left ?? 0, region?.top ?? 0, sw, sh, 0, 0, width, height);
    return surface;
  } catch {
    return null;
  }
}

export function prepareCanvasImage<T extends CanvasImageSource | null | undefined>(image: T): T | CanvasSurface {
  if (!image || 'getContext' in image) return image;
  const cached = prepared.get(image);
  if (cached) return cached;
  const surface = copyCanvasImage(image);
  if (!surface) return image;
  prepared.set(image, surface);
  return surface;
}
