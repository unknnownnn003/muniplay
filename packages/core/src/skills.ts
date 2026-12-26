/**
 * Character / skill modifiers for the Clear Gauge (`Skill.xml` in SDHD 2.50.00).
 *
 * The mechanics below are decoded from `chusanApp.exe` (SDHD 2.50.00) plus `Skill.xml` /
 * `Gauge.xml` / `*TableRecord.bin`:
 *
 * - Growth values (`rateGrowthAddGauge`, `valueGrowthAddGauge`, `growthDamageRate`) are stepped
 *   by `growthExLv` breakpoints (`0xbb3460`): grade 1 is the base value, grade 2 adds the first
 *   growth entry once, band `i` covers grades `[lower, upper - 1]` and saturates at
 *   `upper - lower` increments once `grade >= upper`. The last band saturates at level 999.
 * - `timing.notesJudgeResultRange` / `notesJudgeResultID` (`0xbb60f7`):
 *   `0` = all grades, `1` = `grade >= id`, `2` = `grade == id`, `3` = `grade <= id`
 *   (grade ids: Guilty 0, Attack 1, Justice 2, JusticeCritical 3, JusticeHeaven 4).
 * - `comboNum` / `jhComboNum` / `missNum` are milestone triggers: the rule fires once when
 *   `floor(counter / N)` increases (`state+0x24`, `state+0x20`, `state+0x30`). `combo` counts
 *   every non-Guilty judgement and resets on Guilty; `jhCombo` counts JusticeHeaven judgements
 *   since the last Guilty; `missNum` counts Guilty judgements.
 * - A rate rule contributes `(rate - 1) * baseDelta + valueAdd`; the caller adds `baseDelta`
 *   once unless a triggered rule sets `notesGaugeNoAdd`. Rates are `rateAddGauge / 10000`
 *   (17500 = 175 %), flat values are `valueAddGauge / 100` points.
 * - `timing.scene`: `0` = per judgement, `1` = ignored by the judgement evaluator, `2` =
 *   accumulated (`0xbb4e50`), `3` = end-of-song bonus gated by `preconditionB` / `preconditionB2`
 *   (`logicalType` 1 = AND, 2 = OR; `targetType 12` compares the final score).
 * - `deathPenalty` (substance type 3, `0xbb5b90`): counts judgements with `grade <= id`
 *   (`countNum`), or triggers on gauge / combo / lost-score conditions, and forces the final
 *   gauge to `0` and ends the song (`gaugeState+0x2a8`).
 * - `damageGuard` (substance type 2, `0xbb58d0`): scales Guilty/negative gauge deltas by the
 *   graded `damageRate / 100` (only reduces damage magnitude).
 * - `gaugeKeep` (substance type 1): floor protection to the `gaugeNum` box threshold once that
 *   threshold has been reached.
 *
 * All numeric values in the XML are hundredths: gauge points are `valueAddGauge / 100`, rates
 * are `rateAddGauge / 10000`, and gauge boxes are configured in hundredths of a box.
 */

import type { JudgeTickCategory } from './types.js';

export type SkillJudgementThreshold = 'ALL' | 'ATTACK_UP' | 'JCR_ONLY' | 'JUSTICE_DOWN';

/** Internal judge grade ids (`NotesJudgeResultTableRecord` order). */
export const SKILL_JUDGE_RESULT_ID = Object.freeze({
  GUILTY: 0,
  ATTACK: 1,
  JUSTICE: 2,
  JUSTICE_CRITICAL: 3,
  JUSTICE_HEAVEN: 4,
} as const);

/** `timing.scene` value used for end-of-song (result screen) gauge bonuses. */
export const SKILL_SCENE_END = 3;

/** Base gauge points earned by an all-Justice-Critical chart without any skill (4 boxes). */
export const GAUGE_BASE_POINTS = 60_000;

export interface SkillPreconditionData {
  readonly use?: boolean;
  readonly targetType?: number;
  readonly targetNum?: number;
  readonly expressionType?: number;
}

