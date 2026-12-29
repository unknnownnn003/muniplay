import type { ChartData, NoteData, SlideContact, SlideRoute, SlideVerdict } from '@muniplay/core';
import { detailSvg as svg } from './chart-overview-detail-diagram.js';
import { gradeInk, GRADES } from './chart-overview-draw.js';
import { firstIndex } from './chart-overview-model.js';
import { NOTE_COLORS } from './chart-overview-sprites.js';
import { slideGrade } from './chart-overview-slide-copy.js';
import { slideEdge } from './chart-overview-slide-route.js';

const X = 4;
const W = 9.5;
export const SLIDE_PLOT_WIDTH = 160;
export const SLIDE_PLOT_HEIGHT = 100;
export const slideX = (lane: number) => X + lane * W;
export const slideLaneAtX = (x: number) => (x - X) / W;
const coord = (n: number) => +n.toFixed(4);
const tickPosition = (tick: ChartData['judgeTicks'][number]) => tick.resTick;


export function slidePlaybackMs(ms: number, elapsed: number, from: number, to: number): number {
  const duration = Math.max(1, to - from);
  const rate = duration < 120 ? 0.125 : duration < 350 ? 0.25 : duration < 1200 ? 0.5 : 1;
  return from + (ms - from + elapsed * rate) % duration;
}

export class SlidePlot {
  readonly root = svg('svg', { class: 'overview-slide-plot', viewBox: '0 0 160 100', preserveAspectRatio: 'none' });
  readonly notes = svg('g', {});
  readonly contacts = svg('g', {});
  readonly failures = svg('g', {});
  private readonly live: SVGRectElement[] = [];
  private readonly keys: SVGRectElement[] = [];
  private readonly cursor = svg('line', { class: 'overview-slide-playhead', x1: X, x2: slideX(16), y1: 0, y2: 0 });
  private readonly cursorTransform: SVGTransform | undefined;
  private pressed = -1;
  private from = 0;
  private to = 1;
  private inner = 88;

  constructor(private readonly mini: boolean) {
    const grid = svg('g', { class: 'overview-slide-grid', 'aria-hidden': 'true' });
    for (let i = 0; i <= 16; i++) {
      if (this.mini && i % 4 !== 0) continue;
      const x = slideX(i);
      grid.append(svg('line', { x1: x, x2: x, y1: 3, y2: 92 }));
    }
    if (!mini) for (let i = 1; i <= 16; i++) {
      const text = svg('text', { x: slideX(i - 0.5), y: 98, class: 'overview-slide-lane-label' });
      text.textContent = String(i);
      grid.append(text);
    }
    this.root.append(grid, this.notes, this.contacts, this.cursor);
    if (!mini) {
      this.live.push(svg('rect', { class: 'overview-slide-lift-indicator', height: 1.6, visibility: 'hidden' }),
        svg('rect', { class: 'overview-slide-lift-indicator overview-slide-right', height: 1.6, visibility: 'hidden' }));
      this.root.append(...this.live);
    }
    this.root.append(this.failures);
    this.cursorTransform = this.root.createSVGTransform?.();
    if (this.cursorTransform) this.cursor.transform.baseVal.appendItem(this.cursorTransform);
    this.cursor.setAttribute('visibility', 'hidden');
    if (mini) {
      const keys = svg('g', { class: 'overview-slide-keys', 'aria-hidden': 'true' });
      for (let i = 0; i < 16; i++) {
        const key = svg('rect', { x: slideX(i) + 0.7, width: W - 1.4, y: 93, height: 6, rx: 0.8 });
        keys.append(key);
        this.keys.push(key);
      }
      this.root.append(keys);
    }
  }

  setSpan(from: number, to: number): void {
    this.from = from;
    this.to = Math.max(from + 1, to);
    this.inner = 88 / (this.to - from);
  }

  y(ms: number): number { return 91 - (ms - this.from) * this.inner; }
  ms(y: number): number { return Math.max(this.from, Math.min(this.to, this.from + (91 - y) / this.inner)); }

  drawNotes(chart: ChartData, note: NoteData, offset: number, verdict?: SlideVerdict | null): void {
    this.notes.replaceChildren();
    const near = new Set(verdict?.nearby.map(tick => tick.noteId));
    const shown = this.mini && !near.size ? [note] : chart.notes;
    for (const entry of shown) {
      const own = entry.id === note.id;
      if (!own && (this.mini && !near.has(entry.id) || entry.endMsec + offset < this.from || entry.msec + offset > this.to)) continue;
      if (!(entry.kind in NOTE_COLORS) || entry.kind.startsWith('AIR')) continue;
      const path = entry.slideNodes?.length ? entry.slideNodes : entry.kind === 'HOLD' ? [
        { msec: entry.msec, lane: entry.lane, width: entry.width },
        { msec: entry.endMsec, lane: entry.endLane, width: entry.endWidth },
      ] : null;
      const color = NOTE_COLORS[entry.kind];
      if (path) {
        let d = '';
        for (const n of path) d += `${d ? 'L' : 'M'}${coord(slideX(n.lane))} ${coord(this.y(n.msec + offset))}`;
        for (let i = path.length - 1; i >= 0; i--) {
          const n = path[i];
          d += `L${coord(slideX(n.lane + n.width))} ${coord(this.y(n.msec + offset))}`;
        }
        this.notes.append(svg('path', { d: d + 'Z', stroke: color, fill: color,
          class: own ? 'overview-slide-chart' : 'overview-slide-near-ribbon' }));
        if (own) continue;
      }
      const y = this.y(entry.msec + offset);
      this.notes.append(svg('line', { x1: slideX(entry.lane), x2: slideX(entry.lane + entry.width),
        y1: y, y2: y, stroke: color, class: 'overview-slide-near-mark' }));
    }
    const ticks = verdict?.slide;
    if (ticks) {
      for (const result of ticks) this.drawCheckpoint(chart, result.tickIndex, result.ms);
    } else for (let i = firstIndex(chart.judgeTicks, note.resTick, tickPosition); i < chart.judgeTicks.length; i++) {
      const tick = chart.judgeTicks[i];
      if (tick.resTick > note.endResTick) break;
      if (tick.noteId === note.id && (tick.category === 'SLIDE_HEAD' || tick.category === 'SLIDE_TICK')) this.drawCheckpoint(chart, i, tick.msec + offset);
    }
    const anchors = verdict?.nearby;
    if (anchors && !this.mini) for (const anchor of anchors) if (anchor.category === 'HOLD_TICK' || anchor.category === 'SLIDE_TICK') {
      this.drawCheckpoint(chart, anchor.tickIndex, anchor.ms);
    }
  }

