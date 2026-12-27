import { JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind } from '@muniplay/core';
import {
  LANE_WIDTH, OVERVIEW_MARK_REACH, TICK_HEIGHT, arrowSpan, atMeasureEnd, atTick, firstIndex, isAirMark, markCenter, nominalMarkHeight, overviewFont, ribbonWidth,
  type OverviewColumn, type OverviewMark, type OverviewModel, type OverviewRibbon,
} from './chart-overview-model.js';
import {
  airLineColor, airRibbonColor, arrowContains, arrowPath, markColor, spriteSourceTop, type OverviewSprites,
} from './chart-overview-sprites.js';
import { GRADES, GRADE_LABELS, RANGE_GRADES, isAirRange, type OverviewRange } from './chart-overview-ranges.js';

export { GRADES, GRADE_LABELS, TICK_HEIGHT, overviewFont };

export const COLUMN_WIDTH = 272;
export const FIELD_LEFT = 64;
export const FIELD_WIDTH = LANE_WIDTH * 16;
export const INSET = 28;

export const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'judge', 'density'] as const;
export type Layer = typeof LAYERS[number];
export type Layers = Readonly<Record<Layer, boolean>>;

const RANGE_INK = Object.fromEntries(Object.entries(JUDGE_GRADE_COLORS).map(([grade, channels]) =>
  [grade, `rgb(${channels.map((value) => Math.round(value * 255)).join(',')})`]));
const FIELD_INK = '#1b2637';
const MEASURE_INK = '#728aa7';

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
  pixelScaleX?: number;
  pixelOffsetX?: number;
  pixelOffsetY?: number;
  queueSpriteHeights?: boolean;
  focusedMark?: OverviewMark;
  font?: string;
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

const tickY = (base: number, tick: number) => base - tick * TICK_HEIGHT;

function markWidth(mark: OverviewMark, pixelScaleX: number): number {
  if (mark.style === 'arrow') return LANE_WIDTH * (mark.arrowWidth ?? arrowSpan(mark.width));
  if (mark.style === 'checkpoint') return Math.min(3.6, mark.width * LANE_WIDTH * 0.30);
  const width = mark.width * LANE_WIDTH;
  return width - Math.min(1 / pixelScaleX, width / 4);
}

function markLayer(mark: OverviewMark): number {
  if (mark.style === 'checkpoint' || mark.kind === 'AIR_CRUSH') return 0;
  if (isAirMark(mark.kind)) return 3;
  return mark.kind === 'SLIDE' || mark.kind === 'HOLD' ? 1 : 2;
}

function snapPixel(value: number, pixelScale: number, pixelOffset: number): number {
  return (Math.round(value * pixelScale + pixelOffset) - pixelOffset) / pixelScale;
}

function markHeight(mark: OverviewMark, pixels: number, pixelScale: number, textured: boolean): number {
  return textured ? pixels / pixelScale : Math.min(mark.height, nominalMarkHeight(mark.kind, mark.style, 'flat'));
}

function markTop(center: number, height: number, pixelScale: number, pixelOffset: number, textured: boolean): number {
  const top = center - height / 2;
  return textured ? snapPixel(top, pixelScale, pixelOffset) : top;
}

function barRadius(width: number, height: number, pixelScale: number): number {
  return height * pixelScale > 1.2 ? Math.min(width * 0.2, height * 0.34) : 0;
}

function fillBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  if (!radius) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

