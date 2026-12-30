import { splitC2sRecord } from './c2s-fields.js';
import { CHART_RESOLUTION, CLEAR_GAUGE_WEIGHTS, MS_PER_FRAME } from '../constants.js';
import { buildSoflanPrefixTable } from '../kinematics.js';
import type {
  AirCrushNode,
  AirDirection,
  AirHoldNode,
  AirSlideNode,
  BarLine,
  BpmChange,
  C2sFooter,
  ChartData,
  ChartHeader,
  DcmInterval,
  ExTapDirection,
  JudgeCounts,
  JudgeTick,
  MeterChange,
  NoteData,
  SdhdNoteType,
  SlideArea,
  SlideMode,
  SlideNode,
  SoflanInterval,
  SoflanPrefixTable,
} from '../types.js';
import {
  type RawBpmEvent,
  buildBpmTable,
  calcInterval,
  f32,
  getBpmAtMsec,
  isZeroSpeed,
  resTickToMsec,
  setTime,
} from './c2s-time.js';

export interface C2sParseOptions {
  /** Override difficulty slot (0..5) if known from Music.xml. */
  difficulty?: number;
  /** Also compute x87 BPM table & x87 first/final msec for editor footer parity checks. */
  computeX87Footer?: boolean;
  /** Observe AIR-family source records that failed to attach. */
  onUnattachedAir?: (fields: readonly string[]) => void;
}

const VALID_EX_DIRS = new Set<ExTapDirection>(['UP', 'DW', 'CE', 'BS', 'LS', 'RS', 'LC', 'RC']);
const AIR_TAGS = new Set<AirDirection>(['AIR', 'AUR', 'AUL', 'ADW', 'ADL', 'ADR']);

function parseWidth(field: string | undefined): number {
  return Math.max(1, Math.min(16, parseInt(field ?? '', 10) || 1));
}

function parseExDir(token: string | undefined): ExTapDirection {
  if (token && VALID_EX_DIRS.has(token as ExTapDirection)) {
    return token as ExTapDirection;
  }
  return 'UP';
}

export function quantizeHeight10(h: number): number {
  return Math.trunc(f32(f32(f32(h) * 10.0) + 0.5));
}

function matchParentNote(note: NoteData, parentTag: string): boolean {
  switch (parentTag) {
    case 'TAP':
      return note.noteType === 0 && !note.isEx;
    case 'CHR':
      return note.noteType === 0 && note.isEx;
    case 'HLD':
    case 'HXD':
      return note.noteType === 1;
    case 'SLD':
    case 'SXD':
    case 'SLC':
    case 'SXC':
      return note.noteType === 2;
    case 'FLK':
      return note.noteType === 4;
    case 'MNE':
      return note.noteType === 11;
    default:
      return false;
  }
}

/**
 * Resolves the SLA timeline patternId for a given `(lane, width, beatTick)` point.
 * Rules:
 * - Full horizontal containment: `area.lane <= lane && lane + width <= area.lane + area.width`
 * - Vertical containment: `[area.startBeat, area.endBeat)` with `+2` ticks (`2/384` bar) epsilon on endBeat?
 *   Wait: prompt says `[startBeat, endBeat)` with `+2/384` epsilon (in bars = +2 ticks in 384-res).
 * - Highest `patternId` wins when multiple SLA areas contain the point.
 */
function resolveSlaTimeline(
  slideAreas: readonly SlideArea[],
  lane: number,
  width: number,
  resTick: number,
): number {
  let best = 0;
  const noteRight = lane + width;
  for (let i = 0; i < slideAreas.length; i++) {
    const a = slideAreas[i];
    if (a.patternId <= best) continue;
    if (lane >= a.lane && noteRight <= a.lane + a.width) {
      if (resTick >= a.startBeat && resTick < a.endBeat + 2) {
        best = a.patternId;
      }
    }
  }
  return best;
}

/**
 * Generates SDHD ProgJudge ticks for Hold, Slide, AirHold, AirSlide.
 *
 * - `skipFirst`: true for AirHold/AirSlide (skips the first `start + iv` tick after AIR/AirAction, also before an AirAction).
 * - `applyAerCut`: suppresses any tick `t` where `t >= noteEndForAer - floor(f32(iv * pjAer))` (no +0.5f).
 * - `includeEnd`: emits a tick at `endRes` (unless suppressed by `applyAerCut` relative to `noteEndForAer`).
 * - `disabledResTicks`: retains AER-disabled ticks separately from scoring ticks.
 */
export function generateProgJudgeTicks(
  bpmTable: readonly BpmChange[],
  startRes: number,
  endRes: number,
  progJudgeBpm: number,
  progJudgeAer: number,
  resolution: number,
  includeEnd: boolean,
  applyAerCut: boolean,
  skipFirst = false,
  noteEndForAer = endRes,
  disabledResTicks?: number[],
): number[] {
  const out: number[] = [];
  if (endRes <= startRes) return out;

  let curRes = startRes;
  const pjAerF = f32(progJudgeAer);
  let first = skipFirst;

  while (true) {
    const curMs = resTickToMsec(bpmTable, curRes, resolution);
    const bpm = getBpmAtMsec(bpmTable, curMs);
    const iv = calcInterval(bpm, progJudgeBpm, resolution);
    const nextRes = curRes + iv;
    if (nextRes >= endRes) break;

    if (first) {
      first = false;
      curRes = nextRes;
      continue;
    }

    let disabled = false;
    if (applyAerCut) {
      // 11f38a0..11f3a41 tests every entry, so a later BPM can keep one after a disabled entry.
      const nextMs = resTickToMsec(bpmTable, nextRes, resolution);
      const nextIv = calcInterval(getBpmAtMsec(bpmTable, nextMs), progJudgeBpm, resolution);
      const aerMargin = Math.floor(f32(f32(nextIv) * pjAerF));
      disabled = nextRes >= noteEndForAer - aerMargin;
    }
    if (disabled) disabledResTicks?.push(nextRes);
    else out.push(nextRes);
    curRes = nextRes;
  }

  if (includeEnd) {
    let suppressEndTick = false;
    if (applyAerCut && endRes < noteEndForAer) {
      const endMs = resTickToMsec(bpmTable, endRes, resolution);
      const endIv = calcInterval(getBpmAtMsec(bpmTable, endMs), progJudgeBpm, resolution);
      const aerMargin = Math.floor(f32(f32(endIv) * pjAerF));
      if (endRes >= noteEndForAer - aerMargin) {
        suppressEndTick = true;
      }
    }
    if (suppressEndTick) {
      disabledResTicks?.push(endRes);
    } else {
      out.push(endRes);
    }
  } else if (applyAerCut && endRes === noteEndForAer && progJudgeAer >= 0) {
    // The keep list retains its disabled tail (11f3a32, 11f3c69).
    disabledResTicks?.push(endRes);
  }
  return out;
}

