import { SPACE } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import type { OverviewMark, OverviewModel } from './chart-overview-model.js';

type OverviewCopy = ReturnType<typeof chartOverviewText>;
type LongNote = NonNullable<OverviewMark['longJudgements']>;
type Route = NonNullable<LongNote['note']['slideNodes']>;
const coord = (n: number) => +n.toFixed(2);
const laneWidth = 54 / SPACE.LANE_COUNT;
const laneX = (lane: number) => 5 + lane * laneWidth;
export const SLIDE_DIAGRAM_WIDTH = 156;
export const SLIDE_DIAGRAM_BOTTOM = 108;
export const SLIDE_DIAGRAM_TOP = 26;
export const SLIDE_DIAGRAM_LANE = (SLIDE_DIAGRAM_WIDTH - 24) / SPACE.LANE_COUNT;
export const slideDiagramX = (lane: number) => 12 + lane * SLIDE_DIAGRAM_LANE;

export function detailSvg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}
const svg = detailSvg;

function setLine(line: SVGLineElement, x1: number, y1: number, x2: number, y2: number): void {
  if (line.x1) {
    line.x1.baseVal.value = x1;
    line.x2.baseVal.value = x2;
    line.y1.baseVal.value = y1;
    line.y2.baseVal.value = y2;
  } else {
    line.setAttribute('x1', String(x1));
    line.setAttribute('x2', String(x2));
    line.setAttribute('y1', String(y1));
    line.setAttribute('y2', String(y2));
  }
}

function surface(label: string, width: number, height: number): SVGSVGElement {
  const root = svg('svg', {
    class: 'overview-detail-diagram', viewBox: `0 0 ${width} ${height}`, width, height,
    role: 'img', 'aria-label': label,
  });
  const title = svg('title', {});
  title.textContent = label;
  root.append(title);
  return root;
}

function sameSpan(a: OverviewMark, b: { lane: number; width: number }): boolean {
  return Math.abs(a.lane - b.lane) < 1e-6 && Math.abs(a.width - b.width) < 1e-6;
}

function diamond(x: number, y: number): string {
  return `M${coord(x)} ${coord(y - 3)}l3 3l-3 3l-3 -3Z`;
}

function routeShape(model: OverviewModel, route: Route, yAt: (position: number) => number, xAt: typeof laneX): string {
  let path = '';
  for (const point of route) {
    path += `${path ? 'L' : 'M'}${coord(xAt(point.lane))} ${coord(yAt(model.axis.toPosition(point.resTick)))}`;
  }
  for (let i = route.length - 1; i >= 0; i--) {
    const point = route[i];
    path += `L${coord(xAt(point.lane + point.width))} ${coord(yAt(model.axis.toPosition(point.resTick)))}`;
  }
  return path + 'Z';
}

function slideDiagram(model: OverviewModel, long: LongNote, route: Route, yAt: (position: number) => number,
  air: boolean, copy: OverviewCopy) {
  const root = surface(air ? copy.detailAirRouteDiagram : copy.detailRouteDiagram, air ? 64 : SLIDE_DIAGRAM_WIDTH, air ? 96 : 115);
  if (!air) root.setAttribute('preserveAspectRatio', 'none');
  const xAt = air ? laneX : slideDiagramX;
  if (air) root.classList.add(long.note.airColor === 'PNK' ? 'overview-detail-diagram-pink' : 'overview-detail-diagram-air');
  let guides = '';
  for (let lane = 0; lane <= SPACE.LANE_COUNT; lane += 4) {
    guides += `M${xAt(lane)} ${air ? 5 : SLIDE_DIAGRAM_TOP - 2}V${air ? 91 : SLIDE_DIAGRAM_BOTTOM + 2}`;
  }
  root.append(svg('path', { class: 'overview-diagram-guides', d: guides }));
  const chartRoute = svg('g', {});
  root.append(chartRoute);
  const shape = routeShape(model, route, yAt, xAt);
  chartRoute.append(svg('path', { class: 'overview-diagram-route', d: shape }));

  const head = route[0];
  const tail = route[route.length - 1];
  const cap = (point: Route[number], capClass: string) => {
    const y = yAt(model.axis.toPosition(point.resTick));
    chartRoute.append(svg('line', { class: capClass, x1: xAt(point.lane), x2: xAt(point.lane + point.width), y1: y, y2: y }));
  };
  cap(head, 'overview-diagram-cap');
  cap(tail, long.tail?.airTail ? 'overview-diagram-air-cap'
    : long.idleTicks > 0 ? 'overview-diagram-idle-cap' : 'overview-diagram-cap');

  let checks = '';
  let actions = '';
  let lastCheck = Infinity;
  for (const mark of long.scored) {
    const y = coord(yAt(mark.resTick));
    const category = model.chart.judgeTicks[mark.tickIndex].category;
    if (category === 'AIR_ACTION') actions += diamond(xAt(mark.lane + mark.width / 2), y);
    else if (mark.resTick > long.startPosition && mark.resTick < long.endPosition && lastCheck - y >= 1.6) {
      const span = mark.rung ?? mark;
      checks += `M${coord(xAt(span.lane))} ${y}H${coord(xAt(span.lane + span.width))}`;
      lastCheck = y;
    }
  }
  if (checks) chartRoute.append(svg('path', { class: 'overview-diagram-checks', d: checks }));
  if (actions) chartRoute.append(svg('path', { class: 'overview-diagram-actions', d: actions }));
  const cursor = svg('line', { class: 'overview-diagram-cursor' });
  chartRoute.append(cursor);
  return {
    root, chartRoute,
    move(mark: OverviewMark) {
      const y = yAt(mark.resTick);
      const center = xAt(mark.lane + mark.width / 2);
      const half = sameSpan(mark, head) || sameSpan(mark, tail) ? 1.8 : Math.max(1.8, mark.width * (xAt(1) - xAt(0)) / 2);
      setLine(cursor, center - half, y, center + half, y);
    },
  };
}

