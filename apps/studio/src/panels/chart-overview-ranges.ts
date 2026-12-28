import { JUDGE_RANGE_BOUNDS, JudgeRangeKind, chartTickAtMs, type ChartData, type JudgeRangeTable } from '@muniplay/core';

export const GRADES = ['miss', 'attack', 'justice', 'critical', 'heaven'] as const;
export const GRADE_LABELS = ['MISS', 'ATTACK', 'JUSTICE', 'JC', 'JHV'] as const;
const BAND_GRADES = [...GRADES, 'critical', 'justice', 'attack', 'miss'] as const;
type RangeGrade = typeof GRADES[number] | 'mine';

interface RangeBand {
  readonly grade: RangeGrade;
  readonly from: number;
  readonly to: number;
}

const SPLIT_BANDS: readonly RangeBand[] = BAND_GRADES.map((grade, from) => ({ grade, from, to: from + 1 }));
const MERGED_BANDS: readonly RangeBand[] = [
  ...SPLIT_BANDS.slice(0, 3), { grade: 'critical', from: 3, to: 6 }, ...SPLIT_BANDS.slice(6),
];
const MINE_BANDS: readonly RangeBand[] = [{ grade: 'mine', from: 0, to: 1 }];

export const rangeBands = (kind: number, showHeaven: boolean) =>
  kind === JudgeRangeKind.MINE ? MINE_BANDS : showHeaven ? SPLIT_BANDS : MERGED_BANDS;

export interface RangeRect {
  readonly left: number;
  readonly right: number;
  readonly early: number;
  readonly late: number;
}

export interface RangeText {
  readonly text: string;
  readonly bit: number;
  width: number;
}

interface RangeLabel {
  readonly early: number;
  readonly late: number;
  readonly name: RangeText;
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
  firstColumn: number;
  endColumn: number;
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
  ranges: readonly OverviewRange[], notePadding: number, showHeaven = false): RangeText[] {
  const texts = new Map<RangeGrade, RangeText>();
  const intern = (grade: RangeGrade) => {
    let entry = texts.get(grade);
    if (!entry) {
      const i = grade === 'mine' ? GRADES.length : GRADES.indexOf(grade);
      texts.set(grade, entry = { text: GRADE_LABELS[i] ?? 'MINE', bit: 1 << i, width: NaN });
    }
    return entry;
  };
  const ordered: { range: OverviewRange; rect: RangeRect; time: number }[] = [];
  for (const range of ranges) {
    const { row, lane, width } = range;
    if (isAirRange(table.kind[row])) continue;
    const bands = rangeBands(table.kind[row], showHeaven);
    const start = row * JUDGE_RANGE_BOUNDS;
    const rect = { left: Math.max(0, lane), right: Math.min(16, lane + width), early: ticks[start], late: ticks[start + bands[bands.length - 1].to] };
    if (rect.left >= rect.right || rect.early >= rect.late) continue;
    range.fills.push(rect);
    ordered.push({ range, rect, time: table.targetMs[row] });
    const noteTick = chart.judgeTicks[table.tickIndex[row]].resTick;
    // Try later bands first, including when the note splits a band's centre.
    for (let i = bands.length - 1; i >= 0; i--) {
      const { grade, from, to } = bands[i];
      const early = ticks[start + from];
      const late = ticks[start + to];
      const lateStart = Math.max(early, noteTick + notePadding);
      const earlyEnd = Math.min(late, noteTick - notePadding);
      if (lateStart < late) range.labels.push({ early: lateStart, late, name: intern(grade) });
      if (early < earlyEnd) range.labels.push({ early, late: earlyEnd, name: intern(grade) });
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