function drawMark(ctx: CanvasRenderingContext2D, mark: OverviewMark, left: number, y: number,
  pixelScale: number, pixelScaleX: number, pixelOffsetY: number, queueSpriteHeights: boolean, sprites?: OverviewSprites): void {
  if (mark.height <= 0) return;
  const arrow = mark.style === 'arrow';
  const action = !arrow && mark.style !== 'checkpoint' && (mark.kind === 'AIR_HOLD' || mark.kind === 'AIR_SLIDE');
  const width = markWidth(mark, pixelScaleX);
  if (width <= 0) return;
  const x = left + LANE_WIDTH * markCenter(mark) - width / 2;
  const center = y - (mark.above ?? 0);
  const pixels = Math.floor(mark.height * pixelScale + 1e-8);
  const sprite = pixels >= 2 ? sprites?.get(mark) : undefined;
  const height = markHeight(mark, pixels, pixelScale, !!sprite);
  const top = markTop(center, height, pixelScale, pixelOffsetY, !!sprite);
  ctx.globalAlpha = mark.style === 'checkpoint' || mark.kind === 'AIR_CRUSH' ? 0.68 : 1;
  if (sprite && sprites && (!action || pixels >= 8)) {
    const sourceHeight = sprites.sourceHeight(sprite, pixels, queueSpriteHeights);
    ctx.drawImage(sprite.surface, 0, spriteSourceTop(sprite, sourceHeight), sprite.surface.width, sourceHeight, x, top, width, height);
  } else {
    ctx.fillStyle = markColor(mark);
    if (arrow) {
      ctx.beginPath();
      arrowPath(ctx, mark, x, top, width, height);
      ctx.fill();
      const size = Math.min(height * pixelScale, width * pixelScaleX);
      if (size >= 2) {
        ctx.globalAlpha = Math.min(0.9, 0.15 + size * 0.045);
        ctx.strokeStyle = '#ffffff';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.min(width * 0.06, height * 0.16, Math.max(1.15, 0.65 / pixelScale));
        ctx.stroke();
      }
    } else if (mark.style === 'checkpoint') {
      ctx.fillRect(x, top, width, height);
    } else {
      const edgeX = 1 / pixelScaleX;
      const edgeY = 1 / pixelScale;
      if (width > 4 * edgeX && (action ? height >= 8 * edgeY : mark.darkEdge && height > 3 * edgeY)) {
        ctx.fillStyle = action ? '#b0dcff' : '#171923';
        fillBar(ctx, x, top, width, height, barRadius(width, height, pixelScale));
        ctx.fillStyle = markColor(mark);
        fillBar(ctx, x + edgeX, top + edgeY, width - 2 * edgeX, height - 2 * edgeY,
          barRadius(width - 2 * edgeX, height - 2 * edgeY, pixelScale));
      } else {
        fillBar(ctx, x, top, width, height, barRadius(width, height, pixelScale));
      }
    }
  }
  if (mark.kind === 'FLICK' && mark.direction && height * pixelScale > 14) {
    const cx = x + width / 2;
    const dx = Math.min(height * 0.18, width * 0.16) * (mark.direction === 'L' ? -1 : 1);
    ctx.fillStyle = '#163755';
    ctx.beginPath();
    ctx.moveTo(cx - dx, top + height * 0.32);
    ctx.lineTo(cx + dx, top + height / 2);
    ctx.lineTo(cx - dx, top + height * 0.68);
    ctx.closePath();
    ctx.fill();
  }
}

const ramp = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/** How far the zoom has turned the frames into filled windows, from 0 to 1. */
function fillStrength(range: OverviewRange, view: DrawArea): number {
  return ramp((range.span * TICK_HEIGHT * (view.pixelScale ?? view.scale) - 32) / 38);
}

function drawRange(ctx: CanvasRenderingContext2D, ticks: Float64Array, start: number, kind: number,
  x: number, width: number, base: number, low: number, high: number, view: DrawArea, opacity: number, focused: boolean): void {
  const mine = kind === JudgeRangeKind.MINE;
  const count = mine ? 1 : RANGE_GRADES.length;
  const early = ticks[start];
  const late = ticks[start + count];
  if (early >= high || late <= low || late <= early || width <= 0) return;
  const pixelScale = view.pixelScale ?? view.scale;
  const offset = view.pixelOffsetY ?? 0;
  const pixelX = 1 / (view.pixelScaleX ?? pixelScale);
  const air = !focused && isAirRange(kind);
  const inset = air ? Math.min(1.5 * pixelX, width / 4) : 0;
  const border = Math.max(2 * pixelX, Math.min(4 * pixelX, width * 0.04));
  x += inset;
  width -= inset * 2;
  let side = Math.min(width / 2, border);
  if (air) {
    const airBand = Math.max(3, Math.min(8, width * view.scale * 0.1)) / view.scale;
    const zoom = ramp((view.scale - 0.75) / 0.6);
    side = Math.min(width * 0.35, border * 0.5 + (airBand - border * 0.5) * zoom);
  }
  const top = tickY(base, late);
  const bottom = tickY(base, early);
  const cap = Math.min(1 / pixelScale, (bottom - top) / 2);
  let from = bottom;
  let earlyInk = '';
  let lateInk = '';
  ctx.globalAlpha = opacity;
  for (let i = 0; i < count; i++) {
    const end = ticks[start + i + 1];
    if (end <= ticks[start + i]) continue;
    const color = RANGE_INK[mine ? 'mine' : RANGE_GRADES[i]];
    if (!earlyInk) earlyInk = color;
    lateInk = color;
    // Snap shared grade transitions so adjacent strips cover the same device rows.
    const to = end === late ? top : Math.max(top, Math.min(bottom, snapPixel(tickY(base, end), pixelScale, offset)));
    if (from <= to) continue;
    ctx.fillStyle = color;
    if (focused) ctx.fillRect(x, to, width, from - to);
    else {
      ctx.fillRect(x, to, side, from - to);
      ctx.fillRect(x + width - side, to, side, from - to);
    }
    from = to;
  }
  ctx.globalAlpha = focused ? 0.95 : opacity * (air ? 0.36 : 0.6);
  ctx.fillStyle = lateInk;
  ctx.fillRect(x, top, width, cap);
  ctx.fillStyle = earlyInk;
  ctx.fillRect(x, bottom - cap, width, cap);
}

