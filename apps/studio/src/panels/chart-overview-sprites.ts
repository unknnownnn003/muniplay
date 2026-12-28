import { copyCanvasImage, createSurface, getNoteAtlasRect, isSwappedAirColor, type CanvasSurface, type GameAssetPack, type NoteAtlasRect } from '@muniplay/renderer';
import {
  AIR_ARROW_HEIGHT, AIR_CHEVRON_RISE as CHEVRON_RISE, AIR_CHEVRON_THICKNESS as CHEVRON_THICKNESS,
  ARROW_TILT_X, ARROW_TILT_Y, CRUSH_FRAME, LANE_WIDTH, arcadeArrowBodySpan,
  arrowDown, arrowMirrored, arrowTilted, isAirAction, nominalMarkHeight,
  type MarkKind, type OverviewMark, type OverviewRibbon,
} from './chart-overview-model.js';
import { atlasTextureReader, meshParts, projectArrow, type OverviewContext } from './chart-overview-mesh.js';
import { OverviewRibbonSkin } from './chart-overview-ribbon-skin.js';

export { LANE_WIDTH };
export const SPRITE_PIXEL_RATIO = 2;
export const MAX_OVERVIEW_SPRITES = 384;

export const NOTE_COLORS: Record<MarkKind, string> = {
  TAP: '#ff5a5f', EXTAP: '#ffd21f', FLICK: '#8ecbff', HOLD: '#ff9f1c', SLIDE: '#3b7bff',
  AIR: '#3fe03a', AIR_HOLD: '#ff01b4', AIR_SLIDE: '#ff01b4', AIR_CRUSH: '#a066ff', MINE: '#bf9aee',
};

const AIR_TAIL_COLOR = '#25c26b';
/** Ends and joints are not pressed, so they stay behind the notes that are. */
const END_COLORS: Partial<Record<MarkKind, string>> = { HOLD: '#bd7416', SLIDE: '#2c5bbd' };

export const airRibbonColor = (color: string | undefined) => color === 'PNK' ? '#e14ebd' : '#8fe01c';
export const airLineColor = (color: string | undefined) => color === 'PNK' ? '#dd4eba' : '#6dff0b';

function nearEdge(x: number, y: number, ax: number, ay: number, bx: number, by: number, radius: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= radius * radius;
}

export function arrowContains(mark: OverviewMark, x: number, v: number, width: number, height: number,
  shear: number, stroke: number): boolean {
  const down = arrowDown(mark);
  const rise = down ? v : 1 - v;
  const u = (x - shear * (1 - v)) / width;
  const bottom = (1 - 2 * Math.abs(u - 0.5)) * CHEVRON_RISE;
  if (u >= 0 && u <= 1 && rise >= bottom && rise <= bottom + CHEVRON_THICKNESS) return true;
  if (!stroke) return false;
  const base = down ? shear : 0;
  const lean = down ? -shear : shear;
  const y = rise * height;
  const notch = base + width / 2 + lean * CHEVRON_RISE;
  const shoulder = base + lean * CHEVRON_THICKNESS;
  const tip = base + width / 2 + lean;
  const notchY = height * CHEVRON_RISE;
  const shoulderY = height * CHEVRON_THICKNESS;
  return nearEdge(x, y, base, 0, notch, notchY, stroke) ||
    nearEdge(x, y, notch, notchY, base + width, 0, stroke) ||
    nearEdge(x, y, base + width, 0, shoulder + width, shoulderY, stroke) ||
    nearEdge(x, y, shoulder + width, shoulderY, tip, height, stroke) ||
    nearEdge(x, y, tip, height, shoulder, shoulderY, stroke) ||
    nearEdge(x, y, shoulder, shoulderY, base, 0, stroke);
}

export function markColor(mark: OverviewMark): string {
  if (mark.airTail) return AIR_TAIL_COLOR;
  if (mark.style === 'arrow') {
    const down = arrowDown(mark);
    return down !== isSwappedAirColor(mark.color, down) ? '#ff74dc' : NOTE_COLORS.AIR;
  }
  if (mark.style === 'checkpoint' && (mark.kind === 'AIR_HOLD' || mark.kind === 'AIR_SLIDE')) {
    return airLineColor(mark.color);
  }
  return (mark.style === 'tail' && END_COLORS[mark.kind]) || NOTE_COLORS[mark.kind];
}

