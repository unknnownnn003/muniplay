import {
  JUDGE_RANGE_BOUNDS, SPACE, JudgeRangeKind, buildChartLayout, buildJudgeRanges, findChartColumn,
  type AirDirection, type BpmChange, type ChartData, type ChartLayout, type JudgeRangeTable, type NoteData,
  type PlayOptions,
} from '@muniplay/core';
import type { OverviewNoteSkin } from '../store.js';
import { OverviewAxis } from './chart-overview-axis.js';
import { BeatScale, overviewBpmSegments } from './chart-overview-bpm.js';
import { OverviewColumnLayout, type OverviewColumnSpan } from './chart-overview-columns.js';
import { isAirRange, layoutAirTracks, layoutGroundFills, rangeBands, type OverviewRange } from './chart-overview-ranges.js';
import { buildOverviewGroups, type GroupZone, type OverviewGroups } from './chart-overview-groups.js';
import { OverviewRhythm } from './chart-overview-rhythm.js';

export type { OverviewColumnSpan } from './chart-overview-columns.js';

export type MarkKind = 'TAP' | 'EXTAP' | 'FLICK' | 'HOLD' | 'SLIDE' | 'AIR' | 'AIR_HOLD' | 'AIR_SLIDE' | 'AIR_CRUSH' | 'MINE';
export const TICK_HEIGHT = 1.5;
export const LANE_WIDTH = 9;
export const AIR_ARROW_HEIGHT = 16;
export const AIR_CHEVRON_RISE = 0.44;
export const AIR_CHEVRON_THICKNESS = 1 - AIR_CHEVRON_RISE;
export const OVERVIEW_MARK_REACH = 27;
const TICK_LABEL_HEIGHT = 13;
export const TICK_ICON_SIZE = 7;
export const TICK_ICON_GAP = 3;
export const TICK_TOTAL_DIGIT_WIDTH = 6;
const TICK_TOTAL_END_PAD = 1;
export const MIN_TICK_LABEL_SCALE = 0.5;
const TICK_LABEL_SCALES = [MIN_TICK_LABEL_SCALE, 0.6, 0.7, 0.8, 1, 1.25, 1.6];
// Keep the canvas stack in sync with --font-ui in tokens.css.
export const OVERVIEW_FONT_FAMILY = "'Plus Jakarta Sans', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Noto Sans SC', 'Segoe UI', system-ui, -apple-system, sans-serif";
const OFFICIAL_HEIGHT = 9;

interface LanePoint {
  /** A position on the OverviewAxis, like every other tick in the overview unless it says otherwise. */
  readonly resTick: number;
  readonly lane: number;
  readonly width: number;
}

export interface OverviewMark extends LanePoint {
  readonly kind: MarkKind;
  readonly tickIndex: number;
  /** Only for ends without a judge tick. */
  readonly timelineId?: number;
  readonly direction?: AirDirection;
  readonly style: 'head' | 'arrow' | 'checkpoint' | 'tail';
  readonly color?: string;
  readonly firstCrush?: boolean;
  /** The end of a Hold or Slide that carries an Air. The game draws it green and does not judge it. */
  readonly airTail?: boolean;
  /** A visible joint inside a Slide. It only bends the path; the hand stays down. */
  readonly relay?: boolean;
  /** The head of an EX Hold or Slide. It looks like an ExTap but lies under single notes. */
  readonly longHead?: boolean;
  height: number;
  above?: number;
  arrowWidth?: number;
  arrowShear?: number;
  arrowOffset?: number;
  darkEdge?: boolean;
  /** A hollow air mark that shares its spot with a ground note. */
  framesNote?: boolean;
  longJudgements?: LongJudgements;
  rung?: OverviewRung;
}

interface LongJudgements {
  readonly note: NoteData;
  readonly scored: readonly OverviewMark[];
  readonly startPosition: number;
  readonly endPosition: number;
  readonly count: number;
  readonly text: string;
  readonly onlyStart: boolean;
  readonly startTick: number;
  readonly endTick: number;
  readonly minGap: number;
  readonly maxGap: number;
  readonly idleTicks: number;
  readonly tail?: OverviewMark;
}

export interface OverviewRung extends LanePoint {
  readonly mark: OverviewMark;
  readonly maxHeight: number;
}

export interface OverviewRibbon {
  readonly kind: 'HOLD' | 'SLIDE' | 'AIR_HOLD' | 'AIR_SLIDE';
  readonly points: readonly LanePoint[];
  readonly judgements: LongJudgements;
  readonly rungs: readonly OverviewRung[];
  /** Last judged position of a Hold or Slide whose tail is not judged. */
  readonly idleFrom?: number;
  readonly color?: string;
  readonly textureV?: Float64Array;
  readonly hideGuide?: boolean;
  readonly arrow?: OverviewMark;
  /** Sweeps back and forth so tightly that full-strength edges would merge into a bright block. */
  readonly zigzag?: boolean;
}

function isZigzag(points: readonly LanePoint[]): boolean {
  let travel = 0;
  for (let i = 1; i < points.length; i++) travel += Math.abs(points[i].lane - points[i - 1].lane);
  const length = points[points.length - 1].resTick - points[0].resTick;
  return points.length > 4 && travel * LANE_WIDTH > 4 * length * TICK_HEIGHT;
}

export function isAirMark(kind: MarkKind): boolean {
  return kind === 'AIR' || kind === 'AIR_HOLD' || kind === 'AIR_SLIDE' || kind === 'AIR_CRUSH';
}

export function nominalMarkHeight(kind: MarkKind, style: OverviewMark['style'], skin: OverviewNoteSkin): number {
  if (style === 'checkpoint') return 1.6;
  if (style === 'arrow') return AIR_ARROW_HEIGHT;
  if (kind === 'AIR_CRUSH') return skin === 'official' ? 7 : 5;
  if (kind === 'MINE') return OFFICIAL_HEIGHT;
  return skin === 'official' ? OFFICIAL_HEIGHT : 7;
}

/** The notes to press. In the game these have a white line inside, unlike the ends and joints of long notes. */
export function isPressed({ kind, style }: OverviewMark): boolean {
  return style === 'head' && (kind === 'TAP' || kind === 'EXTAP' || kind === 'FLICK' || kind === 'HOLD' || kind === 'SLIDE');
}