function drawGroundFill(ctx: CanvasRenderingContext2D, range: OverviewRange, kind: number, ticks: Float64Array,
  x: number, base: number, low: number, high: number, view: DrawArea, dim: number): void {
  const mine = kind === JudgeRangeKind.MINE;
  const count = mine ? 1 : RANGE_GRADES.length;
  const start = range.row * JUDGE_RANGE_BOUNDS;
  const early = ticks[start];
  const late = ticks[start + count];
  if (early >= high || late <= low) return;
  const sy = view.pixelScale ?? view.scale;
  const sx = view.pixelScaleX ?? sy;
  const ox = view.pixelOffsetX ?? 0;
  const oy = view.pixelOffsetY ?? 0;
  const strength = fillStrength(range, view);
  for (let j = 0; j < range.fills.length; j++) {
    const fill = range.fills[j];
    if (fill.early >= high || fill.late <= low) continue;
    const left = snapPixel(x + fill.left * LANE_WIDTH, sx, ox);
    const right = snapPixel(x + fill.right * LANE_WIDTH, sx, ox);
    if (left >= right) continue;
    if (strength > 0) {
      // Keep Air bands and long notes from tinting the grade colours.
      const top = snapPixel(tickY(base, fill.late), sy, oy);
      ctx.globalAlpha = dim * 0.85 * strength;
      ctx.fillStyle = FIELD_INK;
      ctx.fillRect(left, top, right - left, snapPixel(tickY(base, fill.early), sy, oy) - top);
    }
    ctx.globalAlpha = dim * (0.12 + 0.48 * strength);
    for (let i = 0; i < count; i++) {
      const from = Math.max(fill.early, ticks[start + i]);
      const to = Math.min(fill.late, ticks[start + i + 1]);
      if (from >= to) continue;
      const y = snapPixel(tickY(base, to), sy, oy);
      const bottom = snapPixel(tickY(base, from), sy, oy);
      if (y >= bottom) continue;
      ctx.fillStyle = RANGE_INK[mine ? 'mine' : RANGE_GRADES[i]];
      ctx.fillRect(left, y, right - left, bottom - y);
    }
  }
}

function labelOverlapsMark(column: OverviewColumn, centerX: number, halfWidth: number, centerY: number,
  halfHeight: number, base: number, pixelScaleX: number): boolean {
  const margin = halfHeight + OVERVIEW_MARK_REACH;
  const marks = column.marks;
  const high = (base - centerY + margin) / TICK_HEIGHT;
  for (let i = firstIndex(marks, (base - centerY - margin) / TICK_HEIGHT, atTick); i < marks.length; i++) {
    const mark = marks[i];
    if (mark.resTick > high) break;
    if (mark.height <= 0) continue;
    const y = tickY(base, mark.resTick) - (mark.above ?? 0);
    if (Math.abs(y - centerY) < mark.height / 2 + halfHeight &&
      Math.abs(markCenter(mark) * LANE_WIDTH - centerX) < markWidth(mark, pixelScaleX) / 2 + halfWidth) return true;
  }
  return false;
}

