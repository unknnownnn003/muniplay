import { JUDGE_GRADE_COLORS, JUDGE_RANGE_BOUNDS, JudgeRangeKind } from '@muniplay/core';
import {
  CRUSH_FRAME, LANE_WIDTH, MIN_TICK_LABEL_SCALE, OVERVIEW_FONT_FAMILY, OVERVIEW_MARK_REACH,
  TICK_HEIGHT, TICK_ICON_GAP, TICK_ICON_SIZE, TICK_TOTAL_DIGIT_WIDTH, arrowSpan, atMeasureEnd, atTick, firstIndex,
  isAirAction, isAirMark, markAnchor, nominalMarkHeight, ribbonWidth,
  type OverviewColumn, type OverviewColumnSpan, type OverviewMark, type OverviewModel, type OverviewRibbon, type OverviewRung,
} from './model.js';
import {
  airLineColor, airRibbonColor, arrowContains, arrowPath, markColor, spriteContains, spriteSourceTop, type OverviewSprite, type OverviewSprites,
} from './sprites.js';
import { GRADES, GRADE_LABELS, isAirRange, rangeBands, type OverviewRange } from './ranges.js';
import { FIELD_INK, GROUND_RIBBON_OPACITY, type OverviewRibbonSkin, type RibbonStamp } from './ribbon-skin.js';
import { drawGroupMembers, drawGroupZones } from './groups.js';
import { drawMine } from './mine.js';
import type { ComparisonOverlay } from './compare.js';
import type { OverviewHitStack } from './hit-stack.js';

export { GRADES, GRADE_LABELS, TICK_HEIGHT };

export const COLUMN_WIDTH = 240;
export const FIELD_LEFT = 43;
export const FIELD_WIDTH = LANE_WIDTH * 16;
export const INSET = 24;

export const LAYERS = ['rhythm', 'measures', 'tempo', 'lanes', 'groups', 'density', 'ticks', 'judge'] as const;
export type Layer = typeof LAYERS[number];
export type Layers = Readonly<Record<Layer, boolean>>;

const RANGE_INK = Object.fromEntries(Object.entries(JUDGE_GRADE_COLORS).map(([grade, channels]) =>
  [grade, grade === 'heaven' ? '#c3889b' : `rgb(${channels.map((value) => Math.round(value * 255)).join(',')})`]));
// Greyed and turned away from the note colours (khaki, mauve, teal), so a window is not taken for a note.
const RANGE_FILL: Record<keyof typeof JUDGE_GRADE_COLORS, string> = {
  miss: '#364052', attack: '#28494d', justice: '#59424b', critical: '#67654a', heaven: '#54465a', mine: '#6b3c44',
};
const FOCUS_DIM = 0.72;
const CONTEXT_SHADE = 'rgba(11, 15, 23, 0.42)';
const MEASURE_LINE = '#657b96';
const BAR_NUMBER_FONT = `700 11px ${OVERVIEW_FONT_FAMILY}`;
const LABEL_FONT = `500 10px ${OVERVIEW_FONT_FAMILY}`;
const LABEL_HEIGHT = 12;
const BAR_DIGIT_WIDTH = 6.6;

/** The colour a grade's window is filled with, for the legends. */
export function gradeFill(grade: keyof typeof JUDGE_GRADE_COLORS): string {
  return RANGE_FILL[grade];
}

/** The bright colour of a window's lines and of the window of a focused note. */
export function gradeInk(grade: keyof typeof JUDGE_GRADE_COLORS): string {
  return RANGE_INK[grade];
}

export interface OverviewGrid {
  readonly columnsPerRow: number;
  readonly rows: number;
  readonly rowHeight: number;
  readonly bottomInset: number;
  readonly rowPadding: number;
  readonly width: number;
  readonly height: number;
}

const leftOf = (column: number, grid: OverviewGrid) => INSET + (column % grid.columnsPerRow) * COLUMN_WIDTH + FIELD_LEFT;
const baseOf = (row: number, grid: OverviewGrid) => (row + 1) * grid.rowHeight - grid.bottomInset;
const columnAboveBase = (column: OverviewColumnSpan, markInset: number) => Math.max(
  (column.contextEnd - column.startTick) * TICK_HEIGHT + INSET,
  (column.endTick - column.startTick) * TICK_HEIGHT + markInset,
);

export function overviewColumnHeight(column: OverviewColumnSpan, grid: OverviewGrid): number {
  return columnAboveBase(column, Math.min(OVERVIEW_MARK_REACH, grid.bottomInset)) + grid.bottomInset;
}

export interface DrawArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  scale: number;
  /** Virtual scale used for fixed-size labels & thin marks (decouples PNG poster typography from `1 / scale`). */
  labelScale?: number;
  pixelScale?: number;
  pixelScaleX?: number;
  pixelOffsetX?: number;
  pixelOffsetY?: number;
  queueSpriteHeights?: boolean;
  focusedMark?: OverviewMark;
  comparison?: ComparisonOverlay;
}

/** Lays the columns out in one row, or in as many rows as best fill the given aspect ratio. */
export function overviewGrid(model: { readonly columns: readonly OverviewColumnSpan[];
  readonly columnLayout?: { readonly adaptive: boolean } }, aspect?: number): OverviewGrid {
  const count = model.columns.length;
  const markInset = count > 1 ? OVERVIEW_MARK_REACH : INSET;
  let longest = 0;
  let aboveBase = 0;
  let bottomInset = markInset;
  for (const column of model.columns) {
    longest = Math.max(longest, column.endTick - column.startTick);
    aboveBase = Math.max(aboveBase, columnAboveBase(column, markInset));
    bottomInset = Math.max(bottomInset, (column.startTick - column.contextStart) * TICK_HEIGHT + INSET);
  }
  const rowHeight = aboveBase + bottomInset;
  const rowPadding = rowHeight - longest * TICK_HEIGHT;
  let best: OverviewGrid = {
    columnsPerRow: count, rows: 1, rowHeight, bottomInset, rowPadding, width: count * COLUMN_WIDTH + INSET * 2, height: rowHeight,
  };
  if (aspect === undefined) return best;
  const distance = (width: number, height: number, slots: number) => {
    if (model.columnLayout?.adaptive) {
      const vacancy = 1 - count / (Math.ceil(count / slots) * slots);
      return Math.log(Math.max(width / aspect, height) / rowHeight) + 0.12 * vacancy;
    }
    const empty = Math.ceil(count / slots) - count / slots;
    // A nearly empty last row is more costly than a small aspect mismatch.
    const penalty = 0.18 * empty + 0.8 * Math.max(0, empty - 0.8);
    return Math.abs(Math.log(width / height / aspect)) + penalty;
  };
  let error = distance(best.width, best.height, count);
  for (let columnsPerRow = count - 1; columnsPerRow >= 1; columnsPerRow--) {
    const rows = Math.ceil(count / columnsPerRow);
    const width = columnsPerRow * COLUMN_WIDTH + INSET * 2;
    const height = rows * rowHeight;
    const score = distance(width, height, columnsPerRow);
    if (score >= error) continue;
    error = score;
    best = { columnsPerRow, rows, rowHeight, bottomInset, rowPadding, width, height };
  }
  return best;
}

const tickY = (base: number, tick: number) => base - tick * TICK_HEIGHT;

export function prioritizeOverviewRibbonBakes(skin: OverviewRibbonSkin, columns: readonly OverviewColumn[], grid: OverviewGrid,
  left: number, top: number, right: number, bottom: number): void {
  skin.beginFrame();
  const firstRow = Math.max(0, Math.floor(top / grid.rowHeight));
  const lastRow = Math.min(grid.rows, Math.ceil(bottom / grid.rowHeight));
  const first = Math.max(0, Math.floor((left - INSET) / COLUMN_WIDTH));
  const end = Math.min(grid.columnsPerRow, Math.ceil((right - INSET) / COLUMN_WIDTH));
  for (let row = firstRow; row < lastRow; row++) {
    const rowStart = row * grid.columnsPerRow;
    const rowEnd = Math.min(columns.length, rowStart + end);
    const base = baseOf(row, grid);
    for (let i = rowStart + first; i < rowEnd; i++) {
      const { ribbons, startTick, contextStart, contextEnd } = columns[i];
      const low = Math.max(contextStart, startTick + (base - bottom) / TICK_HEIGHT);
      const high = Math.min(contextEnd, startTick + (base - top) / TICK_HEIGHT);
      if (low >= high) continue;
      for (let j = 0; j < ribbons.length; j++) {
        const ribbon = ribbons[j];
        const { points } = ribbon;
        if (points[0].resTick < high && points[points.length - 1].resTick > low) skin.prioritize(ribbon);
      }
    }
  }
}

