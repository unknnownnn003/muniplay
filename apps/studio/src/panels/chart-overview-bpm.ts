import type { BpmChange, ChartData } from '@muniplay/core';

export function overviewBpmSegments(bpms: readonly BpmChange[], resolution: number): BpmChange[] {
  const result: BpmChange[] = [];
  for (let i = 0; i < bpms.length; i++) {
    const bpm = bpms[i];
    const previous = result[result.length - 1];
    if (previous?.bpm === bpm.bpm) continue;
    const next = bpms[i + 1];
    if (previous && next) {
      // A rapid return to the established tempo usually encodes a note offset.
      const returnWindow = Math.min(50, 15_000 / previous.bpm);
      let j = i + 1;
      while (bpms[j]?.bpm !== previous.bpm && bpms[j]?.msec - bpm.msec <= returnWindow &&
        bpms[j].resTick - bpm.resTick <= resolution / 32) {
        j++;
      }
      const restore = bpms[j];
      if (restore?.bpm === previous.bpm && restore.msec - bpm.msec <= returnWindow &&
        restore.resTick - bpm.resTick <= resolution / 32) {
        i = j;
        continue;
      }
      // Some charts advance several written bars in an instant between two different tempos.
      const neighbor = Math.max(previous.bpm, next.bpm);
      if (bpm.bpm >= neighbor * 4 && next.msec - bpm.msec <= Math.min(180, 20_000 / neighbor)) continue;
    }
    result.push(bpm);
  }
  return result;
}

/** The tempo a player counts in: also skips a tuplet written as BPM changes, which is back at its tempo within a beat. */
function countedBpmSegments(bpms: readonly BpmChange[], resolution: number): BpmChange[] {
  const steady: BpmChange[] = [];
  for (let i = 0; i < bpms.length; i++) {
    const tempo = steady[steady.length - 1]?.bpm;
    if (tempo !== undefined && bpms[i].bpm !== tempo) {
      const limit = bpms[i].msec + 60_000 / tempo + 1e-3;
      let j = i + 1;
      while (bpms[j]?.msec <= limit && bpms[j].bpm !== tempo) j++;
      if (bpms[j]?.msec <= limit) i = j;
    }
    steady.push(bpms[i]);
  }
  return overviewBpmSegments(steady, resolution);
}

/** Ticks rescaled from the written BPM to the tempo the player counts in. The two agree outside short BPM tricks. */
export class BeatScale {
  private readonly ticks: number[] = [0];
  private readonly beats: number[] = [0];
  private readonly rates: number[] = [1];

  constructor({ bpmTable, header }: Pick<ChartData, 'bpmTable' | 'header'>) {
    const segments = countedBpmSegments(bpmTable, header.resolution);
    let segment = 0;
    for (const { bpm, resTick } of bpmTable) {
      while (segments[segment + 1]?.resTick <= resTick) segment++;
      const rate = bpm > 0 ? segments[segment].bpm / bpm : 1;
      const last = this.ticks.length - 1;
      if (rate === this.rates[last]) continue;
      this.beats.push(this.beats[last] + (resTick - this.ticks[last]) * this.rates[last]);
      this.ticks.push(resTick);
      this.rates.push(rate);
    }
  }

  at(tick: number): number {
    let lo = 0;
    let hi = this.ticks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.ticks[mid] <= tick) lo = mid;
      else hi = mid - 1;
    }
    return this.beats[lo] + (tick - this.ticks[lo]) * this.rates[lo];
  }
}
