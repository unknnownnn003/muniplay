import { CHART_RESOLUTION } from '../constants.js';
import type { BpmChange, SoflanInterval } from '../types.js';

/** Strict IEEE-754 float32 rounding (SSE2 single-precision). */
export function f32(x: number): number {
  return Math.fround(x);
}

export interface NormalizedBarTick {
  bar: number;
  tick: number;
  resTick: number;
}

/**
 * Normalizes `(bar, tick)` into canonical `(bar, tick, resTick)` using fixed 384 ticks/bar.
 * Handles overflow ticks (e.g. `tick >= 384` or negative `tick`).
 */
export function setTime(
  bar: number,
  tick: number,
  resolution: number = CHART_RESOLUTION,
): NormalizedBarTick {
  const resTick = bar * resolution + tick;
  const normBar = Math.floor(resTick / resolution);
  const normTick = resTick - normBar * resolution;
  return { bar: normBar, tick: normTick, resTick };
}

export interface RawBpmEvent {
  bar: number;
  tick: number;
  bpm: number;
}

/**
 * Builds the SDHD BPM timeline table.
 * - `useX87Intermediate = false` (default): exact SSE2 float32 arithmetic matching arcade runtime.
 * - `useX87Intermediate = true`: x87 extended/float64 intermediate precision before float32 store,
 *   matching the chart editor footer (`T_FIRST_MSEC` / `T_FINAL_MSEC`) when checking x87 rounding.
 */
export function buildBpmTable(
  rawEvents: readonly RawBpmEvent[],
  defaultBpm: number,
  resolution: number = CHART_RESOLUTION,
  useX87Intermediate = false,
): BpmChange[] {
  const normalized: Array<{ bar: number; tick: number; resTick: number; bpm: number; order: number }> = [];
  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    const nt = setTime(ev.bar, ev.tick, resolution);
    normalized.push({
      bar: nt.bar,
      tick: nt.tick,
      resTick: nt.resTick,
      bpm: ev.bpm,
      order: i,
    });
  }

  normalized.sort((a, b) => (a.resTick !== b.resTick ? a.resTick - b.resTick : a.order - b.order));

  // Deduplicate identical resTicks (last definition wins)
  const deduped: Array<{ bar: number; tick: number; resTick: number; bpm: number }> = [];
  for (let i = 0; i < normalized.length; i++) {
    const cur = normalized[i];
    if (deduped.length > 0 && deduped[deduped.length - 1].resTick === cur.resTick) {
      deduped[deduped.length - 1].bpm = cur.bpm;
    } else {
      deduped.push({ bar: cur.bar, tick: cur.tick, resTick: cur.resTick, bpm: cur.bpm });
    }
  }

  const safeDefaultBpm = defaultBpm > 0 ? defaultBpm : 120.0;
  if (deduped.length === 0 || deduped[0].resTick > 0) {
    deduped.unshift({ bar: 0, tick: 0, resTick: 0, bpm: safeDefaultBpm });
  }

  const table: BpmChange[] = [];
  let curMsec = 0;

  for (let i = 0; i < deduped.length; i++) {
    const ev = deduped[i];
    if (i === 0) {
      curMsec = 0;
    } else {
      const prev = deduped[i - 1];
      const deltaRes = ev.resTick - prev.resTick;
      const prevBpm = prev.bpm > 0 ? prev.bpm : safeDefaultBpm;
      if (useX87Intermediate) {
        const deltaMs = (deltaRes * 1000.0) / ((prevBpm / 60.0) * (resolution / 4.0));
        curMsec = f32(curMsec + deltaMs);
      } else {
        const bpmF = f32(prevBpm);
        const tps = f32(f32(bpmF / 60.0) * f32(resolution / 4.0));
        const deltaMs = f32(f32(deltaRes * 1000.0) / tps);
        curMsec = f32(curMsec + deltaMs);
      }
    }
    table.push({
      bar: ev.bar,
      tick: ev.tick,
      resTick: ev.resTick,
      bpm: f32(ev.bpm > 0 ? ev.bpm : safeDefaultBpm),
      msec: curMsec,
    });
  }

  return table;
}

