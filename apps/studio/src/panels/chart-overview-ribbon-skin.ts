import { createSurface, type CanvasSurface, type GameAssetPack, type RibbonLayerEntry } from '@muniplay/renderer';
import { LANE_WIDTH, TICK_HEIGHT, ribbonWidth, type OverviewRibbon } from './chart-overview-model.js';
import { readTexture, type OverviewContext } from './chart-overview-mesh.js';

export const FIELD_INK = '#1b2637';
export const GROUND_RIBBON_OPACITY = 0.8;
const FIELD_RGB = Number.parseInt(FIELD_INK.slice(1), 16);
const PIXEL_BUDGET = 8_000_000;
const MAX_RASTER_HEIGHT = 1536;
const GUIDE_WIDTH = 4.4;
const PAGE_WIDTH = 768;
const PAGE_HEIGHT = MAX_RASTER_HEIGHT + 2;
const ROWS_PER_BATCH = 16;
export const RIBBON_BAKE_MS = 5;

export interface RibbonStamp {
  readonly surface: CanvasSurface;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly sourceX?: number;
  readonly sourceY?: number;
  readonly sourceWidth?: number;
  readonly sourceHeight?: number;
  readonly shear?: number;
}

interface RibbonArt {
  body?: RibbonStamp;
  guide?: RibbonStamp;
  upright?: CanvasSurface;
  hideGuide: boolean;
  bodyJob?: BakeJob;
  guideJob?: BakeJob;
}

interface StripPlan {
  readonly ribbon: OverviewRibbon;
  readonly guide: boolean;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly w: number;
  readonly h: number;
  readonly staticAir: boolean;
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

interface BakePage {
  width: number;
  height: number;
  readonly shelves: { y: number; height: number; used: number }[];
  surface?: CanvasSurface;
  ctx?: OverviewContext;
}

interface BakeJob {
  readonly plan: StripPlan;
  readonly targets: { art: RibbonArt; plan: StripPlan }[];
  h: number;
  x: number;
  y: number;
  page?: BakePage;
  texture?: ImageData;
  row: number;
  segment: number;
  priority: number;
  done: boolean;
}

function canDrawAffine({ ribbon, guide }: StripPlan): boolean {
  if (ribbon.points.length !== 2) return false;
  if (guide) return true;
  return ribbon.kind === 'SLIDE' && ribbon.points[0].width === ribbon.points[1].width;
}

function affineStamp(plan: StripPlan, surface: CanvasSurface): RibbonStamp {
  const { ribbon, guide, height } = plan;
  const [head, tail] = ribbon.points;
  const center = tail.lane + tail.width / 2;
  const width = guide ? GUIDE_WIDTH : tail.width * LANE_WIDTH;
  const ground = ribbon.kind === 'SLIDE';
  const edge = Math.floor(surface.height * 0.01);
  return { surface, width, height, left: center * LANE_WIDTH - width / 2,
    shear: (head.lane + head.width / 2 - center) * LANE_WIDTH,
    sourceX: 0, sourceY: ground ? edge : surface.height >> 1, sourceWidth: surface.width,
    sourceHeight: ground ? surface.height - 2 * edge : 1 };
}

function copyTexture(texture: ImageData, reverse = false): CanvasSurface | undefined {
  const { width, height, data } = texture;
  const surface = createSurface(width, height);
  const ctx = surface?.getContext('2d') as OverviewContext | null;
  if (!surface || !ctx) return undefined;
  if (reverse) {
    const flipped = ctx.createImageData(width, height);
    const stride = width * 4;
    for (let y = 0; y < height; y++) {
      flipped.data.set(data.subarray(y * stride, (y + 1) * stride), (height - y - 1) * stride);
    }
    ctx.putImageData(flipped, 0, 0);
  } else ctx.putImageData(texture, 0, 0);
  return surface;
}

function planStrip(ribbon: OverviewRibbon, guide: boolean): StripPlan | undefined {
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
  const w = Math.min(PAGE_WIDTH - 2, Math.max(1, Math.ceil(width * 1.5)));
  const air = kind === 'AIR_HOLD' || kind === 'AIR_SLIDE';
  const staticAir = air && straight;
  const h = staticAir ? 1 : Math.min(MAX_RASTER_HEIGHT, Math.ceil(height * 1.5));
  return { ribbon, guide, left, width, height, w, h, staticAir };
}

function rasterRows(job: BakeJob, raster: ImageData, rows: number): void {
  const { plan, h, texture } = job;
  const { ribbon, guide, left, width, w } = plan;
  if (!texture) return;
  const { points, kind, textureV } = ribbon;
  const first = points[0].resTick;
  const last = points[points.length - 1].resTick;
  const air = kind === 'AIR_SLIDE' || kind === 'AIR_HOLD';
  const greenRoof = air && !guide && ribbon.color !== 'PNK';
  const origin = points[0].lane + points[0].width / 2;
  const dx = width / w;
  let i = job.segment;
  raster.data.fill(0, 0, rows * raster.width * 4);
  for (let y = 0; y < rows; y++) {
    const sourceY = Math.max(0, Math.min(h - 1, job.row + y - 1));
    const t = (sourceY + 0.5) / h;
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
    const row = y * raster.width;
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
      const dst = (row + x + 1) * 4;
      // The roof's yellow stripe reads brown when flattened onto the overview deck.
      const red = texture.data[src];
      raster.data[dst] = greenRoof ? red * 0.35 : red;
      raster.data[dst + 1] = texture.data[src + 1] - (greenRoof ? red * 0.16 : 0);
      raster.data[dst + 2] = texture.data[src + 2];
      raster.data[dst + 3] = texture.data[src + 3] * coverage / dx;
    }
    // Duplicate the outer texels so smoothing cannot sample a neighbouring stamp.
    const startPixel = row * 4;
    raster.data.copyWithin(startPixel, startPixel + 4, startPixel + 8);
    raster.data.copyWithin(startPixel + (w + 1) * 4, startPixel + w * 4, startPixel + (w + 1) * 4);
  }
  job.segment = i;
}