export function overviewSpriteFamily(mark: OverviewMark): string | null {
  if (mark.style === 'checkpoint') return null;
  if (mark.style === 'arrow') {
    const down = arrowDown(mark);
    const tilt = arrowTilted(mark);
    if (isSwappedAirColor(mark.color, down)) {
      return down ? tilt ? 'ntt_airdwtilt_grn' : 'ntt_airdw_grn' : tilt ? 'ntt_airuptilt_pnk' : 'ntt_airup_pnk';
    }
    return down ? tilt ? 'ntt_airdwtilt' : 'ntt_airdw' : tilt ? 'ntt_airuptilt' : 'ntt_airup';
  }
  if (mark.airTail) return 'ntt_ahtapend';
  switch (mark.kind) {
    case 'TAP': return 'ntt_tap';
    case 'EXTAP': return 'ntt_extap';
    case 'FLICK': return 'ntt_flick';
    case 'HOLD': return mark.style === 'tail' ? 'ntt_holdend' : 'ntt_hold';
    case 'SLIDE': return mark.style === 'tail' ? 'ntt_slideend' : 'ntt_slide';
    case 'MINE': return 'ntt_dmg';
    case 'AIR_CRUSH': return mark.firstCrush ? 'ntt_airladtop_bar' : 'ntt_airlad_bar';
    default: return 'ntt_ahact';
  }
}

type Context = OverviewContext;
type SpriteRect = Pick<NoteAtlasRect, 'x' | 'y' | 'w' | 'h'>;

function cropToInk(ctx: Context, rect: SpriteRect): SpriteRect {
  const { x, y, w, h } = rect;
  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(x, y, w, h).data;
  } catch {
    return rect;
  }
  let left = w;
  let right = -1;
  let top = h;
  let bottom = -1;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      if (pixels[(row * w + col) * 4 + 3] < 18) continue;
      left = Math.min(left, col);
      right = Math.max(right, col);
      top = Math.min(top, row);
      bottom = row;
    }
  }
  return right < left ? rect : { x: x + left, y: y + top, w: right - left + 1, h: bottom - top + 1 };
}

export function drawSlicedNote(ctx: Context, atlas: CanvasSurface, rect: SpriteRect, width: number, height: number): void {
  const { x, y, w, h } = rect;
  const sourceCap = Math.min(Math.floor(w / 3), Math.round(h * 0.28));
  const cap = Math.min(Math.floor(width / 3), Math.round(sourceCap * height / h));
  if (cap <= 0) {
    ctx.drawImage(atlas, x, y, w, h, 0, 0, width, height);
    return;
  }
  ctx.drawImage(atlas, x, y, sourceCap, h, 0, 0, cap, height);
  ctx.drawImage(atlas, x + sourceCap, y, w - 2 * sourceCap, h, cap, 0, width - 2 * cap, height);
  ctx.drawImage(atlas, x + w - sourceCap, y, sourceCap, h, width - cap, 0, cap, height);
}

export function arrowPath(ctx: Context, mark: OverviewMark, x: number, y: number, width: number, height: number,
  shear: number): void {
  const down = arrowDown(mark);
  const h = down ? height : -height;
  const base = down ? y : y + height;
  const left = x + (down ? shear : 0);
  const lean = down ? -shear : shear;
  ctx.moveTo(left, base);
  ctx.lineTo(left + width / 2 + lean * CHEVRON_RISE, base + h * CHEVRON_RISE);
  ctx.lineTo(left + width, base);
  ctx.lineTo(left + width + lean * CHEVRON_THICKNESS, base + h * CHEVRON_THICKNESS);
  ctx.lineTo(left + width / 2 + lean, base + h);
  ctx.lineTo(left + lean * CHEVRON_THICKNESS, base + h * CHEVRON_THICKNESS);
  ctx.closePath();
}

const MAX_PRESCALED_HEIGHT = 14;
const HEIGHTS_PER_FRAME = 12;
const HEIGHT_BUDGET_MS = 5;

export interface OverviewSprite {
  readonly surface: CanvasSurface;
  readonly height: number;
  readonly ctx: Context;
  readonly ink?: ImageData;
  readonly frame?: boolean;
  readonly frameColor?: string;
  readyHeights: number;
  pendingHeights: number;
}

export function spriteSourceTop(sprite: OverviewSprite, height: number): number {
  // Reserve space so later frames can fill exact heights without creating canvases.
  return height === sprite.height ? 0 : sprite.height + (height - 1) * height / 2;
}

function airActionFrameColor(source: CanvasSurface, rect: SpriteRect): string | undefined {
  const ctx = source.getContext('2d') as Context | null;
  // Sample the magenta core below the textured highlight.
  try {
    const ink = ctx?.getImageData(rect.x + Math.floor(rect.w / 2), rect.y + Math.floor(rect.h * 0.56), 1, 1).data;
    return ink && ink[3] >= 192 ? `rgb(${ink[0]}, ${ink[1]}, ${ink[2]})` : undefined;
  } catch { return undefined; }
}