function drawRangeLabels(ctx: CanvasRenderingContext2D, range: OverviewRange, column: OverviewColumn,
  x: number, base: number, low: number, high: number, view: DrawArea, fillAlpha: number): void {
  if (range.labels[0].early >= high || range.labels[range.labels.length - 1].late <= low) return;
  const pixelScaleX = view.pixelScaleX ?? view.pixelScale ?? view.scale;
  const halfHeight = 6 / view.scale;
  for (let i = 0; i < range.labels.length; i++) {
    const { early, late, bound, darkAt, full, value } = range.labels[i];
    if (early >= high || late <= low || (late - early) * TICK_HEIGHT < 2 * halfHeight) continue;
    let text = '';
    let bestX = 0;
    let bestY = 0;
    let bestWidth = 0;
    for (let j = 0; j < range.fills.length; j++) {
      const fill = range.fills[j];
      // A band cut short by a neighbouring note does not reach the boundary it would name.
      if (bound < fill.early || bound > fill.late) continue;
      const top = tickY(base, Math.min(late, fill.late, column.endTick));
      const bottom = tickY(base, Math.max(early, fill.early, column.startTick));
      const width = (fill.right - fill.left) * LANE_WIDTH * view.scale - 6;
      if (bottom - top < 2 * halfHeight || width <= bestWidth || width < 22) continue;
      const label = full.width <= width ? full : value.width <= width ? value : undefined;
      if (!label || (text === full.text && label === value)) continue;
      const centerX = (fill.left + fill.right) * LANE_WIDTH / 2;
      const centerY = (top + bottom) / 2;
      if (labelOverlapsMark(column, centerX, (label.width / 2 + 1) / view.scale, centerY, halfHeight, base, pixelScaleX)) continue;
      bestWidth = width;
      bestX = x + centerX;
      bestY = centerY;
      text = label.text;
    }
    if (text) {
      ctx.fillStyle = fillAlpha >= darkAt ? '#111827' : '#f7f9ff';
      ctx.fillText(text, bestX, bestY);
    }
  }
}

