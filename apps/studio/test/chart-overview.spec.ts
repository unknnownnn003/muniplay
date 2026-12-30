// @vitest-environment jsdom
import {
  buildSlidePlan, DEFAULT_PLAY_OPTIONS, JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, MS_PER_FRAME, SPACE, calcPosZ, findChartColumn,
  getDcmMultiplier, getEffectiveDeltaFrame, layoutChartColumns, parseC2s, parseSus, resolveSpeedValue, transformChartMirror,
  JudgeGrade, type PlayOptions, type SlideRoute, type SlideVerdict,
} from '@muniplay/core';
import type { MuniPlayer, MuniPlayerEventMap } from '@muniplay/player';
import * as renderer from '@muniplay/renderer';
import type { GameAssetPack } from '@muniplay/renderer';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  COLUMN_WIDTH, FIELD_LEFT, FIELD_WIDTH, INSET, TICK_HEIGHT, drawOverview, gradeFill, gradeInk, hitOverview, overviewGrid, playheadBounds, prioritizeOverviewRibbonBakes,
} from '@muniplay/overview/draw.js';
import { exportChartOverview, fitOverviewBitmap, planOverviewPng } from '@muniplay/overview/export.js';
import { layoutOverviewColumns } from '@muniplay/overview/columns.js';
import { OverviewHitStack } from '@muniplay/overview/hit-stack.js';
import { OVERVIEW_FONT_FAMILY, OverviewModel, arrowSpan, markCenter } from '@muniplay/overview/model.js';
import { layoutGroundFills } from '@muniplay/overview/ranges.js';
import { slideInstructions, slideMissText } from '@muniplay/overview/slide-copy.js';
import { OverviewSlideEditor } from '@muniplay/overview/slide-editor.js';
import { OverviewSlideGuide } from '@muniplay/overview/slide-guide.js';
import type { SlidePlan, SlidePlanStep } from '@muniplay/core';
import { SlidePlot, slideX } from '@muniplay/overview/slide-plot.js';
import { drawSlideContact, replaceSlideContact, slideMediaOffset, SlideHistory } from '@muniplay/overview/slide-route.js';
import { OverviewSlideService, loadSlideEngine } from '@muniplay/overview/slide-service.js';
import { formatOverviewFraction } from '@muniplay/overview/rhythm.js';
import { LANE_WIDTH, NOTE_COLORS, OverviewSprites, markColor, overviewSpriteFamily } from '@muniplay/overview/sprites.js';
import { overviewDetail } from '@muniplay/overview/detail.js';
import { ChartOverview } from '../src/panels/chart-overview.js';
import { chartOverviewText } from '@muniplay/overview';
import type { StudioLocale } from '../src/i18n/index.js';
import { StudioStore } from '../src/store.js';
import * as fileSave from '../src/ui/save-file.js';

beforeAll(loadSlideEngine);

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NO_LAYERS = { rhythm: false, measures: false, tempo: false, lanes: false, groups: false, judge: false, density: false, ticks: false };

function recordCanvas() {
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: 'start',
    drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), strokeText: vi.fn(), strokeRect: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * Number(ctx.font.match(/([\d.]+)px/)?.[1]) * 0.6 })),
    save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    translate: vi.fn(), scale: vi.fn(), createLinearGradient: vi.fn(() => gradient),
    resetTransform: vi.fn(), setTransform: vi.fn(), transform: vi.fn(), setLineDash: vi.fn(),
  };
  return { ctx, gradient, canvasContext: ctx as unknown as CanvasRenderingContext2D };
}

function pixelData(width: number, height: number): ImageData {
  return { width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' };
}

function stackMarks(hits: OverviewHitStack) {
  return Array.from({ length: hits.count }, (_, i) => hits.markAt(i));
}

it('draws aligned ticks for every visible moment and emphasizes changes in note values', () => {
  const chart = parseC2s([
    'TAP\t0\t0\t0\t4', 'TAP\t0\t12\t4\t4', 'TAP\t0\t24\t8\t4', 'TAP\t0\t36\t12\t4',
    'FLK\t1\t0\t0\t4\tR', 'FLK\t1\t48\t4\t4\tL',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  const { ctx, canvasContext } = recordCanvas();
  const fills: string[] = [];
  const labels: Array<{ text: string; y: number; ink: string }> = [];
  ctx.fillText.mockImplementation((text, _, y) => labels.push({ text, y, ink: ctx.fillStyle }));
  const rectangles = trackFills(ctx);
  ctx.fill.mockImplementation(() => fills.push(ctx.fillStyle));
  const layers = { ...NO_LAYERS, rhythm: true };
  const grid = overviewGrid(model);
  const area = { left: 0, right: COLUMN_WIDTH, top: 0, bottom: grid.height };
  const field = playheadBounds(model.columns[0], 0, 0, grid);
  for (const scale of [0.43, 0.8]) {
    labels.length = rectangles.length = 0;
    drawOverview(canvasContext, model, layers, grid, { ...area, scale });
    const ticks = rectangles.filter(({ x }) => x === (field.x + FIELD_WIDTH) * scale + 1);
    expect(ticks.map(({ y }) => y + 0.5)).toEqual([0, 12, 24, 36].map(tick => (field.y - tick * TICK_HEIGHT) * scale));
    expect(ticks.map(({ w }) => w)).toEqual([3, 2, 2, 3]);
    expect(labels.map(({ text }) => text)).toEqual(scale < 0.5 ? ['1/32'] : ['1/32', '1/32', '1/32', '29/32']);
    expect(labels.every(({ y }) => ticks.some(tick => tick.y + 0.5 === y))).toBe(true);
    if (scale >= 0.5) {
      expect(labels[0].ink).toBe(labels[3].ink);
      expect(labels[1].ink).toBe(labels[2].ink);
      expect(labels[1].ink).not.toBe(labels[0].ink);
    }
  }
  expect(fills).toContain(NOTE_COLORS.TAP);
  expect(fills).toContain(NOTE_COLORS.FLICK);
  expect(ctx.measureText).not.toHaveBeenCalled();
  expect(TICK_HEIGHT * chart.header.resolution / FIELD_WIDTH).toBe(4);
});

it.each([0.12, 0.48, 1.7])('keeps fixed-size grid labels inside their own gutters at scale %s', (scale) => {
  const chart = parseC2s([
    'BPM\t0\t0\t120', 'SFL\t0\t24\t128\t1.5', 'BPM\t1\t0\t180',
    'TAP\t0\t0\t0\t4', 'TAP\t0\t24\t4\t4', 'TAP\t1\t0\t8\t4', 'TAP\t1\t24\t12\t4',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const labels: { text: string; left: number; right: number; y: number; size: number }[] = [];
  ctx.fillText.mockImplementation((text, x, y, maxWidth) => {
    const size = Number(ctx.font.match(/([\d.]+)px/)?.[1]);
    const width = Math.min(text.length * size * 0.6, maxWidth);
    const left = ctx.textAlign === 'right' ? x - width : x;
    labels.push({ text, left, right: left + width, y, size });
  });
  drawOverview(canvasContext, model, { ...NO_LAYERS, measures: true, tempo: true, density: true, rhythm: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale });
  expect(grid.width).toBeLessThan(2 * 272 + 56);
  expect(COLUMN_WIDTH - FIELD_WIDTH).toBeLessThan(110);
  if (scale === 0.12) {
    expect(labels).toHaveLength(0);
    return;
  }
  for (let i = 0; i < model.columns.length; i++) {
    const line = playheadBounds(model.columns[i], i, model.columns[i].startTick, grid);
    const start = (INSET + i * COLUMN_WIDTH) * scale;
    const end = start + COLUMN_WIDTH * scale;
    const column = labels.filter(label => label.left >= start && label.left < end);
    const left = line.x * scale;
    const right = (line.x + FIELD_WIDTH) * scale;
    expect(line.x).toBe(INSET + i * COLUMN_WIDTH + FIELD_LEFT);
    expect(column).toContainEqual(expect.objectContaining({ text: String(i), y: line.y * scale, size: 11 }));
    expect(column.some(label => label.text.includes(i === 0 ? '120' : '180') && label.size === 10 && label.y === line.y * scale)).toBe(true);
    expect(column.some(label => label.left > right)).toBe(true);
    for (const label of column) {
      expect(label.right).toBeLessThanOrEqual(label.left < left ? left : end);
      expect(label.left < left || label.left >= right).toBe(true);
      for (const other of column) {
        if (other === label || label.left >= other.right || other.left >= label.right) continue;
        expect(Math.abs(label.y - other.y)).toBeGreaterThanOrEqual((label.size + other.size) / 2);
      }
    }
  }
  expect(labels.every(({ left }) => left >= INSET * scale)).toBe(true);
  expect(labels.some(({ text }) => text.includes('×'))).toBe(false);
  expect(ctx.measureText).not.toHaveBeenCalled();
});

it('hits the curved width-changing portion of a SUS slide across a column break', () => {
  const chart = parseSus(['#00030a: 1400', '#00038a: 0048', '#00130a: 0024'].join('\n'));
  const model = new OverviewModel(chart, 1);
  expect(model.columns).toHaveLength(2);
  expect(model.columns[0].ribbons[0].points)
    .toEqual(chart.notes[0].slideNodes!.map(({ resTick, lane, width }) => ({ resTick, lane, width })));
  const ribbon = model.columns[1].ribbons[0];
  const point = ribbon.points.find((entry) => entry.resTick > 400 && entry.resTick < 530)!;
  expect(point.width).toBeGreaterThan(4);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[1], 1, point.resTick, grid);
  const x = line.x + (point.lane + point.width * 0.6) * line.width / 16;
  expect(hitOverview(model, x, line.y, grid, 4)?.mark).toMatchObject({ kind: 'SLIDE' });
});

it('draws crossing ribbons, timing windows and beats through the seam while keeping labels in the main columns', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'BPM\t1\t0\t180', 'MET\t1\t0\t16\t16',
    'HLD\t0\t312\t0\t2\t144', 'SLD\t0\t312\t3\t2\t144\t5\t2',
    'TAP\t0\t360\t8\t4', 'AHD\t0\t360\t8\t4\tTAP\t96\tDEF',
    'TAP\t1\t0\t12\t4', 'TAP\t1\t24\t12\t4', 'TAP\t2\t48\t12\t4',
  ].join('\n')), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [first, second, last] = model.columns;
  const grid = overviewGrid(model);
  const seam = first.endTick;
  const upper = playheadBounds(first, 0, seam, grid);
  const lower = playheadBounds(second, 1, seam, grid);
  const span = 384 * 0.08 * TICK_HEIGHT;
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const bodies = vi.fn();
  const shadeRects: number[][] = [];
  let pathStart = 0;
  ctx.beginPath.mockImplementation(() => { pathStart = ctx.rect.mock.calls.length; });
  ctx.fill.mockImplementation(() => {
    bodies(ctx.fillStyle);
    if (ctx.fillStyle === 'rgba(11, 15, 23, 0.42)') shadeRects.push(...ctx.rect.mock.calls.slice(pathStart));
  });
  const focus = model.marks.find(mark => mark.kind === 'TAP' && mark.resTick === seam)!;
  const scale = 2;
  drawOverview(canvasContext, model, { ...NO_LAYERS, rhythm: true, measures: true, lanes: true, judge: true, density: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale, focusedMark: focus });

  expect(first.contextStart).toBe(first.startTick);
  expect(last.contextEnd).toBe(last.endTick);
  expect(upper.y - playheadBounds(first, 0, first.contextEnd, grid).y).toBeCloseTo(span);
  expect(playheadBounds(second, 1, second.contextStart, grid).y - lower.y).toBeCloseTo(span);
  for (const [line, top, bottom] of [[upper, upper.y - span, upper.y], [lower, lower.y, lower.y + span]] as const) {
    const [, shadeY, , shadeH] = shadeRects.find(([x, y, w]) => x === line.x && w === FIELD_WIDTH && Math.abs(y - top) < 1e-6)!;
    expect(shadeY).toBeCloseTo(top);
    expect(shadeY + shadeH).toBeCloseTo(bottom);
    expect(fills.filter(fill => fill.x === line.x && fill.color === '#657b96' && Math.abs(fill.y + 0.65 - line.y) < 1e-6))
      .toHaveLength(1);
    const highlight = fills.filter(fill => fill.alpha === FOCUS_ALPHA && fill.x === line.x + 12 * LANE_WIDTH);
    expect(Math.min(...highlight.map(fill => fill.y))).toBeLessThan(line.y);
    expect(Math.max(...highlight.map(fill => fill.y + fill.h))).toBeGreaterThan(line.y);
    expect(ctx.rect.mock.calls.some(([x, y, w, h]) => x === line.x && w === FIELD_WIDTH && y < line.y && y + h > line.y))
      .toBe(true);
  }
  expect(bodies).toHaveBeenCalledWith('#ca834b');
  expect(bodies).toHaveBeenCalledWith('#409dae');
  expect(bodies).toHaveBeenCalledWith('#8fe01c');
  const beats = fills.filter(fill => fill.color === '#42556d' && fill.x === upper.x && fill.y < upper.y);
  expect(beats).toHaveLength(1);
  expect(beats[0].y + 0.4).toBeCloseTo(upper.y - 16 * TICK_HEIGHT);
  const measures = ctx.fillText.mock.calls.filter(([, x]) => (x + 3.5 - upper.x * scale) % (COLUMN_WIDTH * scale) === 0);
  expect(measures.map(([text]) => text)).toEqual(['0', '1', '2']);
  expect(ctx.fillText.mock.calls.some(([, x, y]) => x >= upper.x * scale && x < lower.x * scale && y < upper.y * scale)).toBe(false);
});

it.each(['flat', 'official'] as const)('shades whole marks by column ownership with the %s skin', (skin) => {
  const model = new OverviewModel(parseC2s([
    'HLD\t0\t312\t0\t4\t144', 'TAP\t1\t0\t0\t4', 'ALD\t1\t0\t0\t4\t48\t5\t96\t0\t4\t5\tCYN',
    'TAP\t0\t336\t4\t4', 'AHD\t0\t336\t4\t4\tTAP\t48\tDEF',
    'TAP\t0\t360\t8\t4', 'AHD\t0\t360\t8\t4\tTAP\t96\tDEF',
    'TAP\t0\t378\t12\t4', 'AUR\t0\t378\t12\t4\tTAP\tDEF',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const seam = model.columns[1].startTick;
  const [tap, frame, action] = ['TAP', 'AIR_CRUSH', 'AIR_HOLD'].map(kind =>
    model.marks.find(mark => mark.resTick === seam && mark.kind === kind)!);
  const sprites = new OverviewSprites();
  if (skin === 'official') {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(recordCanvas().canvasContext);
    const pack = testPack('/pack');
    pack.notesAtlas.rects.ntt_ahact_04 = pack.notesAtlas.rects.ntt_tap_04;
    sprites.prepare(model.marks, pack, atlasCanvas());
    model.setSkin(skin);
  }
  expect(frame.framesNote).toBe(true);

  for (const i of [0, 1]) {
    const { x, y } = playheadBounds(model.columns[i], i, seam, grid);
    const { ctx, canvasContext } = recordCanvas();
    const paint: string[] = [];
    let pathStart = 0;
    let shadeRects: number[][] = [];
    const airLine = '#6dff0b';
    ctx.beginPath.mockImplementation(() => { pathStart = ctx.rect.mock.calls.length; });
    ctx.stroke.mockImplementation(() => { if (ctx.strokeStyle === airLine) paint.push('air ribbon'); });
    ctx.fillRect.mockImplementation(() => {
      if (ctx.fillStyle === NOTE_COLORS.AIR_CRUSH) paint.push('frame edge');
    });
    ctx.fill.mockImplementation(() => {
      if (ctx.fillStyle === 'rgba(11, 15, 23, 0.42)') {
        expect(ctx.globalAlpha).toBe(1);
        shadeRects = ctx.rect.mock.calls.slice(pathStart);
        paint.push('field wash');
      }
      const px = ctx.moveTo.mock.lastCall?.[0];
      if (ctx.fillStyle === NOTE_COLORS.TAP && px < x + 4 * LANE_WIDTH) paint.push('tap');
      if (ctx.fillStyle === NOTE_COLORS.AIR && px >= x + 12 * LANE_WIDTH) paint.push('arrow');
      if (ctx.fillStyle === NOTE_COLORS.AIR_HOLD) paint.push('action');
    });
    ctx.drawImage.mockImplementation((surface, _sx, _sy, _sw, _sh, xDest, yDest, _w, h) => {
      if (xDest >= x + 8 * LANE_WIDTH) return;
      expect(yDest).toBeLessThan(y);
      expect(yDest + h).toBeGreaterThan(y);
      const mark = xDest < x + 4 * LANE_WIDTH ? tap : action;
      expect(surface).toBe(sprites.get(mark)?.surface);
      if (mark === action) expect(yDest + h / 2).toBeCloseTo(y);
      paint.push(mark === tap ? 'tap' : 'action');
    });
    drawOverview(canvasContext, model, NO_LAYERS, grid,
      { left: x, right: x + FIELD_WIDTH, top: y - 13, bottom: y + 13, scale: 2, pixelOffsetY: 0.37 }, sprites);

    expect(paint.filter(part => part !== 'air ribbon' && part !== 'frame edge')).toEqual(i === 0
      ? ['tap', 'action', 'field wash', 'arrow'] : ['arrow', 'field wash', 'tap', 'action']);
    const washAt = paint.indexOf('field wash');
    const tapAt = paint.indexOf('tap');
    const actionAt = paint.indexOf('action');
    const edges = paint.flatMap((part, order) => part === 'frame edge' ? [order] : []);
    expect(edges).toHaveLength(4);
    expect(edges.every(order => order > tapAt && (i === 0 ? order < washAt : order > washAt))).toBe(true);
    expect(paint.slice(tapAt + 1, actionAt)).toContain('air ribbon');
    expect(paint.slice(i === 0 ? washAt + 1 : 0, i === 0 ? paint.indexOf('arrow') : washAt)).toContain('air ribbon');
    expect(shadeRects.filter(([, , w]) => w === FIELD_WIDTH)).toHaveLength(1);
    const spill = shadeRects.filter(([, , w]) => w < FIELD_WIDTH);
    if (i === 0) {
      expect(spill.filter(([left, top, , h]) => left < x + 4 * LANE_WIDTH && top === y && h >= 3.5)).toHaveLength(2);
      expect(spill.some(([left, top, , h]) => left >= x + 4 * LANE_WIDTH && top === y && h >= 3.5)).toBe(true);
    } else {
      expect(spill).toHaveLength(1);
      expect(spill[0][0]).toBeGreaterThan(x + 11 * LANE_WIDTH);
      expect(spill[0][1]).toBeLessThan(y);
      expect(spill[0][1] + spill[0][3]).toBeCloseTo(y);
    }
  }
});

it.each(['flat', 'official'] as const)('paints and hits notes with the %s skin when only the extension is onscreen', (skin) => {
  const model = new OverviewModel(parseC2s('TAP\t0\t360\t4\t4\nTAP\t1\t24\t8\t4\nTAP\t2\t48\t4\t4'), 1);
  const grid = overviewGrid(model, 0.15);
  expect(grid.columnsPerRow).toBe(1);
  const [before, after] = model.marks;
  const sprites = new OverviewSprites();
  if (skin === 'official') {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(recordCanvas().canvasContext);
    sprites.prepare(model.marks, testPack('/pack'), atlasCanvas());
    model.setSkin(skin);
  }
  for (const [i, mark] of [[0, after], [1, before]] as const) {
    const line = playheadBounds(model.columns[i], i, mark.resTick, grid);
    const { ctx, canvasContext } = recordCanvas();
    const paint: string[] = [];
    ctx.fill.mockImplementation(() => paint.push(ctx.fillStyle));
    const { x, y } = line;
    drawOverview(canvasContext, model, NO_LAYERS, grid, { left: x, right: x + FIELD_WIDTH, top: y - 4, bottom: y + 4, scale: 2 }, sprites);
    if (skin === 'official') {
      const surface = sprites.get(mark)!.surface;
      expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(surface, 0, expect.any(Number), surface.width, expect.any(Number),
        x + mark.lane * LANE_WIDTH + 0.25, Math.round((y - 4.5) * 2) / 2, 4 * LANE_WIDTH - 0.5, 9);
    } else {
      expect(paint).toEqual([NOTE_COLORS.TAP, 'rgba(11, 15, 23, 0.42)']);
    }
    expect(hitOverview(model, x + (mark.lane + 2) * LANE_WIDTH, y, grid, 2, 2, 2, 0, sprites)?.mark).toBe(mark);
    expect(hitOverview(model, x + 2 * LANE_WIDTH, y, grid, 2)).toEqual({ resTick: mark.resTick });
    const outer = i === 0 ? model.columns[i].contextEnd + 1 : model.columns[i].contextStart - 1;
    expect(hitOverview(model, x + 2 * LANE_WIDTH, playheadBounds(model.columns[i], i, outer, grid).y, grid, 2)).toBeNull();
  }
});

it('paints contextual spill when panned just inside the seam and skips it deeper in the main column', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t378\t4\t4\nAUR\t0\t378\t4\t4\tTAP\tDEF\nTAP\t1\t192\t0\t4'), 1);
  const grid = overviewGrid(model);
  const column = model.columns[1];
  const seam = playheadBounds(column, 1, column.startTick, grid);
  const middle = playheadBounds(column, 1, column.startTick + 192, grid);
  const { ctx, canvasContext } = recordCanvas();
  const paint: string[] = [];
  ctx.fill.mockImplementation(() => paint.push(ctx.fillStyle));
  const area = { left: seam.x, right: seam.x + FIELD_WIDTH, scale: 2 };
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, top: seam.y - 8, bottom: seam.y - 1 });
  expect(paint).toEqual([NOTE_COLORS.AIR, 'rgba(11, 15, 23, 0.42)']);
  expect(ctx.rect.mock.lastCall?.[2]).toBeLessThan(FIELD_WIDTH);

  paint.length = 0;
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, top: middle.y - 8, bottom: middle.y + 8 });
  expect(paint).toEqual([NOTE_COLORS.TAP]);
});

it('keeps ink spill from eligible marks without admitting notes beyond a four-tick neighbor', () => {
  const model = new OverviewModel(parseC2s([
    'MET\t1\t0\t96\t1', 'MET\t1\t4\t4\t4', 'TAP\t1\t4\t0\t4', 'AUR\t1\t4\t0\t4\tTAP\tDEF',
    'TAP\t0\t288\t12\t4', 'AHD\t0\t288\t12\t4\tTAP\t100\tDEF', 'TAP\t1\t6\t8\t4',
  ].join('\n')), 1);
  model.useColumns(layoutOverviewColumns(layoutChartColumns(model.layout, 1), model.layout.measures));
  const [first, short, third] = model.columns;
  expect(short.endTick - short.startTick).toBe(4);
  expect(first.contextEnd).toBe(short.endTick);
  const grid = overviewGrid(model);
  const edge = playheadBounds(first, 0, first.contextEnd, grid);
  const { ctx, canvasContext } = recordCanvas();
  const ink: string[] = [];
  ctx.fill.mockImplementation(() => ink.push(ctx.fillStyle));
  drawOverview(canvasContext, model, NO_LAYERS, grid,
    { left: edge.x, right: edge.x + FIELD_WIDTH, top: edge.y - 22, bottom: edge.y + 5, scale: 2 });
  expect(ink.filter(color => color === NOTE_COLORS.TAP)).toHaveLength(1);
  expect(ink).toContain(NOTE_COLORS.AIR);
  expect(ink).toContain(NOTE_COLORS.AIR_HOLD);
  const arrow = model.marks.find(mark => mark.resTick === first.contextEnd && mark.style === 'arrow')!;
  const action = model.marks.find(mark => mark.resTick === first.contextEnd && mark.kind === 'AIR_HOLD')!;
  expect(hitOverview(model, edge.x + markCenter(arrow) * LANE_WIDTH, edge.y - arrow.above!, grid, 2)?.mark).toBe(arrow);
  expect(hitOverview(model, edge.x + 14 * LANE_WIDTH, edge.y - 1, grid, 2)?.mark).toBe(action);
  const ghost = model.marks.at(-1)!;
  const outside = playheadBounds(first, 0, ghost.resTick, grid);
  expect(hitOverview(model, outside.x + 10 * LANE_WIDTH, outside.y, grid, 2)).toBeNull();
  const original = playheadBounds(third, 2, ghost.resTick, grid);
  expect(hitOverview(model, original.x + 10 * LANE_WIDTH, original.y, grid, 2)?.mark).toBe(ghost);
  const hits = new OverviewHitStack();
  const head = first.marks.find(mark => mark.kind === 'TAP' && mark.resTick === first.contextEnd)!;
  hitOverview(model, edge.x + 2 * LANE_WIDTH, edge.y, grid, 2, 2, 2, 0, undefined, false, false, undefined, hits);
  expect(stackMarks(hits)).toEqual([head, arrow]);
  hitOverview(model, outside.x + 10 * LANE_WIDTH, outside.y, grid, 2, 2, 2, 0, undefined, false, false, undefined, hits);
  expect(hits.count).toBe(0);
});

const splitMeasureText = [
  'BPM\t0\t0\t120', 'MET\t2\t0\t4\t16', 'MET\t6\t0\t4\t4',
  'SLD\t3\t336\t0\t4\t144\t6\t4', 'TAP\t4\t24\t8\t4', 'TAP\t9\t24\t0\t2',
].join('\n');

