import { AIR_COLOR_PALETTE } from '@muniplay/core';
import { createSurface, getNoteAtlasRect, isSwappedAirColor, type CanvasSurface, type GameAssetPack, type NoteAtlasRect } from '@muniplay/renderer';
import {
  LANE_WIDTH, TICK_HEIGHT, arrowSpan, nominalMarkHeight, type MarkKind, type OverviewMark, type OverviewRibbon,
} from './chart-overview-model.js';

export { LANE_WIDTH };
export const SPRITE_PIXEL_RATIO = 2;
export const MAX_OVERVIEW_SPRITES = 384;

export const NOTE_COLORS: Record<MarkKind, string> = {
  TAP: '#ff697a', EXTAP: '#ffda60', FLICK: '#5adef3', HOLD: '#f7a34d', SLIDE: '#598ef3',
  AIR: '#8de786', AIR_HOLD: '#81d6a0', AIR_SLIDE: '#ee8ccc', AIR_CRUSH: '#6fcae6', MINE: '#a79ce9',
};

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

const arrowTip = (mark: OverviewMark) => 0.5 + arrowTilt(mark) * 0.29;
const arrowNotch = (mark: OverviewMark) => 0.5 + arrowTilt(mark) * 0.16;

export function arrowContains(mark: OverviewMark, across: number, deltaY: number): boolean {
  const rise = 0.5 + (arrowDown(mark) ? deltaY : -deltaY) / mark.height;
  if (rise < 0 || rise > 1) return false;
  const tip = arrowTip(mark);
  if (across < tip * rise || across > 1 + (tip - 1) * rise) return false;
  if (rise >= 0.33) return true;
  const notch = arrowNotch(mark);
  return across <= notch * rise / 0.33 || across >= 1 + (notch - 1) * rise / 0.33;
}

export function markColor(mark: OverviewMark): string {
  if (mark.kind === 'AIR_CRUSH') return crushColor(mark.color);
  if (mark.style === 'arrow') {
    const down = arrowDown(mark);
    return down !== isSwappedAirColor(mark.color, down) ? NOTE_COLORS.AIR_SLIDE : NOTE_COLORS.AIR;
  }
  return NOTE_COLORS[mark.kind];
}

