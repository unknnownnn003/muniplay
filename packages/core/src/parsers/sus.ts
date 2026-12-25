import { CHART_RESOLUTION, CLEAR_GAUGE_WEIGHTS, MS_PER_FRAME } from '../constants.js';
import type { SusAirDownDirMode } from '../options.js';
import type {
  AirDirection,
  AirHoldNode,
  BarLine,
  BpmChange,
  ChartData,
  ChartHeader,
  JudgeCounts,
  JudgeTick,
  MeterChange,
  NoteData,
  SlideNode,
  SoflanInterval,
} from '../types.js';
import {
  type RawBpmEvent,
  buildBpmTable,
  resTickToMsec,
  setTime,
} from './c2s-time.js';
import {
  buildAllSoflanTimelines,
  generateProgJudgeTicks,
  interpolateAirCrushAtRes,
  interpolateAirSlideAtRes,
  interpolateSlideAtRes,
} from './c2s.js';

export class SusDialectError extends Error {
  readonly dialect: string;
  constructor(message: string, dialect = 'pjsekai') {
    super(message);
    this.name = 'SusDialectError';
    this.dialect = dialect;
  }
}

export interface SusParseOptions {
  susAirDownDirMode?: SusAirDownDirMode;
  difficulty?: number;
}

function parseBase36Char(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c >= 48 && c <= 57) return c - 48; // 0-9
  if (c >= 65 && c <= 90) return c - 55; // A-Z
  if (c >= 97 && c <= 122) return c - 87; // a-z
  return -1;
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

interface RawSusSlidePoint {
  resTick: number;
  lane: number;
  width: number;
  type: number; // 1=start, 2=end, 3=relay, 4=curve, 5=step(invisible)
  timelineId: number;
}

interface RawSusHoldPoint {
  resTick: number;
  lane: number;
  width: number;
  type: number; // 1=start, 2=end
  timelineId: number;
}

interface RawSusAirHoldPoint {
  resTick: number;
  lane: number;
  width: number;
  type: number; // 1=start, 2=end, 3=relay(action), 5=invisible
  timelineId: number;
}

interface RawSusAir {
  resTick: number;
  lane: number;
  width: number;
  type: number; // 1..6
  timelineId: number;
}

interface BezierPt {
  resTick: number;
  lane: number;
  width: number;
}

function evalDeCasteljau(pts: readonly BezierPt[], t: number): BezierPt {
  let work = pts.slice();
  while (work.length > 1) {
    const next: BezierPt[] = [];
    for (let i = 0; i < work.length - 1; i++) {
      const a = work[i];
      const b = work[i + 1];
      next.push({
        resTick: a.resTick + (b.resTick - a.resTick) * t,
        lane: a.lane + (b.lane - a.lane) * t,
        width: a.width + (b.width - a.width) * t,
      });
    }
    work = next;
  }
  return work[0];
}

/**
 * Adaptively tessellates a Bezier slide span `[P0, C1, ..., Ck, P1]` into smooth
 * `isRelay = false` (`SLC`) intermediate nodes, keeping endpoint `P1` with its true `isRelay`.
 */
function tessellateBezierSpan(
  controlPts: readonly BezierPt[],
  bpmTable: readonly BpmChange[],
  timelineId: number,
  endIsRelay: boolean,
  out: SlideNode[],
): void {
  const p0 = controlPts[0];
  const pEnd = controlPts[controlPts.length - 1];
  const sampled: Array<{ t: number; pt: BezierPt }> = [];

  const subdivide = (t0: number, t1: number, a: BezierPt, b: BezierPt, depth: number): void => {
    const tm = 0.5 * (t0 + t1);
    const mid = evalDeCasteljau(controlPts, tm);
    const linLane = 0.5 * (a.lane + b.lane);
    const linWidth = 0.5 * (a.width + b.width);
    const err = Math.max(Math.abs(mid.lane - linLane), Math.abs(mid.width - linWidth));
    const dt = b.resTick - a.resTick;

    if (depth < 6 && dt > 6 && (err > 0.125 || dt > 48)) {
      subdivide(t0, tm, a, mid, depth + 1);
      sampled.push({ t: tm, pt: mid });
      subdivide(tm, t1, mid, b, depth + 1);
    }
  };

  subdivide(0, 1, p0, pEnd, 0);

  let lastRes = Math.round(p0.resTick);
  for (let i = 0; i < sampled.length; i++) {
    const pt = sampled[i].pt;
    const rt = Math.round(pt.resTick);
    if (rt <= lastRes || rt >= Math.round(pEnd.resTick)) continue;
    lastRes = rt;
    const nt = setTime(0, rt, CHART_RESOLUTION);
    out.push({
      bar: nt.bar,
      tick: nt.tick,
      resTick: rt,
      msec: resTickToMsec(bpmTable, rt, CHART_RESOLUTION),
      lane: Math.round(pt.lane * 100) / 100,
      width: Math.max(1, Math.round(pt.width * 100) / 100),
      isRelay: false,
      timelineId,
    });
  }

  const endRes = Math.round(pEnd.resTick);
  const ntEnd = setTime(0, endRes, CHART_RESOLUTION);
  out.push({
    bar: ntEnd.bar,
    tick: ntEnd.tick,
    resTick: endRes,
    msec: resTickToMsec(bpmTable, endRes, CHART_RESOLUTION),
    lane: pEnd.lane,
    width: pEnd.width,
    isRelay: endIsRelay,
    timelineId,
  });
}

