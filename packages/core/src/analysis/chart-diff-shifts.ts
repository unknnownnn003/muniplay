import { CHART_TIME_QUANTUM_MS, type NotationNote } from './chart-notation.js';

export interface ChartShift {
  /** Inclusive head-time range on the before chart in milliseconds. */
  readonly startMs: number;
  readonly endMs: number;
  /** Add to the before timestamp to obtain the after timestamp. */
  readonly offsetMs: number;
  /** True when a single offset explains the chart, including any local residual edits. */
  readonly wholeChart: boolean;
}

type Onset = Pick<NotationNote, 'time' | 'lane' | 'width' | 'type'> & { body: string };
type Match = readonly [before: number, after: number];

interface Chord {
  time: number;
  key: string;
}

interface Run {
  first: Match;
  last: Match;
  offset: number;
  gain: number;
  support: number;
}

function chords(sorted: readonly Onset[]): Chord[] {
  const result: Chord[] = [];
  for (let i = 0; i < sorted.length;) {
    const time = sorted[i].time;
    const keys: string[] = [];
    do {
      const note = sorted[i++];
      keys.push(JSON.stringify([note.lane, note.width, note.type, note.body]));
    } while (sorted[i]?.time === time);
    result.push({ time: Math.round(time / CHART_TIME_QUANTUM_MS), key: keys.sort().join(';') });
  }
  return result;
}

function occurrences(items: readonly Chord[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const { time, key } of items) {
    const times = groups.get(key);
    if (times) times.push(time);
    else groups.set(key, [time]);
  }
  return groups;
}

function offsetCandidates(a: readonly Chord[], b: readonly Chord[]): number[] {
  const right = occurrences(b);
  const votes = new Map<number, number>();
  const vote = (offset: number) => {
    if (Math.abs(offset) >= 2) votes.set(offset, (votes.get(offset) ?? 0) + 1);
  };
  for (const [key, x] of occurrences(a)) {
    const y = right.get(key);
    if (!y) continue;
    let j = 0;
    for (let i = 0; i < x.length; i++) {
      while (j < y.length && y[j] < x[i]) j++;
      // Pair by rank from either edge and by nearby occurrences on the clock.
      const ranks = [i, i + y.length - x.length, j];
      for (const rank of ranks) {
        for (let k = Math.max(0, rank - 1); k < Math.min(y.length, rank + 2); k++) vote(y[k] - x[i]);
      }
    }
  }

  const ranked = [...votes].map(([offset, count]) => ({
    offset, count, nearby: count + (votes.get(offset - 1) ?? 0) + (votes.get(offset + 1) ?? 0),
  })).sort((x, y) => y.nearby - x.nearby || y.count - x.count ||
    Math.abs(x.offset) - Math.abs(y.offset) || x.offset - y.offset);
  const offsets: number[] = [];
  for (const { offset } of ranked) {
    if (offsets.every(other => Math.abs(offset - other) > 1)) offsets.push(offset);
    if (offsets.length === 16) break;
  }
  return offsets;
}

function matchAtOffset(a: readonly Chord[], b: readonly Chord[], offset: number): Match[] {
  const matches: Match[] = [];
  const tolerance = offset === 0 ? 0 : 1;
  for (let i = 0, j = 0; i < a.length && j < b.length; i++) {
    const target = a[i].time + offset;
    while (j < b.length && b[j].time < target - tolerance) j++;
    for (let k = j; k < b.length && b[k].time <= target + tolerance; k++) {
      if (a[i].key !== b[k].key) continue;
      matches.push([i, k]);
      j = k + 1;
      break;
    }
  }
  return matches;
}

function stationaryPrefix(length: number, matches: readonly Match[], side: 0 | 1): Uint32Array {
  const sum = new Uint32Array(length + 1);
  for (const pair of matches) sum[pair[side] + 1] = 1;
  for (let i = 1; i < sum.length; i++) sum[i] += sum[i - 1];
  return sum;
}

function collectRuns(matches: readonly Match[], offset: number, stationaryA: Uint32Array, stationaryB: Uint32Array): Run[] {
  const runs: Run[] = [];
  const stationaryAtBoth = ([i, j]: Match) =>
    stationaryA[i + 1] > stationaryA[i] && stationaryB[j + 1] > stationaryB[j];
  for (let i = 0; i < matches.length;) {
    let end = i + 1;
    while (end < matches.length &&
      matches[end][0] - matches[end - 1][0] <= 4 && matches[end][1] - matches[end - 1][1] <= 4) end++;
    let firstMatch = i;
    let lastMatch = end - 1;
    while (firstMatch <= lastMatch && stationaryAtBoth(matches[firstMatch])) firstMatch++;
    while (lastMatch >= firstMatch && stationaryAtBoth(matches[lastMatch])) lastMatch--;
    i = end;
    const support = lastMatch - firstMatch + 1;
    if (support < 3) continue;
    const first = matches[firstMatch];
    const last = matches[lastMatch];
    const occupied = Math.max(last[0] - first[0], last[1] - first[1]) + 1;
    const stable = Math.max(stationaryA[last[0] + 1] - stationaryA[first[0]], stationaryB[last[1] + 1] - stationaryB[first[1]]);
    if (support / occupied >= 0.75 && support > stable) {
      runs.push({ first, last, offset, gain: support - stable, support });
    }
  }
  return runs;
}