it('splits an oversized measure at a beat and labels its continuation at the split', () => {
  const model = new OverviewModel(parseC2s(splitMeasureText), 2);
  const [first, before, after] = model.columns;
  expect(model.columns.map(({ startTick, endTick }) => endTick - startTick)).toEqual([768, 768, 768, 768, 768]);
  expect(before.endTick).toBe(1536);
  expect(after.startTick).toBe(before.endTick);
  expect(after.firstMeasure).toBe(before.endMeasure - 1);
  expect(before.contextEnd).toBe(before.endTick + 48);
  expect(after.contextStart).toBe(after.startTick - 48);
  expect(first.continuation).toBe('');
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  drawOverview(canvasContext, model, { ...NO_LAYERS, measures: true, lanes: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  const seam = playheadBounds(after, 2, after.startTick, grid);
  expect(ctx.fillText).toHaveBeenCalledWith('2↳', seam.x - 3.5, seam.y, expect.any(Number));
  const tap = model.marks.find(mark => mark.resTick === 1560)!;
  for (const i of [1, 2]) {
    const line = playheadBounds(model.columns[i], i, tap.resTick, grid);
    expect(hitOverview(model, line.x + 10 * LANE_WIDTH, line.y, grid, 1)?.mark).toBe(tap);
  }
  expect(findChartColumn(model.columns, before.endTick)).toBe(2);

  const wideBeat = new OverviewModel(parseC2s(splitMeasureText.replace('2\t0\t4\t16', '2\t0\t1\t4')), 2);
  const columns = wideBeat.columnLayout.forCount(11);
  expect(columns[2].endTick).toBeCloseTo(wideBeat.layout.endTick * 3 / 11);
  expect(wideBeat.axis.toTick(columns[2].endTick) % 384).not.toBe(0);
});

it('merges one- and twelve-tick measures into the reading columns without drawing a stack of bars', () => {
  const chart = parseC2s([
    'MET\t1\t0\t384\t1', 'MET\t1\t12\t32\t1', 'MET\t1\t72\t4\t4', 'TAP\t5\t24\t0\t4',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  const grid = overviewGrid(model);
  expect(model.columns.length).toBeLessThan(8);
  expect(model.source.measures.length).toBeGreaterThan(20);
  const { canvasContext, ctx } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, { ...NO_LAYERS, measures: true, lanes: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const tiny = new Set(model.source.measures.filter(bar => bar.endTick - bar.startTick <= 12).map(bar => String(bar.number)));
  const numbers = ctx.fillText.mock.calls.map(([text]) => text);
  expect(numbers).toContain('0');
  expect(numbers.some(text => tiny.has(text))).toBe(false);
  expect(fills.filter(fill => fill.color === '#657b96').length).toBeLessThan(model.source.measures.length);
});

it('exports a long chart as a readable PNG and budgets fewer pixels on a tablet', () => {
  const chart = parseC2s(Array.from({ length: 156 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  const model = new OverviewModel(chart, 2);
  const desktop = planOverviewPng(model, 8, false);
  const tablet = planOverviewPng(model, 8, true);
  expect(desktop.bitmap.width / desktop.bitmap.height).toBeGreaterThanOrEqual(1.5);
  expect(desktop.bitmap.width / desktop.bitmap.height).toBeLessThanOrEqual(2.3);
  expect(desktop.bitmap.width * desktop.bitmap.height).toBeLessThanOrEqual(32_000_000);
  expect(tablet.bitmap.width * tablet.bitmap.height).toBeLessThanOrEqual(12_000_000);
  expect(tablet.bitmap.scale * 24 * TICK_HEIGHT).toBeGreaterThan(12);
  expect(planOverviewPng(model, undefined, false)).toEqual(tablet);
  const [first, second] = desktop.columns;
  expect(first.contextEnd - first.endTick).toBe(48);
  expect(second.startTick - second.contextStart).toBe(48);
  const top = playheadBounds(first, 0, first.contextEnd, desktop.grid).y;
  const bottom = playheadBounds(second, 1, second.contextStart, desktop.grid).y;
  expect(top).toBe(INSET);
  expect(bottom).toBe(desktop.grid.height - INSET);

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

it('packs export columns by length when a few measures are much longer', () => {
  const chart = parseC2s([
    'MET\t0\t0\t4\t4', 'MET\t60\t0\t4\t12', 'MET\t63\t0\t4\t4',
    ...Array.from({ length: 80 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`),
  ].join('\n'));
  const model = new OverviewModel(chart, 2);
  const { measures } = model.layout;
  const length = (from: number, to: number) => measures[to - 1].endTick - measures[from].startTick;
  expect(length(60, 61)).toBe(3 * length(0, 1));
  const { columns, grid } = planOverviewPng(model, 8, false);
  expect(columns[0].firstMeasure).toBe(0);
  expect(columns.at(-1)!.endMeasure).toBe(measures.length);
  columns.slice(1).forEach((column, i) => expect(column.firstMeasure).toBe(columns[i].endMeasure));
  const heights = columns.map(({ firstMeasure, endMeasure }) => length(firstMeasure, endMeasure));
  expect(Math.max(...heights)).toBeLessThanOrEqual(Math.max(heights[0], length(60, 61)));
  expect(grid.rows).toBe(1);
});

it('exports continuations of a very long measure without shrinking the entire PNG to its height', async () => {
  const chart = parseC2s([
    'MET\t2\t0\t4\t96', 'MET\t26\t0\t4\t4', 'TAP\t0\t24\t0\t4',
    'TAP\t23\t24\t0\t4', 'TAP\t40\t24\t0\t4',
  ].join('\n'));
  const model = new OverviewModel(chart, 2);
  const { columns, bitmap } = planOverviewPng(model, 8, true);
  const tallest = Math.max(...columns.map(column => column.endTick - column.startTick));
  expect(tallest).toBeLessThan(384 * 6);
  expect(columns.some(column => column.continuation === '2↳')).toBe(true);
  expect(bitmap.width / bitmap.height).toBeGreaterThan(1.5);
  expect(bitmap.scale).toBeGreaterThan(1);
  const viewColumns = model.columns;
  const tile = recordCanvas();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValueOnce(recordCanvas().canvasContext).mockReturnValueOnce(tile.canvasContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
  await exportChartOverview(model, { ...NO_LAYERS, measures: true }, new StudioStore().getState().activeChart,
    chartOverviewText('en'), new OverviewSprites());
  expect(tile.ctx.fillText.mock.calls.map(([text]) => text)).toContain('2↳');
  expect(model.columns).toBe(viewColumns);
});

it('fills the export evenly when the tempo rises partway through', () => {
  const chart = parseC2s(['BPM\t0\t0\t193', 'BPM\t64\t0\t240',
    ...Array.from({ length: 154 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`)].join('\n'));
  const { columns } = planOverviewPng(new OverviewModel(chart, 2), 8, false);
  const heights = columns.slice(0, -1).map(({ startTick, endTick }) => endTick - startTick);
  expect(Math.min(...heights) / Math.max(...heights)).toBeGreaterThan(0.85);
});

it('scales the windows of a chart that only has mines', () => {
  const model = new OverviewModel(parseC2s('MNE\t0\t48\t0\t4'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [range] = model.columns[0].ranges;
  const [early, late] = model.rangeTicks;
  expect(late).toBeGreaterThan(early);
  expect(range.span).toBeCloseTo(late - early);
});

it.each([0.2, 0.6, 1.4])('draws a mine as a hollow bar over exactly its lanes and picks all of it at scale %s', (scale) => {
  const model = new OverviewModel(parseC2s('MNE\t0\t48\t4\t3\nTAP\t0\t48\t8\t3'), 1);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 48, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale });
  const [bar] = fills.filter(({ color }) => color === NOTE_COLORS.MINE);
  expect(Math.abs(bar.x - (line.x + 4 * LANE_WIDTH))).toBeLessThan(1 / scale);
  expect(Math.abs(bar.x + bar.w - (line.x + 7 * LANE_WIDTH))).toBeLessThan(1 / scale);
  const hit = (lane: number) => hitOverview(model, line.x + lane * LANE_WIDTH, line.y, grid, scale)?.mark?.kind;
  for (let lane = 4.5; lane <= 6.5; lane += 0.25) expect(hit(lane)).toBe('MINE');
  expect(hit(9.5)).toBe('TAP');
});

it.each([1, 9, 50, 100, 400])('exports %s bars in one row with columns tall enough to balance the picture', (bars) => {
  const chart = parseC2s(Array.from({ length: bars }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  const model = new OverviewModel(chart, 2);
  const { grid, bitmap, header, columns } = planOverviewPng(model, 8, false);
  expect(grid.rows).toBe(1);
  expect(grid.columnsPerRow).toBe(Math.ceil(bars / columns[0].endMeasure));
  expect(header / grid.width).toBeGreaterThan(0.08);
  expect(bitmap.width * bitmap.height).toBeLessThanOrEqual(32_000_000);
  if (bars >= 50) {
    expect(bitmap.width / bitmap.height).toBeGreaterThan(1.3);
    expect(bitmap.width / bitmap.height).toBeLessThan(2.7);
  }
  expect(model.measuresPerColumn).toBe(2);
});

const gradeRgb = (grade: keyof typeof JUDGE_GRADE_COLORS) =>
  `rgb(${JUDGE_GRADE_COLORS[grade].map(channel => Math.round(channel * 255)).join(',')})`;
const HEAVEN_INK = '#c3889b';
const CRITICAL_FILL = '#67654a';
const FOCUS_ALPHA = 0.46;

function trackFills(ctx: ReturnType<typeof recordCanvas>['ctx']) {
  const fills: Array<{ color: string; alpha: number; x: number; y: number; w: number; h: number }> = [];
  ctx.fillRect.mockImplementation((x, y, w, h) => fills.push({ color: ctx.fillStyle, alpha: ctx.globalAlpha, x, y, w, h }));
  return fills;
}

it('draws every lane-specific range at its full width, with continuous grade edges', () => {
  const model = new OverviewModel(parseC2s('CHR\t0\t48\t4\t8\tUP\nCHR\t0\t68\t6\t4\tUP'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS, true);
  const ranges = model.ranges!;
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const pixelScale = 2;
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1, pixelScale };
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, area);
  const rows = model.rowsForMark(model.marks[0])!;
  expect(rows.map(row => [ranges.lane[row], ranges.width[row]])).toEqual([[4, 2], [6, 4], [10, 2]]);
  expect(model.columns[0].ranges.slice(0, rows.length).map(range => range.row)).toEqual(rows);
  for (const row of rows) {
    const x = line.x + ranges.lane[row] * LANE_WIDTH;
    const w = ranges.width[row] * LANE_WIDTH;
    const bottom = line.y - model.rangeTicks[row * JUDGE_RANGE_BOUNDS] * TICK_HEIGHT;
    const top = line.y - model.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1] * TICK_HEIGHT;
    const grades = ['miss', 'attack', 'justice', 'critical', 'heaven', 'critical', 'justice', 'attack', 'miss'] as const;
    const start = row * JUDGE_RANGE_BOUNDS;
    const transitions = Array.from(model.rangeTicks.subarray(start, start + JUDGE_RANGE_BOUNDS), tick => {
      const y = line.y - tick * TICK_HEIGHT;
      return y === top || y === bottom ? y : Math.max(top, Math.min(bottom, Math.round(y * pixelScale) / pixelScale));
    });
    const visibleGrades = grades.filter((_, i) => transitions[i] > transitions[i + 1]);
    expect(visibleGrades.length).toBeGreaterThan(0);
    const end = fills.findIndex(fill => fill.x === x && fill.w === w && fill.h === 1 / pixelScale && Math.abs(fill.y - top) < 1e-7);
    expect(end).toBeGreaterThan(0);
    const edges = fills.slice(end - visibleGrades.length * 2, end);
    expect(edges.map(fill => fill.color)).toEqual(visibleGrades.flatMap(grade => [gradeInk(grade), gradeInk(grade)]));
    let y = bottom;
    const edgeWidth = Math.max(1, Math.min(2, w * pixelScale * 0.025)) / pixelScale;
    for (let i = 0; i < edges.length; i += 2) {
      const left = edges[i];
      expect(edges[i + 1]).toEqual({ ...left, x: x + w - edgeWidth });
      expect(left.x).toBeCloseTo(x);
      expect(left.w).toBeCloseTo(edgeWidth);
      expect(left.y + left.h).toBeCloseTo(y);
      y = left.y;
    }
    expect(y).toBeCloseTo(top);
    const actualGrades = grades.filter((_, i) => model.rangeTicks[start + i + 1] > model.rangeTicks[start + i]);
    expect(fills[end]).toMatchObject({ x, w, h: 1 / pixelScale, color: gradeInk(actualGrades.at(-1)!) });
    expect(fills[end + 1]).toMatchObject({ x, w, h: 1 / pixelScale, color: gradeInk(actualGrades[0]) });
    expect(fills[end].y).toBeCloseTo(top);
    expect(fills[end + 1].y).toBeCloseTo(bottom - 1 / pixelScale);
    expect(fills[end].alpha).toBeCloseTo(edges[0].alpha * 0.6);
    expect(fills[end + 1].alpha).toBeCloseTo(edges[0].alpha * 0.6);
  }

  fills.length = 0;
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, focusedMark: model.marks[0] });
  expect(fills.some(fill => fill.color === HEAVEN_INK)).toBe(false);
});

it.each(['TAP\t0\t96\t4\t8', 'CHR\t0\t96\t4\t8\tUP'])('draws one seamless JC band for %s by default', note => {
  const model = new OverviewModel(parseC2s(note), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [mark] = model.marks;
  const [row] = model.rowsForMark(mark)!;
  const start = row * JUDGE_RANGE_BOUNDS;
  const ticks = model.rangeTicks;
  if (mark.kind === 'EXTAP') {
    expect(ticks[start + 3]).toBe(ticks[start + 4]);
    expect(ticks[start + 5]).toBe(ticks[start + 6]);
  } else {
    expect(ticks[start + 3]).toBeLessThan(ticks[start + 4]);
    expect(ticks[start + 5]).toBeLessThan(ticks[start + 6]);
  }
  expect(ticks[start + 4]).toBeLessThan(ticks[start + 5]);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const x = line.x + 4 * LANE_WIDTH;
  const w = 8 * LANE_WIDTH;
  const y = (tick: number) => line.y - tick * TICK_HEIGHT;
  const top = Math.round(y(ticks[start + 6]) * 3) / 3;
  const bottom = Math.round(y(ticks[start + 3]) * 3) / 3;
  const edgeTop = ticks[start + 6] === ticks[start + 9] ? y(ticks[start + 6]) : top;
  const edgeBottom = ticks[start + 3] === ticks[start] ? y(ticks[start + 3]) : bottom;
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 3 };
  const layers = { ...NO_LAYERS, judge: true };
  drawOverview(canvasContext, model, layers, grid, area);
  expect(model.showHeaven).toBe(false);
  const interior = fills.filter(fill => fill.color === CRITICAL_FILL);
  expect(interior).toEqual([expect.objectContaining({ x, y: top, w, h: bottom - top })]);
  const edges = fills.filter(fill => fill.color === gradeRgb('critical') && fill.w < w);
  expect(edges).toHaveLength(2);
  for (const edge of edges) {
    expect(edge.y).toBeCloseTo(edgeTop, 7);
    expect(edge.y + edge.h).toBeCloseTo(edgeBottom, 7);
  }
  const caps = fills.filter(fill => fill.color === gradeRgb('critical') && fill.w === w);
  expect(caps).toHaveLength(mark.kind === 'EXTAP' ? 2 : 0);
  for (const cap of caps) expect(cap.y === edgeTop || Math.abs(cap.y + cap.h - edgeBottom) < 1e-7).toBe(true);
  expect(fills.some(fill => fill.color === HEAVEN_INK)).toBe(false);
  expect(ctx.fillText).not.toHaveBeenCalled();

  fills.length = 0;
  drawOverview(canvasContext, model, layers, grid, { ...area, focusedMark: mark });
  const selected = fills.filter(fill => fill.alpha === FOCUS_ALPHA && fill.color === gradeRgb('critical'));
  expect(selected).toEqual([expect.objectContaining({ x, w })]);
  expect(selected[0].y).toBeCloseTo(edgeTop, 7);
  expect(selected[0].y + selected[0].h).toBeCloseTo(edgeBottom, 7);
});

it('rebuilds display bands without any text when JHV is toggled', () => {
  const model = new OverviewModel(parseC2s('CHR\t0\t96\t4\t8\tUP'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const table = model.ranges!;
  const bounds = table.bounds.slice();
  const ticks = model.rangeTicks.slice();
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const draw = () => {
    fills.length = 0;
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
      left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 3,
    });
  };
  draw();
  expect(fills.some(fill => fill.color === CRITICAL_FILL)).toBe(true);
  model.setRanges(DEFAULT_PLAY_OPTIONS, true);
  draw();
  expect(fills.some(fill => fill.color === CRITICAL_FILL)).toBe(false);
  expect(fills.some(fill => fill.color === HEAVEN_INK)).toBe(true);
  expect(fills.some(fill => fill.color === gradeRgb('heaven'))).toBe(false);
  expect(gradeInk('heaven')).toBe(HEAVEN_INK);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  draw();
  expect(fills.some(fill => fill.color === CRITICAL_FILL)).toBe(true);
  expect(fills.some(fill => fill.color === HEAVEN_INK)).toBe(false);
  expect(ctx.fillText).not.toHaveBeenCalled();
  expect(model.ranges).toBe(table);
  expect(model.ranges!.bounds).toEqual(bounds);
  expect(model.rangeTicks).toEqual(ticks);
});

it('dims dense frames and draws the selected window over them at full width', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t48\t4\t8\nTAP\t0\t60\t4\t8\nTAP\t0\t240\t4\t8'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const scale = 0.6;
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale, pixelScale: 1 };
  const layers = { ...NO_LAYERS, judge: true };
  drawOverview(canvasContext, model, layers, grid, area);
  const horizon = playheadBounds(model.columns[0], 0, 0, grid);
  const rows = model.columns[0].ranges.map(range => range.row);
  const x = horizon.x + 4 * LANE_WIDTH;
  const w = 8 * LANE_WIDTH;
  const bounds = rows.map(row => [
    horizon.y - model.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1] * TICK_HEIGHT,
    horizon.y - model.rangeTicks[row * JUDGE_RANGE_BOUNDS] * TICK_HEIGHT,
  ]);
  const cap = (top: number) => fills.find(fill => fill.x === x && fill.w === w && fill.h === 1 && Math.abs(fill.y - top) < 1e-7)!;
  const nextAlpha = cap(bounds[1][0]).alpha;
  const sparseAlpha = cap(bounds[2][0]).alpha;
  expect(cap(bounds[0][0]).alpha).toBeCloseTo(nextAlpha);
  expect(nextAlpha).toBeLessThan(sparseAlpha);

  fills.length = 0;
  drawOverview(canvasContext, model, layers, grid, { ...area, focusedMark: model.marks[0] });
  expect(cap(bounds[1][0]).alpha).toBeCloseTo(nextAlpha * 0.72);
  expect(cap(bounds[2][0]).alpha).toBeCloseTo(sparseAlpha * 0.72);
  const highlight = fills.filter(fill => fill.alpha === FOCUS_ALPHA);
  expect(highlight.map(fill => fill.color)).toEqual([gradeRgb('attack'), gradeRgb('justice'), gradeRgb('critical')]);
  expect(highlight.every(fill => fill.x === x && fill.w === w)).toBe(true);
  expect(fills.indexOf(highlight[0])).toBeGreaterThan(fills.indexOf(cap(bounds[2][0])));
  expect(Math.min(...highlight.map(fill => fill.y))).toBeCloseTo(bounds[0][0]);
  expect(Math.max(...highlight.map(fill => fill.y + fill.h))).toBeCloseTo(bounds[0][1]);
});

it('brightens the vertical grade edges smoothly as note spacing increases', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t48\t4\t8\nTAP\t0\t60\t4\t8'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const gap = model.columns[0].ranges[0].gap;
  const alpha = [2, 8, 12, 15.9, 16, 16.1, 20, 26, 28, 32].map(spacing => {
    fills.length = 0;
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
      left: 0, right: grid.width, top: 0, bottom: grid.height, scale: spacing / gap, pixelScale: 2,
    });
    return fills.find(fill => fill.color === gradeRgb('critical') && fill.w < LANE_WIDTH)?.alpha ?? 0;
  });
  expect(alpha[0]).toBe(0);
  expect(alpha[8]).toBeCloseTo(0.23);
  expect(alpha[9]).toBeCloseTo(0.23);
  for (let i = 1; i <= 8; i++) expect(alpha[i]).toBeGreaterThan(alpha[i - 1]);
  expect(alpha[5] - alpha[3]).toBeLessThan(0.01);
});

it('brightens full-width fill at 70 device pixels while keeping it faint in the fit view', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t96\t4\t8'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const height = (model.rangeTicks[9] - model.rangeTicks[0]) * TICK_HEIGHT;
  const opacities = [25, 43, 55, 70, 80].map(pixels => {
    fills.length = 0;
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
      left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.6, pixelScale: pixels / height,
    });
    const fill = fills.find(fill => fill.color === CRITICAL_FILL)!;
    expect(fill.w).toBeCloseTo(8 * LANE_WIDTH, -1);
    return fill.alpha;
  });
  expect(opacities[0]).toBeCloseTo(0.42);
  expect(opacities[1]).toBeGreaterThan(opacities[0]);
  expect(opacities[2]).toBeGreaterThan(opacities[1]);
  expect(opacities[2]).toBeLessThan(0.88);
  expect(opacities[3]).toBeCloseTo(0.88);
  expect(opacities[4]).toBeCloseTo(opacities[3]);
});

it('splits partially overlapping ground fills at the time midpoint and never paints the same pixel twice', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nBPM\t0\t58\t240\nTAP\t0\t48\t2\t6\nFLK\t0\t80\t6\t4\tR');
  const model = new OverviewModel(chart, 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [a, b] = model.columns[0].ranges;
  model.rangeTicks.set([20, 27, 34, 41, 45, 51, 58, 65, 77, 89], a.row * JUDGE_RANGE_BOUNDS);
  model.rangeTicks.set([40, 46, 58, 62, 74, 85, 90, 96, 106, 115], b.row * JUDGE_RANGE_BOUNDS);
  a.fills.length = b.fills.length = 0;
  layoutGroundFills(model.axis, model.ranges!, model.rangeTicks, [a, b]);
  const midpoint = model.axis.atMs((chart.judgeTicks[0].msec + chart.judgeTicks[1].msec) / 2);
  expect(midpoint).not.toBe(64);
  expect(a.fills).toContainEqual({ left: 2, right: 8, early: 20, late: midpoint });
  expect(a.fills).toContainEqual({ left: 2, right: 6, early: midpoint, late: 89 });
  expect(b.fills).toContainEqual({ left: 8, right: 10, early: 40, late: midpoint });
  expect(b.fills).toContainEqual({ left: 6, right: 10, early: midpoint, late: 115 });
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, {
    left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 3, pixelScale: 3, pixelOffsetX: 0.35, pixelOffsetY: 0.37,
  });
  const interiors = fills.filter(fill => fill.alpha === 0.88);
  expect(interiors.length).toBeGreaterThan(9);
  const see = (lane: number, tick: number) => interiors.filter(fill => {
    const x = line.x + lane * LANE_WIDTH;
    const y = line.y - tick * TICK_HEIGHT;
    return fill.x <= x && x < fill.x + fill.w && fill.y <= y && y < fill.y + fill.h;
  });
  for (let lane = 2.5; lane < 10; lane++) {
    for (let tick = 20.5; tick < 115; tick += 0.2) expect(see(lane, tick).length).toBeLessThanOrEqual(1);
  }
  expect(see(7, midpoint - 1)).toHaveLength(1);
  expect(see(7, midpoint + 1)).toHaveLength(1);
  expect(see(3, 83)).toHaveLength(1);
  expect(see(9, 42)).toHaveLength(1);
  expect(fills.some(fill => fill.x === line.x + 2 * LANE_WIDTH && fill.w === 6 * LANE_WIDTH &&
    fill.y === line.y - 89 * TICK_HEIGHT && fill.h === 1 / 3)).toBe(true);
});

it('hides Air windows by default but still shows the one belonging to a focused arrow', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t96\t4\t4\nAIR\t0\t96\t4\t4\tTAP\tDEF'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const count = (focusedMark?: typeof model.marks[number]) => {
    fills.length = 0;
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 3, focusedMark });
    return { air: fills.filter(fill => fill.alpha === 0.68).length, focus: fills.filter(fill => fill.alpha === FOCUS_ALPHA).length };
  };
  expect(count()).toEqual({ air: 0, focus: 0 });
  const focused = count(model.marks.find(({ kind }) => kind === 'AIR'));
  expect(focused.air).toBe(0);
  expect(focused.focus).toBeGreaterThan(0);
  model.showAir = true;
  expect(count().air).toBeGreaterThan(0);
});

it('merges adjacent simultaneous air windows with matching timing and keeps the selected Air width exact', () => {
  const chart = parseC2s([
    ...[0, 2, 4, 10].flatMap(lane => [`TAP\t0\t48\t${lane}\t2`, `AIR\t0\t48\t${lane}\t2\tTAP\tDEF`]),
    'TAP\t0\t48\t8\t2', 'ADW\t0\t48\t8\t2\tTAP\tDEF', 'ALD\t0\t48\t10\t2\t48\t5.0\t96\t10\t2\t5.0\tCYN',
    'TAP\t0\t60\t0\t2', 'AIR\t0\t60\t0\t2\tTAP\tDEF',
  ].join('\n'));
  const model = new OverviewModel(chart, 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  model.showAir = true;
  const ranges = model.ranges!;
  const air = model.columns[0].ranges.filter(({ row }) => ranges.kind[row] === JudgeRangeKind.AIR);
  expect(air.map(({ lane, width }) => [lane, width]).sort((a, b) => a[0] - b[0])).toEqual([[0, 6], [0, 2], [8, 2], [10, 2]]);
  expect(model.columns[0].ranges.some(({ row, lane, width }) =>
    ranges.kind[row] === JudgeRangeKind.AIR_CRUSH && lane === 10 && width === 2)).toBe(true);

  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const mark = model.marks.find(note => note.kind === 'AIR' && note.lane === 2)!;
  const row = model.rowsForMark(mark)![0];
  const tapOrders: number[] = [];
  const arrowOrders: number[] = [];
  ctx.fill.mockImplementation(() => {
    const order = ctx.fill.mock.invocationCallOrder.at(-1)!;
    if (ctx.fillStyle === markColor(model.marks.find(({ kind }) => kind === 'TAP')!)) tapOrders.push(order);
    if (ctx.fillStyle === markColor(mark)) arrowOrders.push(order);
  });
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2, pixelScale: 1, focusedMark: mark });
  const top = line.y - model.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1] * TICK_HEIGHT;
  const bottom = line.y - model.rangeTicks[row * JUDGE_RANGE_BOUNDS] * TICK_HEIGHT;
  const mergedX = line.x + 1.5;
  const mergedWidth = 6 * LANE_WIDTH - 3;
  const cap = fills.find(fill => fill.x === mergedX && fill.w === mergedWidth && fill.h === 1 && Math.abs(fill.y - top) < 1e-7)!;
  expect(fills.some(fill => fill.x === mergedX && fill.w === mergedWidth && fill.h === 1 && Math.abs(fill.y - bottom + 1) < 1e-7)).toBe(true);
  const edge = fills[fills.indexOf(cap) - 2];
  expect(edge.x).toBe(mergedX);
  expect(edge.w * 2).toBeCloseTo(8);
  expect(cap.alpha).toBeCloseTo(edge.alpha * 0.7);
  expect(fills.some(fill => fill.x === mergedX && fill.w === mergedWidth && fill.h > 1)).toBe(false);
  const ground = fills.find(fill => fill.x === line.x && fill.w === 2 * LANE_WIDTH && fill.h === 1 && fill.color === gradeRgb('attack'))!;
  const capOrder = ctx.fillRect.mock.invocationCallOrder[fills.indexOf(cap)];
  expect(tapOrders).toHaveLength(6);
  expect(arrowOrders.length).toBeGreaterThan(0);
  expect(Math.max(...tapOrders)).toBeLessThan(capOrder);
  expect(Math.min(...arrowOrders)).toBeGreaterThan(capOrder);
  const highlight = fills.filter(fill => fill.alpha === FOCUS_ALPHA);
  expect(highlight.length).toBeGreaterThan(1);
  expect(highlight.map(({ x, w }) => [x, w])).toEqual(highlight.map(() => [line.x + 2 * LANE_WIDTH, 2 * LANE_WIDTH]));
});

it('steps overlapping Air windows inward so each keeps an uncovered strip', () => {
  const ticks = [0, 24, 48, 72, 300];
  const model = new OverviewModel(parseC2s(ticks.flatMap(tick => [
    `TAP\t0\t${tick}\t4\t4`, `AIR\t0\t${tick}\t4\t4\tTAP\tDEF`,
  ]).join('\n')), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  model.showAir = true;
  const table = model.ranges!;
  const air = model.columns[0].ranges.filter(({ row }) => table.kind[row] === JudgeRangeKind.AIR);
  const span = (row: number) => [model.rangeTicks[row * JUDGE_RANGE_BOUNDS], model.rangeTicks[(row + 1) * JUDGE_RANGE_BOUNDS - 1]];
  const overlaps = (a: number, b: number) => span(a)[0] < span(b)[1] && span(b)[0] < span(a)[1];
  expect(air).toHaveLength(5);
  expect(overlaps(air[0].row, air[1].row)).toBe(true);
  for (const a of air) for (const b of air) {
    if (a !== b && overlaps(a.row, b.row)) expect(a.track).not.toBe(b.track);
  }
  expect(air[4]).toMatchObject({ track: 0, tracks: 1 });

  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  for (const scale of [0.8, 3]) {
    fills.length = 0;
    drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale });
    const colors = new Set((['critical', 'justice', 'attack', 'miss'] as const).map(gradeRgb));
    const alpha = Math.max(...fills.filter(fill => colors.has(fill.color)).map(fill => fill.alpha));
    const strips = fills.filter(fill => colors.has(fill.color) && fill.alpha === alpha && fill.w < LANE_WIDTH);
    expect(strips.length).toBeGreaterThan(10);
    for (const a of strips) for (const b of strips) {
      if (a === b) continue;
      const shared = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-7 &&
        Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-7;
      expect(shared).toBe(false);
    }
  }
});

it('fades out crowded Air windows at fit scale and draws solid side bands when zoomed', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t4', 'AIR\t0\t48\t0\t4\tTAP\tDEF',
    'TAP\t0\t51\t4\t4', 'AIR\t0\t51\t4\t4\tTAP\tDEF',
  ].join('\n')), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  model.showAir = true;
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const layers = { ...NO_LAYERS, judge: true };
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height };
  drawOverview(canvasContext, model, layers, grid, { ...area, scale: 0.58 });
  expect(fills.some(fill => fill.alpha === 0.68)).toBe(false);
  fills.length = 0;
  drawOverview(canvasContext, model, layers, grid, { ...area, scale: 3 });
  const sides = fills.filter(fill => fill.alpha === 0.68 && fill.x < line.x + 4 * LANE_WIDTH);
  expect(sides.length).toBeGreaterThan(3);
  expect(sides.every(fill => fill.w * 3 >= 3 && fill.w * 3 <= 8)).toBe(true);
  expect(sides.some(fill => fill.x === line.x + 0.5)).toBe(true);
  expect(sides.some(fill => Math.abs(fill.x + fill.w - (line.x + 4 * LANE_WIDTH - 0.5)) < 1e-7)).toBe(true);
  expect(sides.every(fill => fill.x + fill.w < line.x + 2 * LANE_WIDTH || fill.x > line.x + 2 * LANE_WIDTH)).toBe(true);
  const critical = sides.filter(fill => fill.color === gradeRgb('critical'));
  expect(critical).toHaveLength(2);
  expect(critical[0]).toEqual({ ...critical[1], x: critical[0].x });
  expect(sides.some(fill => fill.color === HEAVEN_INK)).toBe(false);
  fills.length = 0;
  model.setRanges(DEFAULT_PLAY_OPTIONS, true);
  drawOverview(canvasContext, model, layers, grid, { ...area, scale: 3 });
  expect(fills.filter(fill => fill.alpha === 0.68 && fill.x < line.x + 4 * LANE_WIDTH && fill.color === HEAVEN_INK)).toHaveLength(2);
});

it.each([
  { body: 'HLD\t0\t0\t4\t4\t96', on: 'HLD', kind: 'HOLD', plain: 'ntt_holdend', lane: 4 },
  { body: 'SLD\t0\t0\t4\t4\t96\t8\t4', on: 'SLD', kind: 'SLIDE', plain: 'ntt_slideend', lane: 8 },
])('closes a $kind that carries an Air with one green end under the arrow', ({ body, on, kind, plain, lane }) => {
  const tails = (text: string) => {
    const model = new OverviewModel(parseC2s(text), 1);
    return { model, tails: model.marks.filter(mark => mark.style === 'tail' && mark.kind === kind) };
  };
  const bare = tails(body).tails;
  expect(bare.map(overviewSpriteFamily)).toEqual([plain]);
  for (const air of [`AIR\t0\t96\t${lane}\t4\t${on}\tDEF`, `AHD\t0\t96\t${lane}\t4\t${on}\t96\tDEF`]) {
    const { model, tails: [tail, ...rest] } = tails(`${body}\n${air}`);
    expect(rest).toEqual([]);
    expect(tail).toMatchObject({ resTick: 96, lane, width: 4, tickIndex: -1 });
    expect(tail.height).toBe(bare[0].height);
    expect(overviewSpriteFamily(tail)).toBe('ntt_ahtapend');
    expect(markColor(tail)).not.toBe(NOTE_COLORS[tail.kind]);
    const arrow = model.marks.find(mark => mark.style === 'arrow')!;
    expect(arrow.above! - arrow.height / 2).toBeGreaterThanOrEqual(tail.height / 2);
    const grid = overviewGrid(model);
    const at = playheadBounds(model.columns[0], 0, 96, grid);
    expect(hitOverview(model, at.x + (lane + 2) * LANE_WIDTH, at.y, grid, 2)?.mark).toBe(tail);
  }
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
    ['AIR_ACTION', 'ntt_ahact'],
  ]) expect(selected.map(([category, family]) => [category, family])).toContainEqual(pair);
  expect(selected.filter(([category]) => category === 'AIR').map(([, family]) => family))
    .toEqual(['ntt_airup_pnk', 'ntt_airuptilt_pnk', 'ntt_airdwtilt_grn', 'ntt_airdw', 'ntt_airup']);
  const actions = model.marks.filter(mark => chart.judgeTicks[mark.tickIndex].category === 'AIR_ACTION');
  expect(actions.map(mark => [mark.style, overviewSpriteFamily(mark)]))
    .toEqual([['head', 'ntt_ahact'], ['tail', 'ntt_ahact']]);
  const crushes = selected.filter(([category]) => category === 'AIR_CRUSH_TICK');
  expect(crushes[0]).toEqual(['AIR_CRUSH_TICK', 'ntt_airladtop_bar', undefined]);
  expect(crushes[1]).toEqual(['AIR_CRUSH_TICK', 'ntt_airlad_bar', undefined]);
});

it('samples each atlas rectangle once and scales only requested heights from the small cached sprite', () => {
  const model = new OverviewModel(parseC2s('CHR\t0\t0\t0\t5\tUP\nCHR\t0\t48\t0\t6\tUP'), 1);
  const atlas = atlasCanvas();
  atlas.width = 150;
  const pixels = new Uint8ClampedArray(100 * 40 * 4);
  for (let y = 5; y < 35; y++) {
    for (let x = 10; x < 90; x++) pixels[(y * 100 + x) * 4 + 3] = 255;
  }
  const read = vi.fn(() => ({ data: pixels }));
  const crop = recordCanvas();
  Object.assign(crop.ctx, { getImageData: read });
  const baked = recordCanvas();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return this.width === 100 && this.height === 40 ? crop.canvasContext : baked.canvasContext;
  });
  const pack = { notesAtlas: { rects: { ntt_extap_06_sub1: { x: 4, y: 2, w: 100, h: 40 } } } } as unknown as GameAssetPack;
  const sprites = new OverviewSprites();
  sprites.prepare(model.marks, pack, atlas);
  expect(crop.ctx.drawImage).toHaveBeenCalledExactlyOnceWith(atlas, 4, 2, 100, 40, 0, 0, 100, 40);
  expect(read).toHaveBeenCalledExactlyOnceWith(0, 0, 100, 40);
  const local = baked.ctx.drawImage.mock.calls[0][0];
  expect(local).not.toBe(atlas);
  expect([local.width, local.height]).toEqual([1, 1]);
  for (const [i, width] of [5, 6].entries()) {
    const target = width * LANE_WIDTH * 2;
    expect(baked.ctx.drawImage.mock.calls.slice(i * 3, i * 3 + 3)).toEqual([
      [local, 10, 5, 8, 30, 0, 0, 5, 18],
      [local, 18, 5, 64, 30, 5, 0, target - 10, 18],
      [local, 82, 5, 8, 30, target - 5, 0, 5, 18],
    ]);
  }
  expect(baked.ctx.drawImage).toHaveBeenCalledTimes(6);
  expect(sprites.hasPendingHeights).toBe(false);
  const sprite = sprites.get(model.marks[0])!;
  expect(sprites.sourceHeight(sprite, 6, true)).toBe(18);
  expect(sprites.sourceHeight(sprite, 6, true)).toBe(18);
  expect(sprites.hasPendingHeights).toBe(true);
  const contexts = getContext.mock.calls.length;
  sprites.bakePendingHeights();
  expect(sprites.sourceHeight(sprite, 6, true)).toBe(6);
  expect(baked.ctx.drawImage).toHaveBeenCalledTimes(7);
  expect(baked.ctx.drawImage.mock.lastCall).toEqual([sprite.surface, 0, 0, 90, 18, 0, 33, 90, 6]);
  expect(getContext).toHaveBeenCalledTimes(contexts);
  expect(sprites.hasPendingHeights).toBe(false);

  vi.spyOn(performance, 'now').mockReturnValue(0);
  const second = sprites.get(model.marks[1])!;
  for (let pixels = 2; pixels <= 14; pixels++) expect(sprites.sourceHeight(second, pixels, true)).toBe(18);
  sprites.bakePendingHeights();
  expect(baked.ctx.drawImage).toHaveBeenCalledTimes(19);
  expect(sprites.hasPendingHeights).toBe(true);
  sprites.clearPendingHeights();
  expect(sprites.hasPendingHeights).toBe(false);
  expect(sprites.sourceHeight(second, 13, false)).toBe(13);
  expect(sprites.sourceHeight(second, 14, false)).toBe(18);
});

it('bounds the sprite cache and uses rounded, untextured bars for uncached notes', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4\nTAP\t0\t48\t0\t4\nTAP\t0\t96\t0\t5\nTAP\t0\t144\t0\t6'), 1);
  const baked = recordCanvas();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites(2);
  const atlas = atlasCanvas();
  const pack = testPack('/pack');
  const rect = pack.notesAtlas.rects.ntt_tap_04;
  Object.assign(pack.notesAtlas.rects, { ntt_tap_05: rect, ntt_tap_06: rect });
  sprites.prepare(model.marks, pack, atlas);
  const [first, same, next, overflow] = model.marks;
  expect(getContext).toHaveBeenCalledTimes(4);
  expect(sprites.get(first)).toBe(sprites.get(same));
  expect(sprites.get(next)).not.toBe(sprites.get(first));
  expect(sprites.get(overflow)).toBeUndefined();

  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 };
  drawOverview(canvasContext, model, NO_LAYERS, grid, area, sprites);
  expect(ctx.drawImage).toHaveBeenCalledTimes(3);
  expect(ctx.arcTo).toHaveBeenCalledTimes(4);
  expect(ctx.fill).toHaveBeenCalledOnce();
  expect(ctx.stroke).not.toHaveBeenCalled();
  expect(ctx.createLinearGradient).not.toHaveBeenCalled();
  ctx.drawImage.mockClear();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { ...area, scale: 0.07 }, sprites);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  expect(getContext).toHaveBeenCalledTimes(4);
});

it('thins dense notes, leaves a horizontal gap and preserves touch tolerance around the drawn bounds', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t48\t0\t4\nTAP\t0\t52\t0\t4\nTAP\t0\t72\t8\t4\nTAP\t0\t72\t12\t4'), 1);
  const [first, next, separate, adjacent] = model.marks;
  expect(first.height).toBe(4.5);
  expect(next.height).toBe(first.height);
  expect(separate.height).toBe(7);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, first.resTick, grid);
  const chord = playheadBounds(model.columns[0], 0, separate.resTick, grid);
  expect(hitOverview(model, line.x + 30, line.y - 2, grid, 1)?.mark).toBe(first);
  expect(hitOverview(model, line.x + 30, line.y - 6 + 2, grid, 1)?.mark).toBe(next);
  expect(hitOverview(model, line.x + 30, line.y - 3, grid, 1)?.mark).toBeUndefined();
  expect(hitOverview(model, line.x + 30, line.y - 2.5, grid, 1, 1, 1, 0, undefined, true)?.mark).toBe(first);
  expect(hitOverview(model, line.x + 30, line.y + 6, grid, 1, 1, 1, 0, undefined, true)?.mark).toBeUndefined();
  const seam = chord.x + 12 * LANE_WIDTH;
  expect(hitOverview(model, seam, chord.y, grid, 1)?.mark).toBeUndefined();
  expect(hitOverview(model, seam - 0.55, chord.y, grid, 1)?.mark).toBe(separate);
  expect(hitOverview(model, seam + 0.55, chord.y, grid, 1)?.mark).toBe(adjacent);
  model.setSkin('official');
  expect(separate.height).toBe(9);
  expect(first.height).toBe(4.5);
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
    ctx.drawImage.mockImplementation((source) => { if (source !== atlas) official.add(this); });
    return canvasContext;
  });
  const rect = { x: 0, y: 0, w: 64, h: 64 };
  const pack = { notesAtlas: { meshes: { ntt_airlad: { '04': [{ role: 'waku', rect: [0, 0, 0.5, 1] }] } }, rects: {
    ntt_tap_04: rect, ntt_flick_04: rect, ntt_extap_04: rect, ntt_airlad_bar_04: rect,
  } } } as unknown as GameAssetPack;
  sprites.prepare(model.marks, pack, atlas);
  sprites.prepareRibbons(model.ribbons);
  model.setSkin('official');
  const { ctx, canvasContext } = recordCanvas();
  const pixelOffsetY = 21.47;
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale, pixelOffsetY, queueSpriteHeights: true };
  drawOverview(canvasContext, model, NO_LAYERS, grid, area, sprites);
  expect(sprites.hasPendingHeights).toBe(true);
  while (sprites.hasPendingHeights) sprites.bakePendingHeights();
  ctx.drawImage.mockClear();
  drawOverview(canvasContext, model, NO_LAYERS, grid, area, sprites);
  expect(sprites.hasPendingHeights).toBe(false);
  const [tap, flick, ex] = model.marks.filter((mark) => mark.kind === 'TAP' || mark.kind === 'FLICK' || mark.kind === 'EXTAP');
  const crush = model.marks.find((mark) => mark.kind === 'AIR_CRUSH' && mark.resTick === tap.resTick)!;
  expect(sprites.get(crush)?.frame).toBe(true);
  const indices = [tap, flick, ex, crush].map(mark => {
    const sprite = sprites.get(mark)!;
    expect(official).toContain(sprite.surface);
    return ctx.drawImage.mock.calls.findIndex(([source]) => source === sprite.surface);
  });
  expect(indices[0]).toBeGreaterThanOrEqual(0);
  for (let i = 1; i < indices.length; i++) expect(indices[i]).toBeGreaterThan(indices[i - 1]);
  for (const index of indices.slice(0, 3)) {
    const [, , sy, , sh, , y, , h] = ctx.drawImage.mock.calls[index];
    expect(sy).toBeGreaterThan(0);
    expect(sh).toBe(Math.floor(9 * scale));
    expect(h * scale).toBeCloseTo(sh);
    expect(y * scale + pixelOffsetY).toBeCloseTo(Math.round(y * scale + pixelOffsetY));
  }
  for (let i = 1; i < 3; i++) {
    const [, , , , , , y, , height] = ctx.drawImage.mock.calls[indices[i]];
    expect(y + height).toBeLessThan(ctx.drawImage.mock.calls[indices[i - 1]][6]);
  }
  const [, , , , , tapX, tapY, , tapH] = ctx.drawImage.mock.calls[indices[0]];
  expect(hitOverview(model, tapX + 5, tapY + tapH / 2, grid, scale, scale, scale, pixelOffsetY, sprites)?.mark).toBe(tap);
  expect(hitOverview(model, tapX + 5, tapY + tapH - 0.01, grid, scale, scale, scale, pixelOffsetY, sprites)?.mark).toBe(tap);
  expect(hitOverview(model, tapX + 5, tapY + tapH + 0.01, grid, scale, scale, scale, pixelOffsetY, sprites)?.mark).not.toBe(tap);
});

it.each(['flat', 'official'] as const)('draws tilted AIR chevrons for the %s skin and hits the same polygon', (skin) => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t1\t1', 'AUL\t0\t48\t1\t1\tTAP\tDEF',
    'TAP\t0\t144\t2\t8', 'ADR\t0\t144\t2\t8\tTAP\tDEF',
    'TAP\t0\t240\t4\t8', 'AUR\t0\t240\t4\t8\tTAP\tPNK',
    'TAP\t0\t300\t4\t8', 'ADL\t0\t300\t4\t8\tTAP\tGRN',
  ].join('\n')), 1);
  model.setSkin(skin);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const arrows = model.marks.filter(mark => mark.style === 'arrow');
  const colors: string[] = [];
  ctx.fill.mockImplementation(() => colors.push(ctx.fillStyle));
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  expect(colors.slice(-4)).toEqual(['#3fe03a', '#ff74dc', '#ff74dc', '#3fe03a']);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  expect(ctx.stroke).toHaveBeenCalledTimes(4);
  for (const [i, mark] of arrows.entries()) {
    const line = playheadBounds(model.columns[0], 0, mark.resTick, grid);
    const [notch, right, , tip] = ctx.lineTo.mock.calls.slice(i * 5, i * 5 + 5);
    const [left] = ctx.moveTo.mock.calls.at(i - arrows.length)!;
    const center = line.x + (mark.lane + mark.width / 2) * LANE_WIDTH;
    const sign = mark.direction?.endsWith('L') ? -1 : 1;
    expect(Math.sign(tip[0] - notch[0])).toBe(sign);
    expect(tip[0] - center).toBeCloseTo([-10.575, 0, 10.739, 0][i], 2);
    expect((left + right[0]) / 2 - center).toBeCloseTo([0, -10.739, 0, 10.739][i], 2);
    expect(right[0] - left).toBeCloseTo(i === 0 ? 5.85 : 54);
    const y = (notch[1] + tip[1]) / 2;
    expect(hitOverview(model, (notch[0] + tip[0]) / 2, y, grid, 1)?.mark).toBe(mark);
    expect(hitOverview(model, markCenter(mark) * LANE_WIDTH + line.x - sign * mark.arrowWidth! * LANE_WIDTH / 2, y, grid, 1)?.mark)
      .toBeUndefined();
    expect(hitOverview(model, center, line.y, grid, 1)?.mark?.kind).toBe('TAP');
  }
});

