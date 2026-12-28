import { createSurface, type CanvasSurface, type GameAssetPack, type RibbonLayerEntry } from '@muniplay/renderer';
import { LANE_WIDTH, TICK_HEIGHT, ribbonWidth, type OverviewRibbon } from './chart-overview-model.js';
import { readTexture, type OverviewContext } from './chart-overview-mesh.js';

export const FIELD_INK = '#1b2637';
export const GROUND_RIBBON_OPACITY = 0.8;
const FIELD_RGB = Number.parseInt(FIELD_INK.slice(1), 16);
const PIXEL_BUDGET = 8_000_000;
const MAX_RASTER_HEIGHT = 1536;
const GUIDE_WIDTH = 4.4;

interface RibbonStamp {
  readonly surface: CanvasSurface;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

interface RibbonArt {
  readonly body?: RibbonStamp;
  readonly guide?: RibbonStamp;
  readonly upright?: CanvasSurface;
  readonly hideGuide: boolean;
}

interface StripPlan {
  readonly ribbon: OverviewRibbon;
  readonly texture: ImageData;
  readonly guide: boolean;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly w: number;
  readonly h: number;
}

function bodyName(ribbon: OverviewRibbon): string {
  switch (ribbon.kind) {
    case 'HOLD': return 'hold_joint';
    case 'SLIDE': return 'slide_joint';
    default: return ribbon.color === 'PNK' ? 'airhold_joint_pink' : 'airhold_joint';
  }
}

function guideName(ribbon: OverviewRibbon): string {
  switch (ribbon.kind) {
    case 'HOLD': return '';
    case 'SLIDE': return ribbon.hideGuide ? '' : 'slide_line';
    default: return ribbon.color === 'PNK' ? 'airhold_line_pink' : 'airhold_line';
  }
}

function matteGroundTexture(image: ImageData, strength: number): void {
  const { data } = image;
  const red = FIELD_RGB >> 16;
  const green = (FIELD_RGB >> 8) & 255;
  const blue = FIELD_RGB & 255;
  for (let i = 0; i < data.length; i += 4) {
    const mix = data[i + 3] / 255 * strength;
    data[i] = red + (data[i] - red) * mix;
    data[i + 1] = green + (data[i + 1] - green) * mix;
    data[i + 2] = blue + (data[i + 2] - blue) * mix;
    data[i + 3] = 255;
  }
}

function planStrip(ribbon: OverviewRibbon, texture: ImageData, guide: boolean): StripPlan | undefined {
  const { points, kind } = ribbon;
  const head = points[0];
  const height = (points[points.length - 1].resTick - head.resTick) * TICK_HEIGHT;
  if (!(height > 0)) return undefined;
  let left = Infinity;
  let right = -Infinity;
  let straight = true;
  for (const { lane, width } of points) {
    straight &&= lane === head.lane && width === head.width;
    const center = (lane + width / 2) * LANE_WIDTH;
    const half = guide ? GUIDE_WIDTH / 2 : ribbonWidth(kind, width) * LANE_WIDTH / 2;
    left = Math.min(left, center - half);
    right = Math.max(right, center + half);
  }
  const width = right - left;
  const w = Math.max(1, Math.ceil(width * 1.5));
  const air = kind === 'AIR_HOLD' || kind === 'AIR_SLIDE';
  const h = air && straight ? 1 : Math.min(MAX_RASTER_HEIGHT, Math.ceil(height * 1.5));
  return { ribbon, texture, guide, left, width, height, w, h };
}

function bakeStrip(plan: StripPlan, h: number): RibbonStamp | undefined {
  const { ribbon, texture, guide, left, width, height, w } = plan;
  const { points, kind, textureV } = ribbon;
  const first = points[0].resTick;
  const last = points[points.length - 1].resTick;
  const surface = createSurface(w, h);
  const ctx = surface?.getContext('2d') as OverviewContext | null;
  if (!surface || !ctx) return undefined;
  const raster = ctx.createImageData(w, h);
  const air = kind === 'AIR_SLIDE' || kind === 'AIR_HOLD';
  const greenRoof = air && !guide && ribbon.color !== 'PNK';
  const origin = points[0].lane + points[0].width / 2;
  const dx = width / w;
  let i = points.length - 2;
  for (let y = 0; y < h; y++) {
    const t = (y + 0.5) / h;
    const tick = last - t * (last - first);
    while (i > 0 && points[i].resTick > tick) i--;
    const a = points[i];
    const b = points[i + 1];
    const f = (tick - a.resTick) / (b.resTick - a.resTick);
    if (!Number.isFinite(f)) continue;
    const lane = a.lane + (b.lane - a.lane) * f;
    const lanes = a.width + (b.width - a.width) * f;
    const center = (lane + lanes / 2) * LANE_WIDTH;
    const span = guide ? GUIDE_WIDTH : ribbonWidth(kind, lanes) * LANE_WIDTH;
    if (!(span > 0)) continue;
    const start = center - span / 2;
    const end = center + span / 2;
    const row = y * w;
    const v = air ? 0.5 : textureV ? textureV[i * 2] + (textureV[i * 2 + 1] - textureV[i * 2]) * f : t;
    const texRow = Math.floor(Math.max(0.01, Math.min(0.99, v)) * texture.height) * texture.width;
    const x0 = Math.max(0, Math.floor((start - left) / dx));
    const x1 = Math.min(w, Math.ceil((end - left) / dx));
    for (let x = x0; x < x1; x++) {
      const xLeft = left + x * dx;
      const coverage = Math.min(xLeft + dx, end) - Math.max(xLeft, start);
      if (coverage <= 0) continue;
      let u = (xLeft + dx / 2 - start) / span;
      if (!guide && air) {
        u = kind === 'AIR_SLIDE' ? 0.5 + (lane + lanes * u - origin) * 1.3 : 0.07 + (u - 0.5) * lanes * 0.655;
        u -= Math.floor(u);
      }
      const src = (texRow + Math.floor(Math.min(0.999, Math.max(0, u)) * texture.width)) * 4;
      const dst = (row + x) * 4;
      // The roof's yellow stripe reads brown when flattened onto the overview deck.
      const red = texture.data[src];
      raster.data[dst] = greenRoof ? red * 0.35 : red;
      raster.data[dst + 1] = texture.data[src + 1] - (greenRoof ? red * 0.16 : 0);
      raster.data[dst + 2] = texture.data[src + 2];
      raster.data[dst + 3] = texture.data[src + 3] * coverage / dx;
    }
  }
  ctx.putImageData(raster, 0, 0);
  return { surface, left, width, height };
}

function bakeUpright(texture: ImageData): CanvasSurface | undefined {
  const surface = createSurface(12, 32);
  const ctx = surface?.getContext('2d') as OverviewContext | null;
  if (!surface || !ctx) return undefined;
  const { width, height } = surface;
  const raster = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const f = (y + 0.5) / height;
    const row = Math.floor((0.2 + 0.8 * f) * texture.height) * texture.width;
    for (let x = 0; x < width; x++) {
      const from = (row + Math.floor((x + 0.5) * texture.width / width)) * 4;
      const to = (y * width + x) * 4;
      raster.data[to] = texture.data[from];
      raster.data[to + 1] = texture.data[from + 1];
      raster.data[to + 2] = texture.data[from + 2];
      raster.data[to + 3] = texture.data[from + 3] * Math.min(1, 0.3 + (1 - f) * 3.5);
    }
  }
  ctx.putImageData(raster, 0, 0);
  return surface;
}

