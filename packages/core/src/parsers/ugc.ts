import { CHART_RESOLUTION } from '../constants.js';
import type {
  AirCrushNode,
  AirDirection,
  AirHoldNode,
  AirSlideNode,
  ChartData,
  ChartHeader,
  ExTapDirection,
  MeterChange,
  NoteData,
  SlideNode,
  SoflanInterval,
} from '../types.js';
import {
  type RawBpmEvent,
  buildBpmTable,
  f32,
  resTickToMsec,
  setTime,
} from './c2s-time.js';
import { addAirCrushSegment, quantizeHeight10 } from './c2s.js';
import { finalizeParsedChart } from './sus.js';

export interface UgcParseOptions {
  difficulty?: number;
}

/**
 * Decodes a UMIGURI `.ugc` single-character digit:
 * - Private Use Area `U+E000..U+F8FF` (PrivateDigit) -> `codePoint - 0xE000` (0..6399)
 * - `'0'..'9'` -> 0..9
 * - `'a'..'z'` / `'A'..'Z'` -> 10..35
 */
export function decodeUgcDigit(ch: string): number {
  if (!ch) return 0;
  const code = ch.charCodeAt(0);
  if (code >= 0xe000 && code <= 0xf8ff) {
    return code - 0xe000;
  }
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 90) return code - 55;
  if (code >= 97 && code <= 122) return code - 87;
  return 0;
}

/**
 * Decodes a UMIGURI numeric field (either decimal number string or single PrivateDigit / base-36 char).
 */
function parseUgcNumber(token: string, fallback = 0): number {
  if (!token) return fallback;
  const trimmed = token.trim();
  if (trimmed.length === 1) {
    const code = trimmed.charCodeAt(0);
    if (code >= 0xe000 && code <= 0xf8ff) return code - 0xe000;
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      return decodeUgcDigit(trimmed);
    }
  }
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? n : fallback;
}

function parseUgcExDir(tok?: string): ExTapDirection {
  if (!tok) return 'UP';
  const u = tok.trim().toUpperCase();
  switch (u) {
    case 'U':
    case 'UP':
      return 'UP';
    case 'D':
    case 'DW':
    case 'DOWN':
      return 'DW';
    case 'C':
    case 'CE':
    case 'CENTER':
      return 'CE';
    case 'B':
    case 'BS':
      return 'BS';
    case 'L':
    case 'LS':
      return 'LS';
    case 'R':
    case 'RS':
      return 'RS';
    case 'LC':
      return 'LC';
    case 'RC':
      return 'RC';
    default:
      return 'UP';
  }
}

function parseUgcAirDir(tok?: string): AirDirection {
  if (!tok) return 'AIR';
  const u = tok.trim().toUpperCase();
  switch (u) {
    case 'U':
    case 'UP':
    case 'AIR':
    case '0':
    case '1':
      return 'AIR';
    case 'D':
    case 'DW':
    case 'DOWN':
    case 'ADW':
    case '2':
      return 'ADW';
    case 'UL':
    case 'LU':
    case 'AUL':
    case '3':
      return 'AUL';
    case 'UR':
    case 'RU':
    case 'AUR':
    case '4':
      return 'AUR';
    case 'DL':
    case 'LD':
    case 'ADL':
    case '5':
      return 'ADL';
    case 'DR':
    case 'RD':
    case 'ADR':
    case '6':
      return 'ADR';
    default:
      return 'AIR';
  }
}

/**
 * Complete UMIGURI `.ugc` v8 chart parser.
 * Supports PrivateDigit PUA (`0xE000..0xF8FF`), `@TICKS`, `@BPM`, `@BEAT`, `@SPDMOD`,
 * `@TIL`/`@USETIL`, note commands `t/x/f/d/h/s/a/H/S/C/T/c`, parent attachment,
 * and exact arcade ProgJudge.
 */
