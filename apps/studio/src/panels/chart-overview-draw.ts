import { JUDGE_RANGE_BOUNDS, JUDGE_RANGE_COLORS, formatNoteFraction } from '@muniplay/core';
import { atMeasureEnd, atTick, firstIndex, type MarkKind, type OverviewColumn, type OverviewMark, type OverviewModel } from './chart-overview-model.js';

export const COLUMN_WIDTH = 272;
export const FIELD_LEFT = 64;
export const FIELD_WIDTH = 144;
export const LANE_WIDTH = FIELD_WIDTH / 16;
export const TICK_HEIGHT = 1.5;
export const INSET = 28;

export const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'judge', 'density'] as const;
export type Layer = typeof LAYERS[number];
export type Layers = Readonly<Record<Layer, boolean>>;

export const NOTE_COLORS: Record<MarkKind, string> = {
  TAP: '#ff6273', EXTAP: '#ffe477', FLICK: '#92d8ff', HOLD: '#ffc46a', SLIDE: '#45e2ff',
  AIR: '#a4f786', AIR_HOLD: '#67e7a2', AIR_SLIDE: '#c39cff', AIR_CRUSH: '#f196f1', MINE: '#ff864c',
};

export const GRADES = ['miss', 'attack', 'justice', 'critical', 'heaven'] as const;
export const GRADE_LABELS = ['MISS', 'ATTACK', 'JUSTICE', 'JC', 'JHV'] as const;
export const GRADE_COLORS = Object.fromEntries(GRADES.map((grade) => [
  grade, `rgb(${JUDGE_RANGE_COLORS[grade].map((channel) => Math.round(channel * 255)).join(',')})`,
])) as Record<typeof GRADES[number], string>;

const RANGE_GRADES = [...GRADES, 'critical', 'justice', 'attack', 'miss'] as const;

export interface OverviewGrid {
  readonly columnsPerRow: number;
  readonly rows: number;
  readonly rowHeight: number;
  readonly width: number;
  readonly height: number;
}

const leftOf = (column: number, grid: OverviewGrid) => INSET + (column % grid.columnsPerRow) * COLUMN_WIDTH + FIELD_LEFT;
const baseOf = (row: number, grid: OverviewGrid) => (row + 1) * grid.rowHeight - INSET;

interface DrawArea {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly scale: number;
}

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

const isDown = (direction: OverviewMark['direction']) => direction === 'ADW' || direction === 'ADL' || direction === 'ADR';
const slope = (direction: OverviewMark['direction']) =>
  direction === 'AUL' || direction === 'ADL' ? -1 : direction === 'AUR' || direction === 'ADR' ? 1 : 0;

function drawMark(ctx: CanvasRenderingContext2D, mark: OverviewMark, left: number, y: number): void {
  const x = left + LANE_WIDTH * mark.lane;
  const width = LANE_WIDTH * mark.width;
  ctx.fillStyle = NOTE_COLORS[mark.kind];
  if (mark.style === 'arrow') {
    const center = x + width / 2;
    const side = slope(mark.direction);
    const sign = isDown(mark.direction) ? 1 : -1;
    const size = Math.min(width / 2, 9);
    const tip = center + size * 0.8 * side;
    if (sign > 0) ctx.fillStyle = '#ff9acd';
    ctx.beginPath();
    ctx.moveTo(center - size, y + sign * 4);
    ctx.lineTo(tip, y + sign * 14);
    ctx.lineTo(center + size, y + sign * 4);
    ctx.lineTo(center, y + sign * 7);
    ctx.closePath();
    ctx.fill();
    return;
  }
  const h = mark.style === 'checkpoint' ? 1.4 : mark.style === 'tail' ? 3 : 4.6;
  ctx.fillRect(x + 0.5, y - h / 2, Math.max(1, width - 1), h);
  if (mark.style === 'head') {
    ctx.fillStyle = '#ffffff86';
    ctx.fillRect(x + 0.5, y - h / 2, Math.max(1, width - 1), 0.8);
  }
  if (mark.kind === 'MINE' || mark.kind === 'FLICK') {
    const center = x + width / 2;
    const sign = mark.direction === 'L' ? -1 : 1;
    ctx.fillStyle = '#151926';
    ctx.beginPath();
    if (mark.kind === 'MINE') {
      ctx.moveTo(center - 3, y);
      ctx.lineTo(center, y - 3);
      ctx.lineTo(center + 3, y);
      ctx.lineTo(center, y + 3);
    } else {
      ctx.moveTo(center - 2 * sign, y - 2);
      ctx.lineTo(center + 2 * sign, y);
      ctx.lineTo(center - 2 * sign, y + 2);
    }
    ctx.fill();
  }
}

