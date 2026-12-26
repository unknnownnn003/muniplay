import type {
  AirMotionJudgeWindow,
  JudgeTimingPreset,
  TapJudgeWindow,
} from '../constants.js';
import { JudgeGrade, type JudgeTimingSide, type SdhdNoteType } from '../types.js';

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
 * - Returns `null` if `deltaFrame < window.FAST_MIS` (too early to judge).
 */
export function evaluateTapWindow(
  deltaFrame: number,
  win: TapJudgeWindow,
  out: GradeEvaluation,
): boolean {
  if (deltaFrame < win.FAST_MIS) return false;

  if (deltaFrame >= win.FAST_JHV && deltaFrame <= win.LATE_JHV) {
    out.grade = JudgeGrade.JUSTICE_HEAVEN;
    out.timingSide = 'NONE'; // JHV unconditionally suppresses FAST/LATE
    return true;
  }

  const side: JudgeTimingSide = deltaFrame < 0 ? 'FAST' : deltaFrame > 0 ? 'LATE' : 'NONE';

  if (deltaFrame >= win.FAST_JCR && deltaFrame <= win.LATE_JCR) {
    out.grade = JudgeGrade.JUSTICE_CRITICAL;
    out.timingSide = side;
    return true;
  }
  if (deltaFrame >= win.FAST_JUS && deltaFrame <= win.LATE_JUS) {
    out.grade = JudgeGrade.JUSTICE;
    out.timingSide = side;
    return true;
  }
  if (deltaFrame >= win.FAST_ATK && deltaFrame <= win.LATE_ATK) {
    out.grade = JudgeGrade.ATTACK;
    out.timingSide = side;
    return true;
  }

  out.grade = JudgeGrade.GUILTY;
  out.timingSide = side;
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

/**
 * Evaluates an Air motion window (`AIR.TAPUP`, `AIR.TAPDOWN`, `AIR.ACTION`, etc.).
 */
export function evaluateAirWindow(
  deltaFrame: number,
  win: AirMotionJudgeWindow,
  out: GradeEvaluation,
): boolean {
  if (deltaFrame < win.FAST_MIS) return false;

  if (deltaFrame >= win.FAST_JHV && deltaFrame <= win.LATE_JHV) {
    out.grade = JudgeGrade.JUSTICE_HEAVEN;
    out.timingSide = 'NONE';
    return true;
  }

  const side: JudgeTimingSide = deltaFrame < 0 ? 'FAST' : deltaFrame > 0 ? 'LATE' : 'NONE';

  if (deltaFrame >= win.FAST_JCR && deltaFrame <= win.LATE_JCR) {
    out.grade = JudgeGrade.JUSTICE_CRITICAL;
    out.timingSide = side;
    return true;
  }
  if (deltaFrame >= win.FAST_JUS && deltaFrame <= win.LATE_JUS) {
    out.grade = JudgeGrade.JUSTICE;
    out.timingSide = side;
    return true;
  }
  if (deltaFrame >= win.FAST_ATK && deltaFrame <= win.LATE_ATK) {
    out.grade = JudgeGrade.ATTACK;
    out.timingSide = side;
    return true;
  }

  out.grade = JudgeGrade.GUILTY;
  out.timingSide = side;
  return true;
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
 * Computes touch centroid over `[left, right]` with outer-edge `-0.5` / `16.5` snap
 * for Flick edge forgiveness. Returns `NaN` if no lanes in range are touched.
 */
export function computeFlickCentroid(
  lanesMask: number,
  left: number,
  right: number,
  prevCentroid: number,
): number {
  const lo = Math.max(0, Math.floor(left));
  const hi = Math.min(15, Math.ceil(right) - 1);
  let sum = 0;
  let count = 0;
  let touchesLeftEdge = false;
  let touchesRightEdge = false;

  for (let l = lo; l <= hi; l++) {
    if ((lanesMask & (1 << l)) !== 0) {
      sum += l + 0.5;
      count++;
      if (l === 0) touchesLeftEdge = true;
      if (l === 15) touchesRightEdge = true;
    }
  }

  if (count === 0) {
    // Outer-edge snap when sliding off the left/right boundary from lane 0 or lane 15
    if (!Number.isNaN(prevCentroid)) {
      if (prevCentroid <= 1.0 && lo === 0) return -0.5;
      if (prevCentroid >= 15.0 && hi === 15) return 16.5;
    }
    return Number.NaN;
  }

  let centroid = sum / count;
  // Snap to outer edge if only edge lane is held while moving outward
  if (count === 1 && touchesLeftEdge && !Number.isNaN(prevCentroid) && prevCentroid > centroid) {
    centroid = -0.5;
  } else if (count === 1 && touchesRightEdge && !Number.isNaN(prevCentroid) && prevCentroid < centroid) {
    centroid = 16.5;
  }
  return centroid;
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

/**
 * 6-IR Air Sensor Processor (zero-GC ring buffer).
 * - Maps 6-IR bitmask (`bits 0..5`) into height range `[65..215]` (0 when no beam broken).
 * - Clamps single-step `|dh| > 50` (scaled by `60 / inputRateHz` for 120Hz substep parity).
 * - Computes cumulative `absMotion = sum(|dh|)` and signed `netDelta = sum(dh)` over `LOG` frames.
 */
export class AirInputProcessor {
  private readonly maxLog = 32;
  private readonly dhRing = new Float32Array(32);
  private readonly heightRing = new Float32Array(32);
  private writeIdx = 0;
  private sampleCount = 0;
  private lastRawHeight = 0;
  private currentHeight = 0;
  private inputRateHz: 60 | 120 = 60;

  constructor(inputRateHz: 60 | 120 = 60) {
    this.inputRateHz = inputRateHz;
  }

  setInputRate(hz: 60 | 120): void {
    this.inputRateHz = hz;
  }

  reset(): void {
    this.dhRing.fill(0);
    this.heightRing.fill(0);
    this.writeIdx = 0;
    this.sampleCount = 0;
    this.lastRawHeight = 0;
    this.currentHeight = 0;
  }

  /**
   * Converts 6-IR bitmask (bit 0 = bottom 65 .. bit 5 = top 215) to hand height.
   */
  static irMaskToHeight(irMask: number): number {
    if (irMask === 0) return 0;
    let highest = -1;
    for (let i = 5; i >= 0; i--) {
      if ((irMask & (1 << i)) !== 0) {
        highest = i;
        break;
      }
    }
    if (highest < 0) return 0;
    return 65 + highest * 30; // 65, 95, 125, 155, 185, 215
  }

  /**
   * Pushes one air sensor reading (`irMask` or explicit `height`).
   */
  push(irMask?: number, explicitHeight?: number): number {
    let rawHeight = 0;
    if (explicitHeight !== undefined && Number.isFinite(explicitHeight)) {
      rawHeight = explicitHeight < 0 ? 0 : explicitHeight > 255 ? 255 : explicitHeight;
    } else if (irMask !== undefined) {
      rawHeight = AirInputProcessor.irMaskToHeight(irMask);
    }

    const scale = 60 / this.inputRateHz;
    const maxStepDh = 50 * scale;

    let dh = this.sampleCount === 0 ? 0 : rawHeight - this.lastRawHeight;
    // Clamp glitch spikes |dh| > 50 (scaled for 120Hz)
    if (dh > maxStepDh) dh = maxStepDh;
    else if (dh < -maxStepDh) dh = -maxStepDh;

    this.lastRawHeight = rawHeight;
    this.currentHeight = rawHeight;

    this.dhRing[this.writeIdx] = dh;
    this.heightRing[this.writeIdx] = rawHeight;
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
      isInAir: this.currentHeight >= 65 && this.currentHeight <= 215,
    };
  }

  /**
   * Checks whether an UP, DOWN, or ACTION air motion has been triggered.
   */
  hasTriggeredMotion(
    direction: 'UP' | 'DOWN' | 'ANY',
    win: AirMotionJudgeWindow,
  ): boolean {
    const { absSum, netDelta } = this.queryMotion(win.LOG);
    if (absSum < win.HEIGHT_ABS) return false;
    if (direction === 'UP') return netDelta > 0;
    if (direction === 'DOWN') return netDelta < 0;
    return true;
  }
}