export const arrowSpan = (width: number) => Math.min(width * 0.92, 6);
export const markAnchor = (mark: OverviewMark) => mark.lane + mark.width / 2 + (mark.arrowOffset ?? 0);
export const markCenter = (mark: OverviewMark) => markAnchor(mark) + (mark.arrowShear ?? 0) / 2;

const ARROW_BASE_LANES = [1, 2, 3, 4, 6, 6, 8, 8, 16, 16, 16, 16, 16, 16, 16, 16];
const ARROW_HALF_X = [1.3, 2, 3.8, 5.5, 8.3, 8.3, 12, 12, 27.3, 27.3, 27.3, 27.3, 27.3, 27.3, 27.3, 27.3];
export const ARROW_TILT_X = 10.4;
export const ARROW_TILT_Y = 15.495;

export const arrowDown = ({ direction }: OverviewMark) => direction === 'ADW' || direction === 'ADL' || direction === 'ADR';
export const arrowMirrored = ({ direction }: OverviewMark) => direction === 'AUL' || direction === 'ADR';
export const arrowTilted = ({ direction }: OverviewMark) =>
  direction === 'AUL' || direction === 'AUR' || direction === 'ADL' || direction === 'ADR';

export function arcadeArrowBodySpan(width: number): number {
  const i = Math.max(0, Math.min(15, Math.round(width) - 1));
  return 2 * ARROW_HALF_X[i] / SPACE.LANE_WIDTH * width / ARROW_BASE_LANES[i];
}

/** Back to front, as in the game's layer table (docs/SPECIFICATION.md). */
const RIBBON_ORDER: readonly OverviewRibbon['kind'][] = ['HOLD', 'SLIDE', 'AIR_SLIDE', 'AIR_HOLD'];

export function ribbonWidth(kind: MarkKind, width: number): number {
  if (kind === 'AIR_HOLD' || kind === 'AIR_SLIDE') return width * 0.75;
  return width;
}

export interface OverviewColumn extends OverviewColumnSpan {
  readonly marks: OverviewMark[];
  readonly ribbons: OverviewRibbon[];
  readonly zones: readonly GroupZone[];
  readonly ranges: OverviewRange[];
  readonly tempoLabels: TempoLabel[];
  readonly tickLabels: TickLabel[];
}

interface TickLabel {
  readonly ribbon: OverviewRibbon;
  readonly resTick: number;
  readonly left: number;
  readonly width: number;
  readonly minScale: number;
  readonly inside: boolean;
}

interface TempoLabel {
  readonly resTick: number;
  readonly measure: number;
  readonly text: string;
  readonly compact: string;
}