function drawRanges(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn, x: number, base: number, low: number, high: number, scale: number): void {
  const ranges = model.ranges;
  if (!ranges) return;
  const ticks = model.rangeTicks;
  ctx.globalAlpha = 0.57;
  for (const row of column.ranges) {
    const start = row * JUDGE_RANGE_BOUNDS;
    if (ticks[start] > high || ticks[start + JUDGE_RANGE_BOUNDS - 1] < low) continue;
    const left = x + ranges.lane[row] * LANE_WIDTH;
    const width = ranges.width[row] * LANE_WIDTH;
    for (let i = 0; i < JUDGE_RANGE_BOUNDS - 1; i++) {
      const bottom = Math.max(column.startTick, ticks[start + i]);
      const top = Math.min(column.endTick, ticks[start + i + 1]);
      if (top <= bottom) continue;
      ctx.fillStyle = GRADE_COLORS[RANGE_GRADES[i]];
      const y = base - (top - column.startTick) * TICK_HEIGHT;
      const h = (top - bottom) * TICK_HEIGHT;
      ctx.fillRect(left, y, width, h);
      ctx.globalAlpha = 0.98;
      ctx.fillRect(left, y, Math.min(width, 1.7 / scale), h);
      ctx.globalAlpha = 0.57;
    }
  }
  ctx.globalAlpha = 1;
}

export function drawOverview(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers, grid: OverviewGrid, view: DrawArea): void {
  const { layout, columns, chart } = model;
  const first = Math.max(0, Math.floor((view.left - INSET) / COLUMN_WIDTH));
  const end = Math.min(grid.columnsPerRow, Math.ceil((view.right - INSET) / COLUMN_WIDTH));
  const textHeight = 12 / view.scale;
  ctx.font = `${11 / view.scale}px ui-monospace, monospace`;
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
      const margin = Math.max(16, textHeight);
      if (top - margin > view.bottom || base + margin < view.top) continue;
      const x = leftOf(i, grid);
      const y = (tick: number) => base - (tick - startTick) * TICK_HEIGHT;
      const low = startTick + (base - view.bottom - margin) / TICK_HEIGHT;
      const high = startTick + (base - view.top + margin) / TICK_HEIGHT;

      ctx.fillStyle = '#171f31';
      ctx.fillRect(x, top, FIELD_WIDTH, height);
      if (layers.lanes) {
        for (let lane = 0; lane <= 16; lane++) {
          ctx.fillStyle = lane % 4 === 0 ? '#344660' : '#222e43';
          ctx.fillRect(x + lane * LANE_WIDTH, top, 0.65, height);
        }
      }

      const startBar = Math.max(column.firstMeasure, firstIndex(layout.measures, low, atMeasureEnd));
      for (let j = startBar; j < column.endMeasure; j++) {
        const bar = layout.measures[j];
        if (bar.startTick > high) break;
        const bottom = y(bar.startTick);
        ctx.fillStyle = '#57718e';
        ctx.fillRect(x, bottom - 0.5, FIELD_WIDTH, 1);
        if (layers.lanes) {
          const beat = chart.header.resolution / bar.denominator;
          if (beat * TICK_HEIGHT * view.scale >= 5) {
            ctx.fillStyle = '#2c3d56';
            for (let tick = bar.startTick + beat; tick < bar.endTick; tick += beat) {
              ctx.fillRect(x, y(tick), FIELD_WIDTH, 0.65);
            }
          }
        }
        if (layers.measures && view.scale >= 0.29) {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#cadaee';
          ctx.fillText(String(bar.number), x - 9, bottom - 7 / view.scale, 31);
        }
        if (layers.density) {
          const length = Math.min(1, bar.count / 64) * (bottom - y(bar.endTick));
          ctx.fillStyle = bar.count >= 48 ? '#fc9f76' : '#66bacb';
          ctx.fillRect(x - 3.5, bottom - length, 2, length);
          if (view.scale >= 0.45) {
            ctx.textAlign = 'right';
            ctx.fillText(String(bar.count), x - 33, bottom - 7 / view.scale, 29);
          }
        }
      }
      ctx.fillStyle = '#57718e';
      ctx.fillRect(x, top, FIELD_WIDTH, 1);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, FIELD_WIDTH, height);
      ctx.clip();
      for (const ribbon of column.ribbons) {
        const { points } = ribbon;
        const lowTick = Math.max(startTick, low);
        const highTick = Math.min(endTick, high);
        if (points[0].resTick > highTick || points[points.length - 1].resTick < lowTick) continue;
        const from = Math.max(0, firstIndex(points, lowTick, atTick) - 1);
        const to = Math.min(points.length - 1, firstIndex(points, highTick, atTick));
        if (to <= from) continue;
        ctx.fillStyle = NOTE_COLORS[ribbon.kind];
        ctx.globalAlpha = layers.judge ? 0.25 : 0.68;
        ctx.beginPath();
        ctx.moveTo(x + points[from].lane * LANE_WIDTH, y(points[from].resTick));
        for (let j = from + 1; j <= to; j++) {
          const point = points[j];
          ctx.lineTo(x + point.lane * LANE_WIDTH, y(point.resTick));
        }
        for (let j = to; j >= from; j--) {
          const point = points[j];
          ctx.lineTo(x + (point.lane + point.width) * LANE_WIDTH, y(point.resTick));
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      if (layers.judge) drawRanges(ctx, model, column, x, base, low, high, view.scale);
      const firstMark = firstIndex(column.marks, low, atTick);
      for (let pass = 0; pass < 2; pass++) {
        for (let j = firstMark; j < column.marks.length; j++) {
          const mark = column.marks[j];
          if (mark.resTick > high) break;
          if ((pass === 1) === (mark.style === 'arrow')) drawMark(ctx, mark, x, y(mark.resTick));
        }
      }

      if (layers.rhythm && view.scale >= 0.32) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#b1c8e6';
        let lastY = Infinity;
        for (let j = firstIndex(layout.moments, startTick, atTick); j < layout.moments.length; j++) {
          const moment = layout.moments[j];
          if (moment.resTick >= endTick || moment.resTick > high) break;
          const sy = y(moment.resTick);
          if (!moment.next || lastY - sy < textHeight) continue;
          lastY = sy;
          if (moment.resTick >= low) {
            ctx.fillRect(x + FIELD_WIDTH + 2, sy, 3, 0.7);
            ctx.fillText(formatNoteFraction(moment.next), x + FIELD_WIDTH + 8, sy, 56);
          }
        }
      }

      if (layers.tempo) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffcc8a';
        for (const index of column.soflan) {
          const interval = layout.soflan[index];
          if (interval.startTick > high || interval.endTick < low) continue;
          const sy = y(Math.min(endTick, interval.endTick));
          ctx.fillRect(x - 6 - Math.abs(interval.timelineId % 3) * 2, sy, 1.5, y(Math.max(startTick, interval.startTick)) - sy);
        }
      if (view.scale >= 0.32) {
          let lastY = Infinity;
          let bpmIndex = firstIndex(layout.bpms, startTick, atTick);
          let speedIndex = 0;
          let measureIndex = column.firstMeasure;
          while (measureIndex < column.endMeasure || bpmIndex < layout.bpms.length || speedIndex < column.soflan.length) {
            const bpm = layout.bpms[bpmIndex];
            const speed = layout.soflan[column.soflan[speedIndex]];
            const bar = layout.measures[measureIndex];
            const bpmTick = bpm?.resTick ?? Infinity;
            const speedTick = speed ? Math.max(startTick, speed.startTick) : Infinity;
            const meterTick = measureIndex < column.endMeasure ? bar.startTick : Infinity;
            const tick = Math.min(bpmTick, speedTick, meterTick);
            if (tick >= endTick || tick > high) break;
            let label = '';
            if (bpmTick === tick) {
              label = `♩ ${+bpm.bpm.toFixed(2)}`;
              bpmIndex++;
            }
            if (meterTick === tick) {
              const prev = layout.measures[measureIndex - 1];
              if (!prev || prev.numerator !== bar.numerator || prev.denominator !== bar.denominator) {
                label += `${label ? ' · ' : ''}${bar.numerator}/${bar.denominator}`;
              }
              measureIndex++;
            }
            if (speedTick === tick) {
              label += `${label ? ' · ' : ''}×${+speed.speedRate.toFixed(3)}`;
              speedIndex++;
            }
            const sy = y(tick) + 7 / view.scale;
            if (!label || lastY - sy < textHeight) continue;
            lastY = sy;
            if (tick >= low) ctx.fillText(label, x - 9, sy, 56);
          }
        }
      }
    }
  }
}

