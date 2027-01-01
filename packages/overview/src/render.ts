import { DEFAULT_PLAY_OPTIONS, transformChartMirror, type ChartData, type ChartColumn } from '@muniplay/core';
import { copyCanvasImage, loadCanvasImage, type CanvasSurface } from '@muniplay/renderer';
import { layoutOverviewColumns, type OverviewColumnSpan } from './columns.js';
import { ComparisonOverlay, comparisonDiff, type CompareSide, type OverviewComparison } from './compare.js';
import { loadImage } from './dom.js';
import { overviewGrid, type Layers } from './draw.js';
import { fitOverviewBitmap, headerHeight, paintChartOverview, planOverviewPng } from './export.js';
import { EMPTY_METADATA, type OverviewAssets, type OverviewMetadata, type OverviewNoteSkin } from './host.js';
import { OverviewModel } from './model.js';
import { OverviewSprites } from './sprites.js';
import { chartOverviewText, type OverviewLocale } from './text.js';
import { themePalette, type OverviewTheme } from './theme.js';

const MAX_SIDE = 8192;
/** The largest canvas of iOS Safari. */
const MAX_PIXELS = 4096 * 4096;
const IMAGE_LAYERS: Layers = {
  rhythm: true, measures: true, tempo: true, lanes: true, groups: false, density: false, ticks: false, judge: false,
};

export interface ChartImageOptions {
  /** Game art from `loadOverviewAssets`. Without it, or when it fails to load, the flat skin is drawn. */
  assets?: OverviewAssets | null;
  skin?: OverviewNoteSkin;
  layers?: Partial<Layers>;
  mirror?: boolean;
  locale?: OverviewLocale;
  theme?: OverviewTheme;
  /** Adds the heading with title, artist, difficulty and jacket. Without it the picture holds the chart only. */
  metadata?: Partial<OverviewMetadata>;
  /** Text at the top right of the heading. */
  credit?: string;
  comparison?: { readonly with: ChartData; readonly beforeLabel?: string; readonly afterLabel?: string };
  /** Only these measures, counted from 0 in playing order: the first one and the one after the last. Nothing outside them is drawn. */
  measures?: readonly [from: number, to: number];
  /** Column length of a `measures` picture. A whole chart picks its own columns. */
  measuresPerColumn?: number;
  /** Pixels per chart unit, 2 by default. The limits below come first. */
  scale?: number;
  maxSide?: number;
  maxPixels?: number;
  signal?: AbortSignal;
}

async function readSurface(url: string, signal?: AbortSignal): Promise<CanvasSurface | null> {
  try {
    const image = await loadCanvasImage(url, signal);
    const surface = 'getContext' in image ? image as CanvasSurface : copyCanvasImage(image);
    if ('close' in image) image.close();
    return surface;
  } catch {
    return null;
  }
}