export function firstIndex<T>(items: ArrayLike<T>, value: number, key: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(items[mid]) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const atTick = (item: { resTick: number }) => item.resTick;
export const atMeasureEnd = (item: { endTick: number }) => item.endTick;
const atContextEnd = (column: OverviewColumnSpan) => column.contextEnd;

function arrowShiftAt(mark: OverviewMark, y: number): number {
  const bottom = (mark.above ?? mark.height / 2) - mark.height / 2;
  return mark.arrowShear! * (y - bottom) / mark.height;
}

function fitArrowSpans(marks: readonly OverviewMark[], skin: OverviewNoteSkin): void {
  const chord: OverviewMark[] = [];
  for (let i = 0; i < marks.length;) {
    const tick = marks[i].resTick;
    chord.length = 0;
    do {
      const mark = marks[i];
      if (mark.style === 'arrow') {
        mark.arrowOffset = undefined;
        const center = mark.lane + mark.width / 2;
        const tilted = arrowTilted(mark);
        const span = tilted || skin === 'official' ? arcadeArrowBodySpan(mark.width) : arrowSpan(mark.width);
        let shift = tilted ? mark.height * ARROW_TILT_X / (ARROW_TILT_Y * LANE_WIDTH) : 0;
        const mirror = arrowMirrored(mark);
        if (center > 0 && center < 16) {
          shift = Math.min(shift, Math.max(0, (mirror ? center : 16 - center) - span / 2));
        }
        mark.arrowShear = mirror ? -shift : shift;
        mark.arrowWidth = span + shift;
        if (mark.height > 0) chord.push(mark);
      }
      i++;
    } while (i < marks.length && marks[i].resTick === tick);
    if (chord.length < 2) continue;
    chord.sort((a, b) => markAnchor(a) - markAnchor(b) || Number(arrowMirrored(b)) - Number(arrowMirrored(a)));
    let left = 0;
    for (let from = 0; from < chord.length;) {
      const center = markAnchor(chord[from]);
      let to = from + 1;
      let widest = 0;
      while (to < chord.length && markAnchor(chord[to]) === center) to++;
      if (to > from + 1) {
        for (let j = from; j < to; j++) widest = Math.max(widest, chord[j].arrowWidth! - Math.abs(chord[j].arrowShear!));
        const right = to < chord.length ? (center + markAnchor(chord[to])) / 2 : 16;
        const lo = Math.max(left, center - widest / 2);
        const hi = Math.min(right, center + widest / 2);
        const slot = Math.max(0, hi - lo) / (to - from);
        for (let j = from; j < to; j++) {
          const mark = chord[j];
          const shear = Math.sign(mark.arrowShear!) * Math.min(Math.abs(mark.arrowShear!), slot * 0.27);
          mark.arrowOffset = lo + (j - from + 0.5) * slot - center - shear / 2;
          mark.arrowWidth = Math.min(slot * 0.94, mark.arrowWidth! - Math.abs(mark.arrowShear!) + Math.abs(shear));
          mark.arrowShear = shear;
        }
      }
      left = to < chord.length ? (center + markAnchor(chord[to])) / 2 : 16;
      from = to;
    }
    for (let j = 1; j < chord.length; j++) {
      const a = chord[j - 1];
      const b = chord[j];
      const gap = markAnchor(b) - markAnchor(a);
      if (gap <= 0) continue;
      const aY = a.above ?? a.height / 2;
      const bY = b.above ?? b.height / 2;
      const low = Math.max(aY - a.height / 2, bY - b.height / 2);
      const high = Math.min(aY + a.height / 2, bY + b.height / 2);
      if (high <= low) continue;
      const aBody = a.arrowWidth! - Math.abs(a.arrowShear!);
      const bBody = b.arrowWidth! - Math.abs(b.arrowShear!);
      const closing = Math.max(arrowShiftAt(a, low) - arrowShiftAt(b, low), arrowShiftAt(a, high) - arrowShiftAt(b, high));
      const half = (aBody + bBody) / 2;
      if (half + closing <= gap) continue;
      // Inward shears alone can cross in tight chords. Keep enough room for both arrowheads.
      const sweep = gap - Math.min(gap * 0.5, half * 0.3);
      const shearFit = closing > sweep ? sweep / closing : 1;
      const available = 1.92 * (gap - closing * shearFit);
      const aWidth = Math.min(aBody, Math.max(available / 2, available - bBody));
      const bWidth = Math.min(bBody, available - aWidth);
      a.arrowShear! *= shearFit;
      b.arrowShear! *= shearFit;
      a.arrowWidth = aWidth + Math.abs(a.arrowShear!);
      b.arrowWidth = bWidth + Math.abs(b.arrowShear!);
    }
  }
}

/** Room for the frame above and below the note inside it. */
export const CRUSH_FRAME = 1.5;

export function isAirAction(mark: OverviewMark): boolean {
  return (mark.kind === 'AIR_HOLD' || mark.kind === 'AIR_SLIDE') && (mark.style === 'head' || mark.style === 'tail');
}

function fitFrame(marks: readonly OverviewMark[], index: number, action = false): void {
  const bar = marks[index];
  bar.framesNote = false;
  let height = bar.height;
  let groundHeight = 0;
  let innerFrame = 0;
  for (let i = firstIndex(marks, bar.resTick - OFFICIAL_HEIGHT / TICK_HEIGHT, atTick); i < marks.length; i++) {
    const note = marks[i];
    const gap = Math.abs(note.resTick - bar.resTick) * TICK_HEIGHT;
    if (note.resTick > bar.resTick && gap >= OFFICIAL_HEIGHT) break;
    if (note.lane >= bar.lane + bar.width || bar.lane >= note.lane + note.width) continue;
    if (action && gap === 0 && note.kind === 'AIR_CRUSH' && note.framesNote) innerFrame = Math.max(innerFrame, note.height);
    if (isAirMark(note.kind) || note.style === 'checkpoint' || gap >= (note.height + bar.height) / 2) continue;
    bar.framesNote = true;
    if (gap < TICK_HEIGHT) groundHeight = Math.max(groundHeight, note.height);
  }
  if (groundHeight) height = action ? groundHeight + 2 * CRUSH_FRAME : Math.max(height, groundHeight + 2 * CRUSH_FRAME);
  if (innerFrame) {
    bar.framesNote = true;
    height = Math.max(height, innerFrame + 4 * CRUSH_FRAME);
  }
  if (action && bar.framesNote) height = Math.max(height, 3 * CRUSH_FRAME);
  bar.height = height;
}

function frameActionChords(marks: readonly OverviewMark[]): void {
  const chord: OverviewMark[] = [];
  for (let i = 0; i < marks.length; i++) {
    if (!isAirAction(marks[i])) continue;
    const tick = marks[i].resTick;
    chord.length = 0;
    for (; marks[i]?.resTick === tick; i++) {
      if (!isAirAction(marks[i])) continue;
      fitFrame(marks, i, true);
      chord.push(marks[i]);
    }
    i--;
    chord.sort((a, b) => a.lane - b.lane);
    for (let first = 0; first < chord.length;) {
      let end = first;
      let right = chord[first].lane;
      let framedHeight = 0;
      do {
        const bar = chord[end++];
        right = Math.max(right, bar.lane + bar.width);
        if (bar.framesNote) framedHeight = Math.max(framedHeight, bar.height);
      } while (end < chord.length && chord[end].lane <= right);
      if (framedHeight) {
        for (let j = first; j < end; j++) {
          chord[j].height = framedHeight;
          chord[j].framesNote = true;
        }
      }
      first = end;
    }
  }
}

function fitMarks(marks: readonly OverviewMark[], skin: OverviewNoteSkin): void {
  for (const mark of marks) {
    mark.height = nominalMarkHeight(mark.kind, mark.style, skin);
    if (mark.style === 'arrow') mark.above = undefined;
  }
  fitArrowSpans(marks, skin);
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i];
    if (a.style === 'checkpoint' || a.style === 'arrow') continue;
    for (let j = i + 1; j < marks.length; j++) {
      const b = marks[j];
      const gap = (b.resTick - a.resTick) * TICK_HEIGHT;
      if (gap >= OFFICIAL_HEIGHT + 1.5) break;
      // Less than one tick apart is one moment to the player, however the chart wrote it.
      if (gap < TICK_HEIGHT || b.style === 'checkpoint' || b.style === 'arrow' || isAirMark(a.kind) !== isAirMark(b.kind) ||
        a.lane >= b.lane + b.width || b.lane >= a.lane + a.width) continue;
      const height = gap - Math.min(1.5, gap / 4);
      a.height = Math.min(a.height, height);
      b.height = Math.min(b.height, height);
    }
  }

  for (let i = 0; i < marks.length; i++) if (marks[i].kind === 'AIR_CRUSH') fitFrame(marks, i);

  for (const arrow of marks) {
    if (arrow.style !== 'arrow') continue;
    const span = arrow.arrowWidth ?? arrowSpan(arrow.width);
    const left = markCenter(arrow) - span / 2;
    const right = left + span;
    let start = 0;
    for (let i = firstIndex(marks, arrow.resTick, atTick); i < marks.length; i++) {
      const mark = marks[i];
      if (mark.resTick !== arrow.resTick) break;
      if (mark.style === 'arrow' || mark.style === 'checkpoint' || mark.lane >= right || mark.lane + mark.width <= left) continue;
      start = Math.max(start, mark.height / 2);
    }
    arrow.above = start || 7;
  }
  // Later arrows already have their final bases when the earlier ones are fitted.
  for (let j = marks.length - 1; j >= 0; j--) {
    const arrow = marks[j];
    if (arrow.style !== 'arrow') continue;
    const span = arrow.arrowWidth ?? arrowSpan(arrow.width);
    const left = markCenter(arrow) - span / 2;
    const right = left + span;
    const start = arrow.above!;
    let end = Infinity;
    for (let i = j + 1; i < marks.length; i++) {
      const mark = marks[i];
      const gap = (mark.resTick - arrow.resTick) * TICK_HEIGHT;
      if (gap > OVERVIEW_MARK_REACH + 7) break;
      if (mark.style === 'checkpoint') continue;
      const arrowMark = mark.style === 'arrow';
      const width = arrowMark ? mark.arrowWidth ?? arrowSpan(mark.width) : mark.width;
      const markLeft = markCenter(mark) - width / 2;
      if (markLeft >= right || markLeft + width <= left) continue;
      if (gap >= TICK_HEIGHT && !arrowMark) end = Math.min(end, gap - mark.height / 2);
      if (gap >= TICK_HEIGHT && arrowMark && mark.height > 0) end = Math.min(end, gap + mark.above! - mark.height / 2);
    }
    const space = Math.max(0, end - start);
    const gap = Math.min(0.5, space / 8);
    arrow.height = Math.min(AIR_ARROW_HEIGHT, space - 2 * gap);
    arrow.above = start + gap + arrow.height / 2;
    // Keep the chord's fitted footprint inside the bounds used to check later notes.
    const shear = arrow.arrowShear ?? 0;
    const finalShear = Math.min(Math.abs(shear), arrow.height * ARROW_TILT_X / (ARROW_TILT_Y * LANE_WIDTH));
    arrow.arrowShear = Math.sign(shear) * finalShear;
    arrow.arrowWidth = span - Math.abs(shear) + finalShear;
  }
  frameActionChords(marks);
}

