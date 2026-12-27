// @vitest-environment jsdom
import { DEFAULT_PLAY_OPTIONS, JUDGE_RANGE_STRENGTH, JUDGE_RANGE_TINTS, JudgeRangeKind, parseC2s, parseSus } from '@muniplay/core';
import type { MuniPlayer, MuniPlayerEventMap } from '@muniplay/player';
import type { GameAssetPack } from '@muniplay/renderer';
import { afterEach, expect, it, vi } from 'vitest';
import {
  COLUMN_WIDTH, FIELD_WIDTH, TICK_HEIGHT, drawOverview, hitOverview, overviewGrid, playheadBounds,
} from '../src/panels/chart-overview-draw.js';
import { exportChartOverview, fitOverviewBitmap, planOverviewPng } from '../src/panels/chart-overview-export.js';
import { OverviewModel } from '../src/panels/chart-overview-model.js';
import { LANE_WIDTH, NOTE_COLORS, OverviewSprites, overviewSpriteFamily } from '../src/panels/chart-overview-sprites.js';
import { ChartOverview } from '../src/panels/chart-overview.js';
import { chartOverviewText } from '../src/i18n/index.js';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NO_LAYERS = { rhythm: false, measures: false, tempo: false, lanes: false, judge: false, density: false };

function recordCanvas() {
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 0,
    drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), strokeRect: vi.fn(),
    save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    translate: vi.fn(), scale: vi.fn(), createLinearGradient: vi.fn(() => gradient),
    createImageData: vi.fn((width: number, height: number) => ({width, height, data: new Uint8ClampedArray(width * height * 4)})),
    putImageData: vi.fn(),
  };
  return { ctx, gradient, canvasContext: ctx as unknown as CanvasRenderingContext2D };
}