export interface SkillGaugeAssistData {
  rateAddGauge?: number;
  rateGrowthAddGauge?: readonly number[];
  valueAddGauge?: number;
  valueGrowthAddGauge?: readonly number[];
  notesGaugeNoAdd?: boolean;
  useNumNoAccess?: boolean;
  useNumChgValue?: number;
  logicalType?: number;
  preconditionB?: SkillPreconditionData | null;
  preconditionB2?: SkillPreconditionData | null;
  timing?: {
    scene?: number;
    useSection?: boolean;
    missNum?: number;
    jhComboNum?: number;
    comboNum?: number;
    chainNum?: number;
    chainCut?: boolean;
    award?: number;
    gaugeNum?: number;
    time?: number;
    ratio?: number;
    judgeAlways?: boolean;
    notesPos?: number;
    notesJudgeResultRange?: number;
    /** Legacy string (`Guilty` .. `JusticeHeaven`, `Invalid`). */
    notesJudgeResult?: string;
    /** Integer judge result id (0..4, -1 = Invalid). */
    notesJudgeResultId?: number;
    notes?: readonly string[];
  };
}

export interface SkillDamageGuardData {
  damageRate?: number;
  growthDamageRate?: readonly number[];
  notes?: readonly string[];
  notesTypes?: readonly string[];
  useNumNoAccess?: boolean;
  preconditionB?: SkillPreconditionData | null;
}

export interface SkillDeathPenaltyData {
  notesJudgeResult?: string;
  notesJudgeResultId?: number;
  countNum?: number;
  enableGaugeNum?: boolean;
  gaugeNum?: number;
  enablePossibleMaxComboNum?: boolean;
  possibleMaxComboNum?: number;
  enableLostScoreNum?: boolean;
  lostScoreNum?: number;
  enableSkillCounterZero?: boolean;
}

export interface SkillSubstanceData {
  type?: number;
  gaugeAssist?: SkillGaugeAssistData | null;
  gaugeKeep?: {
    gaugeNum?: number;
    section?: { rateSetting?: boolean; startPos?: number; endPos?: number } | null;
  } | null;
  damageGuard?: SkillDamageGuardData | null;
  deathPenalty?: SkillDeathPenaltyData | null;
}

export interface SkillDefinition {
  readonly id: string;
  readonly dataName?: string;
  readonly description?: string;
  readonly descriptions?: readonly string[];
  readonly categoryId?: number;
  readonly skillVersion?: number;
  readonly name: string;
  readonly category: string;
  readonly maxLv: number;
  readonly growthExLv?: readonly number[];
  readonly counterType?: number;
  readonly useLimit?: boolean;
  readonly useNum?: number;
  readonly substances: readonly SkillSubstanceData[];
}

export interface SkillRuntimePrecondition {
  readonly use: boolean;
  readonly targetType: number;
  readonly targetNum: number;
  readonly expressionType: number;
}

export interface SkillGaugeRule {
  /** Effective rate multiplier (`rateAddGauge / 10000`, growth applied). `0` when no rate rule. */
  readonly rate: number;
  readonly hasRate: boolean;
  /** Effective raw `rateAddGauge` after growth (17500 = 175.00 %). */
  readonly rateRaw: number;
  /** Effective flat gauge points per trigger (`valueAddGauge / 100`, growth applied). */
  readonly valueAdd: number;
  /** Raw effective `valueAddGauge` after growth (100 = +1 gauge point). */
  readonly valueAddRaw: number;
  /** `0` all, `1` >= id, `2` == id, `3` <= id. */
  readonly resultRange: number;
  readonly resultId: number;
  /** Milestone every N combo / JH-combo / Guilty judgements (`0` = disabled). */
  readonly comboEvery: number;
  readonly jhComboEvery: number;
  readonly missEvery: number;
  readonly notesGaugeNoAdd: boolean;
  readonly judgeAlways: boolean;
  /** `timing.notesPos`: `0` any, `1` first judgement, `2` last judgement. */
  readonly notesPos: number;
  /** Skill type StringIDs (`8` = All wildcard). */
  readonly notesTypes: readonly number[];
  readonly precondition: SkillRuntimePrecondition | null;
  readonly precondition2: SkillRuntimePrecondition | null;
  readonly logicalType: number;
  readonly useNumNoAccess: boolean;
  readonly useNumChgValue: number;
  /** `timing.scene` (`0` per judgement, `3` end of song). */
  readonly scene: number;
  /** Optional scene 2 award. Older replays omit this field. */
  readonly award?: number;
  readonly endOfSong: boolean;
  /** Legacy aliases kept for callers written against the earlier runtime shape. */
  readonly threshold: SkillJudgementThreshold;
  readonly comboHeavenOnly: boolean;
  readonly endMinScore: number;
  readonly endExactScore: boolean;
}

