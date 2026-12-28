import { MS_PER_FRAME, type ChartData, type ChartMeasure, type SoflanPrefixTable } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import type { OverviewAxis } from './chart-overview-axis.js';
import { formatScrollRate } from './chart-overview-appearance.js';
import type { OverviewColumn, OverviewMark } from './chart-overview-model.js';

type Copy = ReturnType<typeof chartOverviewText>;

const normal = 0;
const slow = 1;
const fast = 2;
const stop = 3;
const reverse = 4;
const burst = 5;
const groupKey = 6;
const distanceKey = 7;
const INKS = ['#667389', '#8192ad', '#b2c1d7', '#c4cad7', '#b5a9c7', '#e0e5ee', '#a9b8cd', '#a9b8cd'];
const WIDTHS = [0.7, 1.4, 2.8, 2.5, 2.5, 3.4];
const SYMBOLS = ['│', '╎', '▮', '⊥', '↶', '◆', '└', '⋮'];
const LEGEND_KEYS = [
  'motionNormalRate', 'motionSlowRate', 'motionFastRate', 'motionStopRate', 'motionReverseRate',
  'motionBurstRate', 'motionGroups', 'motionDistance',
] as const;
const GROUP_FILL = 'rgba(185, 201, 225, 0.07)';
const MARK_INK = '#d2dbea';

interface RateSpan {
  start: number;
  end: number;
  readonly rate: number;
}

interface RailSpan extends RateSpan {
  readonly kind: number;
  readonly text: string;
}

interface Group {
  readonly name: string;
  readonly rail: RailSpan[];
}

interface GroupZone {
  readonly start: number;
  readonly end: number;
  readonly lane: number;
  readonly width: number;
  readonly group: Group;
}

export interface OverviewMotion {
  readonly global: RailSpan[];
  readonly distance: RailSpan[];
  readonly groups: ReadonlyMap<number, Group>;
  readonly zones: GroupZone[];
  readonly legend: number[];
}

export interface MotionColumn {
  readonly global: readonly RailSpan[];
  readonly distance: readonly RailSpan[];
  readonly zones: readonly GroupZone[];
  readonly hasLabels: boolean;
}

function speedKind(rate: number, duration: number): number {
  if (rate < 0) return reverse;
  if (rate === 0) return stop;
  if (rate <= 1) return rate === 1 ? normal : slow;
  return rate >= 64 || (rate >= 8 && duration <= MS_PER_FRAME) ? burst : fast;
}

function mergeRate(spans: RateSpan[], start: number, end: number, rate: number): void {
  if (start >= end) return;
  const previous = spans[spans.length - 1];
  if (previous?.end === start && previous.rate === rate) previous.end = end;
  else spans.push({ start, end, rate });
}

function effectiveRates(table?: SoflanPrefixTable): RateSpan[] {
  const rates: RateSpan[] = [];
  for (let i = 0; table && i < table.count; i++) {
    mergeRate(rates, table.startMs[i], table.endMs[i], 1 + table.deltaRate[i]);
  }
  return rates;
}

function distanceRates(chart: ChartData): RateSpan[] {
  const entries = chart.dcmIntervals.filter(({ startMs, endMs, rate }) => startMs < endMs && rate !== 0);
  const boundaries = [...new Set(entries.flatMap(({ startMs, endMs }) => [startMs, endMs]))].sort((a, b) => a - b);
  const rates: RateSpan[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1];
    const rate = entries.find(({ startMs, endMs }) => start >= startMs && start < endMs)?.rate ?? 1;
    if (rate !== 1) mergeRate(rates, start, boundaries[i], Math.fround(rate));
  }
  return rates;
}

function placeRail(axis: OverviewAxis, rates: readonly RateSpan[], prefix = ''): RailSpan[] {
  const counts = new Map<number, number>();
  for (const span of rates) counts.set(span.rate, (counts.get(span.rate) ?? 0) + 1);
  return rates.map(({ start, end, rate }, i) => ({
    start: axis.atMs(start), end: axis.atMs(end), rate, kind: speedKind(rate, end - start),
    text: rate === rates[i - 1]?.rate || (counts.get(rate) ?? 0) >= 6 ? '' : prefix + formatScrollRate(rate),
  }));
}