const MINE_LAYER = 10;
const AIR_LAYER = 11;
const MARK_LAYERS = 14;
/** The game's own alpha over the notes. The rest goes under them, so the band stands out without recolouring notes. */
const AIR_BAND_OVER = 27 / 255;
const AIR_BAND_UNDER = 0.17;
const SPINE_DASH = [6, 5];
const NO_DASH: number[] = [];
const GROUND_RIBBONS = ['HOLD', 'SLIDE'] as const;

/** Back to front, as in the game's layer table (docs/SPECIFICATION.md). Air ribbons go right before AIR_LAYER. */
function markLayer(mark: OverviewMark): number {
  const { kind, style } = mark;
  // Ground notes can cross the frame rails without losing their edges.
  if (mark.framesNote && isAirAction(mark)) return 0;
  if (isAirMark(kind)) return style === 'checkpoint' ? AIR_LAYER : style === 'arrow' ? AIR_LAYER + 1 : AIR_LAYER + 2;
  if (kind === 'MINE') return MINE_LAYER;
  if (style === 'checkpoint') return 0;
  if (mark.airTail) return 3;
  if (style === 'tail') return kind === 'HOLD' ? 1 : 2;
  if (mark.longHead) return kind === 'EXTAP' ? 5 : 4;
  return kind === 'TAP' ? 6 : kind === 'FLICK' ? 7 : kind === 'EXTAP' ? 8 : 9;
}

function snapPixel(value: number, pixelScale: number, pixelOffset: number): number {
  return (Math.round(value * pixelScale + pixelOffset) - pixelOffset) / pixelScale;
}

// Reused by painting, seam shading and picking.
const markPaint = {
  left: 0, top: 0, width: 0, height: 0, shear: 0, outline: 0, pixels: 0, sprite: undefined as OverviewSprite | undefined,
  inkLeft: 0, inkTop: 0, inkRight: 0, inkBottom: 0, edge: 0, side: 0,
};

function layoutMarkPaint(mark: OverviewMark, field: number, y: number, sy: number, sx: number, oy: number, airEdge: number,
  sprites?: OverviewSprites): typeof markPaint {
  const arrow = mark.style === 'arrow';
  const action = isAirAction(mark);
  const airFrame = action && mark.framesNote;
  const shear = (mark.arrowShear ?? 0) * LANE_WIDTH;
  const span = mark.width * LANE_WIDTH;
  const width = arrow ? (mark.arrowWidth ?? arrowSpan(mark.width)) * LANE_WIDTH - Math.abs(shear)
    : mark.style === 'checkpoint' ? Math.min(3.6, span * 0.30) : span - Math.min((airFrame ? 0.25 : 1) / sx, span / 4);
  const pixels = Math.floor(mark.height * sy + 1e-8);
  const sprite = pixels >= 2 && !airFrame ? sprites?.get(mark) : undefined;
  const height = airFrame ? Math.round((mark.height + 2 * (airEdge - CRUSH_FRAME)) * sy + 1) / sy : arrow ? mark.height
    : sprite ? pixels / sy : mark.framesNote ? mark.height : Math.min(mark.height, nominalMarkHeight(mark.kind, mark.style, 'flat'));
  const top = y - (arrow ? mark.above ?? 0 : 0) - height / 2;
  markPaint.left = field + markAnchor(mark) * LANE_WIDTH - width / 2;
  markPaint.top = (sprite && !action && !arrow) || airFrame ? snapPixel(top, sy, oy) : top;
  markPaint.edge = airFrame ? airEdge : mark.framesNote ? crushFrameEdge(height, sy) : 0;
  markPaint.side = Math.min(markPaint.edge * sy / sx * (airFrame ? 2 : 1), width / 4);
  markPaint.width = width;
  markPaint.height = height;
  markPaint.shear = shear;
  markPaint.outline = arrow && !sprite && Math.min(height * sy, width * sx) >= 2 ? arrowStroke(width, height, sy) : 0;
  const stroke = markPaint.outline / 2;
  markPaint.inkLeft = markPaint.left + Math.min(0, shear) - stroke;
  markPaint.inkRight = markPaint.left + width + Math.max(0, shear) + stroke;
  markPaint.inkTop = markPaint.top - stroke;
  markPaint.inkBottom = markPaint.top + height + stroke;
  markPaint.pixels = pixels;
  markPaint.sprite = sprite;
  return markPaint;
}

function barRadius(width: number, height: number, pixelScale: number): number {
  return height * pixelScale > 1.2 ? Math.min(width * 0.2, height * 0.34) : 0;
}

function airFrameEdge(scale: number, pixelScale: number): number {
  // Whole device pixels keep the thin edges from blurring into the field. The cap keeps the frame within reach of a pick.
  return Math.min(10, Math.max(1, Math.round((scale < 0.8 ? 1 : 1.5) * pixelScale / scale)) / pixelScale);
}

function crushFrameEdge(height: number, pixelScale: number): number {
  return Math.min(height / 3, Math.max(1 / pixelScale, CRUSH_FRAME * 0.8));
}