export interface SkillDamageGuardRule {
  /** Effective `damageRate / 100` after growth (`1` = full damage). */
  readonly damageRate: number;
  readonly damageRateRaw: number;
  readonly notesTypes: readonly number[];
  readonly precondition: SkillRuntimePrecondition | null;
  readonly useNumNoAccess: boolean;
}

export interface SkillDeathPenaltyRule {
  readonly mode: 'GUILTY' | 'JUSTICE_DOWN' | 'NONE';
  /** Judge result id threshold: grades `<= resultId` count (`-1` = disabled). */
  readonly resultId: number;
  readonly count: number;
  readonly enableGaugeNum: boolean;
  readonly gaugeNum: number;
  readonly enablePossibleMaxComboNum: boolean;
  readonly possibleMaxComboNum: number;
  readonly enableLostScoreNum: boolean;
  readonly lostScoreNum: number;
  readonly enableSkillCounterZero: boolean;
}

export interface SkillGaugeKeepRule {
  /** Threshold in hundredths of a box (`100` = 1 box). */
  readonly gaugeNum: number;
  readonly rateSetting: boolean;
  readonly startPos: number;
  readonly endPos: number;
}

export interface SkillDeathPenalty {
  readonly mode: 'GUILTY' | 'JUSTICE_DOWN';
  readonly count: number;
}

export interface SkillRuntime {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly grade: number;
  readonly description?: string;
  readonly categoryId?: number;
  readonly skillVersion?: number;
  readonly rules: readonly SkillGaugeRule[];
  readonly guards: readonly SkillDamageGuardRule[];
  readonly keeps: readonly SkillGaugeKeepRule[];
  readonly deathPenalties: readonly SkillDeathPenaltyRule[];
  /** First effective `damageGuard.damageRate / 100` (`1` = full damage). */
  readonly damageScale: number;
  readonly deathPenalty: SkillDeathPenalty | null;
  readonly counterType: number;
  readonly useLimit: boolean;
  readonly useNum: number;
  /** HUD icon family matching the extracted `skill_data_00.png` crops. */
  readonly hudSkill:
    | 'none'
    | 'boost'
    | 'combo'
    | 'hard'
    | 'brave'
    | 'absolute'
    | 'catastrophy';
}

/**
 * Evaluates a skill growth field at `grade` (`0xbb3460`).
 *
 * `base + Σ growth[i] * count_i` where band `i` spans `[lower, upper)` with `lower` starting at
 * grade 2, `upper = growthExLv[i]` (or 999 when absent), and `count_i` is
 * `grade - lower + 1` inside the band or `upper - lower` once `grade >= upper`.
 */
export function evaluateSkillGrowth(
  grade: number,
  base: number,
  growth: readonly number[] | undefined,
  growthExLv: readonly number[] | undefined,
): number {
  if (!growth || growth.length === 0 || grade < 2) return base;
  let total = base;
  let lower = 2;
  const level = Math.floor(grade);
  for (let i = 0; i < growth.length; i++) {
    const upper = growthExLv && i < growthExLv.length ? growthExLv[i] : 999;
    if (lower < 2) lower += 2;
    // Mirror the executable's `cmovae`: an upper bound below the band start falls back to 999.
    const hi = upper >= lower ? upper : 999;
    let count = 0;
    if (level >= hi) count = hi - lower;
    else if (level >= lower) count = level - lower + 1;
    total += count * growth[i];
    lower = upper;
  }
  return total;
}

/** Maps a `notesJudgeResult` name (`Guilty` .. `JusticeHeaven`, `Invalid`) to its id (0..4, -1). */
export function judgeResultIdFromName(name: string | undefined | null): number {
  switch (name) {
    case 'Guilty':
      return 0;
    case 'Attack':
      return 1;
    case 'Justice':
      return 2;
    case 'JusticeCritical':
      return 3;
    case 'JusticeHeaven':
      return 4;
    default:
      return -1;
  }
}

/** `timing.notesJudgeResultRange` / `notesJudgeResultID` filter (`0xbb60f7`). */
export function matchesJudgeResultRange(range: number, resultId: number, grade: number): boolean {
  if (range === 0) return true;
  // The executable compares raw bytes against the 5-entry judge table; an invalid id fails.
  if (resultId < 0 || resultId > 4 || grade < 0 || grade > 4) return false;
  if (range === 1) return grade >= resultId;
  if (range === 2) return grade === resultId;
  if (range === 3) return grade <= resultId;
  return false;
}

