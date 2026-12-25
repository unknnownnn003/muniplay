import {
  CLEAR_GAUGE_GUILTY_PENALTY,
  CLEAR_GAUGE_THRESHOLD,
  SCORE_RANK_THRESHOLDS,
  type ScoreRank,
} from '../constants.js';
import type { TrackSkipMode } from '../options.js';
import {
  type ClearLamp,
  JudgeGrade,
  type JudgeGradeCounts,
  type JudgeTickCategory,
  type JudgeTimingSide,
} from '../types.js';

const MAX_SCORE = 1_010_000;
const GRADE_WEIGHTS_NUM: readonly number[] = [0, 10, 50, 100, 101];
const SAFE_INT_NOTE_LIMIT = 8_000_000;

/**
 * Exact integer score, ceiling deduction, combo, rank, lamp, TrackSkip, and
 * non-uniform 9-type Clear Gauge tracker (zero per-frame allocations).
 */
export class ScoreTracker {
  private totalCount = 0;
  private totalGaugeWeight = 0;
  private judgedCount = 0;
  private weightedSum = 0;
  private weightedSumBig = 0n;
  private useBigInt = false;
  private cachedScore = 0;
  private cachedCeilingScore = MAX_SCORE;
  private cachedRank: ScoreRank = 'D';
  private combo = 0;
  private maxCombo = 0;
  private gauge = 0;

  private jhv = 0;
  private jcr = 0;
  private jus = 0;
  private atk = 0;
  private mis = 0;
  private fast = 0;
  private late = 0;

  constructor(totalCount: number, totalGaugeWeight: number) {
    this.configure(totalCount, totalGaugeWeight);
  }

  configure(totalCount: number, totalGaugeWeight: number): void {
    this.totalCount = Math.max(0, totalCount);
    this.totalGaugeWeight = Math.max(0, totalGaugeWeight);
    this.useBigInt = this.totalCount > SAFE_INT_NOTE_LIMIT;
    this.reset();
  }

  reset(): void {
    this.judgedCount = 0;
    this.weightedSum = 0;
    this.weightedSumBig = 0n;
    this.cachedScore = 0;
    this.cachedCeilingScore = MAX_SCORE;
    this.cachedRank = 'D';
    this.combo = 0;
    this.maxCombo = 0;
    this.gauge = 0;
    this.jhv = 0;
    this.jcr = 0;
    this.jus = 0;
    this.atk = 0;
    this.mis = 0;
    this.fast = 0;
    this.late = 0;
  }

  private recomputeCachedScores(): void {
    if (this.totalCount === 0) {
      this.cachedScore = 0;
      this.cachedCeilingScore = MAX_SCORE;
      this.cachedRank = 'D';
      return;
    }
    if (!this.useBigInt) {
      this.cachedScore = Math.floor((this.weightedSum * 10_000) / this.totalCount);
      const remaining = Math.max(0, this.totalCount - this.judgedCount);
      const maxWeighted = this.weightedSum + remaining * 101;
      this.cachedCeilingScore = Math.floor((maxWeighted * 10_000) / this.totalCount);
    } else {
      const denom = 100n * BigInt(this.totalCount);
      this.cachedScore = Number((this.weightedSumBig * 1_000_000n) / denom);
      const remaining = BigInt(Math.max(0, this.totalCount - this.judgedCount));
      const maxWeighted = this.weightedSumBig + remaining * 101n;
      this.cachedCeilingScore = Number((maxWeighted * 1_000_000n) / denom);
    }
    this.cachedRank = resolveScoreRank(this.cachedScore);
  }

  record(
    grade: JudgeGrade,
    timingSide: JudgeTimingSide,
    category: JudgeTickCategory,
    gaugeWeight: number,
  ): void {
    this.judgedCount++;
    const w = GRADE_WEIGHTS_NUM[grade] ?? 0;
    if (!this.useBigInt) {
      this.weightedSum += w;
    } else {
      this.weightedSumBig += BigInt(w);
    }
    this.recomputeCachedScores();

    switch (grade) {
      case JudgeGrade.JUSTICE_HEAVEN:
        this.jhv++;
        this.combo++;
        break;
      case JudgeGrade.JUSTICE_CRITICAL:
        this.jcr++;
        this.combo++;
        break;
      case JudgeGrade.JUSTICE:
        this.jus++;
        this.combo++;
        break;
      case JudgeGrade.ATTACK:
        this.atk++;
        this.combo++;
        break;
      case JudgeGrade.GUILTY:
        this.mis++;
        this.combo = 0;
        break;
    }

    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }

    if (timingSide === 'FAST') this.fast++;
    else if (timingSide === 'LATE') this.late++;

    // Non-uniform 9-type Clear Gauge update
    if (grade === JudgeGrade.GUILTY) {
      const isHoldOrSlide = category === 'HOLD_TICK' || category === 'SLIDE_TICK';
      const penalty = isHoldOrSlide
        ? CLEAR_GAUGE_GUILTY_PENALTY.HOLD_SLIDE
        : CLEAR_GAUGE_GUILTY_PENALTY.STANDARD;
      this.gauge = Math.max(0, this.gauge - penalty);
    } else if (this.totalGaugeWeight > 0) {
      // Normalized clear gauge gain: hitting all JHV/JCR fills gauge to 1.0 well before end (~1.4x pool)
      const baseGain = (gaugeWeight / this.totalGaugeWeight) * 1.4;
      let mult = 1.0;
      if (grade === JudgeGrade.JUSTICE) mult = 0.7;
      else if (grade === JudgeGrade.ATTACK) mult = 0.2;
      this.gauge = Math.min(1.0, this.gauge + baseGain * mult);
    }
  }

  getScore(): number {
    return this.cachedScore;
  }

  getCeilingScore(): number {
    return this.cachedCeilingScore;
  }

  getCeilingDeduction(): number {
    return MAX_SCORE - this.cachedCeilingScore;
  }

  getCombo(): number {
    return this.combo;
  }

  getMaxCombo(): number {
    return this.maxCombo;
  }

  getGauge(): number {
    return this.gauge;
  }

  isCleared(): boolean {
    return this.gauge >= CLEAR_GAUGE_THRESHOLD;
  }

  getJudgedCount(): number {
    return this.judgedCount;
  }

  getTotalCount(): number {
    return this.totalCount;
  }

  getRank(): ScoreRank {
    return this.cachedRank;
  }

  getLamp(): ClearLamp {
    if (this.totalCount === 0) return 'NONE';
    if (this.mis === 0 && this.atk === 0 && this.jus === 0 && this.jcr === 0 && this.judgedCount === this.totalCount) {
      return 'AJC';
    }
    if (this.mis === 0 && this.atk === 0 && this.judgedCount === this.totalCount) {
      return 'AJ';
    }
    if (this.mis === 0 && this.judgedCount === this.totalCount) {
      return 'FC';
    }
    if (this.isCleared()) {
      return 'CLEAR';
    }
    return 'NONE';
  }

  isTrackSkipped(mode: TrackSkipMode): boolean {
    if (mode === 'OFF') return false;
    const ceil = this.getCeilingScore();
    switch (mode) {
      case 'SSS+':
        return ceil < 1_009_000;
      case 'SSS':
        return ceil < 1_007_500;
      case 'SS+':
        return ceil < 1_005_000;
      case 'SS':
        return ceil < 1_000_000;
      case 'S+':
        return ceil < 990_000;
      case 'S':
        return ceil < 975_000;
      case 'FC':
        return this.mis > 0;
      case 'AJ':
        return this.mis > 0 || this.atk > 0;
      case 'AJC':
        return this.mis > 0 || this.atk > 0 || this.jus > 0 || this.jcr > 0;
      case 'BORDER': {
        // Unreachable 70% gauge even with all remaining notes JHV
        const remainingFrac =
          this.totalCount > 0 ? (this.totalCount - this.judgedCount) / this.totalCount : 0;
        return this.gauge + remainingFrac * 1.4 < CLEAR_GAUGE_THRESHOLD;
      }
      default:
        return false;
    }
  }

  writeCounts(out: JudgeGradeCounts): void {
    out.jhv = this.jhv;
    out.jcr = this.jcr;
    out.jus = this.jus;
    out.atk = this.atk;
    out.mis = this.mis;
    out.fast = this.fast;
    out.late = this.late;
  }

  cloneCounts(): JudgeGradeCounts {
    return {
      jhv: this.jhv,
      jcr: this.jcr,
      jus: this.jus,
      atk: this.atk,
      mis: this.mis,
      fast: this.fast,
      late: this.late,
    };
  }
}

export function resolveScoreRank(score: number): ScoreRank {
  let rank: ScoreRank = 'D';
  for (let i = 0; i < SCORE_RANK_THRESHOLDS.length; i++) {
    if (score >= SCORE_RANK_THRESHOLDS[i].minScore) {
      rank = SCORE_RANK_THRESHOLDS[i].rank;
    } else {
      break;
    }
  }
  return rank;
}