function arrowStroke(width: number, height: number, pixelScale: number): number {
  return Math.min(width * 0.06, height * 0.16, Math.max(1.15, 0.65 / pixelScale));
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
  pixelScale: number, pixelScaleX: number, pixelOffsetY: number, airEdge: number, clipTop: number, clipBottom: number,
  queueSpriteHeights: boolean, sprites?: OverviewSprites): void {
  if (mark.height <= 0) return;
  const arrow = mark.style === 'arrow';
  const action = isAirAction(mark);
  const { left: x, top, width, height, shear, outline, pixels, sprite, inkTop, inkBottom, edge, side } =
    layoutMarkPaint(mark, left, y, pixelScale, pixelScaleX, pixelOffsetY, airEdge, sprites);
  if (width <= 0 || inkTop >= clipBottom || inkBottom <= clipTop) return;
  ctx.globalAlpha = mark.style === 'checkpoint' || (mark.kind === 'AIR_CRUSH' && !sprite?.frame) ? 0.68 : 1;
  if (sprite && sprites) {
    const sourceHeight = sprite.frame ? sprite.height : sprites.sourceHeight(sprite, pixels, queueSpriteHeights);
    if (shear) {
      ctx.save();
      ctx.transform(1, 0, -shear / height, 1, shear * (1 + top / height), 0);
    }
    ctx.drawImage(sprite.surface, 0, spriteSourceTop(sprite, sourceHeight), sprite.surface.width, sourceHeight, x, top, width, height);
    if (shear) ctx.restore();
  } else {
    ctx.fillStyle = action && mark.framesNote ? sprites?.airActionFrameColor(mark) ?? markColor(mark) : markColor(mark);
    if (arrow) {
      ctx.beginPath();
      arrowPath(ctx, mark, x, top, width, height, shear);
      ctx.fill();
      if (outline) {
        ctx.globalAlpha = Math.min(0.9, 0.15 + Math.min(height * pixelScale, width * pixelScaleX) * 0.045);
        ctx.strokeStyle = '#ffffff';
        ctx.lineJoin = 'round';
        ctx.lineWidth = outline;
        ctx.stroke();
      }
    } else if (mark.kind === 'MINE') {
      drawMine(ctx, markColor(mark), x, top, width, height, pixelScale, pixelScaleX);
    } else if (mark.style === 'checkpoint') {
      ctx.fillRect(x, top, width, height);
    } else if (mark.framesNote || (mark.kind === 'AIR_CRUSH' && height * pixelScale >= 3)) {
      const rail = edge || Math.max(1 / pixelScale, height * 0.2);
      const cap = side || Math.min(rail * pixelScale / pixelScaleX, width / 4);
      if (!mark.framesNote) {
        ctx.globalAlpha = 0.22;
        ctx.fillRect(x + cap, top + rail, width - 2 * cap, height - 2 * rail);
      }
      ctx.globalAlpha = 1;
      ctx.fillRect(x, top, width, rail);
      ctx.fillRect(x, top + height - rail, width, rail);
      ctx.fillRect(x, top + rail, cap, height - 2 * rail);
      ctx.fillRect(x + width - cap, top + rail, cap, height - 2 * rail);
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
      // As in the game, the head to press has a white line, unlike the joints and the end of the Slide.
      if (mark.kind === 'SLIDE' && mark.style === 'head' && height * pixelScale >= 3 && width * pixelScaleX >= 5) {
        const line = Math.max(1, Math.round(height * pixelScale * 0.15)) / pixelScale;
        const inset = Math.min(width * 0.2, LANE_WIDTH * 0.55);
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x + inset, snapPixel(top + (height - line) / 2, pixelScale, pixelOffsetY), width - 2 * inset, line);
      }
    }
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
  x: number, width: number, base: number, low: number, high: number, view: DrawArea, opacity: number, focused: boolean,
  track = 0, tracks = 1): void {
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
    if (tracks > 1) {
      // Step overlapping windows inward, so each keeps its own strip and end lines.
      const step = Math.min(side + pixelX, width * 0.44 / tracks);
      side = Math.max(step * 0.6, step - pixelX);
      x += track * step;
      width -= 2 * track * step;
    }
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
  ctx.globalAlpha = opacity * (air ? 0.7 : focused ? 0.84 : 0.6);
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

function drawRangeFrames(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  x: number, base: number, low: number, high: number, view: DrawArea, air: boolean, dim: number): void {
  const ranges = model.ranges!;
  const selectedTick = view.focusedMark?.tickIndex;
  for (let i = 0; i < column.ranges.length; i++) {
    const { row, lane, width, gap, span, track, tracks } = column.ranges[i];
    const kind = ranges.kind[row];
    if (isAirRange(kind) !== air) continue;
    if (ranges.tickIndex[row] === selectedTick && width === ranges.width[row]) continue;
    const opacity = air ? 0.68 * ramp((gap * view.scale - 4) / 7)
      : ramp((span * TICK_HEIGHT * view.scale - 10) / 24) * (0.1 + 0.13 * ramp((gap * view.scale - 10) / 18));
    if (opacity <= 0) continue;
    drawRange(ctx, model.rangeTicks, row * JUDGE_RANGE_BOUNDS, kind, model.showHeaven,
      x + lane * LANE_WIDTH, width * LANE_WIDTH, base, low, high, view, opacity * dim, false, track, tracks);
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
  const dim = selected ? FOCUS_DIM : 1;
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
  for (let i = 0; i < column.ranges.length; i++) {
    const range = column.ranges[i];
    if (range.fills.length && (!selected || ranges.tickIndex[range.row] !== selectedTick)) {
      drawGroundFill(ctx, range, ranges.kind[range.row], ticks, model.showHeaven, x, base, low, high, view, dim);
    }
  }
  drawRangeFrames(ctx, model, column, x, base, low, high, view, false, dim);
  if (selected) {
    ctx.restore();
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

const TICK_INK: Record<OverviewRibbon['kind'], string> = {
  HOLD: '#ffdbb1', SLIDE: '#bdf5ff', AIR_HOLD: '#dcffab', AIR_SLIDE: '#b8ffca',
};
const IDLE_PARTS = [false, true] as const;
const IDLE_OPACITY = 0.22;
const IDLE_HATCH = { HOLD: '#ffb061', SLIDE: '#7fe3f5' } as const;
export const TICK_LEGEND_INK = TICK_INK.SLIDE;
export const TICK_LEGEND_TOTAL = '12';
const TICK_FONT = `700 11px ${OVERVIEW_FONT_FAMILY}`;

export function fillTickIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, total: boolean): void {
  const edge = size / TICK_ICON_SIZE;
  if (total) ctx.fillRect(x, y - size / 2, size, edge);
  ctx.fillRect(x, y - edge / 2, size, edge);
  if (total) ctx.fillRect(x, y + size / 2 - edge, size, edge);
}

function tickInk(ribbon: OverviewRibbon): string {
  if (ribbon.color === 'PNK') return ribbon.kind === 'AIR_HOLD' ? '#ffd1e8' : '#efd5ff';
  return TICK_INK[ribbon.kind];
}

function rungHeightLimit(scale: number, pixelScale: number, air: boolean): number {
  const zoomed = (air ? 2.5 : 2.9) / scale;
  const fitted = Math.min(zoomed, 2 / pixelScale);
  return fitted + (zoomed - fitted) * ramp((scale - 0.7) / 0.55);
}

function rungInset(rung: OverviewRung, scale: number): number {
  return Math.min(rung.width * 0.16, 1.25 / (scale * LANE_WIDTH));
}

function drawLongTicks(ctx: CanvasRenderingContext2D, column: OverviewColumn, x: number, base: number,
  low: number, high: number, scale: number, pixelScale: number, font = TICK_FONT, exportMode = false): void {
  const { ribbons, tickLabels } = column;
  for (let i = 0; i < ribbons.length; i++) {
    const ribbon = ribbons[i];
    const { points, rungs, kind } = ribbon;
    const first = firstIndex(rungs, low, atTick);
    if (first === rungs.length || rungs[first].resTick > high) continue;
    const heightLimit = rungHeightLimit(scale, pixelScale, isAirMark(kind));
    const moving = kind === 'SLIDE' || kind === 'AIR_SLIDE';
    if (moving) {
      const from = Math.max(0, firstIndex(points, low - 3, atTick) - 1);
      const to = Math.min(points.length - 1, firstIndex(points, high + 3, atTick));
      ctx.save();
      ctx.beginPath();
      ribbonSide(ctx, ribbon, from, to, -0.5, x, base, true);
      ribbonSide(ctx, ribbon, to, from, 0.5, x, base, false);
      ctx.closePath();
      ctx.clip();
    }
    ctx.fillStyle = tickInk(ribbon);
    ctx.globalAlpha = 1;
    for (let j = first; j < rungs.length; j++) {
      const rung = rungs[j];
      if (rung.resTick > high) break;
      // Keep fractional coverage at dense intervals so panning does not drop rungs.
      const height = Math.min(rung.maxHeight, heightLimit);
      const inset = rungInset(rung, scale);
      ctx.fillRect(x + (rung.lane + inset) * LANE_WIDTH, tickY(base, rung.resTick) - height / 2,
        (rung.width - 2 * inset) * LANE_WIDTH, height);
    }
    if (moving) ctx.restore();
  }
  ctx.globalAlpha = 1;
  const visibilityScale = exportMode ? Math.max(scale, 1.25) : scale;
  if (visibilityScale < MIN_TICK_LABEL_SCALE || tickLabels.length === 0) return;
  ctx.save();
  ctx.scale(1 / scale, 1 / scale);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.strokeStyle = '#111824';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (let i = firstIndex(tickLabels, low, atTick); i < tickLabels.length; i++) {
    const label = tickLabels[i];
    if (label.resTick > high) break;
    if (visibilityScale < label.minScale) continue;
    const left = (x + label.left * LANE_WIDTH + label.width / (2 * label.minScale)) * scale - label.width / 2;
    const py = tickY(base, label.resTick) * scale;
    const text = label.ribbon.judgements.text;
    const numberWidth = text.length * TICK_TOTAL_DIGIT_WIDTH;
    const px = left + TICK_ICON_SIZE + TICK_ICON_GAP + numberWidth / 2;
    ctx.fillStyle = tickInk(label.ribbon);
    fillTickIcon(ctx, left, py, TICK_ICON_SIZE, true);
    ctx.strokeText(text, px, py, numberWidth);
    ctx.fillText(text, px, py, numberWidth);
  }
  ctx.restore();
}

function drawRibbonStamp(ctx: CanvasRenderingContext2D, stamp: RibbonStamp, x: number, y: number): void {
  const { surface, left, width, height, sourceX, sourceY, sourceWidth, sourceHeight, shear } = stamp;
  if (shear) {
    ctx.save();
    ctx.transform(1, 0, shear / height, 1, x + left, y);
    ctx.drawImage(surface, sourceX!, sourceY!, sourceWidth!, sourceHeight!, 0, 0, width, height);
    ctx.restore();
    return;
  }
  if (sourceX === undefined) ctx.drawImage(surface, x + left, y, width, height);
  else ctx.drawImage(surface, sourceX, sourceY!, sourceWidth!, sourceHeight!, x + left, y, width, height);
}

function drawRibbon(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, x: number, base: number,
  low: number, high: number, scale: number, sprites?: OverviewSprites, underNotes = false, opacity = 1): void {
  const { points, kind } = ribbon;
  if (points[0].resTick > high || points[points.length - 1].resTick < low) return;
  const from = Math.max(0, firstIndex(points, low, atTick) - 1);
  const to = Math.min(points.length - 1, firstIndex(points, high, atTick));
  if (to <= from) return;
  const air = kind === 'AIR_SLIDE' || kind === 'AIR_HOLD';
  const color = air ? airRibbonColor(ribbon.color) : kind === 'SLIDE' ? '#409dae' : '#ca834b';
  const profile = sprites?.ribbonProfile(kind);
  const art = sprites?.ribbonSkin.get(ribbon);
  const tailY = tickY(base, points[points.length - 1].resTick);
  if (art?.body) {
    if (air && underNotes) return;
    ctx.globalAlpha = air ? AIR_BAND_OVER : GROUND_RIBBON_OPACITY * opacity;
    drawRibbonStamp(ctx, art.body, x, tailY);
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ribbonSide(ctx, ribbon, from, to, -0.5, x, base, true);
    ribbonSide(ctx, ribbon, to, from, 0.5, x, base, false);
    ctx.closePath();
    if (profile) {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = opacity;
      ctx.drawImage(profile, x, tailY, FIELD_WIDTH, (points[points.length - 1].resTick - points[0].resTick) * TICK_HEIGHT);
      ctx.restore();
    } else {
      ctx.globalAlpha = !air ? 0.48 * opacity : underNotes ? AIR_BAND_UNDER : AIR_BAND_OVER;
      ctx.fill();
    }
  }
  if (kind === 'HOLD' || underNotes || art?.hideGuide) return;
  if (art?.upright && ribbon.arrow?.above && points[0].resTick >= low) {
    const start = points[0];
    const reach = ribbon.arrow.above;
    ctx.globalAlpha = 1;
    ctx.drawImage(art.upright, x + (start.lane + start.width / 2) * LANE_WIDTH - 2.2,
      tickY(base, start.resTick) - reach, 4.4, reach);
  }
  if (art?.guide) {
    if (air) {
      ctx.globalAlpha = 1;
      drawRibbonStamp(ctx, art.guide, x, tailY);
    }
    return;
  }
  ctx.lineWidth = air ? 2.2 : Math.min(1, 0.75 / scale);
  ctx.beginPath();
  ctx.globalAlpha = air ? 1 : 0.45;
  ctx.strokeStyle = air ? airLineColor(ribbon.color) : '#a5dbe5';
  ribbonSide(ctx, ribbon, from, to, 0, x, base, true);
  ctx.stroke();
}

/** Diagonal lines fixed to the chart, so they stay still while panning and join up across export tiles. */
function hatchRibbon(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, x: number, base: number,
  low: number, high: number, scale: number): void {
  const { points } = ribbon;
  const from = Math.max(0, firstIndex(points, low, atTick) - 1);
  const to = Math.min(points.length - 1, firstIndex(points, high, atTick));
  if (to <= from) return;
  ctx.beginPath();
  ribbonSide(ctx, ribbon, from, to, -0.5, x, base, true);
  ribbonSide(ctx, ribbon, to, from, 0.5, x, base, false);
  ctx.closePath();
  ctx.clip();
  const step = 6 / scale;
  const top = tickY(base, high);
  const bottom = tickY(base, low);
  const right = x + FIELD_WIDTH;
  ctx.beginPath();
  for (let sum = Math.ceil((x + top) / step) * step; sum < right + bottom; sum += step) {
    ctx.moveTo(sum - bottom, bottom);
    ctx.lineTo(sum - top, top);
  }
  ctx.globalAlpha = 0.62;
  ctx.strokeStyle = IDLE_HATCH[ribbon.kind as 'HOLD' | 'SLIDE'];
  ctx.lineWidth = 1.5 / scale;
  ctx.stroke();
}

/**
 * Hatches the end of a ground long note that nothing judges. Fading alone would look like the dimmed
 * neighbouring bars at the ends of a column.
 */
function drawJudgedRibbon(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, x: number, base: number,
  low: number, high: number, scale: number, sprites?: OverviewSprites): void {
  const { idleFrom, points } = ribbon;
  if (idleFrom === undefined || idleFrom >= high) {
    drawRibbon(ctx, ribbon, x, base, low, high, scale, sprites);
    return;
  }
  const split = tickY(base, idleFrom);
  const top = tickY(base, points[points.length - 1].resTick);
  const bottom = tickY(base, points[0].resTick);
  for (const idle of IDLE_PARTS) {
    if (!idle && (idleFrom <= low || split >= bottom)) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, idle ? top : split, FIELD_WIDTH, idle ? split - top : bottom - split);
    ctx.clip();
    drawRibbon(ctx, ribbon, x, base, low, high, scale, sprites, false, idle ? IDLE_OPACITY : 1);
    if (idle) hatchRibbon(ctx, ribbon, x, base, Math.max(low, idleFrom), Math.min(high, points[points.length - 1].resTick), scale);
    ctx.restore();
  }
}

function drawGroundRibbonGuides(ctx: CanvasRenderingContext2D, skin: OverviewRibbonSkin, ribbons: readonly OverviewRibbon[],
  x: number, base: number, low: number, high: number): void {
  ctx.globalAlpha = 0.70;
  for (let i = 0; i < ribbons.length; i++) {
    const ribbon = ribbons[i];
    if (ribbon.kind !== 'SLIDE') continue;
    const guide = skin.get(ribbon)?.guide;
    if (!guide) continue;
    const { points } = ribbon;
    const tail = points[points.length - 1].resTick;
    if (tail <= low || points[0].resTick >= high) continue;
    drawRibbonStamp(ctx, guide, x, tickY(base, tail));
  }
}

/** Traces Slides over judgement fills with a thin dash distinct from the ribbon edges. */
function drawSpines(ctx: CanvasRenderingContext2D, ribbons: readonly OverviewRibbon[],
  x: number, base: number, low: number, high: number, scale: number): void {
  let any = false;
  for (let j = 0; j < ribbons.length; j++) {
    const ribbon = ribbons[j];
    const { points } = ribbon;
    if (ribbon.kind !== 'SLIDE' || ribbon.zigzag || points[0].resTick > high || points[points.length - 1].resTick < low) continue;
    const to = Math.min(points.length - 1, firstIndex(points, high, atTick));
    if (to === 0) continue;
    if (!any) ctx.beginPath();
    any = true;
    // From the start of the note, so the dashes stay put while the view moves.
    ribbonSide(ctx, ribbon, 0, to, 0, x, base, true);
  }
  if (!any) return;
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = '#7fe3f5';
  ctx.lineWidth = (0.8 + 1.2 * ramp((scale - 0.2) / 1.3)) / scale;
  ctx.lineJoin = 'round';
  ctx.setLineDash(SPINE_DASH);
  ctx.stroke();
  ctx.setLineDash(NO_DASH);
}

/** Outlines a ground long note. Drawn after the judgement fills, which would otherwise hide where it runs. */
function drawRibbonEdges(ctx: CanvasRenderingContext2D, ribbon: OverviewRibbon, x: number, base: number,
  low: number, high: number, scale: number): void {
  const { points, kind } = ribbon;
  if (kind !== 'HOLD' && kind !== 'SLIDE') return;
  if (points[0].resTick > high || points[points.length - 1].resTick < low) return;
  const from = Math.max(0, firstIndex(points, low, atTick) - 1);
  const to = Math.min(points.length - 1, firstIndex(points, high, atTick));
  if (to <= from) return;
  const zoom = ramp((scale - 0.2) / 1.3);
  ctx.globalAlpha = (0.6 + 0.35 * zoom) * (ribbon.zigzag ? 0.4 : 1);
  ctx.strokeStyle = kind === 'SLIDE' ? '#7fe3f5' : '#ffbe78';
  ctx.lineWidth = (0.8 + (ribbon.zigzag ? 0 : 1.2 * zoom)) / scale;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  // Keep the stroke inside the note, so touching notes keep separate edges and the field does not clip it.
  const inset = ctx.lineWidth / 2;
  ribbonSide(ctx, ribbon, from, to, -0.5, x + inset, base, true);
  ribbonSide(ctx, ribbon, from, to, 0.5, x - inset, base, true);
  ctx.stroke();
}

function drawRhythm(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  right: number, base: number, low: number, high: number, scale: number, font = LABEL_FONT, exportMode = false): void {
  const gutter = (COLUMN_WIDTH - FIELD_LEFT - FIELD_WIDTH) * scale;
  if (gutter < 4) return;
  const fieldEdge = right * scale;
  const labelX = fieldEdge + (exportMode ? 2.5 : 5);
  const labelWidth = gutter - (exportMode ? 3.5 : 6);
  const { palette } = model;
  const { moments } = model.rhythm;
  ctx.textAlign = 'left';
  ctx.font = font;
  for (let i = firstIndex(moments, Math.max(low, column.startTick), atTick); i < moments.length; i++) {
    const tick = moments[i].resTick;
    if (tick >= column.endTick || tick > high) break;
    const label = moments[i];
    const changed = label.text !== '' && label.text !== moments[i - 1]?.text;
    const y = tickY(base, tick) * scale;
    ctx.fillStyle = changed ? palette.textMuted : palette.textFaint;
    ctx.fillRect(fieldEdge + 1, y - 0.5, Math.min(gutter - 2, changed ? 3 : 2), 1);
    if (!label.text || INSET * scale < LABEL_HEIGHT / 2 || labelWidth < label.minWidth) continue;
    const previous = moments[changed ? label.previousChange : i - 1]?.resTick ?? -Infinity;
    if (previous >= column.startTick && (tick - previous) * TICK_HEIGHT * scale < LABEL_HEIGHT) continue;
    const nextChange = moments[label.nextChange]?.resTick ?? Infinity;
    if (!changed && nextChange < column.endTick && (nextChange - tick) * TICK_HEIGHT * scale < LABEL_HEIGHT) continue;
    ctx.fillStyle = changed ? palette.text : palette.textFaint;
    ctx.fillText(label.text, labelX, y, labelWidth);
  }
}

function drawLeftLabels(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn, layers: Layers,
  x: number, base: number, startBar: number, low: number, high: number, scale: number,
  barFont = BAR_NUMBER_FONT, labelFont = LABEL_FONT, exportMode = false): void {
  const edge = x * scale;
  const gutter = FIELD_LEFT * scale;
  const right = edge - (exportMode ? 2 : 3.5);
  const showDensity = layers.density && gutter >= (exportMode ? 20 : 60);
  const labelWidth = gutter - (showDensity ? (exportMode ? 3 : 26) : (exportMode ? 2.5 : 4.5));
  if (labelWidth < 5.5 || INSET * scale < LABEL_HEIGHT / 2) return;
  const bars = model.layout.measures;
  const { palette } = model;
  const { showBar } = model.columnLayout;
  ctx.textAlign = 'right';
  if (layers.measures) {
    const minCharW = exportMode ? 4.2 : 5.5;
    ctx.font = barFont;
    ctx.fillStyle = palette.text;
    if (column.continuation && column.startTick >= low && column.startTick <= high &&
      column.continuation.length * minCharW <= labelWidth) {
      ctx.fillText(column.continuation, right, tickY(base, column.startTick) * scale,
        Math.min(column.continuation.length * BAR_DIGIT_WIDTH, labelWidth));
    }
    for (let j = startBar; j < column.endMeasure; j++) {
      const { startTick } = bars[j];
      if (startTick > high) break;
      const text = model.measureLabels[j];
      if (!showBar[j] || startTick < Math.max(low, column.startTick) || text.length * minCharW > labelWidth ||
        (j > column.firstMeasure && showBar[j - 1] &&
          (startTick - Math.max(column.startTick, bars[j - 1].startTick)) * TICK_HEIGHT * scale < LABEL_HEIGHT)) continue;
      ctx.fillText(text, right, tickY(base, startTick) * scale, Math.min(text.length * BAR_DIGIT_WIDTH, labelWidth));
    }
  }
  ctx.font = labelFont;
  ctx.fillStyle = palette.textMuted;
  if (showDensity) {
    for (let j = startBar; j < column.endMeasure; j++) {
      const { startTick } = bars[j];
      if (startTick > high) break;
      if (!showBar[j] || startTick < Math.max(low, column.startTick) ||
        (j > column.firstMeasure && showBar[j - 1] &&
          (startTick - Math.max(column.startTick, bars[j - 1].startTick)) * TICK_HEIGHT * scale < LABEL_HEIGHT)) continue;
      const densityY = exportMode ? tickY(base, startTick) * scale + LABEL_HEIGHT * 0.95 : tickY(base, startTick) * scale;
      const densityX = exportMode ? right : edge - gutter + 21;
      ctx.fillText(model.densityLabels[j], densityX, densityY, 20);
    }
  }
  if (layers.tempo) {
    let lastY = Infinity;
    for (let j = 0; j < column.tempoLabels.length; j++) {
      const label = column.tempoLabels[j];
      if (label.resTick > high) break;
      let width = labelWidth;
      let y = tickY(base, label.resTick) * scale;
      if (layers.measures) {
        const barY = tickY(base, Math.max(column.startTick, bars[label.measure].startTick)) * scale;
        const nextBar = label.measure + 1;
        const hasNext = nextBar < column.endMeasure;
        const nextY = tickY(base, hasNext ? bars[nextBar].startTick : column.endTick) * scale;
        const barText = label.measure === column.firstMeasure && column.continuation
          ? column.continuation : showBar[label.measure] ? model.measureLabels[label.measure] : '';
        let reserved = barY - y < LABEL_HEIGHT ? barText.length * BAR_DIGIT_WIDTH : 0;
        if (hasNext && showBar[nextBar] && y - nextY < LABEL_HEIGHT) {
          reserved = Math.max(reserved, model.measureLabels[nextBar].length * BAR_DIGIT_WIDTH);
        }
        if (reserved) {
          if (exportMode && labelWidth - reserved - 0.5 < label.compact.length * 4.5 && y - LABEL_HEIGHT > nextY + LABEL_HEIGHT * 0.5) {
            y -= LABEL_HEIGHT;
          } else {
            width -= reserved + 0.5;
          }
        }
      }
      const text = label.text.length * 5 <= width ? label.text : label.compact;
      if (text.length * (width < labelWidth ? 2.7 : 5) > width) continue;
      if (lastY - y < LABEL_HEIGHT) continue;
      lastY = y;
      if (label.resTick >= low) ctx.fillText(text, right - (labelWidth - width), y, width);
    }
  }
}

function drawAirOverlay(ctx: CanvasRenderingContext2D, model: OverviewModel, column: OverviewColumn,
  x: number, base: number, low: number, high: number, view: DrawArea, windows: boolean, sprites?: OverviewSprites): void {
  if (low >= high) return;
  const top = tickY(base, high);
  const bottom = tickY(base, low);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, top, FIELD_WIDTH, bottom - top);
  ctx.clip();
  for (let i = 0; i < column.ribbons.length; i++) {
    const ribbon = column.ribbons[i];
    if (isAirMark(ribbon.kind)) drawRibbon(ctx, ribbon, x, base, low, high, view.scale, sprites);
  }
  // Air windows sit over ground notes and under their own arrows.
  if (windows) drawRangeFrames(ctx, model, column, x, base, low, high, view, true,
    view.focusedMark && model.rowsForMark(view.focusedMark) ? FOCUS_DIM : 1);
  ctx.restore();
}

function drawMarkLayer(ctx: CanvasRenderingContext2D, marks: readonly OverviewMark[], pass: number,
  first: number, end: number, high: number, x: number, base: number,
  pixelScale: number, pixelScaleX: number, pixelOffsetY: number, airEdge: number, clipTop: number, clipBottom: number,
  queueSpriteHeights: boolean, ticks: boolean, sprites?: OverviewSprites): void {
  for (let i = first; i < end; i++) {
    const mark = marks[i];
    if (mark.resTick > high) break;
    if ((!ticks || !mark.rung) && markLayer(mark) === pass) {
      drawMark(ctx, mark, x, tickY(base, mark.resTick), pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom,
        queueSpriteHeights, sprites);
    }
  }
}

function shadeMarkSpill(ctx: CanvasRenderingContext2D, marks: readonly OverviewMark[], first: number, end: number,
  seam: number, earlier: boolean, x: number, base: number, pixelScale: number, pixelScaleX: number, pixelOffsetY: number, airEdge: number,
  clipTop: number, clipBottom: number, ticks: boolean, sprites?: OverviewSprites): boolean {
  let added = false;
  for (let i = first; i < end; i++) {
    const mark = marks[i];
    const y = tickY(base, mark.resTick);
    if (!earlier && seam - y > OVERVIEW_MARK_REACH) break;
    if (earlier && y - seam > OVERVIEW_MARK_REACH) continue;
    if (mark.height <= 0 || (ticks && mark.rung)) continue;
    const { width, inkLeft, inkRight, inkTop, inkBottom, edge, side } = layoutMarkPaint(mark, x, y, pixelScale, pixelScaleX, pixelOffsetY, airEdge, sprites);
    const airFrame = edge > 0 && isAirAction(mark);
    const from = Math.max(clipTop, earlier ? inkTop : seam, airFrame ? inkTop : -Infinity);
    const to = Math.min(clipBottom, earlier ? seam : inkBottom, airFrame ? inkBottom : Infinity);
    if (width <= 0 || from >= to) continue;
    if (airFrame) {
      const upper = Math.min(to, inkTop + edge);
      const lower = Math.max(from, inkBottom - edge);
      if (upper > from) ctx.rect(inkLeft, from, width, upper - from);
      if (to > lower) ctx.rect(inkLeft, lower, width, to - lower);
      const middleTop = Math.max(from, upper);
      const middleBottom = Math.min(to, lower);
      if (middleBottom > middleTop) {
        ctx.rect(inkLeft, middleTop, side, middleBottom - middleTop);
        ctx.rect(inkRight - side, middleTop, side, middleBottom - middleTop);
      }
    } else ctx.rect(inkLeft, from, inkRight - inkLeft, to - from);
    added = true;
  }
  return added;
}

export function drawOverview(ctx: CanvasRenderingContext2D, model: OverviewModel, layers: Layers, grid: OverviewGrid, view: DrawArea, sprites?: OverviewSprites): void {
  const { axis, source, layout, columns, chart } = model;
  const groups = layers.groups && model.groups.names.size ? model.groups : undefined;
  const first = Math.max(0, Math.floor((view.left - INSET) / COLUMN_WIDTH));
  const end = Math.min(grid.columnsPerRow, Math.ceil((view.right - INSET) / COLUMN_WIDTH));
  const exportMode = view.labelScale !== undefined;
  const labelScale = view.labelScale ?? view.scale;
  const inverseLabelScale = 1 / labelScale;
  const fontFamily = model.palette.fontFamily || OVERVIEW_FONT_FAMILY;
  const barFont = fontFamily === OVERVIEW_FONT_FAMILY ? BAR_NUMBER_FONT : `700 11px ${fontFamily}`;
  const labelFont = fontFamily === OVERVIEW_FONT_FAMILY ? LABEL_FONT : `500 10px ${fontFamily}`;
  const tickFont = fontFamily === OVERVIEW_FONT_FAMILY ? TICK_FONT : `700 11px ${fontFamily}`;
  const textHeight = LABEL_HEIGHT * 2 * inverseLabelScale;
  const pixelScale = view.pixelScale ?? view.scale;
  const pixelScaleX = view.pixelScaleX ?? pixelScale;
  const pixelOffsetY = view.pixelOffsetY ?? 0;
  const airEdge = airFrameEdge(view.scale, pixelScale);
  const queueSpriteHeights = view.queueSpriteHeights ?? false;
  const groundSkin = sprites?.ribbonSkin.hasGroundArt ? sprites.ribbonSkin : undefined;
  ctx.textBaseline = 'middle';

  const firstRow = Math.max(0, Math.floor(view.top / grid.rowHeight));
  const lastRow = Math.min(grid.rows, Math.ceil(view.bottom / grid.rowHeight));
  let prepareTickLabels = layers.ticks && (exportMode || view.scale >= MIN_TICK_LABEL_SCALE) && !model.tickLabelsReady;
  for (let row = firstRow; row < lastRow; row++) {
    const rowStart = row * grid.columnsPerRow;
    const rowEnd = Math.min(columns.length, rowStart + end);
    const base = baseOf(row, grid);
    for (let i = rowStart + first; i < rowEnd; i++) {
      const column = columns[i];
      const { startTick, endTick, contextStart, contextEnd } = column;
      const tickBase = base + startTick * TICK_HEIGHT;
      const top = tickY(tickBase, endTick);
      const fieldTop = tickY(tickBase, contextEnd);
      const fieldBottom = tickY(tickBase, contextStart);
      const height = fieldBottom - fieldTop;
      const inkTop = Math.max(row * grid.rowHeight, fieldTop - OVERVIEW_MARK_REACH);
      const inkBottom = Math.min((row + 1) * grid.rowHeight, fieldBottom + OVERVIEW_MARK_REACH);
      const margin = Math.max(OVERVIEW_MARK_REACH, textHeight);
      if (Math.min(inkTop, top - textHeight) > view.bottom || Math.max(inkBottom, base + textHeight) < view.top) continue;
      if (prepareTickLabels && column.ribbons.length > 0 && top < view.bottom && base > view.top) {
        model.prepareTickLabels();
        prepareTickLabels = false;
      }
      const x = leftOf(i, grid);
      const low = startTick + (base - view.bottom - margin) / TICK_HEIGHT;
      const high = startTick + (base - view.top + margin) / TICK_HEIGHT;
      const from = Math.max(contextStart, low);
      const to = Math.min(contextEnd, high);

      ctx.fillStyle = FIELD_INK;
      ctx.fillRect(x, fieldTop, FIELD_WIDTH, height);
      if (groups) drawGroupZones(ctx, column.zones, x, tickBase,
        Math.max(startTick, from), Math.min(endTick, to), LANE_WIDTH, TICK_HEIGHT, labelScale, labelFont);
      if (layers.lanes) {
        for (let lane = 1; lane < 16; lane++) {
          ctx.fillStyle = lane % 4 === 0 ? '#34465e' : '#29394e';
          ctx.fillRect(x + lane * LANE_WIDTH - 0.325, fieldTop, 0.65, height);
        }
      }
      ctx.fillStyle = '#526680';
      ctx.fillRect(x, fieldTop, 1, height);
      ctx.fillRect(x + FIELD_WIDTH - 1, fieldTop, 1, height);

      const gridBar = firstIndex(layout.measures, from, atMeasureEnd);
      const sourceFrom = axis.toTick(from);
      const sourceTo = axis.toTick(to);
      const { showBar } = model.columnLayout;
      if (column.continuation) {
        ctx.fillStyle = MEASURE_LINE;
        ctx.fillRect(x, base - 0.65, FIELD_WIDTH, 1.3);
      }
      for (let j = gridBar; j < layout.measures.length; j++) {
        const bar = layout.measures[j];
        if (bar.startTick > to) break;
        const main = bar.startTick >= startTick && bar.startTick < endTick;
        const bottom = tickY(tickBase, bar.startTick);
        if (main && showBar[j]) {
          ctx.fillStyle = MEASURE_LINE;
          ctx.fillRect(x, bottom - 0.65, FIELD_WIDTH, 1.3);
        }
        if (layers.lanes && showBar[j]) {
          const { startTick: sourceStart, endTick: sourceEnd } = source.measures[j];
          const beat = chart.header.resolution / bar.denominator;
          if ((bar.endTick - bar.startTick) * beat / (sourceEnd - sourceStart) * TICK_HEIGHT * view.scale >= 5) {
            ctx.fillStyle = '#42556d';
            const firstBeat = Math.max(1, Math.ceil((sourceFrom - sourceStart) / beat - 1e-7));
            for (let i = firstBeat; ; i++) {
              const tick = sourceStart + i * beat;
              if (tick >= sourceEnd || tick > sourceTo + 1e-7) break;
              const at = axis.toPosition(tick);
              if (at >= from && at <= to) ctx.fillRect(x, tickY(tickBase, at) - 0.4, FIELD_WIDTH, 0.8);
            }
          }
        }
        if (j >= column.firstMeasure && j < column.endMeasure && showBar[j] && layers.density && FIELD_LEFT * labelScale >= 3) {
          const start = tickY(tickBase, Math.max(startTick, bar.startTick));
          const length = Math.min(1, bar.count / 64) * (start - tickY(tickBase, Math.min(endTick, bar.endTick)));
          ctx.fillStyle = bar.count >= 48 ? '#fc9f76' : '#66bacb';
          ctx.fillRect(x - 1.25 * inverseLabelScale, start - length, inverseLabelScale, length);
        }
      }
      ctx.fillStyle = MEASURE_LINE;
      ctx.fillRect(x, top - 0.65, FIELD_WIDTH, 1.3);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, fieldTop, FIELD_WIDTH, height);
      ctx.clip();
      if (groundSkin) ctx.globalCompositeOperation = 'source-over';
      const { ribbons } = column;
      for (const kind of GROUND_RIBBONS) {
        for (let j = 0; j < ribbons.length; j++) {
          if (ribbons[j].kind !== kind) continue;
          if (layers.ticks) drawJudgedRibbon(ctx, ribbons[j], x, tickBase, from, to, labelScale, sprites);
          else drawRibbon(ctx, ribbons[j], x, tickBase, from, to, view.scale, sprites);
        }
        if (layers.judge || groundSkin) continue;
        for (let j = 0; j < ribbons.length; j++) {
          if (ribbons[j].kind === kind) drawRibbonEdges(ctx, ribbons[j], x, tickBase, from, to, labelScale);
        }
      }
      if (groundSkin) drawGroundRibbonGuides(ctx, groundSkin, ribbons, x, tickBase, from, to);
      if (layers.judge) {
        drawRanges(ctx, model, column, x, tickBase, from, to, view);
        drawSpines(ctx, ribbons, x, tickBase, from, to, labelScale);
      }
      if (layers.judge || groundSkin) {
        // Keep the outlines above the overlapping bodies and judgement fills.
        for (let j = 0; j < ribbons.length; j++) drawRibbonEdges(ctx, ribbons[j], x, tickBase, from, to, labelScale);
      }
      for (let j = 0; j < ribbons.length; j++) {
        if (isAirMark(ribbons[j].kind)) drawRibbon(ctx, ribbons[j], x, tickBase, from, to, view.scale, sprites, true);
      }
      if (layers.ticks) drawLongTicks(ctx, column, x, tickBase, from, to, labelScale, exportMode ? labelScale : pixelScale, tickFont, exportMode);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, inkTop, FIELD_WIDTH, inkBottom - inkTop);
      ctx.clip();
      const { marks } = column;
      const clipTop = Math.max(inkTop, view.top);
      const clipBottom = Math.min(inkBottom, view.bottom);
      const firstMark = firstIndex(marks, (tickBase - clipBottom - OVERVIEW_MARK_REACH) / TICK_HEIGHT, atTick);
      const markHigh = (tickBase - clipTop + OVERVIEW_MARK_REACH) / TICK_HEIGHT;
      const firstBody = contextStart < startTick ? Math.max(firstMark, firstIndex(marks, startTick, atTick)) : firstMark;
      const endBody = contextEnd > endTick ? firstIndex(marks, endTick, atTick) : marks.length;
      const firstLater = Math.max(firstMark, endBody);
      const airRibbons = ribbons.length > 0 && isAirMark(ribbons[ribbons.length - 1].kind);
      const airWindows = layers.judge && model.showAir && !!model.ranges;
      // An extension may be offscreen while its notes still reach into the viewport.
      const earlier = contextStart < startTick && view.top < inkBottom && view.bottom > base - OVERVIEW_MARK_REACH;
      const later = contextEnd > endTick && view.bottom > inkTop && view.top < top + OVERVIEW_MARK_REACH;
      if (earlier || later) {
        for (let pass = 0; pass < MARK_LAYERS; pass++) {
          if (pass === AIR_LAYER && (airRibbons || airWindows)) {
            if (earlier && view.bottom > base) {
              drawAirOverlay(ctx, model, column, x, tickBase, from, Math.min(to, startTick), view, airWindows, sprites);
            }
            if (later && view.top < top) {
              drawAirOverlay(ctx, model, column, x, tickBase, Math.max(from, endTick), to, view, airWindows, sprites);
            }
          }
          if (earlier) drawMarkLayer(ctx, marks, pass, firstMark, firstBody, markHigh, x, tickBase,
            pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom, queueSpriteHeights, layers.ticks, sprites);
          if (later) drawMarkLayer(ctx, marks, pass, firstLater, marks.length, markHigh, x, tickBase,
            pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom, queueSpriteHeights, layers.ticks, sprites);
        }
        // One path shades overlapping spill rectangles only once.
        ctx.beginPath();
        let shade = false;
        if (earlier) {
          if (view.bottom > base) {
            ctx.rect(x, base, FIELD_WIDTH, fieldBottom - base);
            shade = true;
          }
          if (view.bottom > fieldBottom) {
            shade = shadeMarkSpill(ctx, marks, firstMark, firstBody, fieldBottom, false, x, tickBase,
              pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom, layers.ticks, sprites) || shade;
          }
          if (view.top < base) {
            shade = shadeMarkSpill(ctx, marks, firstMark, firstBody, base, true, x, tickBase, pixelScale, pixelScaleX, pixelOffsetY, airEdge,
              clipTop, clipBottom, layers.ticks, sprites) || shade;
          }
        }
        if (later) {
          if (view.top < top) {
            ctx.rect(x, fieldTop, FIELD_WIDTH, top - fieldTop);
            shade = true;
          }
          if (view.top < fieldTop) {
            shade = shadeMarkSpill(ctx, marks, firstLater, marks.length, fieldTop, true, x, tickBase,
              pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom, layers.ticks, sprites) || shade;
          }
          if (view.bottom > top) {
            shade = shadeMarkSpill(ctx, marks, firstLater, marks.length, top, false, x, tickBase, pixelScale, pixelScaleX, pixelOffsetY, airEdge,
              clipTop, clipBottom, layers.ticks, sprites) || shade;
          }
        }
        if (shade) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = CONTEXT_SHADE;
          ctx.fill();
        }
      }

      for (let pass = 0; pass < MARK_LAYERS; pass++) {
        if (pass === AIR_LAYER && (airRibbons || airWindows)) {
          drawAirOverlay(ctx, model, column, x, tickBase, Math.max(from, startTick), Math.min(to, endTick), view, airWindows, sprites);
        }
        drawMarkLayer(ctx, marks, pass, firstBody, endBody, markHigh, x, tickBase,
          pixelScale, pixelScaleX, pixelOffsetY, airEdge, clipTop, clipBottom, queueSpriteHeights, layers.ticks, sprites);
      }
      ctx.restore();
      ctx.globalAlpha = 1;

      if (groups) {
        drawGroupMembers(ctx, groups, chart, column.marks, firstIndex(column.marks, Math.max(startTick, low), atTick),
          Math.min(endTick, high), x, tickBase, LANE_WIDTH, TICK_HEIGHT, labelScale);
      }
      view.comparison?.draw(ctx, column, x, tickBase, FIELD_WIDTH, labelScale);
      if (layers.rhythm || layers.measures || layers.tempo || layers.density) {
        ctx.save();
        ctx.scale(inverseLabelScale, inverseLabelScale);
        if (layers.rhythm) drawRhythm(ctx, model, column, x + FIELD_WIDTH, tickBase, low, high, labelScale, labelFont, exportMode);
        if (layers.measures || layers.tempo || layers.density) {
          drawLeftLabels(ctx, model, column, layers, x, tickBase, Math.max(column.firstMeasure, gridBar), low, high,
            labelScale, barFont, labelFont, exportMode);
        }
        ctx.restore();
      }
    }
  }
}