it('draws only visible columns, culls overlapping note values, and reveals more values at higher zoom', () => {
  const chart = parseC2s([
    'TAP\t0\t0\t0\t4', 'TAP\t0\t12\t4\t4', 'TAP\t0\t24\t8\t4', 'TAP\t0\t36\t12\t4',
    'FLK\t1\t0\t0\t4\tR', 'FLK\t1\t48\t4\t4\tL',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  const text = vi.fn();
  const fills: string[] = [];
  const ctx = {
    set fillStyle(value: string) { fills.push(value); },
    fillRect: vi.fn(), fillText: text, save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const layers = { rhythm: true, measures: false, tempo: false, lanes: false, judge: false, density: false };
  const grid = overviewGrid(model);
  const area = { left: 0, right: COLUMN_WIDTH, top: 0, bottom: grid.height };
  drawOverview(ctx, model, layers, grid, { ...area, scale: 0.43 });
  expect(fills).toContain(NOTE_COLORS.TAP);
  expect(fills).not.toContain(NOTE_COLORS.FLICK);
  expect(text).toHaveBeenCalledTimes(2);
  text.mockClear();
  drawOverview(ctx, model, layers, grid, { ...area, scale: 0.8 });
  expect(text.mock.calls.map(([label]) => label)).toEqual(['1/32', '1/32', '1/32', '29/32']);
  expect(TICK_HEIGHT * chart.header.resolution / FIELD_WIDTH).toBe(4);
});

it('hits the curved width-changing portion of a SUS slide across a column break', () => {
  const chart = parseSus(['#00030a: 1400', '#00038a: 0048', '#00130a: 0024'].join('\n'));
  const model = new OverviewModel(chart, 1);
  expect(model.columns).toHaveLength(2);
  expect(model.columns[0].ribbons[0].points).toBe(chart.notes[0].slideNodes);
  const ribbon = model.columns[1].ribbons[0];
  const point = ribbon.points.find((entry) => entry.resTick > 400 && entry.resTick < 530)!;
  expect(point.width).toBeGreaterThan(4);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[1], 1, point.resTick, grid);
  const x = line.x + (point.lane + point.width * 0.6) * line.width / 16;
  expect(hitOverview(model, x, line.y, grid, 4)?.mark).toMatchObject({ kind: 'SLIDE' });
});

it('folds a long chart into a readable PNG and budgets fewer pixels on a tablet', () => {
  const chart = parseC2s(Array.from({ length: 156 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  const model = new OverviewModel(chart, 2);
  const desktop = planOverviewPng(model, 8, false);
  const tablet = planOverviewPng(model, 8, true);
  expect(desktop.grid.rows).toBeGreaterThan(1);
  expect(desktop.bitmap.width / desktop.bitmap.height).toBeGreaterThanOrEqual(16 / 9);
  expect(desktop.bitmap.width / desktop.bitmap.height).toBeLessThanOrEqual(2);
  expect(desktop.bitmap.width * desktop.bitmap.height).toBeLessThanOrEqual(32_000_000);
  expect(tablet.bitmap.width * tablet.bitmap.height).toBeLessThanOrEqual(12_000_000);
  expect(tablet.bitmap.scale * 24 * TICK_HEIGHT).toBeGreaterThan(12);
  expect(planOverviewPng(model, undefined, false)).toEqual(tablet);

  const grid = overviewGrid(model, 1138 / 552);
  const nextRowIndex = grid.columnsPerRow;
  const nextRow = model.columns[nextRowIndex];
  const line = playheadBounds(nextRow, nextRowIndex, nextRow.startTick, grid);
  expect(line.y).toBeGreaterThan(grid.rowHeight);
  expect(hitOverview(model, line.x + line.width / 2, line.y, grid, 0.3)?.resTick).toBe(nextRow.startTick);
  const display = fitOverviewBitmap(24000, 1100, 2, 8192, 12_000_000);
  expect(display.width).toBe(8192);
  expect(display.height).toBe(Math.floor(1100 * display.scale));
  const square = fitOverviewBitmap(4000, 4000, 2, 8192, 12_000_000);
  expect(square.width * square.height).toBeLessThanOrEqual(12_000_000);
  expect(square.width).toBe(square.height);
});

it('paints input-tinted grade steps and the range outline between a ribbon and the notes', () => {
  const model = new OverviewModel(parseC2s('HLD\t0\t0\t0\t10\t150'), 1);
  model.ranges = {
    count: 3, kind: Uint8Array.of(JudgeRangeKind.GROUND, JudgeRangeKind.AIR, JudgeRangeKind.MINE),
    tickIndex: Int32Array.of(0, 1, 2), noteId: Int32Array.of(0, 1, 2),
    lane: Float32Array.of(0, 6, 12), width: Float32Array.of(6, 6, 4),
    targetMs: Float64Array.of(0, 0, 0), bounds: new Float32Array(30),
  };
  model.rangeTicks = Float64Array.of(15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60,
    15, 60, 60, 60, 60, 60, 60, 60, 60, 60);
  model.columns[0].ranges.push(0, 1, 2);
  const { ctx, canvasContext } = recordCanvas();
  const painted: Array<{ style: string; alpha: number; y: number; h: number }> = [];
  const outlines: string[] = [];
  ctx.fillRect.mockImplementation((_x, y, _w, h) => painted.push({ style: ctx.fillStyle, alpha: ctx.globalAlpha, y, h }));
  ctx.strokeRect.mockImplementation(() => outlines.push(ctx.strokeStyle));
  const tint = (type: keyof typeof JUDGE_RANGE_TINTS) =>
    `rgb(${JUDGE_RANGE_TINTS[type].map(channel => Math.round(channel * 255)).join(',')})`;
  const grid = overviewGrid(model);
  const base = playheadBounds(model.columns[0], 0, 0, grid).y;
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true },
    grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.45 });
  for (const type of ['ground', 'air'] as const) {
    const bands = painted.filter((fill) => fill.style === tint(type));
    expect(bands.map((fill) => fill.alpha)).toEqual([
      'attack', 'justice', 'critical', 'heaven', 'critical', 'justice', 'attack',
    ].map((grade) => 0.54 * JUDGE_RANGE_STRENGTH[grade as keyof typeof JUDGE_RANGE_STRENGTH]));
    expect(bands.map(({ y, h }) => [y, h])).toEqual([25, 30, 35, 40, 45, 50, 55].map((tick) =>
      [base - tick * TICK_HEIGHT, 5 * TICK_HEIGHT]));
  }
  expect(painted.filter((fill) => fill.style === tint('mine'))).toHaveLength(0);
  expect(outlines).toEqual([tint('ground'), tint('air'), tint('mine')]);
  expect(ctx.strokeRect.mock.calls.map(([, y, , h]) => [y, h])).toEqual(Array(3).fill([base - 60 * TICK_HEIGHT, 45 * TICK_HEIGHT]));
  const firstBand = painted.findIndex((fill) => fill.style === tint('ground'));
  expect(ctx.fill.mock.invocationCallOrder[0]).toBeLessThan(ctx.fillRect.mock.invocationCallOrder[firstBand]);
  expect(ctx.fill.mock.invocationCallOrder[0]).toBeLessThan(ctx.strokeRect.mock.invocationCallOrder[0]);
  const head = painted.findIndex((fill) => fill.style === NOTE_COLORS.HOLD && fill.alpha === 1);
  expect(ctx.fillRect.mock.invocationCallOrder[head]).toBeGreaterThan(ctx.strokeRect.mock.invocationCallOrder[2]);
});

it('selects the atlas families for parsed ground and air notes', () => {
  const chart = parseC2s([
    'TAP\t0\t0\t0\t4', 'AIR\t0\t0\t0\t4\tTAP\tPNK',
    'CHR\t0\t48\t4\t4\tUP', 'AUL\t0\t48\t4\t4\tCHR\tPNK',
    'FLK\t0\t96\t8\t4\tL', 'ADL\t0\t96\t8\t4\tFLK\tGRN',
    'TAP\t0\t144\t12\t4', 'ADW\t0\t144\t12\t4\tTAP\tDEF',
    'HLD\t1\t0\t0\t4\t96', 'SLD\t1\t0\t4\t4\t96\t8\t4', 'MNE\t1\t0\t12\t4',
    'TAP\t2\t0\t4\t4', 'AHD\t2\t0\t4\t4\tTAP\t192\tDEF', 'AHD\t2\t192\t4\t4\tAHD\t192\tDEF',
    'ALD\t3\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  const selected = model.marks.map((mark) => [chart.judgeTicks[mark.tickIndex].category, overviewSpriteFamily(mark), mark.color]);
  for (const pair of [
    ['TAP', 'ntt_tap'], ['EXTAP', 'ntt_extap'], ['FLICK', 'ntt_flick'], ['MINE', 'ntt_dmg'],
    ['HOLD_HEAD', 'ntt_hold'], ['HOLD_TICK', 'ntt_holdend'],
    ['SLIDE_HEAD', 'ntt_slide'], ['SLIDE_TICK', 'ntt_slideend'],
    ['AIR_ACTION', 'ntt_ahact'], ['AIR_ACTION', 'ntt_ahtap'],
  ]) expect(selected.map(([category, family]) => [category, family])).toContainEqual(pair);
  expect(selected.filter(([category]) => category === 'AIR').map(([, family]) => family)).toEqual([
    'ntt_airup_pnk', 'ntt_airuptilt_pnk', 'ntt_airdwtilt_grn', 'ntt_airdw', 'ntt_airup',
  ]);
  const crushes = selected.filter(([category]) => category === 'AIR_CRUSH_TICK');
  expect(crushes[0]).toEqual(['AIR_CRUSH_TICK', 'ntt_airladtop_bar', 'CYN']);
  expect(crushes[1]).toEqual(['AIR_CRUSH_TICK', 'ntt_airlad_bar', 'CYN']);
});

it('crops transparent atlas padding and bakes width-independent caps for aliased sprites', () => {
  const model = new OverviewModel(parseC2s('CHR\t0\t0\t0\t5\tUP\nCHR\t0\t48\t0\t6\tUP'), 1);
  const atlas = document.createElement('canvas');
  const pixels = new Uint8ClampedArray(100 * 40 * 4);
  for (let y = 5; y < 35; y++) {
    for (let x = 10; x < 90; x++) pixels[(y * 100 + x) * 4 + 3] = 255;
  }
  const read = vi.fn(() => ({ data: pixels }));
  const baked = recordCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return this === atlas ? { getImageData: read } as unknown as CanvasRenderingContext2D : baked.canvasContext;
  });
  const pack = { notesAtlas: { rects: { ntt_extap_06_sub1: { x: 4, y: 2, w: 100, h: 40 } } } } as unknown as GameAssetPack;
  const sprites = new OverviewSprites();
  sprites.prepare(model.marks, pack, atlas);
  expect(read).toHaveBeenCalledExactlyOnceWith(4, 2, 100, 40);
  for (const [i, width] of [5, 6].entries()) {
    const target = width * LANE_WIDTH * 2;
    expect(baked.ctx.drawImage.mock.calls.slice(i * 3, i * 3 + 3)).toEqual([
      [atlas, 14, 7, 8, 30, 0, 0, 7, 28],
      [atlas, 22, 7, 64, 30, 7, 0, target - 14, 28],
      [atlas, 86, 7, 8, 30, target - 7, 0, 7, 28],
    ]);
  }
});

it('bounds cached canvases, draws procedural notes without assets and uses blocks below two device pixels', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4\nTAP\t0\t48\t0\t4\nTAP\t0\t96\t0\t5\nTAP\t0\t144\t0\t6'), 1);
  const baked = recordCanvas();
  const createContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites(2);
  sprites.prepare(model.marks, null, null);
  const [first, same, next, overflow] = model.marks;
  expect(createContext).toHaveBeenCalledTimes(2);
  expect(sprites.get(first)).toBe(sprites.get(same));
  expect(sprites.get(next)).not.toBe(sprites.get(first));
  expect(sprites.get(overflow)).toBeNull();
  expect(baked.ctx.quadraticCurveTo).toHaveBeenCalledTimes(8);
  expect(baked.ctx.stroke).toHaveBeenCalledTimes(2);
  expect(baked.gradient.addColorStop.mock.calls.map(([offset]) => offset)).toEqual([0, 0.45, 0.53, 1, 0, 0.45, 0.53, 1]);
  const whiteLine = baked.ctx.fillRect.mock.calls[2];
  expect(whiteLine[0]).toBeCloseTo(11.76);
  expect(whiteLine[1]).toBeCloseTo(12.6);
  expect(whiteLine[2]).toBeCloseTo(48.48);
  expect(whiteLine[3]).toBeCloseTo(3.08);

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 };
  const line = playheadBounds(model.columns[0], 0, first.resTick, grid);
  drawOverview(canvasContext, model, NO_LAYERS, grid, area, sprites);
  expect(ctx.drawImage).toHaveBeenCalledTimes(3);
  const sprite = sprites.get(first)!;
  expect(ctx.drawImage).toHaveBeenCalledWith(sprite, line.x, line.y - 7, LANE_WIDTH * 4, 14);
  ctx.drawImage.mockClear();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, scale: 0.12 }, sprites);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  expect(ctx.fillRect).toHaveBeenCalledWith(line.x, line.y - 7, LANE_WIDTH * 4, 14);
  expect(createContext).toHaveBeenCalledTimes(2);
  sprites.clear();
  expect(sprite.width).toBe(1);
  expect(sprites.get(first)).toBeNull();
});