function parseDifficultyStr(val: string): number {
  const s = stripQuotes(val).toUpperCase();
  const n = parseInt(s, 10);
  if (Number.isFinite(n) && n >= 0 && n <= 5) return n;
  if (s.includes('BAS')) return 0;
  if (s.includes('ADV')) return 1;
  if (s.includes('EXP')) return 2;
  if (s.includes('MAS')) return 3;
  if (s.includes('ULT')) return 4;
  if (s.includes('WORLD') || s === 'WE') return 5;
  return 3;
}

/**
 * Complete CHUNITHM `.sus` chart parser with:
 * - PJSekai dialect guard (`SusDialectError`)
 * - Variable `#mmm02` measure lengths
 * - `#BPMzz` + `#mmm08` BPM changes
 * - `#TILzz` / `#HISPEED` / `#NOSPEED` multi-timeline soflan
 * - Tap, ExTap, Flick, Mine, Hold, Slide (with adaptive Bezier `type=4` tessellation),
 *   AirHold, and 6-direction Air (`susAirDownDirMode: 'auto' | 'standard' | 'seaurchin'`)
 * - Exact arcade ProgJudge & `judgeCounts`
 */
export function parseSus(text: string, options?: SusParseOptions): ChartData {
  const lines = text.split(/\r?\n/);

  // Header & metadata
  const header: ChartHeader = {
    format: 'sus',
    version: 'sus',
    musicId: 0,
    sequenceId: 0,
    difficulty: options?.difficulty ?? 3,
    level: 0,
    creator: '',
    bpmDef: [120, 120, 120, 120],
    metDef: [4, 4],
    resolution: CHART_RESOLUTION,
    clkDef: CHART_RESOLUTION,
    progJudgeBpm: 240.0,
    progJudgeAer: 0.999,
    tutorial: false,
  };

  let ticksPerBeat = 480;
  let measureBase = 0;
  let baseBpm = 120.0;
  let requestMentionsSeaurchin = false;
  let hasPjsRequest = false;
  let hasPjsFeverMarker = false;

  const bpmDefs = new Map<string, number>();
  const tilDefs = new Map<string, string>();
  const measureLengths = new Map<number, number>(); // measure -> beats (default 4)

  interface DataLine {
    measure: number;
    channel: string;
    data: string;
    timelineKey: string;
  }
  const dataLines: DataLine[] = [];

  let activeTimelineKey = '';

  // =========================================================================
  // Pass 1: Scan commands, PJSekai guard, headers, BPM/TIL definitions, data
  // =========================================================================
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || !raw.startsWith('#')) continue;

    // Key-value data line: #mmmcc:data or #BPMzz:val or #TILzz:val
    const colonIdx = raw.indexOf(':');
    if (colonIdx > 0) {
      const lhs = raw.slice(1, colonIdx).trim();
      const rhs = raw.slice(colonIdx + 1).trim();

      if (/^BPM[0-9A-Za-z]{2}$/i.test(lhs)) {
        const id = lhs.slice(3).toUpperCase();
        const val = parseFloat(rhs);
        if (Number.isFinite(val) && val > 0) bpmDefs.set(id, val);
        continue;
      }

      if (/^TIL[0-9A-Za-z]{2}$/i.test(lhs)) {
        const id = lhs.slice(3).toUpperCase();
        tilDefs.set(id, stripQuotes(rhs));
        continue;
      }

      const mMatch = /^(\d{3})([0-9A-Za-z]{2,3})$/.exec(lhs);
      if (mMatch) {
        const measure = parseInt(mMatch[1], 10) + measureBase;
        const channel = mMatch[2].toLowerCase();
        if (channel === '02') {
          const beats = parseFloat(rhs);
          if (Number.isFinite(beats) && beats > 0) {
            measureLengths.set(measure, beats);
          }
          continue;
        }
        // PJSekai fever / skill check (#mmm10 with 10/20 or width 0)
        if (channel === '10' && /^(00)*(10|20)(00)*$/.test(rhs.replace(/\s+/g, ''))) {
          hasPjsFeverMarker = true;
        }
        dataLines.push({
          measure,
          channel,
          data: rhs.replace(/\s+/g, ''),
          timelineKey: activeTimelineKey,
        });
        continue;
      }
    }

    // Space-separated header/directive lines
    const spIdx = raw.search(/\s/);
    const cmd = (spIdx > 0 ? raw.slice(1, spIdx) : raw.slice(1)).toUpperCase();
    const arg = spIdx > 0 ? raw.slice(spIdx + 1).trim() : '';

    switch (cmd) {
      case 'TITLE':
        header.title = stripQuotes(arg);
        break;
      case 'ARTIST':
        header.artist = stripQuotes(arg);
        break;
      case 'DESIGNER':
        header.creator = stripQuotes(arg);
        break;
      case 'DIFFICULTY':
        if (options?.difficulty === undefined) {
          header.difficulty = parseDifficultyStr(arg);
        }
        break;
      case 'PLAYLEVEL': {
        const lv = parseFloat(stripQuotes(arg).replace('+', '.5'));
        if (Number.isFinite(lv)) header.level = lv;
        break;
      }
      case 'WAVE':
        header.waveFile = stripQuotes(arg);
        break;
      case 'WAVEOFFSET': {
        const sec = parseFloat(stripQuotes(arg));
        if (Number.isFinite(sec)) header.waveOffsetMs = sec * 1000;
        break;
      }
      case 'JACKET':
        header.jacketFile = stripQuotes(arg);
        break;
      case 'BASEBPM': {
        const b = parseFloat(stripQuotes(arg));
        if (Number.isFinite(b) && b > 0) baseBpm = b;
        break;
      }
      case 'MEASUREBS': {
        const mb = parseInt(stripQuotes(arg), 10);
        if (Number.isFinite(mb)) measureBase = mb;
        break;
      }
      case 'HISPEED':
      case 'MEASUREHS':
        activeTimelineKey = stripQuotes(arg).toUpperCase();
        break;
      case 'NOSPEED':
        activeTimelineKey = '';
        break;
      case 'REQUEST': {
        const req = stripQuotes(arg).toLowerCase();
        if (req.includes('side_lane') || req.includes('lane_offset') || req.includes('pjsekai') || req.includes('sonolus')) {
          hasPjsRequest = true;
        }
        if (req.includes('seaurchin')) {
          requestMentionsSeaurchin = true;
        }
        const tpb = /ticks_per_beat\s+(\d+)/.exec(req);
        if (tpb) {
          const v = parseInt(tpb[1], 10);
          if (Number.isFinite(v) && v > 0) ticksPerBeat = v;
        }
        break;
      }
    }
  }

  if (hasPjsRequest || hasPjsFeverMarker) {
    throw new SusDialectError(
      'Unsupported PJSekai/Sonolus .sus dialect detected; only CHUNITHM .sus charts are supported.',
      'pjsekai',
    );
  }

  // Check for PJSekai-only short note types (7, 8, 9 on channel 1x)
  for (let i = 0; i < dataLines.length; i++) {
    const dl = dataLines[i];
    if (dl.channel.length === 2 && dl.channel[0] === '1') {
      const s = dl.data;
      for (let j = 0; j + 1 < s.length; j += 2) {
        const tCh = s[j];
        const wCh = s[j + 1];
        if (tCh === '0' && wCh === '0') continue;
        if (tCh === '7' || tCh === '8' || tCh === '9') {
          throw new SusDialectError(
            `Unsupported PJSekai short note type '${tCh}' in channel #${dl.channel}.`,
            'pjsekai',
          );
        }
      }
    }
  }

  // =========================================================================
  // Pass 2: Compute cumulative measure start ticks (in 384-res: 96 ticks/beat)
  // =========================================================================
  let maxMeasure = 0;
  for (const m of measureLengths.keys()) {
    if (m > maxMeasure) maxMeasure = m;
  }
  for (let i = 0; i < dataLines.length; i++) {
    if (dataLines[i].measure > maxMeasure) maxMeasure = dataLines[i].measure;
  }

  const measureStartRes = new Int32Array(maxMeasure + 4);
  const measureTickLen = new Int32Array(maxMeasure + 4);
  const meters: MeterChange[] = [];
  let accRes = 0;
  let lastBeats = -1;

  for (let m = 0; m <= maxMeasure + 2; m++) {
    measureStartRes[m] = accRes;
    const beats = measureLengths.get(m) ?? 4.0;
    const lenTicks = Math.max(1, Math.round(beats * 96));
    measureTickLen[m] = lenTicks;
    if (beats !== lastBeats) {
      const nt = setTime(0, accRes, CHART_RESOLUTION);
      meters.push({
        bar: nt.bar,
        tick: nt.tick,
        denom: 4,
        num: beats,
        barTicks: lenTicks,
      });
      lastBeats = beats;
    }
    accRes += lenTicks;
  }

  const measureFracToRes = (measure: number, index: number, total: number): number => {
    const start = measureStartRes[measure] ?? measure * CHART_RESOLUTION;
    const len = measureTickLen[measure] ?? CHART_RESOLUTION;
    return start + Math.round((len * index) / total);
  };

  // =========================================================================
  // Pass 3: BPM table & TIL speed timelines
  // =========================================================================
  const rawBpms: RawBpmEvent[] = [];
  for (let i = 0; i < dataLines.length; i++) {
    const dl = dataLines[i];
    if (dl.channel !== '08') continue;
    const s = dl.data;
    const slots = Math.floor(s.length / 2);
    if (slots === 0) continue;
    for (let k = 0; k < slots; k++) {
      const id = s.slice(k * 2, k * 2 + 2).toUpperCase();
      if (id === '00') continue;
      const val = bpmDefs.get(id);
      if (val !== undefined && val > 0) {
        const rt = measureFracToRes(dl.measure, k, slots);
        const nt = setTime(0, rt, CHART_RESOLUTION);
        rawBpms.push({ bar: nt.bar, tick: nt.tick, bpm: val });
      }
    }
  }

  if (rawBpms.length > 0 && baseBpm === 120.0) {
    baseBpm = rawBpms[0].bpm;
  } else if (rawBpms.length === 0 && bpmDefs.size > 0) {
    baseBpm = bpmDefs.values().next().value ?? 120.0;
  }
  header.bpmDef = [baseBpm, baseBpm, baseBpm, baseBpm];

  const bpmTable = buildBpmTable(rawBpms, baseBpm, CHART_RESOLUTION, false);

  // Assign numeric timelineIds for #TILzz definitions
  const tilIdMap = new Map<string, number>();
  let nextTilId = 1;
  const soflanIntervals: SoflanInterval[] = [];

  for (const [key, expr] of tilDefs.entries()) {
    const tlId = key === '00' ? 0 : nextTilId++;
    tilIdMap.set(key, tlId);

    // Parse "bar'tick:speed, ..."
    const points: Array<{ resTick: number; speed: number }> = [];
    const parts = expr.split(',');
    for (let p = 0; p < parts.length; p++) {
      const item = parts[p].trim();
      if (!item) continue;
      const m = /^(\d+)'(\d+):(-?\d+(?:\.\d+)?)$/.exec(item);
      if (!m) continue;
      const bar = parseInt(m[1], 10);
      const tickInBar = parseInt(m[2], 10);
      const spd = parseFloat(m[3]);
      if (!Number.isFinite(spd)) continue;
      const baseRes =
        bar < measureStartRes.length ? measureStartRes[bar] : bar * CHART_RESOLUTION;
      const rt = baseRes + Math.round((tickInBar * 96) / ticksPerBeat);
      points.push({ resTick: rt, speed: spd });
    }
    points.sort((a, b) => a.resTick - b.resTick);
    const endChartRes = (maxMeasure + 4) * CHART_RESOLUTION;
    for (let p = 0; p < points.length; p++) {
      const cur = points[p];
      const endRes = p + 1 < points.length ? points[p + 1].resTick : endChartRes;
      if (endRes <= cur.resTick) continue;
      const nt = setTime(0, cur.resTick, CHART_RESOLUTION);
      soflanIntervals.push({
        timelineId: tlId,
        startBar: nt.bar,
        startTick: nt.tick,
        lengthTicks: endRes - cur.resTick,
        startMs: resTickToMsec(bpmTable, cur.resTick, CHART_RESOLUTION),
        endMs: resTickToMsec(bpmTable, endRes, CHART_RESOLUTION),
        speedRate: cur.speed,
      });
    }
  }

  const resolveTl = (key: string): number => (key ? (tilIdMap.get(key) ?? 0) : 0);

  // =========================================================================
  // Pass 4: Decode short notes, holds, slides, air holds, and airs
  // =========================================================================
  const notes: NoteData[] = [];
  let nextNoteId = 0;

  const holdChannels = new Map<string, RawSusHoldPoint[]>();
  const slideChannels = new Map<string, RawSusSlidePoint[]>();
  const airHoldChannels = new Map<string, RawSusAirHoldPoint[]>();
  const rawAirs: RawSusAir[] = [];

  for (let i = 0; i < dataLines.length; i++) {
    const dl = dataLines[i];
    const ch = dl.channel;
    const s = dl.data;
    const slots = Math.floor(s.length / 2);
    if (slots === 0) continue;
    const tlId = resolveTl(dl.timelineKey);

    // Channel 1x: Short notes (Tap, ExTap, Flick, Mine)
    if (ch.length === 2 && ch[0] === '1') {
      const lane = parseBase36Char(ch[1]);
      if (lane < 0 || lane >= 16) continue;
      for (let k = 0; k < slots; k++) {
        const type = parseBase36Char(s[k * 2]);
        const width = parseBase36Char(s[k * 2 + 1]);
        if (type <= 0 || width <= 0) continue;

        const rt = measureFracToRes(dl.measure, k, slots);
        const nt = setTime(0, rt, CHART_RESOLUTION);
        const msec = resTickToMsec(bpmTable, rt, CHART_RESOLUTION);

        if (type === 1) {
          notes.push({
            id: nextNoteId++,
            tag: 'TAP',
            kind: 'TAP',
            noteType: 0,
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec,
            endBar: nt.bar,
            endTick: nt.tick,
            endResTick: rt,
            endMsec: msec,
            lane,
            width,
            endLane: lane,
            endWidth: width,
            isEx: false,
            timelineId: tlId,
            endTimelineId: tlId,
            airType: 0,
          });
        } else if (type === 2 || type === 5 || type === 6) {
          notes.push({
            id: nextNoteId++,
            tag: 'CHR',
            kind: 'EXTAP',
            noteType: 0,
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec,
            endBar: nt.bar,
            endTick: nt.tick,
            endResTick: rt,
            endMsec: msec,
            lane,
            width,
            endLane: lane,
            endWidth: width,
            isEx: true,
            exDirection: type === 6 ? 'DW' : 'UP',
            timelineId: tlId,
            endTimelineId: tlId,
            airType: 0,
          });
        } else if (type === 3) {
          notes.push({
            id: nextNoteId++,
            tag: 'FLK',
            kind: 'FLICK',
            noteType: 4,
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec,
            endBar: nt.bar,
            endTick: nt.tick,
            endResTick: rt,
            endMsec: msec,
            lane,
            width,
            endLane: lane,
            endWidth: width,
            isEx: false,
            flickDirection: 'L',
            timelineId: tlId,
            endTimelineId: tlId,
            airType: 0,
          });
        } else if (type === 4) {
          notes.push({
            id: nextNoteId++,
            tag: 'MNE',
            kind: 'MINE',
            noteType: 11,
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec,
            endBar: nt.bar,
            endTick: nt.tick,
            endResTick: rt,
            endMsec: msec,
            lane,
            width,
            endLane: lane,
            endWidth: width,
            isEx: false,
            timelineId: tlId,
            endTimelineId: tlId,
            airType: 0,
          });
        }
      }
      continue;
    }

    // Channel 2xy: Hold
    if (ch.length === 3 && ch[0] === '2') {
      const lane = parseBase36Char(ch[1]);
      const idKey = ch[2];
      if (lane < 0 || lane >= 16) continue;
      let list = holdChannels.get(idKey);
      if (!list) {
        list = [];
        holdChannels.set(idKey, list);
      }
      for (let k = 0; k < slots; k++) {
        const type = parseBase36Char(s[k * 2]);
        const width = parseBase36Char(s[k * 2 + 1]);
        if (type <= 0 || width <= 0) continue;
        list.push({
          resTick: measureFracToRes(dl.measure, k, slots),
          lane,
          width,
          type,
          timelineId: tlId,
        });
      }
      continue;
    }

    // Channel 3xy: Slide
    if (ch.length === 3 && ch[0] === '3') {
      const lane = parseBase36Char(ch[1]);
      const idKey = ch[2];
      if (lane < 0 || lane >= 16) continue;
      let list = slideChannels.get(idKey);
      if (!list) {
        list = [];
        slideChannels.set(idKey, list);
      }
      for (let k = 0; k < slots; k++) {
        const type = parseBase36Char(s[k * 2]);
        const width = parseBase36Char(s[k * 2 + 1]);
        if (type <= 0 || width <= 0) continue;
        list.push({
          resTick: measureFracToRes(dl.measure, k, slots),
          lane,
          width,
          type,
          timelineId: tlId,
        });
      }
      continue;
    }

    // Channel 4xy: AirHold
    if (ch.length === 3 && ch[0] === '4') {
      const lane = parseBase36Char(ch[1]);
      const idKey = ch[2];
      if (lane < 0 || lane >= 16) continue;
      let list = airHoldChannels.get(idKey);
      if (!list) {
        list = [];
        airHoldChannels.set(idKey, list);
      }
      for (let k = 0; k < slots; k++) {
        const type = parseBase36Char(s[k * 2]);
        const width = parseBase36Char(s[k * 2 + 1]);
        if (type <= 0 || width <= 0) continue;
        list.push({
          resTick: measureFracToRes(dl.measure, k, slots),
          lane,
          width,
          type,
          timelineId: tlId,
        });
      }
      continue;
    }

    // Channel 5x: Air (6-direction)
    if (ch.length === 2 && ch[0] === '5') {
      const lane = parseBase36Char(ch[1]);
      if (lane < 0 || lane >= 16) continue;
      for (let k = 0; k < slots; k++) {
        const type = parseBase36Char(s[k * 2]);
        const width = parseBase36Char(s[k * 2 + 1]);
        if (type <= 0 || width <= 0) continue;
        rawAirs.push({
          resTick: measureFracToRes(dl.measure, k, slots),
          lane,
          width,
          type,
          timelineId: tlId,
        });
      }
      continue;
    }
  }

  // Pair Hold channels
  for (const pts of holdChannels.values()) {
    pts.sort((a, b) => a.resTick - b.resTick);
    let start: RawSusHoldPoint | null = null;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.type === 1) {
        start = p;
      } else if (p.type === 2 && start) {
        const st = setTime(0, start.resTick, CHART_RESOLUTION);
        const et = setTime(0, p.resTick, CHART_RESOLUTION);
        const startMs = resTickToMsec(bpmTable, start.resTick, CHART_RESOLUTION);
        const endMs = resTickToMsec(bpmTable, p.resTick, CHART_RESOLUTION);
        notes.push({
          id: nextNoteId++,
          tag: 'HLD',
          kind: 'HOLD',
          noteType: 1,
          bar: st.bar,
          tick: st.tick,
          resTick: start.resTick,
          msec: startMs,
          endBar: et.bar,
          endTick: et.tick,
          endResTick: p.resTick,
          endMsec: endMs,
          lane: start.lane,
          width: start.width,
          endLane: start.lane,
          endWidth: start.width,
          isEx: false,
          timelineId: start.timelineId,
          endTimelineId: p.timelineId,
          airType: 0,
        });
        start = null;
      }
    }
  }

  // Assemble Slide channels with adaptive Bezier tessellation for type=4 control points
  for (const pts of slideChannels.values()) {
    pts.sort((a, b) => (a.resTick !== b.resTick ? a.resTick - b.resTick : a.type - b.type));
    let curGroup: RawSusSlidePoint[] = [];

    const flushSlide = (group: RawSusSlidePoint[]): void => {
      if (group.length < 2) return;
      const head = group[0];
      const st = setTime(0, head.resTick, CHART_RESOLUTION);
      const headMs = resTickToMsec(bpmTable, head.resTick, CHART_RESOLUTION);
      const slideNodes: SlideNode[] = [
        {
          bar: st.bar,
          tick: st.tick,
          resTick: head.resTick,
          msec: headMs,
          lane: head.lane,
          width: head.width,
          isRelay: true,
          timelineId: head.timelineId,
        },
      ];

      let idx = 1;
      while (idx < group.length) {
        if (group[idx].type === 4) {
          const prevAnchor = slideNodes[slideNodes.length - 1];
          const ctrl: BezierPt[] = [
            { resTick: prevAnchor.resTick, lane: prevAnchor.lane, width: prevAnchor.width },
          ];
          while (idx < group.length && group[idx].type === 4) {
            ctrl.push({
              resTick: group[idx].resTick,
              lane: group[idx].lane,
              width: group[idx].width,
            });
            idx++;
          }
          if (idx < group.length) {
            const endPt = group[idx];
            ctrl.push({ resTick: endPt.resTick, lane: endPt.lane, width: endPt.width });
            const endIsRelay = endPt.type === 2 || endPt.type === 3;
            tessellateBezierSpan(ctrl, bpmTable, endPt.timelineId, endIsRelay, slideNodes);
            idx++;
          }
        } else {
          const pt = group[idx];
          const nt = setTime(0, pt.resTick, CHART_RESOLUTION);
          slideNodes.push({
            bar: nt.bar,
            tick: nt.tick,
            resTick: pt.resTick,
            msec: resTickToMsec(bpmTable, pt.resTick, CHART_RESOLUTION),
            lane: pt.lane,
            width: pt.width,
            isRelay: pt.type === 2 || pt.type === 3,
            timelineId: pt.timelineId,
          });
          idx++;
        }
      }

      if (slideNodes.length < 2) return;
      const last = slideNodes[slideNodes.length - 1];
      notes.push({
        id: nextNoteId++,
        tag: 'SLD',
        kind: 'SLIDE',
        noteType: 2,
        bar: st.bar,
        tick: st.tick,
        resTick: head.resTick,
        msec: headMs,
        endBar: last.bar,
        endTick: last.tick,
        endResTick: last.resTick,
        endMsec: last.msec,
        lane: head.lane,
        width: head.width,
        endLane: last.lane,
        endWidth: last.width,
        isEx: false,
        slideMode: 0,
        slideNodes,
        timelineId: head.timelineId,
        endTimelineId: last.timelineId,
        airType: 0,
      });
    };

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.type === 1) {
        if (curGroup.length >= 2) flushSlide(curGroup);
        curGroup = [p];
      } else if (p.type === 2) {
        if (curGroup.length > 0) {
          curGroup.push(p);
          flushSlide(curGroup);
          curGroup = [];
        }
      } else if (curGroup.length > 0) {
        curGroup.push(p);
      }
    }
    if (curGroup.length >= 2) flushSlide(curGroup);
  }

  // Sort ground notes chronologically for deterministic attachment
  notes.sort((a, b) => (a.resTick !== b.resTick ? a.resTick - b.resTick : a.id - b.id));
  for (let i = 0; i < notes.length; i++) notes[i].id = i;

  // Resolve susAirDownDirMode ('standard' vs 'seaurchin')
  let downMode: 'standard' | 'seaurchin' = 'standard';
  if (options?.susAirDownDirMode === 'seaurchin') {
    downMode = 'seaurchin';
  } else if (options?.susAirDownDirMode === 'standard') {
    downMode = 'standard';
  } else if (requestMentionsSeaurchin) {
    downMode = 'seaurchin';
  }

  const mapSusAirDir = (type: number): AirDirection => {
    switch (type) {
      case 1:
        return 'AIR';
      case 2:
        return 'ADW';
      case 3:
        return 'AUL';
      case 4:
        return 'AUR';
      case 5:
        return downMode === 'seaurchin' ? 'ADL' : 'ADR';
      case 6:
        return downMode === 'seaurchin' ? 'ADR' : 'ADL';
      default:
        return 'AIR';
    }
  };

  // Attach AirHolds (channel 4xy) first
  for (const pts of airHoldChannels.values()) {
    pts.sort((a, b) => a.resTick - b.resTick);
    let group: RawSusAirHoldPoint[] = [];

    const flushAirHold = (g: RawSusAirHoldPoint[]): void => {
      if (g.length < 2) return;
      const start = g[0];
      const end = g[g.length - 1];
      let parent: NoteData | undefined;
      for (let k = 0; k < notes.length; k++) {
        const cand = notes[k];
        if (cand.airType !== 0) continue;
        if (
          cand.endResTick === start.resTick &&
          cand.endLane === start.lane &&
          cand.endWidth === start.width
        ) {
          parent = cand;
          break;
        }
      }
      if (!parent) {
        // Synthesize invisible ground tap parent if standalone
        const st = setTime(0, start.resTick, CHART_RESOLUTION);
        const ms = resTickToMsec(bpmTable, start.resTick, CHART_RESOLUTION);
        parent = {
          id: notes.length,
          tag: 'TAP',
          kind: 'TAP',
          noteType: 0,
          bar: st.bar,
          tick: st.tick,
          resTick: start.resTick,
          msec: ms,
          endBar: st.bar,
          endTick: st.tick,
          endResTick: start.resTick,
          endMsec: ms,
          lane: start.lane,
          width: start.width,
          endLane: start.lane,
          endWidth: start.width,
          isEx: false,
          timelineId: start.timelineId,
          endTimelineId: start.timelineId,
          airType: 0,
        };
        notes.push(parent);
      }

      const endNt = setTime(0, end.resTick, CHART_RESOLUTION);
      const airHoldNodes: AirHoldNode[] = [];
      for (let j = 1; j < g.length - 1; j++) {
        const p = g[j];
        if (p.type === 3) {
          const nt = setTime(0, p.resTick, CHART_RESOLUTION);
          airHoldNodes.push({
            bar: nt.bar,
            tick: nt.tick,
            resTick: p.resTick,
            msec: resTickToMsec(bpmTable, p.resTick, CHART_RESOLUTION),
            hasAction: true,
            timelineId: p.timelineId,
          });
        }
      }

      parent.airType = 5;
      parent.airColor = 'DEF';
      parent.airEndBar = endNt.bar;
      parent.airEndTick = endNt.tick;
      parent.airEndResTick = end.resTick;
      parent.airEndMsec = resTickToMsec(bpmTable, end.resTick, CHART_RESOLUTION);
      parent.airEndAction = end.type !== 5;
      parent.airHoldNodes = airHoldNodes;
    };

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.type === 1) {
        if (group.length >= 2) flushAirHold(group);
        group = [p];
      } else if (p.type === 2) {
        if (group.length > 0) {
          group.push(p);
          flushAirHold(group);
          group = [];
        }
      } else if (group.length > 0) {
        group.push(p);
      }
    }
    if (group.length >= 2) flushAirHold(group);
  }

  // Attach 6-direction Airs (channel 5x)
  for (let i = 0; i < rawAirs.length; i++) {
    const a = rawAirs[i];
    const dir = mapSusAirDir(a.type);
    for (let k = 0; k < notes.length; k++) {
      const cand = notes[k];
      if (cand.airType !== 0) continue;
      if (
        cand.endResTick === a.resTick &&
        cand.endLane === a.lane &&
        cand.endWidth === a.width
      ) {
        cand.airType = 3;
        cand.airDirection = dir;
        cand.airColor = 'DEF';
        break;
      }
    }
  }

  // =========================================================================
  // Pass 5: Build JudgeTicks, JudgeCounts, and BarLines (exact arcade ProgJudge)
  // =========================================================================
  return finalizeParsedChart(header, bpmTable, meters, soflanIntervals, notes, measureStartRes, maxMeasure);
}

