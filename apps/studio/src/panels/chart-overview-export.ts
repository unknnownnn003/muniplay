import type { chartOverviewText } from '../i18n/index.js';
import type { ActiveChartMetadata } from '../store.js';
import { drawOverview, overviewFont, overviewGrid, type Layers } from './chart-overview-draw.js';
import type { OverviewModel } from './chart-overview-model.js';
import type { OverviewSprites } from './chart-overview-sprites.js';

const PNG_HEADER = 100;
const TILE = 1024;

export function fitOverviewBitmap(width: number, height: number, preferred: number, maxSide: number, maxPixels: number) {
  const scale = Math.min(preferred, maxSide / width, maxSide / height, Math.sqrt(maxPixels / (width * height)));
  return { scale, width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export function planOverviewPng(model: OverviewModel, memoryGb: number | undefined, coarsePointer: boolean) {
  const grid = overviewGrid(model, 1.88, PNG_HEADER);
  // PNG encoding can hold another full-size copy of the pixels.
  const maxPixels = !coarsePointer && memoryGb !== undefined && memoryGb >= 8 ? 32_000_000 : 12_000_000;
  const bitmap = fitOverviewBitmap(grid.width, grid.height + PNG_HEADER, 2, 8192, maxPixels);
  return { grid, bitmap };
}

export function exportChartOverview(
  model: OverviewModel,
  layers: Layers,
  meta: ActiveChartMetadata,
  copy: ReturnType<typeof chartOverviewText>,
  sprites: OverviewSprites,
): Promise<Blob> {
  const { grid, bitmap } = planOverviewPng(model, (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    window.matchMedia('(pointer: coarse)').matches);
  const output = document.createElement('canvas');
  output.width = bitmap.width;
  output.height = bitmap.height;
  const ctx = output.getContext('2d', { alpha: false });
  const tile = document.createElement('canvas');
  tile.width = tile.height = TILE;
  const paint = tile.getContext('2d', { alpha: false });
  if (!ctx || !paint) return Promise.reject(new Error('Canvas unavailable'));
  if (layers.judge) model.measureRangeLabels(paint);
  const { scale } = bitmap;
  const font = overviewFont(scale);
  const chartTop = Math.min(bitmap.height, Math.ceil(PNG_HEADER * scale));
  for (let y = chartTop; y < bitmap.height; y += TILE) {
    for (let x = 0; x < bitmap.width; x += TILE) {
      const w = Math.min(TILE, bitmap.width - x);
      const h = Math.min(TILE, bitmap.height - y);
      paint.setTransform(1, 0, 0, 1, 0, 0);
      paint.fillStyle = '#0b0f17';
      paint.fillRect(0, 0, w, h);
      paint.setTransform(scale, 0, 0, scale, -x, chartTop - y);
      drawOverview(paint, model, layers, grid, {
        left: x / scale, right: (x + w) / scale,
        top: (y - chartTop) / scale, bottom: (y + h - chartTop) / scale,
        scale, font,
      }, sprites);
      ctx.drawImage(tile, 0, 0, w, h, x, y, w, h);
    }
  }
  tile.width = tile.height = 1;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#141d2b';
  ctx.fillRect(0, 0, grid.width, PNG_HEADER);
  ctx.fillStyle = '#eaf3ff';
  ctx.font = '600 22px system-ui, sans-serif';
  ctx.fillText(meta.title, 20, 30, grid.width - 40);
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#b7c9dd';
  ctx.fillText(`${copy.artist} · ${meta.artist || '—'}`, 20, 50, grid.width - 40);
  ctx.fillText(`${copy.designer} · ${meta.designer || '—'}`, 20, 68, grid.width - 40);
  ctx.fillStyle = '#93e1ff';
  const difficulty = `${meta.difficultyLabel} ${meta.levelDisplay ?? (meta.level || '')}`.trim();
  ctx.fillText(`${copy.difficulty} ${difficulty}  ·  BPM ${meta.bpmDisplay}  ·  ${copy.count} ${model.chart.judgeCounts.all}`,
    20, 87, grid.width - 40);
  return new Promise((resolve, reject) => output.toBlob((blob) => {
    output.width = output.height = 1;
    if (blob) resolve(blob);
    else reject(new Error('PNG encoding failed'));
  }, 'image/png'));
}
