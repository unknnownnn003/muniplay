import { JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind } from '@muniplay/core';
import {
  AIR_ARROW_HEIGHT, LANE_WIDTH, OVERVIEW_MARK_REACH, TICK_HEIGHT, arrowSpan, atMeasureEnd, atTick, firstIndex, isAirMark, ribbonWidth,
  type OverviewColumn, type OverviewMark, type OverviewModel, type OverviewRibbon,
} from './chart-overview-model.js';
import { NOTE_COLORS, arrowContains, crushColor, markColor, type OverviewSprites } from './chart-overview-sprites.js';

export { TICK_HEIGHT };

export const COLUMN_WIDTH = 272;
export const FIELD_LEFT = 64;
export const FIELD_WIDTH = LANE_WIDTH * 16;
export const INSET = 28;

export const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'judge', 'density'] as const;
export type Layer = typeof LAYERS[number];
export type Layers = Readonly<Record<Layer, boolean>>;

export const GRADES = ['miss', 'attack', 'justice', 'critical', 'heaven'] as const;
export const GRADE_LABELS = ['MISS', 'ATTACK', 'JUSTICE', 'JC', 'JHV'] as const;

const RANGE_GRADES = [...GRADES, 'critical', 'justice', 'attack', 'miss'] as const;
const RANGE_INK = Object.fromEntries(Object.entries(JUDGE_GRADE_COLORS).map(([grade, channels]) =>
  [grade, `rgb(${channels.map((value) => Math.round(value * 255)).join(',')})`]));
const FIELD_INK = '#1b2637';
const MEASURE_INK = '#728aa7';
const RANGE_OUTLINE = '#0b101a';
const RANGE_OPACITY = 0.95;
const MIN_BAND_PIXELS = 1.5;

export function gradeInk(grade: keyof typeof JUDGE_GRADE_COLORS): string {
  return RANGE_INK[grade];
}

export interface OverviewGrid {
  readonly columnsPerRow: number;
  readonly rows: number;
  readonly rowHeight: number;
  readonly width: number;
  readonly height: number;
}

const leftOf = (column: number, grid: OverviewGrid) => INSET + (column % grid.columnsPerRow) * COLUMN_WIDTH + FIELD_LEFT;
const baseOf = (row: number, grid: OverviewGrid) => (row + 1) * grid.rowHeight - INSET;

export interface DrawArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  scale: number;
  pixelScale?: number;
  font?: string;
}

export const overviewFont = (scale: number) => `${11 / scale}px ui-monospace, monospace`;

export function overviewGrid(model: OverviewModel, aspect?: number, headerHeight = 0): OverviewGrid {
  let longest = 0;
  for (const column of model.columns) longest = Math.max(longest, column.endTick - column.startTick);
  const rowHeight = longest * TICK_HEIGHT + INSET * 2;
  const count = model.columns.length;
  let best: OverviewGrid = { columnsPerRow: count, rows: 1, rowHeight, width: count * COLUMN_WIDTH + INSET * 2, height: rowHeight };
  if (aspect === undefined) return best;
  let error = Math.abs(Math.log(best.width / (best.height + headerHeight) / aspect));
  for (let columnsPerRow = count - 1; columnsPerRow >= 1; columnsPerRow--) {
    const rows = Math.ceil(count / columnsPerRow);
    const width = columnsPerRow * COLUMN_WIDTH + INSET * 2;
    const height = rows * rowHeight;
    const distance = Math.abs(Math.log(width / (height + headerHeight) / aspect));
    if (distance >= error) continue;
    error = distance;
    best = { columnsPerRow, rows, rowHeight, width, height };
  }
  return best;
}

const tickY = (base: number, tick: number) => base - tick * TICK_HEIGHT;

function markSpan(mark: OverviewMark): number {
  if (mark.style === 'arrow') return arrowSpan(mark.width) * mark.height / AIR_ARROW_HEIGHT;
  if (mark.style === 'checkpoint') return Math.min(3.6 / LANE_WIDTH, mark.width * 0.30);
  return mark.width;
}

function markLayer(mark: OverviewMark): number {
  if (mark.style === 'checkpoint' || mark.kind === 'AIR_CRUSH') return 0;
  return isAirMark(mark.kind) ? 2 : 1;
}

