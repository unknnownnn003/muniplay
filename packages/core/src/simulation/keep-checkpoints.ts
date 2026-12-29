import { calcInterval, getBpmAtMsec, resTickToMsec } from '../parsers/c2s-time.js';
import type { ChartData, NoteData } from '../types.js';
import { judgeTargetFrame } from './arbiter.js';

export function isAirHoldNote(note: NoteData): boolean {
  return note.airType === 5 || note.airType === 8;
}

function disabledTimes(chart: ChartData, note: NoteData, air: boolean): number[] | undefined {
  if (!isAirHoldNote(note) || note.airEndResTick === undefined) return air ? undefined : note.disabledKeepMsec;
  const times = note.disabledKeepMsec?.filter(ms => air === (ms > note.endMsec)) ?? [];
  if (!air) return times.length ? times : undefined;

  const res = chart.header.resolution;
  let start = note.endResTick;
  const span = (end: number) => {
    const bpm = getBpmAtMsec(chart.bpmTable, resTickToMsec(chart.bpmTable, start, res));
    const first = start + calcInterval(bpm, chart.header.progJudgeBpm, res);
    if (first < end) times.push(resTickToMsec(chart.bpmTable, first, res));
    if (end < note.airEndResTick!) times.push(resTickToMsec(chart.bpmTable, end, res));
    start = end;
  };
  if (note.airType === 5 && note.airHoldNodes) {
    for (const node of note.airHoldNodes) if (node.hasAction) span(node.resTick);
  }
  if (note.airType === 8 && note.airSlideNodes) {
    for (const node of note.airSlideNodes) if (node.isRelay && node.resTick > start) span(node.resTick);
  }
  if (start < note.airEndResTick) span(note.airEndResTick);
  return times.sort((a, b) => a - b);
}

/** Disabled entries share the scored keep list's one-entry-per-sample order. */
export class DisabledKeepCheckpoints {
  private readonly frames: (Float32Array | undefined)[];
  private readonly preceding: (Int32Array | undefined)[];
  private readonly index: Uint32Array;

  constructor(chart: ChartData, air: boolean) {
    const times = chart.notes.map(note => disabledTimes(chart, note, air));
    this.frames = times.map(ms => ms && Float32Array.from(ms, judgeTargetFrame));
    this.preceding = times.map(ms => ms && new Int32Array(ms.length));
    this.index = new Uint32Array(times.length);
    const lastScored = new Int32Array(times.length).fill(-1);
    const ticks = chart.judgeTicks;
    for (let i = 0; i < ticks.length; i++) {
      const { category, noteId, msec } = ticks[i];
      const ms = times[noteId];
      if (!ms) continue;
      const isKeep = air ? category === 'AIR_HOLD_TICK' || category === 'AIR_SLIDE_TICK'
        : category === 'HOLD_TICK' || category === 'SLIDE_TICK';
      if (!isKeep) continue;
      const prior = this.preceding[noteId]!;
      while (ms[this.index[noteId]] <= msec) prior[this.index[noteId]++] = lastScored[noteId];
      lastScored[noteId] = i;
    }
    for (let id = 0; id < times.length; id++) this.preceding[id]?.fill(lastScored[id], this.index[id]);
    this.reset();
  }

  reset(): void {
    this.index.fill(0);
  }

  seek(clock: number, offset: number): void {
    for (let id = 0; id < this.frames.length; id++) {
      const frames = this.frames[id];
      if (!frames) continue;
      while (Math.fround(frames[this.index[id]] + offset) < clock) this.index[id]++;
    }
  }

  take(id: number, clock: number, offset: number, tickState: Uint8Array, resolved: number): boolean {
    const frames = this.frames[id];
    const index = this.index[id];
    if (!frames || index >= frames.length || clock < Math.fround(frames[index] + offset)) return false;
    const preceding = this.preceding[id]![index];
    if (preceding >= 0 && tickState[preceding] !== resolved) return false;
    this.index[id]++;
    return true;
  }
}
