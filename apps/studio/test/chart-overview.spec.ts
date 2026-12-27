// @vitest-environment jsdom
import { DEFAULT_PLAY_OPTIONS, JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, chartTickAtMs, parseC2s, parseSus } from '@muniplay/core';
import type { MuniPlayer, MuniPlayerEventMap } from '@muniplay/player';
import * as renderer from '@muniplay/renderer';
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
    resetTransform: vi.fn(), setTransform: vi.fn(),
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

const gradeRgb = (grade: keyof typeof JUDGE_GRADE_COLORS) =>
  `rgb(${JUDGE_GRADE_COLORS[grade].map(channel => Math.round(channel * 255)).join(',')})`;

it('draws outlined, nearly opaque pillars centred below the notes, with narrower MISS segments', () => {
  const model = new OverviewModel(parseC2s('HLD\t0\t35\t0\t10\t115\nMNE\t0\t36\t12\t4\nFLK\t0\t90\t15\t1\tL'), 1);
  const flick = model.marks.find((mark) => mark.kind === 'FLICK')!;
  model.ranges = {
    count: 3, kind: Uint8Array.of(JudgeRangeKind.GROUND, JudgeRangeKind.MINE, JudgeRangeKind.FLICK),
    tickIndex: Int32Array.of(0, 1, flick.tickIndex), noteId: Int32Array.of(0, 1, 2),
    lane: Float32Array.of(0, 12, 15), width: Float32Array.of(10, 4, 1),
    targetMs: Float64Array.of(0, 0, 0), bounds: new Float32Array(30),
  };
  model.rangeTicks = Float64Array.of(
    15, 20, 25, 30, 35, 40, 45, 50, 55, 60,
    15, 60, 60, 60, 60, 60, 60, 60, 60, 60,
    65, 70, 75, 80, 85, 90, 95, 100, 105, 110,
  );
  model.visibleRangeStarts = Float64Array.of(15, 15, 65);
  model.visibleRangeEnds = Float64Array.of(60, 60, 110);
  model.columns[0].ranges.push(0, 1, 2);
  const { ctx, canvasContext } = recordCanvas();
  const painted: Array<{ style: string; alpha: number; x: number; y: number; w: number; h: number }> = [];
  ctx.fillRect.mockImplementation((x, y, w, h) => painted.push({ style: ctx.fillStyle, alpha: ctx.globalAlpha, x, y, w, h }));
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.5, pixelScale: 1 };
  const layers = { ...NO_LAYERS, judge: true };
  drawOverview(canvasContext, model, layers, grid, area);
  const firstBand = painted.findIndex((fill) => fill.style === gradeRgb('miss'));
  const grades = ['miss', 'attack', 'justice', 'critical', 'heaven', 'critical', 'justice', 'attack', 'miss'] as const;
  const bands = painted.slice(firstBand, firstBand + 19);
  const fillColors = [...grades, 'mine' as const, ...grades].map(gradeRgb);
  expect(bands.map(({ style }) => style)).toEqual(fillColors);
  expect(bands.every(({ alpha }) => alpha === 0.95)).toBe(true);
  expect(ctx.strokeRect.mock.calls).toEqual(bands.map(({ x, y, w, h }) => [x, y, w, h]));
  expect(ctx.lineWidth * area.pixelScale).toBe(1);
  for (let i = 0; i < grades.length; i++) {
    const { x, y, w, h } = bands[i];
    expect(x + w / 2).toBeCloseTo(line.x + 5 * LANE_WIDTH);
    expect(w * area.scale).toBe(grades[i] === 'miss' ? 5 : 10);
    expect(y).toBeGreaterThan(line.y - (20 + 5 * i) * TICK_HEIGHT);
    expect(h * area.pixelScale).toBeCloseTo(i === 0 || i === 8 ? 5.5 : 6.5);
    if (i > 0) expect((bands[i - 1].y - y - h) * area.pixelScale).toBeCloseTo(1);
  }
  const mine = bands[9];
  expect(mine.x + mine.w / 2).toBeCloseTo(line.x + 14 * LANE_WIDTH);
  expect(mine.w).toBeCloseTo(4 * LANE_WIDTH * 0.3);
  expect(mine.h).toBeCloseTo(45 * TICK_HEIGHT - 3);
  expect(bands[11].x + bands[11].w / 2).toBeCloseTo(line.x + 15.5 * LANE_WIDTH);
  expect(bands[11].w * area.scale).toBe(4);
  const firstBandCall = ctx.fillRect.mock.invocationCallOrder[firstBand];
  const lastBandCall = ctx.fillRect.mock.invocationCallOrder[firstBand + bands.length - 1];
  expect(ctx.fill.mock.invocationCallOrder[0]).toBeLessThan(firstBandCall);
  const head = painted.findIndex((fill) => fill.style === NOTE_COLORS.HOLD && fill.alpha === 1);
  expect(ctx.fillRect.mock.invocationCallOrder[head]).toBeGreaterThan(lastBandCall);

  painted.length = 0;
  ctx.strokeRect.mockClear();
  drawOverview(canvasContext, model, layers, grid, { ...area, scale: 0.2, pixelScale: 0.2 });
  expect(painted.filter(({ style }) => fillColors.includes(style)).map(({ style }) => style)).toEqual([gradeRgb('mine')]);
  expect(ctx.strokeRect).toHaveBeenCalledTimes(1);

  painted.length = 0;
  drawOverview(canvasContext, model, NO_LAYERS, grid, area);
  expect(painted.some(({ style }) => fillColors.includes(style))).toBe(false);
});