it('centres dense notes and shares their bounds with the playhead and hit test', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4\nTAP\t0\t4\t0\t4\nTAP\t0\t12\t8\t4'), 1);
  const [first, next, separate] = model.marks;
  expect(first.height).toBeCloseTo(5.1);
  expect(next.height).toBe(first.height);
  expect(separate.height).toBe(14);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, first.resTick, grid);
  expect(hitOverview(model, line.x + 30, line.y - 2.5, grid, 5)?.mark).toBe(first);
  expect(hitOverview(model, line.x + 30, line.y - 6 + 2.5, grid, 5)?.mark).toBe(next);
});

it('draws capped, tilted AIR chevrons above their notes and hits their visible shape', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t10', 'AUL\t0\t48\t0\t10\tTAP\tDEF',
    'TAP\t0\t144\t2\t8', 'ADR\t0\t144\t2\t8\tTAP\tDEF',
  ].join('\n')), 1);
  const [first, up, second, down] = model.marks;
  const baked = recordCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites();
  sprites.prepare(model.marks, null, null);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);

  const rise = sprites.get(up)!;
  const fall = sprites.get(down)!;
  expect([rise.width, rise.height, fall.width, fall.height]).toEqual([54, 36, 54, 36]);
  const [upX, upY, upW, upH] = ctx.drawImage.mock.calls.find(([source]) => source === rise)!.slice(1);
  const [downX, downY, downW, downH] = ctx.drawImage.mock.calls.find(([source]) => source === fall)!.slice(1);
  const upLine = playheadBounds(model.columns[0], 0, first.resTick, grid);
  const downLine = playheadBounds(model.columns[0], 0, second.resTick, grid);
  expect([upX, upY, upW, upH]).toEqual([upLine.x + 31.5, upLine.y - 25.5, 27, 18]);
  expect([downX, downY, downW, downH]).toEqual([downLine.x + 40.5, downLine.y - 25.5, 27, 18]);
  expect(hitOverview(model, upX + 6, upY + 2, grid, 2)?.mark).toBe(up);
  expect(hitOverview(model, downX + 21, downY + 16, grid, 2)?.mark).toBe(down);
  expect(hitOverview(model, upX + 21, upY + 2, grid, 2)?.mark).toBeUndefined();
  expect(hitOverview(model, downX + 6, downY + 16, grid, 2)?.mark).toBeUndefined();
  expect(hitOverview(model, upX - 1, upY + 9, grid, 2)?.mark).toBeUndefined();
  expect(hitOverview(model, upX + 13, upLine.y, grid, 2)?.mark).toBe(first);
  expect(hitOverview(model, downX + 13, downLine.y, grid, 2)?.mark).toBe(second);
});