it('projects the AIR mesh and UVs, caches mirrored variants, and hits only the baked ink', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t4\t4', 'AUL\t0\t48\t4\t4\tTAP\tPNK',
    'TAP\t0\t96\t4\t4', 'AUR\t0\t96\t4\t4\tTAP\tPNK',
    'TAP\t0\t144\t4\t4', 'AUR\t0\t144\t4\t4\tTAP\tPNK',
  ].join('\n')), 1);
  const mesh = {
    role: 'base', blend: 'alpha', rect: [0, 0, 0.5, 1],
    verts: [-5.5, 0, -5, 0, 1, 1, 5.5, 0, -5, 1, 1, 1, 4.9, 15.495, -9.152, 0, 0, 1, 15.9, 15.495, -9.152, 1, 0, 1],
    indices: [0, 1, 2, 2, 1, 3],
  };
  const pack = { notesAtlas: { rects: {}, meshes: { ntt_airuptilt_pnk: { '04': [
    mesh, { ...mesh, role: 'add', blend: 'additive', rect: [0.5, 0, 1, 1] },
  ] } } } } as unknown as GameAssetPack;
  const atlas = atlasCanvas();
  const baked = new Map<HTMLCanvasElement, ImageData>();
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (contexts.has(this)) return contexts.get(this)!;
    const { ctx, canvasContext } = recordCanvas();
    Object.assign(ctx, {
      createImageData: pixelData,
      putImageData: (pixels: ImageData) => baked.set(this, pixels),
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const pixels = pixelData(w, h);
        const additive = ctx.drawImage.mock.calls[0][1] === 64;
        for (let i = 0; i < w * h; i++) {
          if (i % w < w / 2) continue;
          const tail = i >= w * h / 2;
          pixels.data.set(additive ? (tail ? [0, 0, 0, 0] : [64, 32, 0, 128])
            : tail ? [240, 240, 240, 255] : [32, 96, 0, 255], i * 4);
        }
        return pixels;
      },
    });
    contexts.set(this, canvasContext);
    return canvasContext;
  });
  const sprites = new OverviewSprites();
  expect(sprites.prepare(model.marks, pack, null)).toBe(false);
  expect(sprites.prepare(model.marks, pack, atlas)).toBe(true);
  model.setSkin('official');
  const [left, right, repeated] = model.marks.filter((mark) => mark.style === 'arrow');
  const leftSprite = sprites.get(left)!;
  const rightSprite = sprites.get(right)!;
  expect(rightSprite).toBe(sprites.get(repeated));
  expect(leftSprite).not.toBe(rightSprite);
  const art = baked.get(rightSprite.surface as HTMLCanvasElement)!;
  const leftArt = baked.get(leftSprite.surface as HTMLCanvasElement)!;
  expect(art.height).toBe(17);
  const row = Math.floor(art.height / 2) * art.width;
  const solid = Math.floor(art.width * 0.64);
  const transparent = Math.floor(art.width * 0.36);
  const at = (image: ImageData, x: number) => [...image.data.slice((row + x) * 4, (row + x) * 4 + 4)];
  expect(at(art, solid)).toEqual([64, 112, 0, 255]);
  expect(at(art, transparent)).toEqual([0, 0, 0, 0]);
  expect(at(leftArt, art.width - 1 - solid)).toEqual(at(art, solid));
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);
  const [, , , , , x, y, width, height] = ctx.drawImage.mock.calls.find(([source]) => source === rightSprite.surface)!;
  const shear = right.arrowShear! * LANE_WIDTH;
  expect(ctx.transform).toHaveBeenCalledWith(1, 0, -shear / height, 1, shear * (1 + y / height), 0);
  const hit = (u: number) =>
    hitOverview(model, x + width * u + shear * 0.485, y + height * 0.515, grid, 1, 1, 1, 0, sprites)?.mark;
  expect(hit((solid + 0.5) / art.width)).toBe(right);
  expect(hit((transparent + 0.5) / art.width)).toBeUndefined();
});

it.each([12, 6])('fits chevrons between same-lane notes %i ticks apart', (gap) => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t8', 'AIR\t0\t48\t0\t8\tTAP\tDEF',
    `TAP\t0\t${48 + gap}\t0\t8`, `AIR\t0\t${48 + gap}\t0\t8\tTAP\tDEF`,
  ].join('\n')), 1);
  const [first, arrow, next, nextArrow] = model.marks;
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, NO_LAYERS, grid, {
    left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1, pixelScale: 5,
  });
  const [x, bottom] = ctx.moveTo.mock.calls.at(-2)!;
  const [tipX, top] = ctx.lineTo.mock.calls.at(-7)!;
  const [right] = ctx.lineTo.mock.calls.at(-9)!;
  const timeline = playheadBounds(model.columns[0], 0, first.resTick, grid);
  expect(bottom - top).toBeCloseTo(arrow.height);
  expect(arrow.height).toBeGreaterThan(0);
  expect(arrow.height).toBeLessThan(nextArrow.height);
  expect(right - x).toBeCloseTo(6 * LANE_WIDTH);
  expect(tipX).toBeCloseTo(timeline.x + 4 * LANE_WIDTH);
  expect(bottom).toBeLessThan(timeline.y - first.height / 2);
  expect(top).toBeGreaterThan(timeline.y - gap * TICK_HEIGHT + next.height / 2);
  expect(ctx.moveTo.mock.calls.at(-1)![1]).toBeLessThan(top);
});

it('keeps simultaneous overlapping arrows distinct and horizontally hittable', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t3\t4', 'TAP\t0\t48\t5\t4',
    'AUL\t0\t48\t3\t4\tTAP\tDEF', 'AUR\t0\t48\t5\t4\tTAP\tDEF',
  ].join('\n')), 1);
  const [left, right] = model.marks.filter(mark => mark.style === 'arrow');
  const leftEdge = markCenter(left) + (left.arrowWidth ?? arrowSpan(left.width)) / 2;
  const rightEdge = markCenter(right) - (right.arrowWidth ?? arrowSpan(right.width)) / 2;
  expect(leftEdge).toBeLessThan(rightEdge);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, left.resTick, grid);
  for (const arrow of [left, right]) {
    expect(hitOverview(model, line.x + markCenter(arrow) * LANE_WIDTH, line.y - arrow.above!, grid, 1)?.mark).toBe(arrow);
  }
});

it('narrows an asymmetric AIR chord about each note anchor', () => {
  const chart = 'TAP\t0\t48\t2\t8\nAUR\t0\t48\t2\t8\tTAP\tDEF';
  const alone = new OverviewModel(parseC2s(chart), 1).marks.find((mark) => mark.style === 'arrow')!;
  const chord = new OverviewModel(parseC2s(`${chart}\nTAP\t0\t48\t6\t2\nAUL\t0\t48\t6\t2\tTAP\tDEF`), 1);
  const [first, second] = chord.marks.filter((mark) => mark.style === 'arrow');
  expect(first.arrowWidth!).toBeLessThan(alone.arrowWidth!);
  expect(markCenter(first) + first.arrowWidth! / 2).toBeLessThan(markCenter(second) - second.arrowWidth! / 2);
  expect(markCenter(first) - first.arrowShear! / 2).toBeCloseTo(6);
  expect(markCenter(second) - second.arrowShear! / 2).toBeCloseTo(7);
  expect(first.height).toBe(alone.height);
});

it('keeps the final AIR chord clear of a following TAP outside its fitted width', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t1', 'TAP\t0\t48\t0\t2',
    'AUR\t0\t48\t0\t1\tTAP\tDEF', 'AUL\t0\t48\t0\t2\tTAP\tDEF',
    'TAP\t0\t54\t1\t1',
  ].join('\n')), 1);
  for (const skin of ['flat', 'official'] as const) {
    model.setSkin(skin);
    const right = model.marks.find(({ direction }) => direction === 'AUR')!;
    const tap = model.marks.find(({ resTick }) => resTick === 54)!;
    const overlaps = markCenter(right) + right.arrowWidth! / 2 > tap.lane &&
      right.above! + right.height / 2 > 6 * TICK_HEIGHT - tap.height / 2;
    expect(overlaps).toBe(false);
    const grid = overviewGrid(model);
    const at = playheadBounds(model.columns[0], 0, 54, grid);
    expect(hitOverview(model, at.x + 1.5 * LANE_WIDTH, at.y, grid, 1)?.mark).toBe(tap);
  }
});

it('separates AIR notes that share a centre, with both slots selectable', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t4\t4', 'TAP\t0\t48\t5\t2',
    'AIR\t0\t48\t4\t4\tTAP\tDEF', 'AIR\t0\t48\t5\t2\tTAP\tDEF',
  ].join('\n')), 1);
  const [left, right] = model.marks.filter(({ style }) => style === 'arrow');
  const grid = overviewGrid(model);
  const at = playheadBounds(model.columns[0], 0, 48, grid);
  expect(markCenter(left) + left.arrowWidth! / 2).toBeLessThan(markCenter(right) - right.arrowWidth! / 2);
  expect((markCenter(left) + markCenter(right)) / 2).toBeCloseTo(6);
  for (const mark of [left, right]) {
    expect(hitOverview(model, at.x + markCenter(mark) * LANE_WIDTH, at.y - mark.above!, grid, 1)?.mark).toBe(mark);
  }
});

it('keeps the arcade width in a short AIR and reduces only the shear at a field edge', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t15\t1', 'AUR\t0\t48\t15\t1\tTAP\tDEF',
    'TAP\t0\t96\t6\t2', 'AUR\t0\t96\t6\t2\tTAP\tDEF', 'TAP\t0\t104\t6\t2',
    'TAP\t0\t144\t0\t8', 'AIR\t0\t144\t0\t8\tTAP\tDEF',
    'TAP\t0\t192\t0\t16', 'ADW\t0\t192\t0\t16\tTAP\tDEF',
  ].join('\n')), 1);
  const [edge, short, up, down] = model.marks.filter(mark => mark.style === 'arrow');
  const flatWidths = [up.arrowWidth!, down.arrowWidth!];
  const verify = () => {
    expect(edge.height).toBe(16);
    expect(markCenter(edge) + edge.arrowWidth! / 2).toBeCloseTo(16);
    expect(edge.arrowShear! * LANE_WIDTH).toBeCloseTo(1.575);
    expect((edge.arrowWidth! - edge.arrowShear!) * LANE_WIDTH).toBeCloseTo(5.85);
    expect(short.height).toBeLessThan(8);
    expect((short.arrowWidth! - short.arrowShear!) * LANE_WIDTH).toBeCloseTo(9);
    expect(short.arrowShear! * LANE_WIDTH / short.height).toBeCloseTo(0.671);
  };
  verify();
  expect(flatWidths).toEqual([6, 6]);
  model.setSkin('official');
  verify();
  expect(up.arrowWidth! / up.width).toBeCloseTo(0.75);
  expect(down.arrowWidth! / down.width).toBeCloseTo(0.853125);
});

it.each([
  ['DEF', '#8fe01c', '#6dff0b'],
  ['PNK', '#e14ebd', '#dd4eba'],
] as const)('draws %s Air Hold and Air Slide bands and magenta actions', (color, band, lineColor) => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t48\t0\t4', `AHD\t0\t48\t0\t4\tTAP\t96\t${color}`,
    'TAP\t0\t48\t8\t4', `ASD\t0\t48\t8\t4\tTAP\t5\t96\t10\t4\t5\t${color}`,
  ].join('\n')), 1);
  expect(model.ribbons.map(ribbon => [ribbon.kind, ribbon.color])).toEqual([['AIR_SLIDE', color], ['AIR_HOLD', color]]);
  const actions = model.marks.filter(mark => model.chart.judgeTicks[mark.tickIndex].category === 'AIR_ACTION');
  expect(actions.map(mark => [markColor(mark), overviewSpriteFamily(mark)]))
    .toEqual([['#ff01b4', 'ntt_ahact'], ['#ff01b4', 'ntt_ahact']]);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 48, grid);
  const { ctx, canvasContext } = recordCanvas();
  const painted: string[] = [];
  const strokes: string[] = [];
  ctx.fill.mockImplementation(() => painted.push(ctx.fillStyle));
  ctx.stroke.mockImplementation(() => strokes.push(ctx.strokeStyle));
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  // Each band is painted once under the notes and once over them.
  expect(painted.filter(ink => ink === band)).toHaveLength(4);
  expect(strokes.filter(ink => ink === lineColor)).toHaveLength(2);
  expect(painted.filter(ink => ink === '#ff01b4')).toHaveLength(2);
  expect(painted.filter(ink => ink === '#b0dcff')).toHaveLength(2);
  expect(ctx.moveTo).toHaveBeenCalledWith(line.x + 0.5 * LANE_WIDTH, line.y);
  expect(ctx.moveTo).toHaveBeenCalledWith(line.x + 2 * LANE_WIDTH, line.y);
  expect(ctx.moveTo).toHaveBeenCalledWith(line.x + 8.5 * LANE_WIDTH, line.y);
  expect(ctx.moveTo).toHaveBeenCalledWith(line.x + 10 * LANE_WIDTH, line.y);
});

it.each(['flat', 'official'] as const)('draws and picks a thin Air-Action frame around a Crush and ground note in the %s skin', (skin) => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t24\t0\t8', 'AHD\t0\t24\t0\t8\tTAP\t72\tDEF',
    'CHR\t0\t96\t0\t8\tCE', 'ALD\t0\t96\t0\t8\t38400\t5.0\t1\t0\t8\t1.0\tRED',
  ].join('\n')), 1);
  model.setSkin(skin);
  const action = model.marks.find(mark => mark.kind === 'AIR_HOLD' && mark.style === 'tail')!;
  const crush = model.marks.find(mark => mark.kind === 'AIR_CRUSH')!;
  const note = model.marks.find(mark => mark.kind === 'EXTAP')!;
  const sprites = new OverviewSprites();
  const magenta = skin === 'official' ? 'rgb(241, 9, 160)' : NOTE_COLORS.AIR_HOLD;
  if (skin === 'official') {
    const baked = recordCanvas();
    Object.assign(baked.ctx, { getImageData: () => ({ data: new Uint8ClampedArray([241, 9, 160, 255]) }) });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
    const pack = testPack('/pack');
    pack.notesAtlas.rects.ntt_ahact_08 = pack.notesAtlas.rects.ntt_tap_04;
    sprites.prepare(model.marks, pack, atlasCanvas());
  }
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  for (const [scale, pixelScale] of [[0.45, 0.45], [2, 4]]) {
    const { ctx, canvasContext } = recordCanvas();
    const fills = trackFills(ctx);
    const pixelOffsetY = 0.37;
    const view = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale, pixelScale, pixelOffsetY };
    drawOverview(canvasContext, model, NO_LAYERS, grid, view, sprites);
    const air = fills.filter(fill => fill.color === magenta);
    const purple = fills.filter(fill => fill.color === NOTE_COLORS.AIR_CRUSH);
    expect(air).toHaveLength(4);
    expect(purple).toHaveLength(4);
    const [top, bottom] = air;
    // Exactly on its own time, give or take the snap to device pixels.
    expect(Math.abs((top.y + bottom.y + bottom.h) / 2 - line.y) * pixelScale).toBeLessThan(0.5 + 1e-6);
    expect(top.h * scale).toBeCloseTo(scale < 0.8 ? 1 : 1.5);
    expect(top.y + top.h).toBeLessThan(purple[0].y);
    expect(bottom.y).toBeGreaterThan(purple[1].y + purple[1].h);
    const pick = (y: number, touch = false) =>
      hitOverview(model, line.x + 4 * LANE_WIDTH, y, grid, scale, pixelScale, pixelScale, pixelOffsetY, sprites, touch);
    expect(pick(top.y + top.h / 2)).toEqual({ resTick: 96, mark: action });
    expect(pick(purple[0].y + purple[0].h / 2)?.mark).toBe(crush);
    expect(pick(line.y, true)?.mark).toBe(note);
    const hits = new OverviewHitStack();
    const center = hitOverview(model, line.x + 4 * LANE_WIDTH, line.y, grid, scale, pixelScale, pixelScale, pixelOffsetY,
      sprites, true, false, undefined, hits);
    expect(center?.mark).toBe(note);
    expect(stackMarks(hits)).toEqual([note, action]);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  }
});

it('frames adjacent Air-Actions together and picks the empty one through its center', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t24\t0\t4', 'AHD\t0\t24\t0\t4\tTAP\t72\tDEF',
    'TAP\t0\t24\t4\t4', 'AHD\t0\t24\t4\t4\tTAP\t72\tDEF',
    'TAP\t0\t24\t12\t4', 'AHD\t0\t24\t12\t4\tTAP\t72\tDEF', 'TAP\t0\t96\t0\t4', 'CHR\t0\t99\t0\t4\tCE',
  ].join('\n')), 1);
  const actions = model.marks.filter(mark => mark.kind === 'AIR_HOLD' && mark.style === 'tail');
  expect(actions.map(mark => mark.framesNote)).toEqual([true, true, false]);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.5 });
  const frames = fills.filter(fill => fill.color === NOTE_COLORS.AIR_HOLD);
  expect(frames).toHaveLength(8);
  expect(frames[0].y).toBe(frames[4].y);
  expect(frames[1].y).toBe(frames[5].y);
  const pick = (lane: number, y: number) => hitOverview(model, line.x + lane * LANE_WIDTH, y, grid, 0.5)?.mark;
  expect(pick(6, line.y)).toBe(actions[1]);
  expect(pick(2, line.y)?.kind).toBe('TAP');
  expect(pick(2, frames[0].y + 0.25)?.kind).toBe('EXTAP');
  expect(pick(14, line.y)).toBe(actions[2]);
});

it('omits decorative Crushes and renders a judged Crush only at its actual ticks', () => {
  const model = new OverviewModel(parseC2s([
    'ALD\t0\t48\t0\t4\t0\t5\t96\t0\t4\t5\tCYN',
    'ALD\t0\t48\t8\t4\t48\t5\t96\t8\t4\t5\tCYN',
  ].join('\n')), 1);
  expect(model.chart.notes).toHaveLength(2);
  expect(model.ribbons).toEqual([]);
  expect(model.marks.map(mark => [mark.kind, mark.lane, mark.resTick]))
    .toEqual([48, 96, 144].map(tick => ['AIR_CRUSH', 8, tick]));
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 48, grid);
  const between = playheadBounds(model.columns[0], 0, 72, grid);
  expect(hitOverview(model, line.x + 2 * LANE_WIDTH, line.y, grid, 1)?.mark).toBeUndefined();
  expect(hitOverview(model, line.x + 10 * LANE_WIDTH, line.y, grid, 1)?.mark).toBe(model.marks[0]);
  expect(hitOverview(model, line.x + 10 * LANE_WIDTH, between.y, grid, 1)?.mark).toBeUndefined();
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  // One frame of four sides and an inside for each tick.
  expect(fills.filter(({ color }) => color === markColor(model.marks[0]))).toHaveLength(15);
  expect(ctx.stroke).not.toHaveBeenCalled();
});

it('clips note and arrow ink to the same half-open track boundary used for hit testing', () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t48\t14\t4\nAUR\t0\t48\t14\t4\tTAP\tDEF'), 1);
  const [tap, arrow] = model.marks;
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 48, grid);
  const { ctx, canvasContext } = recordCanvas();
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  expect(ctx.rect.mock.calls.at(-1)?.slice(0, 3)).toEqual([line.x, expect.any(Number), FIELD_WIDTH]);
  expect(ctx.clip.mock.invocationCallOrder.at(-1)).toBeLessThan(ctx.fill.mock.invocationCallOrder[0]);
  expect(ctx.restore.mock.invocationCallOrder.at(-1)).toBeGreaterThan(ctx.fill.mock.invocationCallOrder.at(-1)!);
  const edge = line.x + FIELD_WIDTH;
  const arrowY = line.y - arrow.above! + arrow.height * 0.23;
  expect(hitOverview(model, edge - 1, line.y, grid, 1)?.mark).toBe(tap);
  expect(hitOverview(model, edge - 1, arrowY, grid, 1)?.mark).toBe(arrow);
  expect(hitOverview(model, edge, line.y, grid, 1)).toBeNull();
  expect(hitOverview(model, edge + 1, arrowY, grid, 1)).toBeNull();
});

it('reuses the muted slide and hold profiles and draws the centreline along a narrowing slide', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t0\t0\t12\t96\t8\t4\nHLD\t0\t0\t12\t2\t120'), 1);
  const baked = recordCanvas();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  const sprites = new OverviewSprites();
  sprites.prepareRibbons(model.ribbons);
  const slide = sprites.ribbonProfile('SLIDE')!;
  const hold = sprites.ribbonProfile('HOLD')!;
  expect(baked.gradient.addColorStop.mock.calls).toEqual([
    [0, '#d5935198'], [0.08, '#d5935198'], [0.92, '#ca834b98'], [1, '#ca834b98'],
    [0, '#8152bc98'], [0.08, '#409daeb8'], [0.92, '#409daeb8'], [1, '#8152bc98'],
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
  expect(ctx.clip).toHaveBeenCalledTimes(8);
  expect(getContext).toHaveBeenCalledTimes(2);
});

function recordRibbonPixels(texture: (width: number, height: number) => ImageData) {
  const pixels = new Map<HTMLCanvasElement, ImageData>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const { ctx, canvasContext } = recordCanvas();
    Object.assign(ctx, {
      createImageData: pixelData,
      putImageData: (image: ImageData, x: number, y: number, _dx = 0, _dy = 0, w = image.width, h = image.height) => {
        let raster = pixels.get(this);
        if (!raster) pixels.set(this, raster = pixelData(this.width, this.height));
        for (let row = 0; row < h; row++) {
          const offset = row * image.width * 4;
          raster.data.set(image.data.subarray(offset, offset + w * 4), ((y + row) * raster.width + x) * 4);
        }
      },
      getImageData: (_x: number, _y: number, w: number, h: number) => texture(w, h),
    });
    return canvasContext;
  });
  return pixels;
}

it('stretches native ribbon UVs in opposite directions and warps a continuous Slide across its curve nodes', () => {
  const model = new OverviewModel(parseC2s([
    'HLD\t0\t0\t12\t4\t96', 'SLC\t0\t0\t0\t8\t48\t4\t4', 'SLD\t0\t48\t4\t4\t48\t8\t2',
  ].join('\n')), 1);
  const source = atlasCanvas();
  const pixels = recordRibbonPixels((w, h) => {
    const data = pixelData(w, h);
    expect([w, h]).toEqual([4, 4]);
    for (let i = 0; i < w * h; i++) data.data.set([Math.floor(i / w) * 80, (i % w) * 80, 0, 255], i * 4);
    return data;
  });
  const sprites = new OverviewSprites();
  for (const [layerIndex, name] of ['hold_joint', 'slide_joint', 'slide_line'].entries()) {
    sprites.ribbonSkin.accept({ name, layerIndex, file: '', source: '', origWidth: 4, origHeight: 4, tiled: true }, source);
  }
  sprites.prepareRibbons(model.ribbons);
  while (sprites.ribbonSkin.hasPending) sprites.ribbonSkin.bakePending();
  const [hold, slide] = model.ribbons;
  expect([...slide.textureV!]).toEqual([0, 0.5, 0.5, 1]);
  const holdStamp = sprites.ribbonSkin.get(hold)!.body!;
  const slideArt = sprites.ribbonSkin.get(slide)!;
  const slideStamp = slideArt.body!;
  const sample = (pixel: ImageData, x: number, y: number) =>
    [...pixel.data.slice((y * pixel.width + x) * 4, (y * pixel.width + x) * 4 + 4)];
  const holdInk = pixels.get(holdStamp.surface as HTMLCanvasElement)!;
  const slideInk = pixels.get(slideStamp.surface as HTMLCanvasElement)!;
  expect(sample(holdInk, 1, 0)).toEqual([12, 62, 24, 255]);
  expect(sample(holdInk, 1, holdInk.height - 1)).toEqual([146, 62, 24, 255]);
  expect(sample(slideInk, slideStamp.sourceX! + 121, slideStamp.sourceY!)).toEqual([155, 111, 22, 255]);
  expect(sample(slideInk, slideStamp.sourceX! + 54, slideStamp.sourceY! + slideStamp.sourceHeight! - 1)).toEqual([11, 111, 22, 255]);
  expect(sample(slideInk, slideStamp.sourceX! + 54, slideStamp.sourceY!)[3]).toBe(0);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);
  expect(ctx.drawImage.mock.calls.map(([image]) => image)).toEqual([holdStamp.surface, slideStamp.surface, slideArt.guide!.surface]);
  sprites.clear();
  expect([holdStamp.surface.height, slideStamp.surface.height, slideArt.guide!.surface.height]).toEqual([1, 1, 1]);
});

it('composites the official Hold over the deck and draws the toned Air roof only once', () => {
  const model = new OverviewModel(parseC2s([
    'HLD\t0\t48\t0\t4\t96', 'TAP\t0\t48\t4\t8', 'AHD\t0\t48\t4\t8\tTAP\t96\tDEF',
  ].join('\n')), 1);
  const source = atlasCanvas();
  const pixels = recordRibbonPixels((w, h) => {
    const data = pixelData(w, h);
    for (let i = 0; i < w * h; i++) data.data.set(i % w < w / 2 ? [238, 251, 0, 255] : [57, 255, 16, 255], i * 4);
    return data;
  });
  const sprites = new OverviewSprites();
  for (const [layerIndex, name] of ['hold_joint', 'airhold_joint'].entries()) {
    sprites.ribbonSkin.accept({ name, layerIndex, file: '', source: '', origWidth: 4, origHeight: 4, tiled: true }, source);
  }
  sprites.prepareRibbons(model.ribbons);
  while (sprites.ribbonSkin.hasPending) sprites.ribbonSkin.bakePending();
  const [hold, air] = model.ribbons.map(ribbon => sprites.ribbonSkin.get(ribbon)!.body!.surface);
  const roofPixels = pixels.get(air as HTMLCanvasElement)!.data;
  const colors = Array.from({ length: roofPixels.length / 4 }, (_, i) => [...roofPixels.slice(i * 4, i * 4 + 3)]);
  expect(colors).toContainEqual([83, 213, 0]);
  expect(colors).toContainEqual([20, 246, 16]);
  const { ctx, canvasContext } = recordCanvas();
  const calls: unknown[][] = [];
  ctx.drawImage.mockImplementation(image => calls.push([image, ctx.globalAlpha, ctx.globalCompositeOperation]));
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);
  expect(calls).toEqual([[hold, 0.8, 'source-over'], [air, 27 / 255, 'source-over']]);
});

it('keeps eight overlapping official Slides below the body colour cap and draws guides and rungs above them', () => {
  const model = new OverviewModel(parseC2s(Array.from({ length: 8 }, (_, i) =>
    `SLD\t0\t${8 + i * 8}\t${i}\t8\t${240 - i * 8}\t${i}\t8`).join('\n')), 1);
  const source = atlasCanvas();
  const pixels = recordRibbonPixels((w, h) => {
    const data = pixelData(w, h);
    for (let i = 0; i < w * h; i++) data.data.set([14, 226, 255, 255], i * 4);
    return data;
  });
  const sprites = new OverviewSprites();
  for (const [layerIndex, name] of ['slide_joint', 'slide_line'].entries()) {
    sprites.ribbonSkin.accept({ name, layerIndex, file: '', source: '', origWidth: 4, origHeight: 4, tiled: true }, source);
  }
  sprites.prepareRibbons(model.ribbons);
  const art = model.ribbons.map(ribbon => sprites.ribbonSkin.get(ribbon)!);
  const stampKey = (image: HTMLCanvasElement, x: number, y: number) => [atlasPages.indexOf(image), x, y].join('/');
  const atlasPages = [...new Set(art.map(({ body }) => body!.surface as HTMLCanvasElement))];
  expect(sprites.ribbonSkin.hasPending).toBe(false);
  expect(atlasPages).toHaveLength(1);
  const bodies = new Set(art.map(({ body }) => stampKey(body!.surface as HTMLCanvasElement, body!.sourceX!, body!.sourceY!)));
  const guides = new Set(art.map(({ guide }) => stampKey(guide!.surface as HTMLCanvasElement, guide!.sourceX!, guide!.sourceY!)));
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  const pixelX = line.x + 7.5 * LANE_WIDTH;
  const { ctx, canvasContext } = recordCanvas();
  const blended: number[][] = [];
  let rgb = [27, 38, 55];
  const fills = trackFills(ctx);
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage.mockImplementation((image, sx, sy, sw, sh, x, y, width, height) => {
    if (!bodies.has(stampKey(image, sx, sy))) return;
    expect(ctx.globalCompositeOperation).toBe('source-over');
    const src = pixels.get(image)!;
    const col = sx + Math.floor((pixelX - x) / width * sw);
    const row = sy + Math.floor((line.y - y) / height * sh);
    const offset = (row * src.width + col) * 4;
    expect(src.data[offset + 3]).toBe(255);
    rgb = rgb.map((value, i) => Math.round(value + (src.data[offset + i] - value) * ctx.globalAlpha));
    blended.push(rgb);
  });
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);
  expect(blended).toHaveLength(8);
  expect(blended[0]).toEqual([21, 128, 151]);
  expect(blended[7]).toEqual([19, 151, 175]);
  expect(ctx.drawImage).toHaveBeenCalledTimes(16);
  expect(ctx.drawImage.mock.calls.slice(0, 8).every(([image, sx, sy]) => bodies.has(stampKey(image, sx, sy)))).toBe(true);
  expect(ctx.drawImage.mock.calls.slice(8).every(([image, sx, sy]) => guides.has(stampKey(image, sx, sy)))).toBe(true);
  const firstRung = fills.findIndex(({ color }) => color === '#bdf5ff');
  expect(firstRung).toBeGreaterThanOrEqual(0);
  const lastGuide = ctx.drawImage.mock.invocationCallOrder.at(-1)!;
  expect(ctx.stroke.mock.invocationCallOrder[0]).toBeGreaterThan(lastGuide);
  expect(ctx.fillRect.mock.invocationCallOrder[firstRung]).toBeGreaterThan(lastGuide);
});

it('bakes visible strips first in bounded batches and reuses their atlas stamp across columns', () => {
  const model = new OverviewModel(parseC2s([
    'SLD\t0\t48\t0\t12\t192\t6\t6',
    'SLD\t2\t48\t2\t6\t12\t4\t4',
    'SLD\t3\t48\t2\t6\t12\t4\t4',
  ].join('\n')), 1);
  recordRibbonPixels(pixelData);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => time++);
  let time = 0;
  const skin = new OverviewSprites().ribbonSkin;
  skin.prepare(model.ribbons);
  skin.accept({ name: 'slide_joint', layerIndex: 0, file: '', source: '', origWidth: 4, origHeight: 4, tiled: true }, atlasCanvas());
  const [background, visible, repeated] = model.ribbons;
  const grid = overviewGrid(model);
  expect(skin.get(visible)?.body).toBeUndefined();
  prioritizeOverviewRibbonBakes(skin, model.columns, grid, INSET + 2 * COLUMN_WIDTH, 0, INSET + 3 * COLUMN_WIDTH, grid.height);
  skin.bakePending(5);
  expect(skin.hasPending).toBe(true);
  expect(skin.get(background)?.body).toBeUndefined();
  const stamp = skin.get(visible)!.body!;
  expect(stamp).toBeDefined();
  expect(skin.get(repeated)?.body).toMatchObject({
    surface: stamp.surface, sourceX: stamp.sourceX, sourceY: stamp.sourceY,
  });
  expect(clock).toHaveBeenCalledTimes(6);
  skin.prepare([visible]);
  expect(stamp.surface.width).toBe(1);
  expect(skin.get(background)).toBeUndefined();
  skin.clear();
  expect(skin.hasPending).toBe(false);
});

it('draws a parallel-sided moving Slide with the shared affine texture', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t48\t1\t4\t96\t5\t4'), 1);
  recordRibbonPixels(pixelData);
  const sprites = new OverviewSprites();
  sprites.prepareRibbons(model.ribbons);
  sprites.ribbonSkin.accept({ name: 'slide_joint', layerIndex: 0, file: '', source: '', origWidth: 4, origHeight: 4, tiled: true }, atlasCanvas());
  expect(sprites.ribbonSkin.hasPending).toBe(false);
  const stamp = sprites.ribbonSkin.get(model.ribbons[0])!.body!;
  const grid = overviewGrid(model);
  const tail = playheadBounds(model.columns[0], 0, 144, grid);
  const { ctx, canvasContext } = recordCanvas();
  drawOverview(canvasContext, model, NO_LAYERS, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 }, sprites);
  expect(ctx.transform).toHaveBeenCalledExactlyOnceWith(1, 0, -0.25, 1, tail.x + 45, tail.y);
  expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(stamp.surface, 0, 0, 4, 4, 0, 0, 36, 144);
});

