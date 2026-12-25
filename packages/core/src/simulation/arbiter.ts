import type { JudgeTimingPreset } from '../constants.js';
import type { JudgeTick } from '../types.js';
import { getExpandedFlickBounds, selectTapWindow } from './judge.js';

/**
 * Per-lane FIFO + `CUT` / `MINIMALIZE` / `FIX` overlap lockout arbiter.
 * Zero heap allocations in the hot path!
 */
export class LaneArbiter {
  /** Last frame on which each lane (0..15) resolved a ground tap hit (for FIX lockout). */
  private readonly lastHitFrame = new Float64Array(16);
  /** Last target note frame resolved on each lane (0..15). */
  private readonly lastHitTargetFrame = new Float64Array(16);

  constructor() {
    this.reset();
  }

  reset(): void {
    this.lastHitFrame.fill(-1e9);
    this.lastHitTargetFrame.fill(-1e9);
  }

  recordHit(lane: number, width: number, judgeFrame: number, targetFrame: number): void {
    const lo = Math.max(0, Math.floor(lane));
    const hi = Math.min(15, Math.ceil(lane + width) - 1);
    for (let l = lo; l <= hi; l++) {
      this.lastHitFrame[l] = judgeFrame;
      this.lastHitTargetFrame[l] = targetFrame;
    }
  }

  /**
   * Selects the best ground tap-family candidate tick index for a rising-edge press on `pressLane`
   * using strict per-lane FIFO ordering and `CUT` / `MINIMALIZE` / `FIX` lockout rules.
   *
   * Returns tick index in `ticks`, or `-1` if no candidate can be judged on this press.
   */
  pickCandidateForLane(
    pressLane: number,
    judgeFrame: number,
    ticks: readonly JudgeTick[],
    tickState: Uint8Array,
    scanStart: number,
    scanEnd: number,
    difficulty: number,
    preset: JudgeTimingPreset,
  ): number {
    let bestIdx = -1;
    let bestTargetFrame = Infinity;

    for (let i = scanStart; i < scanEnd; i++) {
      if (tickState[i] !== 0) continue; // already judged or locked

      const t = ticks[i];
      const cat = t.category;
      if (
        cat !== 'TAP' &&
        cat !== 'EXTAP' &&
        cat !== 'HOLD_HEAD' &&
        cat !== 'SLIDE_HEAD' &&
        cat !== 'FLICK'
      ) {
        continue;
      }

      // Check lane overlap (Flick uses expanded flick width!)
      let left = t.lane;
      let right = t.lane + t.width;
      if (cat === 'FLICK') {
        const fb = getExpandedFlickBounds(preset, t.lane, t.width);
        left = fb.left;
        right = fb.right;
      }
      if (pressLane + 1 <= left || pressLane >= right) continue;

      const win =
        cat === 'FLICK'
          ? preset.FLICK.TAP
          : selectTapWindow(preset, difficulty, t.isEx);
      const delta = judgeFrame - t.frame;

      // Must be within overall judge window
      if (delta < win.FAST_MIS || delta > win.LATE_MIS) continue;

      // CUT / MINIMALIZE / FIX overlap lockout against a recently judged earlier note on same lane
      const prevTarget = this.lastHitTargetFrame[pressLane];
      const prevHit = this.lastHitFrame[pressLane];
      if (prevTarget > -1e8 && t.frame > prevTarget) {
        // If CUT === 1: cannot trigger fast outer window before previous note's FIX window cleared
        if (win.CUT === 1 && delta < win.FAST_FIX) {
          const sincePrevHit = judgeFrame - prevHit;
          if (sincePrevHit < Math.abs(win.FAST_FIX)) {
            continue;
          }
        }
        // If MINIMALIZE === 1: suppress early-miss/attack mash right after a preceding hit
        if (win.MINIMALIZE === 1 && delta < win.FAST_JUS) {
          const noteGap = t.frame - prevTarget;
          if (noteGap <= Math.abs(win.FAST_MIS) && judgeFrame - prevHit < win.LATE_FIX) {
            continue;
          }
        }
      }

      // Strict per-lane FIFO: earliest unjudged note always wins!
      if (t.frame < bestTargetFrame) {
        bestTargetFrame = t.frame;
        bestIdx = i;
      }
    }

    return bestIdx;
  }
}