export function hitOverview(model: OverviewModel, x: number, y: number, grid: OverviewGrid, scale: number): {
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
  const slop = Math.min(9, Math.max(3, 6 / scale));
  let best: OverviewMark | undefined;
  let distance = Infinity;
  const low = resTick - (slop + 14) / TICK_HEIGHT;
  const high = resTick + (slop + 14) / TICK_HEIGHT;
  for (let i = firstIndex(column.marks, low, atTick); i < column.marks.length; i++) {
    const mark = column.marks[i];
    if (mark.resTick > high) break;
    const arrow = mark.style === 'arrow';
    const offset = arrow ? (isDown(mark.direction) ? -9 : 9) : 0;
    const delta = Math.abs((resTick - mark.resTick) * TICK_HEIGHT - offset);
    if (delta > slop || delta >= distance || lane < mark.lane || lane > mark.lane + mark.width) continue;
    best = mark;
    distance = delta;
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
    if (lane >= start && lane <= start + width) {
      return { resTick, mark: { resTick, lane: start, width, kind: ribbon.kind, style: 'checkpoint', tickIndex: -1 } };
    }
  }
  return { resTick };
}

export function playheadBounds(column: ChartColumnAtTick, index: number, tick: number, grid: OverviewGrid) {
  const base = baseOf(Math.floor(index / grid.columnsPerRow), grid);
  return { x: leftOf(index, grid), y: base - (tick - column.startTick) * TICK_HEIGHT, width: FIELD_WIDTH };
}

interface ChartColumnAtTick {
  readonly startTick: number;
}
