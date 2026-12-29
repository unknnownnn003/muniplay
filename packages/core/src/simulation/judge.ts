import type {
  AirLadderJudgeWindow,
  AirMotionJudgeWindow,
  JudgeTimingPreset,
  TapJudgeWindow,
} from '../constants.js';
import { JudgeGrade, type JudgeTick, type JudgeTimingSide, type SdhdNoteType } from '../types.js';

export interface GradeEvaluation {
  grade: JudgeGrade;
  timingSide: JudgeTimingSide;
}

/**
 * Selects EASY (`difficulty < 2`) vs HARD (`difficulty >= 2`) tap/ex window.
 */
export function selectTapWindow(
  preset: JudgeTimingPreset,
  difficulty: number,
  isEx: boolean,
): TapJudgeWindow {
  const isEasy = difficulty < 2;
  if (isEx) {
    return isEasy ? preset.EXT.EASY : preset.EXT.HARD;
  }
  return isEasy ? preset.TAP.EASY : preset.TAP.HARD;
}

/**
 * Evaluates a signed `deltaFrame = judgeFrame - targetFrame` against a `TapJudgeWindow`.
 * - Negative `deltaFrame` = FAST, Positive `deltaFrame` = LATE.
 * - `JudgeGrade.JUSTICE_HEAVEN (4)` unconditionally suppresses FAST/LATE (`timingSide = 'NONE'`).
 * - Returns `false` if `deltaFrame < window.FAST_MIS` (too early to judge).
 */
export function evaluateTapWindow(
  deltaFrame: number,
  win: TapJudgeWindow | AirLadderJudgeWindow,
  out: GradeEvaluation,
  offset = 0,
): boolean {
  // c3c510 compares binary32 deltas with separately rounded, shifted bounds.
  if (deltaFrame < Math.fround(offset + win.FAST_MIS)) return false;

  const side: JudgeTimingSide = deltaFrame < offset ? 'FAST' : 'LATE';
  if (deltaFrame >= Math.fround(offset + win.FAST_JHV) && deltaFrame < Math.fround(offset + win.LATE_JHV)) {
    out.grade = JudgeGrade.JUSTICE_HEAVEN;
    out.timingSide = 'NONE';
    return true;
  }
  out.timingSide = side;
  if (deltaFrame >= Math.fround(offset + win.FAST_JCR) && deltaFrame < Math.fround(offset + win.LATE_JCR)) {
    out.grade = JudgeGrade.JUSTICE_CRITICAL;
  } else if (deltaFrame >= Math.fround(offset + win.FAST_JUS) && deltaFrame < Math.fround(offset + win.LATE_JUS)) {
    out.grade = JudgeGrade.JUSTICE;
  } else if (deltaFrame >= Math.fround(offset + win.FAST_ATK) && deltaFrame < Math.fround(offset + win.LATE_ATK)) {
    out.grade = JudgeGrade.ATTACK;
  } else {
    out.grade = JudgeGrade.GUILTY;
  }
  return true;
}

/** Picks the Air window by the note the AIR is attached to: Hold / Slide, Flick, or Tap / ExTap. */
export function selectAirWindow(
  preset: JudgeTimingPreset,
  parentType: SdhdNoteType | undefined,
  isDown: boolean,
): AirMotionJudgeWindow {
  const air = preset.AIR;
  if (parentType === 1 || parentType === 2) return isDown ? air.KEEPDOWN : air.KEEPUP;
  if (parentType === 4) return isDown ? air.FLICKDOWN : air.FLICKUP;
  return isDown ? air.TAPDOWN : air.TAPUP;
}

export function selectAirMotion(
  preset: JudgeTimingPreset,
  tick: JudgeTick,
  parentType: SdhdNoteType | undefined,
): AirMotionJudgeWindow {
  if (tick.category !== 'AIR') return preset.AIR.ACTION;
  const dir = tick.airDirection;
  return selectAirWindow(preset, parentType, dir === 'ADW' || dir === 'ADL' || dir === 'ADR');
}

export function airWindowCentre(preset: JudgeTimingPreset, win: AirLadderJudgeWindow, offset: number): number {
  return Math.fround(offset + preset.AIR.OFFSET + win.OFFSET);
}

/**
 * Evaluates an Air motion window (`AIR.TAPUP`, `AIR.TAPDOWN`, `AIR.ACTION`, etc.).
 */
export function evaluateAirWindow(
  deltaFrame: number,
  win: AirLadderJudgeWindow,
  out: GradeEvaluation,
  offset = 0,
): boolean {
  if (deltaFrame <= Math.fround(offset + win.FAST_MIS)) return false;
  return evaluateTapWindow(deltaFrame, win, out, offset);
}