export function markGroup(chart: ChartData, mark?: OverviewMark): number {
  if (!mark) return 0;
  return chart.judgeTicks[mark.tickIndex]?.timelineId ?? mark.motionPoint?.timelineId ?? 0;
}

export function buildOverviewMotion(chart: ChartData, axis: OverviewAxis): OverviewMotion {
  const base = effectiveRates(chart.soflanTimelines.get(0));
  const global = placeRail(axis, base);
  const distance = placeRail(axis, distanceRates(chart), SYMBOLS[distanceKey]);
  const groups = new Map<number, Group>();
  const zones: GroupZone[] = [];
  const signature = JSON.stringify(base);
  const byCurve = new Map<string, Group>();
  const members = new Map<number, { resTick: number; lane: number; width: number }[]>();
  const add = (id: number, resTick: number, lane: number, width: number) => {
    if (!id) return;
    let points = members.get(id);
    if (!points) members.set(id, points = []);
    points.push({ resTick, lane, width });
  };
  // SUS and UGC assign notes to timelines directly, without the lane areas of C2S.
  for (const n of chart.notes) {
    add(n.timelineId, n.resTick, n.lane, n.width);
    add(n.endTimelineId, n.endResTick, n.endLane, n.endWidth);
    for (const p of n.slideNodes ?? []) add(p.timelineId, p.resTick, p.lane, p.width);
    for (const p of n.airHoldNodes ?? []) add(p.timelineId, p.resTick, n.endLane, n.endWidth);
    for (const p of n.airSlideNodes ?? []) add(p.timelineId, p.resTick, p.lane, p.width);
    for (const p of n.airCrushNodes ?? []) add(p.timelineId, p.resTick, p.lane, p.width);
  }
  for (const p of chart.judgeTicks) add(p.timelineId, p.resTick, Math.round(p.lane), Math.round(p.width));
  for (const id of [...members.keys()].sort((a, b) => a - b)) {
    const rates = effectiveRates(chart.soflanTimelines.get(id));
    const key = JSON.stringify(rates);
    if (key === signature) continue;
    let group = byCurve.get(key);
    if (!group) {
      group = { name: `#${id}`, rail: placeRail(axis, rates) };
      byCurve.set(key, group);
    }
    groups.set(id, group);
  }
  for (const area of chart.slideAreas) {
    const group = groups.get(area.patternId);
    if (!group || !members.get(area.patternId)?.some(p => p.resTick >= area.startBeat && p.resTick < area.endBeat + 2 &&
      p.lane >= area.lane && p.lane + p.width <= area.lane + area.width)) continue;
    zones.push({
      start: axis.toPosition(area.startBeat), end: axis.toPosition(area.endBeat),
      lane: area.lane, width: area.width, group,
    });
  }
  zones.sort((a, b) => a.start - b.start);
  const kinds = new Set<number>();
  for (const span of global) kinds.add(span.kind);
  for (const span of distance) kinds.add(span.kind);
  for (const group of byCurve.values()) for (const span of group.rail) kinds.add(span.kind);
  kinds.delete(normal);
  if (groups.size) kinds.add(groupKey);
  if (distance.length) kinds.add(distanceKey);
  return { global, distance, groups, zones, legend: [...kinds].sort((a, b) => a - b) };
}

export function motionColumn(motion: OverviewMotion, from: number, to: number): MotionColumn {
  const take = <T extends { start: number; end: number }>(spans: readonly T[]) =>
    spans.filter(span => span.start < to && span.end >= from);
  const global = take(motion.global);
  const distance = take(motion.distance);
  const hasLabel = (span: RailSpan) => span.start >= from && !!span.text;
  return { global, distance, zones: take(motion.zones), hasLabels: global.some(hasLabel) || distance.some(hasLabel) };
}

function railStart(rail: readonly RailSpan[], tick: number): number {
  let low = 0;
  let high = rail.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rail[mid].end < tick) low = mid + 1;
    else high = mid;
  }
  return low;
}