  private drawCheckpoint(chart: ChartData, index: number, ms: number): void {
    const tick = chart.judgeTicks[index];
    if (!tick) return;
    const y = this.y(ms);
    this.notes.append(svg('line', { x1: slideX(tick.lane), x2: slideX(tick.lane + tick.width),
      y1: y, y2: y, class: 'overview-slide-checkpoint' }));
  }

  band(contact: SlideContact, style: string, left = 0, right = 0): void {
    const points = contact.points;
    if (points.length < 2) return;
    let d = '';
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const bLeft = a.toNext === 'slide' ? b.lane : a.lane;
      const bWidth = a.toNext === 'slide' ? b.width : a.width;
      const low = coord(this.y(a.ms)), high = coord(this.y(b.ms));
      d += `M${coord(slideX(a.lane - left))} ${low}L${coord(slideX(bLeft - left))} ${high}` +
        `H${coord(slideX(bLeft + bWidth + right))}L${coord(slideX(a.lane + a.width + right))} ${low}Z`;
    }
    const shape = svg('path', { class: style, d });
    if (contact.rows !== 3) shape.setAttribute('data-row', String(contact.rows));
    this.contacts.append(shape);
  }

  select(contact: SlideContact): void {
    for (let i = 0; i < contact.points.length; i++) {
      const point = contact.points[i];
      const y = this.y(point.ms);
      if (i === 0 || i === contact.points.length - 1) this.contacts.append(svg('line', {
        x1: slideX(point.lane), x2: slideX(point.lane + point.width), y1: y, y2: y, class: 'overview-slide-grip',
      }));
      else this.contacts.append(svg('circle', { cx: slideX(point.lane + point.width / 2), cy: y, r: 1.5,
        class: 'overview-slide-grip-point' }));
    }
  }

  showFailures(chart: ChartData, verdict?: SlideVerdict): void {
    this.failures.replaceChildren();
    if (!verdict) return;
    for (const result of [...verdict.slide, ...verdict.nearby]) {
      if (result.grade === 4) continue;
      const tick = chart.judgeTicks[result.tickIndex];
      if (!tick) continue;
      const x = slideX(tick.lane + tick.width / 2);
      const y = this.y(result.ms);
      const color = gradeInk(GRADES[result.grade]);
      const dot = svg('circle', { cx: x, cy: y, r: 1.5, class: 'overview-slide-failure', fill: color });
      const name = svg('text', { x: x + (x >= 130 ? -3 : 3), y, fill: color, 'text-anchor': x >= 130 ? 'end' : 'start',
        class: 'overview-slide-grade' });
      name.textContent = slideGrade(result);
      this.failures.append(dot, name);
    }
  }

  paint(ms: number, route: SlideRoute, rightHand?: SlideRoute): void {
    const y = this.y(ms);
    if (this.cursorTransform) this.cursorTransform.setTranslate(0, y);
    else if (this.cursor.y1) this.cursor.y1.baseVal.value = this.cursor.y2.baseVal.value = y;
    if (!this.mini) {
      this.paintHand(this.live[0], route, ms, y);
      this.paintHand(this.live[1], rightHand, ms, y);
      return;
    }
    let mask = 0;
    for (let i = 0; i < route.length; i++) {
      const contact = route[i];
      if (ms < contact.points[0].ms || ms >= contact.points[contact.points.length - 1].ms) continue;
      const left = Math.max(0, Math.floor(slideEdge(contact, ms) + 1e-6));
      const right = Math.min(16, Math.ceil(slideEdge(contact, ms, true) - 1e-6));
      mask |= (1 << right) - (1 << left);
    }
    if (mask === this.pressed) return;
    this.pressed = mask;
    for (let i = 0; i < 16; i++) this.keys[i].toggleAttribute('data-held', !!(mask & (1 << i)));
  }

  private paintHand(rect: SVGRectElement, route: SlideRoute | undefined, ms: number, y: number): void {
    if (!rect.x) return;
    if (route) for (let i = 0; i < route.length; i++) {
      const contact = route[i];
      if (ms < contact.points[0].ms || ms >= contact.points[contact.points.length - 1].ms) continue;
      const left = slideEdge(contact, ms);
      rect.x.baseVal.value = slideX(left);
      rect.width.baseVal.value = (slideEdge(contact, ms, true) - left) * W;
      rect.y.baseVal.value = y - 0.8;
      rect.removeAttribute('visibility');
      return;
    }
    if (!rect.hasAttribute('visibility')) rect.setAttribute('visibility', 'hidden');
  }

  showCursor(visible: boolean): void {
    this.cursor.setAttribute('visibility', visible ? 'visible' : 'hidden');
  }
}
