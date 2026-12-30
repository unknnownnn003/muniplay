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
const ASPECT = 1.88;
const COMPACT_WIDTH = 760;
const headerUnit = (width: number) => Math.max(11, width / 80);
/** A narrow picture has no room beside the title, so its credit takes a row of its own. */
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

export function planOverviewPng(model: Pick<OverviewModel, 'layout' | 'columnLayout' | 'comparison'>, memoryGb: number | undefined,
  coarsePointer: boolean, showTicks = false, credit?: string) {
  // One row reads left to right without folding back, so the column height sets the shape of the image.
  const { measures } = model.layout;
  let columns: OverviewColumnSpan[] = [];
  let grid!: OverviewGrid;
  let best = Infinity;
  // Bars change length with the tempo and meter, so weigh the space left above short columns along with the shape.
  const consider = (next: OverviewColumnSpan[]) => {
    const nextGrid = overviewGrid({ columns: next });
    const { width, height } = nextGrid;
    let filled = 0;
    for (const column of next) filled += (column.contextEnd - column.contextStart) * TICK_HEIGHT;
    const empty = 1 - filled / (next.length * (height - 2 * INSET));
    const cost = Math.abs(Math.log(width / (height + headerHeight(width, showTicks, credit, model.comparison)) / ASPECT)) + empty;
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
  const header = headerHeight(grid.width, showTicks, credit, model.comparison);
  // PNG encoding can hold another full-size copy of the pixels.
  const maxPixels = !coarsePointer && memoryGb !== undefined && memoryGb >= 8 ? 32_000_000 : 12_000_000;
  const bitmap = fitOverviewBitmap(grid.width, grid.height + header, 2, 8192, maxPixels);
  return { grid, bitmap, header, columns };
}

function drawFittedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number): void {
  if (ctx.measureText(text).width <= width) {
    ctx.fillText(text, x, y);
    return;
  }
  const characters = Array.from(text);
  let low = 0;
  let high = characters.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${characters.slice(0, mid).join('')}…`).width <= width) low = mid;
    else high = mid - 1;
  }
  ctx.fillText(`${characters.slice(0, low).join('').trimEnd()}…`, x, y);
}

function drawGradeLegend(ctx: CanvasRenderingContext2D, palette: OverviewPalette, showHeaven: boolean, right: number, y: number, unit: number): void {
  ctx.font = `600 ${unit * 0.9}px ${OVERVIEW_FONT_FAMILY}`;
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
  const captionFont = `600 ${unit * 0.9}px ${OVERVIEW_FONT_FAMILY}`;
  const size = unit * 0.65;
  const gap = unit * 0.4;
  let y = (headerRows(compact) + 0.35) * unit;
  ctx.textAlign = 'left';
  ctx.fillStyle = TICK_LEGEND_INK;
  fillTickIcon(ctx, left, y, size, false);
  const captionX = left + size + gap;
  ctx.font = captionFont;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(copy.tickOnce, captionX, y);

  const totalX = compact ? left : captionX + ctx.measureText(copy.tickOnce).width + unit * 1.4;
  if (compact) y += unit * 1.25;
  ctx.fillStyle = TICK_LEGEND_INK;
  fillTickIcon(ctx, totalX, y, size, true);
  const numberX = totalX + size + unit * 0.27;
  ctx.font = `700 ${unit}px ${OVERVIEW_FONT_FAMILY}`;
  ctx.fillText(TICK_LEGEND_TOTAL, numberX, y);
  const textX = numberX + ctx.measureText(TICK_LEGEND_TOTAL).width + gap;
  ctx.font = captionFont;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(copy.tickTotalWithEnds, textX, y, right - textX);

  const idleX = compact ? captionX + ctx.measureText(copy.tickOnce).width + unit * 1.4
    : textX + ctx.measureText(copy.tickTotalWithEnds).width + unit * 1.4;
  if (compact) y -= unit * 1.25;
  const edge = unit * 0.09;
  ctx.fillStyle = '#409dae';
  ctx.globalAlpha = 0.2;
  ctx.fillRect(idleX, y - size * 0.6, size, size * 1.2);
  ctx.globalAlpha = 0.8;
  ctx.strokeStyle = '#7fe3f5';
  ctx.lineWidth = edge;
  ctx.beginPath();
  for (const offset of [0, 0.4]) {
    ctx.moveTo(idleX, y + size * (0.4 - offset));
    ctx.lineTo(idleX + size, y - size * (offset + 0.2));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#7fe3f5';
  ctx.fillRect(idleX, y - size * 0.6, edge, size * 1.2);
  ctx.fillRect(idleX + size - edge, y - size * 0.6, edge, size * 1.2);
  ctx.fillStyle = palette.textMuted;
  const idleText = idleX + size + gap;
  ctx.fillText(copy.tickIdle, idleText, y, Math.max(1, right - idleText));
}

function drawCompareLegend(ctx: CanvasRenderingContext2D, palette: OverviewPalette, comparison: ComparisonOverlay, copy: OverviewText, left: number, right: number,
  y: number, unit: number, compact: boolean): void {
  const { diff, labels } = comparison;
  ctx.textAlign = 'left';
  ctx.font = `600 ${unit * 0.9}px ${OVERVIEW_FONT_FAMILY}`;
  ctx.fillStyle = palette.text;
  const revisions = labels.join(' → ');
  drawFittedText(ctx, revisions, left, y, right - left);
  let x = left;
  if (compact) y += unit * 1.4;
  else x += ctx.measureText(revisions).width + unit * 1.6;
  const size = unit * 0.7;
  for (const { tone, text } of describeCounts(diff.summary, diff.notes, copy)) {
    if (x >= right - unit * 3) break;
    if (tone) {
      ctx.strokeStyle = CHANGE_INK[tone];
      ctx.lineWidth = unit * 0.12;
      ctx.setLineDash(tone === 'removed' ? [unit * 0.22, unit * 0.16] : []);
      ctx.strokeRect(x, y - size / 2, size, size);
      ctx.setLineDash([]);
      x += size + unit * 0.4;
    }
    ctx.fillStyle = palette.textMuted;
    drawFittedText(ctx, text, x, y, right - x);
    x += ctx.measureText(text).width + unit * 1.2;
  }
}

function drawJacket(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, size: number): void {
  const { naturalWidth: w, naturalHeight: h } = image;
  const side = Math.min(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, x, y, size, size);
}

function drawPngHeader(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers,
  meta: OverviewMetadata, copy: OverviewText, width: number, height: number,
  jacket: HTMLImageElement | null, credit?: string): void {
  const { palette } = model;
  const unit = headerUnit(width);
  const compact = width < COMPACT_WIDTH;
  const pad = unit * 1.45;
  const right = width - pad;
  const split = width * (compact ? 0.54 : 0.65);
  const art = jacket ? unit * (compact ? 5.4 : 6.2) : 0;
  const left = art ? pad + art + unit * 1.3 : pad;
  const creditWidth = split - left;
  const statsWidth = right - split - unit;

  ctx.fillStyle = palette.surface;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = palette.rule;
  ctx.fillRect(pad, height - unit * 0.11, width - 2 * pad, unit * 0.11);
  ctx.textBaseline = 'middle';
  let difficultyRight = right;
  if (credit) {
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.textMuted;
    ctx.font = `500 ${unit * 0.9}px ${OVERVIEW_FONT_FAMILY}`;
    ctx.fillText(credit, right, unit * (compact ? 1.2 : 2.5), right - pad);
    if (compact) ctx.translate(0, unit * CREDIT_ROW);
    else difficultyRight -= ctx.measureText(credit).width + unit * 1.4;
  }
  if (jacket) drawJacket(ctx, jacket, pad, unit * (compact ? 1.6 : 1), art);
  const difficulty = `${meta.difficultyLabel} ${meta.levelDisplay ?? (meta.level || '')}`.trim() || `${copy.difficulty} —`;
  const difficultyFont = `700 ${unit * 1.34}px ${OVERVIEW_FONT_FAMILY}`;
  ctx.font = difficultyFont;
  // Beside a credit the title gives way first.
  const titleWidth = compact ? right - left
    : credit ? Math.min(creditWidth, difficultyRight - ctx.measureText(difficulty).width - unit * 1.4 - left) : creditWidth;
  ctx.textAlign = 'left';
  ctx.fillStyle = palette.text;
  ctx.font = `700 ${unit * 2.85}px ${OVERVIEW_FONT_FAMILY}`;
  drawFittedText(ctx, meta.title.trim() || '—', left, unit * 2.5, titleWidth);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 ${unit}px ${OVERVIEW_FONT_FAMILY}`;
  drawFittedText(ctx, `${copy.artist} · ${meta.artist.trim() || '—'}`, left, unit * 4.9, creditWidth);
  drawFittedText(ctx, `${copy.designer} · ${meta.designer.trim() || '—'}`, left, unit * 6.4, creditWidth);

  ctx.textAlign = 'right';
  ctx.fillStyle = palette.text;
  ctx.font = difficultyFont;
  drawFittedText(ctx, difficulty, difficultyRight, unit * (compact ? 4.9 : 2.5), compact || !credit ? statsWidth : difficultyRight - left);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 ${unit}px ${OVERVIEW_FONT_FAMILY}`;
  const bpm = `BPM ${meta.bpmDisplay.trim() || '—'}`;
  const count = `${copy.count} ${model.chart.judgeCounts.all}`;
  if (compact) {
    drawFittedText(ctx, bpm, right, unit * 6.4, statsWidth);
    drawFittedText(ctx, count, right, unit * 7.9, statsWidth);
  } else {
    const countWidth = ctx.measureText(count).width;
    drawFittedText(ctx, bpm, right - countWidth - unit * 1.4, unit * 4.2, statsWidth - countWidth - unit * 1.4);
    ctx.fillText(count, right, unit * 4.2);
  }
  if (layers.judge) drawGradeLegend(ctx, palette, model.showHeaven, right, unit * (compact ? 9.5 : 6.4), unit);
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
  if (!ctx || !paint) throw new Error('Canvas unavailable');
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
          scale, comparison: model.comparison,
        }, sprites);
        ctx.drawImage(tile, 0, 0, w, h, x, y, w, h);
      }
    }
  } finally {
    model.columns = viewColumns;
  }
  tile.width = tile.height = 1;
  if (picture) {
    ctx.scale(scale, scale);
    drawPngHeader(ctx, model, layers, picture.meta, picture.copy, grid.width, chartTop / scale, picture.jacket ?? null, picture.credit);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  return output;
}

export async function exportChartOverview(
  model: OverviewModel,
  layers: Layers,
  meta: OverviewMetadata,
  copy: OverviewText,
  sprites: OverviewSprites,
  jacket: HTMLImageElement | null = null,
  credit?: string,
): Promise<Blob> {
  const plan = planOverviewPng(model, (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    window.matchMedia('(pointer: coarse)').matches, layers.ticks, credit);
  const output = paintChartOverview(model, layers, sprites, plan, { meta, copy, jacket, credit });
  return new Promise((resolve, reject) => output.toBlob((blob) => {
    output.width = output.height = 1;
    if (blob) resolve(blob);
    else reject(new Error('PNG encoding failed'));
  }, 'image/png'));
}