it.each([
  { note: 'HLD\t0\t48\t4\t4\t96', ink: '#ffbe78' }, { note: 'SLD\t0\t48\t4\t4\t96\t4\t4', ink: '#7fe3f5' },
])('outlines both sides of $note over the judgement fills', ({ note, ink }) => {
  const model = new OverviewModel(parseC2s(`${note}\nTAP\t0\t96\t4\t4`), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const edges: { order: number; left: number; right: number; inset: number }[] = [];
  ctx.stroke.mockImplementation(() => {
    // The dashed line down the middle has the same colour.
    if (ctx.strokeStyle !== ink || ctx.setLineDash.mock.calls.at(-1)?.[0].length) return;
    const [left, right] = ctx.moveTo.mock.calls.slice(-2).map(([x]) => x);
    edges.push({ order: ctx.stroke.mock.invocationCallOrder.at(-1)!, left, right, inset: ctx.lineWidth / 2 });
  });
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  expect(edges).toHaveLength(1);
  expect(ctx.setLineDash.mock.calls).toEqual(note.startsWith('SLD') ? [[[6, 5]], [[]]] : []);
  const [{ order, left, right, inset }] = edges;
  expect(left - inset).toBeCloseTo(line.x + 4 * LANE_WIDTH);
  expect(right + inset).toBeCloseTo(line.x + 8 * LANE_WIDTH);
  const lastFill = fills.map(({ color }) => color).lastIndexOf(CRITICAL_FILL);
  expect(order).toBeGreaterThan(ctx.fillRect.mock.invocationCallOrder[lastFill]);
});

it('stacks notes in the layer order of the game', () => {
  // The Air Slide comes first in the chart, and the notes after it used to cover it.
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t0\t0\t4', 'ASD\t0\t0\t0\t4\tTAP\t5\t192\t0\t4\t5\tDEF',
    'SLD\t0\t24\t0\t4\t96\t0\t4', 'HLD\t0\t24\t2\t4\t96',
    'CHR\t0\t48\t0\t4\tUP', 'FLK\t0\t48\t0\t4\tL', 'TAP\t0\t48\t0\t4',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const inks: string[] = [];
  const log = () => inks.push(ctx.fillStyle);
  ctx.fillRect.mockImplementation(log);
  ctx.fill.mockImplementation(log);
  ctx.stroke.mockImplementation(() => inks.push(`line ${ctx.strokeStyle}`));
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const order = ['#ca834b', 'line #ffbe78', '#409dae', 'line #7fe3f5', NOTE_COLORS.HOLD, NOTE_COLORS.TAP, NOTE_COLORS.FLICK,
    NOTE_COLORS.EXTAP, 'line #6dff0b', '#ff01b4'].map(ink => inks.lastIndexOf(ink));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it.each([false, true])('picks fully covered taps and distinct long notes with the tick layer set to %s', (ticks) => {
  const model = new OverviewModel(parseC2s([
    'HLD\t0\t48\t4\t4\t192', 'SLD\t0\t48\t4\t4\t192\t4\t4',
    'TAP\t0\t144\t4\t4', 'TAP\t0\t144\t4\t4', 'CHR\t0\t144\t4\t4\tCE',
    'TAP\t0\t144\t8\t4', 'TAP\t0\t149\t4\t4',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 144, grid);
  const hits = new OverviewHitStack();
  const x = line.x + 6 * LANE_WIDTH;
  const pick = (y: number, stack?: OverviewHitStack) =>
    hitOverview(model, x, y, grid, 2, 2, 2, 0, undefined, false, ticks, undefined, stack);
  const original = pick(line.y);
  expect(pick(line.y, hits)?.mark).toBe(original?.mark);
  const candidates = stackMarks(hits);
  expect(candidates.map(mark => mark.kind)).toEqual(['EXTAP', 'TAP', 'TAP', 'SLIDE', 'HOLD']);
  expect(candidates.every(mark => mark.resTick === 144 && mark.tickIndex >= 0)).toBe(true);
  expect(candidates[1].tickIndex).not.toBe(candidates[2].tickIndex);
  pick(line.y + 12, hits);
  expect(stackMarks(hits).map(mark => [mark.kind, mark.tickIndex])).toEqual([['SLIDE', -1], ['HOLD', -1]]);
});

it.each([
  ['TAP\t0\t96\t4\t4\nAHD\t0\t96\t4\t4\tTAP\t192\tDEF', ['TAP', 'AIR_HOLD']],
  ['CHR\t0\t96\t4\t4\tCE\nAIR\t0\t96\t4\t4\tCHR\tDEF', ['EXTAP', 'AIR']],
] as const)('offers the attached arrow from its exact head without adding nearby arrows', (head, kinds) => {
  const model = new OverviewModel(parseC2s(`${head}\nTAP\t0\t120\t4\t4\nAIR\t0\t120\t4\t4\tTAP\tDEF`), 1);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  const hits = new OverviewHitStack();
  hitOverview(model, line.x + 6 * LANE_WIDTH, line.y, grid, 2, 2, 2, 0, undefined, false, false, undefined, hits);
  expect(stackMarks(hits).map(mark => [mark.kind, mark.resTick])).toEqual(kinds.map(kind => [kind, 96]));
});

it('draws a Crush as a hollow frame and a Flick as a solid bar', () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t0\t12\t2', 'ALD\t0\t48\t0\t4\t48\t5.0\t96\t0\t4\t5.0\tCYN', 'FLK\t0\t48\t8\t4\tL',
  ].join('\n')), 1);
  const crush = model.marks.find(({ kind }) => kind === 'AIR_CRUSH')!;
  expect(markColor(crush)).toBe(NOTE_COLORS.AIR_CRUSH);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const bars: string[] = [];
  ctx.fill.mockImplementation(() => bars.push(ctx.fillStyle));
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const [inside, ...frame] = fills.filter(({ color }) => color === markColor(crush)).slice(0, 5);
  expect(inside.alpha).toBeLessThan(0.3);
  expect(frame.map(({ alpha }) => alpha)).toEqual([1, 1, 1, 1]);
  const area = [inside, ...frame].reduce((sum, { w, h }) => sum + w * h, 0);
  expect(area).toBeCloseTo(frame[0].w * crush.height);
  expect(bars).toContain(NOTE_COLORS.FLICK);
  expect(bars).not.toContain(markColor(crush));
});

it.each(['flat', 'official'] as const)('frames a ground note with the Crush on top of it in the %s skin', (skin) => {
  // Chaotic Order MASTER, bar 43: both start together, and the Crush used to turn the ExTap orange.
  const model = new OverviewModel(parseC2s([
    'CHR\t0\t96\t1\t6\tCE', 'AIR\t0\t96\t1\t6\tCHR\tDEF', 'ALD\t0\t96\t1\t6\t38400\t5.0\t1\t1\t6\t1.0\tRED',
    'ALD\t0\t192\t1\t6\t38400\t5.0\t1\t1\t6\t1.0\tRED',
  ].join('\n')), 1);
  model.setSkin(skin);
  const note = model.marks.find(({ kind }) => kind === 'EXTAP')!;
  const [crush, alone] = model.marks.filter(({ kind }) => kind === 'AIR_CRUSH');
  const arrow = model.marks.find(({ style }) => style === 'arrow')!;
  expect([crush.framesNote, alone.framesNote]).toEqual([true, false]);
  expect(crush.height).toBeGreaterThan(note.height);
  expect(arrow.above! - arrow.height / 2).toBeGreaterThanOrEqual(crush.height / 2);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const frame = fills.filter(({ color, y, h }) => color === markColor(crush) && Math.abs(y + h / 2 - line.y) < crush.height);
  expect(frame).toHaveLength(4);
  // The top and bottom bars leave the middle of the note alone.
  for (const { y, h } of frame.slice(0, 2)) expect(Math.abs(y + h / 2 - line.y)).toBeGreaterThan(note.height / 2 - 0.5);
});

it('traces a long note over the judgement fills with thin lines only, so no window looks narrower', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t48\t4\t8\t96\t4\t8\nTAP\t0\t96\t4\t8'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const order = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder.at(-1)!;
  const bodies: number[] = [];
  const strokes: { order: number; width: number; dash: number[]; x: number }[] = [];
  ctx.fill.mockImplementation(() => { if (ctx.fillStyle === '#409dae') bodies.push(order(ctx.fill)); });
  ctx.stroke.mockImplementation(() => {
    if (ctx.strokeStyle !== '#7fe3f5') return;
    strokes.push({ order: order(ctx.stroke), width: ctx.lineWidth, dash: ctx.setLineDash.mock.calls.at(-1)?.[0] ?? [], x: ctx.lineTo.mock.calls.at(-1)![0] });
  });
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const windows = fills.flatMap(({ color, w }, i) => color === CRITICAL_FILL ? [{ w, order: ctx.fillRect.mock.invocationCallOrder[i] }] : []);
  expect(windows.length).toBeGreaterThan(0);
  for (const { w } of windows) expect(w).toBe(8 * LANE_WIDTH);
  expect(Math.max(...bodies)).toBeLessThan(windows[0].order);
  const [spine, edges] = strokes;
  expect(strokes).toHaveLength(2);
  expect(spine.order).toBeGreaterThan(windows.at(-1)!.order);
  expect(spine.x).toBeCloseTo(line.x + 8 * LANE_WIDTH);
  expect(spine.dash.length).toBeGreaterThan(0);
  expect(edges.dash).toEqual([]);
  for (const { width } of strokes) expect(width * 2).toBeLessThanOrEqual(2);
});

it('marks only tightly sweeping slides as zigzags', () => {
  const sweep = Array.from({ length: 12 }, (_, i) =>
    `${i === 11 ? 'SLD' : 'SLC'}\t0\t${i * 4}\t${i % 2 ? 12 : 0}\t4\t4\t${i % 2 ? 0 : 12}\t4`).join('\n');
  expect(new OverviewModel(parseC2s(sweep), 1).ribbons.map(({ zigzag }) => zigzag)).toEqual([true]);
  expect(new OverviewModel(parseC2s('SLD\t0\t0\t0\t4\t96\t12\t4'), 1).ribbons.map(({ zigzag }) => zigzag)).toEqual([false]);
});

it.each(['HLD\t0\t0\t0\t4\t96', 'SLD\t0\t0\t0\t4\t96\t0\t4'])(
  'keeps a TAP legible where it crosses the ribbon %s', (ribbon) => {
    const model = new OverviewModel(parseC2s(`${ribbon}\nTAP\t0\t48\t0\t4\nTAP\t0\t48\t4\t4`), 1);
    const grid = overviewGrid(model);
    const { ctx, canvasContext } = recordCanvas();
    const colors: string[] = [];
    ctx.fill.mockImplementation(() => colors.push(ctx.fillStyle));
    drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
    expect(colors.filter(color => color === NOTE_COLORS.TAP || color === '#171923'))
      .toEqual(['#171923', NOTE_COLORS.TAP, NOTE_COLORS.TAP]);
    const line = playheadBounds(model.columns[0], 0, 48, grid);
    expect(hitOverview(model, line.x + 2 * LANE_WIDTH, line.y, grid, 1)?.mark?.kind).toBe('TAP');
  },
);

it('replaces checkpoint dots with inset rungs under notes while keeping the judge fills and scored caps', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t48\t2\t4\t192\nTAP\t0\t144\t2\t1'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 };
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true }, grid, area);
  expect(fills.filter(fill => fill.color === NOTE_COLORS.HOLD && fill.w === 3.6)).toHaveLength(3);
  const ranges = fills.filter(fill => fill.color === CRITICAL_FILL);
  expect(ranges.length).toBeGreaterThan(0);
  expect(ctx.fillText).not.toHaveBeenCalled();

  fills.length = 0;
  drawOverview(canvasContext, model, { ...NO_LAYERS, judge: true, ticks: true }, grid, area);
  const rungs = fills.filter(fill => fill.color === '#ffdbb1' && fill.w !== 7);
  expect(fills.filter(fill => fill.color === CRITICAL_FILL)).toEqual(ranges);
  expect(fills.some(fill => fill.color === NOTE_COLORS.HOLD && fill.w === 3.6)).toBe(false);
  expect(rungs).toHaveLength(3);
  for (let i = 0; i < rungs.length; i++) {
    const line = playheadBounds(model.columns[0], 0, 96 + i * 48, grid);
    expect(rungs[i].x).toBeCloseTo(line.x + 2 * LANE_WIDTH + 0.625);
    expect(rungs[i].w).toBeCloseTo(4 * LANE_WIDTH - 1.25);
    expect(rungs[i].y + rungs[i].h / 2).toBeCloseTo(line.y);
    expect(rungs[i].h * area.scale).toBeCloseTo(2.9);
  }
  expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(['5']);
  expect(ctx.measureText).not.toHaveBeenCalled();
  const line = playheadBounds(model.columns[0], 0, 144, grid);
  const hit = (lane: number) => hitOverview(model, line.x + lane * LANE_WIDTH, line.y, grid, 2, 2, 2, 0, undefined, false, true);
  expect(hit(2.5)?.mark?.kind).toBe('TAP');
  expect(hit(5.9)?.mark).toBe(model.marks.find(mark => mark.resTick === 144 && mark.kind === 'HOLD'));
  expect(hit(5.99)?.mark?.tickIndex).toBe(-1);
  fills.length = 0;
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid, { ...area, scale: 0.6, pixelScale: 1.2 });
  expect(fills.filter(fill => fill.color === '#ffdbb1' && fill.w !== 7).map(fill => fill.h * 1.2)).toEqual([2, 2, 2]);
});

it('tracks the moving Air Slide ribbon at each scored body tick, above Hold rungs and below TAPs', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t180', 'TAP\t0\t0\t4\t4', 'ASD\t0\t0\t4\t4\tTAP\t5\t192\t8\t8\t5\tDEF',
    'HLD\t0\t48\t4\t8\t192', 'TAP\t0\t96\t6\t2',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const rungs = fills.filter(({ color, w }) => color === '#b8ffca' && w !== 7);
  expect(rungs).toHaveLength(2);
  expect(rungs.map(({ x, y, w, h }) => [x - line.x, y + h / 2 - line.y, w])).toEqual([
    [6.75 * LANE_WIDTH + 0.625, 0, 4.5 * LANE_WIDTH - 1.25],
    [7.875 * LANE_WIDTH + 0.625, -72, 5.25 * LANE_WIDTH - 1.25],
  ]);
  expect(fills.findIndex(fill => fill.color === '#ffdbb1')).toBeLessThan(fills.indexOf(rungs[0]));
  const at = (lane: number, touch = false) => hitOverview(model, line.x + lane * LANE_WIDTH, line.y, grid, 2, 2, 2, 0, undefined, touch, true);
  expect(at(6.8)?.mark?.kind).toBe('TAP');
  expect(at(9, true)?.mark?.kind).toBe('AIR_SLIDE');
  expect(at(11.5)?.mark?.kind).toBe('HOLD');
  expect(at(9)?.mark?.longJudgements?.count).toBe(4);
});

it('counts Air starts and action ends and leaves an unjudged Air-Hold end out of the total', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t180', 'TAP\t0\t0\t0\t4', 'AHD\t0\t0\t0\t4\tTAP\t144\tDEF',
    'TAP\t0\t0\t8\t4', 'AHX\t0\t0\t8\t4\tTAP\t144\tDEF',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  expect(fills.filter(fill => fill.color === '#dcffab' && fill.w !== 7).map(({ x, y, w, h }) => [x, y + h / 2, w]))
    .toEqual([[line.x + 0.5 * LANE_WIDTH + 1.25, line.y, 3 * LANE_WIDTH - 2.5],
      [line.x + 8.5 * LANE_WIDTH + 1.25, line.y, 3 * LANE_WIDTH - 2.5]]);
  expect(ctx.fillText.mock.calls.map(([label, x]) => [label, x < line.x + 8 * LANE_WIDTH]))
    .toEqual(expect.arrayContaining([['3', true], ['2', false]]));
  expect(ctx.fillText).toHaveBeenCalledTimes(2);
});

it('omits totals for short ribbons without any body ticks', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t180', 'HLD\t0\t48\t0\t4\t24', 'TAP\t0\t0\t8\t4', 'AHX\t0\t0\t8\t4\tTAP\t24\tDEF',
  ].join('\n')), 1);
  expect(model.ribbons.map(ribbon => ribbon.judgements.count)).toEqual([2, 1]);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  expect(ctx.fillText).not.toHaveBeenCalled();
});

it('puts an outlined total inside a wide slide in a clear gap at fit height using the overview font', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'SLD\t0\t48\t0\t16\t192\t0\t16',
    ...[208, 216, 224, 254].map(tick => `TAP\t0\t${tick}\t0\t16`),
  ].join('\n')), 1);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const grid = overviewGrid(model);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.5 };
  const line = playheadBounds(model.columns[0], 0, 0, grid);
  const fonts: string[] = [];
  ctx.fillText.mockImplementation(() => fonts.push(ctx.font));
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid, area);
  expect(fonts).toEqual([`700 11px ${OVERVIEW_FONT_FAMILY}`]);
  expect(ctx.scale).toHaveBeenCalledWith(2, 2);
  expect(ctx.fillText).toHaveBeenCalledTimes(1);
  const [text, x, y, width] = ctx.fillText.mock.calls[0];
  expect(text).toBe('5');
  expect(width).toBe(6);
  const iconX = x - width / 2 - 3 - 7;
  expect(iconX + 17 / 2).toBeCloseTo((line.x + 8 * LANE_WIDTH) * area.scale);
  const icon = fills.filter(fill => fill.color === '#bdf5ff' && fill.w === 7);
  expect(icon.map(({ x, y, h }) => [x, y, h])).toEqual([
    [iconX, y - 3.5, 1], [iconX, y - 0.5, 1], [iconX, y + 2.5, 1],
  ]);
  const tick = (line.y - y / area.scale) / TICK_HEIGHT;
  expect(tick).toBeGreaterThan(144);
  expect(tick).toBeLessThan(192);
  expect(ctx.strokeText.mock.calls).toEqual(ctx.fillText.mock.calls);
  const at = playheadBounds(model.columns[0], 0, 144, grid);
  expect(Math.abs(y - at.y * area.scale)).toBeGreaterThan(6.5);
  expect(ctx.measureText).not.toHaveBeenCalled();
});

it('prepares long-note totals only for a drawable tick layer and reuses them until columns change', () => {
  const prepare = vi.spyOn(OverviewModel.prototype, 'prepareTickLabels');
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t48\t2\t4\t192\nTAP\t1\t0\t0\t2'), 2);
  const { ctx, canvasContext } = recordCanvas();
  const paint = (ticks: boolean, scale: number) => {
    const grid = overviewGrid(model);
    drawOverview(canvasContext, model, { ...NO_LAYERS, ticks }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale });
  };
  paint(false, 1);
  model.setColumns(1);
  paint(false, 1);
  paint(true, 0.4);
  expect(prepare).not.toHaveBeenCalled();
  expect(model.columns.every(column => column.tickLabels.length === 0)).toBe(true);
  paint(true, 1);
  paint(true, 1);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(['5', '5']);
  model.setColumns(2);
  expect(prepare).toHaveBeenCalledTimes(1);
  paint(true, 1);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(ctx.fillText.mock.lastCall?.[0]).toBe('5');
});

it('repositions the long-note total when a taller official note occupies its old position', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t48\t4\t4\t192\nTAP\t0\t265\t4\t4'), 1);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const paint = () => {
    drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.5 });
    return ctx.fillText.mock.lastCall!;
  };
  const tail = playheadBounds(model.columns[0], 0, 240, grid);
  const [flatTotal, flatX, flatY] = paint();
  expect(flatTotal).toBe('5');
  expect(flatY).toBeLessThan(tail.y * 0.5);
  model.setSkin('official');
  const [officialTotal, officialX, officialY] = paint();
  expect(officialTotal).toBe('5');
  expect(officialX).toBeGreaterThan(flatX);
  expect(officialY).toBeGreaterThan(tail.y * 0.5);
});

it('keeps a total in the body column when its hold ends just before a seam', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t192\t4\t4\t190\nTAP\t1\t80\t0\t2'), 1);
  const { ctx, canvasContext } = recordCanvas();
  const grid = overviewGrid(model);
  const [first, next] = model.columns;
  expect(first.endTick).toBe(384);
  expect(model.ribbons[0].points.at(-1)?.resTick).toBe(382);
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  expect(ctx.fillText).toHaveBeenCalledTimes(1);
  const [label, x, y] = ctx.fillText.mock.lastCall!;
  const bodyTop = playheadBounds(first, 0, first.endTick, grid);
  expect(label).toBe('5');
  expect(x).toBeGreaterThan(bodyTop.x);
  expect(x).toBeLessThan(bodyTop.x + FIELD_WIDTH);
  expect(y).toBeGreaterThan(bodyTop.y);
  expect(next.tickLabels).toHaveLength(0);
});

it('keeps dense rungs thin when zoomed out and leaves out totals when all nearby label positions are occupied', () => {
  const relays = Array.from({ length: 8 }, (_, i) => `SLD\t0\t${48 + 2 * i}\t4\t8\t2\t4\t8`);
  const taps = [32, 40, 56, 72].map(tick => `TAP\t0\t${tick}\t0\t16`);
  const model = new OverviewModel(parseC2s([...relays, ...taps].join('\n')), 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 };
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid, area);
  expect(ctx.fillText).not.toHaveBeenCalled();
  ctx.fillText.mockClear();
  fills.length = 0;
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid, { ...area, scale: 0.12 });
  const lines = fills.filter(fill => fill.color === '#bdf5ff');
  expect(lines).toHaveLength(7);
  expect(lines.every(fill => fill.h > 0 && fill.h <= 3 * 0.28)).toBe(true);
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    expect(a.y + a.h / 2 - (b.y + b.h / 2)).toBeCloseTo(3, 8);
  }
  expect(ctx.fillText).not.toHaveBeenCalled();
});

it('exports the flat or official skin with the judge frames unhighlighted', async () => {
  const model = new OverviewModel(parseC2s([
    'TAP\t0\t0\t0\t4', 'AHD\t0\t0\t0\t4\tTAP\t96\tDEF', 'TAP\t0\t96\t0\t4',
  ].join('\n')), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const sprites = new OverviewSprites();
  const bitmap = recordCanvas();
  const tile = recordCanvas();
  const baked = recordCanvas();
  const fills = trackFills(tile.ctx);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(baked.canvasContext);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const png = new Blob(['test'], { type: 'image/png' });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, receive) {
    const plan = planOverviewPng(model, undefined, false);
    expect([this.width, this.height]).toEqual([plan.bitmap.width, plan.bitmap.height]);
    receive(png);
  });
  const layers = { ...NO_LAYERS, judge: true };
  const meta = new StudioStore().getState().activeChart;
  const copy = chartOverviewText('en');
  const flat = vi.fn();
  tile.ctx.fill.mockImplementation(() => flat(tile.ctx.fillStyle));
  getContext.mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
  expect(await exportChartOverview(model, layers, meta, copy, sprites)).toBe(png);
  expect(flat).toHaveBeenCalledWith(NOTE_COLORS.TAP);
  expect(tile.ctx.drawImage).not.toHaveBeenCalled();
  expect(fills.filter(fill => fill.color === NOTE_COLORS.AIR_HOLD && fill.alpha === 1)).toHaveLength(4);

  sprites.prepare(model.marks, testPack('/pack'), atlasCanvas());
  model.setSkin('official');
  fills.length = 0;
  getContext.mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
  expect(await exportChartOverview(model, layers, meta, copy, sprites)).toBe(png);
  expect(tile.ctx.drawImage.mock.calls.some(([source]) => source === sprites.get(model.marks[0])?.surface)).toBe(true);
  expect(fills.filter(fill => fill.color === NOTE_COLORS.AIR_HOLD && fill.alpha === 1)).toHaveLength(4);
  expect(fills.some(fill => fill.color === HEAVEN_INK)).toBe(false);
  expect(fills.some(fill => fill.color === CRITICAL_FILL && fill.w === 4 * LANE_WIDTH)).toBe(true);
  expect(fills.some(fill => fill.alpha === FOCUS_ALPHA)).toBe(false);
});

it('hatches the unjudged end of a Hold or Slide with an AIR tail only while the long-note ticks are shown', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'HLD\t0\t0\t0\t4\t192', 'AIR\t0\t192\t0\t4\tHLD\tDEF', 'HLD\t0\t0\t4\t4\t192',
    'SLD\t0\t0\t8\t4\t24\t8\t4', 'AIR\t0\t24\t8\t4\tSLD\tDEF',
  ].join('\n')), 1);
  const [airHold, plainHold, shortSlide] = [0, 4, 8].map(lane => model.columns[0].ribbons.find(({ points }) => points[0].lane === lane)!);
  const ticks = model.chart.judgeTicks.filter(tick => tick.category === 'HOLD_TICK' && tick.lane === 0).map(tick => tick.resTick);
  expect(airHold.idleFrom).toBe(Math.max(...ticks));
  expect(airHold.idleFrom).toBeLessThan(192);
  expect(airHold.judgements.idleTicks).toBe(192 - airHold.idleFrom!);
  expect(plainHold.idleFrom).toBeUndefined();
  expect(plainHold.judgements.idleTicks).toBe(0);
  // Too short for a body judgement, so only its head is judged.
  expect(shortSlide.idleFrom).toBe(0);

  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, airHold.idleFrom!, grid);
  for (const ticksShown of [false, true]) {
    const { ctx, canvasContext } = recordCanvas();
    const bodies: number[] = [];
    ctx.fill.mockImplementation(() => { if (ctx.fillStyle === '#ca834b') bodies.push(ctx.globalAlpha); });
    const hatches: string[] = [];
    ctx.stroke.mockImplementation(() => { if (ctx.lineWidth === 1.5) hatches.push(ctx.strokeStyle); });
    drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: ticksShown }, grid,
      { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
    expect(bodies).toHaveLength(ticksShown ? 3 : 2);
    expect(bodies.filter(alpha => alpha < 0.2)).toHaveLength(ticksShown ? 1 : 0);
    const splits = ctx.rect.mock.calls.filter(([, y]) => Math.abs(y - line.y) < 1e-6);
    expect(splits).toHaveLength(ticksShown ? 1 : 0);
    expect(hatches).toEqual(ticksShown ? ['#ffb061', '#7fe3f5'] : []);
  }
});

it('draws a Flick without a direction sign at any zoom', () => {
  const model = new OverviewModel(parseC2s('FLK\t0\t48\t2\t4\tL'), 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const inks: string[] = [];
  ctx.fill.mockImplementation(() => inks.push(ctx.fillStyle));
  drawOverview(canvasContext, model, NO_LAYERS, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 4, pixelScale: 12 });
  expect(inks).toEqual([NOTE_COLORS.FLICK]);
});

it('puts the jacket beside the song details in the PNG and keeps the old layout without one', async () => {
  const model = new OverviewModel(parseC2s('TAP\t0\t0\t0\t4\nTAP\t9\t0\t0\t4'), 1);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  const meta = { ...new StudioStore().getState().activeChart, title: 'Song' };
  const wide = Object.defineProperties(new Image(), { naturalWidth: { value: 400 }, naturalHeight: { value: 300 } });
  const titleX: number[] = [];
  for (const jacket of [null, wide]) {
    const bitmap = recordCanvas();
    getContext.mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(recordCanvas().canvasContext);
    await exportChartOverview(model, NO_LAYERS, meta, chartOverviewText('en'), new OverviewSprites(), jacket);
    titleX.push(bitmap.ctx.fillText.mock.calls.find(([text]) => text === 'Song')![1]);
    const art = bitmap.ctx.drawImage.mock.calls.filter(([source]) => source === wide);
    expect(art).toHaveLength(jacket ? 1 : 0);
    if (!jacket) continue;
    const [, sx, sy, sw, sh, x, , w, h] = art[0];
    expect([sx, sy, sw, sh]).toEqual([50, 0, 300, 300]);
    expect(w).toBe(h);
    expect(x).toBe(titleX[0]);
    expect(titleX[1]).toBeGreaterThan(x + w);
  }
});

it('exports the enabled long-note ticks and totals after repacking columns for a touch device', async () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t1\t48\t2\t4\t192\nTAP\t3\t0\t0\t2'), 1);
  const bitmap = recordCanvas();
  const tile = recordCanvas();
  const fills = trackFills(tile.ctx);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
  const meta = new StudioStore().getState().activeChart;
  const prepare = vi.spyOn(model, 'prepareTickLabels');
  const viewColumns = model.columns;
  const grid = overviewGrid(model);
  const viewport = recordCanvas();
  const paintView = () => drawOverview(viewport.canvasContext, model, { ...NO_LAYERS, ticks: true }, grid,
    { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 });
  for (const enabled of [false, true]) {
    if (enabled) paintView();
    fills.length = 0;
    tile.ctx.fillText.mockClear();
    getContext.mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
    await exportChartOverview(model, { ...NO_LAYERS, ticks: enabled }, meta, chartOverviewText('en'), new OverviewSprites());
    // A rung on a tile edge is painted in both tiles.
    expect(new Set(fills.filter(fill => fill.color === '#ffdbb1' && fill.w !== 7).map(({ y }) => y)).size).toBe(enabled ? 3 : 0);
    expect(tile.ctx.fillText.mock.calls.map(([label]) => label)).toEqual(enabled ? ['5'] : []);
    expect(bitmap.ctx.fillText.mock.calls.some(([label]) => label === chartOverviewText('en').tickOnce)).toBe(enabled);
    expect(model.columns).toBe(viewColumns);
    if (enabled) paintView();
    expect(prepare).toHaveBeenCalledTimes(enabled ? 2 : 0);
  }
  expect(viewport.ctx.fillText.mock.calls.map(([label]) => label)).toEqual(['5', '5']);
});

it.each([
  { judge: false, showHeaven: true, labels: [], grades: [] },
  { judge: true, showHeaven: false, labels: ['MISS', 'ATTACK', 'JUSTICE', 'JC'], grades: ['miss', 'attack', 'justice', 'critical'] },
  { judge: true, showHeaven: true, labels: ['MISS', 'ATTACK', 'JUSTICE', 'JC', 'JHV'], grades: ['miss', 'attack', 'justice', 'critical', 'heaven'] },
] as const)('exports a PNG judge legend for judge $judge and Heaven $showHeaven', async ({ judge, showHeaven, labels, grades }) => {
  const model = new OverviewModel(parseC2s('TAP\t0\t48\t0\t4'), 1);
  model.setRanges(DEFAULT_PLAY_OPTIONS, showHeaven);
  const bitmap = recordCanvas();
  const tile = recordCanvas();
  const fills = trackFills(bitmap.ctx);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
  const meta = new StudioStore().getState().activeChart;
  await exportChartOverview(model, { ...NO_LAYERS, judge }, meta, chartOverviewText('en'), new OverviewSprites());
  const { header } = planOverviewPng(model, undefined, false);
  const legend = bitmap.ctx.fillText.mock.calls.filter(([, , y]) => y > header * 0.8);
  expect(legend.map(([label]) => label)).toEqual(labels);
  const swatches = fills.filter(fill => fill.w === fill.h);
  expect(swatches.map(fill => fill.color)).toEqual(grades.map(gradeFill));
  for (let i = 0; i < legend.length; i++) {
    const [, x, y] = legend[i];
    expect(swatches[i].x + swatches[i].w).toBeLessThan(x);
    expect(swatches[i].y + swatches[i].h / 2).toBeCloseTo(y);
  }
});

it.each([{ locale: 'en', bars: 1 }, { locale: 'zh-CN', bars: 80 }, { locale: 'ja', bars: 1 }] as const)(
  'exports the $locale tick legend below the PNG judge legend for $bars bars', async ({ locale, bars }) => {
    const model = new OverviewModel(parseC2s(Array.from({ length: bars }, (_, bar) => `TAP\t${bar}\t48\t0\t4`).join('\n')), 1);
    const bitmap = recordCanvas();
    const tile = recordCanvas();
    const fills = trackFills(bitmap.ctx);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
    const copy = chartOverviewText(locale);
    const plan = planOverviewPng(model, undefined, false, true);
    await exportChartOverview(model, { ...NO_LAYERS, judge: true, ticks: true }, new StudioStore().getState().activeChart, copy, new OverviewSprites());
    const drawn = bitmap.ctx.fillText.mock.calls;
    const once = drawn.find(([label]) => label === copy.tickOnce)!;
    const count = drawn.find(([label]) => label === '12')!;
    const total = drawn.find(([label]) => label === copy.tickTotalWithEnds)!;
    const critical = drawn.find(([label]) => label === 'JC')!;
    expect(once[2]).toBeGreaterThan(critical[2]);
    expect(total[2]).toBeLessThan(plan.header);
    expect(total[2]).toBe(count[2]);
    expect(total[1] + total[3]).toBeLessThan(plan.grid.width);
    const barsInk = fills.filter(fill => fill.color === '#bdf5ff');
    expect(barsInk).toHaveLength(4);
    expect(barsInk[0].y + barsInk[0].h / 2).toBeCloseTo(once[2]);
    expect(barsInk[2].y + barsInk[2].h / 2).toBeCloseTo(total[2]);
    expect(barsInk.slice(1).every(({ x, w, h }) => x === barsInk[1].x && w === barsInk[0].w && h === barsInk[0].h)).toBe(true);
  },
);