export function addAirCrushSegment(ticks: number[], st: number, et: number, density: number): void {
  if (density <= 0 || et <= st) return;
  let t = st;
  while (t < et) {
    if (ticks.length === 0 || ticks[ticks.length - 1] !== t) {
      ticks.push(t);
    }
    t += density;
  }
  if (t === et) {
    if (ticks.length === 0 || ticks[ticks.length - 1] !== et) {
      ticks.push(et);
    }
  }
}

export function interpolateSlideAtRes(
  nodes: readonly SlideNode[],
  resTick: number,
): { lane: number; width: number } {
  if (nodes.length === 0) return { lane: 0, width: 1 };
  if (resTick <= nodes[0].resTick) return { lane: nodes[0].lane, width: nodes[0].width };
  const last = nodes[nodes.length - 1];
  if (resTick >= last.resTick) return { lane: last.lane, width: last.width };
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (resTick <= b.resTick) {
      const span = b.resTick - a.resTick;
      const u = span > 0 ? (resTick - a.resTick) / span : 0;
      return {
        lane: a.lane + (b.lane - a.lane) * u,
        width: a.width + (b.width - a.width) * u,
      };
    }
  }
  return { lane: last.lane, width: last.width };
}

export function interpolateAirSlideAtRes(
  nodes: readonly AirSlideNode[],
  resTick: number,
): { lane: number; width: number; height: number } {
  if (nodes.length === 0) return { lane: 0, width: 1, height: 1 };
  if (resTick <= nodes[0].resTick) {
    return { lane: nodes[0].lane, width: nodes[0].width, height: nodes[0].height };
  }
  const last = nodes[nodes.length - 1];
  if (resTick >= last.resTick) {
    return { lane: last.lane, width: last.width, height: last.height };
  }
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (resTick <= b.resTick) {
      const span = b.resTick - a.resTick;
      const u = span > 0 ? (resTick - a.resTick) / span : 0;
      return {
        lane: a.lane + (b.lane - a.lane) * u,
        width: a.width + (b.width - a.width) * u,
        height: a.height + (b.height - a.height) * u,
      };
    }
  }
  return { lane: last.lane, width: last.width, height: last.height };
}

export function interpolateAirCrushAtRes(
  nodes: readonly AirCrushNode[],
  resTick: number,
): { lane: number; width: number; height: number } {
  if (nodes.length === 0) return { lane: 0, width: 1, height: 1 };
  if (resTick <= nodes[0].resTick) {
    return { lane: nodes[0].lane, width: nodes[0].width, height: nodes[0].height };
  }
  const last = nodes[nodes.length - 1];
  if (resTick >= last.resTick) {
    return { lane: last.lane, width: last.width, height: last.height };
  }
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (resTick <= b.resTick) {
      const span = b.resTick - a.resTick;
      const u = span > 0 ? (resTick - a.resTick) / span : 0;
      return {
        lane: a.lane + (b.lane - a.lane) * u,
        width: a.width + (b.width - a.width) * u,
        height: a.height + (b.height - a.height) * u,
      };
    }
  }
  return { lane: last.lane, width: last.width, height: last.height };
}

/**
 * Multi-pass SDBT/SDHD `.c2s` parser.
 */