it.each([12, 6])('scales both arrow dimensions to fit a same-lane gap of %i ticks', (gap) => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t8', 'AIR\t0\t48\t0\t8\tTAP\tDEF', `TAP\t0\t${48 + gap}\t0\t8`,
  ].join('\n')), 1);
  const [first, arrow, next] = model.marks;
  const baked = recordCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites();
  sprites.prepare(model.marks, null, null);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, NO_LAYERS, grid, {
    left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1, pixelScale: 5,
  }, sprites);
  const [x, y, w, h] = ctx.drawImage.mock.calls.find(([source]) => source === sprites.get(arrow))!.slice(1);
  const timeline = playheadBounds(model.columns[0], 0, first.resTick, grid);
  expect(h).toBeGreaterThan(0);
  expect(h).toBeLessThan(18);
  expect(w / h).toBeCloseTo(27 / 18);
  expect(x + w / 2).toBeCloseTo(timeline.x + 4 * LANE_WIDTH);
  expect(y + h).toBeLessThan(timeline.y - first.height / 2);
  expect(y).toBeGreaterThan(timeline.y - gap * TICK_HEIGHT + next.height / 2);
});

it('bakes a continuous gradient which moves and narrows with a slide', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t0\t0\t12\t96\t8\t4'), 1);
  const baked = recordCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites();
  sprites.prepareRibbons(model.ribbons);
  const ribbon = model.ribbons[0];
  const fill = sprites.ribbonFill(ribbon)!;
  expect(baked.ctx.putImageData).toHaveBeenCalledTimes(1);
  const [raster] = baked.ctx.putImageData.mock.calls[0];
  const alpha = (row: number, x: number) => raster.data[(row * FIELD_WIDTH + x) * 4 + 3];
  const early = fill.height - 1;
  expect(alpha(early, 54)).toBeGreaterThan(110);
  expect(alpha(3, 89)).toBeGreaterThan(110);
  expect(alpha(3, 54)).toBe(36);
  expect(alpha(early, 89)).toBeLessThan(alpha(early, 54));
  const nearEnd = Array.from({ length: 18 }, (_, i) => alpha(3, 72 + i));
  expect(nearEnd.every((value, i) => i === 0 || value > nearEnd[i - 1] && value - nearEnd[i - 1] <= 5)).toBe(true);

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  for (const scale of [1, 3]) {
    drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale }, sprites);
  }
  expect(ctx.drawImage).toHaveBeenCalledTimes(2);
  expect(ctx.drawImage.mock.calls.map(([source]) => source)).toEqual([fill.page, fill.page]);
  expect(baked.ctx.putImageData).toHaveBeenCalledTimes(1);
});