it.each([1, 100])('exports a proportional title with an ellipsis and bounded metadata for %s bars', async (bars) => {
  const chart = parseC2s(Array.from({ length: bars }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  const model = new OverviewModel(chart, 2);
  const bitmap = recordCanvas();
  const tile = recordCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValueOnce(bitmap.canvasContext).mockReturnValueOnce(tile.canvasContext);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(receive => receive(new Blob()));
  const drawn: { text: string; left: number; right: number; y: number; size: number }[] = [];
  bitmap.ctx.fillText.mockImplementation((text, x, y) => {
    const width = bitmap.ctx.measureText(text).width;
    const left = bitmap.ctx.textAlign === 'right' ? x - width : x;
    const size = Number(bitmap.ctx.font.match(/([\d.]+)px/)?.[1]);
    drawn.push({ text, left, right: left + width, y, size });
  });
  const title = '星🌐'.repeat(500);
  const meta = { ...new StudioStore().getState().activeChart, title, artist: '', designer: '', bpmDisplay: '' };
  await exportChartOverview(model, NO_LAYERS, meta, chartOverviewText('en'), new OverviewSprites());
  const { grid, header } = planOverviewPng(model, undefined, false);
  const [heading, ...metadata] = drawn;
  expect(heading.text.startsWith('星🌐')).toBe(true);
  expect(heading.text.endsWith('…')).toBe(true);
  expect(title.startsWith(heading.text.slice(0, -1))).toBe(true);
  expect(Array.from(heading.text).some(char => char.length === 1 && /[\uD800-\uDFFF]/.test(char))).toBe(false);
  expect(heading.size / grid.width).toBeGreaterThan(0.03);
  expect(metadata.map(({ text }) => text)).toEqual(expect.arrayContaining(['Artist · —', 'Chart designer · —', 'BPM —', `Notes ${bars}`]));
  expect(metadata.every(({ size }) => size < heading.size)).toBe(true);
  for (const line of drawn) {
    expect(line.left).toBeGreaterThan(0);
    expect(line.right).toBeLessThan(grid.width);
    expect(line.y).toBeLessThan(header);
    const near = drawn.filter(other => other !== line && Math.abs(line.y - other.y) < (line.size + other.size) / 2);
    expect(near.every(other => line.right <= other.left || other.right <= line.left)).toBe(true);
  }
});

function assetPanel(chartText: string, initialPack: GameAssetPack | null, { width = 1138, height = 552 } = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  const field = recordCanvas();
  const baked = recordCanvas();
  let chart = parseC2s(chartText);
  let pack = initialPack;
  let playOptions = DEFAULT_PLAY_OPTIONS;
  let refreshChart: () => void;
  let refreshOptions: () => void;
  let snapshot: (value: { curMs: number }) => void;
  const seek = vi.fn();
  const player = {
    seek, getMode: () => 'auto', getChart: () => chart, getAssetPack: () => pack, getPlayOptions: () => playOptions,
    getAudioEngine: () => ({ getMediaMs: () => 0, getDurationMs: () => chart.finalMsec }),
    on: (key: string, listener: (...args: never[]) => void) => {
      if (key === 'load') refreshChart = listener;
      if (key === 'optionschange') refreshOptions = listener;
      if (key === 'snapshot') snapshot = listener as typeof snapshot;
      return () => {};
    },
  } as unknown as MuniPlayer;
  const store = new StudioStore();
  let ready = true;
  const exportCancelled = vi.fn();
  const panel = new ChartOverview(player, store, () => ready, exportCancelled);
  panel.element.showModal = () => { panel.element.open = true; };
  panel.element.close = () => { panel.element.open = false; };
  const viewport = panel.element.querySelector('.overview-viewport')!;
  Object.defineProperties(viewport, { clientWidth: { value: width }, clientHeight: { value: height } });
  const canvas = panel.element.querySelector('canvas')!;
  canvas.setPointerCapture = vi.fn();
  const skin = panel.element.querySelector<HTMLSelectElement>('.overview-skin-select select')!;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return this === canvas ? field.canvasContext : baked.canvasContext;
  });
  const origin = document.createElement('button');
  return {
    field, baked, skin, canvas, seek, element: panel.element, exportCancelled,
    setReady: (value: boolean) => { ready = value; panel.syncExport(); },
    hasFrame: () => frames.size > 0,
    snapshot: (curMs: number) => snapshot({ curMs }),
    chooseSkin: (value: 'official' | 'flat') => {
      skin.value = value;
      skin.dispatchEvent(new Event('change'));
    },
    open: () => panel.open(origin),
    close: () => panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
    setPack: (next: GameAssetPack | null) => { pack = next; },
    setLocale: (locale: StudioLocale) => store.setLocale(locale),
    setJacket: (jacketUrl: string | null) => store.setActiveChart({ ...store.getState().activeChart, jacketUrl }),
    setChart: (text: string) => { chart = parseC2s(text); refreshChart(); },
    setOptions: (next: Partial<PlayOptions>) => {
      if (next.mirror !== undefined && next.mirror !== playOptions.mirror) chart = transformChartMirror(chart);
      playOptions = { ...playOptions, ...next };
      refreshOptions();
    },
    paint: (time = 0) => {
      field.ctx.drawImage.mockClear();
      for (const id of [...frames.keys()]) {
        const callback = frames.get(id);
        frames.delete(id);
        callback?.(time);
      }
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
  let reject!: (error: Error) => void;
  const promise = new Promise<CanvasImageSource>((receive, fail) => { resolve = receive; reject = fail; });
  return { promise, resolve, reject };
}

function overviewButton(panel: ReturnType<typeof assetPanel>, text: string): HTMLButtonElement {
  return [...panel.element.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === text)!;
}

function mouseAt(canvas: HTMLCanvasElement, type: string, x: number, y: number, pointerType = 'mouse') {
  const event = new MouseEvent(type, { button: 0, bubbles: type !== 'pointerleave' });
  Object.defineProperties(event, {
    clientX: { value: x }, clientY: { value: y }, pointerType: { value: pointerType }, pointerId: { value: 1 },
  });
  canvas.dispatchEvent(event);
}

function noteScreenPosition(panel: ReturnType<typeof assetPanel>, chartText: string, tick: number, lane: number,
  column = 0, measures = 2) {
  const model = new OverviewModel(parseC2s(chartText), measures);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[column], column, tick, grid);
  const [sx, , , sy, tx, ty] = panel.field.ctx.setTransform.mock.lastCall!;
  return { x: (line.x + lane * LANE_WIDTH) * sx + tx, y: line.y * sy + ty, sx, sy };
}

function noteOutline(panel: ReturnType<typeof assetPanel>) {
  const element = panel.element.querySelector<HTMLElement>('.overview-note-outline')!;
  const coordinates = /translate\(([^p]+)px, ([^p]+)px\)/.exec(element.style.transform);
  const width = parseFloat(element.style.width);
  const height = parseFloat(element.style.height);
  return { element, width, height, x: Number(coordinates?.[1]) + width / 2, y: Number(coordinates?.[2]) + height / 2 };
}

it('shows the jacket once it loads and leaves no gap for a missing or broken one', () => {
  const panel = assetPanel('TAP\t0\t48\t0\t4', null);
  panel.setJacket('/art/a.png');
  panel.open();
  const jacket = panel.element.querySelector<HTMLImageElement>('.overview-jacket')!;
  expect(jacket.getAttribute('src')).toBe('/art/a.png');
  expect(jacket.hidden).toBe(true);
  jacket.dispatchEvent(new Event('load'));
  expect(jacket.hidden).toBe(false);
  panel.setJacket('/art/broken.png');
  expect(jacket.hidden).toBe(true);
  jacket.dispatchEvent(new Event('error'));
  expect(jacket.hidden).toBe(true);
  panel.setJacket(null);
  expect(jacket.hasAttribute('src')).toBe(false);
  expect(jacket.hidden).toBe(true);
  panel.close();
});

it('defaults to flat without copying or decoding the note atlas and persists the toolbar selection', () => {
  const load = vi.spyOn(renderer, 'loadCanvasImage');
  const panel = assetPanel('TAP\t0\t48\t0\t4', testPack('/pack', atlasCanvas()));
  panel.open();
  expect(panel.skin.disabled).toBe(false);
  expect(panel.skin.value).toBe('flat');
  expect(Array.from(panel.skin.options, option => option.textContent)).toEqual(['扁平', '官方']);
  expect(panel.paint()).toEqual([]);
  expect(panel.field.ctx.fill).toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();
  panel.chooseSkin('official');
  expect(panel.paint()).toHaveLength(1);
  expect(new StudioStore().getState().overviewNoteSkin).toBe('official');
  panel.chooseSkin('flat');
  expect(panel.paint()).toEqual([]);
  expect(new StudioStore().getState().overviewNoteSkin).toBe('flat');
  panel.close();
});

it('keeps the flat skin visible during decode and reuses prescaled official sprites on reopen', async () => {
  const decode = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage').mockReturnValue(decode.promise);
  const panel = assetPanel('TAP\t0\t0\t0\t4\nHLD\t0\t48\t4\t4\t96', testPack('/pack'));
  panel.open();
  panel.chooseSkin('official');
  expect(panel.paint().map(surface => [surface.width, surface.height])).toEqual([[2, 128]]);
  expect(panel.field.ctx.fill).toHaveBeenCalled();
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();

  const decoded = atlasCanvas();
  decode.resolve(decoded);
  await vi.advanceTimersByTimeAsync(0);
  const sprites = panel.paint();
  expect(sprites).toHaveLength(2);
  const official = sprites.find(surface => surface.width === 72)!;
  expect(panel.baked.ctx.drawImage.mock.calls.filter(([image]) => image === decoded))
    .toEqual([[decoded, 0, 0, 64, 64, 0, 0, 64, 64]]);
  expect([decoded.width, decoded.height]).toEqual([1, 1]);
  expect(panel.hasFrame()).toBe(true);
  expect(panel.paint()).toContain(official);
  expect(panel.baked.ctx.drawImage.mock.calls.some(([image]) => image === official)).toBe(true);
  expect(panel.hasFrame()).toBe(false);

  panel.close();
  expect(official.width).toBe(72);
  expect(vi.getTimerCount()).toBe(0);
  panel.baked.ctx.drawImage.mockClear();
  panel.open();
  expect(panel.skin.value).toBe('official');
  expect(panel.paint()).toContain(official);
  expect(load).toHaveBeenCalledExactlyOnceWith('/pack/notes.png', expect.any(AbortSignal));
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();
  panel.close();
});

it('fixes the skin to flat without a pack and restores the saved choice when the pack arrives', () => {
  new StudioStore().setOverviewNoteSkin('official');
  const panel = assetPanel('TAP\t0\t48\t0\t4', null);
  panel.open();
  expect(panel.skin.disabled).toBe(true);
  expect(panel.skin.value).toBe('flat');
  expect(panel.paint()).toEqual([]);
  expect(new StudioStore().getState().overviewNoteSkin).toBe('official');
  const atlas = atlasCanvas();
  panel.setPack(testPack('/pack', atlas));
  vi.advanceTimersByTime(500);
  expect(panel.skin.disabled).toBe(false);
  expect(panel.skin.value).toBe('official');
  expect(panel.paint()).toHaveLength(1);
  const [copy] = panel.baked.ctx.drawImage.mock.calls[1];
  expect(panel.baked.ctx.drawImage.mock.calls[0][0]).toBe(atlas);
  expect([copy.width, atlas.width]).toEqual([1, 128]);
  panel.setPack(null);
  vi.advanceTimersByTime(500);
  expect(panel.skin.disabled).toBe(true);
  expect(panel.skin.value).toBe('flat');
  expect(panel.paint()).toEqual([]);
  panel.close();
});

it('keeps flat notes visible if the official atlas fails to decode', async () => {
  const load = vi.spyOn(renderer, 'loadCanvasImage').mockRejectedValue(new Error('decode failed'));
  const panel = assetPanel('TAP\t0\t48\t0\t4', testPack('/pack'));
  panel.open();
  panel.chooseSkin('official');
  expect(panel.paint()).toEqual([]);
  expect(panel.field.ctx.fill).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(panel.paint()).toEqual([]);
  expect(load).toHaveBeenCalledOnce();
  expect(panel.baked.ctx.drawImage).not.toHaveBeenCalled();
  panel.close();
});

it('discards obsolete decodes across skin, chart, pack and dialog changes', async () => {
  const first = deferredImage();
  const second = deferredImage();
  const third = deferredImage();
  const fourth = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage')
    .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise).mockReturnValueOnce(fourth.promise);
  const panel = assetPanel('TAP\t0\t0\t0\t4', testPack('/first'));
  panel.open();
  panel.chooseSkin('official');
  panel.setChart('FLK\t0\t48\t0\t4\tR');
  expect(load).toHaveBeenCalledTimes(1);
  panel.chooseSkin('flat');
  expect(load.mock.calls[0][1]?.aborted).toBe(true);
  const staleSkin = atlasCanvas();
  first.resolve(staleSkin);
  await vi.advanceTimersByTimeAsync(0);
  expect(staleSkin.width).toBe(1);
  expect(panel.paint()).toEqual([]);

  panel.chooseSkin('official');
  panel.setPack(testPack('/second'));
  const stalePack = atlasCanvas();
  second.resolve(stalePack);
  await vi.advanceTimersByTimeAsync(0);
  expect(stalePack.width).toBe(1);
  expect(load.mock.calls.map(([url]) => url)).toEqual(['/first/notes.png', '/first/notes.png', '/second/notes.png']);

  panel.close();
  expect(load.mock.calls[2][1]?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  panel.open();
  const staleDialog = atlasCanvas();
  third.resolve(staleDialog);
  await vi.advanceTimersByTimeAsync(0);
  expect(staleDialog.width).toBe(1);
  const current = atlasCanvas();
  fourth.resolve(current);
  await vi.advanceTimersByTimeAsync(0);
  expect(panel.paint()).toHaveLength(1);
  expect(panel.baked.ctx.drawImage.mock.calls.some(([source]) =>
    source === staleSkin || source === stalePack || source === staleDialog)).toBe(false);
  expect(panel.baked.ctx.drawImage.mock.calls.filter(([source]) => source === current))
    .toEqual([[current, 64, 0, 64, 64, 0, 0, 64, 64]]);
  panel.close();
});

it('redraws on hover changes and keeps the judge highlight pinned after a touch tap', () => {
  const chartText = 'TAP\t0\t48\t4\t4\nTAP\t0\t140\t4\t4';
  const panel = assetPanel(chartText, null);
  const fills = trackFills(panel.field.ctx);
  panel.open();
  panel.paint();
  const judge = [...panel.element.querySelectorAll('button')].find(button => button.textContent === '判定区间')!;
  const model = new OverviewModel(parseC2s(chartText), 2);
  const grid = overviewGrid(model);
  const first = playheadBounds(model.columns[0], 0, 48, grid);
  const second = playheadBounds(model.columns[0], 0, 140, grid);
  const [sx, , , sy, tx, ty] = panel.field.ctx.setTransform.mock.lastCall!;
  const x = Math.round((first.x + 6 * LANE_WIDTH) * sx + tx);
  const y = Math.round(first.y * sy + ty);
  const y2 = Math.round(second.y * sy + ty);
  const pointer = (type: string, clientY: number, pointerType = 'mouse') => panel.canvas.dispatchEvent(Object.assign(
    new MouseEvent(type, { clientX: x, clientY, button: 0, bubbles: true }), { pointerId: 1, pointerType },
  ));

  pointer('pointermove', y);
  expect(panel.hasFrame()).toBe(false);
  judge.click();
  fills.length = 0;
  panel.paint();
  expect(fills.some(fill => fill.alpha === FOCUS_ALPHA)).toBe(true);
  pointer('pointermove', y);
  expect(panel.hasFrame()).toBe(false);
  pointer('pointermove', y2);
  expect(panel.hasFrame()).toBe(true);
  panel.paint();

  pointer('pointerdown', y + 3, 'touch');
  pointer('pointerup', y + 3, 'touch');
  expect(panel.element.querySelector<HTMLElement>('.overview-detail')?.dataset.pinned).toBe('true');
  fills.length = 0;
  panel.paint();
  const highlight = fills.filter(fill => fill.alpha === FOCUS_ALPHA);
  expect(highlight.length).toBeGreaterThan(0);
  expect(highlight.every(fill => fill.w === 4 * LANE_WIDTH && fill.y > second.y)).toBe(true);
  pointer('pointermove', y - 30);
  expect(panel.hasFrame()).toBe(false);
  panel.close();
});

it('defaults the long-note layer off and reports its length and judgement spacing either way', () => {
  const text = 'BPM\t0\t0\t120\nHLD\t0\t48\t2\t4\t192';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const toggle = overviewButton(panel, '长条判定点');
  const legend = panel.element.querySelector<HTMLElement>('.overview-tick-legend')!;
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(toggle.previousElementSibling?.textContent).toBe('物量密度');
  expect(toggle.nextElementSibling?.textContent).toBe('判定区间');
  expect(toggle.getAttribute('aria-controls')).toBe(legend.id);
  expect(legend.closest('.overview-top')).not.toBeNull();
  expect(legend.hidden).toBe(true);
  const { x, y } = noteScreenPosition(panel, text, 144, 5.5);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const detail = panel.element.querySelector('[data-testid="overview-detail"]')!;
  expect(detail.textContent).toContain('HOLD');
  expect(detail.textContent).toContain('长条中段');
  const span = detail.querySelector('.overview-detail-span');
  expect(span?.textContent).toBe('第 1 拍 + 1/2 → 第 3 拍 + 1/2');
  expect(span?.getAttribute('title')).toBe('第 0 小节 · 第 1 拍 + 1/2 → 第 0 小节 · 第 3 拍 + 1/2');
  expect(detail.textContent).not.toContain('距前一音符');
  expect(detail.textContent).toContain('全长 2 拍 · 共判定 5 次');
  expect(detail.textContent).toContain('每隔 1/8 判一次');
  toggle.click();
  panel.paint();
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(legend.hidden).toBe(false);
  expect(legend.textContent).toBe('判定一次12整条判定总数不判定');
  expect(Array.from(legend.querySelectorAll('.overview-tick-bars'), bars => bars.children.length)).toEqual([1, 3]);
  expect(legend.querySelector('[title]')?.getAttribute('title')).toContain('计分头尾');
  expect(detail.textContent).toContain('全长 2 拍 · 共判定 5 次');
  panel.setLocale('en');
  expect(legend.textContent).toBe('One judgement12Long-note totalNot judged');
  expect(detail.textContent).toContain('2 beats · 5 judgements');
  expect(detail.textContent).toContain('Judged every 1/8');
  toggle.click();
  panel.paint();
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(legend.hidden).toBe(true);
  expect(detail.textContent).toContain('2 beats · 5 judgements');
  expect(detail.textContent).toContain('Judged every 1/8');
  panel.close();
});

it('shows exact fractional beat offsets and spaces chords by distinct times across the whole chart', () => {
  const text = [
    'TAP\t0\t112\t0\t2', 'MNE\t0\t150\t4\t4', 'TAP\t0\t160\t4\t4',
    'TAP\t0\t160\t10\t2', 'TAP\t0\t192\t14\t2',
  ].join('\n');
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  Object.defineProperties(detail, { offsetWidth: { value: 300 }, offsetHeight: { value: 183 } });
  const middle = noteScreenPosition(panel, text, 160, 6);
  mouseAt(panel.canvas, 'pointermove', middle.x, middle.y);
  expect(detail.querySelector('.overview-detail-position')?.textContent).toBe('第 0 小节 · 第 2 拍 + 2/3');
  const outline = noteOutline(panel);
  expect(outline.element.hidden).toBe(false);
  expect(outline.x).toBeCloseTo(middle.x);
  expect(outline.y).toBeCloseTo(middle.y);
  expect(panel.hasFrame()).toBe(false);
  expect(detail.querySelector('.overview-detail-lanes')?.textContent).toBe('5–8 轨 · 4 格宽');
  expect(detail.querySelectorAll('.overview-detail-track i')).toHaveLength(16);
  expect(Array.from(detail.querySelectorAll('dd'), dd => dd.textContent)).toEqual(['1/8', '1/12']);
  const x = parseFloat(detail.style.getPropertyValue('--overview-detail-x'));
  const y = parseFloat(detail.style.getPropertyValue('--overview-detail-y'));
  expect(x).toBeGreaterThan(middle.x + 2 * LANE_WIDTH * middle.sx);
  expect(x + 300).toBeLessThan(1138);
  expect(y).toBeGreaterThanOrEqual(8);
  expect(y + 183).toBeLessThan(552);

  const body = detail.querySelector('table');
  mouseAt(panel.canvas, 'pointermove', middle.x + 1, middle.y);
  expect(detail.style.getPropertyValue('--overview-detail-x')).toBe(`${x}px`);
  expect(detail.querySelector('table')).toBe(body);
  const first = noteScreenPosition(panel, text, 112, 1);
  mouseAt(panel.canvas, 'pointermove', first.x, first.y);
  expect(Array.from(detail.querySelectorAll('dd'), dd => dd.textContent)).toEqual(['无', '1/8']);
  const last = noteScreenPosition(panel, text, 192, 15);
  mouseAt(panel.canvas, 'pointermove', last.x, last.y);
  expect(Array.from(detail.querySelectorAll('dd'), dd => dd.textContent)).toEqual(['1/12', '无']);
  expect(noteOutline(panel).x).toBeCloseTo(last.x);
  expect(panel.hasFrame()).toBe(false);
  mouseAt(panel.canvas, 'pointerleave', last.x, last.y);
  expect(outline.element.hidden).toBe(true);
  panel.close();
});

it('shows the BPM played in through a short correction and a launch spike', () => {
  const text = [
    'BPM\t0\t0\t120', 'BPM\t1\t0\t200', 'BPM\t1\t96\t2600', 'BPM\t1\t97\t104', 'BPM\t1\t98\t200',
    'BPM\t1\t120\t2600', 'BPM\t1\t121\t104', 'BPM\t1\t122\t200',
    'BPM\t2\t0\t7040', 'BPM\t3\t0\t114',
    'TAP\t1\t96\t2\t2', 'TAP\t1\t97\t6\t2', 'TAP\t1\t120\t2\t2',
    'TAP\t2\t48\t10\t2', 'TAP\t3\t144\t14\t2',
  ].join('\n');
  const { axis, columns } = new OverviewModel(parseC2s(text), 2);
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  for (const [tick, lane, bpm, position] of [
    [480, 3, 200, '第 1 小节 · 第 2 拍'],
    [481, 7, 200, '第 1 小节 · 第 2 拍 + 1/96'],
    [504, 3, 200, '第 1 小节 · 第 2 拍 + 1/4'],
    [816, 11, 200, '第 2 小节 · 第 1 拍 + 1/2'],
    [1296, 15, 114, '第 3 小节 · 第 2 拍 + 1/2'],
  ] as const) {
    const point = noteScreenPosition(panel, text, axis.toPosition(tick), lane, findChartColumn(columns, axis.toPosition(tick)));
    mouseAt(panel.canvas, 'pointermove', point.x, point.y);
    expect(panel.element.querySelector('.overview-detail-bpm')?.textContent).toBe(`${bpm} BPM`);
    expect(panel.element.querySelector('.overview-detail-position')?.textContent).toBe(position);
    expect(noteOutline(panel).y).toBeCloseTo(point.y);
  }
  panel.close();
});

it('shows the mine danger window even when the judgement layer is hidden', () => {
  const text = 'BPM\t0\t0\t120\nMNE\t0\t96\t4\t1';
  const model = new OverviewModel(parseC2s(text), 2);
  model.setRanges(DEFAULT_PLAY_OPTIONS);
  const [early, late] = model.ranges!.bounds;
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 96, 4.5);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const warning = panel.element.querySelector('.overview-detail-mine');
  expect(warning?.textContent).toContain('不能碰');
  expect(warning?.textContent).toContain(`危险时段：−${+Math.abs(early).toFixed(1)} 至 +${+late.toFixed(1)} 毫秒`);
  expect(panel.element.querySelector('.overview-detail table')).toBeNull();
  panel.close();
});

it('labels a fractional slide span, a scored checkpoint and the unjudged AIR tail', () => {
  const text = 'BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t144\t8\t2\nAIR\t0\t192\t8\t2\tSLD\tDEF';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  const moveTo = (tick: number, lane: number) => {
    const { x, y } = noteScreenPosition(panel, text, tick, lane);
    mouseAt(panel.canvas, 'pointermove', x, y);
  };
  moveTo(48, 6);
  expect(detail.querySelector('.overview-detail-role')?.textContent).toBe('起点');
  expect(detail.textContent).toContain('全长 1.5 拍 · 共判定 3 次');
  expect(detail.textContent).toContain('尾接 AIR · 可早松 0.5 拍');
  const route = detail.querySelector('.overview-slide-chart');
  const cursor = detail.querySelector('.overview-slide-playhead');
  expect(route?.getAttribute('d')).toBe('M42 91L80 3L99 3L80 91Z');
  expect(detail.querySelector('.overview-slide-plot')?.getAttribute('viewBox')).toBe('0 0 160 100');
  moveTo(96, 6);
  const summary = detail.querySelector('.overview-detail-long');
  moveTo(120, 8);
  panel.paint();
  expect(detail.querySelector('.overview-detail-position')?.textContent).toBe('第 0 小节 · 第 2 拍 + 1/4');
  expect(detail.querySelector('.overview-detail-span span')?.textContent).toBe('第 1 拍 + 1/2 → 第 3 拍');
  expect(detail.querySelector('.overview-detail-span')?.getAttribute('title')).toBe('第 0 小节 · 第 1 拍 + 1/2 → 第 0 小节 · 第 3 拍');
  expect(detail.querySelector('.overview-detail-track')).toBeNull();
  expect(detail.querySelector('.overview-detail-long')).toBe(summary);
  expect(detail.querySelector('.overview-slide-playhead')).toBe(cursor);
  expect(summary?.querySelector('.overview-detail-facts')?.children).toHaveLength(5);
  expect(summary?.querySelector('.overview-slide-width')?.textContent).toBe('4 → 2 格宽');
  moveTo(96, 6);
  overviewButton(panel, '长条判定点').click();
  panel.paint();
  expect(detail.querySelector('.overview-detail-role')?.textContent).toBe('中途判定点');
  expect(detail.querySelector('.overview-detail-gaps')).toBeNull();
  const checkpoint = noteOutline(panel);
  const center = noteScreenPosition(panel, text, 96, 7);
  expect(checkpoint.x).toBeCloseTo(center.x);
  expect(checkpoint.y).toBeCloseTo(center.y);
  expect(checkpoint.width).toBeGreaterThan(12);
  expect(checkpoint.height).toBeGreaterThanOrEqual(7);
  moveTo(192, 9);
  expect(detail.querySelector('.overview-detail-role')?.textContent).toBe('终点不判定');
  expect(detail.querySelector('.overview-slide-chart')).toBe(route);
  expect(detail.querySelector('table')).toBeNull();
  panel.close();
});

it('keeps the slide card anchored without remeasuring while the pointer follows the body', () => {
  const text = 'BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t8\t4';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  const width = vi.fn(() => 300);
  const height = vi.fn(() => 116);
  Object.defineProperties(detail, { offsetWidth: { get: width }, offsetHeight: { get: height } });
  const move = (tick: number) => {
    const { x, y } = noteScreenPosition(panel, text, tick, 6 + (tick - 48) * 4 / 192);
    mouseAt(panel.canvas, 'pointermove', x, y);
  };
  move(108);
  panel.paint();
  expect(detail.querySelector('.overview-detail-role')?.textContent).toBe('长条中段');
  const paint = vi.spyOn(detail.style, 'setProperty');
  const previousY = detail.style.getPropertyValue('--overview-detail-y');
  width.mockClear();
  height.mockClear();
  move(120);
  move(128);
  move(132);
  expect(detail.style.getPropertyValue('--overview-detail-y')).toBe(previousY);
  panel.paint();
  expect(detail.style.getPropertyValue('--overview-detail-y')).toBe(previousY);
  expect(paint.mock.calls.some(([key]) => key === '--overview-detail-y')).toBe(false);
  expect(paint.mock.calls.some(([key]) => key === '--overview-detail-height')).toBe(false);
  expect(width).not.toHaveBeenCalled();
  expect(height).not.toHaveBeenCalled();
  expect(noteOutline(panel).y).toBeCloseTo(noteScreenPosition(panel, text, 132, 8).y);
  panel.setLocale('en');
  panel.paint();
  expect(width).toHaveBeenCalledTimes(1);
  expect(height).toHaveBeenCalledTimes(1);
  panel.close();
});

it('scrubs the pressed keys immediately and pauses the demonstration after pointer activity', () => {
  const text = 'BPM\t0\t0\t120\nSLD\t0\t48\t0\t4\t192\t12\t4';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const hover = (tick: number) => {
    const { x, y } = noteScreenPosition(panel, text, tick, 2 + (tick - 48) / 16);
    mouseAt(panel.canvas, 'pointermove', x, y);
  };
  const keys = () => [...panel.element.querySelectorAll('.overview-slide-keys rect')]
    .flatMap((key, i) => key.hasAttribute('data-held') ? [i + 1] : []);
  hover(96);
  expect(panel.element.querySelector('.overview-slide-band')).toBeNull();
  vi.advanceTimersByTime(40);
  expect(panel.element.querySelector('.overview-slide-band')).not.toBeNull();
  const early = keys();
  expect(early.length).toBeGreaterThan(0);
  panel.paint();
  vi.advanceTimersByTime(399);
  expect(panel.hasFrame()).toBe(false);
  vi.advanceTimersByTime(1);
  expect(panel.hasFrame()).toBe(true);
  hover(216);
  expect(Math.min(...keys())).toBeGreaterThan(Math.min(...early));
  panel.paint();
  expect(panel.hasFrame()).toBe(false);
  vi.advanceTimersByTime(400);
  expect(panel.hasFrame()).toBe(true);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  try {
    document.dispatchEvent(new Event('visibilitychange'));
    expect(panel.hasFrame()).toBe(false);
  } finally {
    Reflect.deleteProperty(document, 'hidden');
  }
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(400);
  expect(panel.hasFrame()).toBe(true);
  mouseAt(panel.canvas, 'pointerleave', 0, 0);
  panel.paint();
  expect(panel.hasFrame()).toBe(false);
  panel.close();
});

it('summarizes a still hold, merges travel across a brief pause and keeps a lift distinct', () => {
  const copy = chartOverviewText('zh-CN');
  const describe = (parts: Array<[SlidePlanStep['kind'], number, number, number, number, number]>) => {
    let ms = 0;
    const steps = parts.map(([kind, fromLane, toLane, duration, fromWidth, toWidth]): SlidePlanStep => {
      const fromMs = ms;
      ms += duration;
      return { kind, fromMs, toMs: ms, fromLane, toLane, fromWidth, toWidth, rows: 3 };
    });
    return slideInstructions(steps, copy).map(step => step.text);
  };
  expect(describe([['hold', 5, 5, 250, 2, 2]])).toEqual(['压住 6–7 不动']);
  expect(slideInstructions([{ kind: 'hold', fromMs: 0, toMs: 250, fromLane: 5, toLane: 5, fromWidth: 2, toWidth: 2, rows: 2 }], copy)[0].text)
    .toBe('压住 6–7 不动（只压上排）');
  expect(describe([['slide', 12, 8, 100, 2, 2], ['hold', 8, 8, 20, 2, 2], ['slide', 8, 1, 90, 2, 2]]))
    .toEqual(['从 13–14 滑到 2–3']);
  expect(describe([['hold', 0, 0, 77, 1, 1], ['lift', 0, 8, 17, 1, 2], ['hold', 8, 8, 383, 2, 2]]))
    .toEqual(['压住 1', '抬手，再压 9–10', '压住 9–10']);
});

it('opens editing only for a pinned SLIDE and restores the card when it closes', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion') }));
  const text = 'BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4';
  const panel = assetPanel(text, null);
  document.body.append(panel.element);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 48, 6);
  mouseAt(panel.canvas, 'pointermove', x, y);
  vi.advanceTimersByTime(1000);
  const entry = () => panel.element.querySelector<HTMLButtonElement>('.overview-slide-edit-open')!;
  expect(entry().hidden).toBe(true);
  expect(panel.element.querySelector('.overview-slide-legend')).toBeNull();
  expect(panel.element.querySelectorAll('.overview-slide-keys [data-held]').length).toBeGreaterThan(0);
  panel.paint();
  expect(panel.hasFrame()).toBe(false);
  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  expect(entry().hidden).toBe(false);
  const previous = window.history.state;
  entry().click();
  const editor = panel.element.querySelector<HTMLDialogElement>('.overview-slide-editor')!;
  expect(editor.open).toBe(true);
  expect(editor.querySelector('.overview-slide-editor-summary')?.textContent).toContain('JHV');
  window.history.replaceState(previous, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
  expect(editor.open).toBe(false);
  expect(document.activeElement).toBe(entry());
  panel.close();
});

it('snaps contact geometry, keeps turns and holds, and splits the old contact at both ends', () => {
  const old = drawSlideContact([{ ms: 0, lane: 3.2 }, { ms: 100, lane: 7 }], 2);
  const brush = drawSlideContact([
    { ms: 24, lane: 5.3 }, { ms: 34, lane: 5.4 }, { ms: 43, lane: 5.4 }, { ms: 52, lane: 7.3 }, { ms: 67, lane: 5.4 },
  ], 2);
  expect(brush.points.map(point => point.lane)).toEqual([4, 4, 6, 4]);
  expect(brush.points.map(point => Math.round(point.ms))).toEqual([25, 42, 50, 67]);
  const route = replaceSlideContact([old], brush);
  expect(route).toHaveLength(3);
  expect(route[0].points.at(-1)!.ms).toBe(brush.points[0].ms);
  expect(route[2].points[0].ms).toBe(brush.points.at(-1)!.ms);
  expect(route[0].points.at(-1)!.lane).toBeCloseTo(3);
  expect(route[2].points[0].lane).toBeCloseTo(4.6667);
  const history = new SlideHistory([[old], []]);
  history.commit([route, []]);
  history.undo();
  expect(history.value[0]).toEqual([old]);
  history.redo();
  expect(history.value[0]).toBe(route);
});

it('draws a separate right-hand contact, undoes it and rolls back a cancelled two-pointer stroke', () => {
  vi.useFakeTimers();
  let next = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++next, callback); return next; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const frame = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(16);
  };
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4');
  const note = chart.notes[0];
  const empty = { slide: [], nearby: [], helpers: [], allJhv: false };
  const judge = vi.fn((_: number, __: SlideRoute, finish: (verdict: SlideVerdict) => void) => finish(empty));
  const editor = new OverviewSlideEditor({ judge } as unknown as OverviewSlideService, chartOverviewText('en'));
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const before = window.history.state;
  const route = [drawSlideContact([{ ms: note.msec, lane: 6 }, { ms: note.endMsec, lane: 6 }], 2)];
  editor.open({ chart, note, origin, onClose: () => {}, plan: {
    status: 'ready', route, spare: [], verdict: null, distance: 0, steps: [], tight: false,
  } }, DEFAULT_PLAY_OPTIONS, chartOverviewText('en'));
  const svg = editor.element.querySelector<SVGSVGElement>('.overview-slide-plot')!;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 480 } as DOMRect);
  const click = (label: string) => [...editor.element.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === label || button.textContent === label)!.click();
  const pointer = (type: string, x: number, y: number, id = 1) => {
    const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: id });
    svg.dispatchEvent(event);
  };
  const rightContact = () => svg.querySelector('path.overview-slide-right');
  click('Right hand');
  pointer('pointerdown', 260, 350);
  pointer('pointermove', 295, 250);
  pointer('pointerup', 320, 170);
  expect(rightContact()).not.toBeNull();
  expect(judge.mock.lastCall?.[1]).toHaveLength(2);
  click('Undo');
  expect(rightContact()).toBeNull();
  click('Redo');
  const path = rightContact()?.getAttribute('d');
  expect(path).toBeTruthy();

  pointer('pointerdown', 355, 370);
  pointer('pointermove', 355, 180);
  frame();
  expect(svg.querySelector('polygon.overview-slide-right:not([visibility=hidden])')).not.toBeNull();
  pointer('pointerdown', 240, 220, 2);
  pointer('pointercancel', 240, 220, 2);
  pointer('pointerup', 355, 180);
  expect(rightContact()?.getAttribute('d')).toBe(path);
  expect(svg.querySelectorAll('path.overview-slide-right')).toHaveLength(1);
  expect(judge.mock.lastCall?.[1]).toHaveLength(2);
  window.history.replaceState(before, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
});

it('draws beats and nearby exposure at their original times and keeps editor ink at a fixed pixel size', () => {
  const chart = parseC2s([
    'BPM\t0\t0\t120', 'SLD\t0\t48\t4\t4\t192\t4\t4', 'TAP\t0\t48\t6\t2',
    'FLK\t0\t96\t9\t2\tR', 'MNE\t0\t144\t7\t1',
  ].join('\n'));
  const note = chart.notes.find(note => note.kind === 'SLIDE')!;
  const tap = chart.notes.find(note => note.kind === 'TAP')!;
  const plot = new SlidePlot(false);
  const verdict: SlideVerdict = {
    slide: [], nearby: [{ noteId: tap.id, tickIndex: chart.judgeTicks.findIndex(tick => tick.noteId === tap.id),
      ms: tap.msec, category: 'TAP', grade: JudgeGrade.JUSTICE, cause: null, unavoidable: false }],
    allJhv: false, helpers: [],
  };
  plot.configure(chart, DEFAULT_PLAY_OPTIONS);
  plot.setSpan(0, 1500);
  plot.drawNotes(chart, note, 0, verdict);
  const mark = plot.root.querySelector('.overview-slide-near-mark:not(.is-context)')!;
  expect(mark.getAttribute('stroke')).toBe(NOTE_COLORS.TAP);
  expect(Number(mark.getAttribute('y1'))).toBeCloseTo(plot.y(tap.msec));
  expect(plot.root.querySelector('.overview-slide-near-mark.is-context[stroke="' + NOTE_COLORS.FLICK + '"]')).not.toBeNull();
  const zone = plot.root.querySelector('.overview-slide-mine-zone.is-context')!;
  expect(Number(zone.getAttribute('height'))).toBeGreaterThan(0);
  expect(plot.root.querySelector('.overview-slide-beats')?.getAttribute('d')).toContain(String(+plot.y(500).toFixed(4)));

  plot.showFailures(chart, verdict);
  plot.resizeInk(400, 600);
  const dot = plot.root.querySelector('.overview-slide-failure')!;
  expect(dot.parentElement?.parentElement?.getAttribute('preserveAspectRatio')).toBe('none');
  expect(dot.parentElement?.parentElement?.getAttribute('viewBox')).toBe('0 0 400 600');
  expect(Number(dot.getAttribute('cx'))).toBeCloseTo(slideX(7) * 400 / 160);
  expect(Number(dot.getAttribute('cy'))).toBeCloseTo(plot.y(tap.msec) * 6);
  plot.resizeInk(720, 250);
  expect(dot.getAttribute('r')).toBe('4');
  expect(Number(dot.getAttribute('cx'))).toBeCloseTo(slideX(7) * 720 / 160);
  expect(Number(dot.getAttribute('cy'))).toBeCloseTo(plot.y(tap.msec) * 2.5);
  expect(plot.root.querySelector('.overview-slide-lane-label')?.getAttribute('y')).toBe('245');
});

it('lights the same rounded contact boundaries as the core judge', () => {
  const plot = new SlidePlot(true);
  plot.setSpan(0, 100);
  plot.paint(25, [{ rows: 3, points: [
    { ms: 0, lane: 1.75, width: 1, toNext: 'hold' }, { ms: 100, lane: 1.75, width: 1, toNext: 'hold' },
  ] }]);
  const pressed = [...plot.root.querySelectorAll('.overview-slide-keys rect')]
    .flatMap((key, index) => key.hasAttribute('data-held') ? [index + 1] : []);
  expect(pressed).toEqual([3]);
});