export interface ExpandedSlideBounds {
  left: number;
  right: number;
}

export interface ExpandedFlickBounds {
  left: number;
  right: number;
  moveThreshold: number;
}

/**
 * Computes the expanded ground lane range `[left, right]` for Hold / Slide keeping
 * using SDHD's exact `SLIDE.01..16` width table (`1.9, 2.9, 3.9, 4..16`).
 */
export function getExpandedSlideBounds(
  preset: JudgeTimingPreset,
  lane: number,
  width: number,
  out?: ExpandedSlideBounds,
): ExpandedSlideBounds {
  const wKey = Math.max(1, Math.min(16, Math.round(width)));
  const entry = preset.SLIDE[wKey];
  const expanded = entry ? entry.WIDTH : width;
  const center = lane + width * 0.5;
  const half = expanded * 0.5;
  const left = Math.max(0, center - half);
  const right = Math.min(16, center + half);
  if (out) {
    out.left = left;
    out.right = right;
    return out;
  }
  return { left, right };
}

/**
 * Computes the expanded ground lane range `[left, right]` for Flick tap/slash
 * using SDHD's exact `FLICK.01..16` width table.
 */
export function getExpandedFlickBounds(
  preset: JudgeTimingPreset,
  lane: number,
  width: number,
  out?: ExpandedFlickBounds,
): ExpandedFlickBounds {
  const wKey = Math.max(1, Math.min(16, Math.round(width)));
  const entry = preset.FLICK.WIDTHS[wKey];
  const expanded = entry ? entry.WIDTH : width + 2;
  const moveThreshold = entry ? entry.WIDTH_MOVE : 1.0;
  const center = lane + width * 0.5;
  const half = expanded * 0.5;
  const left = Math.max(0, center - half);
  const right = Math.min(16, center + half);
  if (out) {
    out.left = left;
    out.right = right;
    out.moveThreshold = moveThreshold;
    return out;
  }
  return { left, right, moveThreshold };
}

/**
 * Checks whether any bit in `lanesMask` (16-bit mask for lanes 0..15) overlaps `[left, right]`.
 */
export function isRangeTouched(lanesMask: number, left: number, right: number): boolean {
  if (lanesMask === 0) return false;
  const lo = Math.max(0, Math.floor(left));
  const hi = Math.min(15, Math.ceil(right) - 1);
  for (let l = lo; l <= hi; l++) {
    if ((lanesMask & (1 << l)) !== 0) return true;
  }
  return false;
}

/**
 * Returns the current centroid. An edge release requires the previous edge
 * contact bit and the original note span, which the engine tracks separately.
 */
export function computeFlickCentroid(
  lanesMask: number,
  left: number,
  right: number,
  _prevCentroid: number,
): number {
  const lo = Math.max(0, Math.floor(left));
  const hi = Math.min(15, Math.ceil(right) - 1);
  let sum = 0;
  let count = 0;

  for (let l = lo; l <= hi; l++) {
    if ((lanesMask & (1 << l)) !== 0) {
      sum += l;
      count++;
    }
  }
  // c448ca..c448d6 rounds DIVSS before adding the half-lane centre.
  return count === 0 ? Number.NaN : Math.fround(Math.fround(sum / count) + 0.5);
}

/**
 * Evaluates Hold/Slide keep grade from accumulated off-note release frames (`missFrames`).
 */
export function evaluateGroundKeepGrade(
  missFrames: number,
  preset: JudgeTimingPreset,
): JudgeGrade {
  const k = preset.KEEP;
  if (missFrames <= k.KEEP_JHV) return JudgeGrade.JUSTICE_HEAVEN;
  if (missFrames <= k.KEEP_JCR) return JudgeGrade.JUSTICE_CRITICAL;
  if (missFrames <= k.KEEP_JUS) return JudgeGrade.JUSTICE;
  if (missFrames <= k.KEEP_ATK) return JudgeGrade.ATTACK;
  return JudgeGrade.GUILTY;
}

/**
 * Evaluates AirHold/AirSlide keep grade from accumulated off-height frames (`missFrames`),
 * enforcing the anti-camping `armed` latch!
 */
export function evaluateAirKeepGrade(
  armed: boolean,
  missFrames: number,
  preset: JudgeTimingPreset,
): JudgeGrade {
  if (!armed) return JudgeGrade.GUILTY;
  const ah = preset.AIRHOLD;
  if (missFrames <= ah.KEEP_JHV) return JudgeGrade.JUSTICE_HEAVEN;
  if (missFrames <= ah.KEEP_JCR) return JudgeGrade.JUSTICE_CRITICAL;
  if (missFrames <= ah.KEEP_JUS) return JudgeGrade.JUSTICE;
  if (missFrames <= ah.KEEP_ATK) return JudgeGrade.ATTACK;
  return JudgeGrade.GUILTY;
}

