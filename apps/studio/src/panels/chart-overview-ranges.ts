import { JUDGE_RANGE_BOUNDS, JudgeRangeKind, chartTickAtMs, type ChartData, type JudgeRangeTable } from '@muniplay/core';

export const GRADES = ['miss', 'attack', 'justice', 'critical', 'heaven'] as const;
export const GRADE_LABELS = ['MISS', 'ATTACK', 'JUSTICE', 'JC', 'JHV'] as const;
export const RANGE_GRADES = [...GRADES, 'critical', 'justice', 'attack', 'miss'] as const;
const BAND_LABELS = [...GRADE_LABELS, 'JC', 'JUSTICE', 'ATTACK', 'MISS'] as const;

export interface RangeRect {
  readonly left: number;
  readonly right: number;
  readonly early: number;
  readonly late: number;
}

export interface RangeText {
  readonly text: string;
  width: number;
}

interface RangeLabel {
  readonly early: number;
  readonly late: number;
  /** The grade boundary, in ticks, that the printed value belongs to. */
  readonly bound: number;
  readonly darkAt: number;
  readonly full: RangeText;
  readonly value: RangeText;
}

export interface OverviewRange {
  readonly row: number;
  readonly lane: number;
  width: number;
  readonly gap: number;
  /** Height in ticks of an uncut ground window here, so neighbouring frames brighten together. */
  readonly span: number;
  fills: RangeRect[];
  labels: RangeLabel[];
  labelScale: number;
}

export const isAirRange = (kind: number) => kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;

function subtract(rects: RangeRect[], left: number, right: number, early: number, late: number): RangeRect[] {
  const result: RangeRect[] = [];
  for (const rect of rects) {
    const l = Math.max(left, rect.left);
    const r = Math.min(right, rect.right);
    const a = Math.max(early, rect.early);
    const b = Math.min(late, rect.late);
    if (l >= r || a >= b) {
      result.push(rect);
      continue;
    }
    if (rect.early < a) result.push({ ...rect, late: a });
    if (b < rect.late) result.push({ ...rect, early: b });
    if (rect.left < l) result.push({ left: rect.left, right: l, early: a, late: b });
    if (r < rect.right) result.push({ left: r, right: rect.right, early: a, late: b });
  }
  return result;
}

export function layoutGroundFills(chart: ChartData, table: JudgeRangeTable, ticks: Float64Array,
  ranges: readonly OverviewRange[], notePadding: number): RangeText[] {
  const texts = new Map<string, RangeText>();
  const intern = (text: string) => {
    let entry = texts.get(text);
    if (!entry) texts.set(text, entry = { text, width: NaN });
    return entry;
  };
  const ordered: { range: OverviewRange; rect: RangeRect; time: number }[] = [];
  for (const range of ranges) {
    const { row, lane, width } = range;
    if (isAirRange(table.kind[row])) continue;
    const mine = table.kind[row] === JudgeRangeKind.MINE;
    const start = row * JUDGE_RANGE_BOUNDS;
    const count = mine ? 1 : RANGE_GRADES.length;
    const rect = { left: Math.max(0, lane), right: Math.min(16, lane + width), early: ticks[start], late: ticks[start + count] };
    if (rect.left >= rect.right || rect.early >= rect.late) continue;
    range.fills.push(rect);
    ordered.push({ range, rect, time: table.targetMs[row] });
    const noteTick = chart.judgeTicks[table.tickIndex[row]].resTick;
    const addLabel = (early: number, late: number, band: number, bound: number) => {
      if (early >= late) return;
      const ms = table.bounds[bound];
      const value = `${ms < 0 ? '−' : '+'}${Math.abs(ms).toFixed(1)}`;
      const name = mine ? 'MINE' : BAND_LABELS[band];
      const darkAt = name === 'JHV' ? 0.42 : name === 'JC' ? 0.49 : Infinity;
      range.labels.push({ early, late, bound: ticks[bound], darkAt, full: intern(`${name} ${value}`), value: intern(value) });
    };
    for (let i = 0; i < count; i++) {
      const from = ticks[start + i];
      const to = ticks[start + i + 1];
      addLabel(from, Math.min(to, noteTick - notePadding), i, start + i);
      addLabel(Math.max(from, noteTick + notePadding), to, i, start + i + 1);
    }
  }

  ordered.sort((a, b) => a.rect.early - b.rect.early);
  const active: typeof ordered = [];
  for (const entry of ordered) {
    const { range, rect, time } = entry;
    let kept = 0;
    for (const other of active) {
      if (other.rect.late <= rect.early) continue;
      active[kept++] = other;
      const left = Math.max(rect.left, other.rect.left);
      const right = Math.min(rect.right, other.rect.right);
      if (left >= right) continue;
      const early = rect.early;
      const late = Math.min(rect.late, other.rect.late);
      // Only remove the part where the other active window is closer in time.
      if (time === other.time) {
        const loser = range.row > other.range.row ? range : other.range;
        loser.fills = subtract(loser.fills, left, right, early, late);
      } else {
        const midpoint = chartTickAtMs(chart, (time + other.time) / 2);
        const earlier = time < other.time ? range : other.range;
        const later = earlier === range ? other.range : range;
        if (midpoint < late) earlier.fills = subtract(earlier.fills, left, right, Math.max(early, midpoint), late);
        if (early < midpoint) later.fills = subtract(later.fills, left, right, early, Math.min(late, midpoint));
      }
    }
    active.length = kept;
    active.push(entry);
  }
  return Array.from(texts.values());
}
