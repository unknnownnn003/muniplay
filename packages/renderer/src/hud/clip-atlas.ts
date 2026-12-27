import { copyCanvasImage, imageHeight, imageWidth, prepareCanvasImage } from '../assets/canvas-image.js';

export interface HudClipAtlas {
  readonly pages: readonly CanvasImageSource[];
  readonly rects: ReadonlyArray<readonly number[]>;
  readonly pageBySprite: Uint16Array;
}

const MAX_PAGE_SIDE = 2048;
const GUTTER = 4;

interface Region {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function layoutHudAtlas(rects: ReadonlyArray<readonly number[]>, width: number, height: number) {
  const pages: Region[] = [];
  const pageBySprite = new Uint16Array(rects.length);
  if (rects.length > 65535) return null;
  for (const id of rects.keys()) {
    const [x, y, w, h] = rects[id];
    if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > width || y + h > height ||
        w > MAX_PAGE_SIDE || h > MAX_PAGE_SIDE) return null;
    const gx = Math.min(GUTTER, Math.floor((MAX_PAGE_SIDE - w) / 2));
    const gy = Math.min(GUTTER, Math.floor((MAX_PAGE_SIDE - h) / 2));
    const x0 = Math.max(0, x - gx), y0 = Math.max(0, y - gy);
    const x1 = Math.min(width, x + w + gx), y1 = Math.min(height, y + h + gy);
    let best = -1;
    let growth = (x1 - x0) * (y1 - y0) * 1.5;
    for (let p = 0; p < pages.length; p++) {
      const page = pages[p];
      const newW = Math.max(x1, page.right) - Math.min(x0, page.left);
      const newH = Math.max(y1, page.bottom) - Math.min(y0, page.top);
      if (newW > MAX_PAGE_SIDE || newH > MAX_PAGE_SIDE) continue;
      const delta = newW * newH - (page.right - page.left) * (page.bottom - page.top);
      if (delta <= growth) {
        best = p;
        growth = delta;
      }
    }
    if (best < 0) {
      best = pages.length;
      pages.push({ left: x0, top: y0, right: x1, bottom: y1 });
    } else {
      const page = pages[best];
      page.left = Math.min(page.left, x0);
      page.top = Math.min(page.top, y0);
      page.right = Math.max(page.right, x1);
      page.bottom = Math.max(page.bottom, y1);
    }
    pageBySprite[id] = best;
  }
  const local = rects.map(([x, y, w, h], id) => {
    const page = pages[pageBySprite[id]];
    return [x - page.left, y - page.top, w, h];
  });
  return { pages, pageBySprite, rects: local };
}

export function prepareHudAtlas(
  rects: ReadonlyArray<readonly number[]>, image: CanvasImageSource,
): HudClipAtlas | null {
  const width = imageWidth(image);
  const height = imageHeight(image);
  if (width <= MAX_PAGE_SIDE && height <= MAX_PAGE_SIDE) {
    return { pages: [prepareCanvasImage(image)], rects, pageBySprite: new Uint16Array(rects.length) };
  }
  const layout = layoutHudAtlas(rects, width, height);
  if (!layout) return null;
  const pages = [];
  for (const region of layout.pages) {
    const page = copyCanvasImage(image, region);
    if (!page) return null;
    pages.push(page);
  }
  return { pages, rects: layout.rects, pageBySprite: layout.pageBySprite };
}

/**
 * Crops each page before it reaches a 2D canvas. Chromium 114 and older convert the whole
 * source for every recorded draw, so drawing pages straight from a large sheet exhausts memory.
 */
export async function paginateHudAtlas(
  rects: ReadonlyArray<readonly number[]>, image: ImageBitmap | HTMLImageElement,
): Promise<HudClipAtlas | null> {
  const width = imageWidth(image);
  const height = imageHeight(image);
  if (typeof createImageBitmap !== 'function' || (width <= MAX_PAGE_SIDE && height <= MAX_PAGE_SIDE)) {
    return prepareHudAtlas(rects, image);
  }
  const layout = layoutHudAtlas(rects, width, height);
  if (!layout) return null;
  const pages = [];
  for (const { left, top, right, bottom } of layout.pages) {
    const crop = await createImageBitmap(image, left, top, right - left, bottom - top);
    const page = copyCanvasImage(crop);
    crop.close();
    if (!page) return null;
    pages.push(page);
  }
  return { pages, rects: layout.rects, pageBySprite: layout.pageBySprite };
}
