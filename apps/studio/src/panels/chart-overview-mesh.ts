import { copyCanvasImage, type CanvasSurface, type NoteModelPartData, type NotesAtlasMetadata } from '@muniplay/renderer';
import { AIR_CHEVRON_RISE, AIR_CHEVRON_THICKNESS } from './chart-overview-model.js';

export type OverviewContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type TextureRect = NoteModelPartData['rect'];
const STRIDE = 6;

export function meshParts(atlas: NotesAtlasMetadata, family: string, lanes: number): readonly NoteModelPartData[] | undefined {
  const widths = atlas.meshes?.[family];
  // Current packs include every width. Older packs may keep only the shared buckets.
  const bucket = lanes <= 4 ? lanes : lanes <= 6 ? 6 : lanes <= 8 ? 8 : 16;
  return widths?.[String(lanes).padStart(2, '0')] ?? widths?.[lanes] ??
    widths?.[String(bucket).padStart(2, '0')] ?? widths?.[bucket];
}

export function readTexture(image: CanvasSurface, width = image.width, height = image.height): ImageData | null {
  try {
    return (image.getContext('2d') as OverviewContext | null)?.getImageData(0, 0, width, height) ?? null;
  } catch {
    return null;
  }
}

export function atlasTextureReader(atlas: CanvasSurface): (rect: TextureRect) => ImageData | null {
  const cache = new Map<string, ImageData | null>();
  return (rect) => {
    const key = rect.join('/');
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const source = copyCanvasImage(atlas, {
      left: Math.round(rect[0] * atlas.width), top: Math.round(rect[1] * atlas.height),
      right: Math.round(rect[2] * atlas.width), bottom: Math.round(rect[3] * atlas.height),
    });
    const image = source && readTexture(source);
    if (source) source.width = source.height = 1;
    cache.set(key, image);
    return image;
  };
}

function meshBounds(parts: readonly NoteModelPartData[], shear: number) {
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (const { verts } of parts) {
    for (let i = 0; i < verts.length; i += STRIDE) {
      const x = verts[i] - verts[i + 1] * shear;
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, verts[i + 1]);
      top = Math.max(top, verts[i + 1]);
    }
  }
  return { left, right, bottom, top };
}

function bilinear(image: ImageData, x: number, y: number, c: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const dx = x - x0;
  const dy = y - y0;
  const row = image.width * 4;
  const i = y0 * row + x0 * 4 + c;
  const nextX = x0 + 1 < image.width ? 4 : 0;
  const nextY = y0 + 1 < image.height ? row : 0;
  const p = image.data;
  return (p[i] + (p[i + nextX] - p[i]) * dx) * (1 - dy) +
    (p[i + nextY] + (p[i + nextY + nextX] - p[i + nextY]) * dx) * dy;
}

function texel(value: number, size: number, wrap: boolean): number {
  const uv = wrap ? value - Math.floor(value) : value;
  return Math.min(size - 1, Math.max(0, uv * size - 0.5));
}

function trimNeutralTail(ctx: OverviewContext, pixels: ImageData, narrow: boolean, down: boolean): ImageData {
  const { width, height, data } = pixels;
  const first = new Int16Array(width).fill(height);
  const last = new Int16Array(width).fill(-1);
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (data[i + 3] < 38 || Math.max(r, g, b) - Math.min(r, g, b) < 48) continue;
      first[x] = Math.min(y, first[x]);
      last[x] = y;
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (bottom <= top) return pixels;
  if (narrow) {
    // The 01/02 atlas art has almost no notch. Keep its ink and restore the notch at overview height.
    const arrow = ctx.createImageData(width, height);
    for (let x = 0; x < width; x++) {
      if (first[x] > last[x]) continue;
      const inset = (1 - 2 * Math.abs((x + 0.5) / width - 0.5)) * AIR_CHEVRON_RISE;
      const from = Math.max(0, first[x] - 1);
      const to = Math.min(height - 1, last[x] + 1);
      for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        const rise = (down ? v : 1 - v) - inset;
        if (rise < 0 || rise > AIR_CHEVRON_THICKNESS) continue;
        const fraction = down ? rise / AIR_CHEVRON_THICKNESS : 1 - rise / AIR_CHEVRON_THICKNESS;
        const i = (Math.round(from + (to - from) * fraction) * width + x) * 4;
        const j = (y * width + x) * 4;
        for (let c = 0; c < 4; c++) arrow.data[j + c] = data[i + c];
      }
    }
    return arrow;
  }
  top = Math.max(0, top - 1);
  bottom = Math.min(height - 1, bottom + 1);
  const crop = ctx.createImageData(width, bottom - top + 1);
  // Keep the near white rim at each wing, then crop to the coloured head.
  for (let y = top; y <= bottom; y++) {
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - 1);
      const right = Math.min(width - 1, x + 1);
      if (y < Math.min(first[left], first[x], first[right]) - 2 ||
        y > Math.max(last[left], last[x], last[right]) + 2) continue;
      const i = (y * width + x) * 4;
      const j = ((y - top) * width + x) * 4;
      for (let c = 0; c < 4; c++) crop.data[j + c] = data[i + c];
    }
  }
  return crop;
}

