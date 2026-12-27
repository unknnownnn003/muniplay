import type { JudgeTimingPreset, TapJudgeWindow } from '../constants.js';
import type { JudgeTick } from '../types.js';
import { selectTapWindow } from './judge.js';

export function judgeTargetFrame(ms: number): number {
  return Math.fround(Math.fround(ms) * Math.fround(0.06));
}

export function selectHeadWindow(t: JudgeTick, difficulty: number, preset: JudgeTimingPreset): TapJudgeWindow | null {
  switch (t.category) {
    case 'FLICK': return preset.FLICK.TAP;
    case 'TAP':
    case 'EXTAP':
    case 'HOLD_HEAD':
    case 'SLIDE_HEAD': return selectTapWindow(preset, difficulty, t.isEx);
    default: return null;
  }
}

/** Static per-lane cuts, followed by a fresh priority pass before each update. */
export class LaneArbiter {
  private ticks?: readonly JudgeTick[];
  private difficulty = -1;
  private preset?: JudgeTimingPreset;
  private offset = 0;
  private fast = new Float32Array(0);
  private late = new Float32Array(0);
  private frames = new Float32Array(0);
  private readonly earliest = new Int32Array(16);

  reset(): void {
    this.earliest.fill(-1);
  }

  /** @deprecated A hit has no effect on the precomputed cuts. */
  recordHit(_lane: number, _width: number, _judgeFrame: number, _targetFrame: number): void {}

  configure(ticks: readonly JudgeTick[], difficulty: number, preset: JudgeTimingPreset, offset = 0): void {
    if (ticks === this.ticks && difficulty === this.difficulty && preset === this.preset && offset === this.offset) return;
    this.ticks = ticks;
    this.difficulty = difficulty;
    this.preset = preset;
    this.offset = offset;
    const fast = this.fast = new Float32Array(16 * ticks.length);
    const late = this.late = new Float32Array(16 * ticks.length);
    const frames = this.frames = Float32Array.from(ticks, t => judgeTargetFrame(t.msec));
    let maxFast = 0;
    for (let i = 0; i < ticks.length; i++) {
      const w = selectHeadWindow(ticks[i], difficulty, preset);
      if (!w) continue;
      fast.fill(w.FAST_MIS, i * 16, i * 16 + 16);
      late.fill(w.LATE_MIS, i * 16, i * 16 + 16);
      if (w.CUT) maxFast = Math.max(maxFast, -w.FAST_MIS);
    }

    // 11f0f40..11f0fa3 uses target separation even when the first head was hit early.
    for (let i = 0; i < ticks.length; i++) {
      const a = ticks[i];
      const aw = selectHeadWindow(a, difficulty, preset);
      if (!aw?.CUT) continue;
      for (let k = i + 1; k < ticks.length; k++) {
        const gap = Math.fround(frames[k] - frames[i]);
        if (gap >= aw.LATE_MIS + maxFast) break;
        const b = ticks[k];
        if (a.resTick === b.resTick) continue;
        const bw = selectHeadWindow(b, difficulty, preset);
        if (!bw?.CUT || gap >= aw.LATE_MIS - bw.FAST_MIS) continue;
        const hi = Math.min(16, a.lane + a.width, b.lane + b.width);
        for (let l = Math.max(0, a.lane, b.lane); l < hi; l++) {
          const left = i * 16 + l;
          const right = k * 16 + l;
          late[left] = Math.min(late[left], Math.max(aw.LATE_FIX, gap * 0.5));
          fast[right] = Math.max(fast[right], Math.min(bw.FAST_FIX, -gap * 0.5));
        }
      }
    }
    for (let i = 0; i < ticks.length; i++) {
      const t = ticks[i];
      if (!selectHeadWindow(t, difficulty, preset)?.MINIMALIZE) continue;
      const lo = i * 16 + Math.max(0, t.lane);
      const hi = i * 16 + Math.min(16, t.lane + t.width);
      let f = -Infinity;
      let h = Infinity;
      for (let j = lo; j < hi; j++) {
        f = Math.max(f, fast[j]);
        h = Math.min(h, late[j]);
      }
      if (lo < hi) {
        fast.fill(f, lo, hi);
        late.fill(h, lo, hi);
      }
    }
    for (let j = 0; j < fast.length; j++) {
      fast[j] += offset;
      late[j] += offset;
    }
  }