it('uses a single centre-lane pillar for a note with lane-specific windows', () => {
  const model = new OverviewModel(parseC2s('CHR\t0\t48\t4\t8\tUP\nCHR\t0\t68\t6\t4\tUP'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const ranges = model.ranges!;
  const first = model.rowsForMark(model.marks[0])!;
  expect(first.map(row => ranges.lane[row])).toEqual([4, 6, 10]);
  const selected = model.columns[0].ranges.filter(row => first.includes(row));
  expect(selected).toEqual([first[1]]);
  expect(model.visibleRangeStarts[selected[0]]).toBe(model.rangeTicks[selected[0] * JUDGE_RANGE_BOUNDS]);
});

it.each([12, 16])('leaves two device pixels between same-lane pillars %i ticks apart', (gap) => {
  const model = new OverviewModel(parseC2s(`TAP\t0\t48\t4\t8\nTAP\t0\t${48 + gap}\t4\t8`), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [earlier, later] = model.columns[0].ranges;
  const actualLate = model.rangeTicks[(earlier + 1) * JUDGE_RANGE_BOUNDS - 1];
  const actualEarly = model.rangeTicks[later * JUDGE_RANGE_BOUNDS];
  expect(actualLate).toBeGreaterThanOrEqual(actualEarly);
  const seam = (actualLate + actualEarly) / 2;
  expect(model.visibleRangeEnds[earlier]).toBeCloseTo(seam);
  expect(model.visibleRangeStarts[later]).toBeCloseTo(seam);

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const seamY = playheadBounds(model.columns[0], 0, seam, grid).y;
  const pixelScale = 2;
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
    left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1.2, pixelScale,
  });
  const earlierTop = Math.min(...ctx.strokeRect.mock.calls.filter(([, y]) => y > seamY).map(([, y]) => y));
  const laterBottom = Math.max(...ctx.strokeRect.mock.calls.filter(([, y, , h]) => y + h < seamY).map(([, y, , h]) => y + h));
  const gapPixels = (earlierTop - laterBottom - ctx.lineWidth) * pixelScale;
  expect(gapPixels).toBeCloseTo(2);
});

it('draws a single right-edge air band with two device pixels at overlapping seams', () => {
  const chart = parseC2s([48, 60, 72].flatMap(tick => [
    `TAP\t0\t${tick}\t4\t8`, `AIR\t0\t${tick}\t4\t8\tTAP\tDEF`,
  ]).join('\n'));
  const model = new OverviewModel(chart, 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const ranges = model.ranges!;
  const rows = model.columns[0].ranges.filter(row => ranges.kind[row] === JudgeRangeKind.AIR);
  expect(rows).toHaveLength(3);
  const [first, second, third] = rows;
  const seams = [54, 66];
  expect(model.visibleRangeEnds[first]).toBeCloseTo(seams[0]);
  expect(model.visibleRangeStarts[second]).toBeCloseTo(seams[0]);
  expect(model.visibleRangeEnds[second]).toBeCloseTo(seams[1]);
  expect(model.visibleRangeStarts[third]).toBeCloseTo(seams[1]);
  expect(model.rangeTicks[(first + 1) * JUDGE_RANGE_BOUNDS - 1]).toBeGreaterThan(100);
  expect(model.rangeTicks[third * JUDGE_RANGE_BOUNDS]).toBeCloseTo(40);

  const { ctx, canvasContext } = recordCanvas();
  const bands: number[][] = [];
  const colours = new Set(Object.keys(JUDGE_GRADE_COLORS).map(grade => gradeRgb(grade as keyof typeof JUDGE_GRADE_COLORS)));
  const scale = 0.55;
  const grid = overviewGrid(model);
  const right = playheadBounds(model.columns[0], 0, 0, grid).x + 12 * LANE_WIDTH;
  for (const pixelScale of [scale, 0.35]) {
    const width = Math.max(2.5 / scale, 2 / pixelScale);
    ctx.fillRect.mockImplementation((x, y, w, h) => {
      if (w === width && colours.has(ctx.fillStyle)) bands.push([x, y, h, ctx.globalAlpha]);
    });
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
      left: 0, right: grid.width, top: 0, bottom: grid.height, scale, pixelScale,
    });
    expect(bands.length).toBeGreaterThanOrEqual(3);
    for (const [x, , , alpha] of bands) {
      expect(x + width).toBeCloseTo(right);
      expect(alpha).toBe(0.95);
    }
    for (const seam of seams) {
      const y = playheadBounds(model.columns[0], 0, seam, grid).y;
      expect(bands.some(([, top, h]) => top < y && top + h > y)).toBe(false);
      const earlierTop = Math.min(...bands.filter(([, top]) => top > y).map(([, top]) => top));
      const laterBottom = Math.max(...bands.filter(([, top, h]) => top + h < y).map(([, top, h]) => top + h));
      expect((earlierTop - laterBottom) * pixelScale).toBeCloseTo(2);
    }
    bands.length = 0;
  }
});

