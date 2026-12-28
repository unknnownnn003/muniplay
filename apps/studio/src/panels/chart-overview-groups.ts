import { type ChartData } from '@muniplay/core';
import type { OverviewAxis } from './chart-overview-axis.js';
import type { OverviewMark } from './chart-overview-model.js';

/** Notes that scroll on a timeline of their own. Notes always sit at their judged time, so only membership is shown. */
export interface OverviewGroups {
  /** Names by timeline. Timelines that move the same way share the name of the first one. */
  readonly names: ReadonlyMap<number, string>;
  readonly zones: readonly GroupZone[];
}

export interface GroupZone {
  readonly start: number;
  readonly end: number;
  readonly lane: number;
  readonly width: number;
  readonly name: string;
}

const ZONE_FILL = 'rgba(185, 201, 225, 0.11)';
const ZONE_EDGE = '#63778e';
const INK = '#d2dbea';

export function markTimeline(chart: ChartData, mark: OverviewMark): number {
  return chart.judgeTicks[mark.tickIndex]?.timelineId ?? mark.timelineId ?? 0;
}

function curveKey(chart: ChartData, timeline: number): string {
  const table = chart.soflanTimelines.get(timeline);
  const parts: number[] = [];
  for (let i = 0; table && i < table.count; i++) parts.push(table.startMs[i], table.endMs[i], table.deltaRate[i]);
  return parts.join();
}

export function buildOverviewGroups(chart: ChartData, axis: OverviewAxis): OverviewGroups {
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

  const names = new Map<number, string>();
  const byCurve = new Map([[curveKey(chart, 0), '']]);
  for (const id of [...members.keys()].sort((a, b) => a - b)) {
    const key = curveKey(chart, id);
    if (!byCurve.has(key)) byCurve.set(key, `#${id}`);
    const name = byCurve.get(key);
    if (name) names.set(id, name);
  }
  const zones: GroupZone[] = [];
  for (const area of chart.slideAreas) {
    const name = names.get(area.patternId);
    if (!name || !members.get(area.patternId)!.some(p => p.resTick >= area.startBeat && p.resTick < area.endBeat + 2 &&
      p.lane >= area.lane && p.lane + p.width <= area.lane + area.width)) continue;
    zones.push({ start: axis.toPosition(area.startBeat), end: axis.toPosition(area.endBeat), lane: area.lane, width: area.width, name });
  }
  zones.sort((a, b) => a.start - b.start);
  return { names, zones };
}

export function drawGroupZones(ctx: CanvasRenderingContext2D, zones: readonly GroupZone[],
  x: number, base: number, from: number, to: number, laneWidth: number, step: number, scale: number, font: string): void {
  const pixel = 1 / scale;
  let lastLabel = -Infinity;
  let lastLabelRight = -Infinity;
  for (let i = 0; i < zones.length; i++) {
    const zone = zones[i];
    if (zone.start >= to) break;
    const a = Math.max(from, zone.start);
    const b = Math.min(to, zone.end);
    if (a >= b) continue;
    const left = x + zone.lane * laneWidth;
    const width = zone.width * laneWidth;
    const top = base - b * step;
    const height = (b - a) * step;
    ctx.fillStyle = ZONE_FILL;
    ctx.fillRect(left, top, width, height);
    const edge = Math.min(1, width * scale / 5) * pixel;
    ctx.fillStyle = ZONE_EDGE;
    ctx.fillRect(left, top, edge, height);
    ctx.fillRect(left + width - edge, top, edge, height);
    const labelWidth = 12 + 6 * zone.name.length;
    if (zone.start >= from && height * scale >= 10 && width * scale >= labelWidth &&
      ((zone.start - lastLabel) * step * scale >= 12 || left >= lastLabelRight)) {
      ctx.save();
      ctx.scale(pixel, pixel);
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.fillText(zone.name, left * scale + 5, (base - zone.start * step) * scale - 6);
      ctx.restore();
      lastLabel = zone.start;
      lastLabelRight = left + labelWidth * pixel;
    }
  }
}

export function drawGroupMembers(ctx: CanvasRenderingContext2D, groups: OverviewGroups, chart: ChartData,
  marks: readonly OverviewMark[], first: number, to: number, x: number, base: number, laneWidth: number, step: number,
  scale: number): void {
  if (laneWidth * scale < 2) return;
  const pixel = 1 / scale;
  for (let i = first; i < marks.length; i++) {
    const mark = marks[i];
    if (mark.resTick > to) break;
    if (!groups.names.has(markTimeline(chart, mark)) || mark.style === 'checkpoint' || mark.style === 'arrow') continue;
    const left = x + mark.lane * laneWidth;
    const y = base - mark.resTick * step;
    ctx.fillStyle = '#242e3c';
    ctx.fillRect(left, y - 2.5 * pixel, 2.5 * pixel, 5 * pixel);
    ctx.fillStyle = INK;
    ctx.fillRect(left, y - 1.5 * pixel, 1.25 * pixel, 3 * pixel);
  }
}
