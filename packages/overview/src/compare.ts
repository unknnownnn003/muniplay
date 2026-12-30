import {
  CHART_TIME_QUANTUM_MS, chartShiftAt, diffCharts, type ChartChangeKind, type ChartChangeRegion, type ChartData, type ChartDiff, type ChartNoteChange, type NoteData,
} from '@muniplay/core';
import type { OverviewAxis } from './axis.js';
import type { OverviewColumnSpan } from './columns.js';
import { LANE_WIDTH, TICK_HEIGHT } from './model.js';
import type { OverviewText } from './text.js';

export type CompareSide = 'both' | 'before' | 'after';
export type ChangeTone = 'added' | 'removed' | 'changed';

/** Two revisions of one chart. */
export interface OverviewComparison {
  readonly before: ChartData;
  readonly after: ChartData;
  /** Computed when left out. It must belong to these two charts. */
  readonly diff?: ChartDiff;
  /** Version or date beside "before" and "after". */
  readonly beforeLabel?: string;
  readonly afterLabel?: string;
}

/** The dash pattern tells the tones apart without colour. */
export const CHANGE_INK: Record<ChangeTone, string> = { added: '#5fe08f', removed: '#ff7d92', changed: '#ffd166' };
const NOTE_KINDS: ReadonlyArray<readonly [ChartChangeKind, keyof OverviewText]> = [
  ['time', 'diffTime'], ['lane', 'diffLane'], ['width', 'diffWidth'], ['type', 'diffType'], ['direction', 'diffDirection'],
  ['height', 'diffHeight'], ['length', 'diffLength'], ['shape', 'diffShape'], ['timeline', 'diffTimeline'],
];
const CONTROL_KINDS: ReadonlyArray<readonly [ChartChangeKind, keyof OverviewText]> = [
  ['shift', 'diffShift'], ['bpm', 'diffBpm'], ['meter', 'diffMeter'], ['scroll', 'diffScroll'], ['cues', 'diffCues'],
];
const HEAD_HALF = 5.5;

interface ChangeShape {
  readonly tone: ChangeTone;
  /** Drawn dashed: where the note was in the older chart. */
  readonly old: boolean;
  /** Runs of position, left edge and right edge along the note. One entry for a single note. */
  readonly path: ReadonlyArray<readonly [number, number, number]>;
  readonly from: number;
  readonly to: number;
}

interface Band {
  readonly region: ChartChangeRegion;
  readonly from: number;
  readonly to: number;
}

/** Regions use the clock of the newer chart. This gives the same place on the older one. */
function beforeTime(diff: ChartDiff, ms: number): number {
  for (const { startMs, endMs, offsetMs } of diff.shifts) {
    const time = ms - offsetMs;
    if (time >= startMs - CHART_TIME_QUANTUM_MS && time <= endMs + CHART_TIME_QUANTUM_MS) return time;
  }
  // Time that was inserted has no place of its own: point at the seam.
  const seam = diff.shifts.find(({ startMs, endMs }) => ms >= startMs && ms <= endMs);
  return seam ? seam.offsetMs > 0 ? seam.startMs : seam.endMs : ms;
}

/** Start and end of a region on the chart that a side shows. */
export function regionSpan(diff: ChartDiff, { startMs, endMs }: ChartChangeRegion, side: CompareSide): readonly [number, number] {
  if (side !== 'before') return [startMs, endMs];
  const start = beforeTime(diff, startMs);
  return [start, Math.max(start, beforeTime(diff, endMs))];
}

export function changeTone(change: ChartNoteChange): ChangeTone {
  return change.before ? change.after ? 'changed' : 'removed' : 'added';
}