/** Air input history (c521c0). The first sample follows height 65. */
export class AirInputProcessor {
  private readonly maxLog = 32;
  private readonly dhRing = new Float32Array(32);
  private readonly rawMasks = new Uint8Array(32);
  private disabled = 0;
  private checked = false;
  private writeIdx = 0;
  private sampleCount = 0;
  private currentHeight = 65;
  private inputRateHz: 60 | 120 = 60;

  constructor(inputRateHz: 60 | 120 = 60) {
    this.inputRateHz = inputRateHz;
  }

  setInputRate(hz: 60 | 120): void {
    this.inputRateHz = hz;
  }

  reset(): void {
    this.dhRing.fill(0);
    this.rawMasks.fill(0);
    this.checked = false;
    this.disabled = 0;
    this.writeIdx = 0;
    this.sampleCount = 0;
    this.currentHeight = 65;
  }

  // c53420 marks the sample so a held beam is not newly disabled next time.
  markChecked(): void {
    this.checked = true;
  }

  static irMaskToHeight(irMask: number, previous = 65): number {
    const mask = irMask & 63;
    switch (mask) {
      case 0: return previous >= 140 ? 215 : 65;
      case 1: return 75;
      case 3: return 95;
      case 32: return 205;
      case 48: return 185;
    }
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 6; i++) {
      if (mask & (1 << i)) {
        sum += i;
        count++;
      }
    }
    return 90 + Math.floor(Math.fround(Math.fround(sum / count) * 20));
  }

  push(irMask = 0, explicitHeight?: number, disLog = 15, disLimit = 14): number {
    const scale = this.inputRateHz / 60;
    const limit = (disLimit + 1) * scale - 1;
    const steps = Math.min(this.sampleCount, disLog * scale);
    // c52555..c527a6 counts raw contacts from preceding samples.
    let bits = (irMask | this.disabled) & 63;
    while (bits) {
      const bit = bits & -bits;
      bits ^= bit;
      let held = 0;
      for (let i = 1; i <= steps; i++) {
        if (this.rawMasks[(this.writeIdx - i) & 31] & bit) held++;
      }
      if (held < limit) this.disabled &= ~bit;
      else if (!this.checked) this.disabled |= bit;
    }
    this.checked = false;
    this.rawMasks[this.writeIdx] = irMask;
    const rawHeight = explicitHeight !== undefined && Number.isFinite(explicitHeight)
      ? Math.max(0, Math.min(255, explicitHeight))
      : AirInputProcessor.irMaskToHeight(irMask & ~this.disabled, this.currentHeight);
    const dh = rawHeight - this.currentHeight;
    this.currentHeight = rawHeight;
    this.dhRing[this.writeIdx] = Math.abs(dh) > 50 ? 0 : dh;
    this.writeIdx = (this.writeIdx + 1) & (this.maxLog - 1);
    if (this.sampleCount < this.maxLog) this.sampleCount++;

    return rawHeight;
  }

  getHeight(): number {
    return this.currentHeight;
  }

  /**
   * Computes `sum(|dh|)` and `sum(dh)` over the last `logFrames` (scaled by `inputRateHz / 60`).
   */
  queryMotion(logFrames: number): { absSum: number; netDelta: number; isInAir: boolean } {
    const steps = Math.min(
      this.sampleCount,
      Math.max(1, Math.round(logFrames * (this.inputRateHz / 60))),
    );
    let absSum = 0;
    let netDelta = 0;
    for (let i = 1; i <= steps; i++) {
      const idx = (this.writeIdx - i + this.maxLog) & (this.maxLog - 1);
      const d = this.dhRing[idx];
      absSum += d < 0 ? -d : d;
      netDelta += d;
    }
    return {
      absSum,
      netDelta,
      isInAir: this.currentHeight >= 75 && this.currentHeight <= 205,
    };
  }

  /**
   * Checks whether an UP, DOWN, or ACTION air motion has been triggered.
   */
  hasTriggeredMotion(
    _direction: 'UP' | 'DOWN' | 'ANY',
    win: AirMotionJudgeWindow,
  ): boolean {
    const steps = Math.min(this.sampleCount, win.LOG * (this.inputRateHz / 60));
    let up = 0;
    let down = 0;
    for (let i = 1; i <= steps; i++) {
      const d = this.dhRing[(this.writeIdx - i) & 31];
      if (d >= 0) up += d;
      else down -= d;
    }
    return up + down >= win.HEIGHT_ABS || up >= win.HEIGHT_UP || down >= win.HEIGHT_DOWN;
  }
}