it('merges adjacent simultaneous air windows by their bounds and shares a coincident edge with Air Crush', () => {
  const chart = parseC2s([
    ...[0, 2, 4, 10].flatMap(lane => [`TAP\t0\t48\t${lane}\t2`, `AIR\t0\t48\t${lane}\t2\tTAP\tDEF`]),
    'TAP\t0\t48\t8\t2', 'ADW\t0\t48\t8\t2\tTAP\tDEF', 'ALD\t0\t48\t10\t2\t48\t5.0\t96\t10\t2\t5.0\tCYN',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const ranges = model.ranges!;
  const marks = model.marks.filter(mark => mark.resTick === 48 && (mark.kind === 'AIR' || mark.kind === 'AIR_CRUSH'));
  const rows = marks.map(mark => model.rowsForMark(mark)![0]);
  expect(rows).toHaveLength(6);
  const visible = model.columns[0].ranges.filter(row => rows.includes(row));
  expect(visible.map(row => ranges.lane[row] + ranges.width[row]).sort((a, b) => a - b)).toEqual([6, 10, 12, 12]);

  const air = visible.find(row => ranges.lane[row] === 10 && ranges.kind[row] === JudgeRangeKind.AIR)!;
  const crush = visible.find(row => ranges.kind[row] === JudgeRangeKind.AIR_CRUSH)!;
  const centre = chartTickAtMs(chart, ranges.centreMs![air]);
  expect(model.visibleRangeEnds[air]).toBeCloseTo(centre);
  expect(model.visibleRangeStarts[crush]).toBeCloseTo(centre);
  expect(model.rangeTicks[(air + 1) * JUDGE_RANGE_BOUNDS - 1]).toBeGreaterThan(centre);
  expect(model.rangeTicks[crush * JUDGE_RANGE_BOUNDS]).toBeLessThan(centre);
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
      [atlas, 14, 7, 8, 30, 0, 0, 9, 32],
      [atlas, 22, 7, 64, 30, 9, 0, target - 18, 32],
      [atlas, 86, 7, 8, 30, target - 9, 0, 9, 32],
    ]);
  }
});

it('bounds cached canvases, draws procedural notes without assets and uses blocks below 1.2 device pixels', () => {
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
  expect(whiteLine[0]).toBeCloseTo(13.44);
  expect(whiteLine[1]).toBeCloseTo(14.4);
  expect(whiteLine[2]).toBeCloseTo(45.12);
  expect(whiteLine[3]).toBeCloseTo(3.52);

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 };
  const line = playheadBounds(model.columns[0], 0, first.resTick, grid);
  drawOverview(canvasContext, model, NO_LAYERS, grid, area, sprites);
  expect(ctx.drawImage).toHaveBeenCalledTimes(3);
  const sprite = sprites.get(first)!;
  expect(ctx.drawImage).toHaveBeenCalledWith(sprite, line.x, line.y - 8, LANE_WIDTH * 4, 16);
  ctx.drawImage.mockClear();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, scale: 0.07 }, sprites);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  expect(ctx.fillRect).toHaveBeenCalledWith(line.x, line.y - 8, LANE_WIDTH * 4, 16);
  expect(createContext).toHaveBeenCalledTimes(2);
  sprites.clear();
  expect(sprite.width).toBe(1);
  expect(sprites.get(first)).toBeNull();
});