function drawMark(ctx: CanvasRenderingContext2D, mark: OverviewMark, left: number, y: number, pixelScale: number, sprites?: OverviewSprites): void {
  const height = mark.height;
  if (height <= 0) return;
  const span = markSpan(mark);
  const width = LANE_WIDTH * span;
  const x = left + LANE_WIDTH * (mark.lane + (mark.width - span) / 2);
  const center = y - (mark.above ?? 0);
  const top = center - height / 2;
  if (mark.style === 'checkpoint') {
    ctx.globalAlpha = 0.64;
    ctx.fillStyle = markColor(mark);
    ctx.fillRect(x, top, width, height);
    return;
  }
  const opacity = mark.style === 'arrow' ? 0.92 : mark.kind === 'AIR_CRUSH' ? 0.64 : 1;
  const pixels = height * pixelScale;
  const texture = pixels > 1.2 ? sprites?.get(mark) : null;
  const mix = texture ? Math.min(1, pixels - 1.2) : 0;
  if (mix < 1) {
    ctx.fillStyle = markColor(mark);
    ctx.globalAlpha = opacity * (1 - mix);
    ctx.fillRect(x, top, width, height);
  }
  if (texture) {
    ctx.globalAlpha = opacity * mix;
    ctx.drawImage(texture, x, top, width, height);
  }
}

function drawBands(ctx: CanvasRenderingContext2D, ticks: Float64Array, start: number, mine: boolean, outlined: boolean,
  center: number, width: number, base: number, low: number, high: number, pixel: number): void {
  const count = mine ? 1 : RANGE_GRADES.length;
  const tickPerPixel = pixel / TICK_HEIGHT;
  const gap = 0.5 * tickPerPixel;
  const endGap = (outlined ? 1.5 : 1) * tickPerPixel;
  for (let i = 0; i < count; i++) {
    const from = Math.max(low + endGap, ticks[start + i] + gap);
    const to = Math.min(high - endGap, ticks[start + i + 1] - gap);
    const height = (to - from) * TICK_HEIGHT;
    if (height < MIN_BAND_PIXELS * pixel) continue;
    const grade = mine ? 'mine' : RANGE_GRADES[i];
    const bandWidth = outlined && grade === 'miss' ? width * 0.5 : width;
    const x = center - bandWidth / 2;
    const y = tickY(base, to);
    if (outlined) {
      ctx.globalAlpha = 1;
      ctx.strokeRect(x, y, bandWidth, height);
    }
    ctx.fillStyle = RANGE_INK[grade];
    ctx.globalAlpha = RANGE_OPACITY;
    ctx.fillRect(x, y, bandWidth, height);
  }
}

function drawRanges(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  x: number, base: number, low: number, high: number, scale: number, pixelScale: number): void {
  const ranges = model.ranges;
  if (!ranges) return;
  const ticks = model.rangeTicks;
  const pixel = 1 / pixelScale;
  const airBandWidth = Math.max(2.5 / scale, 2 * pixel);
  ctx.strokeStyle = RANGE_OUTLINE;
  ctx.lineWidth = pixel;
  for (let index = 0; index < column.ranges.length; index++) {
    const row = column.ranges[index];
    const start = row * JUDGE_RANGE_BOUNDS;
    const early = model.visibleRangeStarts[row];
    const late = model.visibleRangeEnds[row];
    if (early > high || late < low || late <= early) continue;
    const kind = ranges.kind[row];
    if (kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH) {
      const width = Math.min(airBandWidth, ranges.width[row] * LANE_WIDTH);
      if (width < 2 * pixel) continue;
      const right = x + (ranges.lane[row] + ranges.width[row]) * LANE_WIDTH;
      drawBands(ctx, ticks, start, false, false, right - width / 2, width, base, early, late, pixel);
    } else {
      const note = model.chart.judgeTicks[ranges.tickIndex[row]];
      const noteWidth = note.width * LANE_WIDTH;
      const pillarWidth = Math.min(noteWidth, Math.max(4 / scale, Math.min(10 / scale, noteWidth * 0.3)));
      const center = x + (note.lane + note.width / 2) * LANE_WIDTH;
      drawBands(ctx, ticks, start, kind === JudgeRangeKind.MINE, true, center, pillarWidth, base, early, late, pixel);
    }
  }
  ctx.globalAlpha = 1;
}