export interface OverviewMarkBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const ribbonPick = { lane: 0, width: 0 };

function hitsRibbon(ribbon: OverviewRibbon, tick: number, lane: number): boolean {
  const j = firstIndex(ribbon.points, tick, atTick);
  const a = ribbon.points[j - 1];
  const b = ribbon.points[j];
  if (!a || !b || b.resTick <= a.resTick) return false;
  const u = (tick - a.resTick) / (b.resTick - a.resTick);
  const start = a.lane + (b.lane - a.lane) * u;
  const width = a.width + (b.width - a.width) * u;
  ribbonPick.lane = start;
  ribbonPick.width = width;
  return Math.abs(lane - start - width / 2) <= ribbonWidth(ribbon.kind, width) / 2;
}

function addAttachedAir(hits: OverviewHitStack, marks: readonly OverviewMark[]): void {
  const count = hits.count;
  for (let i = 0; i < count; i++) {
    const head = hits.markAt(i);
    if (head.style !== 'head' || (head.kind !== 'TAP' && head.kind !== 'EXTAP')) continue;
    // The arrow is raised above its head, but shares the head's exact chart position.
    for (let j = firstIndex(marks, head.resTick, atTick); j < marks.length; j++) {
      const arrow = marks[j];
      if (arrow.resTick !== head.resTick) break;
      if (arrow.style === 'arrow' && arrow.height > 0 && arrow.lane === head.lane && arrow.width === head.width) hits.add(arrow, -1);
    }
  }
}