function setTempoLabels(column: OverviewColumn, layout: ChartLayout, bpms: readonly BpmChange[],
  showBar: readonly boolean[]): void {
  let bpmIndex = firstIndex(bpms, column.startTick, atTick);
  let measureIndex = column.firstMeasure + Number(!!column.continuation);
  while (measureIndex < column.endMeasure || bpmIndex < bpms.length) {
    const bpm = bpms[bpmIndex];
    const bar = layout.measures[measureIndex];
    const bpmTick = bpm?.resTick ?? Infinity;
    const meterTick = measureIndex < column.endMeasure ? bar.startTick : Infinity;
    const resTick = Math.min(bpmTick, meterTick);
    if (resTick >= column.endTick) break;
    const parts: string[] = [];
    let compact = '';
    if (bpmTick === resTick) {
      compact = String(+bpm.bpm.toFixed(2));
      parts.push(`BPM ${compact}`);
      bpmIndex++;
    }
    let meter = '';
    if (meterTick === resTick) {
      const prev = layout.measures[measureIndex - 1];
      if (showBar[measureIndex] && (!prev || prev.numerator !== bar.numerator || prev.denominator !== bar.denominator)) {
        meter = `${bar.numerator}/${bar.denominator}`;
      }
      measureIndex++;
    }
    if (meter) parts.push(meter);
    if (parts.length) column.tempoLabels.push({
      resTick, measure: measureIndex - 1, text: parts.join(' · '), compact: compact || parts[0],
    });
  }
}

function ribbonPointAt(points: readonly LanePoint[], resTick: number): LanePoint {
  const i = firstIndex(points, resTick, atTick);
  const b = points[i];
  const a = points[i - 1];
  if (!a || !b || b.resTick === a.resTick) return b ?? a;
  const u = (resTick - a.resTick) / (b.resTick - a.resTick);
  return { resTick, lane: a.lane + (b.lane - a.lane) * u, width: a.width + (b.width - a.width) * u };
}

function summarizeLong(note: NoteData, marks: readonly OverviewMark[], scored: readonly OverviewMark[],
  chart: ChartData, axis: OverviewAxis, startPosition: number, endPosition: number): LongJudgements {
  let minGap = Infinity;
  let maxGap = 0;
  for (let i = 1; i < scored.length; i++) {
    const gap = chart.judgeTicks[scored[i].tickIndex].resTick - chart.judgeTicks[scored[i - 1].tickIndex].resTick;
    minGap = Math.min(minGap, gap);
    maxGap = Math.max(maxGap, gap);
  }
  const last = scored[scored.length - 1];
  const endTick = axis.toTick(endPosition);
  const idleTicks = last ? Math.max(0, endTick - chart.judgeTicks[last.tickIndex].resTick) : 0;
  const onlyStart = scored.length === 1 && last.resTick === startPosition;
  const judgements = { note, scored, startPosition, endPosition, count: scored.length, text: String(scored.length),
    onlyStart, startTick: axis.toTick(startPosition), endTick, minGap, maxGap, idleTicks,
    tail: marks.find(mark => mark.style === 'tail') };
  for (const mark of marks) mark.longJudgements = judgements;
  return judgements;
}

function buildRibbon(note: NoteData, kind: OverviewRibbon['kind'], points: readonly LanePoint[], marks: readonly OverviewMark[],
  chart: ChartData, axis: OverviewAxis, color?: string): OverviewRibbon {
  const scored = marks.filter(mark => chart.judgeTicks[mark.tickIndex]?.countsInTotal);
  const rungs: OverviewRung[] = [];
  for (let i = 0; i < scored.length; i++) {
    const mark = scored[i];
    const prev = scored[i - 1];
    const next = scored[i + 1];
    if (mark.style !== 'checkpoint') continue;
    // The judge samples in chart ticks. The visible ribbon interpolates in time.
    const { lane, width } = ribbonPointAt(points, mark.resTick);
    const span = ribbonWidth(kind, width);
    const gap = Math.min(mark.resTick - (prev?.resTick ?? -Infinity), (next?.resTick ?? Infinity) - mark.resTick);
    mark.rung = { mark, resTick: mark.resTick, lane: lane + (width - span) / 2, width: span,
      maxHeight: Math.min(8, Math.max(0.25, 0.28 * gap * TICK_HEIGHT)) };
    rungs.push(mark.rung);
  }
  const last = scored[scored.length - 1];
  const end = points[points.length - 1].resTick;
  const idleFrom = (kind === 'HOLD' || kind === 'SLIDE') && last && last.resTick < end ? last.resTick : undefined;
  const judgements = summarizeLong(note, marks, scored, chart, axis, points[0].resTick, end);
  return { kind, points, judgements, rungs, idleFrom, color, zigzag: kind === 'SLIDE' && isZigzag(points) };
}