function toPrecondition(p: SkillPreconditionData | null | undefined): SkillRuntimePrecondition | null {
  if (!p || !p.use) return null;
  return {
    use: true,
    targetType: p.targetType ?? 0,
    targetNum: p.targetNum ?? 0,
    expressionType: p.expressionType ?? 0,
  };
}

function normalizeNotesTypes(list: readonly string[] | undefined): readonly number[] {
  if (!list || list.length === 0) return [];
  const out: number[] = [];
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v === 'All' || v === 'all') {
      out.push(8);
      continue;
    }
    const mapped = SKILL_NOTES_TYPE_ID[v as keyof typeof SKILL_NOTES_TYPE_ID];
    if (mapped !== undefined) out.push(mapped);
  }
  return out;
}

/** `StringID` enum ids used by `notesTypes` (`NotesSkillTypeTableRecord`, 8 = All wildcard). */
export const SKILL_NOTES_TYPE_ID = Object.freeze({
  Tap: 1,
  Hold: 2,
  Slide: 3,
  Air: 4,
  Chara: 5,
  AirHold: 6,
  Flick: 7,
  AirAction: 8,
  All: 8,
  Mine: 9,
});

function resolveThreshold(result: string | undefined, range: number): SkillJudgementThreshold {
  const r = range ?? 0;
  if (result === 'Attack' && r === 1) return 'ATTACK_UP';
  if (result === 'JusticeCritical' && r === 1) return 'JCR_ONLY';
  if (result === 'Justice' && r === 3) return 'JUSTICE_DOWN';
  return 'ALL';
}

function resolveHudSkill(
  def: Pick<SkillDefinition, 'id' | 'category' | 'name'>,
  rules: readonly SkillGaugeRule[],
  deathPenalty: SkillDeathPenalty | null,
  hasComboRule: boolean,
): SkillRuntime['hudSkill'] {
  const id = def.id.padStart(6, '0');
  if (id === '100010' || id === '100011' || id === '100012' || id === '100013') {
    // 真・限界突破の証 carries a Guilty death penalty (HARD icon); the others are boost/campaign.
    if (id === '100011') return 'hard';
    return 'boost';
  }
  if (id === '104000') return 'boost';
  if (id === '104001') return 'combo';
  if (id === '104005') return 'brave';
  if (id === '104006') return 'absolute';
  if (id === '104007') return 'catastrophy';
  if (id === '104002' || id === '104003' || id === '104004') return 'hard';
  const category = def.category.toLowerCase();
  if (category.includes('boost') || category.includes('limitbreak')) return 'boost';
  if (category.includes('combo')) return 'combo';
  if (category.includes('catastr')) return 'catastrophy';
  if (category.includes('absolute')) return 'absolute';
  if (category.includes('emblem') || category.includes('brave')) return 'brave';
  if (category.includes('judge')) return 'hard';
  if (deathPenalty) return 'hard';
  if (hasComboRule) return 'combo';
  if (rules.some((r) => r.hasRate)) return 'boost';
  return 'none';
}

/**
 * Compiles a `SkillDefinition` at a given grade into the flat runtime structure consumed by
 * `ScoreTracker` (zero allocations per judgement).
 */