function drawRail(ctx: CanvasRenderingContext2D, rail: readonly RailSpan[], x: number, base: number,
  from: number, to: number, step: number, pixel: number, dotted = false): void {
  if (to <= from) return;
  ctx.fillStyle = INKS[normal];
  ctx.fillRect(x, base - to * step, (dotted ? 0.4 : WIDTHS[normal]) * pixel, (to - from) * step);
  for (let i = railStart(rail, from); i < rail.length; i++) {
    const span = rail[i];
    if (span.start >= to) break;
    const a = Math.max(from, span.start);
    let b = Math.min(to, span.end);
    while (i + 1 < rail.length && rail[i + 1].kind === span.kind && rail[i + 1].start < to &&
      (rail[i + 1].start - b) * step < 0.75 * pixel) {
      b = Math.min(to, rail[++i].end);
    }
    if (a >= b) continue;
    const w = WIDTHS[span.kind] * pixel;
    const top = base - b * step;
    const height = (b - a) * step;
    ctx.fillStyle = INKS[span.kind];
    if (span.kind === reverse || dotted) {
      ctx.fillRect(x, top, 0.65 * pixel, height);
      ctx.fillRect(x + w - 0.65 * pixel, top, 0.65 * pixel, height);
    } else {
      ctx.fillRect(x, top, w, height);
    }
    if ((span.kind === stop || span.kind === burst) && span.start >= from) {
      ctx.fillRect(x, base - span.start * step - 0.5 * pixel, 3.4 * pixel, pixel);
    }
  }
}

export function motionGutter(motion: OverviewMotion, gutter: number): number {
  const tracks = Number(!!motion.global.length) + Number(!!motion.distance.length) + Number(!!motion.groups.size);
  return tracks ? (1.25 + tracks * 3) * Math.min(1, gutter / 12) : 0;
}

export function drawMotionRails(ctx: CanvasRenderingContext2D, motion: OverviewMotion, column: OverviewColumn,
  focused: number, x: number, base: number, from: number, to: number, step: number, gutter: number, scale: number): void {
  if (gutter < 3 || from >= to) return;
  const pixel = Math.min(1, gutter / 12) / scale;
  const spacing = 3 * pixel;
  let railX = x - 3.75 * pixel;
  if (motion.global.length) {
    drawRail(ctx, column.motion.global, railX, base, from, to, step, pixel * 0.64);
    railX -= spacing;
  }
  if (motion.distance.length) {
    drawRail(ctx, column.motion.distance, railX, base, from, to, step, pixel * 0.64, true);
    railX -= spacing;
  }
  const group = motion.groups.get(focused);
  if (group) drawRail(ctx, group.rail, railX, base, from, to, step, pixel * 0.64);
}

export function drawMotionZones(ctx: CanvasRenderingContext2D, column: MotionColumn, focus: Group | undefined,
  x: number, base: number, from: number, to: number, laneWidth: number, step: number, scale: number, font: string): void {
  const pixel = 1 / scale;
  let lastLabel = -Infinity;
  let lastLabelRight = -Infinity;
  for (let i = 0; i < column.zones.length; i++) {
    const zone = column.zones[i];
    if (zone.start >= to) break;
    const a = Math.max(from, zone.start);
    const b = Math.min(to, zone.end);
    if (a >= b) continue;
    const left = x + zone.lane * laneWidth;
    const width = zone.width * laneWidth;
    const top = base - b * step;
    const height = (b - a) * step;
    ctx.fillStyle = zone.group === focus ? 'rgba(185, 201, 225, 0.18)' : GROUP_FILL;
    ctx.fillRect(left, top, width, height);
    const edge = Math.min(1, width * scale / 5) * pixel;
    ctx.fillStyle = '#63778e';
    ctx.fillRect(left + width - edge, top, edge, height);
    if (width * scale >= 5) drawRail(ctx, zone.group.rail, left, base, a, b, step, Math.min(pixel, width / 8));
    if (zone.start >= from && height * scale >= 10 && width * scale >= 12 + 6 * zone.group.name.length &&
      ((zone.start - lastLabel) * step * scale >= 12 || left >= lastLabelRight)) {
      ctx.save();
      ctx.scale(pixel, pixel);
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.fillStyle = MARK_INK;
      ctx.fillText(zone.group.name, left * scale + 5, (base - zone.start * step) * scale);
      ctx.restore();
      lastLabel = zone.start;
      lastLabelRight = left + (12 + 6 * zone.group.name.length) * pixel;
    }
  }
}