  // b44510..b44564 freezes priorities across all rising edges in one sample.
  prepare(playFrame: number, state: Uint8Array, start: number, end: number): void {
    this.reset();
    const ticks = this.ticks!;
    for (let i = start; i < end; i++) {
      if (state[i] !== 0) continue;
      const t = ticks[i];
      if (!selectHeadWindow(t, this.difficulty, this.preset!)) continue;
      const d = Math.fround(playFrame - this.frames[i]);
      const rank = Math.trunc(this.frames[i]);
      if (rank < 0) continue;
      for (let l = Math.max(0, t.lane); l < Math.min(16, t.lane + t.width); l++) {
        const j = i * 16 + l;
        if (d >= this.fast[j] && d < this.late[j] && (this.earliest[l] < 0 || rank < this.earliest[l])) {
          this.earliest[l] = rank;
        }
      }
    }
  }

  accepts(i: number, mask: number, delta: number): boolean {
    const t = this.ticks![i];
    for (let l = Math.max(0, t.lane); l < Math.min(16, t.lane + t.width); l++) {
      const j = i * 16 + l;
      if ((mask & (1 << l)) && delta >= this.fast[j] && delta < this.late[j] &&
          (t.category === 'FLICK' || (this.earliest[l] >= 0 && this.earliest[l] === Math.trunc(this.frames[i])))) return true;
    }
    return false;
  }

  // c3c2a0: after CUT, a side with coincident Justice and Critical
  // bounds gets the Critical bound for Heaven too. MINIMALIZE gives
  // all lanes of an ordinary ground head the same pair of bounds.
  promotesCritical(i: number, win: TapJudgeWindow, fast: boolean): boolean {
    if (!win.MINIMALIZE) return false;
    const j = i * 16 + Math.max(0, this.ticks![i].lane);
    const critical = Math.fround(this.offset + (fast ? win.FAST_JCR : win.LATE_JCR));
    const justice = Math.fround(this.offset + (fast ? win.FAST_JUS : win.LATE_JUS));
    const gap = fast
      ? Math.max(critical, this.fast[j]) - Math.max(justice, this.fast[j])
      : Math.min(justice, this.late[j]) - Math.min(critical, this.late[j]);
    return Math.fround(gap) < Math.fround(1e-5);
  }

  fastBoundary(tickIndex: number, lane: number): number {
    return this.fast[tickIndex * 16 + lane];
  }

  lateBoundary(tickIndex: number, lane: number): number {
    return this.late[tickIndex * 16 + lane];
  }

  targetFrame(tickIndex: number): number {
    return this.frames[tickIndex];
  }

  expired(i: number, delta: number): boolean {
    const t = this.ticks![i];
    for (let l = Math.max(0, t.lane); l < Math.min(16, t.lane + t.width); l++) {
      if (delta < this.late[i * 16 + l]) return false;
    }
    return true;
  }

  pickCandidateForLane(
    pressLane: number, judgeFrame: number, ticks: readonly JudgeTick[], tickState: Uint8Array,
    scanStart: number, scanEnd: number, difficulty: number, preset: JudgeTimingPreset, offset = 0,
  ): number {
    this.configure(ticks, difficulty, preset, offset);
    this.prepare(judgeFrame, tickState, scanStart, scanEnd);
    for (let i = scanStart; i < scanEnd; i++) {
      if (tickState[i] === 0 && this.accepts(i, 1 << pressLane, Math.fround(judgeFrame - this.frames[i]))) return i;
    }
    return -1;
  }
}