export function buildSkillRuntime(
  def: SkillDefinition | null | undefined,
  grade = 1,
  fallbackHudSkill?: SkillRuntime['hudSkill'],
): SkillRuntime | null {
  if (!def) return null;
  const safeGrade = Math.max(1, Math.min(def.maxLv || 1, Math.floor(Number.isFinite(grade) ? grade : 1)));
  const growthExLv = def.growthExLv;
  const rules: SkillGaugeRule[] = [];
  const guards: SkillDamageGuardRule[] = [];
  const keeps: SkillGaugeKeepRule[] = [];
  const deathPenalties: SkillDeathPenaltyRule[] = [];
  let damageScale = 1;
  let firstGuardSeen = false;
  let deathPenalty: SkillDeathPenalty | null = null;
  let hasComboRule = false;

  for (let si = 0; si < def.substances.length; si++) {
    const sub = def.substances[si];
    // Substance dispatch (`0xbb7660` jump table): 0 gaugeAssist, 1 gaugeKeep, 2 damageGuard,
    // 3 deathPenalty, 5 changeJudgeResult. Definitions without `type` fall back to field presence.
    const type = sub.type;
    const ga = (type === undefined || type === 0) ? sub.gaugeAssist : null;
    if (ga) {
      const timing = ga.timing ?? {};
      const scene = timing.scene ?? 0;
      const hasRate =
        (ga.rateAddGauge ?? 0) > 0 || (ga.rateGrowthAddGauge?.length ?? 0) > 0;
      const rateRaw = hasRate
        ? evaluateSkillGrowth(safeGrade, ga.rateAddGauge ?? 0, ga.rateGrowthAddGauge, growthExLv)
        : 0;
      const valueAddRaw = evaluateSkillGrowth(
        safeGrade,
        ga.valueAddGauge ?? 0,
        ga.valueGrowthAddGauge,
        growthExLv,
      );
      const range = timing.notesJudgeResultRange ?? 0;
      const resultId =
        typeof timing.notesJudgeResultId === 'number'
          ? timing.notesJudgeResultId
          : judgeResultIdFromName(timing.notesJudgeResult);
      const precondition = toPrecondition(ga.preconditionB);
      const precondition2 = toPrecondition(ga.preconditionB2);
      const comboEvery = timing.comboNum ?? 0;
      const jhComboEvery = timing.jhComboNum ?? 0;
      const missEvery = timing.missNum ?? 0;
      if (comboEvery > 0 || jhComboEvery > 0) hasComboRule = true;
      const isEnd = scene === SKILL_SCENE_END;
      const scoreGate =
        isEnd &&
        precondition !== null &&
        precondition.targetType === 12 &&
        precondition.targetNum > 0;
      rules.push({
        rate: hasRate ? rateRaw / 10_000 : 0,
        hasRate,
        rateRaw,
        valueAdd: valueAddRaw / 100,
        valueAddRaw,
        resultRange: range,
        resultId,
        comboEvery: comboEvery > 0 ? comboEvery : 0,
        jhComboEvery: jhComboEvery > 0 ? jhComboEvery : 0,
        missEvery: missEvery > 0 ? missEvery : 0,
        notesGaugeNoAdd: Boolean(ga.notesGaugeNoAdd),
        judgeAlways: Boolean(timing.judgeAlways),
        notesPos: timing.notesPos ?? 0,
        notesTypes: normalizeNotesTypes(
          timing.notes === undefined && range > 0 ? ['All'] : timing.notes,
        ),
        precondition,
        precondition2,
        logicalType: ga.logicalType ?? 0,
        useNumNoAccess: Boolean(ga.useNumNoAccess),
        useNumChgValue: ga.useNumChgValue ?? 1,
        scene,
        award: timing.award ?? 0,
        endOfSong: isEnd,
        threshold:
          hasRate || isEnd
            ? 'ALL'
            : resolveThreshold(timing.notesJudgeResult, range),
        comboHeavenOnly: false,
        endMinScore: scoreGate && precondition ? precondition.targetNum : 0,
        endExactScore: scoreGate && precondition ? precondition.expressionType === 2 : false,
      });
    }
    const dg = (type === undefined || type === 2) ? sub.damageGuard : null;
    if (dg) {
      const rateRaw = evaluateSkillGrowth(
        safeGrade,
        dg.damageRate ?? 100,
        dg.growthDamageRate,
        growthExLv,
      );
      const frac = rateRaw / 100;
      if (!firstGuardSeen) {
        damageScale = frac;
        firstGuardSeen = true;
      } else {
        damageScale *= frac;
      }
      guards.push({
        damageRate: frac,
        damageRateRaw: rateRaw,
        notesTypes: normalizeNotesTypes(dg.notes ?? dg.notesTypes),
        precondition: toPrecondition(dg.preconditionB),
        useNumNoAccess: Boolean(dg.useNumNoAccess),
      });
    }
    const gk = (type === undefined || type === 1) ? sub.gaugeKeep : null;
    if (gk) {
      keeps.push({
        gaugeNum: gk.gaugeNum ?? 0,
        rateSetting: gk.section?.rateSetting ?? false,
        startPos: gk.section?.startPos ?? 0,
        endPos: gk.section?.endPos ?? 0,
      });
    }
    const dp = (type === undefined || type === 3) ? sub.deathPenalty : null;
    if (dp) {
      const resultId =
        typeof dp.notesJudgeResultId === 'number'
          ? dp.notesJudgeResultId
          : judgeResultIdFromName(dp.notesJudgeResult);
      const count = dp.countNum ?? 0;
      const mode: SkillDeathPenaltyRule['mode'] =
        resultId < 0 ? 'NONE' : resultId === 0 ? 'GUILTY' : 'JUSTICE_DOWN';
      const rule: SkillDeathPenaltyRule = {
        mode,
        resultId,
        count,
        enableGaugeNum: Boolean(dp.enableGaugeNum),
        gaugeNum: dp.gaugeNum ?? 0,
        enablePossibleMaxComboNum: Boolean(dp.enablePossibleMaxComboNum),
        possibleMaxComboNum: dp.possibleMaxComboNum ?? 0,
        enableLostScoreNum: Boolean(dp.enableLostScoreNum),
        lostScoreNum: dp.lostScoreNum ?? 0,
        enableSkillCounterZero: Boolean(dp.enableSkillCounterZero),
      };
      deathPenalties.push(rule);
      if (!deathPenalty && mode !== 'NONE' && count > 0) {
        deathPenalty = { mode, count };
      } else if (!deathPenalty && (rule.enableGaugeNum || rule.enableLostScoreNum)) {
        deathPenalty = { mode: 'GUILTY', count: 0 };
      }
    }
  }

  return {
    id: def.id,
    name: def.name,
    category: def.category,
    grade: safeGrade,
    description: def.descriptions?.[safeGrade - 1] ?? (safeGrade === 1 ? def.description : undefined),
    categoryId: def.categoryId,
    skillVersion: def.skillVersion,
    rules,
    guards,
    keeps,
    deathPenalties,
    damageScale,
    deathPenalty,
    counterType: def.counterType ?? 0,
    useLimit: Boolean(def.useLimit),
    useNum: def.useNum ?? 0,
    hudSkill: fallbackHudSkill ?? resolveHudSkill(def, rules, deathPenalty, hasComboRule),
  };
}