export function drawMotionMembership(ctx: CanvasRenderingContext2D, motion: OverviewMotion, chart: ChartData,
  marks: readonly OverviewMark[], first: number, to: number, x: number, base: number, laneWidth: number, step: number,
  scale: number): void {
  if (!motion.groups.size || laneWidth * scale < 2) return;
  const pixel = 1 / scale;
  for (let i = first; i < marks.length; i++) {
    const mark = marks[i];
    if (mark.resTick > to) break;
    if (!motion.groups.has(markGroup(chart, mark)) || mark.style === 'checkpoint' || mark.style === 'arrow') continue;
    const left = x + mark.lane * laneWidth;
    const y = base - mark.resTick * step;
    ctx.fillStyle = '#242e3c';
    ctx.fillRect(left, y - 2.5 * pixel, 2.5 * pixel, 5 * pixel);
    ctx.fillStyle = MARK_INK;
    ctx.fillRect(left, y - 1.5 * pixel, 1.25 * pixel, 3 * pixel);
  }
}

export function drawMotionLabels(ctx: CanvasRenderingContext2D, column: OverviewColumn, bars: readonly ChartMeasure[],
  measures: boolean, adjacent: boolean, right: number, width: number, base: number, low: number, high: number,
  step: number, scale: number): void {
  const rail = column.motion.global;
  const distance = column.motion.distance;
  let i = 0;
  let j = 0;
  let bar = column.firstMeasure;
  let tempo = 0;
  let previous = -Infinity;
  while (i < rail.length || j < distance.length) {
    const span = (rail[i]?.start ?? Infinity) <= (distance[j]?.start ?? Infinity) ? rail[i++] : distance[j++];
    const at = span.start;
    if (at > high) break;
    if (!span.text || at < low || at < column.startTick || at >= column.endTick || span.text.length * 5.5 > width ||
      (at - previous) * step * scale < 13 ||
      (Math.min(rail[i]?.start ?? Infinity, distance[j]?.start ?? Infinity) - at) * step * scale < 12) continue;
    if (!adjacent) {
      const clearance = 12 / (step * scale);
      while (bar < column.endMeasure && bars[bar].startTick < at - clearance * 2) bar++;
      while (tempo < column.tempoLabels.length && column.tempoLabels[tempo].resTick < at - clearance) tempo++;
      if ((column.tempoLabels[tempo]?.resTick ?? Infinity) < at + clearance ||
        (measures && bar < column.endMeasure && bars[bar].startTick < at + clearance)) continue;
    }
    ctx.fillStyle = INKS[span.kind];
    ctx.fillText(span.text, right, (base - at * step) * scale, width);
    previous = at;
  }
}

export function updateMotionLegend(legend: HTMLElement, motion: OverviewMotion | undefined, copy: Copy): void {
  legend.replaceChildren();
  for (const kind of motion?.legend ?? []) {
    const item = document.createElement('span');
    const symbol = document.createElement('b');
    symbol.textContent = SYMBOLS[kind];
    symbol.style.color = INKS[kind];
    symbol.setAttribute('aria-hidden', 'true');
    item.append(symbol, copy[LEGEND_KEYS[kind]]);
    legend.append(item);
  }
}

export function motionLegendRows(motion: OverviewMotion, compact: boolean): number {
  return Math.ceil(motion.legend.length / (compact ? 3 : 5));
}

export function drawMotionLegend(ctx: CanvasRenderingContext2D, motion: OverviewMotion, copy: Copy, compact: boolean,
  left: number, right: number, y: number, unit: number): void {
  const perRow = compact ? 3 : 5;
  const width = (right - left) / perRow;
  ctx.textAlign = 'left';
  for (let i = 0; i < motion.legend.length; i++) {
    const kind = motion.legend[i];
    const x = left + (i % perRow) * width;
    const baseline = y + Math.floor(i / perRow) * 1.25 * unit;
    ctx.fillStyle = INKS[kind];
    ctx.fillText(SYMBOLS[kind], x, baseline);
    ctx.fillStyle = '#a4b1c6';
    ctx.fillText(copy[LEGEND_KEYS[kind]], x + 1.2 * unit, baseline, width - 1.55 * unit);
  }
}