function ribbonBounds(ribbon: OverviewRibbon, low: number, high: number) {
  const { points, kind } = ribbon;
  let left = Infinity;
  let right = -Infinity;
  let innerLeft = -Infinity;
  let innerRight = Infinity;
  if (points[0].resTick <= high && points[points.length - 1].resTick >= low) {
    const from = firstIndex(points, low, atTick);
    const to = firstIndex(points, high, atTick);
    for (let i = from - 1; i <= to; i++) {
      const point = i < from ? ribbonPointAt(points, low) : i === to ? ribbonPointAt(points, high) : points[i];
      const inset = (point.width - ribbonWidth(kind, point.width)) / 2;
      left = Math.min(left, point.lane + inset);
      right = Math.max(right, point.lane + point.width - inset);
      innerLeft = Math.max(innerLeft, point.lane + inset);
      innerRight = Math.min(innerRight, point.lane + point.width - inset);
    }
  }
  return { left, right, innerLeft, innerRight };
}

function tickLabelHalfHeight(scale: number): number {
  return TICK_LABEL_HEIGHT / (2 * scale * TICK_HEIGHT);
}

const tickLabelBucket = (position: number) => Math.floor(position / 96);

function indexTickLabelRibbons(ribbons: readonly OverviewRibbon[]) {
  const buckets = new Map<number, OverviewRibbon[]>();
  const long: OverviewRibbon[] = [];
  for (const ribbon of ribbons) {
    const { points } = ribbon;
    if (points.length < 2) continue;
    const from = tickLabelBucket(points[0].resTick);
    const to = tickLabelBucket(points[points.length - 1].resTick);
    // Bound index size for ribbons spanning an unusually long stretch of the chart.
    if (to - from > 64) {
      long.push(ribbon);
      continue;
    }
    for (let i = from; i <= to; i++) {
      const bucket = buckets.get(i);
      if (bucket) bucket.push(ribbon);
      else buckets.set(i, [ribbon]);
    }
  }
  return { buckets, long };
}

function tryTickLabel(label: TickLabel, columns: readonly OverviewColumn[], index: ReturnType<typeof indexTickLabelRibbons>): boolean {
  const { ribbon, resTick, left, width, inside, minScale } = label;
  const right = left + width / minScale / LANE_WIDTH;
  if (left < 0.15 || right > 15.85) return false;
  const halfHeight = tickLabelHalfHeight(minScale);
  const low = resTick - halfHeight;
  const high = resTick + halfHeight;
  const column = columns[findChartColumn(columns, resTick)];
  const { points } = ribbon;
  if (low <= column.startTick || high >= column.endTick ||
    points[0].resTick >= column.endTick || points[points.length - 1].resTick <= column.startTick) return false;
  const { tickLabels, marks } = column;
  const reach = tickLabelHalfHeight(MIN_TICK_LABEL_SCALE);
  for (let i = firstIndex(tickLabels, low - reach, atTick); i < tickLabels.length; i++) {
    const other = tickLabels[i];
    if (other.resTick >= high + reach) break;
    if (Math.abs(other.resTick - resTick) < halfHeight + tickLabelHalfHeight(other.minScale) &&
      left < other.left + other.width / other.minScale / LANE_WIDTH && right > other.left) return false;
  }
  const blocks = (other: OverviewRibbon) => {
    if (inside && other === ribbon) return false;
    if (other.points[0].resTick > high || other.points[other.points.length - 1].resTick < low) return false;
    const span = ribbonBounds(other, low, high);
    return left < span.right + 0.15 && right > span.left - 0.15;
  };
  if (index.long.some(blocks)) return false;
  for (let i = tickLabelBucket(low); i <= tickLabelBucket(high); i++) {
    if (index.buckets.get(i)?.some(blocks)) return false;
  }
  const markReach = OVERVIEW_MARK_REACH / TICK_HEIGHT;
  for (let i = firstIndex(marks, low - markReach, atTick); i < marks.length && marks[i].resTick <= high + markReach; i++) {
    const mark = marks[i];
    if (mark.rung || mark.height <= 0) continue;
    const arrow = mark.style === 'arrow';
    const halfWidth = (arrow ? mark.arrowWidth ?? arrowSpan(mark.width) : mark.width) / 2;
    const center = markCenter(mark);
    if (left >= center + halfWidth + 0.15 || right <= center - halfWidth - 0.15) continue;
    const tick = mark.resTick + (mark.above ?? 0) / TICK_HEIGHT;
    const height = mark.height + 1 / minScale;
    const half = height / (2 * TICK_HEIGHT);
    if (low < tick + half && high > tick - half) return false;
  }
  tickLabels.splice(firstIndex(tickLabels, resTick, atTick), 0, label);
  return true;
}

function placeTickLabel(ribbon: OverviewRibbon, columns: readonly OverviewColumn[], index: ReturnType<typeof indexTickLabelRibbons>): void {
  const { points, judgements, rungs } = ribbon;
  if (!rungs.length) return;
  const start = points[0].resTick;
  const tail = points[points.length - 1];
  const width = TICK_ICON_SIZE + TICK_ICON_GAP + judgements.text.length * TICK_TOTAL_DIGIT_WIDTH + TICK_TOTAL_END_PAD;
  let widest = 0;
  for (const point of points) widest = Math.max(widest, ribbonWidth(ribbon.kind, point.width));
  for (const minScale of TICK_LABEL_SCALES) {
    const span = width / minScale / LANE_WIDTH;
    const halfHeight = tickLabelHalfHeight(minScale);
    for (const offset of [halfHeight + 7 / TICK_HEIGHT, -halfHeight, -24, -48]) {
      const resTick = tail.resTick + offset;
      if (resTick < start) continue;
      const bounds = offset > 0 ? { left: tail.lane, right: tail.lane + tail.width }
        : ribbonBounds(ribbon, resTick - halfHeight, resTick + halfHeight);
      const candidates = offset > 0 ? [bounds.right - span, bounds.left] : [bounds.right + 0.25, bounds.left - span - 0.25];
      for (const left of candidates) {
        if (tryTickLabel({ ribbon, resTick, left, width, minScale, inside: false }, columns, index)) return;
      }
    }
    if (span + 0.3 > widest) continue;
    // Reserve half of the largest rung on either side of the label.
    const gapPadding = halfHeight + 4 / TICK_HEIGHT;
    for (let i = rungs.length; i >= 0; i--) {
      const low = (rungs[i - 1]?.resTick ?? start) + gapPadding;
      const high = (rungs[i]?.resTick ?? tail.resTick) - gapPadding;
      if (high < low) continue;
      for (const resTick of [(low + high) / 2, high, low]) {
        const { innerLeft, innerRight } = ribbonBounds(ribbon, resTick - halfHeight, resTick + halfHeight);
        if (innerRight - innerLeft < span + 0.3) continue;
        const left = (innerLeft + innerRight - span) / 2;
        if (tryTickLabel({ ribbon, resTick, left, width, minScale, inside: true }, columns, index)) return;
      }
    }
  }
}

