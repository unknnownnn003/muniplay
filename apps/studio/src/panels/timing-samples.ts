import { JudgeGrade, MS_PER_FRAME, type SimulationMode } from '@muniplay/core';
import type { JudgeHistoryEntry } from '@muniplay/player';

export const TIMING_BIN_MS = 5;
const MAX_MS = 400;
export const ZERO_BIN = MAX_MS / TIMING_BIN_MS;
export const MIN_CALIBRATION_TAPS = 20;

export class TimingSamples {
  readonly bins = new Uint32Array(2 * ZERO_BIN + 1);
  count = 0;
  sum = 0;
  extent = 25;
  private cursor = 0;

  reset(start: number): void {
    this.cursor = start;
    this.count = this.sum = 0;
    this.extent = 25;
    this.bins.fill(0);
  }

  read(history: readonly JudgeHistoryEntry[], mode: SimulationMode): boolean {
    let changed = false;
    if (history.length < this.cursor) {
      changed = this.count > 0;
      this.reset(0);
    }
    while (this.cursor < history.length) {
      const entry = history[this.cursor++];
      if (mode !== 'play' || entry.noteKind !== 'TAP' || entry.grade === JudgeGrade.GUILTY ||
          !Number.isFinite(entry.deltaMs)) continue;
      const ms = entry.deltaMs;
      this.sum += ms;
      this.count++;
      const bin = Math.max(0, Math.min(2 * ZERO_BIN, ZERO_BIN + Math.round(ms / TIMING_BIN_MS)));
      this.bins[bin]++;
      this.extent = Math.min(MAX_MS, Math.max(this.extent, Math.ceil(Math.abs(ms) / 25) * 25));
      changed = true;
    }
    return changed;
  }

  get mean(): number {
    return this.count ? this.sum / this.count : 0;
  }

  suggestedOffset(currentFrames: number): number {
    if (this.count < MIN_CALIBRATION_TAPS) return currentFrames;
    const frames = Math.round((currentFrames + this.mean / MS_PER_FRAME) * 10) / 10;
    return Math.max(-2, Math.min(2, frames));
  }
}
