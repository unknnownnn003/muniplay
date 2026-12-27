// @vitest-environment jsdom
import { DEFAULT_PLAY_OPTIONS, parseC2s, parseSus } from '@muniplay/core';
import type { MuniPlayer, MuniPlayerEventMap } from '@muniplay/player';
import { afterEach, expect, it, vi } from 'vitest';
import {
  COLUMN_WIDTH, FIELD_WIDTH, GRADE_COLORS, NOTE_COLORS, TICK_HEIGHT, drawOverview, hitOverview, overviewGrid, playheadBounds,
} from '../src/panels/chart-overview-draw.js';
import { fitOverviewBitmap, planOverviewPng } from '../src/panels/chart-overview-export.js';
import { OverviewModel } from '../src/panels/chart-overview-model.js';
import { ChartOverview } from '../src/panels/chart-overview.js';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

it('paints grade bands over a sustain ribbon', () => {
  const model = new OverviewModel(parseC2s('HLD\t0\t0\t0\t10\t150'), 1);
  model.ranges = {
    count: 1, kind: Uint8Array.of(0), tickIndex: Int32Array.of(0), noteId: Int32Array.of(0),
    lane: Float32Array.of(0), width: Float32Array.of(6), targetMs: Float64Array.of(0), bounds: new Float32Array(10),
  };
  model.rangeTicks = Float64Array.of(15, 20, 25, 30, 35, 40, 45, 50, 55, 60);
  model.columns[0].ranges.push(0);
  const painted: string[] = [];
  const ctx = {
    fillStyle: '',
    fillRect() { painted.push(this.fillStyle); },
    fill() { painted.push(this.fillStyle); },
    save() {}, beginPath() {}, rect() {}, clip() {}, restore() {}, moveTo() {}, lineTo() {}, closePath() {},
  } as unknown as CanvasRenderingContext2D;
  const grid = overviewGrid(model);
  drawOverview(ctx, model, { rhythm: false, measures: false, tempo: false, lanes: false, judge: true, density: false },
    grid, { left: 0, right: grid.width, top: 0, bottom: grid.height, scale: 0.45 });
  const ribbon = painted.indexOf(NOTE_COLORS.HOLD);
  expect(ribbon).toBeGreaterThanOrEqual(0);
  for (const color of [GRADE_COLORS.critical, GRADE_COLORS.justice, GRADE_COLORS.attack]) {
    expect(painted.indexOf(color)).toBeGreaterThan(ribbon);
  }
});

it('seeks from a blank chart position and detaches playback listeners and restores focus on Escape', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t0\t0\t4\t4\nTAP\t41\t0\t4\t4');
  const listeners = new Map<keyof MuniPlayerEventMap, (value: never) => void>();
  const seek = vi.fn();
  const pause = vi.fn();
  const player = {
    seek, pause, getMode: () => 'play', getChart: () => chart, getPlayOptions: () => DEFAULT_PLAY_OPTIONS,
    getAudioEngine: () => ({ getMediaMs: () => 41_000, getDurationMs: () => 84_000 }),
    on: (key: keyof MuniPlayerEventMap, handler: (value: never) => void) => {
      listeners.set(key, handler);
      return () => listeners.delete(key);
    },
  } as unknown as MuniPlayer;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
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
