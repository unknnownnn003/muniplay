import {
  GAUGE_GUILTY_DAMAGE_PERMILLE,
  GAUGE_JUDGE_WEIGHTS,
  SCORE_RANK_THRESHOLDS,
  type ScoreRank,
} from '../constants.js';
import type { TrackSkipMode } from '../options.js';
import {
  type SkillDeathPenaltyRule,
  type SkillGaugeRule,
  type SkillRuntime,
  type SkillRuntimePrecondition,
} from '../skills.js';
import {
  type ClearLamp,
  JudgeGrade,
  type JudgeGradeCounts,
  type JudgeTickCategory,
  type JudgeTimingSide,
} from '../types.js';

const MAX_SCORE = 1_010_000;
// NotesJudgeResultTableRecord score weights: Guilty 0, Attack 50, Justice 100, JC 101, JH 101.
const GRADE_WEIGHTS_NUM: readonly number[] = [0, 50, 100, 101, 101];
const SAFE_INT_NOTE_LIMIT = 8_000_000;
/** Gauge points are doubles in the executable; the crossing-from-zero epsilon is 0.0001. */
const GAUGE_ZERO_EPSILON = 0.0001;

/**
 * `Gauge.xml` fumen values, in hundredths of a gauge box (`100` = 1.00 box).
 *
 * The executable wraps each fumen value into a cumulative-threshold accessor (`0x45427d`):
 * `sum_{i < floor(value/100)} boxIncrement(i) + boxIncrement(floor(value/100)) * (value % 100)/100`.
 */
export interface GaugeConfig {
  /** Clear requirement (`Gauge.xml` `normGauge`, e.g. set 34 = `400` → 4 boxes = 60,000 points). */
  normGauge?: number;
  /** Maximum gauge (`Gauge.xml` `maxGauge`, e.g. set 34 = `1100`/`1200` → 11/12 boxes). */
  maxGauge?: number;
  /** Base-point pool (`Gauge.xml` `recoveryGauge`, `400` → 4 boxes = 60,000 points). */
  recoveryGauge?: number;
}

export type ResolvedGaugeConfig = Readonly<Required<GaugeConfig>>;

/**
 * Standard MATE gauge set 34 (`Gauge.xml`): `normGauge 400`, `recoveryGauge 400`,
 * `maxGauge 1100` for BASIC/ADVANCED/EXPERT and `1200` from MASTER.
 */
export function resolveDefaultGaugeConfig(difficulty = 3): ResolvedGaugeConfig {
  return resolveMapGaugeConfig(34, difficulty);
}

/** MapDataAreaInfo.gaugeName.id selects a Gauge.xml. Its fumen row depends on difficulty. */
export function resolveMapGaugeConfig(id: 31 | 32 | 34, difficulty: number): ResolvedGaugeConfig {
  return {
    normGauge: id === 31 ? 200 : id === 32 ? 300 : 400,
    maxGauge: (id === 34 ? 1100 : 900) + (difficulty >= 3 ? 100 : 0),
    recoveryGauge: 400,
  };
}

/** Standalone `ScoreTracker` default: gauge set 34 MASTER/ULTIMA/WORLD'S END. */
export const DEFAULT_GAUGE_CONFIG: ResolvedGaugeConfig = Object.freeze(resolveDefaultGaugeConfig(3));

/**
 * Gauge-box increments from `ScoreGaugeNumTableRecord.bin` (20 rows):
 * boxes 1..2 = 12,000; 3..8 = 18,000; 9..10 = 24,000; 11..20 = 30,000.
 * `Gauge.xml` `maxGauge` caps the boxes actually used (12 boxes = 240,000 in MATE).
 */
export const GAUGE_BOX_INCREMENTS: readonly number[] = Object.freeze([
  12_000, 12_000, 18_000, 18_000, 18_000, 18_000, 18_000, 18_000, 24_000, 24_000,
  30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000,
]);

/** Number of rows in `ScoreGaugeNumTableRecord` (the executable caps box lookups at 20). */
export const GAUGE_BOX_COUNT = GAUGE_BOX_INCREMENTS.length;