/** Loads the art that this chart needs and bakes all of it before the first stroke. */
async function dressModel(model: OverviewModel, sprites: OverviewSprites, pack: OverviewAssets, signal?: AbortSignal): Promise<void> {
  const url = (path: string) => `${pack.baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  const skin = sprites.ribbonSkin;
  sprites.usePack(pack);
  skin.prepare(model.ribbons);
  const atlasPath = pack.notesAtlas.image || pack.manifest?.atlases.notes.image;
  const [atlas] = await Promise.all([
    pack.notesAtlasImage ? copyCanvasImage(pack.notesAtlasImage) : atlasPath ? readSurface(url(atlasPath), signal) : null,
    ...skin.missing(pack, model.ribbons).map(async (layer) => {
      const loaded = pack.ribbonImages?.[layer.layerIndex];
      const surface = (loaded && copyCanvasImage(loaded)) ?? (layer.file ? await readSurface(url(layer.file), signal) : null);
      if (!surface) return;
      skin.accept(layer, surface);
      surface.width = surface.height = 1;
    }),
  ]);
  sprites.prepare(model.marks, pack, atlas);
  if (atlas) atlas.width = atlas.height = 1;
  model.setSkin(sprites.hasNotes ? 'official' : 'flat');
  skin.bakePending(Infinity);
}

function cropColumns(model: OverviewModel, from: number, to: number, perColumn: number): OverviewColumnSpan[] {
  const { measures } = model.layout;
  const first = Math.max(0, from);
  const end = Math.min(measures.length, to);
  if (!Number.isInteger(from) || !Number.isInteger(to) || first >= end) {
    throw new RangeError(`Measures ${from} to ${to} are not part of a chart with ${measures.length} measures`);
  }
  const columns: ChartColumn[] = [];
  for (let at = first; at < end; at += perColumn) {
    const last = Math.min(end, at + perColumn);
    columns.push({ startTick: measures[at].startTick, endTick: measures[last - 1].endTick, firstMeasure: at, endMeasure: last });
  }
  // Columns usually show a little of what surrounds them. At the ends of the crop that would give notes away.
  return layoutOverviewColumns(columns, measures).map((column) => ({
    ...column,
    contextStart: Math.max(column.contextStart, measures[first].startTick),
    contextEnd: Math.min(column.contextEnd, measures[end - 1].endTick - 1e-6),
  }));
}

/** Settles with the promise, or rejects as soon as the signal aborts. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Draws a chart, or some measures of it, without showing a view: pictures for messages, thumbnails and guessing games.
 * Needs a page with canvas, so a server uses a headless browser.
 */
export async function renderChartImage(chart: ChartData, options: ChartImageOptions = {}): Promise<HTMLCanvasElement> {
  const { assets, skin = 'flat', mirror = false, metadata, credit, comparison, measures, signal } = options;
  const copy = chartOverviewText(options.locale ?? 'zh-CN');
  const layers = { ...IMAGE_LAYERS, ...options.layers };
  const model = new OverviewModel(mirror ? transformChartMirror(chart) : chart, Math.max(1, Math.floor(options.measuresPerColumn ?? 2)));
  model.palette = themePalette(options.theme);
  if (layers.judge) model.setRanges(DEFAULT_PLAY_OPTIONS, false);
  if (comparison) {
    const before = mirror ? transformChartMirror(comparison.with) : comparison.with;
    const input: OverviewComparison = { before, after: model.chart, beforeLabel: comparison.beforeLabel, afterLabel: comparison.afterLabel };
    const side: CompareSide = 'both';
    model.comparison = new ComparisonOverlay(before, model.chart, comparisonDiff(input), side, model.axis,
      [comparison.beforeLabel || copy.compareBefore, comparison.afterLabel || copy.compareAfter]);
  }
  const sprites = new OverviewSprites();
  try {
    if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
      await Promise.race([document.fonts.ready.catch(() => undefined), new Promise<void>((r) => setTimeout(r, 1200))]);
    }
    const jacketUrl = metadata?.jacketUrl;
    const [jacket] = await abortable(Promise.all([
      jacketUrl ? loadImage(jacketUrl).catch(() => null) : null,
      assets && skin === 'official' ? dressModel(model, sprites, assets, signal) : undefined,
    ]), signal);
    const { scale = 2, maxSide = MAX_SIDE, maxPixels = MAX_PIXELS } = options;
    let columns: OverviewColumnSpan[];
    let grid: ReturnType<typeof overviewGrid>;
    if (measures) {
      columns = cropColumns(model, measures[0], measures[1], model.measuresPerColumn);
      grid = overviewGrid({ columns });
    } else {
      const planned = planOverviewPng(model, 8, false, layers.ticks, credit, Boolean(metadata));
      columns = planned.columns;
      grid = planned.grid;
    }
    const header = metadata ? headerHeight(grid.width, layers.ticks, credit, model.comparison) : 0;
    const bitmap = fitOverviewBitmap(grid.width, grid.height + header, scale, maxSide, maxPixels);
    return paintChartOverview(model, layers, sprites, { columns, grid, header, bitmap }, metadata && {
      meta: { ...EMPTY_METADATA, ...metadata }, copy, jacket, credit,
    });
  } finally {
    sprites.clear();
  }
}