function stripKey(plan: StripPlan, name: string): string {
  const { ribbon, guide, w, h } = plan;
  const { points, kind, textureV } = ribbon;
  const head = points[0];
  if (plan.staticAir) return guide ? name : `${name}/${kind}/${head.width}`;
  const shape = points.map(({ resTick, lane, width }) =>
    guide ? `${resTick - head.resTick},${lane + width / 2 - head.lane - head.width / 2}`
      : `${resTick - head.resTick},${lane - head.lane},${width}`).join(';');
  return `${name}/${kind}/${w}/${h}/${shape}/${textureV?.join(',') ?? ''}`;
}

function reserveStamp(job: BakeJob, pages: BakePage[]): void {
  const width = job.plan.w + 2;
  const height = job.h + 2;
  for (const page of pages) {
    for (const shelf of page.shelves) {
      if (height > shelf.height || shelf.used + width > PAGE_WIDTH) continue;
      job.page = page;
      job.x = shelf.used;
      job.y = shelf.y;
      shelf.used += width;
      page.width = Math.max(page.width, shelf.used);
      return;
    }
  }
  let page = pages.find((entry) => entry.height + height <= PAGE_HEIGHT);
  if (!page) pages.push(page = { width: 0, height: 0, shelves: [] });
  job.page = page;
  job.y = page.height;
  page.shelves.push({ y: page.height, height, used: width });
  page.height += height;
  page.width = Math.max(page.width, width);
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
  private readonly textures = new Map<string, ImageData>();
  private readonly art = new Map<OverviewRibbon, RibbonArt>();
  private readonly upright = new Map<ImageData, CanvasSurface>();
  private ribbons: readonly OverviewRibbon[] = [];
  private readonly pages: BakePage[] = [];
  private readonly byLayer = new Map<string, BakeJob[]>();
  private readonly affine = new Map<string, { art: RibbonArt; plan: StripPlan }[]>();
  private readonly affineSurfaces: CanvasSurface[] = [];
  private readonly pending: BakeJob[] = [];
  private visible: BakeJob[] = [];
  private visibleCount = 0;
  private priority = 0;
  private next = 0;
  private remaining = 0;
  private scratch?: ImageData;
  private hold?: CanvasSurface;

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
    if (!source || this.textures.has(layer.name)) return;
    const width = layer.tiled ? Math.min(layer.origWidth, source.width) : source.width;
    const height = layer.tiled ? Math.min(layer.origHeight, source.height) : source.height;
    const texture = width && height ? readTexture(source, width, height) : null;
    if (!texture) return;
    if (layer.name === 'hold_joint' || layer.name === 'slide_joint') {
      // Bake the texture alpha into the deck colour so overlapping bodies stay within the same palette.
      matteGroundTexture(texture, layer.name === 'hold_joint' ? 0.56 : 0.60);
    }
    this.textures.set(layer.name, texture);
    this.plan();
    this.activate(layer.name, texture);
  }

  get hasGroundArt(): boolean {
    return !!(this.hold || this.textures.get('slide_joint') || this.textures.get('slide_line'));
  }

  prepare(ribbons: readonly OverviewRibbon[]): void {
    if (this.ribbons === ribbons) return;
    this.clearArt();
    this.ribbons = ribbons;
    if (!this.textures.size) return;
    this.plan();
    for (const [name, texture] of this.textures) this.activate(name, texture);
  }

  private plan(): void {
    if (this.art.size || !this.ribbons.length) return;
    const jobs = new Map<string, BakeJob>();
    let basePixels = 0;
    let extraPixels = 0;
    for (const ribbon of this.ribbons) {
      const art: RibbonArt = { hideGuide: false };
      this.art.set(ribbon, art);
      for (const guide of [false, true]) {
        const name = guide ? guideName(ribbon) : bodyName(ribbon);
        if (!name || name === 'hold_joint') continue;
        const plan = planStrip(ribbon, guide);
        if (!plan) continue;
        basePixels += plan.w;
        extraPixels += plan.w * (plan.h - 1);
        if (canDrawAffine(plan)) {
          const target = { art, plan };
          const layer = this.affine.get(name);
          if (layer) layer.push(target);
          else this.affine.set(name, [target]);
          continue;
        }
        const key = stripKey(plan, name);
        let job = jobs.get(key);
        if (!job) {
          job = { plan, targets: [], h: plan.h, x: 0, y: 0, row: 0, segment: ribbon.points.length - 2, priority: -1, done: false };
          jobs.set(key, job);
          const layer = this.byLayer.get(name);
          if (layer) layer.push(job);
          else this.byLayer.set(name, [job]);
        }
        job.targets.push({ art, plan });
        if (guide) art.guideJob = job;
        else art.bodyJob = job;
      }
    }
    const scale = extraPixels ? Math.max(0, Math.min(1, (PIXEL_BUDGET - basePixels) / extraPixels)) : 1;
    const sorted = [...jobs.values()];
    for (const job of sorted) job.h = 1 + Math.floor((job.h - 1) * scale);
    sorted.sort((a, b) => b.h - a.h || b.plan.w - a.plan.w);
    for (const job of sorted) reserveStamp(job, this.pages);
    this.visible = new Array<BakeJob>(sorted.length);
  }

  private activate(name: string, texture: ImageData): void {
    if (!this.ribbons.length) return;
    const jobs = this.byLayer.get(name);
    if (jobs) {
      for (const job of jobs) {
        job.texture = texture;
        this.pending.push(job);
      }
      this.remaining += jobs.length;
    }
    if (name === 'hold_joint') this.hold = copyTexture(texture);
    const affine = this.affine.get(name);
    if (affine) {
      // The tail is at the top of the overview. Ground Slide textures run head to tail.
      const surface = copyTexture(texture, name === 'slide_joint' || name === 'slide_line');
      if (surface) {
        this.affineSurfaces.push(surface);
        for (const { art, plan } of affine) {
          const stamp = affineStamp(plan, surface);
          if (plan.guide) art.guide = stamp;
          else art.body = stamp;
        }
      }
    }
    for (const ribbon of this.ribbons) {
      const art = this.art.get(ribbon)!;
      if (name === 'hold_joint' && ribbon.kind === 'HOLD' && this.hold) {
        const head = ribbon.points[0];
        const tail = ribbon.points[ribbon.points.length - 1];
        if (tail.resTick > head.resTick) {
          art.body = { surface: this.hold, left: head.lane * LANE_WIDTH, width: head.width * LANE_WIDTH,
            height: (tail.resTick - head.resTick) * TICK_HEIGHT };
        }
      }
      if (name === bodyName(ribbon) && ribbon.hideGuide) art.hideGuide = true;
      if (ribbon.arrow && name === guideName(ribbon)) {
        let surface = this.upright.get(texture);
        if (!surface) {
          surface = bakeUpright(texture);
          if (surface) this.upright.set(texture, surface);
        }
        art.upright = surface;
      }
    }
  }

  get hasPending(): boolean {
    return this.remaining !== 0;
  }

  beginFrame(): void {
    this.priority++;
    this.visibleCount = 0;
  }

  prioritize(ribbon: OverviewRibbon): void {
    const art = this.art.get(ribbon);
    this.prefer(art?.bodyJob);
    this.prefer(art?.guideJob);
  }

  private prefer(job: BakeJob | undefined): void {
    if (!job?.texture || job.done || job.priority === this.priority) return;
    job.priority = this.priority;
    this.visible[this.visibleCount++] = job;
  }

  bakePending(deadline = performance.now() + RIBBON_BAKE_MS): void {
    let preferred = 0;
    while (this.remaining && performance.now() < deadline) {
      while (preferred < this.visibleCount && this.visible[preferred].done) preferred++;
      while (this.next < this.pending.length && this.pending[this.next].done) this.next++;
      const job = preferred < this.visibleCount ? this.visible[preferred] : this.pending[this.next];
      if (this.bakeBatch(job)) {
        job.done = true;
        this.remaining--;
      }
    }
  }

  private bakeBatch(job: BakeJob): boolean {
    const page = job.page!;
    if (!page.surface) {
      const surface = createSurface(page.width, page.height);
      const ctx = surface?.getContext('2d') as OverviewContext | null;
      if (!surface || !ctx) return true;
      page.surface = surface;
      page.ctx = ctx;
    }
    const ctx = page.ctx!;
    const scratch = this.scratch ??= ctx.createImageData(PAGE_WIDTH, ROWS_PER_BATCH);
    const rows = Math.min(ROWS_PER_BATCH, job.h + 2 - job.row);
    rasterRows(job, scratch, rows);
    ctx.putImageData(scratch, job.x, job.y + job.row, 0, 0, job.plan.w + 2, rows);
    job.row += rows;
    if (job.row < job.h + 2) return false;
    for (const { art, plan } of job.targets) {
      const stamp = {
        surface: page.surface, left: plan.left, width: plan.width, height: plan.height,
        sourceX: job.x + 1, sourceY: job.y + 1, sourceWidth: job.plan.w, sourceHeight: job.h,
      };
      if (plan.guide) art.guide = stamp;
      else art.body = stamp;
    }
    return true;
  }

  get(ribbon: OverviewRibbon): RibbonArt | undefined {
    return this.art.get(ribbon);
  }

  clear(): void {
    this.clearArt();
    this.textures.clear();
    this.ribbons = [];
  }

  private clearArt(): void {
    for (const { surface } of this.pages) {
      if (surface) surface.width = surface.height = 1;
    }
    for (const surface of this.upright.values()) surface.width = surface.height = 1;
    for (const surface of this.affineSurfaces) surface.width = surface.height = 1;
    if (this.hold) this.hold.width = this.hold.height = 1;
    this.hold = undefined;
    this.scratch = undefined;
    this.art.clear();
    this.upright.clear();
    this.byLayer.clear();
    this.affine.clear();
    this.pages.length = this.pending.length = this.visible.length = this.affineSurfaces.length = 0;
    this.next = this.remaining = this.visibleCount = 0;
  }
}