function selectRuns(runs: Run[], targetLength: number): Run[] {
  runs.sort((a, b) => a.first[0] - b.first[0] || a.first[1] - b.first[1]);
  const ready = runs.map((_, i) => i).sort((i, j) => runs[i].last[0] - runs[j].last[0]);
  const scores = new Float64Array(runs.length);
  const predecessors = new Int32Array(runs.length).fill(-1);
  const bestEnding = new Int32Array(targetLength + 1).fill(-1);
  const score = (i: number) => i < 0 ? 0 : scores[i];
  let next = 0;
  let best = -1;
  // Chain disjoint runs in both charts by maximizing the gain over stationary matches.
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    while (next < ready.length && runs[ready[next]].last[0] < run.first[0]) {
      const prior = ready[next++];
      for (let k = runs[prior].last[1] + 1; k < bestEnding.length; k += k & -k) {
        if (scores[prior] > score(bestEnding[k])) bestEnding[k] = prior;
      }
    }
    let previous = -1;
    for (let k = run.first[1]; k > 0; k -= k & -k) {
      if (score(bestEnding[k]) > score(previous)) previous = bestEnding[k];
    }
    predecessors[i] = previous;
    scores[i] = score(previous) + run.gain * (targetLength + 1) + run.support;
    if (scores[i] > score(best)) best = i;
  }
  const result: Run[] = [];
  for (; best >= 0; best = predecessors[best]) result.push(runs[best]);
  return result.reverse();
}

function leavesStationaryNotes(stationary: readonly Match[], shifted: readonly Match[]): boolean {
  const before = new Set(shifted.map(pair => pair[0]));
  const after = new Set(shifted.map(pair => pair[1]));
  return stationary.some(([i, j]) => !before.has(i) && !after.has(j));
}

const inMs = (time: number) => time / (1 / CHART_TIME_QUANTUM_MS);

/** The input onsets are sorted by time. Candidate scans are bounded even for one repeating chord. */
export function findChartShifts(before: readonly Onset[], after: readonly Onset[]): ChartShift[] {
  if (!before.length || !after.length ||
      before.length === after.length && before.every((note, i) => note.time === after[i].time)) return [];

  const a = chords(before);
  const b = chords(after);
  if (a.length === 1 && b.length === 1) {
    const offset = b[0].time - a[0].time;
    return before.length >= 2 && a[0].key === b[0].key && Math.abs(offset) >= 2
      ? [{ startMs: inMs(a[0].time), endMs: inMs(a[0].time), offsetMs: inMs(offset), wholeChart: true }] : [];
  }

  const stationary = matchAtOffset(a, b, 0);
  const longer = Math.max(a.length, b.length);
  if (stationary.length === Math.min(a.length, b.length) || stationary.length >= Math.max(3, longer - 1)) return [];
  const prefixA = stationaryPrefix(a.length, stationary, 0);
  const prefixB = stationaryPrefix(b.length, stationary, 1);
  const runs: Run[] = [];
  let whole: { offset: number; support: number } | undefined;
  for (const offset of offsetCandidates(a, b)) {
    const matches = matchAtOffset(a, b, offset);
    const first = matches[0];
    const last = matches.at(-1);
    if (first && last && matches.length >= Math.max(2, longer * 0.85) && matches.length > stationary.length &&
        first[0] <= 2 && first[1] <= 2 && last[0] >= a.length - 3 && last[1] >= b.length - 3 &&
        !leavesStationaryNotes(stationary, matches)) {
      if (!whole || matches.length > whole.support) whole = { offset, support: matches.length };
    } else runs.push(...collectRuns(matches, offset, prefixA, prefixB));
  }
  if (whole) return [{
    startMs: inMs(a[0].time), endMs: inMs(a[a.length - 1].time), offsetMs: inMs(whole.offset), wholeChart: true,
  }];
  return selectRuns(runs, b.length).map(({ first, last, offset }) => ({
    startMs: inMs(a[first[0]].time), endMs: inMs(a[last[0]].time), offsetMs: inMs(offset), wholeChart: false,
  }));
}