export function hitOverview(model: OverviewModel, x: number, y: number, grid: OverviewGrid, scale: number,
  pixelScale = scale, pixelScaleX = pixelScale, pixelOffsetY = 0, sprites?: OverviewSprites, touch = false, ticks = false,
  hitColumn?: { index: number }, hits?: OverviewHitStack): {
  resTick: number;
  mark?: OverviewMark;
} | null {
  hits?.reset();
  const row = Math.floor(y / grid.rowHeight);
  const slot = Math.floor((x - INSET) / COLUMN_WIDTH);
  if (row < 0 || row >= grid.rows || slot < 0 || slot >= grid.columnsPerRow) return null;
  const index = row * grid.columnsPerRow + slot;
  const column = model.columns[index];
  if (!column) return null;
  const field = leftOf(index, grid);
  const lane = (x - field) / LANE_WIDTH;
  const base = baseOf(row, grid) + column.startTick * TICK_HEIGHT;
  const resTick = (base - y) / TICK_HEIGHT;
  if (lane < 0 || lane >= 16) return null;
  const inkTop = Math.max(row * grid.rowHeight, tickY(base, column.contextEnd) - OVERVIEW_MARK_REACH);
  const inkBottom = Math.min((row + 1) * grid.rowHeight, tickY(base, column.contextStart) + OVERVIEW_MARK_REACH);
  if (y < inkTop || y > inkBottom) return null;
  if (hitColumn) hitColumn.index = index;
  const slop = touch ? Math.min(8, 3 / scale) : 0;
  const airEdge = airFrameEdge(scale, pixelScale);
  let best: OverviewMark | undefined;
  let distance = Infinity;
  let priority = 0;
  const margin = (slop + OVERVIEW_MARK_REACH) / TICK_HEIGHT;
  const low = resTick - margin;
  const high = resTick + margin;
  for (let i = firstIndex(column.marks, low, atTick); i < column.marks.length; i++) {
    const mark = column.marks[i];
    if (mark.resTick > high) break;
    if (mark.height <= 0 || (ticks && mark.rung)) continue;
    const { left, top, width, height, shear, outline, sprite, inkLeft, inkRight, inkTop: markTop, inkBottom: markBottom,
      edge, side } =
      layoutMarkPaint(mark, field, tickY(base, mark.resTick), pixelScale, pixelScaleX, pixelOffsetY, airEdge, sprites);
    const stroke = outline / 2;
    if (width <= 0 || markTop >= inkBottom || markBottom <= inkTop) continue;
    const dy = y - top - height / 2;
    const delta = Math.abs(dy);
    const v = (y - top) / height;
    const dx = x - left - width / 2;
    const arrow = mark.style === 'arrow';
    let ink: boolean;
    let emptyFrame = false;
    const airFrame = mark.framesNote && isAirAction(mark);
    if (arrow) {
      if (y < markTop || y > markBottom || x < inkLeft || x > inkRight) continue;
      ink = sprite ? spriteContains(sprite, 0.5 + (dx - (1 - v) * shear) / width, v)
        : arrowContains(mark, dx + width / 2, v, width, height, shear, stroke);
    } else {
      const touchWidth = mark.style === 'checkpoint' ? width : mark.width * LANE_WIDTH;
      if (Math.abs(dx) > (touch ? touchWidth : width) / 2 || delta > height / 2 + slop) continue;
      if (sprite && (sprite.frame || mark.kind === 'MINE')) ink = spriteContains(sprite, 0.5 + dx / width, v);
      else if (mark.framesNote) {
        const inside = delta <= height / 2 && Math.abs(dx) <= width / 2;
        ink = inside && (height / 2 - delta <= edge || width / 2 - Math.abs(dx) <= side);
        emptyFrame = !!airFrame && inside && !ink;
      } else {
        const radius = !sprite && mark.style !== 'checkpoint' && mark.kind !== 'MINE'
          ? barRadius(width, height, pixelScale) : 0;
        const cornerX = Math.max(0, Math.abs(dx) - width / 2 + radius);
        const cornerY = Math.max(0, delta - height / 2 + radius);
        ink = cornerX * cornerX + cornerY * cornerY <= radius * radius;
      }
    }
    if (!ink && !emptyFrame && (arrow || (mark.framesNote && !airFrame) || !touch)) continue;
    const body = mark.resTick >= column.startTick && mark.resTick < column.endTick;
    const rank = ink ? 2 + markLayer(mark) + (body ? MARK_LAYERS : 0) : emptyFrame ? 0.5 : 1;
    if (ink || emptyFrame) hits?.add(mark, rank, delta, true);
    if (rank > priority || (rank === priority && delta <= distance)) {
      best = mark;
      distance = delta;
      priority = rank;
    }
  }
  if (hits) addAttachedAir(hits, column.marks);
  const frontMark = best && (!ticks || priority > 1) ? best : undefined;
  if (frontMark && !hits) return { resTick: frontMark.resTick, mark: frontMark };
  if (y < tickY(base, column.contextEnd) || y > tickY(base, column.contextStart)) {
    return best ? hits?.finish(best.resTick, best) ?? { resTick: best.resTick, mark: best } : null;
  }
  let body: OverviewRibbon | undefined;
  let bodyTick = resTick;
  let bodyLane = 0;
  let bodyWidth = 0;
  let firstRung: OverviewRung | undefined;
  let touchRung: OverviewRung | undefined;
  let touchGap = Infinity;
  for (let i = column.ribbons.length - 1; i >= 0; i--) {
    const ribbon = column.ribbons[i];
    const tail = ribbon.judgements.endPosition;
    const picksEnd = ribbon.judgements.idleTicks > 0 && tail <= column.contextEnd &&
      Math.abs(tail - resTick) * TICK_HEIGHT <= Math.max(0.8, 1 / scale);
    const at = picksEnd ? tail : resTick;
    const snaps = at !== resTick;
    const direct = hits && snaps && hitsRibbon(ribbon, resTick, lane);
    if (direct) hits.add(hits.body(ribbon, resTick, ribbonPick.lane, ribbonPick.width), 0);
    if (!hitsRibbon(ribbon, at, lane)) continue;
    const { lane: start, width } = ribbonPick;
    if (ticks) {
      const rungs = ribbon.rungs;
      const heightLimit = rungHeightLimit(scale, pixelScale, isAirMark(ribbon.kind));
      const reach = (4 + slop) / TICK_HEIGHT;
      for (let k = firstIndex(rungs, Math.max(column.contextStart, resTick - reach), atTick); k < rungs.length; k++) {
        const rung = rungs[k];
        if (rung.resTick > Math.min(resTick + reach, column.contextEnd)) break;
        const inset = rungInset(rung, scale);
        if (lane < rung.lane + inset || lane > rung.lane + rung.width - inset) continue;
        const gap = Math.abs(rung.resTick - resTick) * TICK_HEIGHT - Math.min(rung.maxHeight, heightLimit) / 2;
        if (gap <= 0) {
          if (!hits) return { resTick: rung.resTick, mark: rung.mark };
          firstRung ??= rung;
          if (!snaps || direct) hits.add(rung.mark, 1.5);
          break;
        }
        if (gap <= slop && gap < touchGap) {
          touchRung = rung;
          touchGap = gap;
        }
      }
    }
    if (hits && !snaps) hits.add(hits.body(ribbon, at, start, width), 0);
    if (!body) {
      body = ribbon;
      bodyTick = at;
      bodyLane = start;
      bodyWidth = width;
    }
    if (!ticks && !hits) break;
  }
  const mark = frontMark ?? firstRung?.mark ?? best ?? touchRung?.mark;
  if (mark) return hits?.finish(mark.resTick, mark) ?? { resTick: mark.resTick, mark };
  if (body) return hits ? hits.finish(bodyTick, hits.body(body, bodyTick, bodyLane, bodyWidth))
    : { resTick: bodyTick, mark: { resTick: bodyTick, lane: bodyLane, width: bodyWidth, kind: body.kind, style: 'checkpoint',
      tickIndex: -1, color: body.color, height: 1.6, longJudgements: body.judgements } };
  if (hits) return hits.finish(resTick);
  return { resTick };
}