export class OverviewRibbonSkin {
  private readonly textures = new Map<string, ImageData | null>();
  private readonly art = new Map<OverviewRibbon, RibbonArt>();
  private readonly uprights = new Map<ImageData, CanvasSurface | undefined>();
  private hold: CanvasSurface | undefined;

  missing(pack: GameAssetPack, ribbons: readonly OverviewRibbon[]): RibbonLayerEntry[] {
    if (!pack.ribbons?.layers) return [];
    const used = new Set<string>();
    for (const ribbon of ribbons) {
      used.add(bodyName(ribbon));
      used.add(guideName(ribbon));
    }
    return pack.ribbons.layers.filter(({ name }) => used.has(name) && !this.textures.has(name));
  }

  accept(layer: RibbonLayerEntry, source: CanvasSurface | null): void {
    const width = source && (layer.tiled ? Math.min(layer.origWidth, source.width) : source.width);
    const height = source && (layer.tiled ? Math.min(layer.origHeight, source.height) : source.height);
    const texture = source && width && height ? readTexture(source, width, height) : null;
    if (texture && (layer.name === 'hold_joint' || layer.name === 'slide_joint')) {
      // Bake the texture alpha into the deck colour so overlapping bodies stay within the same palette.
      matteGroundTexture(texture, layer.name === 'hold_joint' ? 0.56 : 0.60);
    }
    this.textures.set(layer.name, texture);
  }

