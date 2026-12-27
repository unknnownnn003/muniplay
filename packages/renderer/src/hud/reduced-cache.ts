import { createSurface } from './bitmap-font.js';

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A cropped layer rasterized at the HUD backing scale. */
export class HudLayer {
  private surface: ReturnType<typeof createSurface> = null;
  private ctx: Context2D | null = null;
  private readonly values: unknown[] = [];
  private dirty = true;

  constructor(
    private readonly x: number,
    private readonly y: number,
    private readonly width: number,
    private readonly height: number,
  ) {}

  get available(): boolean { return this.ctx !== null; }

  resize(scaleX: number, scaleY: number): void {
    const w = Math.max(1, Math.ceil(this.width * scaleX));
    const h = Math.max(1, Math.ceil(this.height * scaleY));
    if (!this.surface) {
      this.surface = createSurface(w, h);
      this.ctx = (this.surface?.getContext('2d') as Context2D | null) ?? null;
    } else {
      if (this.surface.width !== w) this.surface.width = w;
      if (this.surface.height !== h) this.surface.height = h;
    }
    this.invalidate();
  }

  watch<T>(source: T | null | undefined, keys: readonly (keyof T)[], offset = 0): void {
    for (let i = 0; i < keys.length; i++) {
      const value = source?.[keys[i]];
      if (Object.is(value, this.values[offset + i])) continue;
      this.values[offset + i] = value;
      this.dirty = true;
    }
  }

  invalidate(): void {
    this.dirty = true;
    this.values.length = 0;
  }

  refresh(): void { this.dirty = true; }

  begin(): Context2D | null {
    const ctx = this.ctx;
    const surface = this.surface;
    if (!this.dirty || !ctx || !surface) return null;
    this.dirty = false;
    const sx = surface.width / this.width;
    const sy = surface.height / this.height;
    ctx.setTransform(sx, 0, 0, sy, -this.x * sx, -this.y * sy);
    ctx.clearRect(this.x, this.y, this.width, this.height);
    return ctx;
  }

  draw(ctx: Context2D, dx = 0, dy = 0): void {
    if (this.surface) ctx.drawImage(this.surface, this.x + dx, this.y + dy, this.width, this.height);
  }

  dispose(): void {
    if (this.surface) this.surface.width = this.surface.height = 0;
    this.surface = this.ctx = null;
    this.invalidate();
  }
}