it('snaps drawn and dragged endpoints on screen, and leaves exact numeric time alone', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4\nTAP\t0\t96\t8\t1');
  const note = chart.notes.find(note => note.kind === 'SLIDE')!;
  const judge = vi.fn((_: number, __: SlideRoute, receive: (result: SlideVerdict) => void) =>
    receive({ slide: [], nearby: [], helpers: [], allJhv: false }));
  const copy = chartOverviewText('en');
  const editor = new OverviewSlideEditor({ judge } as unknown as OverviewSlideService, copy);
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const prior = window.history.state;
  const recStart = note.msec + 3.2;
  const recEnd = note.endMsec - 6.7;
  const plan: SlidePlan = { route: [{ rows: 3, points: [
    { ms: recStart, lane: 10, width: 2, toNext: 'hold' }, { ms: recEnd, lane: 10, width: 2, toNext: 'hold' },
  ] }], status: 'ready', verdict: null, distance: 0, spare: [], tight: false, steps: [] };
  const state = { chart, note, origin, onClose: () => {} };
  editor.open({ ...state, plan }, DEFAULT_PLAY_OPTIONS, copy);
  const graph = editor.element.querySelector<SVGSVGElement>('.overview-slide-plot')!;
  vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 400 } as DOMRect);
  const y = (ms: number) => (91 - (ms - (note.msec - 150)) * 88 / (note.endMsec - note.msec + 300)) * 4;
  const send = (type: string, x: number, py: number, pointerType = 'mouse') => {
    const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true, clientX: x, clientY: py });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    graph.dispatchEvent(event);
  };
  const click = (label: string) => [...editor.element.querySelectorAll('button')].find(button => button.textContent === label)!.click();
  const points = () => judge.mock.lastCall![1][0].points;
  click('Clear');
  send('pointerdown', 130, y(note.msec) + 11);
  send('pointerup', 130, y(recEnd) + 8);
  expect(points().map(point => point.ms)).toEqual([recStart, recEnd]);
  send('pointerdown', 130, y(recStart));
  send('pointerup', 130, y(note.msec) - 12);
  expect(points()[0].ms).toBe(recStart);
  send('pointerdown', 130, y(recEnd));
  send('pointerup', 130, y(recEnd) - 9);
  expect(points().at(-1)!.ms).toBe(recEnd);
  const precise = editor.element.querySelector<HTMLInputElement>('input[aria-label="Seconds from start"]')!;
  precise.value = '0.021';
  precise.dispatchEvent(new Event('change'));
  expect(points()[0].ms).toBe(note.msec + 21);

  click('Clear');
  send('pointerdown', 130, y(note.msec) - 20, 'touch');
  send('pointerup', 130, y(recEnd), 'touch');
  expect(points()[0].ms).toBe(recStart);
  click('Clear');
  send('pointerdown', 130, y(note.msec) - 18);
  send('pointerup', 130, y(recEnd));
  expect(points()[0].ms).toBe(recStart);
  click('Clear');
  send('pointerdown', 130, y(note.msec) - 26);
  send('pointerup', 130, y(recEnd));
  expect(points()[0].ms).toBeGreaterThan(recStart + 25);
  click('Clear');
  // This is near the intervening TAP but far from the SLIDE head.
  const tap = chart.notes.find(note => note.kind === 'TAP')!;
  send('pointerdown', 220, y(tap.msec) + 10);
  send('pointerup', 220, y(recEnd));
  expect(points()[0].ms).toBeLessThan(tap.msec - 20);
  expect(points()[0].ms).toBeGreaterThan(note.msec + 150);
  const close = () => {
    window.history.replaceState(prior, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: prior }));
  };
  close();
  editor.open(state, DEFAULT_PLAY_OPTIONS, copy);
  click('Clear');
  send('pointerdown', 130, y(note.msec) + 10);
  send('pointerup', 130, y(recEnd));
  expect(points()[0].ms).toBeCloseTo(note.msec, 3);
  close();
});

it('rebases both draft history directions after timing changes and stops playback on undo', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4');
  const note = chart.notes[0];
  const received: SlideRoute[] = [];
  const service = {
    judge: (_: number, route: SlideRoute, receive: (result: SlideVerdict) => void) => {
      received.push(route);
      receive({ slide: [], nearby: [], helpers: [], allJhv: false });
    },
  } as unknown as OverviewSlideService;
  const copy = chartOverviewText('en');
  const editor = new OverviewSlideEditor(service, copy);
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const prior = window.history.state;
  const plan: SlidePlan = { route: [drawSlideContact([{ ms: note.msec, lane: 6 }, { ms: note.endMsec, lane: 6 }], 2)],
    status: 'ready', verdict: null, distance: 0, spare: [], tight: false, steps: [] };
  const state = { chart, note, origin, onClose: () => {}, plan };
  editor.open(state, DEFAULT_PLAY_OPTIONS, copy);
  const segment = editor.element.querySelector<HTMLSelectElement>('select[aria-label="Contact"]')!;
  segment.value = '0';
  segment.dispatchEvent(new Event('change'));
  const time = editor.element.querySelector<HTMLInputElement>('input[aria-label="Seconds from start"]')!;
  time.value = '-0.02';
  time.dispatchEvent(new Event('change'));
  const edited = received.at(-1)![0].points[0].ms;
  const cancel = vi.spyOn(window, 'cancelAnimationFrame');
  const click = (label: string) => editor.element.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click();
  click('Play path');
  click('Undo');
  expect(cancel).toHaveBeenCalledOnce();
  expect(editor.element.querySelector('button[aria-label="Play path"]')).not.toBeNull();
  const original = received.at(-1)![0].points[0].ms;
  const close = () => {
    window.history.replaceState(prior, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: prior }));
  };
  close();
  const play = { ...DEFAULT_PLAY_OPTIONS, applyOffsetA: true, offsetA: 0.25, offsetB: 1.2 };
  editor.open(state, play, copy);
  expect(received.at(-1)![0].points[0].ms).toBeCloseTo(original + slideMediaOffset(play), 8);
  click('Redo');
  expect(received.at(-1)![0].points[0].ms).toBeCloseTo(edited + slideMediaOffset(play), 8);
  click('Undo');
  expect(received.at(-1)![0].points[0].ms).toBeCloseTo(original + slideMediaOffset(play), 8);
  close();
});

it('names the failing nearby note and keys in a partial suggestion, without guessing for an unresolved search', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4\nTAP\t0\t96\t8\t2'), 1);
  const note = model.chart.notes.find(note => note.kind === 'SLIDE')!;
  const copy = chartOverviewText('zh-CN');
  const guide = new OverviewSlideGuide(copy, model, note);
  const route = [drawSlideContact([{ ms: note.msec, lane: 6 }, { ms: note.endMsec, lane: 6 }], 2)];
  const index = model.chart.judgeTicks.findIndex(tick => tick.category === 'TAP');
  const tick = model.chart.judgeTicks[index];
  guide.receive({ status: 'partial', route, distance: 0, tight: true, spare: [],
    steps: [{ kind: 'hold', fromMs: note.msec, toMs: note.endMsec, fromLane: 5, toLane: 5, fromWidth: 2, toWidth: 2, rows: 3 }],
    verdict: { slide: [], allJhv: false, helpers: [], nearby: [
      { noteId: tick.noteId, tickIndex: index, category: 'TAP', ms: tick.msec, grade: JudgeGrade.GUILTY, cause: 'covered', unavoidable: false },
    ] } });
  expect(guide.intro.textContent).toContain('+0.25 秒 · 附近 TAP 9–10 未到 JHV');
  guide.receive({ status: 'unresolved', route: [], distance: 0, tight: true, spare: [], steps: [], verdict: null });
  expect(guide.intro.textContent).toBe(copy.slideUnavailable);
});

it('pans long SLIDEs outside the draw surface and keeps a sub-threshold tap on its first sample', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t1728\t4\t4');
  const note = chart.notes[0];
  const empty = { slide: [], nearby: [], helpers: [], allJhv: false };
  const judge = vi.fn((_: number, __: SlideRoute, receive: (verdict: SlideVerdict) => void) => receive(empty));
  const editor = new OverviewSlideEditor({ judge } as unknown as OverviewSlideService, chartOverviewText('en'));
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const previous = window.history.state;
  editor.open({ chart, note, cursorMs: 5000, origin, onClose: () => {} }, DEFAULT_PLAY_OPTIONS, chartOverviewText('en'));
  const plot = editor.element.querySelector<SVGSVGElement>('.overview-slide-plot')!;
  vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 400 } as DOMRect);
  const pan = editor.element.querySelector<HTMLElement>('[role=scrollbar]')!;
  expect(pan.hidden).toBe(false);
  expect(pan.getAttribute('aria-orientation')).toBe('vertical');
  expect(pan.getAttribute('aria-valuetext')).toBe('+4.75 s – +6.75 s');
  expect(editor.element.querySelector('.overview-slide-editor-summary')?.textContent).toBe('No judgement results for this SLIDE.');
  pan.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
  expect(pan.getAttribute('aria-valuenow')).toBe(pan.getAttribute('aria-valuemax'));
  const send = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    plot.dispatchEvent(event);
  };
  send('pointerdown', 120, 320);
  send('pointermove', 120, 317);
  send('pointerup', 120, 317);
  const [contact] = judge.mock.lastCall![1];
  expect(contact.points[0].ms).toBeGreaterThan(6000);
  expect(contact.points[1].ms - contact.points[0].ms).toBeCloseTo(MS_PER_FRAME / 2);
  expect(editor.element.querySelector<HTMLDetailsElement>('.overview-slide-editor-side > details')?.open).toBe(false);
  window.history.replaceState(previous, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
});

it('bounds a 20-event drag and lazily pages 1221 judgements on a 147-second SLIDE', () => {
  let handle = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++handle, callback); return handle; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t28224\t4\t4');
  const note = chart.notes[0];
  const ticks = Array.from({ length: 1221 }, (_, i) => ({
    noteId: note.id, tickIndex: Math.min(i, chart.judgeTicks.length - 1), ms: note.msec + i * 120,
    category: 'SLIDE_TICK' as const, grade: JudgeGrade.JUSTICE_HEAVEN, cause: null, unavoidable: false,
  }));
  const judge = vi.fn((_: number, __: SlideRoute, receive: (verdict: SlideVerdict) => void) =>
    receive({ slide: ticks, nearby: [], helpers: [], allJhv: true }));
  const editor = new OverviewSlideEditor({ judge } as unknown as OverviewSlideService, chartOverviewText('en'));
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const before = window.history.state;
  editor.open({ chart, note, cursorMs: 60_000, origin, onClose: () => {} }, DEFAULT_PLAY_OPTIONS, chartOverviewText('en'));
  const graph = editor.element.querySelector<SVGSVGElement>('.overview-slide-plot')!;
  vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 400 } as DOMRect);
  expect(graph.querySelectorAll('.overview-slide-checkpoint').length).toBeLessThan(24);
  const fold = editor.element.querySelector<HTMLDetailsElement>('.overview-slide-editor-judgement details')!;
  const list = fold.querySelector('ol')!;
  expect(fold.querySelector('summary')?.textContent).toBe('1221 judgements');
  expect(list.children).toHaveLength(0);
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    graph.dispatchEvent(event);
  };
  pointer('pointerdown', 120, 330);
  const make = vi.spyOn(document, 'createElement');
  const makeSvg = vi.spyOn(document, 'createElementNS');
  for (let batch = 0; batch < 5; batch++) {
    for (let step = 0; step < 4; step++) pointer('pointermove', 120 + step * 8, 320 - batch * 45 - step * 8);
    expect(frames.size).toBe(1);
    const frame = frames.values().next().value!;
    frames.clear();
    frame(16 * (batch + 1));
    expect(make).not.toHaveBeenCalled();
    expect(makeSvg).not.toHaveBeenCalled();
  }
  expect(judge).toHaveBeenCalledTimes(1);
  make.mockRestore();
  makeSvg.mockRestore();
  pointer('pointerup', 155, 103);
  expect(judge).toHaveBeenCalledTimes(2);
  expect(list.children).toHaveLength(0);
  fold.open = true;
  fold.dispatchEvent(new Event('toggle'));
  expect(list.children).toHaveLength(33);
  const more = [...list.querySelectorAll('button')].find(button => button.textContent === 'More results')!;
  const first = list.firstElementChild?.textContent;
  more.click();
  expect(list.children).toHaveLength(33);
  expect(list.firstElementChild?.textContent).not.toBe(first);
  window.history.replaceState(before, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
});

it('shows full coverage without key ranges or pale edges', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t4\t1\t96\t4\t1\tSLD');
  const guide = new OverviewSlideGuide(chartOverviewText('zh-CN'), new OverviewModel(chart, 1), chart.notes[0]);
  guide.attach(DEFAULT_PLAY_OPTIONS);
  guide.receive(buildSlidePlan(chart, 0));
  expect(guide.intro.querySelector('.overview-slide-caption')?.textContent).toBe('多盖不影响判定');
  expect(guide.figure.querySelector('.overview-slide-spare')).toBeNull();
  guide.detach();
});

it('toggles both HOLD and SLIDE hands on the pinned card and plays their actual times', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t4\t1\t384\t5\t1\tSLD\nHLD\t0\t192\t5\t1\t576');
  const model = new OverviewModel(chart, 1);
  const copy = chartOverviewText('zh-CN');
  const guide = new OverviewSlideGuide(copy, model, chart.notes[0]);
  guide.attach(DEFAULT_PLAY_OPTIONS);
  const plan = buildSlidePlan(chart, 0, { maxWidth: 1 });
  guide.receive(plan);
  const choice = [...guide.intro.querySelectorAll('button')].find(b => b.textContent === '压住 HOLD 不用滑')!;
  expect(choice.disabled).toBe(true);
  guide.setPinned(true);
  choice.click();
  expect(guide.heavenPlan).toBe(plan.borrow);
  expect(guide.figure.querySelectorAll('.overview-slide-band')).toHaveLength(2);
  expect(guide.figure.querySelectorAll('.overview-slide-keys [data-held]')).toHaveLength(2);
  expect(guide.figure.querySelectorAll('.overview-slide-keys [data-right]')).toHaveLength(1);
  expect(guide.intro.textContent).toContain('左手点 5');
  expect(guide.intro.textContent).toContain('右手压住 6（HOLD）');
  guide.select(model.axis.toPosition(chart.notes[0].endResTick - 48));
  expect(guide.figure.querySelectorAll('.overview-slide-keys [data-held]')).toHaveLength(1);
  const service = new OverviewSlideService();
  service.configure(chart, DEFAULT_PLAY_OPTIONS);
  const judge = vi.spyOn(service, 'judge');
  const editor = new OverviewSlideEditor(service, copy);
  const before = window.history.state;
  document.body.append(editor.element, guide.edit);
  editor.open({ chart, note: chart.notes[0], origin: guide.edit, plan: guide.heavenPlan, onClose: () => {} }, DEFAULT_PLAY_OPTIONS, copy);
  expect(judge.mock.lastCall?.[1]).toEqual(plan.borrow!.route);
  expect(judge.mock.lastCall?.[4]).toBe(true);
  expect(editor.element.querySelector('.overview-slide-editor-summary')?.textContent).toBe(copy.slideAllGood);
  expect(editor.element.querySelectorAll('.overview-slide-band.overview-slide-right')).toHaveLength(1);
  window.history.replaceState(before, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
  guide.setPinned(false);
  expect(guide.heavenPlan).toBe(plan);
  expect(guide.figure.querySelector('.overview-slide-right')).toBeNull();
  guide.detach();
});

function holdEditor(chart: ReturnType<typeof parseC2s>) {
  const copy = chartOverviewText('en');
  const service = new OverviewSlideService();
  service.configure(chart, DEFAULT_PLAY_OPTIONS);
  const original = service.judge.bind(service);
  let verdict: SlideVerdict | undefined;
  vi.spyOn(service, 'judge').mockImplementation((id, route, receive, ...options) => {
    original(id, route, result => { verdict = result; receive(result); }, ...options);
  });
  const editor = new OverviewSlideEditor(service, copy);
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const before = window.history.state;
  const state = { chart, note: chart.notes[0], origin, onClose: () => {} };
  const plan = buildSlidePlan(chart, 0);
  const justicePlan = buildSlidePlan(chart, 0, { target: JudgeGrade.JUSTICE });
  const open = (suggestion: SlidePlan) => editor.open({ ...state, plan: suggestion, justicePlan }, DEFAULT_PLAY_OPTIONS, copy);
  const close = () => {
    window.history.replaceState(before, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
  };
  const click = (name: string) => [...editor.element.querySelectorAll('button')].find(b => b.textContent === name)!.click();
  const change = (label: string, value: string) => {
    const input = editor.element.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event('change'));
  };
  expect(open(plan.borrow!)).toBe(true);
  const undo = () => editor.element.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')!.click();
  return { plan, justicePlan, result: () => verdict!, click, change, open, close, undo };
}

it('retains all HOLD checkpoints after shortening the supporting hand in the editor', () => {
  const chart = parseC2s('RESOLUTION\t384\nBPM\t0\t0\t158\nSLD\t1\t0\t0\t6\t24\t10\t6\tSLD\n' +
    'SLD\t1\t24\t10\t6\t72\t10\t6\tSLD\nHLD\t1\t0\t10\t6\t576', { difficulty: 3 });
  const { result, click, change, close } = holdEditor(chart);
  const expected = chart.judgeTicks.flatMap((tick, i) => tick.noteId === 1 ? [i] : []);
  expect(result().allJhv).toBe(true);
  click('Right hand');
  change('Contact', '0');
  change('Control point', '1');
  change('Seconds from start', '0.550');
  expect(result().nearby.map(t => t.tickIndex)).toEqual(expected);
  expect(result().nearby.filter(t => t.grade === JudgeGrade.GUILTY)).toHaveLength(9);
  expect(result().allJhv).toBe(false);
  click('Clear');
  expect(result().nearby.map(t => t.tickIndex)).toEqual(expected);
  close();
});

it('keeps a two-hand draft helper-free across target switches and reopening from the default card', () => {
  const chart = parseC2s('RESOLUTION\t384\nBPM\t0\t0\t340\nSLD\t1\t0\t12\t4\t288\t4\t4\tSLD\nHLD\t1\t0\t4\t4\t288', { difficulty: 3 });
  const { result, click, change, close, open, plan, justicePlan, undo } = holdEditor(chart);
  expect(justicePlan.target).toBe(JudgeGrade.JUSTICE);
  change('Contact', '0');
  change('Control point', '0');
  change('Seconds from start', '0.100');
  const check = () => {
    expect(result().helpers).toHaveLength(0);
    expect(result().nearby.map(t => t.grade)).toEqual([JudgeGrade.GUILTY, JudgeGrade.JUSTICE, JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  };
  check();
  click('JUSTICE');
  check();
  close();
  expect(open(plan)).toBe(true);
  check();
  click('Restore suggestion');
  expect(result().allJhv).toBe(true);
  undo();
  check();
  close();
});

it('names both hands and explains the extended HOLD on the card', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t0\t1\t192\t8\t1\tSLD\nHLD\t1\t0\t4\t5\t144');
  const guide = new OverviewSlideGuide(chartOverviewText('zh-CN'), new OverviewModel(chart, 1), chart.notes[0]);
  guide.attach(DEFAULT_PLAY_OPTIONS);
  guide.receive(buildSlidePlan(chart, 0));
  guide.setPinned(true);
  guide.intro.querySelector<HTMLButtonElement>('button:not([hidden])')!.click();
  const lines = guide.intro.querySelectorAll('.overview-slide-conclusion > div');
  expect(lines[0].textContent).toMatch(/^左手压住 /);
  expect(lines[1].textContent).toMatch(/^右手压住 .*（HOLD），压到 SLIDE 结束$/);
  guide.detach();
});

it('shows tight timing only while the tight HOLD alternative is selected', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t0\t1\t192\t8\t1\tSLD\nHLD\t1\t0\t8\t1\t192\nMNE\t1\t196\t8\t1');
  const guide = new OverviewSlideGuide(chartOverviewText('zh-CN'), new OverviewModel(chart, 1), chart.notes[0]);
  guide.attach(DEFAULT_PLAY_OPTIONS);
  guide.receive(buildSlidePlan(chart, 0));
  guide.setPinned(true);
  const choice = guide.intro.querySelector<HTMLButtonElement>('button:not([hidden])')!;
  const original = guide.intro.textContent;
  choice.click();
  expect(guide.intro.querySelector('.overview-slide-caption')?.textContent).toBe('时机较紧');
  choice.click();
  expect(guide.intro.textContent).toBe(original);
  guide.detach();
});

it('offers a shorter JUSTICE route on the pinned card and uses it as the editor baseline', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t192\t4\t4');
  const note = chart.notes[0];
  const model = new OverviewModel(chart, 1);
  const copy = chartOverviewText('zh-CN');
  const guide = new OverviewSlideGuide(copy, model, note);
  const contact = (lane: number) => drawSlideContact([
    { ms: note.msec, lane }, { ms: note.endMsec, lane },
  ], 2);
  const verdict: SlideVerdict = { allJhv: false, helpers: [], nearby: [],
    slide: [{ noteId: note.id, tickIndex: 0, category: 'SLIDE_HEAD', ms: note.msec,
      grade: JudgeGrade.JUSTICE, cause: null, unavoidable: false }] };
  const base: SlidePlan = { status: 'partial', distance: 6, route: [contact(9)], tight: false, target: JudgeGrade.JUSTICE_HEAVEN,
    verdict, spare: [], steps: [{ kind: 'hold', fromMs: note.msec, toMs: note.endMsec,
      fromLane: 8, toLane: 8, fromWidth: 2, toWidth: 2, rows: 3 }] };
  const alternative: SlidePlan = { ...base, status: 'ready', distance: 0, route: [contact(6)], target: JudgeGrade.JUSTICE,
    steps: [{ ...base.steps[0], fromLane: 5, toLane: 5 }] };
  guide.attach(DEFAULT_PLAY_OPTIONS);
  const choice = guide.intro.querySelector<HTMLButtonElement>('.overview-slide-alternative')!;
  guide.receive({ ...base, status: 'ready' });
  guide.receiveJustice({ ...alternative, distance: base.distance - 1 });
  expect(choice.hidden).toBe(true);
  guide.receiveJustice({ ...alternative, distance: base.distance - 2 });
  expect(choice.hidden).toBe(false);
  guide.receive(base);
  guide.receiveJustice({ ...alternative, distance: base.distance });
  expect(choice.hidden).toBe(false);
  guide.receiveJustice(alternative);
  expect(choice.textContent).toBe('只求 JUSTICE：压住 6–7 不动');
  expect(choice.disabled).toBe(true);
  guide.setPinned(true);
  choice.click();
  expect(choice.getAttribute('aria-pressed')).toBe('true');
  expect(guide.intro.querySelector('.overview-slide-conclusion')?.textContent).toBe('压住 6–7 不动');
  choice.click();
  expect(choice.getAttribute('aria-pressed')).toBe('false');
  guide.detach();

  const judge = vi.fn((_: number, __: SlideRoute, receive: (result: SlideVerdict) => void) => receive(verdict));
  const editor = new OverviewSlideEditor({ judge } as unknown as OverviewSlideService, copy);
  const origin = document.createElement('button');
  document.body.append(editor.element, origin);
  const before = window.history.state;
  editor.open({ chart, note, origin, onClose: () => {}, plan: base, justicePlan: alternative }, DEFAULT_PLAY_OPTIONS, copy);
  expect(editor.element.querySelector('.overview-slide-editor-summary')?.textContent).toBe('全部 JUSTICE 以上');
  const button = (name: string) => [...editor.element.querySelectorAll('button')].find(button => button.textContent === name)!;
  button('JUSTICE').click();
  expect(button('JUSTICE').getAttribute('aria-pressed')).toBe('true');
  expect(judge.mock.calls.map(call => (call as unknown[])[3])).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE]);
  button('恢复推荐').click();
  expect(judge.mock.lastCall?.[1]).toEqual(alternative.route);
  expect(editor.element.querySelector('.overview-slide-editor-route')?.textContent).toBe('推荐打法');
  window.history.replaceState(before, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
});

it('keeps a long card on the selected three-second view and highlights its local step', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t0\t48\t4\t4\t28224\t4\t4');
  const note = chart.notes[0];
  const model = new OverviewModel(chart, 1);
  const copy = chartOverviewText('zh-CN');
  const guide = new OverviewSlideGuide(copy, model, note);
  const steps = Array.from({ length: 70 }, (_, i): SlidePlanStep => ({
    kind: 'hold', fromMs: note.msec + i * 2000, toMs: note.msec + (i + 1) * 2000,
    fromLane: (i % 10), toLane: (i % 10), fromWidth: 2, toWidth: 2, rows: 3,
  }));
  guide.attach(DEFAULT_PLAY_OPTIONS);
  guide.receive({ status: 'ready', distance: 1, tight: false, spare: [], verdict: null, steps,
    route: [drawSlideContact([{ ms: note.msec, lane: 6 }, { ms: note.endMsec, lane: 6 }], 2)] });
  guide.select(model.axis.atMs(61_000));
  const labels = [...guide.intro.querySelectorAll('.overview-slide-step')].map(label => label.textContent);
  expect(labels.length).toBeLessThanOrEqual(3);
  expect(labels.some(label => label?.includes('另有') || label?.startsWith('1.'))).toBe(false);
  expect(guide.intro.querySelector('.overview-slide-step.is-current')?.textContent).toMatch(/^31\./);
  expect(guide.figure.querySelectorAll('.overview-slide-checkpoint').length).toBeLessThan(20);
  guide.detach();
});

it('limits both hands on a long HOLD card to the selected three-second window', () => {
  const chart = parseC2s('RESOLUTION\t384\nBPM\t0\t0\t120\nSLD\t1\t0\t0\t2\t384\t0\t2\tSLD\n' +
    'SLD\t2\t0\t0\t2\t384\t0\t2\tSLD\nSLD\t3\t0\t0\t2\t192\t14\t2\tSLD\nHLD\t3\t96\t9\t4\t96', { difficulty: 3 });
  const model = new OverviewModel(chart, 1);
  const guide = new OverviewSlideGuide(chartOverviewText('zh-CN'), model, chart.notes[0]);
  const plan = buildSlidePlan(chart, 0, { maxWidth: 2 });
  expect(plan.borrow?.verdict.allJhv).toBe(true);
  guide.attach(DEFAULT_PLAY_OPTIONS);
  guide.receive(plan);
  guide.setPinned(true);
  guide.intro.querySelector<HTMLButtonElement>('button:not([hidden])')!.click();
  const steps = guide.intro.querySelector('.overview-slide-conclusion')!;
  expect(steps.textContent).toBe('左手压住 1–2');
  expect(steps.querySelector('.overview-slide-local-steps')).not.toBeNull();
  guide.select(model.axis.atMs(chart.notes[0].endMsec));
  expect(steps.textContent).toContain('滑到');
  expect(steps.textContent).toContain('右手压住');
  expect(steps.textContent).toContain('HOLD');
  guide.detach();
});

it('keeps the prior verdict during recomputation and presents relative misses before collapsed JHV results', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t12\t48\t4\t4\t192\t4\t4');
  const note = chart.notes[0];
  const replies: Array<(verdict?: SlideVerdict) => void> = [];
  const service = { judge: vi.fn((_, __, receive) => replies.push(receive)) } as unknown as OverviewSlideService;
  const editor = new OverviewSlideEditor(service, chartOverviewText('zh-CN'));
  document.body.append(editor.element);
  const origin = document.createElement('button');
  document.body.append(origin);
  const route = [drawSlideContact([{ ms: note.msec, lane: 6 }, { ms: note.endMsec + 10, lane: 6 }], 2)];
  const prior = window.history.state;
  editor.open({ chart, note, origin, onClose: () => {}, plan: {
    status: 'ready', route, spare: [], verdict: null, distance: 0, steps: [], tight: false,
  } }, DEFAULT_PLAY_OPTIONS, chartOverviewText('zh-CN'));
  const result = { noteId: note.id, tickIndex: 0, category: 'SLIDE_HEAD' as const, ms: note.msec,
    grade: JudgeGrade.JUSTICE_HEAVEN, cause: null, unavoidable: false };
  const fakeMiss = { ...result, tickIndex: 1, ms: note.msec + 180, grade: JudgeGrade.GUILTY,
    category: 'SLIDE_TICK' as const, cause: 'gap' as const };
  replies[0]({ slide: [result, fakeMiss], nearby: [], helpers: [], allJhv: false });
  const summary = editor.element.querySelector('.overview-slide-editor-summary')!;
  const results = editor.element.querySelector('.overview-slide-editor-results')!;
  const fold = editor.element.querySelector<HTMLDetailsElement>('.overview-slide-editor-judgement details')!;
  expect(summary.textContent).toBe('SLIDE 1/2 JHV');
  expect(results.textContent).toContain('+0.18 秒');
  expect(results.textContent).toContain('断触太久');
  expect(results.textContent).not.toContain('起点');
  expect(fold.open).toBe(false);
  expect(fold.querySelector('summary')?.textContent).toBe('其余 1 个 JHV');
  expect(fold.querySelector('ol')?.children).toHaveLength(0);
  fold.open = true;
  fold.dispatchEvent(new Event('toggle'));
  expect(fold.querySelector('ol')?.textContent).toContain('起点');
  expect(editor.element.querySelector('.overview-slide-editor-route')?.textContent).toBe('推荐打法');
  const clear = [...editor.element.querySelectorAll('button')].find(button => button.textContent === '清空')!;
  clear.click();
  expect(summary.textContent).toBe('SLIDE 1/2 JHV');
  expect(results.children).toHaveLength(1);
  expect(summary.closest('.overview-slide-editor-judgement')?.getAttribute('aria-busy')).toBe('true');
  expect(editor.element.querySelector('.overview-slide-editor-pending')?.textContent).toBe('正在判定…');
  expect(editor.element.querySelector('.overview-slide-editor-route')?.textContent).toBe('你的打法');
  const undo = editor.element.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')!;
  undo.click();
  expect(editor.element.querySelector('.overview-slide-editor-route')?.textContent).toBe('推荐打法');
  replies[1]({ slide: [fakeMiss], nearby: [], helpers: [], allJhv: false });
  expect(summary.textContent).toBe('SLIDE 1/2 JHV');
  replies[2]({ slide: [result], nearby: [], helpers: [], allJhv: true });
  expect(summary.textContent).toBe('全部 JHV');
  expect(fold.querySelector('summary')?.textContent).toBe('1 个判定');
  expect(results.children).toHaveLength(0);
  expect(summary.closest('.overview-slide-editor-judgement')?.hasAttribute('aria-busy')).toBe(false);
  expect(editor.element.querySelector('.overview-slide-editor-pending')?.textContent).toBe('');
  window.history.replaceState(prior, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: prior }));
});

it('localizes all slide cause keys and reserves the unavoidable wording for confirmed points', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t0\t48\t1\t4');
  const result = { noteId: 0, tickIndex: 0, category: 'TAP' as const, ms: chart.judgeTicks[0].msec,
    grade: JudgeGrade.GUILTY, cause: 'never-released' as const, unavoidable: false };
  const en = chartOverviewText('en');
  for (const locale of ['zh-CN', 'en', 'ja'] as const) {
    const copy = chartOverviewText(locale);
    expect(Object.keys(copy).filter(key => key.startsWith('slide')).sort())
      .toEqual(Object.keys(en).filter(key => key.startsWith('slide')).sort());
    expect(Object.keys(copy.slideCauses).sort()).toEqual(Object.keys(en.slideCauses).sort());
    expect(slideMissText(result, chart, copy)).toContain('2–5');
    expect(slideMissText({ ...result, unavoidable: true }, chart, copy)).toBe(copy.slideUnavoidable);
    expect(slideMissText({ ...result, grade: JudgeGrade.JUSTICE_HEAVEN }, chart, copy)).toBe('');
  }
});

it('caches an ExTAP slide guide, recalculates timing changes and uses the mirrored chart', () => {
  const text = 'BPM\t0\t0\t120\nSXD\t0\t48\t4\t4\t192\t4\t4';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const move = (lane: number) => {
    const { x, y } = noteScreenPosition(panel, text, 48, lane);
    mouseAt(panel.canvas, 'pointermove', x, y);
  };
  const detail = panel.element.querySelector('.overview-detail')!;
  const conclusion = () => detail.querySelector('.overview-slide-conclusion')?.textContent;
  move(6);
  expect(detail.querySelector('strong')?.textContent).toBe('ExTAP · SLIDE');
  expect(conclusion()).toBe('正在找划法…');
  vi.advanceTimersByTime(40);
  expect(conclusion()).toMatch(/^压住 [5-8](?:–[5-8])? 不动$/);
  const trackTransform = () => detail.querySelector('.overview-slide-band')?.getAttribute('d');
  const before = trackTransform();
  mouseAt(panel.canvas, 'pointerleave', 0, 0);
  move(6);
  expect(conclusion()).toMatch(/^压住 [5-8](?:–[5-8])? 不动$/);
  panel.setOptions({ judgePreset: 'lv2', offsetB: 1.4, offsetA: 0.7, applyOffsetA: true });
  expect(conclusion()).toBe('正在找划法…');
  vi.advanceTimersByTime(40);
  expect(conclusion()).toMatch(/^压住 [5-8](?:–[5-8])? 不动$/);
  expect(trackTransform()).toBeTruthy();
  panel.setOptions({ mirror: true });
  panel.paint();
  move(10);
  expect(conclusion()).toBe('正在找划法…');
  vi.advanceTimersByTime(40);
  expect(conclusion()).toMatch(/^压住 /);
  expect(trackTransform()).not.toBe(before);
  vi.advanceTimersByTime(400);
  expect(panel.hasFrame()).toBe(true);
  panel.close();
  expect(panel.hasFrame()).toBe(false);
});

it('pins a mirrored ExTAP slide guide on the official skin in the landscape dock', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('orientation: landscape') }));
  const text = 'BPM\t0\t0\t120\nSXD\t0\t48\t4\t4\t192\t4\t4';
  const panel = assetPanel(text, testPack('/pack/', atlasCanvas()), { width: 844, height: 390 });
  document.body.append(panel.element);
  panel.open();
  panel.chooseSkin('official');
  panel.setOptions({ mirror: true });
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  const { x, y } = noteScreenPosition(panel, text, 48, 10, 0, 1);
  mouseAt(panel.canvas, 'pointerdown', x, y, 'touch');
  mouseAt(panel.canvas, 'pointerup', x, y, 'touch');
  vi.advanceTimersByTime(40);
  expect(panel.skin.value).toBe('official');
  expect(detail.dataset.pinned).toBe('true');
  expect(detail.hasAttribute('data-slide-guide')).toBe(true);
  expect(detail.querySelector('strong')?.textContent).toBe('ExTAP · SLIDE');
  expect(detail.querySelector('.overview-slide-conclusion')?.textContent).toMatch(/^压住 /);
  const held = [...detail.querySelectorAll('.overview-slide-keys rect')].flatMap((key, i) => key.hasAttribute('data-held') ? [i+1] : []);
  expect(held.length).toBeGreaterThan(0);
  expect(held.length).toBeLessThanOrEqual(5);
  expect(held.some(key => key >= 9 && key <= 12)).toBe(true);
  expect(held.every(key => key >= 5)).toBe(true);
  const edit = detail.querySelector<HTMLButtonElement>('.overview-slide-edit-open')!;
  expect(edit.hidden || edit.disabled).toBe(false);
  const history = window.history.state;
  edit.click();
  const editor = panel.element.querySelector<HTMLDialogElement>('.overview-slide-editor')!;
  expect(editor.open).toBe(true);
  expect(editor.querySelector('.overview-slide-editor-route')?.textContent).toBe('推荐打法');
  expect(editor.querySelector('.overview-slide-editor-summary')?.textContent).toBe('全部 JHV');
  window.history.replaceState(history, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state: history }));
  expect(editor.open).toBe(false);
  panel.close();
});

it('names the head that no path can reach and still shows the best path', () => {
  const text = 'BPM\t0\t0\t120\nSLD\t0\t48\t16\t1\t192\t8\t1';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 144, 12.5);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const route = panel.element.querySelector('.overview-slide-chart');
  expect(route).not.toBeNull();
  vi.advanceTimersByTime(1000);
  expect(panel.element.querySelector('.overview-detail')?.textContent).toMatch(/SLIDE 头.*未到 JHV/);
  expect(panel.element.querySelector('.overview-slide-chart')).toBe(route);
  panel.close();
});

it('keeps the full slide and its card in place as the selected point crosses columns', () => {
  const text = [
    'BPM\t0\t0\t120', 'SLD\t1\t0\t0\t4\t384\t12\t2', 'SLD\t2\t0\t12\t2\t384\t0\t6',
  ].join('\n');
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  Object.defineProperties(detail, { offsetWidth: { value: 300 }, offsetHeight: { value: 180 } });
  const first = noteScreenPosition(panel, text, 576, 7.5);
  mouseAt(panel.canvas, 'pointermove', first.x, first.y);
  const summary = detail.querySelector('.overview-detail-long');
  expect(summary?.querySelector('.overview-detail-span')?.textContent).toBe('第 1 小节 → 第 3 小节');
  const width = summary?.querySelector('.overview-slide-width');
  expect(width?.textContent).toBe('4 → 6 格宽');
  expect(width?.getAttribute('title')).toBe('1–4 轨 → 1–6 轨 · 4 → 6 格宽 · 2–6 格宽');
  expect(summary?.querySelector('.overview-slide-conclusion')?.textContent).toBe('正在找划法…');
  const x = detail.style.getPropertyValue('--overview-detail-x');
  const y = detail.style.getPropertyValue('--overview-detail-y');
  const second = noteScreenPosition(panel, text, 960, 8, 1);
  mouseAt(panel.canvas, 'pointermove', second.x, second.y);
  panel.paint();
  expect(detail.querySelector('.overview-detail-long')).toBe(summary);
  expect(detail.style.getPropertyValue('--overview-detail-x')).toBe(x);
  expect(detail.style.getPropertyValue('--overview-detail-y')).toBe(y);
  expect(noteOutline(panel).x).toBeCloseTo(second.x);
  expect(summary?.querySelector('.overview-slide-chart')?.getAttribute('d')).toContain('L118 47');
  vi.advanceTimersByTime(40);
  expect(summary!.querySelectorAll('.overview-slide-step').length).toBeGreaterThanOrEqual(2);
  panel.close();
});