function ribbonSide(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, from: number, to: number, fraction: number,
  x: number, base: number, move: boolean): void {
  const step = from < to ? 1 : -1;
  for (let j = from; ; j += step) {
    const point = ribbon.points[j];
    const px = x + (point.lane + point.width / 2 + ribbonWidth(ribbon.kind, point.width) * fraction) * LANE_WIDTH;
    const py = tickY(base, point.resTick);
    if (move && j === from) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
    if (j === to) break;
  }
}

function drawRibbon(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, x: number, base: number,
  low: number, high: number, scale: number, sprites?: OverviewSprites): void {
  const { points, kind } = ribbon;
  if (points[0].resTick > high || points[points.length - 1].resTick < low) return;
  const from = Math.max(0, firstIndex(points, low, atTick) - 1);
  const to = Math.min(points.length - 1, firstIndex(points, high, atTick));
  if (to <= from) return;
  const air = isAirMark(kind);
  const color = kind === 'AIR_CRUSH' ? crushColor(ribbon.color) : NOTE_COLORS[kind];
  const profile = sprites?.ribbonProfile(kind);
  ctx.fillStyle = color;
  ctx.beginPath();
  ribbonSide(ctx, ribbon, from, to, -0.5, x, base, true);
  ribbonSide(ctx, ribbon, to, from, 0.5, x, base, false);
  ctx.closePath();
  if (profile) {
    const first = points[0].resTick;
    const last = points[points.length - 1].resTick;
    ctx.save();
    ctx.clip();
    ctx.globalAlpha = 1;
    ctx.drawImage(profile, x, tickY(base, last), FIELD_WIDTH, (last - first) * TICK_HEIGHT);
    ctx.restore();
  } else {
    ctx.globalAlpha = kind === 'AIR_CRUSH' ? 0.045 : kind === 'AIR_HOLD' ? 0.12 : air ? 0.20 : 0.48;
    ctx.fill();
  }
  ctx.lineWidth = Math.min(1, 0.75 / scale);
  ctx.beginPath();
  if (kind === 'SLIDE' || kind === 'AIR_HOLD') {
    ctx.globalAlpha = kind === 'SLIDE' ? 0.83 : 0.78;
    ctx.strokeStyle = kind === 'SLIDE' ? '#a6f7ff' : '#80ed5d';
    ribbonSide(ctx, ribbon, from, to, 0, x, base, true);
  } else {
    ctx.globalAlpha = kind === 'AIR_CRUSH' ? 0.22 : 0.34;
    ctx.strokeStyle = color;
    ribbonSide(ctx, ribbon, from, to, -0.5, x, base, true);
    ribbonSide(ctx, ribbon, from, to, 0.5, x, base, true);
  }
  ctx.stroke();
}