/** Cumulative gauge points at the top of each box (index 0 = 0, index 20 = 480,000). */
export const GAUGE_BOX_CUMULATIVE: readonly number[] = Object.freeze(
  GAUGE_BOX_INCREMENTS.reduce<number[]>((acc, inc) => {
    acc.push((acc.length > 0 ? acc[acc.length - 1] : 0) + inc);
    return acc;
  }, [0]),
);

/** Maximum reachable gauge with the default set 34 MASTER/ULTIMA/WORLD'S END config: 12 boxes. */
export const GAUGE_MAX_POINTS = 240_000;
/** Clear threshold with the default set 34 config (`normGauge 400` = 4 boxes = 60,000 points). */
export const GAUGE_DEFAULT_CLEAR_POINTS = 60_000;

/** Points required to fill the box currently being filled at `points` (`0x40672b`). */
export function gaugeBlockIncrement(points: number): number {
  const p = Number.isFinite(points) ? Math.max(0, points) : 0;
  for (let i = 0; i < GAUGE_BOX_COUNT; i++) {
    if (p < GAUGE_BOX_CUMULATIVE[i + 1]) return GAUGE_BOX_INCREMENTS[i];
  }
  return GAUGE_BOX_INCREMENTS[GAUGE_BOX_COUNT - 1];
}

/**
 * Cumulative point threshold for a `Gauge.xml` fumen value in hundredths of a box (`0x45427d`):
 * full boxes are summed from `ScoreGaugeNumTableRecord` and a fractional box adds proportionally
 * from the next increment. `400` → 60,000 points; `1100` → 210,000; `1200` → 240,000.
 */
export function gaugeThresholdPoints(fumenValue: number): number {
  const v = Number.isFinite(fumenValue) ? fumenValue : 0;
  if (v <= 0) return 0;
  const boxes = Math.floor(v / 100);
  const rem = v - boxes * 100;
  let sum = 0;
  const full = Math.min(boxes, GAUGE_BOX_COUNT);
  for (let i = 0; i < full; i++) sum += GAUGE_BOX_INCREMENTS[i];
  if (rem > 0) {
    const idx = Math.min(boxes, GAUGE_BOX_COUNT - 1);
    sum += (GAUGE_BOX_INCREMENTS[idx] * rem) / 100;
  }
  return sum;
}

/** Completed gauge boxes for `points` (`0x40672b`): max `k` with `cumulative[k] <= floor(points)`. */
export function gaugeStockBoxes(points: number): number {
  const p = Number.isFinite(points)
    ? Math.floor(Math.max(0, points))
    : 0;
  let k = 0;
  while (k < GAUGE_BOX_COUNT && p >= GAUGE_BOX_CUMULATIVE[k + 1]) k++;
  return k;
}

function normalizeGaugeConfig(config?: GaugeConfig | null, base?: ResolvedGaugeConfig): ResolvedGaugeConfig {
  const b = base ?? DEFAULT_GAUGE_CONFIG;
  if (!config) return b;
  const norm = config.normGauge;
  const max = config.maxGauge;
  const rec = config.recoveryGauge;
  return {
    normGauge: typeof norm === 'number' && Number.isFinite(norm) && norm > 0 ? norm : b.normGauge,
    maxGauge: typeof max === 'number' && Number.isFinite(max) && max > 0 ? max : b.maxGauge,
    recoveryGauge:
      typeof rec === 'number' && Number.isFinite(rec) && rec > 0 ? rec : b.recoveryGauge,
  };
}

function comparePrecondition(
  value: number,
  target: number,
  expressionType: number,
): boolean {
  switch (expressionType) {
    case 0:
      return true;
    case 1:
      return value >= target;
    case 2:
      return value === target;
    case 3:
      return value <= target;
    case 4:
      return value >= 1 && target >= 1 && value % target === 0;
    default:
      return false;
  }
}

/**
 * Exact integer score, ceiling deduction, combo, rank, lamp, TrackSkip, and
 * CHUNITHM MATE Clear Gauge tracker decoded from `chusanApp.exe` (SDHD 2.50.00).
 *
 * Gauge state mirrors the executable's player-gauge object:
 * - `rawGaugePoints` (`+0xd8`): base gauge without skill modifiers.
 * - `gaugePoints` (`+0xc8`): final gauge with `Skill.xml` modifiers (displayed / result gauge).
 * - `maxSkillGaugePoints` (`+0xd0`): highest final gauge reached (used by gaugeKeep / HUD).
 * Zero per-frame allocations.
 */