function timelineDiagram(model: OverviewModel, long: LongNote, progress: (position: number) => number,
  crush: boolean, copy: OverviewCopy) {
  const hasAction = crush || long.scored.some(mark => model.chart.judgeTicks[mark.tickIndex].category === 'AIR_ACTION');
  const root = surface(hasAction ? copy.detailActionTimeline : copy.detailTimeline, 270, 16);
  const head = long.note;
  const tail = { lane: head.endLane, width: head.endWidth };
  const showLanes = (mark: OverviewMark) => !sameSpan(mark, head) && !sameSpan(mark, tail);
  const hasLanes = crush && long.scored.some(showLanes);
  const xAt = (position: number) => 6 + (hasLanes ? 194 : 258) * progress(position);
  const y = 8;
  const start = xAt(long.startPosition);
  const end = xAt(long.endPosition);
  const last = long.scored[long.scored.length - 1];
  const lastX = last ? xAt(last.resTick) : start;
  root.append(svg('line', { class: 'overview-diagram-base', x1: start, y1: y, x2: end, y2: y }));
  if (lastX > start) root.append(svg('line', { class: 'overview-diagram-active', x1: start, y1: y, x2: lastX, y2: y }));
  let checks = '';
  let actions = '';
  let lastCheck = -Infinity;
  for (const mark of long.scored) {
    const x = coord(xAt(mark.resTick));
    const category = model.chart.judgeTicks[mark.tickIndex].category;
    if (category === 'AIR_ACTION' || category === 'AIR_CRUSH_TICK') actions += diamond(x, y);
    else if (x > start && x < end && x - lastCheck >= 1.6) {
      checks += `M${x} ${y - 2.5}v5`;
      lastCheck = x;
    }
  }
  if (checks) root.append(svg('path', { class: 'overview-diagram-checks', d: checks }));
  root.append(svg('rect', { class: 'overview-diagram-head', x: start - 2, y: y - 2, width: 4, height: 4 }));
  if (end > start) root.append(svg('circle', { class: lastX < end ? 'overview-diagram-end' : 'overview-diagram-head',
    cx: end, cy: y, r: 2 }));
  if (actions) root.append(svg('path', { class: 'overview-diagram-actions', d: actions }));
  const cursor = svg('line', { class: 'overview-diagram-cursor' });
  root.append(cursor);
  const laneTrack = hasLanes ? svg('g', { class: 'overview-diagram-lane-track', visibility: 'hidden' }) : undefined;
  const laneCursor = laneTrack && svg('line', { class: 'overview-diagram-cursor' });
  if (laneTrack && laneCursor) {
    laneTrack.append(svg('rect', { class: 'overview-diagram-guides', x: 210, y: 3, width: 54, height: 10 }),
      svg('path', { class: 'overview-diagram-guides', d: 'M223.5 3v10M237 3v10M250.5 3v10' }), laneCursor);
    root.append(laneTrack);
  }
  let lanesVisible = false;
  return { root, chartRoute: undefined, move: (mark: OverviewMark) => {
    const x = xAt(mark.resTick);
    setLine(cursor, x, 2, x, 14);
    if (laneTrack && laneCursor) {
      const visible = showLanes(mark);
      if (visible !== lanesVisible) laneTrack.setAttribute('visibility', visible ? 'visible' : 'hidden');
      lanesVisible = visible;
      if (visible) setLine(laneCursor, 210 + mark.lane * laneWidth, y, 210 + (mark.lane + mark.width) * laneWidth, y);
    }
  } };
}

export function detailDiagram(model: OverviewModel, long: LongNote, kind: OverviewMark['kind'], copy: OverviewCopy) {
  const span = long.endPosition - long.startPosition;
  const progress = (at: number) => span > 0 ? Math.max(0, Math.min(1, (at - long.startPosition) / span)) : 0;
  const route = kind === 'SLIDE' ? long.note.slideNodes : kind === 'AIR_SLIDE' ? long.note.airSlideNodes : undefined;
  const bottom = kind === 'AIR_SLIDE' ? 89 : SLIDE_DIAGRAM_BOTTOM;
  return route?.length ? slideDiagram(model, long, route,
    at => bottom - (SLIDE_DIAGRAM_BOTTOM - SLIDE_DIAGRAM_TOP) * progress(at), kind === 'AIR_SLIDE', copy)
    : timelineDiagram(model, long, progress, kind === 'AIR_CRUSH', copy);
}