/** Project without the mesh shear so the overview can apply it in screen-height units. */
export function projectArrow(
  ctx: OverviewContext, parts: readonly NoteModelPartData[], read: ReturnType<typeof atlasTextureReader>,
  width: number, height: number, mirror: boolean, shear: number, narrow: boolean, down: boolean,
): ImageData | null {
  const { left, right, bottom, top } = meshBounds(parts, shear);
  if (!(right > left && top > bottom)) return null;
  const pixels = ctx.createImageData(width, height);
  const rgba = new Float32Array(pixels.data.length);
  const covered = new Uint8Array(width * height);
  const sy = height / (bottom - top);
  const peak = shear ? down ? 1 / 3 : 2 / 3 : 0.5;
  let bases = 0;
  for (const part of parts) {
    const texture = read(part.rect);
    if (!texture) continue;
    if (part.blend === 'alpha') bases++;
    const { verts, indices, blend } = part;
    let wrap = false;
    const xs = new Float32Array(verts.length / STRIDE);
    for (let i = 0; i < verts.length; i += STRIDE) {
      if (verts[i + 3] < 0 || verts[i + 3] > 1 || verts[i + 4] < 0 || verts[i + 4] > 1) wrap = true;
      const u = (verts[i] - verts[i + 1] * shear - left) / (right - left);
      // The diagonal mesh's middle vertex is off centre even after undoing the shear.
      const center = u <= peak ? u / peak * 0.5 : 0.5 + (u - peak) / (1 - peak) * 0.5;
      xs[i / STRIDE] = (mirror ? 1 - center : center) * width;
    }
    covered.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * STRIDE;
      const b = indices[i + 1] * STRIDE;
      const c = indices[i + 2] * STRIDE;
      const ax = xs[indices[i]];
      const ay = (verts[a + 1] - top) * sy;
      const bx = xs[indices[i + 1]] - ax;
      const by = (verts[b + 1] - verts[a + 1]) * sy;
      const cx = xs[indices[i + 2]] - ax;
      const cy = (verts[c + 1] - verts[a + 1]) * sy;
      const det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-8) continue;
      const xMin = Math.max(0, Math.floor(ax + Math.min(0, bx, cx)));
      const xMax = Math.min(width, Math.ceil(ax + Math.max(0, bx, cx)));
      const yMin = Math.max(0, Math.floor(ay + Math.min(0, by, cy)));
      const yMax = Math.min(height, Math.ceil(ay + Math.max(0, by, cy)));
      for (let y = yMin; y < yMax; y++) {
        for (let x = xMin; x < xMax; x++) {
          const row = y * width + x;
          if (covered[row]) continue;
          const px = x + 0.5 - ax;
          const py = y + 0.5 - ay;
          const s = (px * cy - py * cx) / det;
          const t = (bx * py - by * px) / det;
          const r = 1 - s - t;
          if (r < -1e-7 || s < -1e-7 || t < -1e-7) continue;
          // The source includes both windings for each face.
          covered[row] = 1;
          const u = texel(verts[a + 3] * r + verts[b + 3] * s + verts[c + 3] * t, texture.width, wrap);
          // Phase zero of the scroll clock keeps the authored arrow silhouette.
          const v = texel(verts[a + 4] * r + verts[b + 4] * s + verts[c + 4] * t, texture.height, wrap);
          const aTex = bilinear(texture, u, v, 3) / 255;
          const alpha = aTex * (part.opaque ? 1 : verts[a + 5] * r + verts[b + 5] * s + verts[c + 5] * t);
          const out = row * 4;
          const keep = blend === 'additive' ? 1 : blend === 'multiply'
            ? 1 - alpha * (1 - bilinear(texture, u, v, 1) / 255) : 1 - alpha;
          for (let channel = 0; channel < 3; channel++) {
            rgba[out + channel] *= keep;
            if (blend !== 'multiply') rgba[out + channel] += bilinear(texture, u, v, channel) * alpha;
          }
          if (blend === 'alpha') rgba[out + 3] = alpha * 255 + rgba[out + 3] * keep;
        }
      }
    }
  }
  if (!bases) return null;
  for (let i = 0; i < rgba.length; i += 4) {
    // Canvas needs enough alpha to carry additive RGB outside the base.
    const alpha = Math.min(255, Math.max(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]));
    if (alpha <= 0) continue;
    pixels.data[i] = rgba[i] * 255 / alpha;
    pixels.data[i + 1] = rgba[i + 1] * 255 / alpha;
    pixels.data[i + 2] = rgba[i + 2] * 255 / alpha;
    pixels.data[i + 3] = alpha;
  }
  return trimNeutralTail(ctx, pixels, narrow, down);
}