export function parseUgc(text: string, options?: UgcParseOptions): ChartData {
  const lines = text.split(/\r?\n/);

  const header: ChartHeader = {
    format: 'ugc',
    version: '8',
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
  let activeTimelineId = 0;

  const beatMap = new Map<number, { num: number; denom: number }>();
  const rawBpmSpecs: Array<{ pos: string; bpm: number }> = [];
  const rawTilSpecs: Array<{ id: number; pos: string; speed: number }> = [];
  const rawSpdModSpecs: Array<{ pos: string; rate: number }> = [];

  interface RawNoteLine {
    cmd: string;
    body: string;
    timelineId: number;
  }
  const rawNotes: RawNoteLine[] = [];

  // =========================================================================
  // Pass 1: Directives & raw note lines
  // =========================================================================
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('//')) continue;

    if (raw.startsWith('@')) {
      const sp = raw.search(/[\s\t]/);
      const cmd = (sp > 0 ? raw.slice(1, sp) : raw.slice(1)).toUpperCase();
      const arg = sp > 0 ? raw.slice(sp + 1).trim() : '';

      switch (cmd) {
        case 'VER':
          header.version = arg;
          break;
        case 'TITLE':
          header.title = arg;
          break;
        case 'ARTIST':
          header.artist = arg;
          break;
        case 'DESIGN':
        case 'DESIGNER':
          header.creator = arg;
          break;
        case 'BGM':
          header.waveFile = arg;
          break;
        case 'JACKET':
          header.jacketFile = arg;
          break;
        case 'OFFSET': {
          const sec = parseFloat(arg);
          if (Number.isFinite(sec)) header.waveOffsetMs = sec * 1000;
          break;
        }
        case 'DIFF': {
          if (options?.difficulty === undefined) {
            const d = parseInt(arg, 10);
            if (Number.isFinite(d)) header.difficulty = d;
          }
          break;
        }
        case 'CONST':
        case 'LEVEL': {
          const lv = parseFloat(arg);
          if (Number.isFinite(lv)) header.level = lv;
          break;
        }
        case 'TICKS': {
          const tpb = parseInt(arg, 10);
          if (Number.isFinite(tpb) && tpb > 0) ticksPerBeat = tpb;
          break;
        }
        case 'USETIL':
        case 'MAINTIL': {
          const id = parseInt(arg, 10);
          if (Number.isFinite(id)) activeTimelineId = id;
          break;
        }
        case 'BEAT': {
          // Format: measure:num/denom or measure,num,denom
          const m = /^(\d+)[\s:,]+(\d+)\s*[\/,]\s*(\d+)/.exec(arg);
          if (m) {
            const bar = parseInt(m[1], 10);
            const num = parseInt(m[2], 10) || 4;
            const denom = parseInt(m[3], 10) || 4;
            beatMap.set(bar, { num, denom });
          }
          break;
        }
        case 'BPM': {
          // Format: bar'tick:bpm or bar'tick,bpm or tick,bpm
          const m = /^([^:,\s]+)[:,\s]+(-?\d+(?:\.\d+)?)/.exec(arg);
          if (m) {
            const bpm = parseFloat(m[2]);
            if (Number.isFinite(bpm) && bpm > 0) {
              rawBpmSpecs.push({ pos: m[1], bpm });
            }
          }
          break;
        }
        case 'SPDMOD': {
          const m = /^([^:,\s]+)[:,\s]+(-?\d+(?:\.\d+)?)/.exec(arg);
          if (m) {
            const rate = parseFloat(m[2]);
            if (Number.isFinite(rate)) {
              rawSpdModSpecs.push({ pos: m[1], rate });
            }
          }
          break;
        }
        case 'TIL': {
          // Format: id:bar'tick:speed,... or id bar'tick:speed
          const colon = arg.indexOf(':');
          if (colon > 0) {
            const id = parseInt(arg.slice(0, colon), 10) || 0;
            const rest = arg.slice(colon + 1);
            for (const entry of rest.split(',')) {
              const em = /^([^:\s]+):(-?\d+(?:\.\d+)?)/.exec(entry.trim());
              if (em) {
                const spd = parseFloat(em[2]);
                if (Number.isFinite(spd)) {
                  rawTilSpecs.push({ id, pos: em[1], speed: spd });
                }
              }
            }
          }
          break;
        }
      }
      continue;
    }

    // Note commands: `#t ...` or `t ...`
    const line = raw.startsWith('#') ? raw.slice(1) : raw;
    if (!line) continue;
    const cmd = line[0];
    if ('txfdhsaHSCTc'.includes(cmd)) {
      rawNotes.push({
        cmd,
        body: line.slice(1).trim(),
        timelineId: activeTimelineId,
      });
    }
  }

  // =========================================================================
  // Pass 2: Build measure start ticks from @BEAT
  // =========================================================================
  let maxBar = 256;
  for (const bar of beatMap.keys()) {
    if (bar + 16 > maxBar) maxBar = bar + 16;
  }

  // Scan raw positions for max bar number
  const barTickRe = /(\d+)'(\d+)/g;
  const scanBars = (s: string): void => {
    barTickRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = barTickRe.exec(s)) !== null) {
      const b = parseInt(m[1], 10);
      if (b + 16 > maxBar) maxBar = b + 16;
    }
  };
  for (const b of rawBpmSpecs) scanBars(b.pos);
  for (const n of rawNotes) scanBars(n.body);

  const measureStartRes = new Int32Array(maxBar + 4);
  const meters: MeterChange[] = [];
  let curNum = 4;
  let curDenom = 4;
  let accRes = 0;

  for (let b = 0; b <= maxBar + 2; b++) {
    measureStartRes[b] = accRes;
    const change = beatMap.get(b);
    if (change) {
      curNum = change.num;
      curDenom = change.denom;
      const nt = setTime(0, accRes, CHART_RESOLUTION);
      meters.push({
        bar: nt.bar,
        tick: nt.tick,
        denom: curDenom,
        num: curNum,
        barTicks: Math.max(1, Math.round((CHART_RESOLUTION * curNum) / curDenom)),
      });
    }
    accRes += Math.max(1, Math.round((CHART_RESOLUTION * curNum) / curDenom));
  }

  const parsePosToRes = (pos: string): number => {
    const trimmed = pos.trim();
    const apostrophe = trimmed.indexOf("'");
    if (apostrophe >= 0) {
      const bar = parseInt(trimmed.slice(0, apostrophe), 10) || 0;
      const tick = parseInt(trimmed.slice(apostrophe + 1), 10) || 0;
      const base = bar >= 0 && bar < measureStartRes.length ? measureStartRes[bar] : bar * CHART_RESOLUTION;
      return base + Math.round((tick * 96) / ticksPerBeat);
    }
    const rawTick = parseInt(trimmed, 10) || 0;
    return Math.round((rawTick * 96) / ticksPerBeat);
  };

  // =========================================================================
  // Pass 3: BPM & Soflan timelines
  // =========================================================================
  const rawBpms: RawBpmEvent[] = [];
  for (let i = 0; i < rawBpmSpecs.length; i++) {
    const rt = parsePosToRes(rawBpmSpecs[i].pos);
    const nt = setTime(0, rt, CHART_RESOLUTION);
    rawBpms.push({ bar: nt.bar, tick: nt.tick, bpm: rawBpmSpecs[i].bpm });
  }
  const baseBpm = rawBpms.length > 0 ? rawBpms[0].bpm : 120.0;
  header.bpmDef = [baseBpm, baseBpm, baseBpm, baseBpm];
  const bpmTable = buildBpmTable(rawBpms, baseBpm, CHART_RESOLUTION, false);

  const soflanIntervals: SoflanInterval[] = [];
  const tlGroups = new Map<number, Array<{ resTick: number; speed: number }>>();
  for (let i = 0; i < rawTilSpecs.length; i++) {
    const sp = rawTilSpecs[i];
    let arr = tlGroups.get(sp.id);
    if (!arr) {
      arr = [];
      tlGroups.set(sp.id, arr);
    }
    arr.push({ resTick: parsePosToRes(sp.pos), speed: sp.speed });
  }
  for (let i = 0; i < rawSpdModSpecs.length; i++) {
    let arr = tlGroups.get(0);
    if (!arr) {
      arr = [];
      tlGroups.set(0, arr);
    }
    arr.push({ resTick: parsePosToRes(rawSpdModSpecs[i].pos), speed: rawSpdModSpecs[i].rate });
  }

  const endChartRes = (maxBar + 2) * CHART_RESOLUTION;
  for (const [tlId, pts] of tlGroups.entries()) {
    pts.sort((a, b) => a.resTick - b.resTick);
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i];
      const endRes = i + 1 < pts.length ? pts[i + 1].resTick : endChartRes;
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

  // =========================================================================
  // Pass 4: Parse Notes (t, x, f, d, h, s, a, H, S, C, T, c)
  // =========================================================================
  const notes: NoteData[] = [];
  const clicks: number[] = [];
  let nextNoteId = 0;

  interface PendingAir {
    resTick: number;
    lane: number;
    width: number;
    dir: AirDirection;
    timelineId: number;
  }
  interface PendingAirHold {
    startRes: number;
    endRes: number;
    lane: number;
    width: number;
    endAction: boolean;
    nodes: AirHoldNode[];
    timelineId: number;
  }
  interface PendingAirSlide {
    nodes: AirSlideNode[];
    color: string;
    timelineId: number;
  }
  interface PendingAirAction {
    resTick: number;
    lane: number;
    width: number;
    timelineId: number;
  }

  const pendingAirs: PendingAir[] = [];
  const pendingAirHolds: PendingAirHold[] = [];
  const pendingAirSlides: PendingAirSlide[] = [];
  const pendingAirActions: PendingAirAction[] = [];

  /**
   * Parses compact UGC lane+width token (e.g. "04" or PUA+digit) or separate lane, width tokens.
   */
  const parseLaneWidth = (tokens: string[], startIdx: number): { lane: number; width: number; nextIdx: number } => {
    const t0 = tokens[startIdx] ?? '0';
    if (tokens.length > startIdx + 1 && !tokens[startIdx + 1].includes("'")) {
      // Check if t0 is compact 2-char lane+width (no numeric multi-digit) vs separate
      if (t0.length === 2 && !/^\d{2}$/.test(t0)) {
        return {
          lane: decodeUgcDigit(t0[0]),
          width: Math.max(1, decodeUgcDigit(t0[1])),
          nextIdx: startIdx + 1,
        };
      }
      // If next token is a number/digit and not a direction string
      const nextTok = tokens[startIdx + 1];
      if (/^-?\d+$/.test(nextTok) || (nextTok.length === 1 && nextTok.charCodeAt(0) >= 0xe000)) {
        return {
          lane: parseUgcNumber(t0, 0),
          width: Math.max(1, parseUgcNumber(nextTok, 1)),
          nextIdx: startIdx + 2,
        };
      }
    }
    if (t0.length === 2) {
      return {
        lane: decodeUgcDigit(t0[0]),
        width: Math.max(1, decodeUgcDigit(t0[1])),
        nextIdx: startIdx + 1,
      };
    }
    return {
      lane: parseUgcNumber(t0, 0),
      width: Math.max(1, parseUgcNumber(tokens[startIdx + 1] ?? '1', 1)),
      nextIdx: startIdx + 2,
    };
  };

  for (let i = 0; i < rawNotes.length; i++) {
    const { cmd, body, timelineId } = rawNotes[i];
    // Split on colon/comma/whitespace cleanly
    const tokens = body.split(/[\s,:]+/).filter(Boolean);
    if (tokens.length === 0) continue;

    if (cmd === 'c') {
      const rt = parsePosToRes(tokens[0]);
      clicks.push(resTickToMsec(bpmTable, rt, CHART_RESOLUTION));
      continue;
    }

    // Single-point ground notes: t (Tap), x (ExTap), f (Flick), d (Mine/Damage)
    if (cmd === 't' || cmd === 'x' || cmd === 'f' || cmd === 'd') {
      const rt = parsePosToRes(tokens[0]);
      const { lane, width, nextIdx } = parseLaneWidth(tokens, 1);
      const nt = setTime(0, rt, CHART_RESOLUTION);
      const msec = resTickToMsec(bpmTable, rt, CHART_RESOLUTION);
      const extra = tokens[nextIdx];

      if (cmd === 't') {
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
          timelineId,
          endTimelineId: timelineId,
          airType: 0,
        });
      } else if (cmd === 'x') {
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
          exDirection: parseUgcExDir(extra),
          timelineId,
          endTimelineId: timelineId,
          airType: 0,
        });
      } else if (cmd === 'f') {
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
          flickDirection: extra?.toUpperCase() === 'R' ? 'R' : 'L',
          timelineId,
          endTimelineId: timelineId,
          airType: 0,
        });
      } else {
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
          timelineId,
          endTimelineId: timelineId,
          airType: 0,
        });
      }
      continue;
    }

    // Hold: h <startPos> <lane> <width> <endPos|length> [exDir]
    if (cmd === 'h') {
      const startRes = parsePosToRes(tokens[0]);
      const { lane, width, nextIdx } = parseLaneWidth(tokens, 1);
      const endTok = tokens[nextIdx] ?? '0';
      const endRes = endTok.includes("'")
        ? parsePosToRes(endTok)
        : startRes + Math.round((parseInt(endTok, 10) * 96) / ticksPerBeat);
      const st = setTime(0, startRes, CHART_RESOLUTION);
      const et = setTime(0, Math.max(startRes, endRes), CHART_RESOLUTION);
      notes.push({
        id: nextNoteId++,
        tag: 'HLD',
        kind: 'HOLD',
        noteType: 1,
        bar: st.bar,
        tick: st.tick,
        resTick: startRes,
        msec: resTickToMsec(bpmTable, startRes, CHART_RESOLUTION),
        endBar: et.bar,
        endTick: et.tick,
        endResTick: et.resTick,
        endMsec: resTickToMsec(bpmTable, et.resTick, CHART_RESOLUTION),
        lane,
        width,
        endLane: lane,
        endWidth: width,
        isEx: false,
        timelineId,
        endTimelineId: timelineId,
        airType: 0,
      });
      continue;
    }

    // Slide: s <pos1>:<lane1>:<w1> [R|C] <pos2>:<lane2>:<w2> ... (or semicolon/pipe separated nodes)
    if (cmd === 's') {
      const segTexts = body.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      const slideNodes: SlideNode[] = [];

      if (segTexts.length >= 2) {
        for (let k = 0; k < segTexts.length; k++) {
          const stoks = segTexts[k].split(/[\s,:]+/).filter(Boolean);
          const rt = parsePosToRes(stoks[0]);
          const { lane, width, nextIdx } = parseLaneWidth(stoks, 1);
          const flag = stoks[nextIdx]?.toUpperCase();
          const nt = setTime(0, rt, CHART_RESOLUTION);
          slideNodes.push({
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec: resTickToMsec(bpmTable, rt, CHART_RESOLUTION),
            lane,
            width,
            isRelay: k === 0 || k === segTexts.length - 1 || flag !== 'C',
            timelineId,
          });
        }
      } else {
        // Simple 2-point slide: startPos lane width endPos endLane endWidth
        const startRes = parsePosToRes(tokens[0]);
        const p1 = parseLaneWidth(tokens, 1);
        const endTok = tokens[p1.nextIdx] ?? '0';
        const endRes = endTok.includes("'")
          ? parsePosToRes(endTok)
          : startRes + Math.round((parseInt(endTok, 10) * 96) / ticksPerBeat);
        const p2 = parseLaneWidth(tokens, p1.nextIdx + 1);
        const st = setTime(0, startRes, CHART_RESOLUTION);
        const et = setTime(0, Math.max(startRes, endRes), CHART_RESOLUTION);
        slideNodes.push(
          {
            bar: st.bar,
            tick: st.tick,
            resTick: startRes,
            msec: resTickToMsec(bpmTable, startRes, CHART_RESOLUTION),
            lane: p1.lane,
            width: p1.width,
            isRelay: true,
            timelineId,
          },
          {
            bar: et.bar,
            tick: et.tick,
            resTick: et.resTick,
            msec: resTickToMsec(bpmTable, et.resTick, CHART_RESOLUTION),
            lane: p2.lane,
            width: p2.width,
            isRelay: true,
            timelineId,
          },
        );
      }

      if (slideNodes.length >= 2) {
        const first = slideNodes[0];
        const last = slideNodes[slideNodes.length - 1];
        notes.push({
          id: nextNoteId++,
          tag: 'SLD',
          kind: 'SLIDE',
          noteType: 2,
          bar: first.bar,
          tick: first.tick,
          resTick: first.resTick,
          msec: first.msec,
          endBar: last.bar,
          endTick: last.tick,
          endResTick: last.resTick,
          endMsec: last.msec,
          lane: first.lane,
          width: first.width,
          endLane: last.lane,
          endWidth: last.width,
          isEx: false,
          slideMode: 0,
          slideNodes,
          timelineId,
          endTimelineId: timelineId,
          airType: 0,
        });
      }
      continue;
    }

    // Air: a <pos> <lane> <width> [dir]
    if (cmd === 'a') {
      const rt = parsePosToRes(tokens[0]);
      const { lane, width, nextIdx } = parseLaneWidth(tokens, 1);
      pendingAirs.push({
        resTick: rt,
        lane,
        width,
        dir: parseUgcAirDir(tokens[nextIdx]),
        timelineId,
      });
      continue;
    }

    // AirHold: H <startPos> <lane> <width> <endPos|length> [endAction]
    if (cmd === 'H') {
      const startRes = parsePosToRes(tokens[0]);
      const { lane, width, nextIdx } = parseLaneWidth(tokens, 1);
      const endTok = tokens[nextIdx] ?? '0';
      const endRes = endTok.includes("'")
        ? parsePosToRes(endTok)
        : startRes + Math.round((parseInt(endTok, 10) * 96) / ticksPerBeat);
      const actTok = tokens[nextIdx + 1]?.toUpperCase();
      pendingAirHolds.push({
        startRes,
        endRes: Math.max(startRes, endRes),
        lane,
        width,
        endAction: actTok !== '0' && actTok !== 'N' && actTok !== 'AHX',
        nodes: [],
        timelineId,
      });
      continue;
    }

    // AirAction tap-on-air: T <pos> <lane> <width>
    if (cmd === 'T') {
      const rt = parsePosToRes(tokens[0]);
      const { lane, width } = parseLaneWidth(tokens, 1);
      pendingAirActions.push({ resTick: rt, lane, width, timelineId });
      continue;
    }

    // AirSlide: S <pos1> <lane1> <w1> <h1> ; <pos2> <lane2> <w2> <h2> ...
    if (cmd === 'S') {
      const segTexts = body.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      const asNodes: AirSlideNode[] = [];
      if (segTexts.length >= 2) {
        for (let k = 0; k < segTexts.length; k++) {
          const stoks = segTexts[k].split(/[\s,:]+/).filter(Boolean);
          const rt = parsePosToRes(stoks[0]);
          const { lane, width, nextIdx } = parseLaneWidth(stoks, 1);
          const h = parseFloat(stoks[nextIdx] ?? '5') || 5.0;
          const flag = stoks[nextIdx + 1]?.toUpperCase();
          const nt = setTime(0, rt, CHART_RESOLUTION);
          asNodes.push({
            bar: nt.bar,
            tick: nt.tick,
            resTick: rt,
            msec: resTickToMsec(bpmTable, rt, CHART_RESOLUTION),
            lane,
            width,
            height: f32(h),
            height10: quantizeHeight10(h),
            isRelay: k === 0 || (flag !== 'C' && flag !== 'ASC'),
            timelineId,
          });
        }
      } else if (tokens.length >= 6) {
        const startRes = parsePosToRes(tokens[0]);
        const p1 = parseLaneWidth(tokens, 1);
        const h1 = parseFloat(tokens[p1.nextIdx] ?? '5') || 5.0;
        const endTok = tokens[p1.nextIdx + 1] ?? '0';
        const endRes = endTok.includes("'")
          ? parsePosToRes(endTok)
          : startRes + Math.round((parseInt(endTok, 10) * 96) / ticksPerBeat);
        const p2 = parseLaneWidth(tokens, p1.nextIdx + 2);
        const h2 = parseFloat(tokens[p2.nextIdx] ?? String(h1)) || h1;
        const st = setTime(0, startRes, CHART_RESOLUTION);
        const et = setTime(0, Math.max(startRes, endRes), CHART_RESOLUTION);
        asNodes.push(
          {
            bar: st.bar,
            tick: st.tick,
            resTick: startRes,
            msec: resTickToMsec(bpmTable, startRes, CHART_RESOLUTION),
            lane: p1.lane,
            width: p1.width,
            height: f32(h1),
            height10: quantizeHeight10(h1),
            isRelay: true,
            timelineId,
          },
          {
            bar: et.bar,
            tick: et.tick,
            resTick: et.resTick,
            msec: resTickToMsec(bpmTable, et.resTick, CHART_RESOLUTION),
            lane: p2.lane,
            width: p2.width,
            height: f32(h2),
            height10: quantizeHeight10(h2),
            isRelay: true,
            timelineId,
          },
        );
      }
      if (asNodes.length >= 2) {
        pendingAirSlides.push({ nodes: asNodes, color: 'DEF', timelineId });
      }
      continue;
    }

    // AirCrush: C <startPos> <lane> <width> <density> <h1> <endPos|len> <endLane> <endWidth> <h2> [color]
    if (cmd === 'C') {
      const startRes = parsePosToRes(tokens[0]);
      const p1 = parseLaneWidth(tokens, 1);
      const densityRaw = parseInt(tokens[p1.nextIdx] ?? '0', 10) || 0;
      const density = densityRaw > 0 ? Math.max(1, Math.round((densityRaw * 96) / ticksPerBeat)) : 0;
      const h1 = parseFloat(tokens[p1.nextIdx + 1] ?? '5') || 5.0;
      const endTok = tokens[p1.nextIdx + 2] ?? '0';
      const endRes = endTok.includes("'")
        ? parsePosToRes(endTok)
        : startRes + Math.round((parseInt(endTok, 10) * 96) / ticksPerBeat);
      const p2 = parseLaneWidth(tokens, p1.nextIdx + 3);
      const h2 = parseFloat(tokens[p2.nextIdx] ?? String(h1)) || h1;
      const color = (tokens[p2.nextIdx + 1] ?? 'DEF').toUpperCase();

      const st = setTime(0, startRes, CHART_RESOLUTION);
      const et = setTime(0, Math.max(startRes, endRes), CHART_RESOLUTION);
      const startMs = resTickToMsec(bpmTable, startRes, CHART_RESOLUTION);
      const endMs = resTickToMsec(bpmTable, et.resTick, CHART_RESOLUTION);
      const acNodes: AirCrushNode[] = [
        {
          bar: st.bar,
          tick: st.tick,
          resTick: startRes,
          msec: startMs,
          lane: p1.lane,
          width: p1.width,
          height: f32(h1),
          height10: quantizeHeight10(h1),
          timelineId,
        },
        {
          bar: et.bar,
          tick: et.tick,
          resTick: et.resTick,
          msec: endMs,
          lane: p2.lane,
          width: p2.width,
          height: f32(h2),
          height10: quantizeHeight10(h2),
          timelineId,
        },
      ];
      const acTicks: number[] = [];
      addAirCrushSegment(acTicks, startRes, et.resTick, density);
      notes.push({
        id: nextNoteId++,
        tag: 'ALD',
        kind: 'AIR_CRUSH',
        noteType: 9,
        bar: st.bar,
        tick: st.tick,
        resTick: startRes,
        msec: startMs,
        endBar: et.bar,
        endTick: et.tick,
        endResTick: et.resTick,
        endMsec: endMs,
        lane: p1.lane,
        width: p1.width,
        endLane: p2.lane,
        endWidth: p2.width,
        isEx: false,
        timelineId,
        endTimelineId: timelineId,
        airType: 0,
        airCrushDensity: density,
        airCrushColor: color,
        airCrushNodes: acNodes,
        airCrushTicks: acTicks,
      });
      continue;
    }
  }

  // Attach AirActions ('T') onto matching PendingAirHolds
  for (let i = 0; i < pendingAirActions.length; i++) {
    const act = pendingAirActions[i];
    for (let j = 0; j < pendingAirHolds.length; j++) {
      const ah = pendingAirHolds[j];
      if (
        act.lane === ah.lane &&
        act.width === ah.width &&
        act.resTick > ah.startRes &&
        act.resTick < ah.endRes
      ) {
        const nt = setTime(0, act.resTick, CHART_RESOLUTION);
        ah.nodes.push({
          bar: nt.bar,
          tick: nt.tick,
          resTick: act.resTick,
          msec: resTickToMsec(bpmTable, act.resTick, CHART_RESOLUTION),
          hasAction: true,
          timelineId: act.timelineId,
        });
        break;
      }
    }
  }

  const findOrAttachParent = (resTick: number, lane: number, width: number): NoteData | undefined => {
    for (let k = 0; k < notes.length; k++) {
      const cand = notes[k];
      if (cand.noteType === 9 || cand.airType !== 0) continue;
      if (cand.endResTick === resTick && cand.endLane === lane && cand.endWidth === width) {
        return cand;
      }
    }
    return undefined;
  };

  // Attach AirHolds
  for (let i = 0; i < pendingAirHolds.length; i++) {
    const ah = pendingAirHolds[i];
    const parent = findOrAttachParent(ah.startRes, ah.lane, ah.width);
    if (!parent) continue;
    ah.nodes.sort((a, b) => a.resTick - b.resTick);
    const et = setTime(0, ah.endRes, CHART_RESOLUTION);
    parent.airType = 5;
    parent.airColor = 'DEF';
    parent.airEndBar = et.bar;
    parent.airEndTick = et.tick;
    parent.airEndResTick = ah.endRes;
    parent.airEndMsec = resTickToMsec(bpmTable, ah.endRes, CHART_RESOLUTION);
    parent.airEndAction = ah.endAction;
    parent.airHoldNodes = ah.nodes;
  }

  // Attach AirSlides
  for (let i = 0; i < pendingAirSlides.length; i++) {
    const as = pendingAirSlides[i];
    const head = as.nodes[0];
    const last = as.nodes[as.nodes.length - 1];
    const parent = findOrAttachParent(head.resTick, head.lane, head.width);
    if (!parent) continue;
    parent.airType = 8;
    parent.airColor = as.color;
    parent.airEndBar = last.bar;
    parent.airEndTick = last.tick;
    parent.airEndResTick = last.resTick;
    parent.airEndMsec = last.msec;
    parent.airSlideNodes = as.nodes;
  }

  // Attach Airs
  for (let i = 0; i < pendingAirs.length; i++) {
    const a = pendingAirs[i];
    const parent = findOrAttachParent(a.resTick, a.lane, a.width);
    if (!parent) continue;
    parent.airType = 3;
    parent.airDirection = a.dir;
    parent.airColor = 'DEF';
  }

  const chart = finalizeParsedChart(header, bpmTable, meters, soflanIntervals, notes, measureStartRes, maxBar);
  chart.clicks = clicks;
  return chart;
}