function bakeSprite(mark: OverviewMark, width: number, source: CanvasSurface, rect: SpriteRect): OverviewSprite | null {
  const w = Math.round(width * SPRITE_PIXEL_RATIO);
  const height = Math.round(nominalMarkHeight(mark.kind, mark.style, 'official') * SPRITE_PIXEL_RATIO);
  const limit = Math.min(height - 1, MAX_PRESCALED_HEIGHT);
  const surface = createSurface(w, height + limit * (limit + 1) / 2);
  const ctx = surface?.getContext('2d') as Context | null;
  if (!surface || !ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  drawSlicedNote(ctx, source, rect, w, height);
  ctx.restore();
  const frameColor = isAirAction(mark) ? airActionFrameColor(source, rect) : undefined;
  let ink: ImageData | undefined;
  if (mark.kind === 'MINE') {
    try { ink = ctx.getImageData(0, 0, w, height); } catch { /* Texture can still be drawn. */ }
  }
  return { surface, ctx, height, frameColor, ink, readyHeights: 0, pendingHeights: 0 };
}

function bakeArrow(mark: OverviewMark, lanes: number, parts: NonNullable<ReturnType<typeof meshParts>>,
  read: ReturnType<typeof atlasTextureReader>): OverviewSprite | null {
  const height = AIR_ARROW_HEIGHT * SPRITE_PIXEL_RATIO;
  const w = Math.max(1, Math.round(arcadeArrowBodySpan(lanes) * LANE_WIDTH * SPRITE_PIXEL_RATIO));
  const limit = MAX_PRESCALED_HEIGHT;
  const surface = createSurface(w, height + limit * (limit + 1) / 2);
  const ctx = surface?.getContext('2d') as Context | null;
  if (!surface || !ctx) return null;
  const shear = arrowTilted(mark) ? ARROW_TILT_X / ARROW_TILT_Y : 0;
  const ink = projectArrow(ctx, parts, read, w, height, arrowMirrored(mark), shear, lanes <= 2, arrowDown(mark));
  if (!ink) {
    surface.width = surface.height = 1;
    return null;
  }
  ctx.putImageData(ink, 0, 0);
  return { surface, ctx, height: ink.height, ink, readyHeights: 0, pendingHeights: 0 };
}

const FRAME_EDGE = CRUSH_FRAME * SPRITE_PIXEL_RATIO;
const FRAME_HEIGHT = 24;

function bakeCrushFrame(source: CanvasSurface, lanes: number): OverviewSprite | undefined {
  const width = lanes * LANE_WIDTH * SPRITE_PIXEL_RATIO;
  const height = FRAME_HEIGHT;
  const surface = createSurface(width, height);
  const ctx = surface?.getContext('2d') as Context | null;
  if (!surface || !ctx) return undefined;
  const sw = source.width;
  const sh = source.height;
  const cap = Math.max(1, Math.floor(Math.min(sw, sh) * 0.16));
  for (let row = 0; row < 3; row++) {
    const sy = row === 0 ? 0 : row === 1 ? cap : sh - cap;
    const dy = row === 0 ? 0 : row === 1 ? FRAME_EDGE : height - FRAME_EDGE;
    for (let col = 0; col < 3; col++) {
      if (row === 1 && col === 1) continue;
      const sx = col === 0 ? 0 : col === 1 ? cap : sw - cap;
      const dx = col === 0 ? 0 : col === 1 ? FRAME_EDGE : width - FRAME_EDGE;
      ctx.drawImage(source, sx, sy, col === 1 ? sw - 2 * cap : cap, row === 1 ? sh - 2 * cap : cap,
        dx, dy, col === 1 ? width - 2 * FRAME_EDGE : FRAME_EDGE, row === 1 ? height - 2 * FRAME_EDGE : FRAME_EDGE);
    }
  }
  return { surface, ctx, height, frame: true, readyHeights: 0, pendingHeights: 0 };
}

export function spriteContains(sprite: OverviewSprite, u: number, v: number): boolean {
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  if (sprite.frame) return Math.min(u, 1 - u) <= FRAME_EDGE / sprite.surface.width ||
    Math.min(v, 1 - v) <= FRAME_EDGE / FRAME_HEIGHT;
  const ink = sprite.ink;
  if (!ink) return true;
  const x = Math.min(ink.width - 1, Math.floor(u * ink.width));
  const y = Math.min(ink.height - 1, Math.floor(v * ink.height));
  return ink.data[(y * ink.width + x) * 4 + 3] >= 24;
}

function copySpriteSource(atlas: CanvasSurface, { x, y, w, h }: SpriteRect) {
  const surface = copyCanvasImage(atlas, { left: x, top: y, right: x + w, bottom: y + h });
  if (!surface) return null;
  const rect = { x: 0, y: 0, w: surface.width, h: surface.height };
  const ctx = surface.getContext('2d') as Context | null;
  return { surface, rect: ctx ? cropToInk(ctx, rect) : rect };
}

function bakeRibbonProfile(kind: 'HOLD' | 'SLIDE'): CanvasSurface | null {
  const surface = createSurface(2, 128);
  const ctx = surface?.getContext('2d') as Context | null;
  if (!surface || !ctx) return null;
  const slide = kind === 'SLIDE';
  const gradient = ctx.createLinearGradient(0, 0, 0, surface.height);
  gradient.addColorStop(0, slide ? '#8152bc98' : '#d5935198');
  gradient.addColorStop(0.08, slide ? '#409daeb8' : '#d5935198');
  gradient.addColorStop(0.92, slide ? '#409daeb8' : '#ca834b98');
  gradient.addColorStop(1, slide ? '#8152bc98' : '#ca834b98');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, surface.width, surface.height);
  return surface;
}