export function parseC2s(text: string, options?: C2sParseOptions): ChartData {
  const lines = text.split(/\r?\n/);
  const tokenized: string[][] = [];

  for (let i = 0; i < lines.length; i++) {
    const fields = splitC2sRecord(lines[i]);
    if (fields) tokenized.push(fields);
  }

  // =========================================================================
  // Pass 1: Header
  // =========================================================================
  const header: ChartHeader = {
    format: 'c2s',
    version: '1.00.00',
    musicId: 0,
    sequenceId: 0,
    difficulty: options?.difficulty ?? 0,
    level: 0,
    creator: '',
    bpmDef: [120, 120, 120, 120],
    metDef: [4, 4],
    resolution: CHART_RESOLUTION,
    clkDef: 0, // 0x11f7a81, no implicit count without CLK_DEF
    progJudgeBpm: 240.0,
    progJudgeAer: 0.999,
    tutorial: false,
  };

  for (let i = 0; i < tokenized.length; i++) {
    const p = tokenized[i];
    switch (p[0]) {
      case 'VERSION':
        header.version = p[1] ?? '1.00.00';
        break;
      case 'MUSIC':
        header.musicId = parseInt(p[1] ?? '0', 10) || 0;
        break;
      case 'SEQUENCEID':
        header.sequenceId = parseInt(p[1] ?? '0', 10) || 0;
        break;
      case 'DIFFICULT':
        if (options?.difficulty === undefined) {
          header.difficulty = parseInt(p[1] ?? '0', 10) || 0;
        }
        break;
      case 'LEVEL':
        header.level = parseFloat(p[1] ?? '0') || 0;
        break;
      case 'CREATOR':
        header.creator = (p[1] ?? '').trim();
        break;
      case 'BPM_DEF':
        header.bpmDef = [
          parseFloat(p[1] ?? '120') || 120,
          parseFloat(p[2] ?? '120') || 120,
          parseFloat(p[3] ?? '120') || 120,
          parseFloat(p[4] ?? '120') || 120,
        ];
        break;
      case 'MET_DEF':
        header.metDef = [
          parseInt(p[1] ?? '4', 10) || 4,
          parseInt(p[2] ?? '4', 10) || 4,
        ];
        break;
      case 'RESOLUTION':
        // SDHD fixes resolution to 384 internally; keep 384
        header.resolution = CHART_RESOLUTION;
        break;
      case 'CLK_DEF':
        header.clkDef = parseInt(p[1] ?? '0', 10) || 0;
        break;
      case 'PROGJUDGE_BPM':
        header.progJudgeBpm = parseFloat(p[1] ?? '240') || 240.0;
        break;
      case 'PROGJUDGE_AER':
        header.progJudgeAer = parseFloat((p[1] ?? '0.999').trim());
        if (!Number.isFinite(header.progJudgeAer)) header.progJudgeAer = 0.999;
        break;
      case 'TUTORIAL':
        header.tutorial = (parseInt(p[1] ?? '0', 10) || 0) > 0;
        break;
    }
  }

  const res = header.resolution;

  // =========================================================================
  // Pass 2: BPM Table
  // =========================================================================
  const rawBpms: RawBpmEvent[] = [];
  for (let i = 0; i < tokenized.length; i++) {
    const p = tokenized[i];
    if (p[0] === 'BPM') {
      const bar = parseInt(p[1] ?? '0', 10) || 0;
      const tick = parseInt(p[2] ?? '0', 10) || 0;
      const bpm = parseFloat(p[3] ?? '120') || 120;
      rawBpms.push({ bar, tick, bpm });
    }
  }

  const bpmTable = buildBpmTable(rawBpms, header.bpmDef[0], res, false);
  const bpmTableX87 = options?.computeX87Footer
    ? buildBpmTable(rawBpms, header.bpmDef[0], res, true)
    : undefined;

  // =========================================================================
  // Pass 3: Composition, Notes (with Forward-Scan Chaining), & Footer
  // =========================================================================
  const meters: MeterChange[] = [];
  const soflanIntervals: SoflanInterval[] = [];
  const dcmIntervals: DcmInterval[] = [];
  const slideAreas: SlideArea[] = [];
  const clicks: number[] = [];
  const notes: NoteData[] = [];
  const notesByEndRes = new Map<number, number[]>();
  const notesByAirEndRes = new Map<number, number[]>();
  const insertSortedIdx = (map: Map<number, number[]>, key: number, idx: number): void => {
    let bucket = map.get(key);
    if (!bucket) {
      map.set(key, [idx]);
      return;
    }
    let pos = bucket.length;
    if (pos > 0 && bucket[pos - 1] === idx) return;
    while (pos > 0 && bucket[pos - 1] > idx) pos--;
    if (pos > 0 && bucket[pos - 1] === idx) return;
    bucket.splice(pos, 0, idx);
  };
  const footerRaw: Record<string, number> = {};
  let hasFooter = false;

  let nextNoteId = 0;

  for (let i = 0; i < tokenized.length; i++) {
    const p = tokenized[i];
    const tag = p[0];

    // Footer tags
    if (tag.startsWith('T_')) {
      hasFooter = true;
      const val = parseFloat(p[1] ?? '0');
      if (Number.isFinite(val)) footerRaw[tag] = val;
      continue;
    }

    // Composition tags
    if (tag === 'MET') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const denom = parseInt(p[3] ?? '4', 10) || 4;
      const num = parseInt(p[4] ?? '4', 10) || 4;
      meters.push({
        bar: nt.bar,
        tick: nt.tick,
        denom,
        num,
        barTicks: Math.round((res * num) / denom),
      });
      continue;
    }

    if (tag === 'STP') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const len = parseInt(p[3] ?? '0', 10) || 0;
      const startMs = resTickToMsec(bpmTable, nt.resTick, res);
      const endMs = resTickToMsec(bpmTable, nt.resTick + len, res);
      soflanIntervals.push({
        timelineId: 0,
        startBar: nt.bar,
        startTick: nt.tick,
        lengthTicks: len,
        startMs,
        endMs,
        speedRate: 0.0,
      });
      continue;
    }

    if (tag === 'SFL') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const len = parseInt(p[3] ?? '0', 10) || 0;
      const speedRate = parseFloat(p[4] ?? '1') || 0;
      const startMs = resTickToMsec(bpmTable, nt.resTick, res);
      const endMs = resTickToMsec(bpmTable, nt.resTick + len, res);
      soflanIntervals.push({
        timelineId: 0,
        startBar: nt.bar,
        startTick: nt.tick,
        lengthTicks: len,
        startMs,
        endMs,
        speedRate,
      });
      continue;
    }

    if (tag === 'SFE') {
      // Verified SDHD no-op
      continue;
    }

    if (tag === 'SLP') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const len = parseInt(p[3] ?? '0', 10) || 0;
      const speedRate = parseFloat(p[4] ?? '1') || 0;
      const patternId = parseInt(p[5] ?? '0', 10) || 0;
      const startMs = resTickToMsec(bpmTable, nt.resTick, res);
      const endMs = resTickToMsec(bpmTable, nt.resTick + len, res);
      soflanIntervals.push({
        timelineId: patternId,
        startBar: nt.bar,
        startTick: nt.tick,
        lengthTicks: len,
        startMs,
        endMs,
        speedRate,
      });
      continue;
    }

    if (tag === 'SLA') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseInt(p[4] ?? '1', 10) || 1;
      const len = parseInt(p[5] ?? '0', 10) || 0;
      const patternId = parseInt(p[6] ?? '0', 10) || 0;
      slideAreas.push({
        bar: nt.bar,
        tick: nt.tick,
        lane,
        width,
        lengthTicks: len,
        startBeat: nt.resTick,
        endBeat: nt.resTick + len,
        patternId,
      });
      continue;
    }

    if (tag === 'DCM') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const len = parseInt(p[3] ?? '0', 10) || 0;
      const rate = parseFloat(p[4] ?? '1');
      const startMs = resTickToMsec(bpmTable, nt.resTick, res);
      const endMs = resTickToMsec(bpmTable, nt.resTick + len, res);
      dcmIntervals.push({
        startBar: nt.bar,
        startTick: nt.tick,
        lengthTicks: len,
        startMs,
        endMs,
        rate: Number.isFinite(rate) ? rate : 1.0,
      });
      continue;
    }

    if (tag === 'CLK') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      clicks.push(resTickToMsec(bpmTable, nt.resTick, res));
      continue;
    }

    // =======================================================================
    // Note Tags (all 25 SDHD tags)
    // =======================================================================

    // 1. TAP / CHR
    if (tag === 'TAP' || tag === 'CHR') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const msec = resTickToMsec(bpmTable, nt.resTick, res);
      const isEx = tag === 'CHR';
      notes.push({
        id: nextNoteId++,
        tag,
        kind: isEx ? 'EXTAP' : 'TAP',
        noteType: 0,
        bar: nt.bar,
        tick: nt.tick,
        resTick: nt.resTick,
        msec,
        endBar: nt.bar,
        endTick: nt.tick,
        endResTick: nt.resTick,
        endMsec: msec,
        lane,
        width,
        endLane: lane,
        endWidth: width,
        isEx,
        exDirection: isEx ? parseExDir(p[5]) : undefined,
        timelineId: 0,
        endTimelineId: 0,
        airType: 0,
      });
      insertSortedIdx(notesByEndRes, nt.resTick, notes.length - 1);
      continue;
    }

    // 2. FLK
    if (tag === 'FLK') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const msec = resTickToMsec(bpmTable, nt.resTick, res);
      notes.push({
        id: nextNoteId++,
        tag,
        kind: 'FLICK',
        noteType: 4,
        bar: nt.bar,
        tick: nt.tick,
        resTick: nt.resTick,
        msec,
        endBar: nt.bar,
        endTick: nt.tick,
        endResTick: nt.resTick,
        endMsec: msec,
        lane,
        width,
        endLane: lane,
        endWidth: width,
        isEx: false,
        flickDirection: p[5] === 'R' ? 'R' : 'L',
        timelineId: 0,
        endTimelineId: 0,
        airType: 0,
      });
      insertSortedIdx(notesByEndRes, nt.resTick, notes.length - 1);
      continue;
    }

    // 3. MNE (Mine — noteType 11, valid ground parent for AIR/AHD/ASD!)
    if (tag === 'MNE') {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const msec = resTickToMsec(bpmTable, nt.resTick, res);
      notes.push({
        id: nextNoteId++,
        tag,
        kind: 'MINE',
        noteType: 11,
        bar: nt.bar,
        tick: nt.tick,
        resTick: nt.resTick,
        msec,
        endBar: nt.bar,
        endTick: nt.tick,
        endResTick: nt.resTick,
        endMsec: msec,
        lane,
        width,
        endLane: lane,
        endWidth: width,
        isEx: false,
        timelineId: 0,
        endTimelineId: 0,
        airType: 0,
      });
      insertSortedIdx(notesByEndRes, nt.resTick, notes.length - 1);
      continue;
    }

    // 4. HLD / HXD (share noteType = 1!)
    if (tag === 'HLD' || tag === 'HXD') {
      const st = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const len = parseInt(p[5] ?? '0', 10) || 0;
      const et = setTime(st.bar, st.tick + len, res);
      const startMs = resTickToMsec(bpmTable, st.resTick, res);
      const endMs = resTickToMsec(bpmTable, et.resTick, res);
      const isEx = tag === 'HXD';
      notes.push({
        id: nextNoteId++,
        tag,
        kind: 'HOLD',
        noteType: 1,
        bar: st.bar,
        tick: st.tick,
        resTick: st.resTick,
        msec: startMs,
        endBar: et.bar,
        endTick: et.tick,
        endResTick: et.resTick,
        endMsec: endMs,
        lane,
        width,
        endLane: lane,
        endWidth: width,
        isEx,
        exDirection: isEx ? parseExDir(p[6]) : undefined,
        timelineId: 0,
        endTimelineId: 0,
        airType: 0,
      });
      insertSortedIdx(notesByEndRes, et.resTick, notes.length - 1);
      continue;
    }

    // 5. SLD / SXD / SLC / SXC (Forward-scan chaining onto first noteType===2 matching slideMode & lastNode)
    if (tag === 'SLD' || tag === 'SXD' || tag === 'SLC' || tag === 'SXC') {
      const st = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const len = parseInt(p[5] ?? '0', 10) || 0;
      const endLane = parseInt(p[6] ?? '0', 10) || 0;
      const endWidth = p[7] === undefined ? width : parseWidth(p[7]);
      const slideMode: SlideMode = p[8] === 'NCL' ? 1 : 0;
      const isEx = tag === 'SXD' || tag === 'SXC';
      const isRelay = tag === 'SLD' || tag === 'SXD';
      const et = setTime(st.bar, st.tick + len, res);
      const startMs = resTickToMsec(bpmTable, st.resTick, res);
      const endMs = resTickToMsec(bpmTable, et.resTick, res);

      const tailNode: SlideNode = {
        bar: et.bar,
        tick: et.tick,
        resTick: et.resTick,
        msec: endMs,
        lane: endLane,
        width: endWidth,
        isRelay,
        timelineId: 0,
      };

      // Forward-scan chaining (notes[0..N-1] via endResTick bucket, first match wins)
      let chained = false;
      const sldBucket = notesByEndRes.get(st.resTick);
      if (sldBucket) {
        for (let bi = 0; bi < sldBucket.length; bi++) {
          const k = sldBucket[bi];
          const cand = notes[k];
          if (cand.noteType !== 2 || cand.slideMode !== slideMode || !cand.slideNodes) continue;
          const last = cand.slideNodes[cand.slideNodes.length - 1];
          if (
            last.bar === st.bar &&
            last.tick === st.tick &&
            last.lane === lane &&
            last.width === width
          ) {
            cand.slideNodes.push(tailNode);
            cand.endBar = et.bar;
            cand.endTick = et.tick;
            cand.endResTick = et.resTick;
            cand.endMsec = endMs;
            cand.endLane = endLane;
            cand.endWidth = endWidth;
            insertSortedIdx(notesByEndRes, et.resTick, k);
            chained = true;
            break;
          }
        }
      }

      if (!chained) {
        const headNode: SlideNode = {
          bar: st.bar,
          tick: st.tick,
          resTick: st.resTick,
          msec: startMs,
          lane,
          width,
          isRelay: true,
          timelineId: 0,
        };
        notes.push({
          id: nextNoteId++,
          tag,
          kind: 'SLIDE',
          noteType: 2,
          bar: st.bar,
          tick: st.tick,
          resTick: st.resTick,
          msec: startMs,
          endBar: et.bar,
          endTick: et.tick,
          endResTick: et.resTick,
          endMsec: endMs,
          lane,
          width,
          endLane,
          endWidth,
          isEx,
          exDirection: isEx ? parseExDir(p[9]) : undefined,
          slideMode,
          slideNodes: [headNode, tailNode],
          timelineId: 0,
          endTimelineId: 0,
          airType: 0,
        });
        insertSortedIdx(notesByEndRes, et.resTick, notes.length - 1);
      }
      continue;
    }

    // 6. ALD (AirCrush / AirLadder)
    if (tag === 'ALD') {
      const st = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const density = parseInt(p[5] ?? '0', 10) || 0;
      const startHeight = parseFloat(p[6] ?? '1') || 0;
      const len = parseInt(p[7] ?? '0', 10) || 0;
      const endLane = parseInt(p[8] ?? '0', 10) || 0;
      const endWidth = parseWidth(p[9]);
      const endHeight = parseFloat(p[10] ?? '1') || 0;
      const color = (p[11] ?? 'DEF').trim() || 'DEF';

      const h10Start = quantizeHeight10(startHeight);
      const h10End = quantizeHeight10(endHeight);
      const et = setTime(st.bar, st.tick + len, res);
      const startMs = resTickToMsec(bpmTable, st.resTick, res);
      const endMs = resTickToMsec(bpmTable, et.resTick, res);

      const tailNode: AirCrushNode = {
        bar: et.bar,
        tick: et.tick,
        resTick: et.resTick,
        msec: endMs,
        lane: endLane,
        width: endWidth,
        height: f32(endHeight),
        height10: h10End,
        timelineId: 0,
      };

      // Forward-scan chaining
      let chained = false;
      const aldBucket = notesByEndRes.get(st.resTick);
      if (aldBucket) {
        for (let bi = 0; bi < aldBucket.length; bi++) {
          const k = aldBucket[bi];
          const cand = notes[k];
          if (
            cand.noteType !== 9 ||
            cand.airCrushDensity !== density ||
            cand.airCrushColor !== color ||
            !cand.airCrushNodes ||
            !cand.airCrushTicks
          ) {
            continue;
          }
          const last = cand.airCrushNodes[cand.airCrushNodes.length - 1];
          if (
            last.bar === st.bar &&
            last.tick === st.tick &&
            last.lane === lane &&
            last.width === width &&
            last.height10 === h10Start
          ) {
            cand.airCrushNodes.push(tailNode);
            cand.endBar = et.bar;
            cand.endTick = et.tick;
            cand.endResTick = et.resTick;
            cand.endMsec = endMs;
            cand.endLane = endLane;
            cand.endWidth = endWidth;
            insertSortedIdx(notesByEndRes, et.resTick, k);
            chained = true;
            break;
          }
        }
      }

      if (!chained) {
        const headNode: AirCrushNode = {
          bar: st.bar,
          tick: st.tick,
          resTick: st.resTick,
          msec: startMs,
          lane,
          width,
          height: f32(startHeight),
          height10: h10Start,
          timelineId: 0,
        };
        notes.push({
          id: nextNoteId++,
          tag,
          kind: 'AIR_CRUSH',
          noteType: 9,
          bar: st.bar,
          tick: st.tick,
          resTick: st.resTick,
          msec: startMs,
          endBar: et.bar,
          endTick: et.tick,
          endResTick: et.resTick,
          endMsec: endMs,
          lane,
          width,
          endLane,
          endWidth,
          isEx: false,
          timelineId: 0,
          endTimelineId: 0,
          airType: 0,
          airCrushDensity: density,
          airCrushColor: color,
          airCrushNodes: [headNode, tailNode],
          airCrushTicks: [],
        });
        insertSortedIdx(notesByEndRes, et.resTick, notes.length - 1);
      }
      continue;
    }

    // 7. AIR / AUR / AUL / ADW / ADL / ADR (1-to-1 attach to first unattached ground note)
    if (AIR_TAGS.has(tag as AirDirection)) {
      const nt = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const parentTag = (p[5] ?? '').trim();
      const color = (p[6] ?? 'DEF').trim() || 'DEF';

      let attached = false;
      const airBucket = notesByEndRes.get(nt.resTick);
      if (airBucket) {
        for (let bi = 0; bi < airBucket.length; bi++) {
          const cand = notes[airBucket[bi]];
          if (cand.airType !== 0) continue;
          if (!matchParentNote(cand, parentTag)) continue;
          if (
            cand.endBar === nt.bar &&
            cand.endTick === nt.tick &&
            cand.endLane === lane &&
            cand.endWidth === width
          ) {
            cand.airType = 3;
            cand.airDirection = tag as AirDirection;
            cand.airColor = color;
            attached = true;
            break;
          }
        }
      }
      if (!attached) options?.onUnattachedAir?.(p);
      continue;
    }

    // 8. AHD / AHX (AirHold)
    if (tag === 'AHD' || tag === 'AHX') {
      const st = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const parentTag = (p[5] ?? '').trim();
      const len = parseInt(p[6] ?? '0', 10) || 0;
      const color = (p[7] ?? 'DEF').trim() || 'DEF';
      const endAct = tag === 'AHD';
      const et = setTime(st.bar, st.tick + len, res);
      const endMs = resTickToMsec(bpmTable, et.resTick, res);

      // First try chaining onto first airType===5 ONLY when parentTag is AHD/AHX
      let chained = false;
      if (parentTag === 'AHD' || parentTag === 'AHX') {
        const ahdBucket = notesByAirEndRes.get(st.resTick);
        if (ahdBucket) {
          for (let bi = 0; bi < ahdBucket.length; bi++) {
            const k = ahdBucket[bi];
            const cand = notes[k];
            if (cand.airType !== 5) continue;
            if (
              cand.airEndBar === st.bar &&
              cand.airEndTick === st.tick &&
              cand.endLane === lane &&
              cand.endWidth === width
            ) {
              if (!cand.airHoldNodes) cand.airHoldNodes = [];
              if (cand.airEndAction === true) {
                cand.airHoldNodes.push({
                  bar: cand.airEndBar,
                  tick: cand.airEndTick,
                  resTick: cand.airEndResTick!,
                  msec: cand.airEndMsec!,
                  hasAction: true,
                  timelineId: 0,
                });
              }
              cand.airEndBar = et.bar;
              cand.airEndTick = et.tick;
              cand.airEndResTick = et.resTick;
              cand.airEndMsec = endMs;
              cand.airEndAction = endAct;
              insertSortedIdx(notesByAirEndRes, et.resTick, k);
              chained = true;
              break;
            }
          }
        }
      }

      if (!chained) {
        const parentBucket = notesByEndRes.get(st.resTick);
        if (parentBucket) {
          for (let bi = 0; bi < parentBucket.length; bi++) {
            const k = parentBucket[bi];
            const cand = notes[k];
            if (cand.airType !== 0) continue;
            if (!matchParentNote(cand, parentTag)) continue;
            if (
              cand.endBar === st.bar &&
              cand.endTick === st.tick &&
              cand.endLane === lane &&
              cand.endWidth === width
            ) {
              cand.airType = 5;
              cand.airColor = color;
              cand.airEndBar = et.bar;
              cand.airEndTick = et.tick;
              cand.airEndResTick = et.resTick;
              cand.airEndMsec = endMs;
              cand.airEndAction = endAct;
              cand.airHoldNodes = [];
              insertSortedIdx(notesByAirEndRes, et.resTick, k);
              chained = true;
              break;
            }
          }
        }
      }
      if (!chained) options?.onUnattachedAir?.(p);
      continue;
    }

    // 9. ASD / ASC (AirSlide)
    if (tag === 'ASD' || tag === 'ASC') {
      const st = setTime(parseInt(p[1] ?? '0', 10) || 0, parseInt(p[2] ?? '0', 10) || 0, res);
      const lane = parseInt(p[3] ?? '0', 10) || 0;
      const width = parseWidth(p[4]);
      const parentTag = (p[5] ?? '').trim();
      const startHeight = parseFloat(p[6] ?? '1') || 0;
      const len = parseInt(p[7] ?? '0', 10) || 0;
      const endLane = parseInt(p[8] ?? '0', 10) || 0;
      const endWidth = parseWidth(p[9]);
      const endHeight = parseFloat(p[10] ?? '1') || 0;
      const color = (p[11] ?? 'DEF').trim() || 'DEF';

      const isRelay = tag === 'ASD';
      const h10Start = quantizeHeight10(startHeight);
      const h10End = quantizeHeight10(endHeight);
      const et = setTime(st.bar, st.tick + len, res);
      const startMs = resTickToMsec(bpmTable, st.resTick, res);
      const endMs = resTickToMsec(bpmTable, et.resTick, res);

      const tailNode: AirSlideNode = {
        bar: et.bar,
        tick: et.tick,
        resTick: et.resTick,
        msec: endMs,
        lane: endLane,
        width: endWidth,
        height: f32(endHeight),
        height10: h10End,
        isRelay,
        timelineId: 0,
      };

      // Chain onto first airType===8 matching lastAirNode.(bar, tick, lane, width, h10)
      // AND lastAirNode.isRelay === (parentTag === 'ASD')
      let chained = false;
      if (parentTag === 'ASD' || parentTag === 'ASC') {
        const expectRelay = parentTag === 'ASD';
        const asdBucket = notesByAirEndRes.get(st.resTick);
        if (asdBucket) {
          for (let bi = 0; bi < asdBucket.length; bi++) {
            const k = asdBucket[bi];
            const cand = notes[k];
            if (cand.airType !== 8 || !cand.airSlideNodes || cand.airSlideNodes.length === 0) {
              continue;
            }
            const last = cand.airSlideNodes[cand.airSlideNodes.length - 1];
            if (
              last.bar === st.bar &&
              last.tick === st.tick &&
              last.lane === lane &&
              last.width === width &&
              last.height10 === h10Start &&
              last.isRelay === expectRelay
            ) {
              cand.airSlideNodes.push(tailNode);
              cand.airEndBar = et.bar;
              cand.airEndTick = et.tick;
              cand.airEndResTick = et.resTick;
              cand.airEndMsec = endMs;
              insertSortedIdx(notesByAirEndRes, et.resTick, k);
              chained = true;
              break;
            }
          }
        }
      }

      if (!chained) {
        const headNode: AirSlideNode = {
          bar: st.bar,
          tick: st.tick,
          resTick: st.resTick,
          msec: startMs,
          lane,
          width,
          height: f32(startHeight),
          height10: h10Start,
          isRelay: true,
          timelineId: 0,
        };
        const parentBucket = notesByEndRes.get(st.resTick);
        if (parentBucket) {
          for (let bi = 0; bi < parentBucket.length; bi++) {
            const k = parentBucket[bi];
            const cand = notes[k];
            if (cand.airType !== 0) continue;
            if (!matchParentNote(cand, parentTag)) continue;
            if (
              cand.endBar === st.bar &&
              cand.endTick === st.tick &&
              cand.endLane === lane &&
              cand.endWidth === width
            ) {
              cand.airType = 8;
              cand.airColor = color;
              cand.airEndBar = et.bar;
              cand.airEndTick = et.tick;
              cand.airEndResTick = et.resTick;
              cand.airEndMsec = endMs;
              cand.airSlideNodes = [headNode, tailNode];
              insertSortedIdx(notesByAirEndRes, et.resTick, k);
              chained = true;
              break;
            }
          }
        }
      }
      if (!chained) options?.onUnattachedAir?.(p);
      continue;
    }
  }

  // =========================================================================
  // Pass 4: SLA Timeline Assignment (head & tail separate, highest patternId wins)
  // =========================================================================
  if (slideAreas.length > 0) {
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      n.timelineId = resolveSlaTimeline(slideAreas, n.lane, n.width, n.resTick);
      n.endTimelineId = resolveSlaTimeline(slideAreas, n.endLane, n.endWidth, n.endResTick);
      if (n.slideNodes) {
        for (let j = 0; j < n.slideNodes.length; j++) {
          const sn = n.slideNodes[j];
          sn.timelineId = resolveSlaTimeline(slideAreas, sn.lane, sn.width, sn.resTick);
        }
      }
      if (n.airHoldNodes) {
        for (let j = 0; j < n.airHoldNodes.length; j++) {
          const ah = n.airHoldNodes[j];
          ah.timelineId = resolveSlaTimeline(slideAreas, n.endLane, n.endWidth, ah.resTick);
        }
      }
      if (n.airSlideNodes) {
        for (let j = 0; j < n.airSlideNodes.length; j++) {
          const as = n.airSlideNodes[j];
          as.timelineId = resolveSlaTimeline(slideAreas, as.lane, as.width, as.resTick);
        }
      }
      if (n.airCrushNodes) {
        for (let j = 0; j < n.airCrushNodes.length; j++) {
          const ac = n.airCrushNodes[j];
          ac.timelineId = resolveSlaTimeline(slideAreas, ac.lane, ac.width, ac.resTick);
        }
      }
    }
  }

  // =========================================================================
  // Pass 5: Build JudgeTicks, JudgeCounts, and First/Final Timestamps
  // =========================================================================
  const judgeTicks: JudgeTick[] = [];
  const disabledResTicks: number[] = [];
  const counts: JudgeCounts = { tap: 0, hld: 0, sld: 0, air: 0, flk: 0, mne: 0, all: 0 };
  let nextTickId = 0;

  let firstRes = Infinity;
  let finalRes = -Infinity;

  const trackRes = (r: number): void => {
    if (r < firstRes) firstRes = r;
    if (r > finalRes) finalRes = r;
  };

  const pushTick = (
    note: NoteData,
    category: JudgeTick['category'],
    judgeGroup: JudgeTick['judgeGroup'],
    resTick: number,
    lane: number,
    width: number,
    height: number,
    timelineId: number,
    isEx: boolean,
    isEndTick: boolean,
    countsInTotal: boolean,
    gaugeWeight: number,
    airDirection?: AirDirection,
    exDirection?: ExTapDirection,
  ): void => {
    const nt = setTime(0, resTick, res);
    const msec = resTickToMsec(bpmTable, resTick, res);
    // 11f3c7e..11f3d03 checks both keep lists against timeline 0,
    // independently of the lane's SLA assignment. Actions use another list.
    if (header.tutorial && (category === 'HOLD_TICK' || category === 'SLIDE_TICK' ||
        category === 'AIR_HOLD_TICK' || category === 'AIR_SLIDE_TICK') &&
        isZeroSpeed(soflanIntervals, 0, msec)) {
      (note.disabledKeepMsec ??= []).push(msec);
      return;
    }
    judgeTicks.push({
      id: nextTickId++,
      noteId: note.id,
      category,
      judgeGroup,
      bar: nt.bar,
      tick: nt.tick,
      resTick,
      msec,
      frame: msec / MS_PER_FRAME,
      lane,
      width,
      height,
      timelineId,
      isEx,
      isEndTick,
      airDirection,
      exDirection,
      countsInTotal,
      gaugeWeight,
    });
    if (countsInTotal) {
      counts.all++;
      switch (judgeGroup) {
        case 'TAP':
          counts.tap++;
          break;
        case 'HLD':
          counts.hld++;
          break;
        case 'SLD':
          counts.sld++;
          break;
        case 'AIR':
          counts.air++;
          break;
        case 'FLK':
          counts.flk++;
          break;
        case 'MNE':
          counts.mne++;
          counts.tap++;
          break;
      }
    } else if (judgeGroup === 'MNE') {
      counts.mne++;
    }
  };

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];

    // Track firstRes / finalRes across ground notes, attached air ends, and emitted ALD ticks
    if (n.noteType !== 9) {
      trackRes(n.resTick);
      trackRes(n.endResTick);
      if (n.airEndResTick !== undefined) {
        trackRes(n.airEndResTick);
      }
    }

    if (n.noteType === 0) {
      // TAP / CHR
      pushTick(
        n,
        n.isEx ? 'EXTAP' : 'TAP',
        'TAP',
        n.resTick,
        n.lane,
        n.width,
        0,
        n.timelineId,
        n.isEx,
        false,
        true,
        n.isEx ? CLEAR_GAUGE_WEIGHTS.EXTAP : CLEAR_GAUGE_WEIGHTS.TAP,
        undefined,
        n.exDirection,
      );
    } else if (n.noteType === 4) {
      // FLK
      pushTick(
        n,
        'FLICK',
        'FLK',
        n.resTick,
        n.lane,
        n.width,
        0,
        n.timelineId,
        false,
        false,
        true,
        CLEAR_GAUGE_WEIGHTS.FLICK,
      );
    } else if (n.noteType === 11) {
      // MNE (Mine — counts in T_JUDGE_TAP & T_JUDGE_ALL in SDHD!)
      pushTick(
        n,
        'MINE',
        'MNE',
        n.resTick,
        n.lane,
        n.width,
        0,
        n.timelineId,
        false,
        false,
        true,
        CLEAR_GAUGE_WEIGHTS.MINE,
      );
    } else if (n.noteType === 1) {
      // HLD / HXD
      pushTick(
        n,
        'HOLD_HEAD',
        'TAP',
        n.resTick,
        n.lane,
        n.width,
        0,
        n.timelineId,
        n.isEx,
        false,
        true,
        n.isEx ? CLEAR_GAUGE_WEIGHTS.EXTAP : CLEAR_GAUGE_WEIGHTS.TAP,
        undefined,
        n.exDirection,
      );
      const hasAir = n.airType !== 0;
      if (!(header.tutorial && hasAir)) {
        const bodyTicks = generateProgJudgeTicks(
          bpmTable,
          n.resTick,
          n.endResTick,
          header.progJudgeBpm,
          header.progJudgeAer,
          res,
          !hasAir,
          hasAir,
          false,
          n.endResTick,
          disabledResTicks,
        );
        for (let k = 0; k < bodyTicks.length; k++) {
          const rt = bodyTicks[k];
          const isEnd = !hasAir && k === bodyTicks.length - 1;
          const tl =
            slideAreas.length > 0
              ? resolveSlaTimeline(slideAreas, n.lane, n.width, rt)
              : n.timelineId;
          pushTick(
            n,
            'HOLD_TICK',
            'HLD',
            rt,
            n.lane,
            n.width,
            0,
            tl,
            false,
            isEnd,
            true,
            CLEAR_GAUGE_WEIGHTS.HOLD,
          );
        }
      }
    } else if (n.noteType === 2 && n.slideNodes) {
      // SLD / SXD / SLC / SXC
      pushTick(
        n,
        'SLIDE_HEAD',
        'TAP',
        n.resTick,
        n.lane,
        n.width,
        0,
        n.timelineId,
        n.isEx,
        false,
        true,
        n.isEx ? CLEAR_GAUGE_WEIGHTS.EXTAP : CLEAR_GAUGE_WEIGHTS.TAP,
        undefined,
        n.exDirection,
      );
      const hasAir = n.airType !== 0;
      if (!(header.tutorial && hasAir)) {
        const nodes = n.slideNodes;
        let segStartIdx = 0;
        for (let j = 1; j < nodes.length; j++) {
          const isFinalNode = j === nodes.length - 1;
          if (!nodes[j].isRelay && !isFinalNode) continue;

          const spanStart = nodes[segStartIdx].resTick;
          const spanEnd = nodes[j].resTick;
          const suppressFinal = isFinalNode && hasAir;
          const spanTicks = generateProgJudgeTicks(
            bpmTable,
            spanStart,
            spanEnd,
            header.progJudgeBpm,
            header.progJudgeAer,
            res,
            !suppressFinal,
            hasAir,
            false,
            n.endResTick,
            disabledResTicks,
          );
          for (let k = 0; k < spanTicks.length; k++) {
            const rt = spanTicks[k];
            const isEnd = isFinalNode && !suppressFinal && k === spanTicks.length - 1;
            const pos = interpolateSlideAtRes(nodes, rt);
            const tl =
              slideAreas.length > 0
                ? resolveSlaTimeline(slideAreas, Math.round(pos.lane), Math.round(pos.width), rt)
                : n.timelineId;
            pushTick(
              n,
              'SLIDE_TICK',
              'SLD',
              rt,
              pos.lane,
              pos.width,
              0,
              tl,
              false,
              isEnd,
              true,
              CLEAR_GAUGE_WEIGHTS.SLIDE,
            );
          }
          segStartIdx = j;
        }
      }
    } else if (n.noteType === 9 && n.airCrushNodes) {
      // ALD (AirCrush): emit once across full chained span [resTick, endResTick]
      const ticks: number[] = [];
      addAirCrushSegment(ticks, n.resTick, n.endResTick, n.airCrushDensity ?? 0);
      n.airCrushTicks = ticks;
      for (let k = 0; k < ticks.length; k++) {
        const rt = ticks[k];
        trackRes(rt);
        const pos = interpolateAirCrushAtRes(n.airCrushNodes, rt);
        const tl =
          slideAreas.length > 0
            ? resolveSlaTimeline(slideAreas, Math.round(pos.lane), Math.round(pos.width), rt)
            : n.timelineId;
        pushTick(
          n,
          'AIR_CRUSH_TICK',
          'AIR',
          rt,
          pos.lane,
          pos.width,
          pos.height,
          tl,
          false,
          k === ticks.length - 1,
          true,
          CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
        );
      }
    }

    // Attached Air on this ground note
    if (n.airType === 3) {
      // AIR / AUR / AUL / ADW / ADL / ADR
      pushTick(
        n,
        'AIR',
        'AIR',
        n.endResTick,
        n.endLane,
        n.endWidth,
        1.0,
        n.endTimelineId,
        false,
        false,
        true,
        CLEAR_GAUGE_WEIGHTS.AIR,
        n.airDirection,
      );
    } else if (n.airType === 5 && n.airEndResTick !== undefined) {
      // AHD / AHX (AirHold)
      pushTick(
        n,
        'AIR',
        'AIR',
        n.endResTick,
        n.endLane,
        n.endWidth,
        1.0,
        n.endTimelineId,
        false,
        false,
        true,
        CLEAR_GAUGE_WEIGHTS.AIR,
        'AIR',
      );
      const segEnds: Array<{ resTick: number; hasAction: boolean }> = [];
      if (n.airHoldNodes) {
        for (let j = 0; j < n.airHoldNodes.length; j++) {
          segEnds.push({
            resTick: n.airHoldNodes[j].resTick,
            hasAction: n.airHoldNodes[j].hasAction,
          });
        }
      }
      segEnds.push({ resTick: n.airEndResTick, hasAction: Boolean(n.airEndAction) });

      let segStart = n.endResTick;
      for (let s = 0; s < segEnds.length; s++) {
        const se = segEnds[s];
        const holdTicks = generateProgJudgeTicks(
          bpmTable,
          segStart,
          se.resTick,
          header.progJudgeBpm,
          header.progJudgeAer,
          res,
          false,
          !se.hasAction,
          true,
          se.resTick,
          disabledResTicks,
        );
        for (let k = 0; k < holdTicks.length; k++) {
          const rt = holdTicks[k];
          const tl =
            slideAreas.length > 0
              ? resolveSlaTimeline(slideAreas, n.endLane, n.endWidth, rt)
              : n.endTimelineId;
          pushTick(
            n,
            'AIR_HOLD_TICK',
            'AIR',
            rt,
            n.endLane,
            n.endWidth,
            1.0,
            tl,
            false,
            false,
            true,
            CLEAR_GAUGE_WEIGHTS.AIR_HOLD,
          );
        }
        if (se.hasAction) {
          const tl =
            slideAreas.length > 0
              ? resolveSlaTimeline(slideAreas, n.endLane, n.endWidth, se.resTick)
              : n.endTimelineId;
          pushTick(
            n,
            'AIR_ACTION',
            'AIR',
            se.resTick,
            n.endLane,
            n.endWidth,
            1.0,
            tl,
            false,
            s === segEnds.length - 1,
            true,
            CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
          );
        }
        segStart = se.resTick;
      }
    } else if (n.airType === 8 && n.airSlideNodes && n.airEndResTick !== undefined) {
      // ASD / ASC (AirSlide)
      const nodes = n.airSlideNodes;
      pushTick(
        n,
        'AIR',
        'AIR',
        n.endResTick,
        n.endLane,
        n.endWidth,
        nodes[0].height,
        n.endTimelineId,
        false,
        false,
        true,
        CLEAR_GAUGE_WEIGHTS.AIR,
        'AIR',
      );
      let segStartIdx = 0;
      for (let j = 1; j < nodes.length; j++) {
        const isFinalNode = j === nodes.length - 1;
        if (!nodes[j].isRelay && !isFinalNode) continue;

        const spanStart = nodes[segStartIdx].resTick;
        const spanEnd = nodes[j].resTick;
        const isRelayAction = nodes[j].isRelay;
        const spanTicks = generateProgJudgeTicks(
          bpmTable,
          spanStart,
          spanEnd,
          header.progJudgeBpm,
          header.progJudgeAer,
          res,
          false,
          !isRelayAction,
          true,
          spanEnd,
          disabledResTicks,
        );
        for (let k = 0; k < spanTicks.length; k++) {
          const rt = spanTicks[k];
          const pos = interpolateAirSlideAtRes(nodes, rt);
          const tl =
            slideAreas.length > 0
              ? resolveSlaTimeline(slideAreas, Math.round(pos.lane), Math.round(pos.width), rt)
              : n.endTimelineId;
          pushTick(
            n,
            'AIR_SLIDE_TICK',
            'AIR',
            rt,
            pos.lane,
            pos.width,
            pos.height,
            tl,
            false,
            false,
            true,
            CLEAR_GAUGE_WEIGHTS.AIR_HOLD,
          );
        }
        if (isRelayAction) {
          const pos = nodes[j];
          const tl =
            slideAreas.length > 0
              ? resolveSlaTimeline(slideAreas, pos.lane, pos.width, spanEnd)
              : n.endTimelineId;
          pushTick(
            n,
            'AIR_ACTION',
            'AIR',
            spanEnd,
            pos.lane,
            pos.width,
            pos.height,
            tl,
            false,
            isFinalNode,
            true,
            CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
          );
        }
        segStartIdx = j;
      }
    }
    if (disabledResTicks.length) {
      const aer = disabledResTicks.map(rt => resTickToMsec(bpmTable, rt, res));
      n.aerDisabledKeepMsec = aer;
      n.disabledKeepMsec = n.disabledKeepMsec?.concat(aer).sort((a, b) => a - b) ?? aer;
      disabledResTicks.length = 0;
    }
  }

  // Sort judgeTicks chronologically by (resTick, id) for deterministic simulation
  judgeTicks.sort((a, b) => (a.resTick !== b.resTick ? a.resTick - b.resTick : a.id - b.id));
  for (let i = 0; i < judgeTicks.length; i++) {
    judgeTicks[i].id = i;
  }

  if (!Number.isFinite(firstRes)) {
    firstRes = 0;
    finalRes = 0;
  }

  const firstMsec = Math.trunc(resTickToMsec(bpmTable, firstRes, res, false));
  const finalMsec = Math.trunc(resTickToMsec(bpmTable, finalRes, res, false));
  const firstMsecX87 = bpmTableX87
    ? Math.trunc(resTickToMsec(bpmTableX87, firstRes, res, true))
    : undefined;
  const finalMsecX87 = bpmTableX87
    ? Math.trunc(resTickToMsec(bpmTableX87, finalRes, res, true))
    : undefined;

  // =========================================================================
  // Pass 6: Generate BarLines from MET
  // =========================================================================
  const barLines = generateBarLines(meters, header.metDef, bpmTable, finalRes, res);

  // =========================================================================
  // Pass 7: Build Precomputed O(log K) Soflan Prefix-Integral Tables
  // =========================================================================
  const soflanTimelines = buildAllSoflanTimelines(soflanIntervals);

  const c2sFooter: C2sFooter | undefined = hasFooter
    ? {
        tJudgeTap: footerRaw.T_JUDGE_TAP,
        tJudgeHld: footerRaw.T_JUDGE_HLD,
        tJudgeSld: footerRaw.T_JUDGE_SLD,
        tJudgeAir: footerRaw.T_JUDGE_AIR,
        tJudgeFlk: footerRaw.T_JUDGE_FLK,
        tJudgeAll: footerRaw.T_JUDGE_ALL,
        tFirstMsec: footerRaw.T_FIRST_MSEC,
        tFinalMsec: footerRaw.T_FINAL_MSEC,
        tFirstRes: footerRaw.T_FIRST_RES,
        tFinalRes: footerRaw.T_FINAL_RES,
        raw: footerRaw,
      }
    : undefined;

  return {
    header,
    bpmTable,
    bpmTableX87,
    meters,
    soflanIntervals,
    soflanTimelines,
    dcmIntervals,
    slideAreas,
    clicks,
    barLines,
    notes,
    judgeTicks,
    judgeCounts: counts,
    firstMsec,
    finalMsec,
    firstRes,
    finalRes,
    firstMsecX87,
    finalMsecX87,
    c2sFooter,
  };
}

