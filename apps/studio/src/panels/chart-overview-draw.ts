import { JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind } from '@muniplay/core';
import {
  LANE_WIDTH, OVERVIEW_FONT_FAMILY, OVERVIEW_MARK_REACH, TICK_HEIGHT, arrowSpan, atMeasureEnd, atTick, firstIndex, isAirMark, markCenter, nominalMarkHeight, overviewFont, ribbonWidth,
  type OverviewColumn, type OverviewMark, type OverviewModel, type OverviewRibbon,
} from './chart-overview-model.js';
import {
  airLineColor, airRibbonColor, arrowContains, arrowPath, markColor, spriteSourceTop, type OverviewSprites,
} from './chart-overview-sprites.js';
import { GRADES, GRADE_LABELS, isAirRange, rangeBands, type OverviewRange } from './chart-overview-ranges.js';

export { GRADES, GRADE_LABELS, TICK_HEIGHT, overviewFont };

export const COLUMN_WIDTH = 240;
export const FIELD_LEFT = 43;
export const FIELD_WIDTH = LANE_WIDTH * 16;
export const INSET = 24;

export const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'judge', 'density'] as const;
export type Layer = typeof LAYERS[number];
export type Layers = Readonly<Record<Layer, boolean>>;

const RANGE_INK = Object.fromEntries(Object.entries(JUDGE_GRADE_COLORS).map(([grade, channels]) =>
  [grade, grade === 'heaven' ? '#c3889b' : `rgb(${channels.map((value) => Math.round(value * 255)).join(',')})`]));
// Use muted colours at high opacity to retain their hue on the blue field.
const RANGE_FILL: Record<keyof typeof JUDGE_GRADE_COLORS, string> = {
  miss: '#4c5668', attack: '#2c6345', justice: '#985020', critical: '#97711f', heaven: '#77505f', mine: '#803f48',
};
const FIELD_INK = '#1b2637';
const MEASURE_LINE = '#657b96';
const BAR_NUMBER_FONT = `700 11px ${OVERVIEW_FONT_FAMILY}`;
const LABEL_FONT = `500 10px ${OVERVIEW_FONT_FAMILY}`;
const LABEL_HEIGHT = 12;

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

