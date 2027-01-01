import type { ChartColumn, ChartLayout } from '@muniplay/core';
import { CHANGE_INK, describeCounts, type ComparisonOverlay } from './compare.js';
import type { OverviewText } from './text.js';
import type { OverviewMetadata } from './host.js';
import {
  COLUMN_WIDTH, GRADE_LABELS, GRADES, INSET, TICK_HEIGHT, TICK_LEGEND_INK, TICK_LEGEND_TOTAL,
  drawOverview, fillTickIcon, gradeFill, overviewGrid, type Layers, type OverviewGrid,
} from './draw.js';
import { MAX_COLUMNS, layoutOverviewColumns, type OverviewColumnSpan } from './columns.js';
import { OVERVIEW_FONT_FAMILY, type OverviewModel } from './model.js';
import type { OverviewSprites } from './sprites.js';
import type { OverviewPalette } from './theme.js';

const TILE = 1024;
const ASPECT = 2.02;
const EXPORT_LABEL_SCALE = 0.50;
const COMPACT_WIDTH = 760;
const headerUnit = (width: number) => Math.max(11, width / 58);

const DIFF_INK = ['#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#f43f5e', '#38bdf8'] as const;
const LIGHT_TICK_INK = '#0b6b82';
const LIGHT_IDLE_INK = '#0e7490';
const LIGHT_CHANGE_INK = { added: '#15803d', removed: '#be123c', changed: '#b45309' } as const;

/** The credit stands below the BPM. In a narrow picture nothing is free there, so it takes a row of its own. */
const CREDIT_ROW = 1.5;
const creditRows = (compact: boolean, credit?: string) => compact && credit ? CREDIT_ROW : 0;
const headerRows = (compact: boolean) => compact ? 11 : 8.1;
const tickLegendRows = (compact: boolean, showTicks: boolean) => showTicks ? (compact ? 2.5 : 1.3) : 0;
const compareRows = (compact: boolean, comparison?: ComparisonOverlay) => comparison ? (compact ? 3 : 1.6) : 0;
export const headerHeight = (width: number, showTicks: boolean, credit?: string, comparison?: ComparisonOverlay) => {
  const compact = width < COMPACT_WIDTH;
  return Math.ceil(headerUnit(width) * (creditRows(compact, credit) + headerRows(compact) +
    tickLegendRows(compact, showTicks) + compareRows(compact, comparison)));
};