/**
 * Shared arcade ProgJudge + JudgeTick + BarLine builder for `.sus` and `.ugc` parsers.
 */
export function finalizeParsedChart(
  header: ChartHeader,
  bpmTable: BpmChange[],
  meters: MeterChange[],
  soflanIntervals: SoflanInterval[],
  notes: NoteData[],
  measureStartRes?: Int32Array,
  maxMeasure?: number,
): ChartData {
  const res = header.resolution;
  const judgeTicks: JudgeTick[] = [];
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
    gaugeWeight: number,
    airDirection?: AirDirection,
  ): void => {
    const nt = setTime(0, resTick, res);
    const msec = resTickToMsec(bpmTable, resTick, res);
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
      exDirection: note.exDirection,
      countsInTotal: true,
      gaugeWeight,
    });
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
  };

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.noteType !== 9) {
      trackRes(n.resTick);
      trackRes(n.endResTick);
      if (n.airEndResTick !== undefined) trackRes(n.airEndResTick);
    }

    if (n.noteType === 0) {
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
        n.isEx ? CLEAR_GAUGE_WEIGHTS.EXTAP : CLEAR_GAUGE_WEIGHTS.TAP,
      );
    } else if (n.noteType === 4) {
      pushTick(n, 'FLICK', 'FLK', n.resTick, n.lane, n.width, 0, n.timelineId, false, false, CLEAR_GAUGE_WEIGHTS.FLICK);
    } else if (n.noteType === 11) {
      pushTick(n, 'MINE', 'MNE', n.resTick, n.lane, n.width, 0, n.timelineId, false, false, CLEAR_GAUGE_WEIGHTS.MINE);
    } else if (n.noteType === 1) {
      pushTick(n, 'HOLD_HEAD', 'TAP', n.resTick, n.lane, n.width, 0, n.timelineId, n.isEx, false, CLEAR_GAUGE_WEIGHTS.TAP);
      const hasAir = n.airType !== 0;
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
        false,
        n.endResTick,
      );
      for (let k = 0; k < bodyTicks.length; k++) {
        pushTick(
          n,
          'HOLD_TICK',
          'HLD',
          bodyTicks[k],
          n.lane,
          n.width,
          0,
          n.timelineId,
          false,
          !hasAir && k === bodyTicks.length - 1,
          CLEAR_GAUGE_WEIGHTS.HOLD,
        );
      }
    } else if (n.noteType === 2 && n.slideNodes) {
      pushTick(n, 'SLIDE_HEAD', 'TAP', n.resTick, n.lane, n.width, 0, n.timelineId, n.isEx, false, CLEAR_GAUGE_WEIGHTS.TAP);
      const nodes = n.slideNodes;
      const hasAir = n.airType !== 0;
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
          false,
          n.endResTick,
        );
        for (let k = 0; k < spanTicks.length; k++) {
          const rt = spanTicks[k];
          const pos = interpolateSlideAtRes(nodes, rt);
          pushTick(
            n,
            'SLIDE_TICK',
            'SLD',
            rt,
            pos.lane,
            pos.width,
            0,
            n.timelineId,
            false,
            isFinalNode && !suppressFinal && k === spanTicks.length - 1,
            CLEAR_GAUGE_WEIGHTS.SLIDE,
          );
        }
        segStartIdx = j;
      }
    } else if (n.noteType === 9 && n.airCrushNodes && n.airCrushTicks) {
      for (let k = 0; k < n.airCrushTicks.length; k++) {
        const rt = n.airCrushTicks[k];
        trackRes(rt);
        const pos = interpolateAirCrushAtRes(n.airCrushNodes, rt);
        pushTick(
          n,
          'AIR_CRUSH_TICK',
          'AIR',
          rt,
          pos.lane,
          pos.width,
          pos.height,
          n.timelineId,
          false,
          k === n.airCrushTicks.length - 1,
          CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
        );
      }
    }

    if (n.airType === 3) {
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
        CLEAR_GAUGE_WEIGHTS.AIR,
        n.airDirection,
      );
    } else if (n.airType === 5 && n.airEndResTick !== undefined) {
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
        CLEAR_GAUGE_WEIGHTS.AIR,
        'AIR',
      );
      const segEnds: Array<{ resTick: number; hasAction: boolean }> = [];
      if (n.airHoldNodes) {
        for (let j = 0; j < n.airHoldNodes.length; j++) {
          segEnds.push({ resTick: n.airHoldNodes[j].resTick, hasAction: n.airHoldNodes[j].hasAction });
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
          se.hasAction,
          !se.hasAction,
          se.resTick,
        );
        for (let k = 0; k < holdTicks.length; k++) {
          pushTick(
            n,
            'AIR_HOLD_TICK',
            'AIR',
            holdTicks[k],
            n.endLane,
            n.endWidth,
            1.0,
            n.endTimelineId,
            false,
            false,
            CLEAR_GAUGE_WEIGHTS.AIR_HOLD,
          );
        }
        if (se.hasAction) {
          pushTick(
            n,
            'AIR_ACTION',
            'AIR',
            se.resTick,
            n.endLane,
            n.endWidth,
            1.0,
            n.endTimelineId,
            false,
            s === segEnds.length - 1,
            CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
          );
        }
        segStart = se.resTick;
      }
    } else if (n.airType === 8 && n.airSlideNodes && n.airEndResTick !== undefined) {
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
          isRelayAction,
          !isRelayAction,
          spanEnd,
        );
        for (let k = 0; k < spanTicks.length; k++) {
          const rt = spanTicks[k];
          const pos = interpolateAirSlideAtRes(nodes, rt);
          pushTick(
            n,
            'AIR_SLIDE_TICK',
            'AIR',
            rt,
            pos.lane,
            pos.width,
            pos.height,
            n.endTimelineId,
            false,
            false,
            CLEAR_GAUGE_WEIGHTS.AIR_HOLD,
          );
        }
        if (isRelayAction) {
          const pos = nodes[j];
          pushTick(
            n,
            'AIR_ACTION',
            'AIR',
            spanEnd,
            pos.lane,
            pos.width,
            pos.height,
            n.endTimelineId,
            false,
            isFinalNode,
            CLEAR_GAUGE_WEIGHTS.AIR_ACTION,
          );
        }
        segStartIdx = j;
      }
    }
  }

  judgeTicks.sort((a, b) => (a.resTick !== b.resTick ? a.resTick - b.resTick : a.id - b.id));
  for (let i = 0; i < judgeTicks.length; i++) judgeTicks[i].id = i;

  if (!Number.isFinite(firstRes)) {
    firstRes = 0;
    finalRes = 0;
  }

  const barLines: BarLine[] = [];
  if (measureStartRes && maxMeasure !== undefined) {
    for (let m = 0; m <= maxMeasure + 2; m++) {
      const r = measureStartRes[m];
      const nt = setTime(0, r, res);
      barLines.push({
        bar: nt.bar,
        tick: nt.tick,
        msec: resTickToMsec(bpmTable, r, res),
        isMajor: true,
        timelineId: 0,
      });
    }
  } else {
    for (let r = 0; r <= finalRes + res * 2; r += res) {
      const nt = setTime(0, r, res);
      barLines.push({
        bar: nt.bar,
        tick: nt.tick,
        msec: resTickToMsec(bpmTable, r, res),
        isMajor: true,
        timelineId: 0,
      });
    }
  }

  return {
    header,
    bpmTable,
    meters,
    soflanIntervals,
    soflanTimelines: buildAllSoflanTimelines(soflanIntervals),
    dcmIntervals: [],
    slideAreas: [],
    clicks: [],
    barLines,
    notes,
    judgeTicks,
    judgeCounts: counts,
    firstMsec: Math.trunc(resTickToMsec(bpmTable, firstRes, res, false)),
    finalMsec: Math.trunc(resTickToMsec(bpmTable, finalRes, res, false)),
    firstRes,
    finalRes,
  };
}