export function overviewGrid(model: OverviewModel, aspect?: number,
  headerHeight: number | ((width: number) => number) = 0, balanceRows = false): OverviewGrid {
  let longest = 0;
  for (const column of model.columns) longest = Math.max(longest, column.endTick - column.startTick);
  const rowHeight = longest * TICK_HEIGHT + INSET * 2;
  const count = model.columns.length;
  let best: OverviewGrid = { columnsPerRow: count, rows: 1, rowHeight, width: count * COLUMN_WIDTH + INSET * 2, height: rowHeight };
  if (aspect === undefined) return best;
  const distance = (width: number, height: number, slots: number) => {
    const header = typeof headerHeight === 'function' ? headerHeight(width) : headerHeight;
    const empty = Math.ceil(count / slots) - count / slots;
    // A nearly empty last row is more costly than a small aspect mismatch.
    const penalty = balanceRows ? 0.18 * empty + 0.8 * Math.max(0, empty - 0.8) : 0;
    return Math.abs(Math.log(width / (height + header) / aspect)) + penalty;
  };
  let error = distance(best.width, best.height, count);
  for (let columnsPerRow = count - 1; columnsPerRow >= 1; columnsPerRow--) {
    const rows = Math.ceil(count / columnsPerRow);
    const width = columnsPerRow * COLUMN_WIDTH + INSET * 2;
    const height = rows * rowHeight;
    const score = distance(width, height, columnsPerRow);
    if (score >= error) continue;
    error = score;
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

function fillStrength(range: OverviewRange, view: DrawArea): number {
  return ramp((range.span * TICK_HEIGHT * (view.pixelScale ?? view.scale) - 32) / 38);
}

function drawRange(ctx: CanvasRenderingContext2D, ticks: Float64Array, start: number, kind: number, showHeaven: boolean,
  x: number, width: number, base: number, low: number, high: number, view: DrawArea, opacity: number, focused: boolean): void {
  const bands = rangeBands(kind, showHeaven);
  const early = ticks[start];
  const late = ticks[start + bands[bands.length - 1].to];
  if (early >= high || late <= low || late <= early || width <= 0) return;
  const pixelScale = view.pixelScale ?? view.scale;
  const offset = view.pixelOffsetY ?? 0;
  const pixelX = 1 / (view.pixelScaleX ?? pixelScale);
  const air = !focused && isAirRange(kind);
  const inset = air ? Math.min(1.5 * pixelX, width / 4) : 0;
  const border = Math.max(pixelX, Math.min(2 * pixelX, width * 0.025));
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
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i];
    const end = ticks[start + band.to];
    if (end <= ticks[start + band.from]) continue;
    const color = RANGE_INK[band.grade];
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
  ctx.globalAlpha = opacity * (air ? 0.36 : focused ? 0.84 : 0.6);
  ctx.fillStyle = lateInk;
  ctx.fillRect(x, top, width, cap);
  ctx.fillStyle = earlyInk;
  ctx.fillRect(x, bottom - cap, width, cap);
}

function drawGroundFill(ctx: CanvasRenderingContext2D, range: OverviewRange, kind: number, ticks: Float64Array, showHeaven: boolean,
  x: number, base: number, low: number, high: number, view: DrawArea, dim: number): void {
  const bands = rangeBands(kind, showHeaven);
  const start = range.row * JUDGE_RANGE_BOUNDS;
  const early = ticks[start];
  const late = ticks[start + bands[bands.length - 1].to];
  if (early >= high || late <= low) return;
  const sy = view.pixelScale ?? view.scale;
  const sx = view.pixelScaleX ?? sy;
  const ox = view.pixelOffsetX ?? 0;
  const oy = view.pixelOffsetY ?? 0;
  ctx.globalAlpha = dim * (0.42 + 0.46 * fillStrength(range, view));
  for (let j = 0; j < range.fills.length; j++) {
    const fill = range.fills[j];
    if (fill.early >= high || fill.late <= low) continue;
    const left = snapPixel(x + fill.left * LANE_WIDTH, sx, ox);
    const right = snapPixel(x + fill.right * LANE_WIDTH, sx, ox);
    if (left >= right) continue;
    for (let i = 0; i < bands.length; i++) {
      const band = bands[i];
      const from = Math.max(fill.early, ticks[start + band.from]);
      const to = Math.min(fill.late, ticks[start + band.to]);
      if (from >= to) continue;
      const y = snapPixel(tickY(base, to), sy, oy);
      const bottom = snapPixel(tickY(base, from), sy, oy);
      if (y >= bottom) continue;
      ctx.fillStyle = RANGE_FILL[band.grade];
      ctx.fillRect(left, y, right - left, bottom - y);
    }
  }
}

function labelOverlapsMark(column: OverviewColumn, centerX: number, halfWidth: number, centerTick: number,
  halfHeight: number, pixelScaleX: number): boolean {
  const margin = (halfHeight + OVERVIEW_MARK_REACH) / TICK_HEIGHT;
  const marks = column.marks;
  for (let i = firstIndex(marks, centerTick - margin, atTick); i < marks.length; i++) {
    const mark = marks[i];
    if (mark.resTick > centerTick + margin) break;
    if (mark.height <= 0) continue;
    const dy = (centerTick - mark.resTick) * TICK_HEIGHT - (mark.above ?? 0);
    if (Math.abs(dy) < mark.height / 2 + halfHeight &&
      Math.abs(markCenter(mark) * LANE_WIDTH - centerX) < markWidth(mark, pixelScaleX) / 2 + halfWidth) return true;
  }
  return false;
}

function drawRangeLabels(ctx: CanvasRenderingContext2D, range: OverviewRange, columns: readonly OverviewColumn[],
  column: OverviewColumn, x: number, base: number, low: number, high: number, view: DrawArea): void {
  const pixelScaleX = view.pixelScaleX ?? view.pixelScale ?? view.scale;
  const halfHeight = 6 / view.scale;
  const minSpan = 2 * halfHeight / TICK_HEIGHT;
  let placed = 0;
  for (let i = 0; i < range.labels.length; i++) {
    const { early, late, name } = range.labels[i];
    if ((placed & name.bit) || late - early < minSpan) continue;
    const halfWidth = (name.width / 2 + 1) / view.scale;
    let bestColumn = -1;
    let bestX = 0;
    let bestTick = 0;
    let bestWidth = 0;
    for (let j = 0; j < range.fills.length; j++) {
      const fill = range.fills[j];
      const start = Math.max(early, fill.early);
      const end = Math.min(late, fill.late);
      const width = (fill.right - fill.left) * LANE_WIDTH * view.scale - 6;
      if (end - start < minSpan || width < name.width || width <= bestWidth) continue;
      const centerX = (fill.left + fill.right) * LANE_WIDTH / 2;
      // Check later columns first, so a split band still gets only one label.
      for (let k = range.endColumn - 1; k >= range.firstColumn; k--) {
        const candidate = columns[k];
        const from = Math.max(start, candidate.startTick);
        const to = Math.min(end, candidate.endTick);
        if (to - from < minSpan) continue;
        const centerTick = (to + from) / 2;
        if (labelOverlapsMark(candidate, centerX, halfWidth, centerTick, halfHeight, pixelScaleX)) continue;
        bestColumn = k;
        bestWidth = width;
        bestX = centerX;
        bestTick = centerTick;
        break;
      }
    }
    if (bestColumn >= 0) {
      placed |= name.bit;
      if (columns[bestColumn] === column && low <= bestTick && bestTick < high) {
        ctx.fillText(name.text, x + bestX, tickY(base, bestTick));
      }
    }
  }
}

function drawRangeFrames(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  x: number, base: number, low: number, high: number, view: DrawArea, air: boolean, dim: number): void {
  const ranges = model.ranges!;
  const selectedTick = view.focusedMark?.tickIndex;
  for (let i = 0; i < column.ranges.length; i++) {
    const { row, lane, width, gap, span } = column.ranges[i];
    const kind = ranges.kind[row];
    if (isAirRange(kind) !== air) continue;
    if (ranges.tickIndex[row] === selectedTick && width === ranges.width[row]) continue;
    const opacity = air ? 0.68 * ramp((gap * view.scale - 4) / 7)
      : ramp((span * TICK_HEIGHT * view.scale - 10) / 24) * (0.12 + 0.23 * ramp((gap * view.scale - 10) / 18));
    if (opacity <= 0) continue;
    drawRange(ctx, model.rangeTicks, row * JUDGE_RANGE_BOUNDS, kind, model.showHeaven,
      x + lane * LANE_WIDTH, width * LANE_WIDTH, base, low, high, view, opacity * dim, false);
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
  const dim = selected ? 0.72 : 1;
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
  drawRangeFrames(ctx, model, column, x, base, low, high, view, true, dim);
  for (let i = 0; i < column.ranges.length; i++) {
    const range = column.ranges[i];
    if (range.fills.length && (!selected || ranges.tickIndex[range.row] !== selectedTick)) {
      drawGroundFill(ctx, range, ranges.kind[range.row], ticks, model.showHeaven, x, base, low, high, view, dim);
    }
  }
  drawRangeFrames(ctx, model, column, x, base, low, high, view, false, dim);
  ctx.globalAlpha = dim;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ded9d0';
  for (let i = 0; i < column.ranges.length; i++) {
    const range = column.ranges[i];
    const start = range.row * JUDGE_RANGE_BOUNDS;
    // A name in every small box is noise, so wait until the windows are the main subject.
    if (view.scale >= range.labelScale && fillStrength(range, view) > 0.95 && ticks[start] < high && ticks[start + JUDGE_RANGE_BOUNDS - 1] > low &&
      (!selected || ranges.tickIndex[range.row] !== selectedTick)) {
      drawRangeLabels(ctx, range, model.columns, column, x, base, low, high, view);
    }
  }
  if (selected) ctx.restore();
  if (selected) {
    for (let i = 0; i < selected.length; i++) {
      const row = selected[i];
      drawRange(ctx, ticks, row * JUDGE_RANGE_BOUNDS, ranges.kind[row], model.showHeaven,
        x + ranges.lane[row] * LANE_WIDTH, ranges.width[row] * LANE_WIDTH, base, low, high, view, 0.46, true);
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

function drawRhythm(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  right: number, base: number, low: number, high: number, scale: number): void {
  const gutter = (COLUMN_WIDTH - FIELD_LEFT - FIELD_WIDTH) * scale;
  if (gutter < 4) return;
  const fieldEdge = right * scale;
  const labelX = fieldEdge + 5;
  const labelWidth = gutter - 6;
  const { moments } = model.layout;
  const labels = model.rhythmLabels;
  ctx.textAlign = 'left';
  ctx.font = LABEL_FONT;
  for (let i = firstIndex(moments, Math.max(low, column.startTick), atTick); i < moments.length; i++) {
    const tick = moments[i].resTick;
    if (tick >= column.endTick || tick > high) break;
    const label = labels[i];
    const changed = label.text !== '' && label.text !== labels[i - 1]?.text;
    const y = tickY(base, tick) * scale;
    ctx.fillStyle = changed ? '#a4b1c6' : '#6d7c94';
    ctx.fillRect(fieldEdge + 1, y - 0.5, Math.min(gutter - 2, changed ? 3 : 2), 1);
    if (!label.text || INSET * scale < LABEL_HEIGHT / 2 || labelWidth < label.minWidth) continue;
    const previous = moments[changed ? label.previousChange : i - 1]?.resTick ?? -Infinity;
    if (previous >= column.startTick && (tick - previous) * TICK_HEIGHT * scale < LABEL_HEIGHT) continue;
    const nextChange = moments[label.nextChange]?.resTick ?? Infinity;
    if (!changed && nextChange < column.endTick && (nextChange - tick) * TICK_HEIGHT * scale < LABEL_HEIGHT) continue;
    ctx.fillStyle = changed ? '#eef2f9' : '#6d7c94';
    ctx.fillText(label.text, labelX, y, labelWidth);
  }
}

function drawLeftLabels(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn, layers: Layers,
  x: number, base: number, startBar: number, low: number, high: number, scale: number): void {
  const edge = x * scale;
  const gutter = FIELD_LEFT * scale;
  const right = edge - 3.5;
  const showDensity = layers.density && gutter >= 60;
  const labelWidth = gutter - (showDensity ? 26 : 4.5);
  if (labelWidth < 5.5 || INSET * scale < LABEL_HEIGHT / 2) return;
  const bars = model.layout.measures;
  ctx.textAlign = 'right';
  if (layers.measures) {
    ctx.font = BAR_NUMBER_FONT;
    ctx.fillStyle = '#eef2f9';
    for (let j = startBar; j < column.endMeasure; j++) {
      const { startTick } = bars[j];
      if (startTick > high) break;
      const text = model.measureLabels[j];
      if (startTick < low || text.length * 5.5 > labelWidth ||
        (j > column.firstMeasure && (startTick - bars[j - 1].startTick) * TICK_HEIGHT * scale < LABEL_HEIGHT)) continue;
      ctx.fillText(text, right, tickY(base, startTick) * scale, labelWidth);
    }
  }
  ctx.font = LABEL_FONT;
  ctx.fillStyle = '#a4b1c6';
  if (showDensity) {
    for (let j = startBar; j < column.endMeasure; j++) {
      const { startTick } = bars[j];
      if (startTick > high) break;
      if (startTick < low ||
        (j > column.firstMeasure && (startTick - bars[j - 1].startTick) * TICK_HEIGHT * scale < LABEL_HEIGHT)) continue;
      ctx.fillText(model.densityLabels[j], edge - gutter + 21, tickY(base, startTick) * scale, 20);
    }
  }
  if (layers.tempo) {
    let lastY = Infinity;
    for (let j = 0; j < column.tempoLabels.length; j++) {
      const label = column.tempoLabels[j];
      if (label.resTick > high) break;
      const text = label.text.length * 5 <= labelWidth ? label.text : label.compact;
      if (text.length * 5 > labelWidth) continue;
      let y = tickY(base, label.resTick) * scale;
      if (layers.measures) {
        const barY = tickY(base, bars[label.measure].startTick) * scale;
        y = Math.min(y, barY - LABEL_HEIGHT);
        const nextBar = label.measure + 1 < column.endMeasure;
        const nextTick = nextBar ? bars[label.measure + 1].startTick : column.endTick;
        if (y - tickY(base, nextTick) * scale < (nextBar ? LABEL_HEIGHT : 0)) continue;
      }
      if (lastY - y < LABEL_HEIGHT) continue;
      lastY = y;
      if (label.resTick >= low) ctx.fillText(text, right, y, labelWidth);
    }
  }
}

export function drawOverview(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers, grid: OverviewGrid, view: DrawArea, sprites?: OverviewSprites): void {
  const { layout, columns, chart } = model;
  const first = Math.max(0, Math.floor((view.left - INSET) / COLUMN_WIDTH));
  const end = Math.min(grid.columnsPerRow, Math.ceil((view.right - INSET) / COLUMN_WIDTH));
  const inverseScale = 1 / view.scale;
  const textHeight = LABEL_HEIGHT * 2 * inverseScale;
  const pixelScale = view.pixelScale ?? view.scale;
  const pixelScaleX = view.pixelScaleX ?? pixelScale;
  const pixelOffsetY = view.pixelOffsetY ?? 0;
  const queueSpriteHeights = view.queueSpriteHeights ?? false;
  const rangeFont = layers.judge ? view.font ?? overviewFont(view.scale) : '';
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
        for (let lane = 1; lane < 16; lane++) {
          ctx.fillStyle = lane % 4 === 0 ? '#34465e' : '#29394e';
          ctx.fillRect(x + lane * LANE_WIDTH - 0.325, top, 0.65, height);
        }
      }
      ctx.fillStyle = '#526680';
      ctx.fillRect(x, top, 1, height);
      ctx.fillRect(x + FIELD_WIDTH - 1, top, 1, height);

      const startBar = Math.max(column.firstMeasure, firstIndex(layout.measures, low, atMeasureEnd));
      for (let j = startBar; j < column.endMeasure; j++) {
        const bar = layout.measures[j];
        if (bar.startTick > high) break;
        const bottom = tickY(tickBase, bar.startTick);
        ctx.fillStyle = MEASURE_LINE;
        ctx.fillRect(x, bottom - 0.65, FIELD_WIDTH, 1.3);
        if (layers.lanes) {
          const beat = chart.header.resolution / bar.denominator;
          if (beat * TICK_HEIGHT * view.scale >= 5) {
            ctx.fillStyle = '#42556d';
            for (let tick = bar.startTick + beat; tick < bar.endTick; tick += beat) {
              if (tick >= low && tick <= high) ctx.fillRect(x, tickY(tickBase, tick) - 0.4, FIELD_WIDTH, 0.8);
            }
          }
        }
        if (layers.density && FIELD_LEFT * view.scale >= 3) {
          const length = Math.min(1, bar.count / 64) * (bottom - tickY(tickBase, bar.endTick));
          ctx.fillStyle = bar.count >= 48 ? '#fc9f76' : '#66bacb';
          ctx.fillRect(x - 1.25 * inverseScale, bottom - length, inverseScale, length);
        }
      }
      ctx.fillStyle = MEASURE_LINE;
      ctx.fillRect(x, top - 0.65, FIELD_WIDTH, 1.3);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, FIELD_WIDTH, height);
      ctx.clip();
      for (let j = 0; j < column.ribbons.length; j++) {
        drawRibbon(ctx, column.ribbons[j], x, tickBase, Math.max(startTick, low), Math.min(endTick, high), view.scale, sprites);
      }
      if (layers.judge) {
        ctx.font = rangeFont;
        drawRanges(ctx, model, column, x, tickBase, Math.max(startTick, low), Math.min(endTick, high), view);
      }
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

      if (layers.tempo && FIELD_LEFT * view.scale >= 3) {
        ctx.fillStyle = '#6d7c94';
        for (let j = 0; j < column.soflan.length; j++) {
          const interval = layout.soflan[column.soflan[j]];
          if (interval.startTick > high || interval.endTick < low) continue;
          const sy = tickY(tickBase, Math.min(endTick, interval.endTick));
          ctx.fillRect(x - (1.8 + Math.abs(interval.timelineId % 3) * 0.6) * inverseScale, sy, 0.55 * inverseScale,
            tickY(tickBase, Math.max(startTick, interval.startTick)) - sy);
        }
      }
      if (layers.rhythm || layers.measures || layers.tempo || layers.density) {
        ctx.save();
        ctx.scale(inverseScale, inverseScale);
        if (layers.rhythm) drawRhythm(ctx, model, column, x + FIELD_WIDTH, tickBase, low, high, view.scale);
        if (layers.measures || layers.tempo || layers.density) {
          drawLeftLabels(ctx, model, column, layers, x, tickBase, startBar, low, high, view.scale);
        }
        ctx.restore();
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