export function buildAllSoflanTimelines(
  intervals: readonly SoflanInterval[],
): Map<number, SoflanPrefixTable> {
  const grouped = new Map<number, SoflanInterval[]>();
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i];
    let arr = grouped.get(iv.timelineId);
    if (!arr) {
      arr = [];
      grouped.set(iv.timelineId, arr);
    }
    arr.push(iv);
  }
  const tables = new Map<number, SoflanPrefixTable>();
  for (const [tlId, list] of grouped.entries()) {
    tables.set(tlId, buildSoflanPrefixTable(tlId, list));
  }
  return tables;
}

export function generateBarLines(
  meters: readonly MeterChange[],
  metDef: readonly [number, number],
  bpmTable: readonly BpmChange[],
  finalRes: number,
  resolution: number = CHART_RESOLUTION,
): BarLine[] {
  const sortedMeters = meters
    .map((m) => ({ ...m, resTick: m.bar * resolution + m.tick }))
    .sort((a, b) => a.resTick - b.resTick);

  if (sortedMeters.length === 0 || sortedMeters[0].resTick > 0) {
    const denom = metDef[0] || 4;
    const num = metDef[1] || 4;
    sortedMeters.unshift({
      bar: 0,
      tick: 0,
      denom,
      num,
      barTicks: Math.max(1, Math.round((resolution * num) / denom)),
      resTick: 0,
    });
  }

  const limitRes = finalRes + resolution * 2;
  const lines: BarLine[] = [];

  for (let i = 0; i < sortedMeters.length; i++) {
    const m = sortedMeters[i];
    const nextRes = i + 1 < sortedMeters.length ? sortedMeters[i + 1].resTick : limitRes;
    const step = Math.max(1, m.barTicks);
    for (let r = m.resTick; r < nextRes && r <= limitRes; r += step) {
      const nt = setTime(0, r, resolution);
      lines.push({
        bar: nt.bar,
        tick: nt.tick,
        msec: resTickToMsec(bpmTable, r, resolution),
        isMajor: true,
        timelineId: 0,
      });
    }
  }

  return lines;
}