export class ScoreTracker {
  private totalCount = 0;
  private totalGaugeWeight = 0;
  private judgedCount = 0;
  private consumedGaugeWeight = 0;
  private weightedSum = 0;
  private weightedSumBig = 0n;
  private useBigInt = false;
  private cachedScore = 0;
  private cachedCeilingScore = MAX_SCORE;
  private cachedRank: ScoreRank = 'D';
  private combo = 0;
  private maxCombo = 0;
  private jhCombo = 0;
  private gaugePoints = 0;
  private rawGaugePoints = 0;
  private maxSkillGaugePoints = 0;
  private skillZeroFlag = false;
  private rawZeroFlag = false;
  private skill: SkillRuntime | null = null;
  private skillFailed = false;
  private finishedBonusApplied = false;
  private deferred = new Float64Array(0);
  private afterCount = 0;
  private beforeAfterPoints = 0;
  private remaining: number | undefined;
  private actions = 0;

  getSkillActionCount(): number { return this.actions; }

  getAfterSkillCount(): number { return this.skillFailed ? 0 : this.afterCount; }
  getBeforeAfterPoints(): number { return this.beforeAfterPoints; }
  getSkillRemaining(): number | undefined { return this.remaining; }

  private gaugeConfig: ResolvedGaugeConfig = DEFAULT_GAUGE_CONFIG;
  /** Base pool (`recoveryGauge` threshold, 60,000 for set 34). */
  private basePoolPoints = 60_000;
  /** Clear threshold (`normGauge` threshold, 60,000 for set 34). */
  private clearGaugePoints = 60_000;
  /** Maximum gauge (`maxGauge` threshold, 210,000/240,000). */
  private maxGaugePoints = 240_000;

  // Per-rule milestone state (mirrors the 0x60-byte SkillCtrlUnitData entries).
  private comboLast: Int32Array = new Int32Array(0);
  private jhComboLast: Int32Array = new Int32Array(0);
  private missLast: Int32Array = new Int32Array(0);

  private jhv = 0;
  private jcr = 0;
  private jus = 0;
  private atk = 0;
  private mis = 0;
  private fast = 0;
  private late = 0;

  constructor(
    totalCount: number,
    totalGaugeWeight: number,
    skill?: SkillRuntime | null,
    gaugeConfig?: GaugeConfig | null,
  ) {
    this.skill = skill ?? null;
    this.applyGaugeConfig(gaugeConfig);
    this.allocateRuleState();
    this.configure(totalCount, totalGaugeWeight);
  }

  private applyGaugeConfig(gaugeConfig?: GaugeConfig | null): void {
    this.gaugeConfig = normalizeGaugeConfig(gaugeConfig, DEFAULT_GAUGE_CONFIG);
    this.basePoolPoints = gaugeThresholdPoints(this.gaugeConfig.recoveryGauge);
    this.clearGaugePoints = gaugeThresholdPoints(this.gaugeConfig.normGauge);
    this.maxGaugePoints = gaugeThresholdPoints(this.gaugeConfig.maxGauge);
  }

  /** Replaces the gauge configuration (`Gauge.xml` fumen values) and resets the tracker. */
  setGaugeConfig(gaugeConfig?: GaugeConfig | null): void {
    this.applyGaugeConfig(gaugeConfig);
    this.reset();
  }

  getGaugeConfig(): ResolvedGaugeConfig {
    return this.gaugeConfig;
  }

  private allocateRuleState(): void {
    const n = this.skill ? this.skill.rules.length : 0;
    if (this.comboLast.length !== n) {
      this.deferred = new Float64Array(n);
      this.comboLast = new Int32Array(n);
      this.jhComboLast = new Int32Array(n);
      this.missLast = new Int32Array(n);
    } else {
      this.comboLast.fill(0);
      this.jhComboLast.fill(0);
      this.missLast.fill(0);
    }
  }

