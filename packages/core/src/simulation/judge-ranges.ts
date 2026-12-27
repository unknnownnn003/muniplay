import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, type AirLadderJudgeWindow } from '../constants.js';
import { normalizePlayOptions, type PlayOptions } from '../options.js';
import type { ChartData } from '../types.js';
import { LaneArbiter, selectHeadWindow } from './arbiter.js';
import { airWindowCentre, selectAirMotion } from './judge.js';

export const JUDGE_RANGE_BOUNDS = 10;

export const JudgeRangeKind = { GROUND: 0, FLICK: 1, AIR: 2, AIR_CRUSH: 3, MINE: 4 } as const;

export interface JudgeRangeTable {
  readonly count: number;
  readonly kind: Uint8Array;
  readonly tickIndex: Int32Array;
  readonly noteId: Int32Array;
  readonly lane: Float32Array;
  readonly width: Float32Array;
  readonly targetMs: Float64Array;
  /** Play-clock centre in absolute ms, including judgement offsets. */
  readonly centreMs?: Float64Array;
  /** FAST_MIS through LATE_MIS in ascending order, in ms relative to targetMs after offset B and lane cuts. */
  readonly bounds: Float32Array;
}

/** Hues of the game's own judgement text, so each window reads as the word the player will see. */
export const JUDGE_GRADE_COLORS: Readonly<Record<
  'heaven' | 'critical' | 'justice' | 'attack' | 'miss' | 'mine', readonly [number, number, number]
>> = {
  heaven: [1, 0.82, 0.92],
  critical: [1, 0.79, 0.16],
  justice: [0.95, 0.42, 0.12],
  attack: [0.18, 0.72, 0.36],
  miss: [0.55, 0.59, 0.68],
  mine: [1, 0.3, 0.32],
};

/** Hue tells the input type; brightness alone tells the grade, so ranges read as one shape. */
export const JUDGE_RANGE_TINTS: Readonly<Record<'ground' | 'air' | 'mine', readonly [number, number, number]>> = {
  ground: [0.66, 0.84, 1],
  air: [0.62, 0.93, 0.78],
  mine: [1, 0.58, 0.52],
};

/** Fill strength from the outer window to the best one. MISS has no fill, only the outline of the whole range. */
export const JUDGE_RANGE_STRENGTH: Readonly<Record<'heaven' | 'critical' | 'justice' | 'attack' | 'miss', number>> = {
  heaven: 0.85,
  critical: 0.56,
  justice: 0.3,
  attack: 0.13,
  miss: 0,
};

const WINDOW_KEYS = [
  'FAST_MIS', 'FAST_ATK', 'FAST_JUS', 'FAST_JCR', 'FAST_JHV',
  'LATE_JHV', 'LATE_JCR', 'LATE_JUS', 'LATE_ATK', 'LATE_MIS',
] as const;

const neighborFloat = new Float32Array(1);
const neighborBits = new Uint32Array(neighborFloat.buffer);

function adjacentFloat(value: number, up: boolean): number {
  neighborFloat[0] = value;
  if (value === 0) neighborBits[0] = up ? 1 : 0x80000001;
  else neighborBits[0] += (value > 0) === up ? 1 : -1;
  return neighborFloat[0];
}

function transitionMs(targetFrame: number, targetMs: number, edge: number, strict = false): number {
  // Invert the rounded subtraction, then place the edge between adjacent play samples.
  const other = adjacentFloat(edge, strict);
  let first = Math.fround(targetFrame + (edge + other) * 0.5);
  const accepts = (at: number) => {
    const delta = Math.fround(at - targetFrame);
    return strict ? delta > edge : delta >= edge;
  };
  if (!accepts(first)) first = adjacentFloat(first, true);
  else {
    const prev = adjacentFloat(first, false);
    if (accepts(prev)) first = prev;
  }
  const beforeMs = adjacentFloat(first, false) * MS_PER_FRAME - targetMs;
  const firstMs = first * MS_PER_FRAME - targetMs;
  const boundary = Math.fround((beforeMs + firstMs) * 0.5);
  if (boundary > firstMs) return adjacentFloat(boundary, false);
  if (boundary <= beforeMs) return adjacentFloat(boundary, true);
  return boundary;
}