it('centres dense notes and shares their bounds with the playhead and hit test', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4\nTAP\t0\t4\t0\t4\nTAP\t0\t12\t8\t4'), 1);
  const [first, next, separate] = model.marks;
  expect(first.height).toBeCloseTo(5.4);
  expect(next.height).toBe(first.height);
  expect(separate.height).toBe(16);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, first.resTick, grid);
  expect(hitOverview(model, line.x + 30, line.y - 2.5, grid, 5)?.mark).toBe(first);
  expect(hitOverview(model, line.x + 30, line.y - 6 + 2.5, grid, 5)?.mark).toBe(next);
});

it('keeps official TAP, FLICK and ExTAP visible and separated across 1/32 and 1/24 gaps', () => {
  const model = new OverviewModel(parseC2s([
    'ALD\t0\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN', 'SLD\t0\t0\t0\t4\t96\t0\t4',
    'TAP\t0\t48\t0\t4', 'FLK\t0\t60\t0\t4\tR', 'CHR\t0\t76\t0\t4\tUP',
  ].join('\n')), 2);
  const grid = overviewGrid(model);
  const scale = 552 / grid.height;
  const sprites = new OverviewSprites();
  const atlas = atlasCanvas();
  const official = new Set<HTMLCanvasElement>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const { ctx, canvasContext } = recordCanvas();
    ctx.drawImage.mockImplementation((source) => { if (source === atlas) official.add(this); });
    return canvasContext;
  });
  const rect = { x: 0, y: 0, w: 64, h: 64 };
  const pack = { notesAtlas: { rects: {
    ntt_tap_04: rect, ntt_flick_04: rect, ntt_extap_04: rect, ntt_airlad_bar_04: rect,
  } } } as unknown as GameAssetPack;
  sprites.prepare(model.marks, pack, atlas);
  sprites.prepareRibbons(model.ribbons);
  const { ctx, canvasContext } = recordCanvas();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale }, sprites);
  const [tap, flick, ex] = model.marks.filter((mark) => mark.kind === 'TAP' || mark.kind === 'FLICK' || mark.kind === 'EXTAP');
  const crush = model.marks.find((mark) => mark.kind === 'AIR_CRUSH' && mark.resTick === tap.resTick)!;
  const indices = [crush, tap, flick, ex].map(mark => {
    const sprite = sprites.get(mark);
    expect(official).toContain(sprite);
    return ctx.drawImage.mock.calls.findIndex(([source]) => source === sprite);
  });
  expect(indices[0]).toBeGreaterThanOrEqual(0);
  for (let i = 1; i < indices.length; i++) expect(indices[i]).toBeGreaterThan(indices[i - 1]);
  for (const index of indices.slice(1)) expect(ctx.drawImage.mock.calls[index][4] * scale).toBeGreaterThan(7);
  for (let i = 2; i < indices.length; i++) {
    const [, , y, , height] = ctx.drawImage.mock.calls[indices[i]];
    expect(y + height).toBeLessThan(ctx.drawImage.mock.calls[indices[i - 1]][2]);
  }
  const line = playheadBounds(model.columns[0], 0, tap.resTick, grid);
  expect(hitOverview(model, line.x + 3 * LANE_WIDTH, line.y, grid, scale)?.mark).toBe(tap);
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
  expect([upX, upY, upW, upH]).toEqual([upLine.x + 31.5, upLine.y - 26.5, 27, 18]);
  expect([downX, downY, downW, downH]).toEqual([downLine.x + 40.5, downLine.y - 26.5, 27, 18]);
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