it('describes a tutorial stop that suppresses the end of a normal hold without mentioning an AIR tail', () => {
  const text = 'BPM\t0\t0\t120\nTUTORIAL\t1\nSFL\t0\t97\t144\t0\nHLD\t0\t0\t4\t4\t192';
  const model = new OverviewModel(parseC2s(text), 2);
  expect(model.chart.notes[0].airType).toBe(0);
  expect(model.chart.judgeTicks.map(tick => tick.resTick)).toEqual([0, 48, 96]);
  expect(model.ribbons[0].judgements.idleTicks).toBe(96);
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 0, 6);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const detail = panel.element.querySelector('.overview-detail-long')!;
  expect(detail.textContent).toContain('可早松 1 拍');
  expect(detail.textContent).not.toContain('AIR');
  expect(panel.element.querySelector('.overview-idle-swatch')?.nextElementSibling?.getAttribute('title'))
    .toBe('长条仍在延伸，但这段不再判定');
  panel.close();
});

it('describes unequal judgement spacing and mixed beat lengths in Japanese', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t48\t4\t4\t168'), 2);
  const head = model.marks[0];
  const { title, role, updateLocation, content } = overviewDetail(model, head, chartOverviewText('ja'));
  expect(title).toBe('HOLD');
  expect(role).toBe('始点');
  expect(updateLocation(head)).toBe('0 小節目 · 1 拍目 + 1/2');
  expect(content[0].querySelector('.overview-detail-primary')?.textContent).toBe('長さ 1.75 拍 · 判定は計 5 回');
  expect(content[0].querySelector('.overview-detail-span')?.textContent).toBe('1 拍目 + 1/2 → 3 拍目 + 1/4');
  expect(content[0].querySelector('.overview-detail-facts')?.textContent).toContain('判定間隔 1/16–1/8');
});

it.each([
  ['zh-CN', '全长 约 15 拍', '第 0 小节 → 第 3 小节', '第 1 小节 · 第 2 拍', '全长 1/96 拍'],
  ['en', 'about 15 beats', 'Measure 0 → Measure 3', 'Measure 1 · beat 2', '1/96 beats'],
  ['ja', '長さ 約 15 拍', '0 小節目 → 3 小節目', '1 小節目 · 2 拍目', '長さ 1/96 拍'],
] as const)('rounds near-beat positions and lengths without flattening a one-tick slide in %s',
  (locale, length, span, beat, shortLength) => {
    const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t1\t4\t4\t1438\nSLD\t0\t1\t8\t4\t1\t8\t4'), 2);
    const hold = model.marks.find(mark => mark.kind === 'HOLD' && mark.style === 'head')!;
    const copy = chartOverviewText(locale);
    const card = overviewDetail(model, hold, copy);
    expect(card.content[0].querySelector('.overview-detail-primary')?.textContent).toContain(length);
    expect(card.content[0].querySelector('.overview-detail-span')?.textContent).toBe(span);
    const grid = overviewGrid(model);
    const at = model.axis.toPosition(497.24);
    const pos = playheadBounds(model.columns[0], 0, at, grid);
    const hover = hitOverview(model, pos.x + LANE_WIDTH * 6, pos.y, grid, 1)?.mark;
    expect(hover?.tickIndex).toBe(-1);
    expect(card.updateLocation(hover!)).toBe(beat);
    const slide = model.marks.find(mark => mark.kind === 'SLIDE' && mark.style === 'head')!;
    const shortCard = overviewDetail(model, slide, copy).content[0];
    expect(shortCard.querySelector('.overview-detail-facts > div')?.textContent).toContain(shortLength);
    expect(shortCard.querySelector('.overview-detail-span span')?.textContent).toMatch(/ \+ 1\/96 → .+ \+ 1\/48$/);
  },
);

it('shows a single interval when chart tick offsets differ by one tick', () => {
  const model = new OverviewModel(parseC2s('SLD\t0\t0\t0\t4\t47\t4\t4\nSLD\t0\t47\t4\t4\t48\t8\t4'), 1);
  const head = model.marks[0];
  expect(head.longJudgements).toMatchObject({ minGap: 47, maxGap: 48 });
  const [card] = overviewDetail(model, head, chartOverviewText('zh-CN')).content;
  expect(card.textContent).toContain('每隔 1/8 判一次');
  expect(card.textContent).not.toContain('尾接');
});

it('describes Air Slide height and action positions from the attached note', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'TAP\t0\t48\t0\t4', 'ASD\t0\t48\t0\t4\tTAP\t5\t96\t8\t2\t9\tDEF',
    'ASC\t0\t144\t8\t2\tASD\t9\t192\t4\t4\t3\tDEF',
  ].join('\n')), 1);
  const arrow = model.marks.find(mark => mark.kind === 'AIR_SLIDE' && mark.style === 'arrow')!;
  const action = model.marks.find(mark => model.chart.judgeTicks[mark.tickIndex]?.category === 'AIR_ACTION')!;
  const card = overviewDetail(model, arrow, chartOverviewText('zh-CN'));
  const summary = card.content[0];
  expect(card.slide).toBeUndefined();
  expect(summary.textContent).toContain('抬手保持 1.5 秒 · 挥手 1 次');
  expect(summary.textContent).toContain('接在 TAP 上');
  expect(summary.textContent).toContain('高度 5 → 3');
  expect(summary.querySelector('.overview-detail-facts > :last-child')?.getAttribute('title')).toContain('高度 3–9');
  expect(summary.querySelector('.overview-diagram-actions')?.getAttribute('d')).toMatch(/^M35.38 58.67/);
  expect(card.getRole(action)).toBe('中途挥手');
  card.updateLocation(action);
  expect(Number(summary.querySelector('.overview-diagram-cursor')?.getAttribute('y1'))).toBeCloseTo(61.67);
});

it('can point at the unjudged Air Hold end without inheriting the parent Slide path', () => {
  const model = new OverviewModel(parseC2s([
    'SLD\t0\t48\t0\t4\t96\t8\t4', 'AHX\t0\t144\t8\t4\tSLD\t96\tDEF',
  ].join('\n')), 1);
  const grid = overviewGrid(model);
  const end = playheadBounds(model.columns[0], 0, 240, grid);
  const mark = hitOverview(model, end.x + 10 * LANE_WIDTH, end.y + 0.25, grid, 1)?.mark;
  expect(mark?.kind).toBe('AIR_HOLD');
  expect(mark?.resTick).toBe(240);
  const card = overviewDetail(model, mark!, chartOverviewText('zh-CN'));
  expect(card.role).toBe('终点不判定');
  expect(card.content[0].textContent).toContain('接在 SLIDE 上');
  expect(card.content[0].textContent).toContain('无需额外挥手');
  expect(card.content[0].querySelector('.overview-detail-diagram')?.getAttribute('viewBox')).toBe('0 0 270 16');
  expect(card.content[0].querySelector('.overview-diagram-route')).toBeNull();
});

it('shows the full Air Crush count, interval and required action at each bar', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nALD\t0\t48\t0\t4\t48\t5\t192\t12\t4\t5\tNON'), 1);
  const marks = model.marks.filter(mark => mark.kind === 'AIR_CRUSH');
  const card = overviewDetail(model, marks[1], chartOverviewText('zh-CN'));
  expect(marks.length).toBeGreaterThan(2);
  expect(card.role).toBe(`挥手 2/${marks.length}`);
  expect(card.content[0].textContent).toContain(`挥手 ${marks.length} 次`);
  expect(card.content[0].textContent).toContain('每隔 1/8 挥手一次');
  expect(card.content[0].querySelector('svg')?.getAttribute('aria-label')).toContain('在每个菱形处挥手');
  expect((card.content[0].querySelector('.overview-diagram-actions')?.getAttribute('d')?.match(/M/g) ?? [])).toHaveLength(marks.length);
  const lanes = card.content[0].querySelector('.overview-diagram-lane-track')!;
  card.updateLocation(marks[0]);
  expect(lanes.getAttribute('visibility')).toBe('hidden');
  card.updateLocation(marks[1]);
  expect(lanes.getAttribute('visibility')).toBe('visible');
  expect(Number(lanes.querySelector('line')?.getAttribute('x1'))).toBeCloseTo(210 + marks[1].lane * 54 / 16);
});

it.each([
  ['zh-CN', '全长 1 又 1/3 拍', '全长 0.25 拍 · 只判起点'],
  ['en', '1 and 1/3 beats', '0.25 beats · Only the start is judged'],
  ['ja', '長さ 1 と 1/3 拍', '長さ 0.25 拍 · 始点のみ判定'],
] as const)('formats non-terminating beat lengths and single-start slides in %s', (locale, mixed, onlyStart) => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'HLD\t0\t48\t0\t4\t128',
    'SLD\t0\t48\t8\t4\t24\t8\t4', 'AIR\t0\t72\t8\t4\tSLD\tDEF',
  ].join('\n')), 2);
  const copy = chartOverviewText(locale);
  const hold = model.marks.find(mark => mark.kind === 'HOLD')!;
  const slide = model.marks.find(mark => mark.kind === 'SLIDE' && mark.style === 'head')!;
  expect(overviewDetail(model, hold, copy).content[0].querySelector('.overview-detail-primary')?.textContent).toContain(mixed);
  expect(overviewDetail(model, slide, copy).content[0].querySelector('.overview-detail-facts > div')?.textContent).toBe(onlyStart);
});

it('defaults to merged JC windows, splits JHV on demand and persists the display setting', () => {
  const chartText = 'BPM\t0\t0\t120\nTAP\t0\t48\t4\t4\nCHR\t0\t144\t4\t4\tUP';
  const panel = assetPanel(chartText, null);
  const legend = panel.element.querySelector<HTMLElement>('.overview-judge-legend')!;
  const detail = panel.element.querySelector<HTMLElement>('[data-testid="overview-detail"]')!;
  const windows = () => Array.from(detail.querySelectorAll('tbody tr'), row =>
    Array.from(row.children, cell => cell.textContent));
  panel.open();
  const heaven = overviewButton(panel, '显示 JHV');
  const judge = overviewButton(panel, '判定区间');
  panel.paint();
  expect(heaven.closest('[hidden]')).not.toBeNull();
  judge.click();
  expect(heaven.closest('[hidden]')).toBeNull();
  expect(heaven.getAttribute('aria-pressed')).toBe('false');
  expect(legend.textContent).toBe('JCJUSTICEATTACKMISS');

  const tap = noteScreenPosition(panel, chartText, 48, 6);
  mouseAt(panel.canvas, 'pointermove', tap.x, tap.y);
  expect(windows()).toEqual([
    ['JC', '±33.3'], ['JUSTICE', '±66.7'], ['ATTACK', '±100'],
  ]);
  panel.paint();
  heaven.click();
  expect(panel.hasFrame()).toBe(true);
  expect(heaven.getAttribute('aria-pressed')).toBe('true');
  expect(legend.textContent).toBe('JHVJCJUSTICEATTACKMISS');
  expect(windows()[0]).toEqual(['JHV', '±16.7']);
  expect(windows()[1]).toEqual(['JC', '±33.3']);
  expect(new StudioStore().getState().overviewShowHeaven).toBe(true);

  const exTap = noteScreenPosition(panel, chartText, 144, 6);
  mouseAt(panel.canvas, 'pointerdown', exTap.x, exTap.y);
  mouseAt(panel.canvas, 'pointerup', exTap.x, exTap.y);
  expect(detail.querySelector('strong')?.textContent).toBe('ExTAP');
  expect(windows()).toEqual([['JHV', '±100']]);
  heaven.click();
  expect(legend.textContent).toBe('JCJUSTICEATTACKMISS');
  expect(windows()).toEqual([['JC', '±100']]);
  expect(new StudioStore().getState().overviewShowHeaven).toBe(false);

  const air = overviewButton(panel, '显示 AIR 判定区间');
  expect(air.getAttribute('aria-pressed')).toBe('false');
  panel.paint();
  air.click();
  expect(panel.hasFrame()).toBe(true);
  expect(air.getAttribute('aria-pressed')).toBe('true');
  expect(new StudioStore().getState().overviewShowAir).toBe(true);
  air.click();
  expect(new StudioStore().getState().overviewShowAir).toBe(false);
  judge.click();
  expect(heaven.closest('[hidden]')).not.toBeNull();
  panel.close();
});

it('puts asymmetric lane cuts on one row each under a common early and late heading', () => {
  const text = 'BPM\t0\t0\t120\nTAP\t0\t72\t2\t3\nTAP\t0\t84\t5\t3\nCHR\t0\t96\t0\t8\tUP';
  const panel = assetPanel(text, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 96, 4);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const table = panel.element.querySelector<HTMLTableElement>('.overview-detail table')!;
  expect(Array.from(table.querySelectorAll('thead th'), th => th.textContent)).toEqual(['轨道', '档位', '提前 / 延后 (ms)']);
  expect(Array.from(table.querySelectorAll('tbody tr'), row => Array.from(row.children, cell => cell.textContent)))
    .toEqual([['1–2 轨', 'JC', '±100'], ['3–5 轨', 'JC', '−62.5 / +100'], ['6–8 轨', 'JC', '−33.3 / +100']]);
  expect(table.querySelectorAll('.overview-detail-track i')).toHaveLength(3 * 16);
  panel.close();
});

it('indicates unread rows in a compact judge table and updates the cue when scrolled to the end', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const text = 'TAP\t0\t72\t2\t3\nTAP\t0\t84\t5\t3\nCHR\t0\t96\t0\t8\tUP';
  const panel = assetPanel(text, null, { width: 390 });
  panel.open();
  panel.paint();
  const hint = panel.element.querySelector<HTMLElement>('.overview-detail-scroll-hint')!;
  const body = panel.element.querySelector<HTMLElement>('.overview-detail-body')!;
  Object.defineProperties(body, {
    scrollHeight: { get: () => body.querySelectorAll('tbody').length > 1 ? 160 : 90 },
    clientHeight: { get: () => hint.hidden ? 140 : 120 },
  });
  Object.defineProperty(hint, 'offsetHeight', { get: () => hint.hidden ? 0 : 20 });
  const pin = (tick: number, lane: number) => {
    const { x, y } = noteScreenPosition(panel, text, tick, lane);
    mouseAt(panel.canvas, 'pointerdown', x, y, 'touch');
    mouseAt(panel.canvas, 'pointerup', x, y, 'touch');
  };
  pin(96, 4);
  expect(hint.hidden).toBe(false);
  expect(hint.textContent).toBe('↓ 下滑查看更多');
  body.scrollTop = 40;
  body.dispatchEvent(new Event('scroll'));
  expect(hint.hidden).toBe(false);
  expect(hint.textContent).toBe('↑ 向上回看');
  pin(72, 3.5);
  expect(hint.hidden).toBe(true);
  panel.close();
});

it('outlines the AIR arrow above its anchor and keeps a narrow ground note visible', () => {
  const text = 'TAP\t0\t48\t2\t1\nTAP\t0\t192\t6\t4\nAIR\t0\t192\t6\t4\tTAP\tDEF';
  const panel = assetPanel(text, null, { height: 300 });
  panel.open();
  panel.paint();
  const ground = noteScreenPosition(panel, text, 48, 2.5);
  mouseAt(panel.canvas, 'pointermove', ground.x, ground.y);
  const narrow = noteOutline(panel);
  expect(narrow.element.hidden).toBe(false);
  expect(narrow.width).toBeGreaterThanOrEqual(8);
  const model = new OverviewModel(parseC2s(text), 1);
  const arrow = model.marks.find(mark => mark.style === 'arrow')!;
  const air = noteScreenPosition(panel, text, arrow.resTick, markCenter(arrow));
  const arrowY = air.y - arrow.above! * air.sy;
  mouseAt(panel.canvas, 'pointermove', air.x, arrowY);
  expect(panel.element.querySelector('.overview-detail strong')?.textContent).toContain('AIR');
  expect(noteOutline(panel).y).toBeCloseTo(arrowY);
  expect(noteOutline(panel).height).toBeGreaterThan(narrow.height);
  panel.close();
});

it('retargets a stationary hover after wheel panning and keeps a pinned card available for scrolling and seek', () => {
  const chartText = 'TAP\t0\t48\t4\t4\nFLK\t2\t48\t4\t4\tL\nTAP\t40\t48\t4\t4';
  const panel = assetPanel(chartText, null);
  const fills = trackFills(panel.field.ctx);
  panel.open();
  panel.paint();
  const { x, y, sx } = noteScreenPosition(panel, chartText, 48, 6);
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  Object.defineProperties(detail, { offsetWidth: { value: 300 }, offsetHeight: { value: 183 } });
  const cardX = () => parseFloat(detail.style.getPropertyValue('--overview-detail-x'));
  const wheel = (deltaX: number) => panel.canvas.dispatchEvent(new WheelEvent('wheel', { deltaX, clientX: x, clientY: y }));
  overviewButton(panel, '判定区间').click();
  mouseAt(panel.canvas, 'pointermove', x, y);
  panel.paint();
  expect(detail.querySelector('strong')?.textContent).toBe('TAP');
  expect(detail.dataset.pinned).toBe('false');
  const action = detail.querySelector('button')!;
  expect(action.hidden).toBe(true);

  wheel(COLUMN_WIDTH * sx);
  fills.length = 0;
  panel.paint();
  expect(detail.querySelector('strong')?.textContent).toBe('FLICK');
  expect(detail.dataset.pinned).toBe('false');
  const highlight = fills.filter(fill => fill.alpha === FOCUS_ALPHA);
  expect(highlight.length).toBeGreaterThan(0);
  expect(new Set(highlight.map(fill => fill.x))).toEqual(new Set([INSET + FIELD_LEFT + 4 * LANE_WIDTH,
    INSET + FIELD_LEFT + 4 * LANE_WIDTH + COLUMN_WIDTH]));
  expect(panel.hasFrame()).toBe(false);

  const sameDetail = detail.querySelector('table');
  wheel(0.1);
  panel.paint();
  expect(detail.querySelector('table')).toBe(sameDetail);
  expect(panel.hasFrame()).toBe(false);

  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  panel.paint();
  expect(detail.querySelector('strong')?.textContent).toBe('FLICK');
  expect(detail.dataset.pinned).toBe('true');
  expect(action.hidden).toBe(false);
  expect(action.textContent).toBe('跳到此处');
  const pinnedOutline = noteOutline(panel);
  const initialCardX = cardX();
  expect(pinnedOutline.element.hasAttribute('data-pinned')).toBe(true);
  expect(detail.querySelector<HTMLElement>('.overview-detail-body')?.tabIndex).toBe(0);
  wheel(-COLUMN_WIDTH * sx);
  mouseAt(panel.canvas, 'pointermove', x, y);
  mouseAt(panel.canvas, 'pointerleave', x, y);
  panel.paint();
  expect(detail.querySelector('table')).toBe(sameDetail);
  expect(detail.querySelector('strong')?.textContent).toBe('FLICK');
  expect(noteOutline(panel).x).toBeCloseTo(pinnedOutline.x + COLUMN_WIDTH * sx);
  const moved = noteOutline(panel);
  expect(initialCardX).toBeLessThan(moved.x);
  expect(initialCardX + 300).toBeGreaterThan(moved.x);
  expect(cardX()).toBeGreaterThan(moved.x + moved.width / 2);
  const visibleCardX = cardX();
  const visibleCardY = detail.style.getPropertyValue('--overview-detail-y');
  overviewButton(panel, '跟随播放').click();
  panel.snapshot(parseC2s(chartText).judgeTicks[2].msec);
  panel.paint();
  expect(pinnedOutline.element.hidden).toBe(true);
  expect(cardX()).toBe(visibleCardX);
  expect(detail.style.getPropertyValue('--overview-detail-y')).toBe(visibleCardY);
  action.click();
  expect(panel.seek).toHaveBeenCalledExactlyOnceWith(parseC2s(chartText).judgeTicks[1].msec);
  panel.close();
});

it('keeps the pinned card on its current side while that side has room', () => {
  const text = 'TAP\t0\t0\t0\t4\nTAP\t10\t48\t4\t4\nTAP\t40\t0\t0\t4';
  const panel = assetPanel(text, null, { width: 800 });
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 10 * 384 + 48, 6, 5);
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  Object.defineProperties(detail, { offsetWidth: { value: 300 }, offsetHeight: { value: 140 } });
  const cardX = () => parseFloat(detail.style.getPropertyValue('--overview-detail-x'));
  const pan = (deltaX: number) => {
    panel.canvas.dispatchEvent(new WheelEvent('wheel', { deltaX }));
    panel.paint();
  };
  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  expect(detail.dataset.pinned).toBe('true');
  expect(cardX() + 300).toBeLessThan(noteOutline(panel).x);
  pan(180);
  expect(noteOutline(panel).x + noteOutline(panel).width / 2 + 316).toBeLessThan(800);
  expect(cardX() + 300).toBeLessThan(noteOutline(panel).x);
  pan(190);
  expect(cardX()).toBeGreaterThan(noteOutline(panel).x);
  pan(-190);
  expect(cardX()).toBeGreaterThan(noteOutline(panel).x);
  panel.close();
});

it.each([{ width: 390, height: 552 }, { width: 900, height: 290 }])(
  'reveals a selected note above the compact dock at $width × $height and dismisses the dock on blank tap',
  ({ width, height }) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: (width <= 720 && query.includes('max-width: 720px')) ||
        (width > height && height <= 500 && query.includes('(orientation: landscape) and (max-height: 500px)')),
    }));
    const chart = 'BPM\t0\t0\t120\nTAP\t0\t24\t4\t4';
    const panel = assetPanel(chart, null, { width, height });
    panel.open();
    panel.paint();
    const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
    const dockHeight = 110;
    Object.defineProperty(detail, 'offsetHeight', { value: dockHeight });
    const { x, y } = noteScreenPosition(panel, chart, 24, 6);
    expect(y).toBeGreaterThan(height - dockHeight);
    mouseAt(panel.canvas, 'pointermove', x, y);
    expect(detail.hidden).toBe(true);
    const viewport = panel.canvas.parentElement!;
    panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(viewport.hasAttribute('data-keyboard')).toBe(true);
    mouseAt(panel.canvas, 'pointerdown', x, y, 'touch');
    mouseAt(panel.canvas, 'pointerup', x, y, 'touch');
    panel.paint();
    expect(detail.dataset.pinned).toBe('true');
    const revealed = noteScreenPosition(panel, chart, 24, 6);
    expect(revealed.y + 3.5 * revealed.sy).toBeLessThanOrEqual(height - dockHeight - 15);
    expect(noteOutline(panel).y).toBeCloseTo(revealed.y);
    expect(viewport.hasAttribute('data-keyboard')).toBe(false);
    detail.querySelector('button')!.click();
    expect(panel.seek).toHaveBeenCalledExactlyOnceWith(parseC2s(chart).judgeTicks[0].msec);
    mouseAt(panel.canvas, 'pointerdown', revealed.x, revealed.y - 30, 'touch');
    mouseAt(panel.canvas, 'pointerup', revealed.x, revealed.y - 30, 'touch');
    expect(detail.hidden).toBe(true);
    expect(noteOutline(panel).element.hidden).toBe(true);
    expect(panel.seek).toHaveBeenCalledTimes(1);
    panel.close();
  },
);

it.each([
  ['HOLD', 'HLD\t0\t48\t4\t4\t192', 6],
  ['AIR HOLD', 'TAP\t0\t48\t4\t4\nAHD\t0\t48\t4\t4\tTAP\t192\tDEF', 6],
  ['AIR SLIDE', 'TAP\t0\t48\t4\t4\nASD\t0\t48\t4\t4\tTAP\t5\t192\t8\t4\t5\tDEF', 7.67],
] as const)('pins the full %s span on touch and seeks to the tapped point', (type, notes, lane) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const chart = `BPM\t0\t0\t120\n${notes}`;
  const panel = assetPanel(chart, null, { width: 390 });
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chart, 128, lane);
  mouseAt(panel.canvas, 'pointerdown', x, y, 'touch');
  mouseAt(panel.canvas, 'pointerup', x, y, 'touch');
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  expect(detail.dataset.pinned).toBe('true');
  expect(detail.querySelector('strong')?.textContent).toBe(type);
  expect(detail.querySelector('.overview-detail-role')?.textContent).toBe('长条中段');
  expect(detail.querySelector('.overview-detail-position')?.textContent)
    .toBe('第 0 小节 · 第 2 拍 + 1/3');
  expect(detail.querySelector('.overview-detail-span')?.textContent)
    .toBe('第 1 拍 + 1/2 → 第 3 拍 + 1/2');
  expect(detail.querySelector('.overview-detail-gaps')).toBeNull();
  detail.querySelector('button')!.click();
  expect(panel.seek).toHaveBeenCalledOnce();
  expect(panel.seek.mock.calls[0][0]).toBeCloseTo(2000 / 3);
  panel.close();
});

it('pins the center note with Enter, announces it and lets Escape close the overview', () => {
  const chart = 'BPM\t0\t0\t120\nTAP\t0\t192\t6\t4';
  const panel = assetPanel(chart, null);
  panel.open();
  panel.paint();
  panel.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  expect(detail.dataset.pinned).toBe('true');
  expect(panel.canvas.parentElement?.hasAttribute('data-keyboard')).toBe(true);
  expect(detail.getAttribute('aria-labelledby')).toBe('overview-detail-type overview-detail-position');
  expect(panel.element.querySelector('.overview-detail-status')?.textContent).toBe('TAP · 第 0 小节 · 第 3 拍');
  detail.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(panel.element.open).toBe(false);
  expect(panel.seek).not.toHaveBeenCalled();
});

it('cycles a pinned stack with clicks, focusable buttons and brackets while keeping the card anchored', () => {
  const chart = 'CHR\t0\t192\t6\t4\tCE\nTAP\t0\t192\t4\t8\nTAP\t0\t192\t4\t8\nTAP\t0\t260\t6\t4';
  const panel = assetPanel(chart, null);
  document.body.append(panel.element);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chart, 192, 8);
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  const hint = detail.querySelector<HTMLElement>('.overview-detail-stack-hint')!;
  const rail = detail.querySelector<HTMLElement>('.overview-detail-stack')!;
  Object.defineProperties(detail, { offsetWidth: { value: 300 }, offsetHeight: { value: 135 } });
  const tap = (offset = 0) => {
    mouseAt(panel.canvas, 'pointerdown', x + offset, y);
    mouseAt(panel.canvas, 'pointerup', x + offset, y);
  };
  const selected = () => rail.querySelector('[aria-pressed="true"]')?.textContent;
  const position = () => ['--overview-detail-x', '--overview-detail-y'].map(key => detail.style.getPropertyValue(key));
  const status = () => panel.element.querySelector('.overview-detail-status')?.textContent;
  mouseAt(panel.canvas, 'pointermove', x, y);
  expect(detail.querySelector('strong')?.textContent).toBe('ExTAP');
  expect(hint.textContent).toBe('1 / 3 · 点击固定后切换');
  expect(rail.hidden).toBe(true);

  tap();
  const buttons = [...rail.querySelectorAll<HTMLButtonElement>('.overview-stack-choice')];
  const counter = rail.querySelector('.overview-stack-count')!;
  const anchor = position();
  const width = noteOutline(panel).width;
  expect(hint.hidden).toBe(true);
  expect(rail.getAttribute('aria-label')).toBe('重叠音符');
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['ExTAP', 'TAP 5–12 · #1', 'TAP 5–12 · #2']);
  expect(rail.querySelectorAll('.overview-stack-step[hidden]')).toHaveLength(2);
  expect(selected()).toBe('ExTAP');
  expect(counter.textContent).toBe('1 / 3');
  tap(3);
  expect(selected()).toBe(buttons[1].textContent);
  expect(noteOutline(panel).width).toBeGreaterThan(width);
  expect(counter.textContent).toBe('2 / 3');
  expect(status()).toContain('2 / 3');
  buttons[2].focus();
  expect(document.activeElement).toBe(buttons[2]);
  buttons[2].click();
  expect(selected()).toBe(buttons[2].textContent);
  expect(status()).toContain('3 / 3');
  tap();
  expect(selected()).toBe('ExTAP');
  buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
  expect(selected()).toBe(buttons[2].textContent);
  panel.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }));
  expect(selected()).toBe('ExTAP');
  expect(position()).toEqual(anchor);

  panel.canvas.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, clientX: x, clientY: y }));
  panel.paint();
  tap();
  expect(selected()).toBe('ExTAP');
  mouseAt(panel.canvas, 'pointerdown', x, y - 28);
  mouseAt(panel.canvas, 'pointerup', x, y - 28);
  expect(detail.hidden).toBe(true);
  expect(status()).toBe('');
  panel.close();
});

it('cycles and scrolls a dense touch stack at 390 × 844 after the dock reveals its notes', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const chart = Array(30).fill('HLD\t0\t24\t4\t4\t192').join('\n');
  const panel = assetPanel(chart, null, { width: 390, height: 844 });
  panel.open();
  panel.paint();
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  Object.defineProperty(detail, 'offsetHeight', { value: 110 });
  const rail = detail.querySelector<HTMLElement>('.overview-detail-stack')!;
  const choices = rail.querySelector<HTMLElement>('.overview-stack-choices')!;
  const scrollFrame = choices.parentElement!;
  const counter = rail.querySelector('.overview-stack-count')!;
  Object.defineProperties(choices, { clientWidth: { value: 160 }, scrollWidth: { value: 30 * 84 + 8 } });
  const tap = () => {
    const { x, y } = noteScreenPosition(panel, chart, 24, 6);
    mouseAt(panel.canvas, 'pointerdown', x, y, 'touch');
    mouseAt(panel.canvas, 'pointerup', x, y, 'touch');
  };
  tap();
  panel.paint();
  const buttons = [...rail.querySelectorAll<HTMLButtonElement>('.overview-stack-choice')];
  buttons.forEach((button, index) => Object.defineProperties(button, {
    offsetLeft: { value: index * 84 + 4 }, offsetWidth: { value: 76 },
  }));
  expect(detail.dataset.pinned).toBe('true');
  expect(detail.hasAttribute('data-stack')).toBe(true);
  expect(rail.hidden).toBe(false);
  expect(buttons).toHaveLength(30);
  expect(counter.textContent).toBe('1 / 30');
  expect(scrollFrame.hasAttribute('data-scroll-start')).toBe(false);
  expect(scrollFrame.hasAttribute('data-scroll-end')).toBe(true);
  choices.scrollLeft = 140;
  choices.dispatchEvent(new Event('scroll'));
  expect(scrollFrame.hasAttribute('data-scroll-start')).toBe(true);
  expect(scrollFrame.hasAttribute('data-scroll-end')).toBe(true);
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
  tap();
  expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
  expect(counter.textContent).toBe('2 / 30');
  const previous = overviewButton(panel, '上一个重叠音符');
  const next = overviewButton(panel, '下一个重叠音符');
  expect(previous.hidden || next.hidden).toBe(false);
  next.click();
  expect(counter.textContent).toBe('3 / 30');
  previous.click();
  expect(counter.textContent).toBe('2 / 30');
  buttons[29].click();
  expect(buttons[29].getAttribute('aria-pressed')).toBe('true');
  expect(choices.scrollLeft).toBeGreaterThan(0);
  expect(scrollFrame.hasAttribute('data-scroll-start')).toBe(true);
  expect(scrollFrame.hasAttribute('data-scroll-end')).toBe(false);
  next.click();
  expect(counter.textContent).toBe('1 / 30');
  previous.click();
  expect(counter.textContent).toBe('30 / 30');
  tap();
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
  expect(choices.scrollLeft).toBe(0);
  expect(detail.hidden).toBe(false);
  panel.close();
});

it.each([false, true])('uses Slide endpoints and ribbon colors while keeping the original first hit (ExTAP %s)', (withExTap) => {
  const slides = [8, 0, 4, 12].map(lane => `SXC\t0\t192\t0\t16\t96\t${lane}\t4\tSLD\tUP`);
  const chart = [withExTap ? 'CHR\t0\t192\t0\t16\tUP' : '', ...slides].join('\n');
  const panel = assetPanel(chart, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chart, 192, 8);
  const tap = () => {
    mouseAt(panel.canvas, 'pointerdown', x, y);
    mouseAt(panel.canvas, 'pointerup', x, y);
  };
  tap();
  const choices = [...panel.element.querySelectorAll<HTMLButtonElement>('.overview-stack-choice')];
  expect(choices.map(button => button.textContent)).toEqual(withExTap
    ? ['ExTAP', 'SLIDE → 1–4', 'SLIDE → 5–8', 'SLIDE → 9–12', 'SLIDE → 13–16']
    : ['SLIDE → 13–16', 'SLIDE → 1–4', 'SLIDE → 5–8', 'SLIDE → 9–12']);
  expect(choices.map(button => button.style.getPropertyValue('--overview-stack-ink')))
    .toEqual(withExTap ? [NOTE_COLORS.EXTAP, ...Array(4).fill('#409dae')] : Array(4).fill('#409dae'));
  expect(choices[0].getAttribute('aria-pressed')).toBe('true');
  tap();
  expect(choices[1].getAttribute('aria-pressed')).toBe('true');
  panel.close();
});

it('uses starting lanes for Slides with distinct starts', () => {
  const chart = 'SLD\t0\t192\t0\t8\t96\t8\t4\nSLD\t0\t192\t4\t8\t96\t8\t4';
  const panel = assetPanel(chart, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chart, 192, 6);
  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  expect([...panel.element.querySelectorAll('.overview-stack-choice')].map(button => button.textContent))
    .toEqual(['SLIDE 5–12', 'SLIDE 1–8']);
  panel.close();
});

it('keeps a selected long note in the stack and picks its rung when the tick layer is enabled', () => {
  const chart = 'HLD\t0\t48\t4\t4\t192\nTAP\t0\t96\t4\t4';
  const panel = assetPanel(chart, null);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chart, 96, 5.5);
  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  const role = () => panel.element.querySelector('.overview-detail-role')?.textContent;
  const buttons = [...panel.element.querySelectorAll<HTMLButtonElement>('.overview-stack-choice')];
  expect(buttons.map(button => button.textContent)).toEqual(['TAP', 'HOLD']);
  buttons[1].click();
  expect(role()).toBe('长条中段');
  overviewButton(panel, chartOverviewText('zh-CN').ticks).click();
  expect(role()).toBe('中途判定点');
  expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
  overviewButton(panel, chartOverviewText('zh-CN').ticks).click();
  expect(role()).toBe('长条中段');
  panel.close();
});

it.each(['zoom', 'follow'] as const)('clears stale hover when stationary %s moves the note away', (change) => {
  const chartText = 'BPM\t0\t0\t120\nTAP\t0\t48\t4\t4\nFLK\t40\t48\t4\t4\tR';
  const panel = assetPanel(chartText, null);
  const fills = trackFills(panel.field.ctx);
  panel.open();
  panel.paint();
  const { x, y } = noteScreenPosition(panel, chartText, 48, 6);
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  overviewButton(panel, '判定区间').click();
  mouseAt(panel.canvas, 'pointermove', x, y);
  panel.paint();
  expect(detail.hidden).toBe(false);

  if (change === 'zoom') {
    panel.canvas.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 400, clientX: x, clientY: y }));
  } else {
    overviewButton(panel, '跟随播放').click();
    panel.snapshot(parseC2s(chartText).judgeTicks[1].msec);
  }
  fills.length = 0;
  panel.paint();
  expect(detail.hidden).toBe(true);
  expect(fills.some(fill => fill.alpha === FOCUS_ALPHA)).toBe(false);
  expect(panel.hasFrame()).toBe(false);
  panel.close();
});