it('reuses baked sprites in the PNG tiles at export resolution', async () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4'), 1);
  const sprites = new OverviewSprites();
  const bitmap = recordCanvas();
  const tile = recordCanvas();
  Object.assign(bitmap.ctx, { scale: vi.fn() });
  Object.assign(tile.ctx, { setTransform: vi.fn() });
  const baked = recordCanvas();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  sprites.prepare(model.marks, null, null);
  getContext.mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const png = new Blob(['test'], { type: 'image/png' });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, receive) {
    const plan = planOverviewPng(model, undefined, false);
    expect([this.width, this.height]).toEqual([plan.bitmap.width, plan.bitmap.height]);
    receive(png);
  });
  expect(await exportChartOverview(model, NO_LAYERS, new StudioStore().getState().activeChart, chartOverviewText('en'), sprites))
    .toBe(png);
  const sprite = sprites.get(model.marks[0]);
  expect(sprite?.height).toBe(28);
  expect(tile.ctx.drawImage.mock.calls.some(([source]) => source === sprite)).toBe(true);
  expect(getContext).toHaveBeenCalledTimes(3);
});

it('switches an open, paused overview to a late asset pack and releases the baked canvases on close', () => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const recorded = recordCanvas();
  const surfaces = new Set<HTMLCanvasElement>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    surfaces.add(this);
    return recorded.canvasContext;
  });
  const chart = parseC2s('TAP\t0\t0\t0\t4');
  let pack: GameAssetPack | null = null;
  const player = {
    getMode: () => 'auto', getChart: () => chart, getAssetPack: () => pack, getAudioEngine: () => ({ getMediaMs: () => 0 }),
    on: () => () => {},
  } as unknown as MuniPlayer;
  const panel = new ChartOverview(player, new StudioStore(), () => true);
  panel.element.showModal = () => { panel.element.open = true; };
  panel.element.close = () => { panel.element.open = false; };
  panel.open(document.createElement('button'));
  expect(surfaces.size).toBe(1);
  const [fallback] = surfaces;
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 64;
  pack = {
    notesAtlasImage: atlas,
    notesAtlas: { image: 'atlases/notes-atlas.png', rects: { ntt_tap_04: { x: 0, y: 0, w: 64, h: 64 } } },
  } as unknown as GameAssetPack;
  vi.advanceTimersByTime(500);
  expect(fallback.width).toBe(1);
  expect(surfaces.size).toBe(3);
  const [, copy, sprite] = surfaces;
  expect(recorded.ctx.drawImage.mock.calls[0][0]).toBe(atlas);
  expect(recorded.ctx.drawImage.mock.calls.slice(1).map(([source]) => source)).toEqual([copy, copy, copy]);
  expect(copy.width).toBe(1);
  expect(sprite.height).toBe(28);
  panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect([copy.width, sprite.width]).toEqual([1, 1]);
  expect(atlas.width).toBe(64);
  expect(vi.getTimerCount()).toBe(0);
});

