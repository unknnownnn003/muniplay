import {
  buildChartLayout, buildJudgeRanges, chartTickAtMs, JUDGE_RANGE_BOUNDS, MS_PER_FRAME, resTickToMsec, slideContactKeyMask,
  type ChartData, type NoteData, type PlayOptions, type SlideContact, type SlideRoute, type SlideVerdict,
} from '@muniplay/core';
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
let nextClip = 0;
type Ink = { node: SVGCircleElement | SVGTextElement; x: number; y: number; label?: string };

export function slidePlaybackMs(ms: number, elapsed: number, from: number, to: number): number {
  const duration = Math.max(1, to - from);
  const rate = duration < 120 ? 0.125 : duration < 350 ? 0.25 : duration < 1200 ? 0.5 : 1;
  return from + (ms - from + elapsed * rate) % duration;
}

export class SlidePlot {
  readonly root = svg('svg', { class: 'overview-slide-plot', viewBox: '0 0 160 100', preserveAspectRatio: 'none' });
  readonly notes = svg('g', {});
  readonly contacts = svg('g', {});
  private readonly pixel = svg('svg', { width: SLIDE_PLOT_WIDTH, height: SLIDE_PLOT_HEIGHT, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  private readonly beatGrid = svg('g', {});
  private readonly pointInk: Ink[] = [];
  private readonly gradeInk: Ink[] = [];
  private readonly keyInk: Ink[] = [];
  private readonly beatInk: Ink[] = [];
  private readonly beatLabels = svg('g', {});
  private readonly failureInk = svg('g', { class: 'overview-slide-failures' });
  private readonly selectedInk = svg('g', {});
  private readonly clipId = 'overview-slide-clip-' + ++nextClip;
  private observer?: ResizeObserver;
  private onHeight?: (height: number) => void;
  private pixelWidth = SLIDE_PLOT_WIDTH;
  private pixelHeight = SLIDE_PLOT_HEIGHT;
  private layout?: ReturnType<typeof buildChartLayout>;
  private play?: PlayOptions;
  private mineRanges = new Map<number, readonly [number, number]>();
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
      const text = svg('text', { class: 'overview-slide-lane-label' });
      text.textContent = String(i);
      this.keyInk.push({ node: text, x: slideX(i - 0.5), y: SLIDE_PLOT_HEIGHT });
      this.pixel.append(text);
    }
    const clip = svg('clipPath', { id: this.clipId });
    clip.append(svg('rect', { x: 0, y: 1, width: SLIDE_PLOT_WIDTH, height: 92 }));
    const track = svg('g', { 'clip-path': `url(#${this.clipId})` });
    this.root.append(clip, track);
    track.append(grid, this.notes, this.beatGrid, this.contacts, this.cursor);
    if (!mini) {
      this.live.push(svg('rect', { class: 'overview-slide-lift-indicator', height: 1.6, visibility: 'hidden' }),
        svg('rect', { class: 'overview-slide-lift-indicator overview-slide-right', height: 1.6, visibility: 'hidden' }));
      track.append(...this.live);
    }
    this.pixel.append(this.beatLabels, this.selectedInk, this.failureInk);
    this.root.append(this.pixel);
    this.resizeInk(SLIDE_PLOT_WIDTH, SLIDE_PLOT_HEIGHT);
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

  configure(chart: ChartData, play: PlayOptions, layout = buildChartLayout(chart)): void {
    this.play = play;
    this.layout = layout;
    this.mineRanges.clear();
  }

  observeSize(onHeight?: (height: number) => void): void {
    this.onHeight = onHeight;
    this.syncSize();
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(entries => {
        const { width, height } = entries[0].contentRect;
        this.resizeInk(width, height);
      });
      this.observer.observe(this.root);
    } else window.addEventListener('resize', this.syncSize);
  }

  unobserveSize(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.onHeight = undefined;
    window.removeEventListener('resize', this.syncSize);
  }

  private readonly syncSize = (): void => this.resizeInk(this.root.clientWidth, this.root.clientHeight);

  resizeInk(width: number, height: number): void {
    if (!width || !height) return;
    this.pixelWidth = width;
    this.pixelHeight = height;
    this.onHeight?.(height);
    this.pixel.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.positionInk();
  }

