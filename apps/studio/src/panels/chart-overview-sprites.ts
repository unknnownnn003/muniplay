import { AIR_COLOR_PALETTE } from '@muniplay/core';
import { copyCanvasImage, createSurface, getNoteAtlasRect, isSwappedAirColor, type CanvasSurface, type GameAssetPack, type NoteAtlasRect } from '@muniplay/renderer';
import {
  LANE_WIDTH, nominalMarkHeight, type MarkKind, type OverviewMark, type OverviewRibbon,
} from './chart-overview-model.js';

export { LANE_WIDTH };
export const SPRITE_PIXEL_RATIO = 2;
export const MAX_OVERVIEW_SPRITES = 384;

export const NOTE_COLORS: Record<MarkKind, string> = {
  TAP: '#ff5a5f', EXTAP: '#ffd21f', FLICK: '#8ecbff', HOLD: '#ff9f1c', SLIDE: '#3b7bff',
  AIR: '#3fe03a', AIR_HOLD: '#ff01b4', AIR_SLIDE: '#ff01b4', AIR_CRUSH: '#6fcae6', MINE: '#bf9aee',
};

const AIR_TAIL_COLOR = '#25c26b';

export const airRibbonColor = (color: string | undefined) => color === 'PNK' ? '#e14ebd' : '#8fe01c';
export const airLineColor = (color: string | undefined) => color === 'PNK' ? '#dd4eba' : '#6dff0b';

const CRUSH_COLORS = Object.fromEntries(Object.entries(AIR_COLOR_PALETTE).map(([token, hex]) =>
  [token, `#${hex.toString(16).padStart(6, '0')}`]));
CRUSH_COLORS.NON = CRUSH_COLORS.DEF;

export function crushColor(token: string | undefined): string {
  return CRUSH_COLORS[token ?? 'DEF'] ?? CRUSH_COLORS.DEF;
}

function arrowDown(mark: OverviewMark): boolean {
  const dir = mark.direction;
  return dir === 'ADW' || dir === 'ADL' || dir === 'ADR';
}

function arrowTilt(mark: OverviewMark): number {
  if (mark.direction === 'AUL' || mark.direction === 'ADL') return -1;
  if (mark.direction === 'AUR' || mark.direction === 'ADR') return 1;
  return 0;
}

const CHEVRON_RISE = 0.44;
const CHEVRON_THICKNESS = 1 - CHEVRON_RISE;
const arrowLean = (mark: OverviewMark) => arrowTilt(mark) * 0.24;

export function arrowContains(mark: OverviewMark, across: number, deltaY: number, height: number): boolean {
  const rise = 0.5 + (arrowDown(mark) ? deltaY : -deltaY) / height;
  if (rise < 0 || rise > 1) return false;
  const lean = arrowLean(mark);
  const u = (across - Math.abs(lean) / 2 - lean * (rise - 0.5)) / (1 - Math.abs(lean));
  if (u < 0 || u > 1) return false;
  const bottom = (1 - 2 * Math.abs(u - 0.5)) * CHEVRON_RISE;
  return rise >= bottom && rise <= bottom + CHEVRON_THICKNESS;
}

export function markColor(mark: OverviewMark): string {
  if (mark.airTail) return AIR_TAIL_COLOR;
  if (mark.kind === 'AIR_CRUSH') return crushColor(mark.color);
  if (mark.style === 'arrow') {
    const down = arrowDown(mark);
    return down !== isSwappedAirColor(mark.color, down) ? '#ff74dc' : NOTE_COLORS.AIR;
  }
  if (mark.style === 'checkpoint' && (mark.kind === 'AIR_HOLD' || mark.kind === 'AIR_SLIDE')) {
    return airLineColor(mark.color);
  }
  return NOTE_COLORS[mark.kind];
}

