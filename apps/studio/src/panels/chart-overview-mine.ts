const STROKE = 0.32;

export function mineCount(width: number, height: number, pixelScaleX: number): number {
  return Math.max(1, Math.min(8, Math.floor(width / Math.max(height * 1.25, 3 / pixelScaleX))));
}

export function mineGlyphWidth(pitch: number, height: number, pixelScaleX: number): number {
  return Math.min(pitch * 0.85, Math.max(height, 2.2 / pixelScaleX));
}

// Clip at the given vertical fractions for the shaded copies along column seams.
export function minePath(ctx: CanvasRenderingContext2D, left: number, top: number, height: number, pitch: number,
  glyph: number, count: number, from = 0, to = 1): void {
  const y0 = top + from * height;
  const y1 = top + to * height;
  const stroke = glyph * STROKE;
  const slope = glyph - stroke;
  for (let i = 0; i < count; i++) {
    const x = left + i * pitch;
    const a = x + from * slope;
    const b = x + to * slope;
    ctx.moveTo(a, y0);
    ctx.lineTo(a + stroke, y0);
    ctx.lineTo(b + stroke, y1);
    ctx.lineTo(b, y1);
    ctx.closePath();
    const c = x + (1 - from) * slope;
    const d = x + (1 - to) * slope;
    ctx.moveTo(c, y0);
    ctx.lineTo(c + stroke, y0);
    ctx.lineTo(d + stroke, y1);
    ctx.lineTo(d, y1);
    ctx.closePath();
  }
}

export function mineContains(x: number, v: number, pitch: number, glyph: number, count: number): boolean {
  if (v < 0 || v > 1) return false;
  const i = Math.floor((x + (pitch - glyph) / 2) / pitch);
  if (i < 0 || i >= count) return false;
  const u = (x - i * pitch) / glyph;
  const a = u - v * (1 - STROKE);
  const b = u - (1 - v) * (1 - STROKE);
  return (a >= 0 && a <= STROKE) || (b >= 0 && b <= STROKE);
}