function drawRanges(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  x: number, base: number, low: number, high: number, view: DrawArea): void {
  const ranges = model.ranges;
  if (!ranges) return;
  const ticks = model.rangeTicks;
  const focus = view.focusedMark;
  const selected = focus && model.rowsForMark(focus);
  const selectedTick = focus?.tickIndex;
  const dim = selected ? 0.5 : 1;
  const drawFrames = (air: boolean): void => {
    for (let i = 0; i < column.ranges.length; i++) {
      const { row, lane, width, gap } = column.ranges[i];
      const kind = ranges.kind[row];
      if (isAirRange(kind) !== air) continue;
      if (selected && ranges.tickIndex[row] === selectedTick && width === ranges.width[row]) continue;
      const opacity = air ? 0.86 * ramp((gap * view.scale - 4) / 7) : 0.6 + 0.3 * ramp((gap * view.scale - 10) / 18);
      if (opacity <= 0) continue;
      drawRange(ctx, ticks, row * JUDGE_RANGE_BOUNDS, kind,
        x + lane * LANE_WIDTH, width * LANE_WIDTH, base, low, high, view, opacity * dim, false);
    }
  };
  if (selected) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, tickY(base, high), FIELD_WIDTH, (high - low) * TICK_HEIGHT);
    for (let i = 0; i < selected.length; i++) {
      const row = selected[i];
      const start = row * JUDGE_RANGE_BOUNDS;
      const end = start + (ranges.kind[row] === JudgeRangeKind.MINE ? 1 : JUDGE_RANGE_BOUNDS - 1);
      ctx.rect(x + ranges.lane[row] * LANE_WIDTH, tickY(base, ticks[end]), ranges.width[row] * LANE_WIDTH,
        (ticks[end] - ticks[start]) * TICK_HEIGHT);
    }
    ctx.clip('evenodd');
  }
  drawFrames(true);
  for (let i = 0; i < column.ranges.length; i++) {
    const range = column.ranges[i];
    if (range.fills.length && (!selected || ranges.tickIndex[range.row] !== selectedTick)) {
      drawGroundFill(ctx, range, ranges.kind[range.row], ticks, x, base, low, high, view, dim);
    }
  }
  ctx.globalAlpha = dim;
  ctx.textAlign = 'center';
  for (let i = 0; i < column.ranges.length; i++) {
    const range = column.ranges[i];
    if (view.scale >= range.labelScale && (!selected || ranges.tickIndex[range.row] !== selectedTick)) {
      const strength = fillStrength(range, view);
      if (strength >= 0.5) drawRangeLabels(ctx, range, column, x, base, low, high, view, dim * (0.12 + 0.48 * strength));
    }
  }
  if (selected) ctx.restore();
  drawFrames(false);
  if (selected) {
    for (let i = 0; i < selected.length; i++) {
      const row = selected[i];
      drawRange(ctx, ticks, row * JUDGE_RANGE_BOUNDS, ranges.kind[row],
        x + ranges.lane[row] * LANE_WIDTH, ranges.width[row] * LANE_WIDTH, base, low, high, view, 0.75, true);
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
  const air = kind === 'AIR_SLIDE' || kind === 'AIR_HOLD';
  const color = air ? airRibbonColor(ribbon.color) : kind === 'SLIDE' ? '#409dae' : '#ca834b';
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
    ctx.globalAlpha = air ? 0.26 : 0.48;
    ctx.fill();
  }
  ctx.lineWidth = air ? 2.2 : Math.min(1, 0.75 / scale);
  ctx.beginPath();
  if (kind === 'SLIDE' || air) {
    ctx.globalAlpha = air ? 1 : 0.68;
    ctx.strokeStyle = air ? airLineColor(ribbon.color) : '#a5dbe5';
    ribbonSide(ctx, ribbon, from, to, 0, x, base, true);
  } else {
    ctx.globalAlpha = 0.34;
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
  const pixelScaleX = view.pixelScaleX ?? pixelScale;
  const pixelOffsetY = view.pixelOffsetY ?? 0;
  const queueSpriteHeights = view.queueSpriteHeights ?? false;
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
          ctx.fillRect(x + Math.min(lane * LANE_WIDTH, FIELD_WIDTH - 0.65), top, 0.65, height);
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
      if (layers.judge) drawRanges(ctx, model, column, x, tickBase, Math.max(startTick, low), Math.min(endTick, high), view);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top - OVERVIEW_MARK_REACH, FIELD_WIDTH, height + 2 * OVERVIEW_MARK_REACH);
      ctx.clip();
      const firstMark = firstIndex(column.marks, low, atTick);
      for (let pass = 0; pass < 4; pass++) {
        for (let j = firstMark; j < column.marks.length; j++) {
          const mark = column.marks[j];
          if (mark.resTick > high) break;
          if (markLayer(mark) === pass) {
            drawMark(ctx, mark, x, tickY(tickBase, mark.resTick), pixelScale, pixelScaleX, pixelOffsetY, queueSpriteHeights, sprites);
          }
        }
      }
      ctx.restore();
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

export function hitOverview(model: OverviewModel, x: number, y: number, grid: OverviewGrid, scale: number,
  pixelScale = scale, pixelScaleX = pixelScale, pixelOffsetY = 0, sprites?: OverviewSprites, touch = false): {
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
  if (lane < 0 || lane >= 16) return null;
  const slop = touch ? Math.min(8, 3 / scale) : 0;
  const base = baseOf(row, grid) + column.startTick * TICK_HEIGHT;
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
    const pixels = Math.floor(mark.height * pixelScale + 1e-8);
    const sprite = pixels >= 2 ? sprites?.get(mark) : undefined;
    const height = markHeight(mark, pixels, pixelScale, !!sprite);
    const top = markTop(tickY(base, mark.resTick) - (mark.above ?? 0), height, pixelScale, pixelOffsetY, !!sprite);
    const dy = y - top - height / 2;
    const delta = Math.abs(dy);
    const width = markWidth(mark, pixelScaleX);
    if (width <= 0) continue;
    const dx = (lane - markCenter(mark)) * LANE_WIDTH;
    const arrow = mark.style === 'arrow';
    const touchWidth = arrow || mark.style === 'checkpoint' ? width : mark.width * LANE_WIDTH;
    if (Math.abs(dx) > (touch ? touchWidth : width) / 2 || delta > height / 2 + slop) continue;
    const radius = !sprite && !arrow && mark.style !== 'checkpoint' ? barRadius(width, height, pixelScale) : 0;
    const cornerX = Math.max(0, Math.abs(dx) - width / 2 + radius);
    const cornerY = Math.max(0, delta - height / 2 + radius);
    const ink = arrow
      ? arrowContains(mark, 0.5 + dx / width, dy, height)
      : cornerX * cornerX + cornerY * cornerY <= radius * radius;
    if (!ink && (arrow || !touch)) continue;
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