/** Static input windows. Priority and multi-sample gestures are resolved by SimulationEngine. */
export function buildJudgeRanges(
  chart: ChartData,
  options: Pick<PlayOptions, 'judgePreset' | 'offsetB'>,
): JudgeRangeTable {
  const { judgePreset, offsetB } = normalizePlayOptions(options);
  const preset = JUDGE_TIMING_PRESETS[judgePreset];
  const offset = Math.fround(offsetB);
  const difficulty = chart.header.difficulty;
  const ticks = chart.judgeTicks;
  const arbiter = new LaneArbiter();
  arbiter.configure(ticks, difficulty, preset, offset);
  const order = ticks.map((_, i) => i).sort((a, b) => ticks[a].msec - ticks[b].msec);
  const kinds: number[] = [];
  const tickIndices: number[] = [];
  const noteIds: number[] = [];
  const lanes: number[] = [];
  const widths: number[] = [];
  const targets: number[] = [];
  const centres: number[] = [];
  const bounds: number[] = [];

  for (const i of order) {
    const t = ticks[i];
    const target = arbiter.targetFrame(i);
    const head = selectHeadWindow(t, difficulty, preset);
    let kind: number;
    let win: Pick<AirLadderJudgeWindow, typeof WINDOW_KEYS[number]>;
    let centre = offset;
    if (head) {
      kind = t.category === 'FLICK' ? JudgeRangeKind.FLICK : JudgeRangeKind.GROUND;
      win = head;
    } else if (t.category === 'AIR' || t.category === 'AIR_ACTION' || t.category === 'AIR_CRUSH_TICK') {
      kind = t.category === 'AIR_CRUSH_TICK' ? JudgeRangeKind.AIR_CRUSH : JudgeRangeKind.AIR;
      const air = kind === JudgeRangeKind.AIR_CRUSH ? preset.AIR.LADDER
        : selectAirMotion(preset, t, chart.notes[t.noteId]?.noteType);
      win = air;
      centre = airWindowCentre(preset, air, offset);
    } else if (t.category === 'MINE') {
      const { IN, OUT, OFFSET } = preset.MINE;
      // Contact accrues across IN..OUT. The band marks exposure, including sub-NG contacts.
      const fast = transitionMs(target, t.msec, Math.fround(Math.fround(offset + IN) + Math.fround(OFFSET)));
      const late = transitionMs(target, t.msec, Math.fround(Math.fround(offset + OUT) + Math.fround(OFFSET)));
      kinds.push(JudgeRangeKind.MINE);
      tickIndices.push(i);
      noteIds.push(t.noteId);
      lanes.push(t.lane);
      widths.push(t.width);
      targets.push(t.msec);
      centres.push(transitionMs(target, t.msec, Math.fround(offset + Math.fround(OFFSET))) + t.msec);
      for (let k = 0; k < JUDGE_RANGE_BOUNDS; k++) bounds.push(k === 0 ? fast : late);
      continue;
    } else continue;

    const air = !head;
    const edges = WINDOW_KEYS.map(key => Math.fround(centre + win[key]));
    if (head && arbiter.promotesCritical(i, head, true)) edges[4] = edges[3];
    if (head && arbiter.promotesCritical(i, head, false)) edges[5] = edges[6];
    const nominal = edges.map((edge, k) => transitionMs(target, t.msec, edge, air && k === 0));
    const centreMs = transitionMs(target, t.msec, centre) + t.msec;
    const lo = head ? Math.max(0, t.lane) : t.lane;
    const hi = head ? Math.min(16, t.lane + t.width) : t.lane + t.width;
    for (let lane = lo; lane < hi;) {
      let end = hi;
      let fast = nominal[0];
      let late = nominal[9];
      if (head) {
        const fastCut = arbiter.fastBoundary(i, lane);
        const lateCut = arbiter.lateBoundary(i, lane);
        end = lane + 1;
        while (end < hi && fastCut === arbiter.fastBoundary(i, end) && lateCut === arbiter.lateBoundary(i, end)) end++;
        fast = Math.max(fast, transitionMs(target, t.msec, fastCut));
        late = Math.min(late, transitionMs(target, t.msec, lateCut));
      }
      if (fast < late) {
        kinds.push(kind);
        tickIndices.push(i);
        noteIds.push(t.noteId);
        lanes.push(lane);
        widths.push(end - lane);
        targets.push(t.msec);
        centres.push(centreMs);
        for (const edge of nominal) bounds.push(Math.min(late, Math.max(fast, edge)));
      }
      lane = end;
    }
  }

  return {
    count: kinds.length,
    kind: Uint8Array.from(kinds),
    tickIndex: Int32Array.from(tickIndices),
    noteId: Int32Array.from(noteIds),
    lane: Float32Array.from(lanes),
    width: Float32Array.from(widths),
    targetMs: Float64Array.from(targets),
    centreMs: Float64Array.from(centres),
    bounds: Float32Array.from(bounds),
  };
}
