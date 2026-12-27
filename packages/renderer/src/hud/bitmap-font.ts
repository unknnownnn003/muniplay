import type { HudBitmapFontData } from '../types.js';

type TextSurface = HTMLCanvasElement | OffscreenCanvas;

/** Transparent border kept around rasterized text so that outlines and side bearings fit. */
const PAD = 4;

/** Creates an offscreen 2D surface, or `null` where the environment has none (e.g. Node). */
export function createSurface(width: number, height: number): TextSurface | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** The game's own bitmap typeface at one native point size. */
export class HudBitmapFont {
  readonly ascent: number;
  private readonly indexByCode = new Map<number, number>();
  /** Offset of each glyph in base64 characters (3 bytes = 6 pixels = 4 characters). */
  private readonly offsets: Uint32Array;

  constructor(private readonly data: HudBitmapFontData) {
    this.ascent = data.ascent;
    this.offsets = new Uint32Array(data.codes.length);
    let offset = 0;
    for (let i = 0; i < data.codes.length; i++) {
      this.indexByCode.set(data.codes[i], i);
      this.offsets[i] = offset;
      offset += Math.ceil((data.metrics[i * 5 + 3] * data.metrics[i * 5 + 4]) / 6) * 4;
    }
  }

  /** True when every character of `text` has a glyph. */
  supports(text: string): boolean {
    for (const ch of text) {
      if (!this.indexByCode.has(ch.codePointAt(0)!)) return false;
    }
    return true;
  }

  /** Pen advance of `text` with `spacing` extra pixels after each glyph. */
  measure(text: string, spacing = 0): number {
    let width = 0;
    for (const ch of text) {
      width += this.data.metrics[this.indexByCode.get(ch.codePointAt(0)!)! * 5] + spacing;
    }
    return width;
  }

  /** Accumulates the text's 8-bit coverage into an RGBA buffer's alpha channel. */
  rasterize(text: string, spacing: number, width: number, height: number, out: Uint8ClampedArray): void {
    const { metrics, alpha } = this.data;
    let pen = PAD;
    for (const ch of text) {
      const i = this.indexByCode.get(ch.codePointAt(0)!)!;
      const m = i * 5;
      const w = metrics[m + 3];
      const h = metrics[m + 4];
      const x0 = pen + metrics[m + 1];
      const y0 = PAD + this.ascent - metrics[m + 2];
      const bytes = atob(alpha.slice(this.offsets[i], this.offsets[i] + Math.ceil((w * h) / 6) * 4));
      for (let p = 0; p < w * h; p++) {
        const x = x0 + (p % w);
        const y = y0 + ((p / w) | 0);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const byte = bytes.charCodeAt(p >> 1);
        const a = ((p & 1) === 0 ? byte >> 4 : byte & 15) * 17;
        const o = (y * width + x) * 4 + 3;
        if (a > out[o]) out[o] = a;
      }
      pen += metrics[m] + spacing;
    }
  }
}

export interface HudTextStyle {
  /** Point size of the bitmap font. */
  size: 14 | 18 | 24 | 32 | 60;
  color: string;
  /** Vertex colours of the text box, RGB in the order TL, BL, TR, BR. */
  corners?: readonly number[];
  /** Draws a one-pixel black outline behind the text. */
  outline?: boolean;
  /** Extra pixels after each glyph. */
  spacing?: number;
}

/**
 * One HUD text field, rasterized when its content changes and blitted afterwards.
 * Falls back to a system font when the game font is not loaded or lacks a character.
 */
export class HudTextField {
  /** Pen advance of the current text in unscaled pixels. */
  width = 0;
  private text: string | null = null;
  private spacing = 0;
  private font: HudBitmapFont | undefined;
  private surface: TextSurface | null = null;
  private readonly fallbackFont: string;

  constructor(private readonly style: HudTextStyle) {
    this.fallbackFont = `600 ${Math.round(style.size * 0.95)}px "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", "Meiryo", "Segoe UI", sans-serif`;
  }

  /** Updates the content. Does nothing when neither text nor font changed. */
  set(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    text: string,
    font: HudBitmapFont | undefined,
    spacing = this.style.spacing ?? 0,
  ): void {
    if (text === this.text && font === this.font && spacing === this.spacing) return;
    this.text = text;
    this.font = font;
    this.spacing = spacing;
    this.surface = null;
    if (font?.supports(text)) {
      this.width = font.measure(text, spacing);
      this.surface = this.build(font, text);
    }
    if (!this.surface) {
      ctx.font = this.fallbackFont;
      this.width = ctx.measureText(text).width;
    }
  }

  /** Blits the text with its pen origin at `x` and its baseline at `y`. */
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    x: number,
    y: number,
    scale = 1,
  ): void {
    const s = this.surface;
    if (s && this.font) {
      const top = y - (this.font.ascent + PAD) * scale;
      ctx.drawImage(s, 0, 0, s.width, s.height, x - PAD * scale, top, s.width * scale, s.height * scale);
      return;
    }
    if (!this.text) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.font = this.fallbackFont;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (this.style.outline) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#000000';
      ctx.strokeText(this.text, 0, 0);
    }
    ctx.fillStyle = this.style.color;
    ctx.fillText(this.text, 0, 0);
    ctx.restore();
  }

  private build(font: HudBitmapFont, text: string): TextSurface | null {
    const w = Math.max(1, Math.ceil(this.width)) + PAD * 2;
    const h = this.style.size + PAD * 2 + 4;
    const mask = createSurface(w, h);
    const maskCtx = mask?.getContext('2d') as OffscreenCanvasRenderingContext2D | null | undefined;
    if (!mask || !maskCtx) return null;
    const image = maskCtx.createImageData(w, h);
    font.rasterize(text, this.spacing, w, h, image.data);
    if (this.style.corners) {
      shade(image.data, this.style.corners, w, h, this.style.size);
      maskCtx.putImageData(image, 0, 0);
      return mask;
    }
    maskCtx.putImageData(image, 0, 0);
    if (!this.style.outline) {
      tint(maskCtx, this.style.color, w, h);
      return mask;
    }

    const out = createSurface(w, h)!;
    const outCtx = out.getContext('2d') as OffscreenCanvasRenderingContext2D;
    outCtx.drawImage(mask, -1, -1);
    outCtx.drawImage(mask, 1, 1);
    outCtx.drawImage(mask, 1, -1);
    outCtx.drawImage(mask, -1, 1);
    tint(maskCtx, this.style.color, w, h);
    outCtx.drawImage(mask, 0, 0);
    return out;
  }
}

/** Bilinear vertex colours across the `size` x `size` cell. Alpha is kept. */
export function shade(px: Uint8ClampedArray, c: readonly number[], w: number, h: number, size: number): void {
  for (let i = 0; i < w * h; i++) {
    const u = Math.max(0, Math.min(1, ((i % w) + 0.5 - PAD) / size));
    const v = Math.max(0, Math.min(1, (((i / w) | 0) + 0.5 - PAD) / size));
    for (let k = 0; k < 3; k++) {
      px[i * 4 + k] = (c[k] * (1 - v) + c[k + 3] * v) * (1 - u) + (c[k + 6] * (1 - v) + c[k + 9] * v) * u;
    }
  }
}

function tint(ctx: OffscreenCanvasRenderingContext2D, color: string, w: number, h: number): void {
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
}