export function overviewSpriteFamily(mark: OverviewMark): string | null {
  if (mark.style === 'checkpoint') return null;
  if (mark.style === 'arrow') {
    const down = arrowDown(mark);
    const tilted = mark.direction !== undefined && mark.direction !== 'AIR' && mark.direction !== 'ADW';
    const swapped = isSwappedAirColor(mark.color, down);
    if (down) {
      if (tilted) return swapped ? 'ntt_airdwtilt_grn' : 'ntt_airdwtilt';
      return swapped ? 'ntt_airdw_grn' : 'ntt_airdw';
    }
    if (tilted) return swapped ? 'ntt_airuptilt_pnk' : 'ntt_airuptilt';
    return swapped ? 'ntt_airup_pnk' : 'ntt_airup';
  }
  switch (mark.kind) {
    case 'TAP': return 'ntt_tap';
    case 'EXTAP': return 'ntt_extap';
    case 'FLICK': return 'ntt_flick';
    case 'HOLD': return mark.style === 'tail' ? 'ntt_holdend' : 'ntt_hold';
    case 'SLIDE': return mark.style === 'tail' ? 'ntt_slideend' : 'ntt_slide';
    case 'MINE': return 'ntt_dmg';
    case 'AIR_CRUSH': return mark.firstCrush ? 'ntt_airladtop_bar' : 'ntt_airlad_bar';
    default: return mark.style === 'tail' ? 'ntt_ahtap' : 'ntt_ahact';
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

function roundedBar(ctx: Context, width: number, height: number, inset: number): void {
  const right = width - inset;
  const bottom = height - inset;
  const r = Math.min(width * 0.22, height * 0.28);
  ctx.moveTo(inset + r, inset);
  ctx.lineTo(right - r, inset);
  ctx.quadraticCurveTo(right, inset, right, inset + r);
  ctx.lineTo(right, bottom - r);
  ctx.quadraticCurveTo(right, bottom, right - r, bottom);
  ctx.lineTo(inset + r, bottom);
  ctx.quadraticCurveTo(inset, bottom, inset, bottom - r);
  ctx.lineTo(inset, inset + r);
  ctx.quadraticCurveTo(inset, inset, inset + r, inset);
}

function arrowPath(ctx: Context, mark: OverviewMark, width: number, height: number): void {
  const down = arrowDown(mark);
  const base = down ? 0 : height;
  ctx.moveTo(0, base);
  ctx.lineTo(width * arrowTip(mark), height - base);
  ctx.lineTo(width, base);
  ctx.lineTo(width * arrowNotch(mark), base + (down ? 1 : -1) * height * 0.33);
}

function paintFallback(ctx: Context, mark: OverviewMark, width: number, height: number, ratio: number): void {
  const color = markColor(mark);
  const outline = ratio * 0.72;
  const inset = outline / 2;
  ctx.beginPath();
  if (mark.style === 'arrow') arrowPath(ctx, mark, width, height);
  else roundedBar(ctx, width, height, inset);
  ctx.closePath();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  const shine = ctx.createLinearGradient(0, 0, 0, height);
  shine.addColorStop(0, '#ffffffb8');
  shine.addColorStop(0.45, '#ffffff20');
  shine.addColorStop(0.53, '#15142a08');
  shine.addColorStop(1, '#15142ab0');
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, width, height);
  if (mark.style === 'head') {
    const cap = Math.min(height * 0.42, width * 0.3);
    ctx.fillStyle = '#fffdf1db';
    ctx.fillRect(cap, height * 0.45, width - 2 * cap, height * 0.11);
  }
  ctx.restore();
  ctx.strokeStyle = '#edf8ffe0';
  ctx.lineWidth = outline;
  ctx.stroke();
}

function bakeSprite(mark: OverviewMark, width: number, ratio: number, atlas: CanvasSurface | null, rect: SpriteRect | null): CanvasSurface | null {
  const w = Math.round(width * ratio);
  const h = Math.round(nominalMarkHeight(mark.kind, mark.style) * ratio);
  const canvas = createSurface(w, h);
  const ctx = canvas?.getContext('2d') as Context | null;
  if (!canvas || !ctx) return null;
  if (!atlas || !rect) {
    paintFallback(ctx, mark, w, h, ratio);
  } else if (mark.style === 'arrow') {
    ctx.beginPath();
    arrowPath(ctx, mark, w, h);
    ctx.closePath();
    ctx.clip();
    if (arrowDown(mark)) { ctx.translate(0, h); ctx.scale(1, -1); }
    // The upper part of the source contains the coloured face above the fading trail.
    ctx.drawImage(atlas, rect.x, rect.y, rect.w, Math.ceil(rect.h * 0.58), 0, 0, w, h);
  } else {
    drawSlicedNote(ctx, atlas, rect, w, h);
    if (mark.kind === 'AIR_CRUSH') {
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = markColor(mark);
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#eefaffb0';
      ctx.strokeRect(ratio / 2, ratio / 2, w - ratio, h - ratio);
    }
  }
  if (mark.kind === 'FLICK' && mark.direction) {
    const x = w / 2;
    const dx = Math.min(h * 0.18, w * 0.16) * (mark.direction === 'L' ? -1 : 1);
    ctx.fillStyle = '#163755';
    ctx.beginPath();
    ctx.moveTo(x - dx, h * 0.32);
    ctx.lineTo(x + dx, h / 2);
    ctx.lineTo(x - dx, h * 0.68);
    ctx.fill();
  }
  return canvas;
}

function bakeRibbonProfile(color: string): CanvasSurface | null {
  const surface = createSurface(48, 1);
  const ctx = surface?.getContext('2d') as Context | null;
  if (!surface || !ctx) return null;
  const gradient = ctx.createLinearGradient(0, 0, 48, 0);
  gradient.addColorStop(0, color + '24');
  gradient.addColorStop(0.5, color + '72');
  gradient.addColorStop(1, color + '24');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 48, 1);
  return surface;
}

const RIBBON_WIDTH = 16 * LANE_WIDTH;
const RIBBON_PAGE_HEIGHT = 2048;
const RIBBON_PAGES = 4;
const MAX_RIBBON_ROWS = 512;

interface RibbonFill {
  readonly page: CanvasSurface;
  readonly y: number;
  readonly height: number;
}

function bakeRibbonFill(ctx: Context, ribbon: OverviewRibbon, y: number, height: number): void {
  const { points, kind } = ribbon;
  const rgb = parseInt(NOTE_COLORS[kind].slice(1), 16);
  const image = ctx.createImageData(RIBBON_WIDTH, height + 2);
  const first = points[0].resTick;
  const last = points[points.length - 1].resTick;
  let segment = points.length - 2;
  let offset = 0;
  for (let row = -1; row <= height; row++) {
    // Duplicate the boundary rows for filtering between atlas entries.
    const tick = last - (Math.max(0, Math.min(height - 1, row)) + 0.5) * (last - first) / height;
    while (segment > 0 && points[segment].resTick > tick) segment--;
    const a = points[segment];
    const b = points[segment + 1];
    const u = (tick - a.resTick) / (b.resTick - a.resTick);
    const left = (a.lane + (b.lane - a.lane) * u) * LANE_WIDTH;
    const width = (a.width + (b.width - a.width) * u) * LANE_WIDTH;
    for (let x = 0; x < RIBBON_WIDTH; x++) {
      const distance = Math.min(1, Math.abs(2 * (x + 0.5 - left) / width - 1));
      image.data[offset++] = rgb >>> 16;
      image.data[offset++] = (rgb >>> 8) & 255;
      image.data[offset++] = rgb & 255;
      image.data[offset++] = 114 - 78 * distance;
    }
  }
  ctx.putImageData(image, 0, y);
}