export function drawOverview(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers, grid: OverviewGrid, view: DrawArea, sprites?: OverviewSprites): void {
  const { layout, columns, chart } = model;
  const first = Math.max(0, Math.floor((view.left - INSET) / COLUMN_WIDTH));
  const end = Math.min(grid.columnsPerRow, Math.ceil((view.right - INSET) / COLUMN_WIDTH));
  const textHeight = 12 / view.scale;
  const pixelScale = view.pixelScale ?? view.scale;
  const showMarks = !sprites?.notesPending;
  ctx.font = view.font ?? overviewFont(view.scale);
  ctx.textBaseline = 'middle';

  const firstRow = Math.max(0, Math.floor(view.top / grid.rowHeight));
  const lastRow = Math.min(grid.rows, Math.ceil(view.bottom / grid.rowHeight));
  for (let row = firstRow; row < lastRow; row++) {
    const rowStart = row * grid.columnsPerRow;
    const rowEnd = Math.min(columns.length, rowStart + end);
    const base = baseOf(row, grid);
    for (let i = rowStart + first; i < rowEnd; i++) {
      const column = columns[i];
      const { startTick, endTick } = column;
      const height = (endTick - startTick) * TICK_HEIGHT;
      const top = base - height;
      const margin = Math.max(OVERVIEW_MARK_REACH, textHeight);
      if (top - margin > view.bottom || base + margin < view.top) continue;
      const x = leftOf(i, grid);
      const tickBase = base + startTick * TICK_HEIGHT;
      const low = startTick + (base - view.bottom - margin) / TICK_HEIGHT;
      const high = startTick + (base - view.top + margin) / TICK_HEIGHT;

      ctx.fillStyle = FIELD_INK;
      ctx.fillRect(x, top, FIELD_WIDTH, height);
      if (layers.lanes) {
        for (let lane = 0; lane <= 16; lane++) {
          ctx.fillStyle = lane % 4 === 0 ? '#445a74' : '#293a50';
          ctx.fillRect(x + lane * LANE_WIDTH, top, 0.65, height);
        }
      }

      const startBar = Math.max(column.firstMeasure, firstIndex(layout.measures, low, atMeasureEnd));
      for (let j = startBar; j < column.endMeasure; j++) {
        const bar = layout.measures[j];
        if (bar.startTick > high) break;
        const bottom = tickY(tickBase, bar.startTick);
        ctx.fillStyle = MEASURE_INK;
        ctx.fillRect(x, bottom - 0.7, FIELD_WIDTH, 1.4);
        if (layers.lanes) {
          const beat = chart.header.resolution / bar.denominator;
          if (beat * TICK_HEIGHT * view.scale >= 5) {
            ctx.fillStyle = '#374b63';
            for (let tick = bar.startTick + beat; tick < bar.endTick; tick += beat) {
              ctx.fillRect(x, tickY(tickBase, tick), FIELD_WIDTH, 0.65);
            }
          }
        }
        if (layers.measures && view.scale >= 0.29) {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#cadaee';
          ctx.fillText(model.measureLabels[j], x - 9, bottom - 7 / view.scale, 31);
        }
        if (layers.density) {
          const length = Math.min(1, bar.count / 64) * (bottom - tickY(tickBase, bar.endTick));
          ctx.fillStyle = bar.count >= 48 ? '#fc9f76' : '#66bacb';
          ctx.fillRect(x - 3.5, bottom - length, 2, length);
          if (view.scale >= 0.45) {
            ctx.textAlign = 'right';
            ctx.fillText(model.densityLabels[j], x - 33, bottom - 7 / view.scale, 29);
          }
        }
      }
      ctx.fillStyle = MEASURE_INK;
      ctx.fillRect(x, top, FIELD_WIDTH, 1.4);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, FIELD_WIDTH, height);
      ctx.clip();
      for (let j = 0; j < column.ribbons.length; j++) {
        drawRibbon(ctx, column.ribbons[j], x, tickBase, Math.max(startTick, low), Math.min(endTick, high), view.scale, sprites);
      }
      if (layers.judge && showMarks) drawRanges(ctx, model, column, x, tickBase, low, high, view.scale, pixelScale);
      ctx.restore();
      if (showMarks) {
        const firstMark = firstIndex(column.marks, low, atTick);
        for (let pass = 0; pass < 3; pass++) {
          for (let j = firstMark; j < column.marks.length; j++) {
            const mark = column.marks[j];
            if (mark.resTick > high) break;
            if (markLayer(mark) === pass) drawMark(ctx, mark, x, tickY(tickBase, mark.resTick), pixelScale, sprites);
          }
        }
      }
      ctx.globalAlpha = 1;

      if (layers.rhythm && view.scale >= 0.32) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#b1c8e6';
        let lastY = Infinity;
        for (let j = firstIndex(layout.moments, startTick, atTick); j < layout.moments.length; j++) {
          const moment = layout.moments[j];
          if (moment.resTick >= endTick || moment.resTick > high) break;
          const sy = tickY(tickBase, moment.resTick);
          if (!moment.next || lastY - sy < textHeight) continue;
          lastY = sy;
          if (moment.resTick >= low) {
            ctx.fillRect(x + FIELD_WIDTH + 2, sy, 3, 0.7);
            ctx.fillText(model.rhythmLabels[j], x + FIELD_WIDTH + 8, sy, 56);
          }
        }
      }

      if (layers.tempo) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffcc8a';
        for (let j = 0; j < column.soflan.length; j++) {
          const interval = layout.soflan[column.soflan[j]];
          if (interval.startTick > high || interval.endTick < low) continue;
          const sy = tickY(tickBase, Math.min(endTick, interval.endTick));
          ctx.fillRect(x - 6 - Math.abs(interval.timelineId % 3) * 2, sy, 1.5, tickY(tickBase, Math.max(startTick, interval.startTick)) - sy);
        }
        if (view.scale >= 0.32) {
          let lastY = Infinity;
          for (let j = 0; j < column.tempoLabels.length; j++) {
            const label = column.tempoLabels[j];
            if (label.resTick > high) break;
            const sy = tickY(tickBase, label.resTick) + 7 / view.scale;
            if (lastY - sy < textHeight) continue;
            lastY = sy;
            if (label.resTick >= low) ctx.fillText(label.text, x - 9, sy, 56);
          }
        }
      }
    }
  }
}