it('reuses the cyan slide and warm hold gradients and draws the centreline along a narrowing slide', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t0\t0\t12\t96\t8\t4\nHLD\t0\t0\t12\t2\t120'), 1);
  const baked = recordCanvas();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites();
  sprites.prepareRibbons(model.ribbons);
  const slide = sprites.ribbonProfile('SLIDE')!;
  const hold = sprites.ribbonProfile('HOLD')!;
  expect(baked.gradient.addColorStop.mock.calls).toEqual([
    [0, '#a15dd98c'], [0.08, '#ffda5a98'], [0.92, '#fb903e98'], [1, '#924de78c'],
    [0, '#a15dd98c'], [0.08, '#27daec88'], [0.92, '#27daec88'], [1, '#924de78c'],
  ]);

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const alphas: number[] = [];
  ctx.drawImage.mockImplementation(() => alphas.push(ctx.globalAlpha));
  for (const judge of [false, true]) {
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: judge ? 3 : 1 }, sprites);
  }
  expect(alphas).toEqual([1, 1, 1, 1]);
  const slides = ctx.drawImage.mock.calls.filter(([source]) => source === slide);
  expect(slides).toEqual(Array(2).fill([slide, line.x, line.y - 96 * TICK_HEIGHT, FIELD_WIDTH, 96 * TICK_HEIGHT]));
  expect(ctx.drawImage.mock.calls.filter(([source]) => source === hold)).toHaveLength(2);
  expect(ctx.moveTo).toHaveBeenCalledWith(line.x + 6 * LANE_WIDTH, line.y);
  expect(ctx.lineTo).toHaveBeenCalledWith(line.x + 10 * LANE_WIDTH, line.y - 96 * TICK_HEIGHT);
  expect(ctx.clip).toHaveBeenCalledTimes(6);
  expect(getContext).toHaveBeenCalledTimes(2);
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
  expect(sprite?.height).toBe(32);
  expect(tile.ctx.drawImage.mock.calls.some(([source]) => source === sprite)).toBe(true);
  expect(getContext).toHaveBeenCalledTimes(3);
});

function assetPanel(chartText: string, initialPack: GameAssetPack | null) {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
  const field = recordCanvas();
  const baked = recordCanvas();
  let chart = parseC2s(chartText);
  let pack = initialPack;
  let refreshChart: () => void;
  const player = {
    getMode: () => 'auto', getChart: () => chart, getAssetPack: () => pack, getAudioEngine: () => ({ getMediaMs: () => 0 }),
    on: (key: string, listener: () => void) => {
      if (key === 'load') refreshChart = listener;
      return () => {};
    },
  } as unknown as MuniPlayer;
  const panel = new ChartOverview(player, new StudioStore(), () => true);
  panel.element.showModal = () => { panel.element.open = true; };
  panel.element.close = () => { panel.element.open = false; };
  const viewport = panel.element.querySelector('.overview-viewport')!;
  Object.defineProperties(viewport, { clientWidth: { value: 1138 }, clientHeight: { value: 552 } });
  const canvas = panel.element.querySelector('canvas')!;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return this === canvas ? field.canvasContext : baked.canvasContext;
  });
  const origin = document.createElement('button');
  return {
    field, baked,
    open: () => panel.open(origin),
    close: () => panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
    setPack: (next: GameAssetPack) => { pack = next; },
    setChart: (text: string) => { chart = parseC2s(text); refreshChart(); },
    paint: () => {
      field.ctx.drawImage.mockClear();
      const callback = frame;
      frame = undefined;
      callback?.(0);
      return field.ctx.drawImage.mock.calls.map(([source]) => source as HTMLCanvasElement);
    },
  };
}

function testPack(baseUrl: string, notesAtlasImage?: HTMLCanvasElement): GameAssetPack {
  return {
    baseUrl, notesAtlasImage,
    notesAtlas: { image: 'notes.png', rects: {
      ntt_tap_04: { x: 0, y: 0, w: 64, h: 64 },
      ntt_flick_04: { x: 64, y: 0, w: 64, h: 64 },
    } },
  } as unknown as GameAssetPack;
}

function atlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  return canvas;
}

function deferredImage() {
  let resolve!: (image: CanvasImageSource) => void;
  const promise = new Promise<CanvasImageSource>((receive) => { resolve = receive; });
  return { promise, resolve };
}