export class OverviewModel {
  readonly axis: OverviewAxis;
  readonly groups: OverviewGroups;
  /** The layout in the chart's own ticks, index for index the same as `layout`. */
  readonly source: ChartLayout;
  readonly layout: ChartLayout;
  readonly notesById = new Map<number, NoteData>();
  readonly marks: OverviewMark[] = [];
  readonly measureLabels: readonly string[];
  readonly densityLabels: readonly string[];
  readonly rhythm: OverviewRhythm;
  readonly columnLayout: OverviewColumnLayout;
  readonly overviewBpms: readonly BpmChange[];
  readonly ribbons: OverviewRibbon[] = [];
  private readonly rangesForTick = new Map<number, number[]>();
  private readonly drawableRanges: OverviewRange[] = [];
  private tickLabelLayouts = new WeakSet<OverviewColumn[]>();
  private options: Pick<PlayOptions, 'judgePreset' | 'offsetB'> | null = null;
  columns: OverviewColumn[] = [];
  measuresPerColumn = 0;
  ranges: JudgeRangeTable | null = null;
  rangeTicks = new Float64Array(0);
  /** Heaven scores the same as Critical, so it is drawn as Critical unless asked for. */
  showHeaven = false;
  /** Air windows are long and overlap, so they stay hidden unless asked for. A focused note still shows its own. */
  showAir = false;
  private skin: OverviewNoteSkin = 'flat';