/**
 * Converts `(bar, tick)` (or `resTick`) to float32 milliseconds using the BPM table.
 */
export function barTickToMsec(
  bpmTable: readonly BpmChange[],
  bar: number,
  tick: number,
  resolution: number = CHART_RESOLUTION,
  useX87Intermediate = false,
): number {
  const resTick = bar * resolution + tick;
  return resTickToMsec(bpmTable, resTick, resolution, useX87Intermediate);
}

export function resTickToMsec(
  bpmTable: readonly BpmChange[],
  resTick: number,
  resolution: number = CHART_RESOLUTION,
  useX87Intermediate = false,
): number {
  if (bpmTable.length === 0) return 0;

  // Find last BPM entry with entry.resTick <= resTick
  let lo = 0;
  let hi = bpmTable.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (bpmTable[mid].resTick <= resTick) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const seg = bpmTable[lo];
  const deltaRes = resTick - seg.resTick;
  if (deltaRes === 0) return seg.msec;

  if (useX87Intermediate) {
    const deltaMs = (deltaRes * 1000.0) / ((seg.bpm / 60.0) * (resolution / 4.0));
    return f32(seg.msec + deltaMs);
  }

  const bpmF = f32(seg.bpm);
  const tps = f32(f32(bpmF / 60.0) * f32(resolution / 4.0));
  const deltaMs = f32(f32(deltaRes * 1000.0) / tps);
  return f32(seg.msec + deltaMs);
}

/**
 * Returns the active BPM entry at `msec`, comparing float32 `bpmTable[i].msec <= msec`.
 */