function notePath(note: NoteData, at: (ms: number) => number): Array<readonly [number, number, number]> {
  const edge = (ms: number, lane: number, width: number) => [at(ms), lane * LANE_WIDTH, (lane + width) * LANE_WIDTH] as const;
  const path = [edge(note.msec, note.lane, note.width)];
  if (note.slideNodes?.length) for (const node of note.slideNodes.slice(1)) path.push(edge(node.msec, node.lane, node.width));
  else if (note.airCrushNodes?.length) for (const node of note.airCrushNodes.slice(1)) path.push(edge(node.msec, node.lane, node.width));
  else if (note.endMsec > note.msec) path.push(edge(note.endMsec, note.endLane, note.endWidth));
  else if (note.airSlideNodes?.length) for (const node of note.airSlideNodes) path.push(edge(node.msec, node.lane, node.width));
  else if (note.airHoldNodes?.length) path.push(edge(note.airHoldNodes[note.airHoldNodes.length - 1].msec, note.lane, note.width));
  return path;
}

/** The marks that show the difference on one of the two charts. */
export class ComparisonOverlay {
  private readonly shapes: ChangeShape[] = [];
  private readonly bands: Band[] = [];
  focused = -1;

  constructor(before: ChartData, after: ChartData, readonly diff: ChartDiff, side: CompareSide, axis: OverviewAxis,
    /** Names of the older and the newer chart for the exported picture. */
    public labels: readonly [string, string]) {
    const now = (ms: number) => axis.atMs(ms);
    // On the newer chart an old note belongs where the shift took its surroundings.
    const moved = (note: NoteData) => {
      const offset = side === 'before' ? 0 : chartShiftAt(diff, note.msec);
      return (ms: number) => axis.atMs(ms + offset);
    };
    for (const change of diff.notes) {
      const tone = changeTone(change);
      const long = tone !== 'changed' || change.changes.some((kind) => kind === 'length' || kind === 'shape' || kind === 'time');
      if (change.before && side !== 'after') {
        const note = before.notes[change.before.index];
        this.add(note, moved(note), tone, true, long);
      }
      if (change.after && side !== 'before') this.add(after.notes[change.after.index], now, tone, false, long);
    }
    for (const region of diff.regions) {
      const [start, end] = regionSpan(diff, region, side);
      this.bands.push({ region, from: now(start), to: now(end) });
    }
  }

  private add(note: NoteData, at: (ms: number) => number, tone: ChangeTone, old: boolean, long: boolean): void {
    const path = notePath(note, at);
    if (!long) path.length = 1;
    this.shapes.push({ tone, old, path, from: path[0][0], to: path[path.length - 1][0] });
  }

  draw(ctx: CanvasRenderingContext2D, column: OverviewColumnSpan, x: number, tickBase: number, width: number, scale: number): void {
    const { startTick, endTick } = column;
    const y = (position: number) => tickBase - position * TICK_HEIGHT;
    const line = Math.max(1.4, Math.min(2.4, 1.5 / scale));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 7, y(endTick) - HEAD_HALF, width + 14, (endTick - startTick) * TICK_HEIGHT + 2 * HEAD_HALF);
    ctx.clip();
    for (let i = 0; i < this.bands.length; i++) {
      const { from, to } = this.bands[i];
      if (to < startTick || from >= endTick) continue;
      const top = y(to) - HEAD_HALF;
      const height = y(from) + HEAD_HALF - top;
      const focused = i === this.focused;
      ctx.globalAlpha = focused ? 0.14 : 0.06;
      ctx.fillStyle = CHANGE_INK.changed;
      ctx.fillRect(x, top, width, height);
      ctx.globalAlpha = focused ? 1 : 0.75;
      ctx.fillRect(x - 6, top, Math.max(focused ? 4 : 2.5, 1.5 / scale), height);
    }
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    for (const { tone, old, path, from, to } of this.shapes) {
      if (to < startTick || from >= endTick) continue;
      ctx.beginPath();
      if (path.length > 1) {
        ctx.moveTo(x + path[0][1], y(path[0][0]));
        for (let i = 1; i < path.length; i++) ctx.lineTo(x + path[i][1], y(path[i][0]));
        for (let i = path.length - 1; i >= 0; i--) ctx.lineTo(x + path[i][2], y(path[i][0]));
        ctx.closePath();
      }
      const [, left, right] = path[0];
      ctx.rect(x + left, y(from) - HEAD_HALF, right - left, 2 * HEAD_HALF);
      ctx.fillStyle = CHANGE_INK[tone];
      ctx.globalAlpha = tone === 'removed' ? 0.26 : old ? 0.08 : 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.setLineDash(old ? [3.5, 2.5] : []);
      // A dark edge keeps the outline readable on bright notes.
      ctx.strokeStyle = 'rgba(6, 8, 13, 0.85)';
      ctx.lineWidth = line + 1.4;
      ctx.stroke();
      ctx.strokeStyle = CHANGE_INK[tone];
      ctx.lineWidth = line;
      ctx.stroke();
    }
    ctx.restore();
  }
}