// A000/skill/skill*/Skill.xml, category/id
const BUILTIN_CATEGORIES: Record<string, number> = {
  '000000': 0, '100010': 11, '100011': 12, '100012': 13, '100013': 14,
  '104000': 3, '104001': 4, '104002': 6, '104003': 6, '104004': 6,
  '104005': 16, '104006': 9, '104007': 10,
};

function skill(
  id: string,
  name: string,
  category: string,
  substances: SkillSubstanceData[],
  growthExLv: readonly number[],
  maxLv = 500,
): SkillDefinition {
  // All built-in countdown skills use counterType=2 and useNum=countNum in Skill.xml.
  const limit = substances.find(sub => sub.type === 3)?.deathPenalty?.countNum ?? 0;
  const categoryId = BUILTIN_CATEGORIES[id];
  return { id, dataName: `skill${id}`, name, category, categoryId, maxLv, growthExLv, substances,
    skillVersion: id.startsWith('104') ? 5 : 0,
    useLimit: limit > 0, counterType: limit ? 2 : 0, useNum: limit };
}

/**
 * Built-in mirror of the 12 playable CHUNITHM MATE `Skill.xml` definitions (plus the empty skill),
 * used when no extracted `skills.json` is loaded. Values are the raw GRADE 1 XML values and
 * `growthExLv` breakpoints.
 */