  private positionInk(): void {
    // The child SVG scales back into the parent viewport, keeping its ink in CSS pixels.
    const sy = this.pixelHeight / SLIDE_PLOT_HEIGHT;
    const sx = this.pixelWidth / SLIDE_PLOT_WIDTH;
    for (const { node, x } of this.keyInk) {
      node.setAttribute('x', String(x * sx));
      node.setAttribute('y', String(this.pixelHeight - 5));
    }
    let prior = Infinity;
    for (const { node, x, y } of this.beatInk) {
      const py = y * sy;
      const visible = prior - py >= 13 && py >= 10;
      node.setAttribute('visibility', visible ? 'visible' : 'hidden');
      node.setAttribute('x', String(x * sx + 2));
      node.setAttribute('y', String(py - 3));
      if (visible) prior = py;
    }
    for (const { node, x, y } of this.pointInk) {
      node.setAttribute('cx', String(x * sx));
      node.setAttribute('cy', String(y * sy));
    }
    const occupied: Array<{ x: number; y: number; width: number }> = [];
    for (const { node, x, y, label } of this.gradeInk) {
      const px = x * sx;
      const py = y * sy;
      const visible = y >= 2 && y <= 92;
      if (!label) {
        node.setAttribute('cx', String(px));
        node.setAttribute('cy', String(py));
        node.setAttribute('visibility', visible ? 'visible' : 'hidden');
        continue;
      }
      const width = label.length * 6 + 2;
      let shown = false;
      for (const right of [px + 7 + width <= this.pixelWidth - 2, px + 7 + width > this.pixelWidth - 2]) {
        const start = right ? px + 7 : px - 7 - width;
        if (!visible || start < 2 || start + width > this.pixelWidth - 2 ||
            occupied.some(rect => Math.abs(rect.y - py) < 11 && start < rect.x + rect.width && start + width > rect.x)) continue;
        occupied.push({ x: start, y: py, width });
        node.setAttribute('x', String(start));
        node.setAttribute('y', String(py));
        shown = true;
        break;
      }
      node.setAttribute('visibility', shown ? 'visible' : 'hidden');
    }
  }