  configure(totalCount: number, totalGaugeWeight: number): void {
    this.totalCount = Math.max(0, totalCount);
    this.totalGaugeWeight = Math.max(0, totalGaugeWeight);
    this.useBigInt = this.totalCount > SAFE_INT_NOTE_LIMIT;
    this.reset();
  }

  /** Replaces the active skill (resets the gauge tracker state). */
  setSkill(skill: SkillRuntime | null): void {
    this.skill = skill ?? null;
    this.allocateRuleState();
    this.reset();
  }

  getSkill(): SkillRuntime | null {
    return this.skill;
  }

  reset(): void {
    this.judgedCount = 0;
    this.consumedGaugeWeight = 0;
    this.weightedSum = 0;
    this.weightedSumBig = 0n;
    this.cachedScore = 0;
    this.cachedCeilingScore = MAX_SCORE;
    this.cachedRank = 'D';
    this.combo = 0;
    this.maxCombo = 0;
    this.jhCombo = 0;
    this.gaugePoints = 0;
    this.rawGaugePoints = 0;
    this.maxSkillGaugePoints = 0;
    this.skillZeroFlag = false;
    this.rawZeroFlag = false;
    this.skillFailed = false;
    this.finishedBonusApplied = false;
    this.actions = this.afterCount = this.beforeAfterPoints = 0;
    this.deferred.fill(0);
    const skill = this.skill;
    this.remaining = skill?.useLimit && skill.counterType === 2
      ? Math.min(999, Math.max(0, skill.useNum)) : undefined;
    this.comboLast.fill(0);
    this.jhComboLast.fill(0);
    this.missLast.fill(0);
    this.jhv = 0;
    this.jcr = 0;
    this.jus = 0;
    this.atk = 0;
    this.mis = 0;
    this.fast = 0;
    this.late = 0;
    // db663d: only scene 1 contributes points on entry, even though all types 0..3 enqueue.
    if (skill) {
      let hundredths = 0;
      for (let i = 0; i < skill.rules.length; i++) {
        const rule = skill.rules[i];
        if (rule.scene === 1 && this.evaluatePreconditions(rule)) hundredths += rule.valueAddRaw;
      }
      if (hundredths) this.applySkillGroup(hundredths);
    }
  }