export function hitOverview(model: OverviewModel, x: number, y: number, grid: OverviewGrid, scale: number, pixelScale = scale): {
  resTick: number;
  mark?: OverviewMark;
} | null {
  const row = Math.floor(y / grid.rowHeight);
  const slot = Math.floor((x - INSET) / COLUMN_WIDTH);
  if (row < 0 || row >= grid.rows || slot < 0 || slot >= grid.columnsPerRow) return null;
  const index = row * grid.columnsPerRow + slot;
  const column = model.columns[index];
  if (!column) return null;
  const lane = (x - leftOf(index, grid)) / LANE_WIDTH;
  const resTick = column.startTick + (baseOf(row, grid) - y) / TICK_HEIGHT;
  if (lane < 0 || lane > 16) return null;
  const slop = Math.min(8, 3 / scale);
  let best: OverviewMark | undefined;
  let distance = Infinity;
  let priority = 0;
  const margin = (slop + OVERVIEW_MARK_REACH) / TICK_HEIGHT;
  const low = resTick - margin;
  const high = resTick + margin;
  for (let i = firstIndex(column.marks, low, atTick); i < column.marks.length; i++) {
    const mark = column.marks[i];
    if (mark.resTick > high) break;
    if (mark.height <= 0) continue;
    const dy = (mark.resTick - resTick) * TICK_HEIGHT + (mark.above ?? 0);
    const delta = Math.abs(dy);
    const span = markSpan(mark);
    const across = (lane - mark.lane - (mark.width - span) / 2) / span;
    if (across < 0 || across > 1 || delta > mark.height / 2 + slop) continue;
    const arrow = mark.style === 'arrow';
    const ink = arrow && mark.height * pixelScale >= 2.2 ? arrowContains(mark, across, dy) : delta <= mark.height / 2;
    if (arrow && !ink) continue;
    const rank = ink ? 2 + markLayer(mark) : 1;
    if (rank > priority || (rank === priority && delta <= distance)) {
      best = mark;
      distance = delta;
      priority = rank;
    }
  }
  if (best) return { resTick: best.resTick, mark: best };
  if (resTick < column.startTick || resTick > column.endTick) return null;
  for (let i = column.ribbons.length - 1; i >= 0; i--) {
    const ribbon = column.ribbons[i];
    const j = firstIndex(ribbon.points, resTick, atTick);
    const a = ribbon.points[j - 1];
    const b = ribbon.points[j];
    if (!a || !b || b.resTick <= a.resTick) continue;
    const u = (resTick - a.resTick) / (b.resTick - a.resTick);
    const start = a.lane + (b.lane - a.lane) * u;
    const width = a.width + (b.width - a.width) * u;
    if (Math.abs(lane - start - width / 2) <= ribbonWidth(ribbon.kind, width) / 2) {
      return { resTick, mark: { resTick, lane: start, width, kind: ribbon.kind, style: 'checkpoint', tickIndex: -1,
        color: ribbon.color, height: 1.6 } };
    }
  }
  return { resTick };
}

export function playheadBounds(column: ChartColumnAtTick, index: number, tick: number, grid: OverviewGrid,
  out = { x: 0, y: 0, width: 0 }) {
  const base = baseOf(Math.floor(index / grid.columnsPerRow), grid);
  out.x = leftOf(index, grid);
  out.y = tickY(base + column.startTick * TICK_HEIGHT, tick);
  out.width = FIELD_WIDTH;
  return out;
}

interface ChartColumnAtTick {
  readonly startTick: number;
}