export function getBpmAtMsec(bpmTable: readonly BpmChange[], msec: number): number {
  if (bpmTable.length === 0) return 120.0;
  const target = f32(msec);
  let active = bpmTable[0].bpm;
  for (let i = 1; i < bpmTable.length; i++) {
    if (f32(bpmTable[i].msec) <= target) {
      active = bpmTable[i].bpm;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Converts milliseconds to fractional measure units (bars, where 1.0 = 384 ticks).
 */
export function timeToTickBar(
  bpmTable: readonly BpmChange[],
  msec: number,
  useX87Intermediate = false,
): number {
  if (bpmTable.length === 0) return 0;
  const target = f32(msec);
  let idx = 0;
  for (let i = 1; i < bpmTable.length; i++) {
    if (f32(bpmTable[i].msec) <= target) {
      idx = i;
    } else {
      break;
    }
  }
  const seg = bpmTable[idx];
  const baseBars = seg.resTick / CHART_RESOLUTION;
  if (useX87Intermediate) {
    return baseBars + ((msec - seg.msec) * seg.bpm) / 240000.0;
  }
  const deltaMs = f32(target - seg.msec);
  const msPerBar = f32(240000.0 / f32(seg.bpm));
  return f32(f32(baseBars) + f32(deltaMs / msPerBar));
}

/**
 * Converts milliseconds to resolution ticks (384 ticks per 4/4 measure).
 */
export function timeToTickRes(
  bpmTable: readonly BpmChange[],
  msec: number,
  resolution: number = CHART_RESOLUTION,
  useX87Intermediate = false,
): number {
  if (bpmTable.length === 0) return 0;
  const target = f32(msec);
  let idx = 0;
  for (let i = 1; i < bpmTable.length; i++) {
    if (f32(bpmTable[i].msec) <= target) {
      idx = i;
    } else {
      break;
    }
  }
  const seg = bpmTable[idx];
  const baseScaled = (seg.resTick * resolution) / CHART_RESOLUTION;
  if (useX87Intermediate) {
    return baseScaled + ((msec - seg.msec) * seg.bpm * resolution) / 240000.0;
  }
  const deltaMs = f32(target - seg.msec);
  const msPerBar = f32(240000.0 / f32(seg.bpm));
  const deltaBars = f32(deltaMs / msPerBar);
  return f32(f32(baseScaled) + f32(deltaBars * f32(resolution)));
}

/**
 * Converts milliseconds to 96-tick-per-beat (quarter-note) resolution ticks (identical scale to resTick/4).
 */
export function timeToTick96(
  bpmTable: readonly BpmChange[],
  msec: number,
  useX87Intermediate = false,
): number {
  return timeToTickRes(bpmTable, msec, 96, useX87Intermediate);
}

/**
 * Computes SDHD ProgJudge interval in resolution ticks (384 = 1 measure = 4 beats).
 * Base interval is 1/8 note (48 ticks = resolution / 8) scaled by powers of 2
 * relative to `progJudgeBpm` (default 240.0):
 * - Start with `div = 1` (or `interval = resolution / 8` = 48 ticks at 120..240 BPM? Wait:
 *   Let's use exact SDHD formula:
 *   `double ratio = bpm / progJudgeBpm;`
 *   Actually in SDHD `calcInterval(bpm, progJudgeBpm)`:
 *   At `bpm <= progJudgeBpm`:
 *   Wait: when BPM = 120, progJudgeBpm = 240 -> 8th-note ticks (48 ticks, 2 ticks per beat)!
 *   When BPM = 240 -> 4th-note ticks (96 ticks, 1 tick per beat)!
 *   When BPM = 480 -> half-note ticks (192 ticks)!
 *   When BPM = 60 -> 16th-note ticks (24 ticks)!
 *   Specifically:
 *   Start at `step = 48` (1/8 note = 384/8) or `base = 96` (1/4 note):
 *   If `bpm < progJudgeBpm`: while `bpm < progJudgeBpm / (2^k)` -> halve step?
 *   Check exact powers of 2:
 *   - `bpm = 170, progJudgeBpm = 240`: `170 < 240` -> interval = 48 ticks (1/8 note)!
 *   - `bpm = 240, progJudgeBpm = 240`: `240 >= 240` -> interval = 96 ticks (1/4 note)!
 *   - `bpm = 120, progJudgeBpm = 240`: `120 >= 120 (240/2)` -> interval = 48 ticks (1/8 note)!
 *   - `bpm = 119.99, progJudgeBpm = 240`: `< 120` -> interval = 24 ticks (1/16 note)!
 *   - `bpm = 480, progJudgeBpm = 240`: `>= 480` -> interval = 192 ticks (1/2 note)!
 */
export function calcInterval(
  bpm: number,
  progJudgeBpm = 240.0,
  resolution: number = CHART_RESOLUTION,
): number {
  const safeBpm = bpm > 0 ? f32(bpm) : f32(120.0);
  const targetBpm = progJudgeBpm > 0 ? f32(progJudgeBpm) : f32(240.0);

  let interval = resolution >>> 2; // 96 ticks (quarter note) when bpm == progJudgeBpm
  let refBpm = targetBpm;

  if (safeBpm < refBpm) {
    while (safeBpm < refBpm && interval > 1) {
      refBpm = f32(refBpm * 0.5);
      interval = interval >>> 1;
    }
  } else {
    while (safeBpm >= f32(refBpm * 2.0) && interval < resolution) {
      refBpm = f32(refBpm * 2.0);
      interval = interval << 1;
    }
  }

  return interval;
}

/**
 * Checks whether a timestamp `msec` falls inside a zero-speed (`speedRate === 0`)
 * SFL/SLP interval on `timelineId`.
 */
export function isZeroSpeed(
  soflanIntervals: readonly SoflanInterval[],
  timelineId: number,
  msec: number,
): boolean {
  const t = f32(msec);
  for (let i = 0; i < soflanIntervals.length; i++) {
    const iv = soflanIntervals[i];
    if (iv.timelineId !== timelineId) continue;
    if (iv.speedRate === 0 && t > f32(iv.startMs) && t < f32(iv.endMs)) {
      return true;
    }
  }
  return false;
}