export class OverviewSprites {
  readonly ribbonSkin = new OverviewRibbonSkin();
  private readonly assetSprites = new WeakMap<GameAssetPack, Map<string, OverviewSprite>>();
  private activeCache: Map<string, OverviewSprite> | undefined;
  private readonly byMark = new Map<OverviewMark, OverviewSprite>();
  private readonly byFrame = new Map<OverviewMark, OverviewSprite>();
  private readonly active: OverviewSprite[] = [];
  private pendingHeightCount = 0;
  private holdProfile: CanvasSurface | null = null;
  private slideProfile: CanvasSurface | null = null;

  constructor(private readonly limit = MAX_OVERVIEW_SPRITES) {}

  get hasNotes(): boolean {
    return this.byMark.size > 0 || this.byFrame.size > 0;
  }

  prepare(marks: readonly OverviewMark[], pack: GameAssetPack, atlas: CanvasSurface | null): boolean {
    this.clearNotes();
    this.usePack(pack);
    let official = this.activeCache;
    if (!official) {
      this.activeCache = official = new Map();
      this.assetSprites.set(pack, official);
    }
    const sources = new Map<string, ReturnType<typeof copySpriteSource>>();
    const read = atlas && atlasTextureReader(atlas);
    let frameSource: CanvasSurface | null | undefined;
    const used = new Map<string, OverviewSprite | null>();
    let missing = false;
    for (const mark of marks) {
      const family = overviewSpriteFamily(mark);
      if (!family) continue;
      const lanes = Math.max(1, Math.min(16, Math.round(mark.width)));
      const arrow = mark.style === 'arrow';
      const key = `${family}/${lanes}${arrowMirrored(mark) ? '/mirror' : ''}`;
      let sprite = used.get(key);
      if (sprite === undefined && used.size < this.limit) {
        sprite = official.get(key) ?? null;
        if (sprite) {
          official.delete(key);
          official.set(key, sprite);
        } else {
          const parts = arrow ? meshParts(pack.notesAtlas, family, lanes) : undefined;
          const rect = arrow ? null : getNoteAtlasRect(pack, family, lanes);
          if (parts && atlas && read) {
            try { sprite = bakeArrow(mark, lanes, parts, read); } catch { sprite = null; }
            if (sprite) official.set(key, sprite);
          } else if (atlas && rect) {
            const rectKey = `${rect.x}/${rect.y}/${rect.w}/${rect.h}`;
            let source = sources.get(rectKey);
            if (source === undefined) {
              source = copySpriteSource(atlas, rect);
              sources.set(rectKey, source);
            }
            if (source) {
              const width = lanes * LANE_WIDTH;
              sprite = bakeSprite(mark, width, source.surface, source.rect);
              if (sprite) official.set(key, sprite);
            }
          } else if (rect || parts) {
            missing = true;
          }
        }
        used.set(key, sprite);
        if (sprite) this.active.push(sprite);
      }
      if (sprite) this.byMark.set(mark, sprite);
      if (mark.kind !== 'AIR_CRUSH') continue;
      const frameKey = `waku/${lanes}`;
      let frame = used.get(frameKey);
      if (frame === undefined && used.size < this.limit) {
        frame = official.get(frameKey) ?? null;
        if (frame) {
          official.delete(frameKey);
          official.set(frameKey, frame);
        } else if (frameSource === undefined) {
          const waku = meshParts(pack.notesAtlas, 'ntt_airlad', lanes)?.find((part) => part.role === 'waku');
          if (waku && !atlas) missing = true;
          if (waku && atlas) {
            const [l, t, r, b] = waku.rect;
            frameSource = copyCanvasImage(atlas, {
              left: Math.round(l * atlas.width), top: Math.round(t * atlas.height),
              right: Math.round(r * atlas.width), bottom: Math.round(b * atlas.height),
            });
          } else frameSource = null;
        }
        if (!frame && frameSource) {
          frame = bakeCrushFrame(frameSource, lanes) ?? null;
          if (frame) official.set(frameKey, frame);
        }
        used.set(frameKey, frame);
      }
      if (frame) this.byFrame.set(mark, frame);
    }
    if (frameSource) frameSource.width = frameSource.height = 1;
    for (const source of sources.values()) {
      if (source) source.surface.width = source.surface.height = 1;
    }
    for (const [key, sprite] of official) {
      if (official.size <= this.limit) break;
      sprite.surface.width = sprite.surface.height = 1;
      official.delete(key);
    }
    return !missing;
  }