  // d02a64 / d03665 sum signed hundredths. 7f1660 converts once, then
  // bb8390 applies the same zero crossing and cap as ordinary judgements.
  private applySkillGroup(hundredths: number): void {
    let out = this.gaugePoints + (hundredths | 0) * 0.01;
    if (this.gaugePoints === 0 && out > 0) out += GAUGE_ZERO_EPSILON;
    this.gaugePoints = Math.max(0, Math.min(this.maxGaugePoints, out));
    this.skillZeroFlag = this.gaugePoints === 0;
    if (this.gaugePoints > this.maxSkillGaugePoints) this.maxSkillGaugePoints = this.gaugePoints;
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

  /** Count of judgements with grade `<= resultId` (Guilty=0 .. JusticeHeaven=4). */
  private countAtMost(resultId: number): number {
    switch (resultId) {
      case 0:
        return this.mis;
      case 1:
        return this.mis + this.atk;
      case 2:
        return this.mis + this.atk + this.jus;
      case 3:
        return this.mis + this.atk + this.jus + this.jcr;
      case 4:
        return this.mis + this.atk + this.jus + this.jcr + this.jhv;
      default:
        return 0;
    }
  }

  /**
   * `preconditionB` / `preconditionB2` evaluation (`0xc65bd0` + `0xc65c50`). `targetType 12`
   * compares the current/final score against `targetNum` using `expressionType`
   * (`0` always, `1` >=, `2` ==, `3` <=, `4` divisible).
   */
  private evaluateOnePrecondition(pre: SkillRuntimePrecondition): boolean {
    let value: number;
    switch (pre.targetType) {
      case 5:
        value = this.judgedCount;
        break;
      case 6:
        value = Math.max(0, this.totalCount - this.judgedCount);
        break;
      case 8:
        value = this.combo;
        break;
      case 12:
        value = this.cachedScore;
        break;
      case 15:
        value = gaugeStockBoxes(this.gaugePoints);
        break;
      default:
        return false;
    }
    return comparePrecondition(value, pre.targetNum, pre.expressionType);
  }

  private evaluatePreconditions(rule: SkillGaugeRule): boolean {
    const p1 = rule.precondition;
    const p2 = rule.precondition2;
    const r1 = p1 ? this.evaluateOnePrecondition(p1) : true;
    if (!p2) return r1;
    const r2 = this.evaluateOnePrecondition(p2);
    if (rule.logicalType === 1) return r1 && r2;
    if (rule.logicalType === 2) return r1 || r2;
    return r1 && r2;
  }

  /**
   * Evaluates one `gaugeAssist` rule for a judgement event (`0xbb5d20`).
   * Milestone state is updated before the judge-result filter, matching the executable.
   */
  private isRuleTriggered(rule: SkillGaugeRule, idx: number, grade: JudgeGrade): boolean {
    let triggered = false;
    const missEvery = rule.missEvery;
    if (missEvery > 0) {
      const cnt = this.mis;
      let prev = this.missLast[idx];
      if (prev > cnt) prev = 0;
      if (Math.floor(cnt / missEvery) > Math.floor(prev / missEvery)) {
        this.missLast[idx] = cnt;
        triggered = true;
      }
    }
    const jhEvery = rule.jhComboEvery;
    if (jhEvery > 0) {
      const cnt = this.jhCombo;
      let prev = this.jhComboLast[idx];
      if (prev > cnt) this.jhComboLast[idx] = prev = 0;
      if (Math.floor(cnt / jhEvery) > Math.floor(prev / jhEvery)) {
        this.jhComboLast[idx] = cnt;
        triggered = true;
      }
    }
    const comboEvery = rule.comboEvery;
    if (comboEvery > 0) {
      const cnt = this.combo;
      let prev = this.comboLast[idx];
      if (prev > cnt) this.comboLast[idx] = prev = 0;
      if (Math.floor(cnt / comboEvery) > Math.floor(prev / comboEvery)) {
        this.comboLast[idx] = cnt;
        triggered = true;
      }
    }
    if (rule.judgeAlways) triggered = true;

    // `notesTypes` gate (`0x401e60`): an empty list never matches, so the rule relies only on
    // its timing milestones (e.g. Combo Extend 100 combo). A list containing All (id 8) always
    // matches and opens the notesPos + judge-result filter path, which triggers by itself
    // (e.g. Gauge Boost on every Attack-or-better judgement). A failed judge-result filter
    // preserves any milestone trigger already raised above.
    const notesTypesMatch = rule.notesTypes.length > 0 && rule.notesTypes.includes(8);
    if (notesTypesMatch) {
      let posMatch = true;
      if (rule.notesPos === 1) posMatch = this.judgedCount === 1;
      else if (rule.notesPos === 2) posMatch = this.judgedCount === this.totalCount;
      if (posMatch && this.judgeFilterMatches(rule, grade)) triggered = true;
    }
    return triggered;
  }

  private judgeFilterMatches(rule: SkillGaugeRule, grade: JudgeGrade): boolean {
    const range = rule.resultRange;
    if (range === 0) return true;
    const id = rule.resultId;
    if (id < 0 || id > 4 || grade < 0 || grade > 4) return false;
    if (range === 1) return grade >= id;
    if (range === 2) return grade === id;
    if (range === 3) return grade <= id;
    return false;
  }

  private deathPenaltyTriggered(dp: SkillDeathPenaltyRule, eligible: boolean, outGauge: number): boolean {
    if (eligible && this.countAtMost(dp.resultId) >= dp.count) return true;
    // bb5c92..bb5cb5 also tests exhaustion independently of the grade gate.
    if (dp.enableSkillCounterZero && this.remaining === 0) return true;
    if (dp.enableGaugeNum) {
      const thr = gaugeThresholdPoints(dp.gaugeNum);
      // Wrapper box count is floor(gaugeNum/100); 0 boxes compares against <= 0.
      const boxes = Math.floor(dp.gaugeNum / 100);
      if (boxes === 0) {
        if (outGauge <= 0) return true;
      } else if (outGauge < thr) {
        return true;
      }
    }
    // bb5c19..bb5c4c uses the best streak still attainable and the score lost.
    if (dp.enablePossibleMaxComboNum && this.mis > 0) {
      const possible = Math.max(this.maxCombo, this.combo + this.totalCount - this.judgedCount);
      if (possible < dp.possibleMaxComboNum) return true;
    }
    if (dp.enableLostScoreNum && this.getCeilingDeduction() >= dp.lostScoreNum) return true;
    return false;
  }

  /**
   * Applies one counted judgement to score, combo, raw gauge and skill-modified final gauge.
   *
   * `gaugeWeight` is the 50/100 note-type weight from the chart parser (Hold/Slide ticks weigh
   * 50, all others 100).
   */
  record(
    grade: JudgeGrade,
    timingSide: JudgeTimingSide,
    category: JudgeTickCategory,
    gaugeWeight: number,
  ): void {
    if (this.skillFailed) return;
    this.judgedCount++;
    this.consumedGaugeWeight += gaugeWeight;
    const w = GRADE_WEIGHTS_NUM[grade] ?? 0;
    if (!this.useBigInt) {
      this.weightedSum += w;
    } else {
      this.weightedSumBig += BigInt(w);
    }
    this.recomputeCachedScores();

    // bb0f90 / bb0fe0 saturate both streaks, independently of grade totals.
    if (grade !== JudgeGrade.GUILTY && this.combo < 99_999) this.combo++;
    switch (grade) {
      case JudgeGrade.JUSTICE_HEAVEN:
        this.jhv++;
        if (this.jhCombo < 99_999) this.jhCombo++;
        break;
      case JudgeGrade.JUSTICE_CRITICAL:
        this.jcr++;
        break;
      case JudgeGrade.JUSTICE:
        this.jus++;
        break;
      case JudgeGrade.ATTACK:
        this.atk++;
        break;
      case JudgeGrade.GUILTY:
        this.mis++;
        this.combo = 0;
        this.jhCombo = 0;
        break;
    }

    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }

    if (timingSide === 'FAST') this.fast++;
    else if (timingSide === 'LATE') this.late++;

    // ---- Base gauge delta (no skill modifiers), using the final gauge's active box for Guilty.
    const prevFinal = this.gaugePoints;
    const weightFrac = gaugeWeight / 100;
    let baseDelta: number;
    if (grade === JudgeGrade.GUILTY) {
      // bb89e3 takes the smaller signed damage of the current box and box 1.
      baseDelta =
        gaugeBlockIncrement(prevFinal) * (GAUGE_GUILTY_DAMAGE_PERMILLE / 100) * weightFrac;
    } else {
      const jw = GAUGE_JUDGE_WEIGHTS[grade] ?? 0;
      baseDelta =
        this.totalGaugeWeight > 0
          ? ((this.basePoolPoints / (this.totalGaugeWeight * 0.01)) * weightFrac * jw) * 0.01
          : 0;
    }

    // ---- Raw gauge (`+0xd8`, no skills).
    // bb84a7 repeats bb8920 with +d8. The skill path uses +c8 (bb88d0).
    const rawDelta = baseDelta < 0
      ? gaugeBlockIncrement(this.rawGaugePoints) * (GAUGE_GUILTY_DAMAGE_PERMILLE / 100) * weightFrac
      : baseDelta;
    let raw = this.rawGaugePoints + rawDelta;
    if (this.rawZeroFlag && raw > 0) {
      raw += GAUGE_ZERO_EPSILON;
      this.rawZeroFlag = false;
    }
    if (raw < 0) raw = 0;
    else if (raw > this.maxGaugePoints) raw = this.maxGaugePoints;
    this.rawGaugePoints = raw;
    if (raw <= 0) this.rawZeroFlag = true;
    // bb84eb clamps both accumulators before bb96fd computes the final one.
    if (prevFinal <= 0) this.skillZeroFlag = true;

    // ---- Final gauge (`+0xc8`, SkillPlaying.update 0xbb51e0).
    const skill = this.skill;
    let out: number;
    if (!skill) {
      out = prevFinal + baseDelta;
    } else {
      let sum = 0;
      let noAdd = false;
      const rules = skill.rules;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (rule.endOfSong) continue;
        if (rule.scene !== 0 && rule.scene !== 2) continue;
        if (!this.evaluatePreconditions(rule)) continue;
        if (!this.isRuleTriggered(rule, i, grade)) continue;
        this.actions++; // bb5348
        let ruleVal = rule.valueAdd;
        if (rule.hasRate) ruleVal += rule.rate * baseDelta - baseDelta;
        if (rule.scene === 2) {
          this.deferred[i] += ruleVal; // bb642f -> bb4eff
          continue;
        }
        sum += ruleVal;
        if (rule.notesGaugeNoAdd) noAdd = true;
      }
      if (!noAdd && baseDelta >= 0) sum += baseDelta;

      // damageGuard: scales negative deltas only and never increases damage magnitude.
      let dmg = baseDelta < 0 ? baseDelta : 0;
      const guards = skill.guards;
      if (baseDelta < 0 && guards.length > 0) {
        for (let i = 0; i < guards.length; i++) {
          const g = guards[i];
          if (g.precondition && !this.evaluateOnePrecondition(g.precondition)) continue;
          if (g.notesTypes.length > 0 && !g.notesTypes.includes(8)) continue;
          this.actions++; // bb5486
          const guarded = g.damageRate * baseDelta;
          if (guarded > dmg) dmg = guarded;
        }
      }

      out = prevFinal + sum + dmg;

      // gaugeKeep: floor protection once the threshold box has been reached (`+0x138`).
      const keeps = skill.keeps;
      for (let i = 0; i < keeps.length; i++) {
        const keep = keeps[i];
        if (keep.gaugeNum <= 0) continue;
        const thr = gaugeThresholdPoints(keep.gaugeNum);
        if (this.maxSkillGaugePoints >= thr && out < thr) {
          this.actions++; // bb5571
          out = thr;
        }
      }

      // deathPenalty (`+0x144`): forces the final gauge to 0 and ends the song.
      const penalties = skill.deathPenalties;
      for (let i = 0; i < penalties.length; i++) {
        const penalty = penalties[i];
        const eligible = grade <= penalty.resultId && penalty.resultId <= 4;
        if (eligible && this.remaining) this.remaining--; // bb5c64..bb5c87
        const failed = this.deathPenaltyTriggered(penalty, eligible, out);
        if (eligible || failed) this.actions++; // bb5c6f, bb55eb
        if (failed) {
          out = 0;
          this.skillFailed = true;
          // bb55f4 continues through the remaining penalty records on this judgement.
        }
      }
    }