export function overviewMarkBounds(mark: OverviewMark, column: OverviewColumn, index: number, grid: OverviewGrid,
  scale: number, pixelScale: number, pixelScaleX: number, pixelOffsetY: number, sprites: OverviewSprites, ticks: boolean,
  bounds: OverviewMarkBounds): void {
  const row = Math.floor(index / grid.columnsPerRow);
  const field = leftOf(index, grid);
  const base = baseOf(row, grid) + column.startTick * TICK_HEIGHT;
  const y = tickY(base, mark.resTick);
  const rung = ticks ? mark.rung : undefined;
  if (rung) {
    const inset = rungInset(rung, scale);
    const half = Math.min(rung.maxHeight, rungHeightLimit(scale, pixelScale, isAirMark(mark.kind))) / 2;
    bounds.left = field + (rung.lane + inset) * LANE_WIDTH;
    bounds.right = field + (rung.lane + rung.width - inset) * LANE_WIDTH;
    bounds.top = y - half;
    bounds.bottom = y + half;
  } else if (mark.tickIndex < 0 && mark.style === 'checkpoint') {
    const span = ribbonWidth(mark.kind, mark.width);
    bounds.left = field + (mark.lane + (mark.width - span) / 2) * LANE_WIDTH;
    bounds.right = bounds.left + span * LANE_WIDTH;
    bounds.top = y - mark.height / 2;
    bounds.bottom = y + mark.height / 2;
  } else {
    const paint = layoutMarkPaint(mark, field, y, pixelScale, pixelScaleX, pixelOffsetY, airFrameEdge(scale, pixelScale), sprites);
    bounds.left = paint.inkLeft;
    bounds.right = paint.inkRight;
    bounds.top = paint.inkTop;
    bounds.bottom = paint.inkBottom;
  }
  const reach = rung ? 0 : OVERVIEW_MARK_REACH;
  bounds.left = Math.max(field, bounds.left);
  bounds.right = Math.min(field + FIELD_WIDTH, bounds.right);
  bounds.top = Math.max(row * grid.rowHeight, tickY(base, column.contextEnd) - reach, bounds.top);
  bounds.bottom = Math.min((row + 1) * grid.rowHeight, tickY(base, column.contextStart) + reach, bounds.bottom);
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