export interface ChangePart {
  readonly tone?: ChangeTone;
  readonly text: string;
}

const countText = (text: string, count: number) => text.replace('{count}', String(count));

/** Words for the counts of a whole comparison or one region, coloured parts first. */
export function describeCounts(counts: ChartDiff['summary'], notes: readonly ChartNoteChange[], copy: OverviewText): ChangePart[] {
  const parts: ChangePart[] = [];
  const changed = notes.reduce((sum, change) => sum + Number(changeTone(change) === 'changed'), 0);
  if (counts.added) parts.push({ tone: 'added', text: countText(copy.diffAdded, counts.added) });
  if (counts.removed) parts.push({ tone: 'removed', text: countText(copy.diffRemoved, counts.removed) });
  if (changed) {
    const kinds = NOTE_KINDS.filter(([kind]) => counts[kind]).map(([kind, key]) => countText(copy[key] as string, counts[kind]!));
    parts.push({ tone: 'changed', text: countText(copy.diffChanged, changed) + (kinds.length ? copy.diffDetail.replace('{kinds}', kinds.join(' · ')) : '') });
  }
  for (const [kind, key] of CONTROL_KINDS) if (counts[kind]) parts.push({ text: copy[key] as string });
  return parts;
}

export function regionNotes(diff: ChartDiff, region: ChartChangeRegion): ChartNoteChange[] {
  return diff.notes.filter(({ before, after }) => {
    const start = Math.min(before ? before.startMs + chartShiftAt(diff, before.startMs) : Infinity, after?.startMs ?? Infinity);
    return start >= region.startMs - CHART_TIME_QUANTUM_MS && start <= region.endMs + CHART_TIME_QUANTUM_MS;
  });
}

const signedShift = (ms: number, copy: OverviewText) => (ms < 0 ? copy.compareEarlier : copy.compareLater)
  .replace('{ms}', String(+Math.abs(ms).toFixed(1)));

/** One region in words. Value changes also name the old and the new value. */
export function describeRegion(diff: ChartDiff, region: ChartChangeRegion, copy: OverviewText): ChangePart[] {
  const notes = regionNotes(diff, region);
  const overlaps = (item: { startMs: number }) => item.startMs >= region.startMs && item.startMs <= region.endMs;
  return describeCounts(region.counts, notes, copy).map((part) => {
    if (part.text === copy.diffBpm) {
      const change = diff.bpm.find(overlaps);
      if (change) return { text: `BPM ${+(change.before ?? 0).toFixed(3)} → ${+(change.after ?? 0).toFixed(3)}` };
    }
    if (part.text === copy.diffShift) {
      const shift = diff.shifts.find(({ startMs, endMs, offsetMs }) =>
        Math.min(startMs, startMs + offsetMs) <= region.endMs && Math.max(endMs, endMs + offsetMs) >= region.startMs);
      if (shift) return { text: `${copy.diffShift} · ${signedShift(shift.offsetMs, copy)}` };
    }
    return part;
  });
}

export function comparisonDiff({ before, after, diff }: OverviewComparison): ChartDiff {
  return diff ?? diffCharts(before, after);
}