    // ---- Epsilon, clamp and max tracking (`0xbb96d0` + `0xbb8710`).
    if (this.skillZeroFlag && out > 0) {
      out += GAUGE_ZERO_EPSILON;
      this.skillZeroFlag = false;
    }
    if (out < 0) out = 0;
    else if (out > this.maxGaugePoints) out = this.maxGaugePoints;
    this.gaugePoints = out;
    if (out <= 0) this.skillZeroFlag = true;
    if (out > this.maxSkillGaugePoints) this.maxSkillGaugePoints = out;

    if (!this.skillFailed && this.judgedCount >= this.totalCount) {
      this.applyEndOfSongBonuses();
    }
  }

  /** Applies `timing.scene = 3` end-of-song bonuses gated by `preconditionB` score ranks. */
  private applyEndOfSongBonuses(): void {
    if (this.finishedBonusApplied) return;
    this.finishedBonusApplied = true;
    this.beforeAfterPoints = this.gaugePoints;
    const skill = this.skill;
    if (!skill || this.skillFailed) return;
    const rules = skill.rules;
    let hundredths = 0;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule.scene !== 2 && !rule.endOfSong) continue;
      if (!this.evaluatePreconditions(rule)) continue;
      // db755a..db762c: an award adds the flat value to the accumulated hundredths.
      // Scene 3 always includes it once. Award 2 needs a multiplayer chain (bbaf70).
      const award = rule.award;
      const earned = this.totalCount > 0 && this.mis === 0 &&
        (award === 1 || (this.atk === 0 && (award === 3 || (award === 4 && this.jus === 0))));
      let value = Math.trunc(this.deferred[i] * 100);
      if (rule.endOfSong || earned) value += Math.trunc(rule.valueAddRaw);
      if (!value) continue;
      this.afterCount++;
      hundredths += value;
    }
    if (this.afterCount) this.applySkillGroup(hundredths);
  }

  /** Applies end-of-song bonuses when the chart ends (no-op when already applied). */
  finalize(): void {
    if (this.judgedCount >= this.totalCount) this.applyEndOfSongBonuses();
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

  /** Final Clear Gauge points with skills applied (`+0xc8`). */
  getGaugePoints(): number {
    return Math.round(this.gaugePoints * 10_000) / 10_000;
  }

  /** Raw Clear Gauge points without skills (`+0xd8`). */
  getRawGaugePoints(): number {
    return Math.round(this.rawGaugePoints * 10_000) / 10_000;
  }

  /** Skill contribution reported as the result `recover` field (`0xbb9060`). */
  getSkillRecoverPoints(): number {
    const skill = this.skill;
    if (!skill) return 0;
    const numericId = Number(skill.id);
    if (!Number.isFinite(numericId) || numericId <= 0) return 0;
    return Math.trunc(this.gaugePoints) - Math.trunc(this.rawGaugePoints);
  }

  /** Completed gauge boxes (`gaugeStockNum` in the result data). */
  getStockBoxes(): number {
    return gaugeStockBoxes(this.gaugePoints);
  }

  /** Maximum gauge points allowed by the active `Gauge.xml` `maxGauge`. */
  getMaxGaugePoints(): number {
    return this.maxGaugePoints;
  }

  /** Clear threshold points derived from `Gauge.xml` `normGauge`. */
  getClearGaugePoints(): number {
    return this.clearGaugePoints;
  }

  /** Gauge normalized to the `recoveryGauge` base pool (`gaugePoints / pool`; 1.0 = clear pool). */
  getGauge(): number {
    if (this.basePoolPoints <= 0) return 0;
    return Math.round((this.gaugePoints / this.basePoolPoints) * 1e6) / 1e6;
  }

  isSkillFailed(): boolean {
    return this.skillFailed;
  }

  /** `isClear` (`0xbb9200`): `trunc(gauge * 100) >= trunc(clearThreshold * 100)`. */
  isCleared(): boolean {
    if (this.skillFailed) return false;
    return (
      Math.trunc(this.gaugePoints * 100) >=
      Math.trunc(this.clearGaugePoints * 100)
    );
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
    if (this.skillFailed || this.totalCount === 0) return 'NONE';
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

  /** bb571d clears the final gauge and marks failure on an arcade skip. */
  checkArcadeSkip(mode: TrackSkipMode, bestScore = 0): boolean {
    if (mode === 'OFF' || mode === 'BORDER' || mode === 'FC' || mode === 'AJ' || mode === 'AJC') return false;
    if (this.skillFailed || !this.isTrackSkipped(mode, bestScore)) return false;
    this.gaugePoints = 0;
    this.skillFailed = true;
    return true;
  }

  isTrackSkipped(mode: TrackSkipMode, bestScore = 0): boolean {
    if (mode === 'OFF') return false;
    const ceil = this.getCeilingScore();
    switch (mode) {
      case 'BEST':
        return ceil < bestScore;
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
        // Unreachable clear threshold even with all remaining ticks at JCR.
        const remainingWeight =
          this.totalGaugeWeight > 0
            ? Math.max(0, this.totalGaugeWeight - this.consumedGaugeWeight) / this.totalGaugeWeight
            : 0;
        const rate = this.skillEffectiveRate();
        return (
          this.gaugePoints + this.basePoolPoints * remainingWeight * rate <
          this.clearGaugePoints
        );
      }
      default:
        return false;
    }
  }

  private skillEffectiveRate(): number {
    const skill = this.skill;
    if (!skill) return 1;
    for (let i = 0; i < skill.rules.length; i++) {
      const r = skill.rules[i];
      if (!r.endOfSong && r.hasRate) return r.rate;
    }
    return 1;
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