  clearSelection(): void {
    this.pointInk.length = 0;
    this.selectedInk.replaceChildren();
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
    this.drawBeats(chart, offset);
    const bars = svg('g', {});
    const selectedRibbon = svg('g', {});
    const near = new Set(verdict?.nearby.map(tick => tick.noteId));
    const shown = this.mini && !near.size ? [note] : chart.notes;
    const localMines = this.mini && !near.size ? [] : chart.judgeTicks.filter(tick => tick.category === 'MINE' && !this.mineRanges.has(tick.noteId) &&
      (!this.mini || near.has(tick.noteId)) && tick.msec + offset >= this.from - 250 && tick.msec + offset <= this.to + 250);
    if (localMines.length && this.play) {
      const table = buildJudgeRanges({ ...chart, judgeTicks: localMines }, this.play);
      const offsetA = this.play.applyOffsetA ? Math.fround(this.play.offsetA) * MS_PER_FRAME : 0;
      for (let i = 0; i < table.noteId.length; i++) {
        const target = table.targetMs[i] + offsetA;
        const j = i * JUDGE_RANGE_BOUNDS;
        this.mineRanges.set(table.noteId[i], [target + table.bounds[j], target + table.bounds[j + 1]]);
      }
    }
    for (const entry of shown) {
      const own = entry.id === note.id;
      const mine = this.mineRanges.get(entry.id);
      if (!own && (this.mini && !near.has(entry.id) ||
          (mine?.[1] ?? entry.endMsec + offset) < this.from || (mine?.[0] ?? entry.msec + offset) > this.to)) continue;
      if (!(entry.kind in NOTE_COLORS) || entry.kind.startsWith('AIR')) continue;
      const path = entry.slideNodes?.length ? entry.slideNodes : entry.kind === 'HOLD' ? [
        { msec: entry.msec, lane: entry.lane, width: entry.width },
        { msec: entry.endMsec, lane: entry.endLane, width: entry.endWidth },
      ] : null;
      const color = NOTE_COLORS[entry.kind];
      const ink = !own && entry.kind === 'SLIDE' ? ' is-other-slide' : near.has(entry.id) ? '' : ' is-context';
      if (mine) this.notes.append(svg('rect', { x: slideX(entry.lane), width: entry.width * W,
        y: this.y(mine[1]), height: this.y(mine[0]) - this.y(mine[1]), fill: color, stroke: color,
        class: 'overview-slide-mine-zone' + ink }));
      if (path) {
        let d = '';
        for (const n of path) d += `${d ? 'L' : 'M'}${coord(slideX(n.lane))} ${coord(this.y(n.msec + offset))}`;
        for (let i = path.length - 1; i >= 0; i--) {
          const n = path[i];
          d += `L${coord(slideX(n.lane + n.width))} ${coord(this.y(n.msec + offset))}`;
        }
        (own ? selectedRibbon : this.notes).append(svg('path', { d: d + 'Z', stroke: color, fill: color,
          class: own ? 'overview-slide-chart' : 'overview-slide-near-ribbon' + ink }));
        if (own) continue;
      }
      const y = this.y(entry.msec + offset);
      const klass = 'overview-slide-near-mark' + ink + (entry.kind === 'MINE' ? ' is-mine' : '');
      bars.append(svg('line', { x1: slideX(entry.lane), x2: slideX(entry.lane + entry.width), y1: y, y2: y, stroke: color, class: klass }));
    }
    this.notes.append(selectedRibbon, bars);
    const ticks = verdict?.slide;
    if (ticks?.length) {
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

  private drawBeats(chart: ChartData, offset: number): void {
    this.beatGrid.replaceChildren();
    this.beatLabels.replaceChildren();
    this.beatInk.length = 0;
    if (!this.layout) return;
    const bars = this.layout.measures;
    const from = chartTickAtMs(chart, this.from - offset);
    const to = chartTickAtMs(chart, this.to - offset);
    let last = Infinity;
    let beatLines = '';
    let barLines = '';
    let lastBar = Infinity;
    for (let i = firstIndex(bars, from, bar => bar.endTick); i < bars.length; i++) {
      const bar = bars[i];
      if (bar.startTick > to) break;
      const step = chart.header.resolution / bar.denominator;
      if (!(step > 0)) continue;
      for (let tick = bar.startTick + Math.max(0, Math.ceil((from - bar.startTick) / step - 1e-7)) * step;
        tick < bar.endTick && tick <= to; tick += step) {
        const ms = resTickToMsec(chart.bpmTable, tick, chart.header.resolution) + offset;
        const y = this.y(ms);
        const barStart = tick === bar.startTick;
        if ((barStart ? lastBar : last) - y < 2.4) continue;
        const line = `M${X} ${coord(y)}H${slideX(16)}`;
        if (barStart) {
          barLines += line;
          lastBar = y;
        } else beatLines += line;
        if (!this.mini) {
          const label = svg('text', { class: barStart ? 'overview-slide-measure-label' : 'overview-slide-beat-label' });
          label.textContent = barStart ? String(bar.number) : String(bar.number) + '.' + (Math.round((tick - bar.startTick) / step) + 1);
          this.beatInk.push({ node: label, x: X, y });
          this.beatLabels.append(label);
        }
        last = y;
      }
    }
    if (beatLines) this.beatGrid.append(svg('path', { d: beatLines, class: 'overview-slide-beats' }));
    if (barLines) this.beatGrid.append(svg('path', { d: barLines, class: 'overview-slide-measures' }));
    if (this.beatInk.length) this.positionInk();
  }

  private drawCheckpoint(chart: ChartData, index: number, ms: number): void {
    const tick = chart.judgeTicks[index];
    if (!tick || ms < this.from || ms > this.to) return;
    const y = this.y(ms);
    this.notes.append(svg('line', { x1: slideX(tick.lane), x2: slideX(tick.lane + tick.width),
      y1: y, y2: y, class: 'overview-slide-checkpoint' }));
  }

  band(contact: SlideContact, style: string, left = 0, right = 0): void {
    const points = contact.points;
    if (points.length < 2) return;
    const start = points[0];
    if (start.ms > this.to || points[points.length - 1].ms < this.from) return;
    let d = `M${coord(slideX(start.lane - left))} ${coord(this.y(start.ms))}`;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const y = coord(this.y(b.ms));
      if (a.toNext === 'hold') d += `V${y}`;
      if (i < points.length - 1 || a.toNext === 'slide') d += `L${coord(slideX(b.lane - left))} ${y}`;
    }
    const last = points.length - 1;
    const release = points[last - 1].toNext === 'hold' ? points[last - 1] : points[last];
    d += `H${coord(slideX(release.lane + release.width + right))}`;
    for (let i = last; i > 0; i--) {
      const a = points[i - 1], b = points[i];
      const x = coord(slideX(a.lane + a.width + right));
      if (a.toNext === 'hold' && i !== last) d += `H${x}`;
      d += `L${x} ${coord(this.y(a.ms))}`;
    }
    d += 'Z';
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
      else if (y >= 2 && y <= 92) {
        const node = svg('circle', { r: 4, class: 'overview-slide-grip-point' });
        this.pointInk.push({ node, x: slideX(point.lane + point.width / 2), y });
        this.selectedInk.append(node);
      }
    }
    this.positionInk();
  }

  setPending(pending: boolean): void {
    this.failureInk.classList.toggle('is-pending', pending);
  }

  showFailures(chart: ChartData, verdict?: SlideVerdict): void {
    this.failureInk.replaceChildren();
    this.gradeInk.length = 0;
    if (!verdict) return;
    const ordered = [...verdict.slide, ...verdict.nearby].sort((a, b) => a.grade - b.grade || a.ms - b.ms);
    for (const result of ordered) {
      if (result.grade === 4 || result.ms < this.from || result.ms > this.to) continue;
      const tick = chart.judgeTicks[result.tickIndex];
      if (!tick) continue;
      const x = slideX(tick.lane + tick.width / 2);
      const y = this.y(result.ms);
      const color = gradeInk(GRADES[result.grade]);
      const dot = svg('circle', { r: 4, class: 'overview-slide-failure', fill: color });
      const name = svg('text', { fill: color, class: 'overview-slide-grade' });
      const label = slideGrade(result);
      name.textContent = label;
      this.gradeInk.push({ node: dot, x, y }, { node: name, x, y, label });
      this.failureInk.prepend(dot, name);
    }
    this.positionInk();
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
      const left = slideEdge(contact, ms);
      mask |= slideContactKeyMask(left, slideEdge(contact, ms, true) - left);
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