export function overviewSpriteFamily(mark: OverviewMark): string | null {
  if (mark.style === 'checkpoint' || mark.style === 'arrow') return null;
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

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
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

export function arrowPath(ctx: Context, mark: OverviewMark, x: number, y: number, width: number, height: number): void {
  const down = arrowDown(mark);
  const base = down ? y : y + height;
  const h = down ? height : -height;
  const lean = arrowLean(mark) * width;
  const left = x + Math.abs(lean) / 2;
  const w = width - Math.abs(lean);
  ctx.moveTo(left - lean / 2, base);
  ctx.lineTo(left + w / 2 + lean * (CHEVRON_RISE - 0.5), base + h * CHEVRON_RISE);
  ctx.lineTo(left + w - lean / 2, base);
  ctx.lineTo(left + w + lean * (CHEVRON_THICKNESS - 0.5), base + h * CHEVRON_THICKNESS);
  ctx.lineTo(left + w / 2 + lean / 2, base + h);
  ctx.lineTo(left + lean * (CHEVRON_THICKNESS - 0.5), base + h * CHEVRON_THICKNESS);
  ctx.closePath();
}

const MAX_PRESCALED_HEIGHT = 14;
const HEIGHTS_PER_FRAME = 12;
const HEIGHT_BUDGET_MS = 5;

export interface OverviewSprite {
  readonly surface: CanvasSurface;
  readonly height: number;
  readonly ctx: Context;
  readyHeights: number;
  pendingHeights: number;
}

export function spriteSourceTop(sprite: OverviewSprite, height: number): number {
  // Reserve space so later frames can fill exact heights without creating canvases.
  return height === sprite.height ? 0 : sprite.height + (height - 1) * height / 2;
}

function paintSprite(ctx: Context, mark: OverviewMark, source: CanvasSurface, rect: SpriteRect, w: number, h: number): void {
  drawSlicedNote(ctx, source, rect, w, h);
  if (mark.kind === 'AIR_CRUSH') {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = markColor(mark);
    ctx.fillRect(0, 0, w, h);
  }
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
  paintSprite(ctx, mark, source, rect, w, height);
  ctx.restore();
  return { surface, ctx, height, readyHeights: 0, pendingHeights: 0 };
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
  private readonly assetSprites = new WeakMap<GameAssetPack, Map<string, OverviewSprite>>();
  private readonly byMark = new Map<OverviewMark, OverviewSprite>();
  private readonly active: OverviewSprite[] = [];
  private pendingHeightCount = 0;
  private holdProfile: CanvasSurface | null = null;
  private slideProfile: CanvasSurface | null = null;

  constructor(private readonly limit = MAX_OVERVIEW_SPRITES) {}

  get hasNotes(): boolean {
    return this.byMark.size > 0;
  }

  prepare(marks: readonly OverviewMark[], pack: GameAssetPack, atlas: CanvasSurface | null): boolean {
    this.clearNotes();
    let official = this.assetSprites.get(pack);
    if (!official) this.assetSprites.set(pack, official = new Map());
    const sources = new Map<string, ReturnType<typeof copySpriteSource>>();
    const used = new Map<string, OverviewSprite | null>();
    let missing = false;
    for (const mark of marks) {
      const family = overviewSpriteFamily(mark);
      if (!family) continue;
      const lanes = Math.max(1, Math.min(16, Math.round(mark.width)));
      const variant = mark.kind === 'AIR_CRUSH' ? markColor(mark) : '';
      const key = `${family}/${lanes}/${variant}`;
      let sprite = used.get(key);
      if (sprite === undefined && used.size < this.limit) {
        sprite = official.get(key) ?? null;
        if (sprite) {
          official.delete(key);
          official.set(key, sprite);
        } else {
          const rect = getNoteAtlasRect(pack, family, lanes);
          if (atlas && rect) {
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
          } else if (rect) {
            missing = true;
          }
        }
        used.set(key, sprite);
        if (sprite) this.active.push(sprite);
      }
      if (sprite) this.byMark.set(mark, sprite);
    }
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
    return this.byMark.get(mark);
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
  }

  ribbonProfile(kind: MarkKind): CanvasSurface | null {
    return kind === 'HOLD' ? this.holdProfile : kind === 'SLIDE' ? this.slideProfile : null;
  }

  prepareRibbons(ribbons: readonly OverviewRibbon[]): void {
    this.clearRibbons();
    if (ribbons.some((ribbon) => ribbon.kind === 'HOLD')) this.holdProfile = bakeRibbonProfile('HOLD');
    if (ribbons.some((ribbon) => ribbon.kind === 'SLIDE')) this.slideProfile = bakeRibbonProfile('SLIDE');
  }

  clear(): void {
    this.clearNotes();
    this.clearRibbons();
  }

  private clearRibbons(): void {
    if (this.holdProfile) this.holdProfile.width = this.holdProfile.height = 1;
    if (this.slideProfile) this.slideProfile.width = this.slideProfile.height = 1;
    this.holdProfile = this.slideProfile = null;
  }
}