  constructor(readonly chart: ChartData, measuresPerColumn: number) {
    const { notes, judgeTicks } = chart;
    this.axis = new OverviewAxis(chart);
    this.groups = buildOverviewGroups(chart, this.axis);
    this.source = buildChartLayout(chart);
    this.layout = this.axis.place(this.source);
    this.measureLabels = this.layout.measures.map(({ number }) => String(number));
    this.densityLabels = this.layout.measures.map(({ count }) => String(count));
    this.rhythm = new OverviewRhythm(this.layout, this.axis, new BeatScale(chart), chart.header.resolution);
    this.columnLayout = new OverviewColumnLayout(this.axis, this.source, this.layout, chart.header.resolution);
    this.overviewBpms = overviewBpmSegments(this.source.bpms, chart.header.resolution)
      .map(bpm => ({ ...bpm, resTick: this.axis.toPosition(bpm.resTick) }));
    for (const note of notes) this.notesById.set(note.id, note);
    const groundMarks = new Map<number, OverviewMark[]>();
    const airMarks = new Map<number, OverviewMark[]>();
    // These ends have no judge tick of their own.
    for (const { id, kind, airType, endResTick, endTimelineId, endLane: lane, endWidth: width } of notes) {
      if ((kind !== 'HOLD' && kind !== 'SLIDE') || airType === 0) continue;
      const mark: OverviewMark = { resTick: this.axis.toPosition(endResTick), lane, width, tickIndex: -1, kind,
        style: 'tail', airTail: true, height: 0, timelineId: endTimelineId };
      this.marks.push(mark);
      groundMarks.set(id, [mark]);
    }
    const relays = new Map<number, OverviewMark[]>();
    for (const { id, slideNodes = [] } of notes) {
      const joints = slideNodes.slice(1, -1).filter(({ isRelay }) => isRelay).map(({ resTick, lane, width, timelineId }): OverviewMark => ({
        resTick: this.axis.toPosition(resTick), lane, width, tickIndex: -1, kind: 'SLIDE', style: 'tail', relay: true, height: 0, timelineId,
      }));
      if (!joints.length) continue;
      relays.set(id, joints);
      for (const joint of joints) this.marks.push(joint);
    }
    const startedCrushes = new Set<number>();
    const arrows = new Map<number, OverviewMark>();
    for (let i = 0; i < judgeTicks.length; i++) {
      const tick = judgeTicks[i];
      const note = this.notesById.get(tick.noteId);
      if (!note) continue;
      let kind: MarkKind;
      let direction: OverviewMark['direction'];
      let style: OverviewMark['style'] = 'head';
      switch (tick.category) {
        case 'HOLD_HEAD': kind = tick.isEx ? 'EXTAP' : 'HOLD'; break;
        case 'SLIDE_HEAD': kind = tick.isEx ? 'EXTAP' : 'SLIDE'; break;
        case 'HOLD_TICK': kind = 'HOLD'; style = tick.isEndTick ? 'tail' : 'checkpoint'; break;
        case 'SLIDE_TICK': kind = 'SLIDE'; style = tick.isEndTick ? 'tail' : 'checkpoint'; break;
        case 'AIR': {
          kind = note.airType === 5 ? 'AIR_HOLD' : note.airType === 8 ? 'AIR_SLIDE' : 'AIR';
          direction = tick.airDirection ?? note.airDirection ?? 'AIR';
          style = 'arrow';
          break;
        }
        case 'AIR_ACTION':
          kind = note.airType === 8 ? 'AIR_SLIDE' : 'AIR_HOLD';
          if (tick.isEndTick) style = 'tail';
          break;
        case 'AIR_HOLD_TICK': kind = 'AIR_HOLD'; style = 'checkpoint'; break;
        case 'AIR_SLIDE_TICK': kind = 'AIR_SLIDE'; style = 'checkpoint'; break;
        case 'AIR_CRUSH_TICK': kind = 'AIR_CRUSH'; break;
        case 'FLICK': kind = 'FLICK'; break;
        default: kind = tick.category;
      }
      const crush = kind === 'AIR_CRUSH';
      const firstCrush = crush && !startedCrushes.has(note.id);
      if (firstCrush) startedCrushes.add(note.id);
      const mark: OverviewMark = {
        resTick: this.axis.toPosition(tick.resTick), lane: tick.lane, width: tick.width, tickIndex: i, kind, style, direction,
        // A Crush's own colour code only colours its line, which the overview leaves out. Its bars are always purple.
        color: !crush && isAirMark(kind) ? note.airColor : undefined,
        firstCrush,
        longHead: tick.category === 'HOLD_HEAD' || tick.category === 'SLIDE_HEAD',
        height: 0,
      };
      this.marks.push(mark);
      if (style === 'arrow') arrows.set(note.id, mark);
      const group = kind === 'AIR_HOLD' || kind === 'AIR_SLIDE' ? airMarks
        : crush || mark.longHead || kind === 'HOLD' || kind === 'SLIDE' ? groundMarks : undefined;
      if (group) {
        const existing = group.get(note.id);
        if (existing) existing.push(mark);
        else group.set(note.id, [mark]);
      }
    }
    // Narrower notes lie on top at the same moment.
    this.marks.sort((a, b) => a.resTick - b.resTick || b.width - a.width);
    fitMarks(this.marks, this.skin);

    // Lanes move linearly in time, so a segment stays straight on this axis across tempo changes.
    const place = ({ resTick, lane, width }: LanePoint): LanePoint => ({ resTick: this.axis.toPosition(resTick), lane, width });
    for (const note of notes) {
      const tail = place({ resTick: note.endResTick, lane: note.endLane, width: note.endWidth });
      const ground = groundMarks.get(note.id) ?? [];
      if (note.kind === 'AIR_CRUSH') {
        summarizeLong(note, ground, ground.filter(mark => judgeTicks[mark.tickIndex].countsInTotal), chart, this.axis,
          this.axis.toPosition(note.resTick), tail.resTick);
      }
      if (note.kind === 'HOLD') this.ribbons.push(buildRibbon(note, 'HOLD', [place(note), tail], ground, chart, this.axis));
      // SUS curve controls are already sampled into canonical slide nodes.
      if (note.slideNodes) {
        const points = note.slideNodes.map(place);
        // Each relay closes one UV span. Silent curve samples keep the surrounding span's phase.
        const textureV = new Float64Array((points.length - 1) * 2);
        for (let start = 0; start < points.length - 1;) {
          let end = start + 1;
          while (end < points.length - 1 && !note.slideNodes[end].isRelay) end++;
          const first = points[start].resTick;
          const duration = points[end].resTick - first;
          if (duration > 0) {
            for (let i = start; i < end; i++) {
              textureV[i * 2] = (points[i].resTick - first) / duration;
              textureV[i * 2 + 1] = (points[i + 1].resTick - first) / duration;
            }
          }
          start = end;
        }
        const ribbon = buildRibbon(note, 'SLIDE', points, ground, chart, this.axis);
        this.ribbons.push({ ...ribbon, textureV, hideGuide: note.slideMode === 1 });
        for (const relay of relays.get(note.id) ?? []) relay.longJudgements = ribbon.judgements;
      }
      if (note.airSlideNodes) {
        this.ribbons.push({ ...buildRibbon(note, 'AIR_SLIDE', note.airSlideNodes.map(place), airMarks.get(note.id) ?? [], chart, this.axis, note.airColor),
          arrow: arrows.get(note.id) });
      }
      if (note.airType === 5 && note.airEndResTick !== undefined) {
        const end = { ...tail, resTick: this.axis.toPosition(note.airEndResTick) };
        this.ribbons.push({ ...buildRibbon(note, 'AIR_HOLD', [tail, end], airMarks.get(note.id) ?? [], chart, this.axis, note.airColor),
          arrow: arrows.get(note.id) });
      }
    }
    this.ribbons.sort((a, b) => RIBBON_ORDER.indexOf(a.kind) - RIBBON_ORDER.indexOf(b.kind));
    this.setColumns(measuresPerColumn);
    for (const column of this.columns) {
      for (const mark of column.marks) {
        if (mark.kind !== 'TAP' || mark.resTick < column.startTick || mark.resTick >= column.endTick) continue;
        mark.darkEdge = column.ribbons.some(({ kind, points }) => {
          if (kind !== 'HOLD' && kind !== 'SLIDE') return false;
          if (points[points.length - 1].resTick <= column.startTick) return false;
          if (mark.resTick < points[0].resTick || mark.resTick > points[points.length - 1].resTick) return false;
          const i = firstIndex(points, mark.resTick, atTick);
          const b = points[i];
          const a = points[i - 1] ?? b;
          const u = a === b ? 0 : (mark.resTick - a.resTick) / (b.resTick - a.resTick);
          const lane = a.lane + (b.lane - a.lane) * u;
          const width = a.width + (b.width - a.width) * u;
          return lane < mark.lane + mark.width && mark.lane < lane + width;
        });
      }
    }
  }

  setSkin(skin: OverviewNoteSkin): void {
    if (this.skin === skin) return;
    this.skin = skin;
    fitMarks(this.marks, skin);
    this.tickLabelLayouts = new WeakSet();
  }

  get tickLabelsReady(): boolean {
    return this.tickLabelLayouts.has(this.columns);
  }

  prepareTickLabels(): void {
    const index = indexTickLabelRibbons(this.ribbons);
    for (const column of this.columns) column.tickLabels.length = 0;
    for (const ribbon of this.ribbons) placeTickLabel(ribbon, this.columns, index);
    this.tickLabelLayouts.add(this.columns);
  }

  setColumns(measuresPerColumn: number): void {
    this.measuresPerColumn = measuresPerColumn;
    this.useColumns(this.columnLayout.forMeasures(measuresPerColumn));
  }