  get hasGroundArt(): boolean {
    return !!(this.hold || this.textures.get('slide_joint') || this.textures.get('slide_line'));
  }

  prepare(ribbons: readonly OverviewRibbon[]): void {
    this.clearArt();
    if (!this.textures.size) return;
    const work: { ribbon: OverviewRibbon; body?: StripPlan; guide?: StripPlan; upright?: CanvasSurface }[] = [];
    let basePixels = 0;
    let extraPixels = 0;
    const hold = this.textures.get('hold_joint');
    if (hold) {
      const surface = createSurface(hold.width, hold.height);
      const ctx = surface?.getContext('2d') as OverviewContext | null;
      if (surface && ctx) {
        ctx.putImageData(hold, 0, 0);
        this.hold = surface;
      }
    }
    for (const ribbon of ribbons) {
      const bodyTexture = this.textures.get(bodyName(ribbon));
      const guideTexture = this.textures.get(guideName(ribbon));
      if (!bodyTexture && !guideTexture) continue;
      const body = bodyTexture && ribbon.kind !== 'HOLD' ? planStrip(ribbon, bodyTexture, false) : undefined;
      const guide = guideTexture ? planStrip(ribbon, guideTexture, true) : undefined;
      for (const plan of [body, guide]) {
        if (!plan) continue;
        basePixels += plan.w;
        extraPixels += plan.w * (plan.h - 1);
      }
      let upright: CanvasSurface | undefined;
      if (guideTexture && ribbon.arrow) {
        if (!this.uprights.has(guideTexture)) this.uprights.set(guideTexture, bakeUpright(guideTexture));
        upright = this.uprights.get(guideTexture);
      }
      work.push({ ribbon, body, guide, upright });
    }
    // Share the pixel budget across the chart so late ribbons keep their textures too.
    let remaining = PIXEL_BUDGET;
    if (this.hold) remaining -= this.hold.width * this.hold.height;
    for (const surface of this.uprights.values()) if (surface) remaining -= surface.width * surface.height;
    const scale = extraPixels ? Math.max(0, Math.min(1, (remaining - basePixels) / extraPixels)) : 1;
    const bake = (plan: StripPlan | undefined) => {
      if (!plan || plan.w > remaining) return undefined;
      const height = 1 + Math.floor((plan.h - 1) * scale);
      remaining -= plan.w * height;
      return bakeStrip(plan, height);
    };
    for (const { ribbon, body, guide, upright } of work) {
      const head = ribbon.points[0];
      const tail = ribbon.points[ribbon.points.length - 1];
      const hold = ribbon.kind === 'HOLD' && this.hold && tail.resTick > head.resTick ? {
        surface: this.hold, left: head.lane * LANE_WIDTH, width: head.width * LANE_WIDTH,
        height: (tail.resTick - head.resTick) * TICK_HEIGHT,
      } : undefined;
      this.art.set(ribbon, { body: hold ?? bake(body), guide: bake(guide), upright, hideGuide: !!ribbon.hideGuide });
    }
  }

  get(ribbon: OverviewRibbon): RibbonArt | undefined {
    return this.art.get(ribbon);
  }

  clear(): void {
    this.clearArt();
    this.textures.clear();
  }

  private clearArt(): void {
    for (const { body, guide } of this.art.values()) {
      if (body && body.surface !== this.hold) body.surface.width = body.surface.height = 1;
      if (guide) guide.surface.width = guide.surface.height = 1;
    }
    for (const surface of this.uprights.values()) if (surface) surface.width = surface.height = 1;
    this.art.clear();
    this.uprights.clear();
    if (this.hold) this.hold.width = this.hold.height = 1;
    this.hold = undefined;
  }
}