export const BUILTIN_SKILLS: Readonly<Record<string, SkillDefinition>> = Object.freeze({
  '000000': skill('000000', 'スキルなし', 'None', [], [], 1),
  '100010': skill(
    '100010',
    '【OTHER】限界突破の証',
    'LimitBreak1',
    [
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 3_000_000,
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 1_010_000, expressionType: 2 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 10_000,
          rateGrowthAddGauge: [7000, 100],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [3, 102],
  ),
  '100011': skill(
    '100011',
    '【OTHER】真・限界突破の証',
    'LimitBreak2',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Guilty', countNum: 10 } },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 5_000_000,
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 1_010_000, expressionType: 2 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 15_000,
          rateGrowthAddGauge: [7000, 100],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [3, 102],
  ),
  '100012': skill(
    '100012',
    '【OTHER】絆・限界突破の証',
    'LimitBreak3',
    [
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 20_000,
          rateGrowthAddGauge: [10_000, 100],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: -300_000,
          timing: { notesJudgeResult: 'Justice', notesJudgeResultRange: 3 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 7_000_000,
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 1_010_000, expressionType: 2 },
        },
      },
    ],
    [3, 102],
  ),
  '100013': skill(
    '100013',
    '【OTHER】キャンペーンブースト',
    'Campaign',
    [
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 3_600_000,
          valueGrowthAddGauge: [10_000, 2000, 0],
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 975_000, expressionType: 1 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 1_800_000,
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 1_000_000, expressionType: 1 },
        },
      },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 1_800_000,
          timing: { scene: SKILL_SCENE_END },
          preconditionB: { use: true, targetType: 12, targetNum: 1_007_500, expressionType: 1 },
        },
      },
    ],
    [101, 499],
  ),
  '104000': skill(
    '104000',
    '【NORMAL】ゲージブースト',
    'Boost',
    [
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 17_500,
          rateGrowthAddGauge: [10],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [401],
  ),
  '104001': skill(
    '104001',
    '【NORMAL】コンボエクステンド',
    'Combo',
    [
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 350_000,
          valueGrowthAddGauge: [500],
          timing: { comboNum: 100 },
        },
      },
    ],
    [301],
  ),
  '104002': skill(
    '104002',
    '【HARD】ジャッジメント',
    'Judge1',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Guilty', countNum: 20 } },
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 21_000,
          rateGrowthAddGauge: [30, 20],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101, 301],
  ),
  '104003': skill(
    '104003',
    '【HARD】オーバージャッジ',
    'Judge1',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Guilty', countNum: 10 } },
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 23_000,
          rateGrowthAddGauge: [30, 20],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101, 301],
  ),
  '104004': skill(
    '104004',
    '【HARD】嘆きのしるし',
    'Judge1',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Justice', countNum: 300 } },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 2250,
          valueGrowthAddGauge: [10, 5],
          timing: { notesJudgeResult: 'JusticeCritical', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101, 301],
  ),
  '104005': skill(
    '104005',
    '【BRAVE】勇気のしるし',
    'Emblem2',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Justice', countNum: 150 } },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 3250,
          valueGrowthAddGauge: [10, 5],
          timing: { notesJudgeResult: 'JusticeCritical', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101, 301],
  ),
  '104006': skill(
    '104006',
    '【ABSOLUTE】道化師の狂気',
    'Absolute2',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Justice', countNum: 50 } },
      {
        type: 0,
        gaugeAssist: {
          valueAddGauge: 5250,
          valueGrowthAddGauge: [10, 5],
          timing: { comboNum: 100, notesJudgeResult: 'JusticeCritical', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101, 401],
  ),
  '104007': skill(
    '104007',
    '【CATASTROPHY】天地創造',
    'Catastropy',
    [
      { type: 3, deathPenalty: { notesJudgeResult: 'Justice', countNum: 10 } },
      {
        type: 0,
        gaugeAssist: {
          rateAddGauge: 40_000,
          rateGrowthAddGauge: [100],
          timing: { notesJudgeResult: 'Attack', notesJudgeResultRange: 1 },
        },
      },
    ],
    [101],
  ),
});

/** Looks up a built-in skill by numeric id or short id (`104000`, `'104000'`, `skill104000`). */
export function findBuiltinSkill(idOrName: string | number | null | undefined): SkillDefinition | null {
  if (idOrName === null || idOrName === undefined) return null;
  let key = String(idOrName).trim();
  if (!key) return null;
  if (key.startsWith('skill')) key = key.slice(5);
  if (!/^\d+$/.test(key)) return null;
  key = key.padStart(6, '0');
  return BUILTIN_SKILLS[key] ?? null;
}

/** Looks up a skill in an extracted `skills.json` catalog, falling back to `BUILTIN_SKILLS`. */
export function resolveSkillDefinition(
  idOrName: string | number | null | undefined,
  catalog?: readonly SkillDefinition[] | Record<string, SkillDefinition> | null,
): SkillDefinition | null {
  if (catalog) {
    const key = String(idOrName);
    const list = Array.isArray(catalog) ? catalog : Object.values(catalog);
    const found = list.find((s) => s.id === key || s.dataName === key || s.dataName === `skill${key}`);
    if (found) return found;
  }
  return findBuiltinSkill(idOrName);
}

/** Gauge ticks whose note type weighs 50 when distributing the recovery pool (Hold / Slide). */
export function isHalfGaugeWeightCategory(category: JudgeTickCategory): boolean {
  return (
    category === 'HOLD_HEAD' ||
    category === 'HOLD_TICK' ||
    category === 'SLIDE_HEAD' ||
    category === 'SLIDE_TICK'
  );
}

export type { JudgeTickCategory };