  useColumns(columns: readonly OverviewColumnSpan[]): void {
    this.columns = columns.map((column) => {
      const marks: OverviewMark[] = [];
      for (let i = firstIndex(this.marks, column.contextStart, atTick); i < this.marks.length; i++) {
        const mark = this.marks[i];
        if (mark.resTick > column.contextEnd) break;
        marks.push(mark);
      }
      const zones = this.groups.zones.filter(({ start, end }) => start < column.endTick && end > column.startTick);
      return { ...column, marks, ribbons: [], zones, ranges: [], tempoLabels: [], tickLabels: [] };
    });
    for (const ribbon of this.ribbons) {
      const { points } = ribbon;
      if (points.length < 2) continue;
      this.indexSpan(points[0].resTick, points[points.length - 1].resTick, (column) => column.ribbons.push(ribbon));
    }
    for (const column of this.columns) setTempoLabels(column, this.layout, this.overviewBpms, this.columnLayout.showBar);
    this.indexRanges();
  }

  setRanges(options: Pick<PlayOptions, 'judgePreset' | 'offsetB'>, showHeaven = false): void {
    if (this.ranges && this.options?.judgePreset === options.judgePreset && this.options.offsetB === options.offsetB) {
      if (this.showHeaven === showHeaven) return;
      this.showHeaven = showHeaven;
      this.layoutRanges(this.ranges);
      this.indexRanges();
      return;
    }
    this.showHeaven = showHeaven;
    this.options = { judgePreset: options.judgePreset, offsetB: options.offsetB };
    const table = buildJudgeRanges(this.chart, options);
    this.ranges = table;
    this.rangesForTick.clear();
    this.rangeTicks = new Float64Array(table.bounds.length);
    for (let i = 0; i < table.count; i++) {
      const base = i * JUDGE_RANGE_BOUNDS;
      for (let j = 0; j < JUDGE_RANGE_BOUNDS; j++) {
        this.rangeTicks[base + j] = this.axis.atMs(table.targetMs[i] + table.bounds[base + j]);
      }
      const rows = this.rangesForTick.get(table.tickIndex[i]);
      if (rows) rows.push(i);
      else this.rangesForTick.set(table.tickIndex[i], [i]);
    }
    this.layoutRanges(table);
    this.indexRanges();
  }

  rowsForMark(mark: OverviewMark): readonly number[] | undefined {
    return this.rangesForTick.get(mark.tickIndex);
  }

  private layoutRanges(table: JudgeRangeTable): void {
    this.drawableRanges.length = 0;
    const groups = new Map<string, OverviewRange[]>();
    let earliest = 0;
    let latest = 0;
    // Mines have their own window length, so they only set the scale when nothing else does.
    const onlyMines = table.kind.every((kind) => isAirRange(kind) || kind === JudgeRangeKind.MINE);
    for (let row = 0; row < table.count; row++) {
      if (isAirRange(table.kind[row]) || (table.kind[row] === JudgeRangeKind.MINE && !onlyMines)) continue;
      earliest = Math.min(earliest, table.bounds[row * JUDGE_RANGE_BOUNDS]);
      latest = Math.max(latest, table.bounds[(row + 1) * JUDGE_RANGE_BOUNDS - 1]);
    }
    const moments = this.layout.moments;
    const airTimes = [...new Set(Array.from(table.tickIndex, (tick, row) =>
      isAirRange(table.kind[row]) ? this.axis.toPosition(this.chart.judgeTicks[tick].resTick) : Infinity))].sort((a, b) => a - b);
    for (let row = 0; row < table.count; row++) {
      const tick = this.axis.toPosition(this.chart.judgeTicks[table.tickIndex[row]].resTick);
      const air = isAirRange(table.kind[row]);
      const i = air ? firstIndex(airTimes, tick, (time) => time) : firstIndex(moments, tick, atTick);
      const prev = (air ? airTimes[i - 1] : moments[i - 1]?.resTick) ?? -Infinity;
      const next = (air ? airTimes[i + 1] : moments[moments[i]?.resTick === tick ? i + 1 : i]?.resTick) ?? Infinity;
      const gap = Math.min(tick - prev, next - tick) * TICK_HEIGHT;
      const target = table.targetMs[row];
      const span = this.axis.atMs(target + latest) - this.axis.atMs(target + earliest);
      const range: OverviewRange = {
        row, lane: table.lane[row], width: table.width[row], gap, span,
        fills: [], track: 0, tracks: 1,
      };
      if (!air) {
        this.drawableRanges.push(range);
        continue;
      }
      const centreMs = table.centreMs?.[row] ?? table.targetMs[row];
      const start = row * JUDGE_RANGE_BOUNDS;
      const ends = rangeBands(table.kind[row], this.showHeaven).map(({ to }) => table.bounds[start + to]);
      const key = `${tick}/${target}/${centreMs}/${table.bounds[start]},${ends.join(',')}`;
      const group = groups.get(key);
      if (group) group.push(range);
      else groups.set(key, [range]);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => a.lane - b.lane);
      let merged = group[0];
      for (let i = 1; i < group.length; i++) {
        const next = group[i];
        if (next.lane <= merged.lane + merged.width) {
          merged.width = Math.max(merged.width, next.lane + next.width - merged.lane);
        } else {
          this.drawableRanges.push(merged);
          merged = next;
        }
      }
      this.drawableRanges.push(merged);
    }
    this.drawableRanges.sort((a, b) => a.row - b.row);
    layoutAirTracks(this.drawableRanges, table, this.rangeTicks);
    layoutGroundFills(this.axis, table, this.rangeTicks, this.drawableRanges, this.showHeaven);
  }

  private indexRanges(): void {
    for (const column of this.columns) column.ranges.length = 0;
    const ticks = this.rangeTicks;
    for (const range of this.drawableRanges) {
      const i = range.row * JUDGE_RANGE_BOUNDS;
      this.indexSpan(ticks[i], ticks[i + JUDGE_RANGE_BOUNDS - 1], (column) => column.ranges.push(range));
    }
  }

  private indexSpan(start: number, end: number, add: (column: OverviewColumn) => void): void {
    for (let i = firstIndex(this.columns, start, atContextEnd); i < this.columns.length; i++) {
      const column = this.columns[i];
      if (column.contextStart >= end) break;
      if (column.contextEnd > start) add(column);
    }
  }
}