it('seeks from a blank chart position and detaches playback listeners and restores focus on Escape', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t0\t0\t4\t4\nTAP\t41\t0\t4\t4');
  const listeners = new Map<keyof MuniPlayerEventMap, (value: never) => void>();
  const seek = vi.fn();
  const pause = vi.fn();
  const player = {
    seek, pause, getMode: () => 'play', getChart: () => chart, getPlayOptions: () => DEFAULT_PLAY_OPTIONS, getAssetPack: () => null,
    getAudioEngine: () => ({ getMediaMs: () => 41_000, getDurationMs: () => 84_000 }),
    on: (key: keyof MuniPlayerEventMap, handler: (value: never) => void) => {
      listeners.set(key, handler);
      return () => listeners.delete(key);
    },
  } as unknown as MuniPlayer;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(recordCanvas().canvasContext);
  const panel = new ChartOverview(player, new StudioStore(), () => false);
  panel.element.showModal = () => { panel.element.open = true; };
  panel.element.close = () => { panel.element.open = false; };
  const viewport = panel.element.querySelector('.overview-viewport')!;
  Object.defineProperties(viewport, { clientWidth: { value: 1138 }, clientHeight: { value: 552 } });
  const trigger = document.createElement('button');
  document.body.append(trigger, panel.element);
  trigger.focus();
  panel.open(trigger);
  expect(listeners.has('snapshot')).toBe(true);
  expect(pause).toHaveBeenCalledOnce();
  const png = [...panel.element.querySelectorAll('button')].find((button) => button.textContent === 'PNG' || button.textContent!.includes('PNG'))!;
  expect(png.disabled).toBe(true);
  const onSeek = listeners.get('seek') as ((value: MuniPlayerEventMap['seek']) => void);
  onSeek({ curMs: 41_000 });
  const playhead = panel.element.querySelector<HTMLElement>('.overview-playhead')!;
  const left = Number(playhead.style.transform.match(/translate\(([^p]+)px/)?.[1]);
  expect(left + parseFloat(playhead.style.width) / 2).toBeCloseTo(1138 / 2);
  const legend = panel.element.querySelector<HTMLElement>('.overview-judge-legend')!;
  const judge = [...panel.element.querySelectorAll('button')].find((button) => button.textContent === legend.getAttribute('aria-label'))!;
  expect(legend.hidden).toBe(true);
  judge.click();
  expect(legend.hidden).toBe(false);
  expect(legend.textContent).toContain('JC');
  const canvas = panel.element.querySelector('canvas')!;
  canvas.focus();
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(seek).toHaveBeenCalledOnce();
  expect(seek.mock.calls[0][0]).toBeCloseTo(42_000);
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(panel.element.open).toBe(false);
  expect(listeners.size).toBe(0);
  expect(document.activeElement).toBe(trigger);
});

it('bends a slide that crosses a tempo change to match its path in time', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nBPM\t0\t192\t240\nSLD\t0\t0\t0\t4\t384\t12\t4');
  const slide = new OverviewModel(chart, 1).columns[0].ribbons.find((ribbon) => ribbon.kind === 'SLIDE')!;
  // The first half lasts 1000 ms of 1500 ms, so two thirds of the travel is done at the change.
  expect(slide.points.map(({ resTick }) => resTick)).toEqual([0, 192, 384]);
  expect(slide.points[1].lane).toBeCloseTo(8);
});