it('shows the grid and ribbons while decoding and reuses cropped sprites on reopen', async () => {
  const decode = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage').mockReturnValue(decode.promise);
  const panel = assetPanel('TAP\t0\t0\t0\t4\nHLD\t0\t48\t4\t4\t96', testPack('/pack'));
  panel.open();
  const pending = panel.paint();
  expect(panel.field.ctx.fillRect).toHaveBeenCalled();
  expect(pending.map(surface => [surface.width, surface.height])).toEqual([[2, 128]]);
  await vi.advanceTimersByTimeAsync(599);
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();

  const decoded = atlasCanvas();
  decode.resolve(decoded);
  await vi.advanceTimersByTimeAsync(0);
  const sprites = panel.paint();
  const official = sprites.find(surface => surface.height === 32)!;
  expect(sprites).toHaveLength(4);
  expect(panel.baked.ctx.drawImage.mock.calls.every(([image]) => image === decoded)).toBe(true);
  expect([decoded.width, decoded.height]).toEqual([1, 1]);

  panel.close();
  expect(official.width).toBe(72);
  expect(vi.getTimerCount()).toBe(0);
  panel.baked.ctx.drawImage.mockClear();
  panel.open();
  expect(panel.paint()).toContain(official);
  expect(load).toHaveBeenCalledExactlyOnceWith('/pack/notes.png', expect.any(AbortSignal));
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();
  panel.close();
});

it('draws procedural notes immediately without a pack and adopts a late ready pack while paused', () => {
  const panel = assetPanel('TAP\t0\t0\t0\t4', null);
  panel.open();
  const [fallback] = panel.paint();
  expect([fallback.width, fallback.height]).toEqual([72, 32]);
  const atlas = atlasCanvas();
  panel.setPack(testPack('/pack', atlas));
  vi.advanceTimersByTime(500);
  const [official] = panel.paint();
  expect(fallback.width).toBe(1);
  expect(official.width).toBe(72);
  const [copy] = panel.baked.ctx.drawImage.mock.calls[1];
  expect(panel.baked.ctx.drawImage.mock.calls[0][0]).toBe(atlas);
  expect([copy.width, atlas.width]).toEqual([1, 128]);
  panel.close();
});

it('keeps the initial grid visible through the fallback delay if the note sheet fails to decode', async () => {
  vi.spyOn(renderer, 'loadCanvasImage').mockRejectedValue(new Error('decode failed'));
  const panel = assetPanel('TAP\t0\t0\t0\t4', testPack('/pack'));
  panel.open();
  expect(panel.paint()).toEqual([]);
  await vi.advanceTimersByTimeAsync(599);
  expect(panel.paint()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(panel.paint()).toHaveLength(1);
  panel.close();
});

it('falls back at 600ms and ignores obsolete decodes across chart, pack and dialog changes', async () => {
  const first = deferredImage();
  const second = deferredImage();
  const third = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage')
    .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
  const panel = assetPanel('TAP\t0\t0\t0\t4', testPack('/first'));
  panel.open();
  expect(panel.paint()).toEqual([]);
  vi.advanceTimersByTime(599);
  expect(panel.paint()).toEqual([]);
  vi.advanceTimersByTime(1);
  const [fallback] = panel.paint();
  expect(fallback.width).toBe(72);

  panel.setChart('FLK\t0\t48\t0\t4\tR');
  expect(load).toHaveBeenCalledTimes(1);
  expect(panel.paint()).toHaveLength(1);
  panel.setPack(testPack('/second'));
  const stale = atlasCanvas();
  first.resolve(stale);
  await vi.advanceTimersByTimeAsync(0);
  expect(stale.width).toBe(1);
  expect(panel.paint()).toEqual([]);
  expect(load.mock.calls.map(([url]) => url)).toEqual(['/first/notes.png', '/second/notes.png']);

  panel.close();
  expect(load.mock.calls[1][1]?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  panel.open();
  const closedDecode = atlasCanvas();
  second.resolve(closedDecode);
  await vi.advanceTimersByTimeAsync(0);
  expect(closedDecode.width).toBe(1);
  expect(panel.paint()).toEqual([]);
  const current = atlasCanvas();
  third.resolve(current);
  await vi.advanceTimersByTimeAsync(0);
  expect(panel.paint()).toHaveLength(1);
  expect(panel.baked.ctx.drawImage.mock.calls.filter(([source]) => source === stale || source === closedDecode)).toHaveLength(0);
  expect(panel.baked.ctx.drawImage.mock.calls.find(([source]) => source === current)?.[1]).toBe(64);
  panel.close();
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
  expect(legend.textContent).toBe('JHVJCJUSTICEATTACKMISS');
  const swatches = Array.from(legend.querySelectorAll<HTMLElement>('span > i'));
  expect(swatches.map(swatch => swatch.style.backgroundColor.replaceAll(' ', '')))
    .toEqual(['heaven', 'critical', 'justice', 'attack', 'miss'].map(grade => gradeRgb(grade as keyof typeof JUDGE_GRADE_COLORS)));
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