export class OverviewSprites {
  private readonly cache = new Map<string, CanvasSurface | null>();
  private readonly byTick: (CanvasSurface | null)[] = [];
  private holdProfile: CanvasSurface | null = null;
  private slideProfile: CanvasSurface | null = null;
  private readonly ribbonPages: CanvasSurface[] = [];
  private readonly ribbonFills = new Map<OverviewRibbon, RibbonFill>();

  constructor(private readonly limit = MAX_OVERVIEW_SPRITES) {}

  prepare(marks: readonly OverviewMark[], pack: GameAssetPack | null, atlas: CanvasSurface | null, ratio = SPRITE_PIXEL_RATIO): void {
    this.clearNotes();
    const source = atlas?.getContext('2d') as Context | null;
    const croppedRects = new Map<NoteAtlasRect, SpriteRect>();
    let hold = false;
    let slide = false;
    for (const mark of marks) {
      hold ||= mark.kind === 'HOLD';
      slide ||= mark.kind === 'SLIDE';
      const family = overviewSpriteFamily(mark);
      if (!family || mark.height <= 0) continue;
      const lanes = Math.max(1, Math.min(16, Math.round(mark.width)));
      const variant = mark.kind === 'AIR_CRUSH' ? markColor(mark) : mark.direction ?? '';
      const key = `${family}/${lanes}/${ratio}/${variant}`;
      let canvas = this.cache.get(key);
      if (canvas === undefined && this.cache.size < this.limit) {
        let crop: SpriteRect | null = null;
        const rect = pack && source ? getNoteAtlasRect(pack, family, lanes) : null;
        if (source && rect) {
          crop = croppedRects.get(rect) ?? cropToInk(source, rect);
          croppedRects.set(rect, crop);
        }
        const width = (mark.style === 'arrow' ? arrowSpan(lanes) : lanes) * LANE_WIDTH;
        canvas = bakeSprite(mark, width, ratio, atlas, crop);
        this.cache.set(key, canvas);
      }
      if (canvas) this.byTick[mark.tickIndex] = canvas;
    }
    if (hold) this.holdProfile = bakeRibbonProfile(NOTE_COLORS.HOLD);
    if (slide) this.slideProfile = bakeRibbonProfile(NOTE_COLORS.SLIDE);
  }

  get(mark: OverviewMark): CanvasSurface | null {
    return this.byTick[mark.tickIndex] ?? null;
  }

  ribbonProfile(kind: MarkKind): CanvasSurface | null {
    return kind === 'HOLD' ? this.holdProfile : kind === 'SLIDE' ? this.slideProfile : null;
  }

  prepareRibbons(ribbons: readonly OverviewRibbon[]): void {
    this.clearRibbons();
    const varying: { ribbon: OverviewRibbon; rows: number }[] = [];
    let totalRows = 0;
    for (const ribbon of ribbons) {
      const { kind, points } = ribbon;
      if ((kind !== 'HOLD' && kind !== 'SLIDE') || points.length < 2) continue;
      const first = points[0];
      if (!points.some((p) => p.lane !== first.lane || p.width !== first.width)) continue;
      const ticks = points[points.length - 1].resTick - first.resTick;
      if (ticks <= 0) continue;
      const rows = Math.min(MAX_RIBBON_ROWS, Math.ceil(ticks * TICK_HEIGHT));
      varying.push({ ribbon, rows });
      totalRows += rows + 2;
    }
    const ratio = Math.min(1, RIBBON_PAGES * (RIBBON_PAGE_HEIGHT - MAX_RIBBON_ROWS) / totalRows);
    let page: CanvasSurface | null = null;
    let ctx: Context | null = null;
    let y = 0;
    for (const { ribbon, rows } of varying) {
      const height = Math.max(1, Math.floor(rows * ratio));
      if (!page || !ctx || y + height + 2 > RIBBON_PAGE_HEIGHT) {
        if (this.ribbonPages.length === RIBBON_PAGES) break;
        page = createSurface(RIBBON_WIDTH, RIBBON_PAGE_HEIGHT);
        ctx = page?.getContext('2d') as Context | null;
        if (!page || !ctx) break;
        this.ribbonPages.push(page);
        y = 0;
      }
      bakeRibbonFill(ctx, ribbon, y, height);
      this.ribbonFills.set(ribbon, { page, y: y + 1, height });
      y += height + 2;
    }
  }

  ribbonFill(ribbon: OverviewRibbon): RibbonFill | undefined {
    return this.ribbonFills.get(ribbon);
  }

  clear(): void {
    this.clearNotes();
    this.clearRibbons();
  }

  private clearRibbons(): void {
    for (const page of this.ribbonPages) page.width = page.height = 1;
    this.ribbonPages.length = 0;
    this.ribbonFills.clear();
  }

  private clearNotes(): void {
    for (const canvas of this.cache.values()) {
      if (canvas) canvas.width = canvas.height = 1;
    }
    this.cache.clear();
    this.byTick.length = 0;
    if (this.holdProfile) this.holdProfile.width = this.holdProfile.height = 1;
    if (this.slideProfile) this.slideProfile.width = this.slideProfile.height = 1;
    this.holdProfile = this.slideProfile = null;
  }
}