export function fitOverviewBitmap(width: number, height: number, preferred: number, maxSide: number, maxPixels: number) {
  const scale = Math.min(preferred, maxSide / width, maxSide / height, Math.sqrt(maxPixels / (width * height)));
  return { scale, width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** Packs whole measures by length, so one long time signature does not make its column tower over the rest. */
function packColumns(measures: ChartLayout['measures'], maxTicks: number): ChartColumn[] {
  const columns: ChartColumn[] = [];
  for (let first = 0; first < measures.length;) {
    const { startTick } = measures[first];
    let end = first + 1;
    while (end < measures.length && measures[end].endTick - startTick <= maxTicks) end++;
    columns.push({ startTick, endTick: measures[end - 1].endTick, firstMeasure: first, endMeasure: end });
    first = end;
  }
  return columns;
}

function isIOSWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /\b(?:iPhone|iPad|iPod)\b/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

export function planOverviewPng(model: Pick<OverviewModel, 'layout' | 'columnLayout' | 'comparison'>, memoryGb: number | undefined,
  coarsePointer: boolean, showTicks = false, credit?: string, includeHeader = true) {
  // Single row from left to right; column measure count adapts so the image forms a wide horizontal rectangle.
  const { measures } = model.layout;
  let columns: OverviewColumnSpan[] = [];
  let grid!: OverviewGrid;
  let best = Infinity;
  const computeHdr = (w: number) => includeHeader ? headerHeight(w, showTicks, credit, model.comparison) : 0;

  // Bars change length with the tempo and meter, so weigh the space left above short columns along with the shape.
  const consider = (next: OverviewColumnSpan[]) => {
    const nextGrid = overviewGrid({ columns: next });
    const { width, height } = nextGrid;
    let filled = 0;
    for (const column of next) filled += (column.contextEnd - column.contextStart) * TICK_HEIGHT;
    const empty = 1 - filled / (next.length * (height - 2 * INSET));
    const cost = Math.abs(Math.log(width / (height + computeHdr(width)) / ASPECT)) + empty;
    if (cost < best - 1e-9) {
      best = cost;
      columns = next;
      grid = nextGrid;
    }
  };
  let budget = Infinity;
  for (const { startTick, endTick } of measures) budget = Math.min(budget, endTick - startTick);
  budget = Math.max(budget, model.layout.endTick / MAX_COLUMNS);
  for (;; budget *= 1.01) {
    const next = packColumns(measures, budget);
    consider(layoutOverviewColumns(next, measures));
    if (next.length === 1) break;
  }
  if (model.columnLayout.adaptive) {
    const maxColumns = Math.min(MAX_COLUMNS, Math.ceil(2 * Math.sqrt(model.layout.endTick * TICK_HEIGHT * ASPECT / COLUMN_WIDTH)));
    for (let count = 1; count <= maxColumns; count++) consider(model.columnLayout.forCount(count));
  }
  const header = computeHdr(grid.width);
  const ios = isIOSWebKit();
  // PNG encoding can hold another full-size copy of the pixels; cap iOS WebKit conservatively below its tab limit.
  const maxPixels = ios
    ? 10_000_000
    : !coarsePointer && memoryGb !== undefined && memoryGb >= 8 ? 32_000_000 : 12_000_000;
  const bitmap = fitOverviewBitmap(grid.width, grid.height + header, 2, 8192, maxPixels);
  return { grid, bitmap, header, columns };
}

function fitTextString(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (width <= 0) return '';
  if (ctx.measureText(text).width <= width) return text;
  const characters = Array.from(text);
  let low = 0;
  let high = characters.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${characters.slice(0, mid).join('')}…`).width <= width) low = mid;
    else high = mid - 1;
  }
  return `${characters.slice(0, low).join('').trimEnd()}…`;
}

function drawFittedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number): void {
  if (width <= 0) return;
  const fitted = fitTextString(ctx, text, width);
  if (fitted) ctx.fillText(fitted, x, y);
}

function drawGradeLegend(ctx: CanvasRenderingContext2D, palette: OverviewPalette, showHeaven: boolean, right: number, y: number, unit: number): void {
  const font = palette.fontFamily || OVERVIEW_FONT_FAMILY;
  ctx.font = `600 ${unit * 0.9}px ${font}`;
  ctx.textAlign = 'right';
  const swatch = unit * 0.65;
  for (let i = 0; i < GRADES.length; i++) {
    const grade = GRADES[i];
    if (grade === 'heaven' && !showHeaven) continue;
    const label = GRADE_LABELS[i];
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(label, right, y);
    const left = right - ctx.measureText(label).width - unit * 0.4 - swatch;
    ctx.fillStyle = gradeFill(grade);
    ctx.fillRect(left, y - swatch / 2, swatch, swatch);
    ctx.strokeStyle = '#8b98ab';
    ctx.lineWidth = unit * 0.05;
    ctx.strokeRect(left, y - swatch / 2, swatch, swatch);
    right = left - unit * 0.85;
  }
}

function drawTickLegend(ctx: CanvasRenderingContext2D, palette: OverviewPalette, copy: OverviewText, left: number, right: number,
  unit: number, compact: boolean): void {
  const font = palette.fontFamily || OVERVIEW_FONT_FAMILY;
  const tickInk = palette.isLight ? LIGHT_TICK_INK : TICK_LEGEND_INK;
  const idleInk = palette.isLight ? LIGHT_IDLE_INK : '#7fe3f5';
  const captionFont = `600 ${unit * 0.9}px ${font}`;
  const size = unit * 0.65;
  const gap = unit * 0.4;
  let y = (headerRows(compact) + 0.35) * unit;
  ctx.textAlign = 'left';
  ctx.fillStyle = tickInk;
  fillTickIcon(ctx, left, y, size, false);
  const captionX = left + size + gap;
  ctx.font = captionFont;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(copy.tickOnce, captionX, y);

  const totalX = compact ? left : captionX + ctx.measureText(copy.tickOnce).width + unit * 1.4;
  if (compact) y += unit * 1.25;
  ctx.fillStyle = tickInk;
  fillTickIcon(ctx, totalX, y, size, true);
  const numberX = totalX + size + unit * 0.27;
  ctx.font = `700 ${unit}px ${font}`;
  ctx.fillText(TICK_LEGEND_TOTAL, numberX, y);
  const textX = numberX + ctx.measureText(TICK_LEGEND_TOTAL).width + gap;
  ctx.font = captionFont;
  ctx.fillStyle = palette.textMuted;
  const idleEstimate = size + gap + ctx.measureText(copy.tickIdle).width + unit * 1.4;
  const maxTotalWidth = compact ? Math.max(1, right - textX) : Math.max(unit, right - textX - idleEstimate);
  ctx.fillText(copy.tickTotalWithEnds, textX, y, maxTotalWidth);

  const idleX = compact ? captionX + ctx.measureText(copy.tickOnce).width + unit * 1.4
    : textX + Math.min(maxTotalWidth, ctx.measureText(copy.tickTotalWithEnds).width) + unit * 1.4;
  if (compact) y -= unit * 1.25;
  if (idleX + size >= right) return;
  const edge = unit * 0.09;
  ctx.fillStyle = '#409dae';
  ctx.globalAlpha = palette.isLight ? 0.16 : 0.2;
  ctx.fillRect(idleX, y - size * 0.6, size, size * 1.2);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = idleInk;
  ctx.lineWidth = edge;
  ctx.beginPath();
  for (const offset of [0, 0.4]) {
    ctx.moveTo(idleX, y + size * (0.4 - offset));
    ctx.lineTo(idleX + size, y - size * (offset + 0.2));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = idleInk;
  ctx.fillRect(idleX, y - size * 0.6, edge, size * 1.2);
  ctx.fillRect(idleX + size - edge, y - size * 0.6, edge, size * 1.2);
  ctx.fillStyle = palette.textMuted;
  const idleText = idleX + size + gap;
  ctx.fillText(copy.tickIdle, idleText, y, Math.max(1, right - idleText));
}

function drawCompareLegend(ctx: CanvasRenderingContext2D, palette: OverviewPalette, comparison: ComparisonOverlay, copy: OverviewText, left: number, right: number,
  y: number, unit: number, compact: boolean): void {
  const font = palette.fontFamily || OVERVIEW_FONT_FAMILY;
  const changeInk = palette.isLight ? LIGHT_CHANGE_INK : CHANGE_INK;
  const { diff, labels } = comparison;
  ctx.textAlign = 'left';
  ctx.font = `600 ${unit * 0.9}px ${font}`;
  ctx.fillStyle = palette.text;
  const cleanLabels = [labels[0] || copy.compareBefore, labels[1] || copy.compareAfter];
  const revisions = cleanLabels.join(' → ');
  const revCap = compact ? right - left : Math.max(unit * 6, (right - left) * 0.46);
  const fittedRevisions = fitTextString(ctx, revisions, revCap);
  if (fittedRevisions) ctx.fillText(fittedRevisions, left, y);
  let x = left;
  if (compact) y += unit * 1.4;
  else x += ctx.measureText(fittedRevisions).width + unit * 1.6;
  const size = unit * 0.7;
  const counts = describeCounts(diff.summary, diff.notes, copy);
  if (!counts.length) {
    ctx.fillStyle = palette.textMuted;
    drawFittedText(ctx, copy.compareNone, x, y, right - x);
    return;
  }
  for (const { tone, text } of counts) {
    if (x >= right - unit * 2) break;
    if (tone) {
      ctx.strokeStyle = changeInk[tone];
      ctx.lineWidth = unit * 0.12;
      ctx.setLineDash(tone === 'removed' ? [unit * 0.22, unit * 0.16] : []);
      ctx.strokeRect(x, y - size / 2, size, size);
      ctx.setLineDash([]);
      x += size + unit * 0.4;
    }
    ctx.fillStyle = palette.textMuted;
    const fitted = fitTextString(ctx, text, right - x);
    if (fitted) ctx.fillText(fitted, x, y);
    x += ctx.measureText(fitted).width + unit * 1.2;
  }
}

function drawJacket(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, size: number): void {
  const { naturalWidth: w, naturalHeight: h } = image;
  if (w <= 0 || h <= 0) return;
  const side = Math.min(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, x, y, size, size);
}

function drawPngHeader(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers,
  meta: OverviewMetadata, copy: OverviewText, width: number, height: number,
  jacket: HTMLImageElement | null, credit?: string): void {
  const { palette } = model;
  const font = palette.fontFamily || OVERVIEW_FONT_FAMILY;
  const validJacket = jacket && jacket.naturalWidth > 0 && jacket.naturalHeight > 0 ? jacket : null;
  const unit = headerUnit(width);
  const compact = width < COMPACT_WIDTH;
  const ultraNarrow = width < 420 && !!validJacket;
  const pad = unit * 1.35;
  const right = width - pad;
  const split = width * (compact ? 0.54 : 0.64);
  const art = validJacket ? unit * (ultraNarrow ? 3.8 : compact ? 5.2 : 6.0) : 0;
  const left = art ? pad + art + unit * 1.2 : pad;
  const metaLeft = ultraNarrow ? pad : left;
  const creditWidth = Math.max(unit * 4, split - metaLeft);
  const statsWidth = Math.max(unit * 4, right - split - unit * 0.9);

  ctx.fillStyle = palette.surface;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = palette.rule;
  ctx.fillRect(pad, height - unit * 0.11, width - 2 * pad, unit * 0.11);
  ctx.textBaseline = 'middle';
  if (validJacket) drawJacket(ctx, validJacket, pad, unit * (ultraNarrow ? 0.9 : compact ? 1.6 : 1.05), art);
  const difficulty = `${meta.difficultyLabel} ${meta.levelDisplay ?? (meta.level || '')}`.trim() || `${copy.difficulty} —`;
  ctx.textAlign = 'left';
  ctx.fillStyle = palette.text;
  ctx.font = `700 ${unit * 2.5}px ${font}`;
  drawFittedText(ctx, meta.title.trim() || '—', left, unit * 2.5, compact ? right - left : split - left);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 ${unit}px ${font}`;
  drawFittedText(ctx, `${copy.artist} · ${meta.artist.trim() || '—'}`, metaLeft, unit * 4.9, creditWidth);
  drawFittedText(ctx, `${copy.designer} · ${meta.designer.trim() || '—'}`, metaLeft, unit * 6.4, creditWidth);

  ctx.textAlign = 'right';
  const diffColor = meta.difficultyLabel ? (DIFF_INK[meta.difficulty] ?? palette.text) : palette.text;
  ctx.font = `700 ${unit * 1.34}px ${font}`;
  const diffY = unit * (compact ? 4.9 : 2.5);
  const fittedDiff = fitTextString(ctx, difficulty, statsWidth);
  if (fittedDiff && meta.difficultyLabel) {
    const diffW = ctx.measureText(fittedDiff).width;
    const barW = Math.max(unit * 1.2, diffW);
    const barH = unit * 0.22;
    ctx.fillStyle = diffColor;
    ctx.fillRect(right - barW, diffY + unit * 0.78, barW, barH);
  }
  ctx.fillStyle = palette.text;
  if (fittedDiff) ctx.fillText(fittedDiff, right, diffY);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 ${unit}px ${font}`;
  const bpm = `BPM ${meta.bpmDisplay.trim() || '—'}`;
  const count = `${copy.count} ${model.chart.judgeCounts.all}`;
  if (compact) {
    drawFittedText(ctx, bpm, right, unit * 6.4, statsWidth);
    drawFittedText(ctx, count, right, unit * 7.9, statsWidth);
  } else {
    const countWidth = ctx.measureText(count).width;
    // With a credit the rows line up with those of the artist and the designer, unless the grades need room too.
    const y = unit * (!credit ? 4.2 : layers.judge ? 4 : 4.9);
    drawFittedText(ctx, bpm, right - countWidth - unit * 1.4, y, statsWidth - countWidth - unit * 1.4);
    ctx.fillText(count, right, y);
  }
  if (credit) {
    ctx.font = `500 ${unit * 0.9}px ${font}`;
    drawFittedText(ctx, credit, right, unit * (compact ? 9.4 : layers.judge ? 5.45 : 6.4), compact ? right - pad : statsWidth);
    if (compact) ctx.translate(0, unit * CREDIT_ROW);
  }
  if (layers.judge) drawGradeLegend(ctx, palette, model.showHeaven, right, unit * (compact ? 9.5 : credit ? 6.95 : 6.4), unit);
  if (layers.ticks) drawTickLegend(ctx, palette, copy, pad, right, unit, compact);
  if (model.comparison) {
    drawCompareLegend(ctx, palette, model.comparison, copy, pad, right,
      unit * (headerRows(compact) + tickLegendRows(compact, layers.ticks) + 0.4), unit, compact);
  }
}

export interface OverviewPicture {
  readonly meta: OverviewMetadata;
  readonly copy: OverviewText;
  readonly jacket?: HTMLImageElement | null;
  readonly credit?: string;
}

/** Paints planned columns onto a canvas of their own. Without a `picture` heading the plan has to leave none. */
export function paintChartOverview(model: OverviewModel, layers: Layers, sprites: OverviewSprites,
  { grid, bitmap, header, columns }: ReturnType<typeof planOverviewPng>, picture?: OverviewPicture): HTMLCanvasElement {
  const output = document.createElement('canvas');
  output.width = bitmap.width;
  output.height = bitmap.height;
  const ctx = output.getContext('2d', { alpha: false });
  const tile = document.createElement('canvas');
  tile.width = tile.height = TILE;
  const paint = tile.getContext('2d', { alpha: false });
  if (!ctx || !paint) {
    output.width = output.height = 1;
    tile.width = tile.height = 1;
    throw new Error('Canvas unavailable');
  }
  const { scale } = bitmap;
  const chartTop = Math.min(bitmap.height, Math.ceil(header * scale));
  const viewColumns = model.columns;
  try {
    model.useColumns(columns);
    for (let y = chartTop; y < bitmap.height; y += TILE) {
      for (let x = 0; x < bitmap.width; x += TILE) {
        const w = Math.min(TILE, bitmap.width - x);
        const h = Math.min(TILE, bitmap.height - y);
        paint.setTransform(1, 0, 0, 1, 0, 0);
        paint.fillStyle = model.palette.page;
        paint.fillRect(0, 0, w, h);
        paint.setTransform(scale, 0, 0, scale, -x, chartTop - y);
        drawOverview(paint, model, layers, grid, {
          left: x / scale, right: (x + w) / scale,
          top: (y - chartTop) / scale, bottom: (y + h - chartTop) / scale,
          scale, labelScale: EXPORT_LABEL_SCALE, comparison: model.comparison,
        }, sprites);
        ctx.drawImage(tile, 0, 0, w, h, x, y, w, h);
      }
    }
    if (picture) {
      ctx.scale(scale, scale);
      drawPngHeader(ctx, model, layers, picture.meta, picture.copy, grid.width, chartTop / scale, picture.jacket ?? null, picture.credit);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  } catch (err) {
    output.width = output.height = 1;
    throw err;
  } finally {
    model.columns = viewColumns;
    tile.width = tile.height = 1;
  }
  return output;
}

export interface ExportChartOverviewOptions {
  readonly credit?: string;
  readonly signal?: AbortSignal;
}

async function waitForFontsReady(signal?: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts || document.fonts.status === 'loaded') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 1200);
        signal?.addEventListener('abort', () => resolve(), { once: true });
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

export async function exportChartOverview(
  model: OverviewModel,
  layers: Layers,
  meta: OverviewMetadata,
  copy: OverviewText,
  sprites: OverviewSprites,
  jacket: HTMLImageElement | null = null,
  creditOrOptions?: string | ExportChartOverviewOptions,
): Promise<Blob> {
  const opts: ExportChartOverviewOptions = typeof creditOrOptions === 'string'
    ? { credit: creditOrOptions }
    : creditOrOptions ?? {};
  const { credit, signal } = opts;
  await waitForFontsReady(signal);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const coarse = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  const rawMemory = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  // Safari (macOS) and Firefox do not expose navigator.deviceMemory; treat non-coarse desktop as >= 8 GB unless explicitly reported lower.
  const effectiveMemory = rawMemory ?? (!coarse && !isIOSWebKit() ? 8 : undefined);
  const plan = planOverviewPng(model, effectiveMemory, coarse, layers.ticks, credit);

  const attemptEncode = async (art: HTMLImageElement | null, targetPlan: typeof plan): Promise<Blob | null> => {
    const output = paintChartOverview(model, layers, sprites, targetPlan, { meta, copy, jacket: art, credit });
    try {
      return await canvasToPngBlob(output);
    } finally {
      output.width = output.height = 1;
    }
  };

  let blob: Blob | null = null;
  try {
    blob = await attemptEncode(jacket, plan);
  } catch (err) {
    // Graceful fallback if a cross-origin jacket tainted the canvas with SecurityError.
    if (jacket && err instanceof DOMException && err.name === 'SecurityError') {
      blob = await attemptEncode(null, plan);
    } else {
      throw err;
    }
  }
  if (!blob) throw new Error('PNG encoding failed');
  return blob;
}