it('retargets a stationary hover when the arriving official sprite changes the hit area', async () => {
  const atlas = deferredImage();
  vi.spyOn(renderer, 'loadCanvasImage').mockReturnValue(atlas.promise);
  const chartText = 'TAP\t0\t48\t4\t4';
  const panel = assetPanel(chartText, testPack('/pack'));
  panel.open();
  panel.paint();
  const { x, y, sy } = noteScreenPosition(panel, chartText, 48, 6);
  const height = Math.floor(9 * sy);
  const top = Math.round(y - height / 2);
  const flatTop = y - 3.5 * sy;
  const flatBottom = y + 3.5 * sy;
  const edgeY = top < flatTop ? (top + flatTop) / 2 : (top + height + flatBottom) / 2;
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  mouseAt(panel.canvas, 'pointerenter', x, edgeY);
  expect(detail.hidden).toBe(true);

  panel.chooseSkin('official');
  panel.paint();
  expect(detail.hidden).toBe(true);
  atlas.resolve(atlasCanvas());
  await vi.advanceTimersByTimeAsync(0);
  panel.paint();
  expect(detail.querySelector('strong')?.textContent).toBe('TAP');

  panel.chooseSkin('flat');
  panel.paint();
  expect(detail.hidden).toBe(true);
  panel.close();
});

it('waits for official ribbon pixels before encoding the PNG', async () => {
  const ribbon = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage').mockReturnValue(ribbon.promise);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {});
  const pack = { ...testPack('/pack', atlasCanvas()), ribbons: { layers: [
    { name: 'hold_joint', file: 'hold.png', layerIndex: 0, tiled: true, origWidth: 4, origHeight: 4 },
  ] } } as GameAssetPack;
  const panel = assetPanel('HLD\t0\t48\t0\t4\t96', pack);
  Object.assign(panel.baked.ctx, { getImageData: (_x: number, _y: number, w: number, h: number) => pixelData(w, h), putImageData: vi.fn() });
  panel.open();
  panel.chooseSkin('official');
  expect(load).toHaveBeenCalledExactlyOnceWith('/pack/hold.png', expect.any(AbortSignal));
  overviewButton(panel, '保存全谱 PNG').click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(encode).not.toHaveBeenCalled();
  const surface = atlasCanvas();
  ribbon.resolve(surface);
  await vi.advanceTimersByTimeAsync(0);
  expect(surface.width).toBe(1);
  expect(encode).toHaveBeenCalledOnce();
  expect(panel.paint().some((image) => image.width === 4 && image.height === 4)).toBe(true);
  panel.close();
});

it('publishes ready ribbon layers while another hangs and retries failures only after a chart reload', async () => {
  const hanging = deferredImage();
  const hold = deferredImage();
  const load = vi.spyOn(renderer, 'loadCanvasImage').mockImplementation((url) =>
    url.endsWith('/hold.png') ? hold.promise : url.endsWith('/line.png') ? hanging.promise : Promise.resolve(atlasCanvas()));
  const pack = { ...testPack('/pack', atlasCanvas()), ribbons: { layers: [
    { name: 'hold_joint', file: 'hold.png', layerIndex: 0 },
    { name: 'slide_joint', file: 'slide.png', layerIndex: 1 },
    { name: 'slide_line', file: 'line.png', layerIndex: 2 },
  ].map(layer => ({ ...layer, tiled: true, origWidth: 4, origHeight: 4 })) } } as GameAssetPack;
  const chart = 'HLD\t0\t48\t0\t4\t96\nSLD\t0\t96\t6\t4\t48\t8\t2';
  const panel = assetPanel(chart, pack);
  Object.assign(panel.baked.ctx, {
    getImageData: (_x: number, _y: number, w: number, h: number) => pixelData(w, h), createImageData: pixelData, putImageData: vi.fn(),
  });
  panel.open();
  panel.chooseSkin('official');
  await vi.advanceTimersByTimeAsync(0);
  panel.paint();
  expect(panel.field.ctx.drawImage.mock.calls.some(call => call.length === 9)).toBe(true);
  const [lineUrl, lineSignal] = load.mock.calls.find(([url]) => url.endsWith('/line.png'))!;
  expect(lineSignal?.aborted).toBe(false);
  hold.reject(new Error('HTTP 404'));
  await vi.advanceTimersByTimeAsync(1500);
  expect(load.mock.calls.filter(([url]) => url.endsWith('/hold.png'))).toHaveLength(1);
  panel.setChart(chart);
  expect(lineSignal?.aborted).toBe(true);
  expect(load.mock.calls.filter(([url]) => url === lineUrl)).toHaveLength(2);
  expect(load.mock.calls.filter(([url]) => url.endsWith('/hold.png'))).toHaveLength(2);
  expect(load.mock.calls.filter(([url]) => url.endsWith('/slide.png'))).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(0);
  panel.close();
});

it('yields during the PNG ribbon bake and encodes only after its last batch', async () => {
  const ribbon = deferredImage();
  vi.spyOn(renderer, 'loadCanvasImage').mockReturnValue(ribbon.promise);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {});
  const pack = { ...testPack('/pack', atlasCanvas()), ribbons: { layers: [
    { name: 'slide_joint', file: 'slide.png', layerIndex: 0, tiled: true, origWidth: 4, origHeight: 4 },
  ] } } as GameAssetPack;
  const panel = assetPanel('SLD\t0\t48\t0\t8\t96\t6\t4', pack);
  let time = 0;
  const batches = vi.fn(() => { time += 5; });
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  Object.assign(panel.baked.ctx, {
    getImageData: (_x: number, _y: number, w: number, h: number) => pixelData(w, h), createImageData: pixelData, putImageData: batches,
  });
  panel.open();
  panel.chooseSkin('official');
  overviewButton(panel, '保存全谱 PNG').click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  ribbon.resolve(atlasCanvas());
  await vi.advanceTimersByTimeAsync(0);
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(batches).toHaveBeenCalledOnce();
  expect(encode).not.toHaveBeenCalled();
  for (let i = 0; i < 20 && !encode.mock.calls.length; i++) {
    panel.paint();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(encode).toHaveBeenCalledOnce();
  expect(batches.mock.calls.length).toBeGreaterThan(5);
  panel.close();
});

it.each(['close', 'chart', 'skin', 'heaven'] as const)('cancels the PNG atlas wait on %s without affecting the next export', async (change) => {
  const oldAtlas = deferredImage();
  const reopenedAtlas = deferredImage();
  vi.spyOn(renderer, 'loadCanvasImage').mockReturnValueOnce(oldAtlas.promise).mockReturnValueOnce(reopenedAtlas.promise);
  const save = vi.spyOn(fileSave, 'saveFile').mockResolvedValue();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {});
  const panel = assetPanel('TAP\t0\t48\t0\t4', testPack('/pack'));
  const clearWait = vi.spyOn(window, 'clearTimeout');
  panel.open();
  if (change === 'heaven') overviewButton(panel, '判定区间').click();
  panel.chooseSkin('official');
  const png = overviewButton(panel, '保存全谱 PNG');
  png.click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(png.disabled).toBe(true);
  expect(vi.getTimerCount()).toBe(2);
  expect(toBlob).not.toHaveBeenCalled();

  if (change === 'close') {
    panel.close();
    expect(vi.getTimerCount()).toBe(0);
    expect(panel.exportCancelled).toHaveBeenCalledExactlyOnceWith('已取消导出谱面图。');
    panel.open();
  } else if (change === 'chart') {
    panel.setReady(false);
    panel.setChart('TAP\t0\t96\t4\t4');
    expect(png.disabled).toBe(true);
    panel.setReady(true);
  } else if (change === 'skin') {
    panel.chooseSkin('flat');
  } else {
    overviewButton(panel, '显示 JHV').click();
  }
  expect(clearWait).toHaveBeenCalledOnce();
  expect(png.disabled).toBe(false);
  expect(png.textContent).toBe('保存全谱 PNG');
  png.click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(png.disabled).toBe(true);
  expect(png.textContent).toBe('正在保存…');
  expect(save).not.toHaveBeenCalled();

  oldAtlas.resolve(atlasCanvas());
  await vi.advanceTimersByTimeAsync(0);
  expect(png.disabled).toBe(true);
  expect(png.textContent).toBe('正在保存…');
  expect(save).not.toHaveBeenCalled();
  if (change === 'close') {
    expect(toBlob).not.toHaveBeenCalled();
    reopenedAtlas.resolve(atlasCanvas());
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(toBlob).toHaveBeenCalledOnce();
  const blob = new Blob(['png'], { type: 'image/png' });
  toBlob.mock.calls[0][0](blob);
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.png$/), blob, expect.anything());
  expect(png.disabled).toBe(false);
  expect(png.textContent).toBe('保存全谱 PNG');
  panel.close();
});

it('ignores obsolete PNG encoder callbacks after reopening', async () => {
  const save = vi.spyOn(fileSave, 'saveFile').mockResolvedValue();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {});
  const panel = assetPanel('TAP\t0\t48\t0\t4', null);
  panel.open();
  const png = overviewButton(panel, '保存全谱 PNG');
  png.click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(toBlob).toHaveBeenCalledOnce();
  panel.close();
  panel.open();
  expect(png.disabled).toBe(false);
  png.click();
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(toBlob).toHaveBeenCalledTimes(2);

  toBlob.mock.calls[0][0](new Blob(['stale']));
  await vi.advanceTimersByTimeAsync(0);
  expect(save).not.toHaveBeenCalled();
  expect(png.disabled).toBe(true);
  expect(png.textContent).toBe('正在保存…');
  const blob = new Blob(['new']);
  toBlob.mock.calls[1][0](blob);
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.png$/), blob, expect.anything());
  expect(png.disabled).toBe(false);
  panel.close();
});

it('reports mobile PNG progress and failure in the overview', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {});
  const panel = assetPanel('TAP\t0\t48\t0\t4', null);
  panel.open();
  const png = overviewButton(panel, '保存全谱 PNG');
  const status = panel.element.querySelector('.overview-status')!;
  png.click();
  expect(png.disabled).toBe(true);
  expect(png.textContent).toBe('正在保存…');
  expect(png.getAttribute('aria-label')).toBe('正在保存…');
  expect(status.textContent).toBe('正在保存…');
  panel.paint();
  await vi.advanceTimersByTimeAsync(0);
  expect(encode).toHaveBeenCalledOnce();
  encode.mock.calls[0][0](null);
  await vi.advanceTimersByTimeAsync(0);
  expect(png.disabled).toBe(false);
  expect(status.textContent).toBe('无法保存谱面图，请重试。');
  panel.close();
});

it('remembers the first note inspection across overview instances', () => {
  const text = 'BPM\t0\t0\t120\nTAP\t0\t48\t0\t4';
  const panel = assetPanel(text, null);
  panel.open();
  const status = () => panel.element.querySelector('.overview-status')!.textContent;
  expect(status()).toBe('点按音符查看详情。');
  panel.paint();
  const { x, y } = noteScreenPosition(panel, text, 48, 2);
  mouseAt(panel.canvas, 'pointerdown', x, y);
  mouseAt(panel.canvas, 'pointerup', x, y);
  expect(status()).toBe('');
  panel.close();
  const reopened = assetPanel(text, null);
  reopened.open();
  expect(reopened.element.querySelector('.overview-status')?.textContent).toBe('');
  reopened.close();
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
  expect(legend.textContent).toBe('JCJUSTICEATTACKMISS');
  const swatches = Array.from(legend.querySelectorAll<HTMLElement>('span > i'));
  // The same colours as the windows on the chart. The browser turns hex into rgb().
  const expected = document.createElement('i');
  expect(swatches.map(swatch => swatch.style.backgroundColor)).toEqual((['critical', 'justice', 'attack', 'miss'] as const).map(grade => {
    expected.style.backgroundColor = gradeFill(grade);
    return expected.style.backgroundColor;
  }));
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

it('keeps the same display controls across layouts and closes the mobile sheet before the overview', async () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => media);
  const panel = assetPanel('TAP\t0\t48\t4\t4\nTAP\t41\t0\t4\t4', null);
  const sheet = panel.element.querySelector<HTMLDialogElement>('.overview-settings')!;
  sheet.showModal = () => { sheet.open = true; };
  sheet.close = () => { sheet.open = false; };
  document.body.append(panel.element);
  panel.open();
  const trigger = overviewButton(panel, '显示设置');
  const close = overviewButton(panel, '关闭显示设置');
  const heading = sheet.querySelector('h3')!;
  const judge = overviewButton(panel, '判定区间');
  const fit = overviewButton(panel, '查看全谱');
  const zoom = overviewButton(panel, '放大');
  const legend = panel.element.querySelector<HTMLElement>('.overview-judge-legend')!;
  const tickLegend = panel.element.querySelector<HTMLElement>('.overview-tick-legend')!;
  const back = async (action: () => void) => {
    const popped = vi.fn();
    window.addEventListener('popstate', popped, { once: true });
    action();
    await vi.advanceTimersByTimeAsync(10);
    expect(popped).toHaveBeenCalledOnce();
  };
  const initialHistoryState = window.history.state;

  fit.click();
  expect(fit.getAttribute('aria-pressed')).toBeNull();
  expect(fit.textContent).toBe('列高铺满');
  expect(fit.getAttribute('aria-label')).toBe('列高铺满');
  fit.click();
  expect(fit.textContent).toBe('查看全谱');
  expect(fit.getAttribute('aria-label')).toBe('查看全谱');
  fit.click();
  trigger.click();
  expect(sheet.open).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(heading);
  expect(heading.tabIndex).toBe(-1);
  expect(sheet.contains(judge)).toBe(true);
  expect(sheet.contains(zoom)).toBe(true);
  panel.paint();
  const scale = panel.field.ctx.setTransform.mock.lastCall![0];
  zoom.click();
  panel.paint();
  expect(panel.field.ctx.setTransform.mock.lastCall![0]).toBeGreaterThan(scale);

  judge.click();
  overviewButton(panel, '长条判定点').click();
  expect(sheet.open).toBe(true);
  expect(sheet.contains(legend)).toBe(false);
  expect(sheet.contains(tickLegend)).toBe(false);
  expect(legend.hidden).toBe(false);
  expect(tickLegend.hidden).toBe(false);
  judge.focus();
  await back(() => {
    media.matches = false;
    media.dispatchEvent(new Event('change'));
  });
  expect(sheet.open).toBe(false);
  expect(judge.closest('.overview-toolbar')).not.toBeNull();
  expect(zoom.closest('.overview-view-actions')).not.toBeNull();
  expect(document.activeElement).toBe(judge);
  expect(judge.getAttribute('aria-pressed')).toBe('true');
  expect(fit.getAttribute('aria-pressed')).toBe('true');
  expect(fit.textContent).toBe('查看全谱');

  media.matches = true;
  media.dispatchEvent(new Event('change'));
  expect(document.activeElement).toBe(trigger);
  for (const dismiss of [
    () => close.click(),
    () => sheet.click(),
    () => close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    () => sheet.dispatchEvent(new Event('cancel', { cancelable: true })),
    () => window.history.back(),
  ]) {
    trigger.click();
    expect(sheet.open).toBe(true);
    expect(sheet.contains(judge)).toBe(true);
    expect(judge.getAttribute('aria-pressed')).toBe('true');
    await back(dismiss);
    expect(sheet.open).toBe(false);
    expect(panel.element.open).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(window.history.state).toEqual(initialHistoryState);
  }
  panel.close();
});

it('returns to the page history entry on rapid reopen, overview close, chart change and Back', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const panel = assetPanel('TAP\t0\t48\t4\t4', null);
  const sheet = panel.element.querySelector<HTMLDialogElement>('.overview-settings')!;
  sheet.showModal = () => { sheet.open = true; };
  sheet.close = () => { sheet.open = false; };
  document.body.append(panel.element);
  const originalState = window.history.state;
  const pageState = { view: 'songs', selected: 2475 };
  window.history.pushState(pageState, '');
  const pageLength = window.history.length;
  const back = vi.spyOn(window.history, 'back');
  const finishTraversal = () => vi.advanceTimersByTimeAsync(10);
  panel.open();
  const trigger = overviewButton(panel, '显示设置');
  const close = overviewButton(panel, '关闭显示设置');

  trigger.click();
  close.click();
  close.click();
  trigger.click();
  await finishTraversal();
  expect(sheet.open).toBe(true);
  expect(back).toHaveBeenCalledTimes(1);
  expect(window.history.length).toBe(pageLength + 1);

  overviewButton(panel, '关闭').click();
  await finishTraversal();
  expect(sheet.open).toBe(false);
  expect(panel.element.open).toBe(false);
  expect(back).toHaveBeenCalledTimes(2);
  expect(window.history.state).toEqual(pageState);

  panel.open();
  trigger.click();
  panel.setChart('TAP\t0\t96\t6\t4');
  await finishTraversal();
  expect(sheet.open).toBe(false);
  expect(panel.element.open).toBe(true);
  expect(back).toHaveBeenCalledTimes(3);
  expect(window.history.state).toEqual(pageState);

  trigger.click();
  window.history.go(-1);
  await finishTraversal();
  expect(sheet.open).toBe(false);
  expect(back).toHaveBeenCalledTimes(3);
  expect(window.history.state).toEqual(pageState);
  window.history.forward();
  await finishTraversal();
  expect(sheet.open).toBe(false);
  expect(window.history.state).toEqual(pageState);
  window.history.go(-1);
  await finishTraversal();

  trigger.click();
  window.history.replaceState({ ...window.history.state, selected: 2999 }, '');
  close.click();
  expect(back).toHaveBeenCalledTimes(3);
  expect(window.history.state.selected).toBe(2999);
  window.history.go(-1);
  await finishTraversal();
  expect(window.history.state).toEqual(pageState);
  window.history.forward();
  await finishTraversal();
  expect(window.history.state).toEqual({ ...pageState, selected: 2999 });
  window.history.go(-1);
  await finishTraversal();

  trigger.click();
  const nextPage = { view: 'catalog' };
  window.history.pushState(nextPage, '');
  close.click();
  await finishTraversal();
  expect(back).toHaveBeenCalledTimes(3);
  expect(window.history.state).toEqual(nextPage);
  window.history.go(-1);
  await finishTraversal();
  expect(window.history.state).toEqual(pageState);
  expect(sheet.open).toBe(false);
  panel.close();
  window.history.go(-2);
  await finishTraversal();
  expect(window.history.state).toEqual(originalState);
});

it('previews and seeks to the adjacent measure at its actual tempo from an extension', () => {
  const chartText = 'BPM\t0\t0\t120\nBPM\t2\t0\t240\nTAP\t1\t360\t4\t4\nTAP\t2\t24\t8\t4\nTAP\t2\t96\t8\t4';
  const panel = assetPanel(chartText, null);
  const { axis } = new OverviewModel(parseC2s(chartText), 2);
  panel.open();
  panel.paint();
  const note = noteScreenPosition(panel, chartText, axis.toPosition(768 + 24), 10);
  mouseAt(panel.canvas, 'pointermove', note.x, note.y);
  const detail = panel.element.querySelector<HTMLElement>('.overview-detail')!;
  expect(detail.querySelector('strong')?.textContent).toBe('TAP');

  const blank = noteScreenPosition(panel, chartText, axis.toPosition(768 + 36), 2);
  mouseAt(panel.canvas, 'pointerdown', blank.x, blank.y);
  mouseAt(panel.canvas, 'pointerup', blank.x, blank.y);
  expect(panel.seek).toHaveBeenCalledOnce();
  expect(panel.seek.mock.calls[0][0]).toBeCloseTo(4093.75);
  panel.close();
});

it('outlines a picked copy and follows the playhead in the continuation of a split measure', () => {
  const panel = assetPanel(splitMeasureText, null, { width: 280, height: 552 });
  const { axis } = new OverviewModel(parseC2s(splitMeasureText), 2);
  panel.open();
  panel.paint();
  const copy = noteScreenPosition(panel, splitMeasureText, 1560, 10, 1);
  mouseAt(panel.canvas, 'pointermove', copy.x, copy.y);
  expect(noteOutline(panel).x).toBeCloseTo(copy.x);
  expect(noteOutline(panel).y).toBeCloseTo(copy.y);
  const blank = noteScreenPosition(panel, splitMeasureText, 1566, 15, 1);
  mouseAt(panel.canvas, 'pointerdown', blank.x, blank.y);
  mouseAt(panel.canvas, 'pointerup', blank.x, blank.y);
  expect(panel.seek).toHaveBeenCalledExactlyOnceWith(axis.toMs(1566));

  overviewButton(panel, '跟随播放').click();
  panel.snapshot(axis.toMs(1560));
  panel.paint();
  const head = noteScreenPosition(panel, splitMeasureText, 1560, 0, 2);
  expect(head.x).toBeLessThan(head.sx * (INSET + 2 * COLUMN_WIDTH + FIELD_LEFT));
  const playhead = panel.element.querySelector<HTMLElement>('.overview-playhead')!;
  const [, x, y] = /translate\(([^p]+)px, ([^p]+)px\)/.exec(playhead.style.transform)!;
  expect(Number(x)).toBeCloseTo(head.x);
  expect(Number(y)).toBeCloseTo(head.y);
  panel.close();
});

it('tracks the picked seam copy across zoom and transfers to the note when the seam is removed', () => {
  const text = 'BPM\t0\t0\t120\nTAP\t1\t360\t4\t4\nTAP\t2\t24\t8\t4\nTAP\t2\t96\t8\t4';
  const panel = assetPanel(text, null);
  const tick = 768 + 24;
  panel.open();
  panel.paint();
  const main = noteScreenPosition(panel, text, tick, 10, 1);
  mouseAt(panel.canvas, 'pointermove', main.x, main.y);
  const table = panel.element.querySelector('.overview-detail table')!;
  expect(noteOutline(panel).x).toBeCloseTo(main.x);
  const copy = noteScreenPosition(panel, text, tick, 10);
  mouseAt(panel.canvas, 'pointermove', copy.x, copy.y);
  expect(noteOutline(panel).x).toBeCloseTo(copy.x);
  expect(panel.element.querySelector('.overview-detail table')).toBe(table);
  mouseAt(panel.canvas, 'pointerdown', copy.x, copy.y);
  mouseAt(panel.canvas, 'pointerup', copy.x, copy.y);
  const width = noteOutline(panel).width;
  panel.canvas.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -150, clientX: copy.x, clientY: copy.y }));
  panel.paint();
  const zoomed = noteScreenPosition(panel, text, tick, 10);
  expect(noteOutline(panel).x).toBeCloseTo(zoomed.x);
  expect(noteOutline(panel).y).toBeCloseTo(zoomed.y);
  expect(noteOutline(panel).width).toBeGreaterThan(width);

  const select = panel.element.querySelector<HTMLSelectElement>('.overview-column-select select')!;
  select.value = '4';
  select.dispatchEvent(new Event('change'));
  overviewButton(panel, '查看全谱').click();
  panel.paint();
  const merged = noteScreenPosition(panel, text, tick, 10, 0, 4);
  expect(noteOutline(panel).element.hidden).toBe(false);
  expect(noteOutline(panel).x).toBeCloseTo(merged.x);
  expect(noteOutline(panel).y).toBeCloseTo(merged.y);
  expect(panel.element.querySelector('.overview-detail table')).toBe(table);
  panel.close();
});

it('keeps a slide straight across a tempo change because the axis follows time', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nBPM\t0\t192\t240\nSLD\t0\t0\t0\t4\t384\t12\t4\nTAP\t0\t192\t0\t4');
  const model = new OverviewModel(chart, 1);
  const slide = model.columns[0].ribbons.find((ribbon) => ribbon.kind === 'SLIDE')!;
  // The second half takes 500 ms of 1500 ms, so it is half as tall as the first.
  expect(slide.points.map(({ resTick }) => resTick)).toEqual([0, 288]);
  expect(model.marks.find(({ kind }) => kind === 'TAP')!.resTick).toBe(192);
  expect(model.layout.measures[0].endTick).toBe(288);
});

it('fits slide rungs to the time axis at a BPM change and still hits the original judge tick', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nBPM\t0\t192\t240\nSLD\t0\t0\t0\t4\t384\t12\t4');
  const model = new OverviewModel(chart, 1);
  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  const line = playheadBounds(model.columns[0], 0, 192, grid);
  const area = { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 1 };
  drawOverview(canvasContext, model, { ...NO_LAYERS, ticks: true }, grid, area);
  const middle = fills.find(({ color, y, h }) => color === '#bdf5ff' && Math.abs(y + h / 2 - line.y) < 1e-5)!;
  expect(middle.x).toBeCloseTo(line.x + 8 * LANE_WIDTH + 1.25);
  expect(middle.w).toBe(4 * LANE_WIDTH - 2.5);
  const hit = hitOverview(model, line.x + 11 * LANE_WIDTH, line.y, grid, 1, 1, 1, 0, undefined, false, true);
  expect(chart.judgeTicks[hit!.mark!.tickIndex]).toMatchObject({ category: 'SLIDE_TICK', resTick: 192, lane: 6, width: 4 });
});

it('spaces a tuplet written with BPM changes evenly, as the game scrolls it', () => {
  // Melodiniq ULTIMA, bar 24: five even notes written as four short steps and a long one.
  const lines = ['BPM\t0\t0\t193', 'BPM\t1\t192\t120.625', 'BPM\t1\t216\t482.5', 'BPM\t1\t240\t193', 'TAP\t3\t0\t0\t2'];
  const ticks = [192, 198, 204, 210, 216, 240];
  const model = new OverviewModel(parseC2s([...lines, ...ticks.map(tick => `TAP\t1\t${tick}\t0\t2`)].join('\n')), 2);
  const taps = model.marks.filter(({ kind }) => kind === 'TAP').slice(0, 6);
  taps.slice(1).forEach((mark, i) => expect(mark.resTick - taps[i].resTick).toBeCloseTo(9.6));
  expect(model.layout.measures[1].endTick - model.layout.measures[1].startTick).toBeCloseTo(384);

  // Every position maps back to the tick and time it came from, and only the drawing moves.
  for (const mark of model.marks) {
    const tick = model.chart.judgeTicks[mark.tickIndex];
    expect(model.axis.toTick(mark.resTick)).toBe(tick.resTick);
    expect(model.axis.toMs(mark.resTick)).toBeCloseTo(tick.msec, 1);
    expect(model.axis.atMs(tick.msec)).toBeCloseTo(mark.resTick, 1);
  }
  expect(model.rhythm.moments.slice(0, 5).map(({ text }) => text)).toEqual(Array(5).fill('1/40'));
});

it('labels sustained BPM changes at their actual time while skipping a short round trip and a launch spike', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t200', 'BPM\t0\t48\t2600', 'BPM\t0\t49\t104', 'BPM\t0\t50\t200',
    'BPM\t0\t96\t8000', 'BPM\t0\t384\t180', 'BPM\t1\t96\t205', 'BPM\t1\t120\t180',
    'TAP\t2\t12\t0\t4',
  ].join('\n')), 2);
  const labels = model.columns.flatMap(column => column.tempoLabels)
    .filter(label => label.text.startsWith('BPM'));
  expect(labels.map(label => [model.axis.toTick(label.resTick), label.compact])).toEqual([
    [0, '200'], [384, '180'], [480, '205'], [504, '180'],
  ]);
  expect(model.chart.bpmTable).toHaveLength(8);
});

it('shares rhythm fractions across notes within four milliseconds without chaining distinct strikes', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t200', 'BPM\t0\t48\t2600', 'BPM\t0\t51\t200',
    'TAP\t0\t0\t0\t4', 'TAP\t0\t48\t0\t4', 'TAP\t0\t49\t4\t4', 'TAP\t0\t51\t8\t4',
    'TAP\t0\t52\t12\t4', 'TAP\t0\t53\t0\t4', 'TAP\t0\t96\t0\t4',
  ].join('\n')), 2);
  const { axis, rhythm } = model;
  expect(rhythm.moments.map(moment => axis.toTick(moment.resTick))).toEqual([0, 48, 53, 96]);
  expect(rhythm.fractionsAt(axis.toPosition(49))).toEqual(rhythm.fractionsAt(axis.toPosition(48)));
  expect(rhythm.fractionsAt(axis.toPosition(51)).previous).toMatchObject({ numerator: 1, denominator: 8 });
  expect(model.marks.map(mark => axis.toTick(mark.resTick))).toEqual([0, 48, 49, 51, 52, 53, 96]);
});

it('marks a distinct but very short interval without rounding to an arbitrary subdivision', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t200', 'BPM\t0\t48\t2600', 'BPM\t0\t49\t78', 'BPM\t0\t50\t200',
    'TAP\t0\t48\t0\t4', 'TAP\t0\t50\t4\t4', 'TAP\t0\t96\t0\t4',
  ].join('\n')), 1);
  const { axis, rhythm } = model;
  expect(rhythm.moments.map(moment => axis.toTick(moment.resTick))).toEqual([48, 50, 96]);
  expect(rhythm.moments[0].text).toBe('<1/64');
  expect(formatOverviewFraction(rhythm.fractionsAt(axis.toPosition(48)).next)).toBe('<1/64');
  expect(formatOverviewFraction({ numerator: 1, denominator: 128, approximate: false })).toBe('1/128');
});

it('keeps the column count bounded for broken meters', () => {
  for (const meter of ['MET\t1\t0\t4\t1000000', 'MET\t0\t0\t384\t1']) {
    const model = new OverviewModel(parseC2s(`BPM\t0\t0\t120\n${meter}\nTAP\t0\t0\t0\t4\nTAP\t12\t0\t0\t4`), 2);
    expect(model.columns.length).toBeLessThanOrEqual(1000);
    expect(planOverviewPng(model, 8, false).columns.length).toBeLessThanOrEqual(1000);
  }
});

it('puts the playhead in the column of the note it was sent to when a bar is split across columns', () => {
  const taps = Array.from({ length: 24 }, (_, i) => `TAP\t${i}\t0\t0\t4`);
  const chart = parseC2s(['BPM\t0\t0\t183.7', 'MET\t0\t0\t4\t4', 'MET\t4\t0\t4\t40', 'MET\t14\t0\t4\t4', ...taps].join('\n'));
  const model = new OverviewModel(chart, 2);
  expect(model.columns.some(({ continuation }) => continuation)).toBe(true);
  for (const tick of chart.judgeTicks) {
    const position = model.axis.toPosition(tick.resTick);
    expect(findChartColumn(model.columns, model.axis.atMs(Math.fround(tick.msec)))).toBe(findChartColumn(model.columns, position));
  }
});

it('draws and picks a mine above a Hold that starts at the same time', () => {
  const model = new OverviewModel(parseC2s('BPM\t0\t0\t120\nHLD\t0\t96\t0\t8\t96\nMNE\t0\t96\t0\t1'), 1);
  const grid = overviewGrid(model);
  const line = playheadBounds(model.columns[0], 0, 96, grid);
  expect(hitOverview(model, line.x + LANE_WIDTH / 2, line.y, grid, 4, 4, 1, 0, undefined, false, false)?.mark?.kind).toBe('MINE');
});

const GROUP_CHART = [
  'BPM\t0\t0\t120', 'SFL\t0\t0\t24\t0', 'DCM\t0\t24\t24\t0.5', 'TAP\t0\t144\t0\t4', 'TAP\t0\t144\t8\t4', 'TAP\t0\t144\t12\t4',
  'SLP\t0\t48\t48\t-2\t3', 'SLA\t0\t120\t0\t4\t48\t3',
  'SLP\t0\t48\t48\t-2\t6', 'SLA\t0\t120\t8\t4\t48\t6',
  'SLP\t0\t48\t48\t100\t9', 'SLA\t0\t120\t4\t4\t48\t9',
].join('\n');

it('shows timing groups only as an option and never draws scroll speeds', () => {
  const model = new OverviewModel(parseC2s(GROUP_CHART), 1);
  // Group 9 holds no note, and 3 and 6 move the same way.
  expect([...model.groups.names]).toEqual([[3, '#3'], [6, '#3']]);
  const grid = overviewGrid(model);
  const field = playheadBounds(model.columns[0], 0, 0, grid);
  for (const groups of [false, true]) {
    const { ctx, canvasContext } = recordCanvas();
    const fills = trackFills(ctx);
    drawOverview(canvasContext, model, { ...NO_LAYERS, tempo: true, groups }, grid,
      { left: 0, top: 0, right: grid.width, bottom: grid.height, scale: 1.5 });
    const zones = fills.filter(({ y, w, h }) => w === FIELD_WIDTH / 4 && y === field.y - 168 * TICK_HEIGHT && h === 48 * TICK_HEIGHT);
    expect(zones.map(({ x }) => x)).toEqual(groups ? [field.x, field.x + FIELD_WIDTH / 2] : []);
    const texts = ctx.fillText.mock.calls.map(([text]) => text);
    expect(texts.filter(text => text.startsWith('#'))).toEqual(groups ? ['#3', '#3'] : []);
    expect(texts.some(text => text.includes('×'))).toBe(false);
  }
});

it('offers the timing group button only on charts that use them and names the group in the card', () => {
  const panel = assetPanel(GROUP_CHART, null);
  panel.open();
  panel.paint();
  const button = overviewButton(panel, chartOverviewText('zh-CN').groups);
  expect(button.hidden).toBe(false);
  expect(button.getAttribute('aria-pressed')).toBe('false');
  const { x, y } = noteScreenPosition(panel, GROUP_CHART, 144, 2);
  mouseAt(panel.canvas, 'pointermove', x, y);
  const group = () => panel.element.querySelector('.overview-detail-group')?.textContent;
  expect(group()).toBeUndefined();
  button.click();
  expect(group()).toBe('时间组 #3');
  panel.setChart('TAP\t0\t48\t0\t4');
  expect(button.hidden).toBe(true);
  panel.close();
});

it('names both timing groups of a Hold whose end belongs to another one', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'SLA\t0\t0\t0\t4\t384\t1', 'SLP\t0\t0\t384\t2\t1',
    'SLA\t0\t192\t0\t4\t192\t2', 'SLP\t0\t0\t384\t-1\t2',
    'HLD\t0\t96\t0\t4\t144', 'AIR\t0\t240\t0\t4\tHLD\tDEF',
  ].join('\n')), 1);
  for (const mark of model.marks.filter(({ kind }) => kind === 'HOLD')) {
    const { content } = overviewDetail(model, mark, chartOverviewText('zh-CN'), true);
    expect(content.map(item => item.textContent)).toContain('时间组 #1 → #2');
  }
});

it('marks only Slide heads with a white line, unlike their joints and ends', () => {
  const model = new OverviewModel(parseC2s([
    'BPM\t0\t0\t120', 'TAP\t0\t0\t0\t4', 'HLD\t0\t48\t0\t4\t96',
    'SLD\t0\t48\t8\t4\t96\t12\t4', 'SLD\t0\t144\t12\t4\t96\t8\t4',
    'SLC\t1\t0\t0\t4\t96\t4\t4', 'SLD\t1\t96\t4\t4\t96\t0\t4',
  ].join('\n')), 2);
  // Curve samples (SLC) stay invisible, as in the game.
  const joints = model.marks.filter(({ relay }) => relay);
  expect(joints.map(({ resTick, lane }) => [resTick, lane])).toEqual([[144, 12]]);
  expect(joints[0].longJudgements).toBe(model.marks.find(mark => mark.kind === 'SLIDE' && mark.style === 'head')!.longJudgements);
  expect(overviewDetail(model, joints[0], chartOverviewText('zh-CN')).getRole(joints[0])).toBe('中继点（不用按）');

  const grid = overviewGrid(model);
  const { ctx, canvasContext } = recordCanvas();
  const fills = trackFills(ctx);
  drawOverview(canvasContext, model, NO_LAYERS, grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 2 });
  const lines = fills.filter(({ color }) => color === '#ffffff');
  expect(lines).toHaveLength(2);
  const field = playheadBounds(model.columns[0], 0, 0, grid);
  for (const mark of model.marks.filter(({ kind, style }) => kind === 'SLIDE' && style === 'head')) {
    const y = field.y - mark.resTick * TICK_HEIGHT;
    expect(lines.some(line => Math.abs(line.y + line.h / 2 - y) < 1 && line.x > field.x + mark.lane * LANE_WIDTH &&
      line.x + line.w < field.x + (mark.lane + mark.width) * LANE_WIDTH)).toBe(true);
  }
});