  get(mark: OverviewMark): OverviewSprite | undefined {
    return mark.framesNote ? this.byFrame.get(mark) : this.byMark.get(mark);
  }

  airActionFrameColor(mark: OverviewMark): string | undefined {
    return this.byMark.get(mark)?.frameColor;
  }

  sourceHeight(sprite: OverviewSprite, pixels: number, enqueue: boolean): number {
    if (pixels > MAX_PRESCALED_HEIGHT || pixels >= sprite.height) return sprite.height;
    const bit = 1 << pixels;
    if (sprite.readyHeights & bit) return pixels;
    if (enqueue && !(sprite.pendingHeights & bit)) {
      sprite.pendingHeights |= bit;
      this.pendingHeightCount++;
    }
    return sprite.height;
  }

  get hasPendingHeights(): boolean {
    return this.pendingHeightCount > 0;
  }

  bakePendingHeights(): void {
    if (!this.hasPendingHeights) return;
    const deadline = performance.now() + HEIGHT_BUDGET_MS;
    let remaining = HEIGHTS_PER_FRAME;
    for (let i = 0; i < this.active.length; i++) {
      const sprite = this.active[i];
      const { ctx, surface, height } = sprite;
      while (sprite.pendingHeights) {
        const bit = sprite.pendingHeights & -sprite.pendingHeights;
        const pixels = 31 - Math.clz32(bit);
        ctx.drawImage(surface, 0, 0, surface.width, height, 0, spriteSourceTop(sprite, pixels), surface.width, pixels);
        sprite.readyHeights |= bit;
        sprite.pendingHeights ^= bit;
        this.pendingHeightCount--;
        if (--remaining === 0 || performance.now() >= deadline) return;
      }
    }
  }

  clearPendingHeights(): void {
    if (!this.hasPendingHeights) return;
    for (let i = 0; i < this.active.length; i++) this.active[i].pendingHeights = 0;
    this.pendingHeightCount = 0;
  }

  clearNotes(): void {
    this.clearPendingHeights();
    this.active.length = 0;
    this.byMark.clear();
    this.byFrame.clear();
  }

  usePack(pack: GameAssetPack | null): void {
    const cache = pack ? this.assetSprites.get(pack) : undefined;
    if (this.activeCache === cache) return;
    this.clearNotes();
    if (this.activeCache) {
      for (const { surface } of this.activeCache.values()) surface.width = surface.height = 1;
      this.activeCache.clear();
    }
    this.activeCache = cache;
  }

  ribbonProfile(kind: MarkKind): CanvasSurface | null {
    return kind === 'HOLD' ? this.holdProfile : kind === 'SLIDE' ? this.slideProfile : null;
  }

  prepareRibbons(ribbons: readonly OverviewRibbon[]): void {
    this.clearRibbons();
    if (ribbons.some((ribbon) => ribbon.kind === 'HOLD')) this.holdProfile = bakeRibbonProfile('HOLD');
    if (ribbons.some((ribbon) => ribbon.kind === 'SLIDE')) this.slideProfile = bakeRibbonProfile('SLIDE');
    this.ribbonSkin.prepare(ribbons);
  }

  clear(): void {
    this.clearNotes();
    this.activeCache = undefined;
    this.clearRibbons();
    this.ribbonSkin.clear();
  }

  private clearRibbons(): void {
    if (this.holdProfile) this.holdProfile.width = this.holdProfile.height = 1;
    if (this.slideProfile) this.slideProfile.width = this.slideProfile.height = 1;
    this.holdProfile = this.slideProfile = null;
  }
}
