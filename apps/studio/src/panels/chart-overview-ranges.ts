import { JUDGE_RANGE_BOUNDS, JudgeRangeKind, type JudgeRangeTable } from '@muniplay/core';
import type { OverviewAxis } from './chart-overview-axis.js';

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

export interface OverviewRange {
  readonly row: number;
  readonly lane: number;
  width: number;
  readonly gap: number;
  /** Height in ticks of an uncut ground window here, so neighbouring frames brighten together. */
  readonly span: number;
  fills: RangeRect[];
  /** Overlapping Air windows sit side by side: this one's place from the edge, and how many share the space. */
  track: number;
  tracks: number;
}

export const isAirRange = (kind: number) => kind === JudgeRangeKind.AIR || kind === JudgeRangeKind.AIR_CRUSH;

export function layoutAirTracks(ranges: readonly OverviewRange[], table: JudgeRangeTable, ticks: Float64Array): void {
  const early = (range: OverviewRange) => ticks[range.row * JUDGE_RANGE_BOUNDS];
  const late = (range: OverviewRange) => ticks[(range.row + 1) * JUDGE_RANGE_BOUNDS - 1];
  const air = ranges.filter(({ row }) => isAirRange(table.kind[row])).sort((a, b) => early(a) - early(b) || a.row - b.row);
  const groups: OverviewRange[][] = [];
  let active: { range: OverviewRange; group: OverviewRange[] }[] = [];
  for (const range of air) {
    active = active.filter((other) => late(other.range) > early(range));
    const touching = active.filter(({ range: other }) => other.lane < range.lane + range.width && range.lane < other.lane + other.width);
    range.track = 0;
    while (touching.some((other) => other.range.track === range.track)) range.track++;
    // Everything linked by overlaps uses one strip width, or neighbouring tracks would not line up.
    const group = touching[0]?.group ?? [];
    if (!touching.length) groups.push(group);
    for (const other of touching) {
      const joined = other.group;
      if (joined === group) continue;
      group.push(...joined);
      joined.length = 0;
      for (const entry of active) if (entry.group === joined) entry.group = group;
    }
    group.push(range);
    active.push({ range, group });
  }
  for (const group of groups) {
    const tracks = Math.max(0, ...group.map(({ track }) => track)) + 1;
    for (const range of group) range.tracks = tracks;
  }
}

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

export function layoutGroundFills(axis: Pick<OverviewAxis, 'atMs'>, table: JudgeRangeTable, ticks: Float64Array,
  ranges: readonly OverviewRange[], showHeaven = false): void {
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
        const midpoint = axis.atMs((time + other.time) / 2);
        const earlier = time < other.time ? range : other.range;
        const later = earlier === range ? other.range : range;
        if (midpoint < late) earlier.fills = subtract(earlier.fills, left, right, Math.max(early, midpoint), late);
        if (early < midpoint) later.fills = subtract(later.fills, left, right, early, Math.min(late, midpoint));
      }
    }
    active.length = kept;
    active.push(entry);
  }
}
