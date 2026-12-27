import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SKILLS,
  GAUGE_BOX_CUMULATIVE,
  GAUGE_BOX_INCREMENTS,
  JudgeGrade,
  MS_PER_FRAME,
  ScoreTracker,
  SimulationEngine,
  buildSkillRuntime,
  evaluateSkillGrowth,
  gaugeBlockIncrement,
  gaugeStockBoxes,
  gaugeThresholdPoints,
  isHalfGaugeWeightCategory,
  matchesJudgeResultRange,
  parseC2s,
  resolveDefaultGaugeConfig,
  resolveMapGaugeConfig,
} from '@muniplay/core';

function makeSimpleC2s(bodyLines: string[], difficulty = 3, bpm = 120): string {
  return [
    'VERSION\t1.11.00\t1.11.00',
    'MUSIC\t1',
    `DIFFICULT\t0${difficulty}`,
    `BPM_DEF\t${bpm}\t${bpm}\t${bpm}\t${bpm}`,
    'MET_DEF\t4\t4',
    'RESOLUTION\t384',
    'PROGJUDGE_BPM\t240.000',
    'PROGJUDGE_AER\t0.999',
    `BPM\t0\t0\t${bpm}`,
    'MET\t0\t0\t4\t4',
    ...bodyLines,
  ].join('\n');
}

function makeTapChart(count: number) {
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    lines.push(`TAP\t${Math.floor(i / 16) + 1}\t${(i % 16) * 24}\t${i % 16}\t4`);
  }
  return parseC2s(makeSimpleC2s(lines));
}

describe('CHUNITHM MATE Clear Gauge math & Skill.xml modifiers (SDHD 2.50.00 decode)', () => {
  it('uses the 20-row ScoreGaugeNumTableRecord table (12k/12k/18k×6/24k×2/30k×10)', () => {
    expect(GAUGE_BOX_INCREMENTS).toHaveLength(20);
    expect(GAUGE_BOX_CUMULATIVE).toHaveLength(21);
    expect(GAUGE_BOX_CUMULATIVE[12]).toBe(240_000);
    expect(GAUGE_BOX_CUMULATIVE[20]).toBe(480_000);
    expect(gaugeBlockIncrement(0)).toBe(12_000);
    expect(gaugeBlockIncrement(11_999)).toBe(12_000);
    expect(gaugeBlockIncrement(24_000)).toBe(18_000);
    expect(gaugeBlockIncrement(42_000)).toBe(18_000);
    expect(gaugeBlockIncrement(132_000)).toBe(24_000);
    expect(gaugeBlockIncrement(180_000)).toBe(30_000);
    expect(gaugeBlockIncrement(300_000)).toBe(30_000);
  });

  it('converts Gauge.xml fumen values (hundredths of a box) into cumulative point thresholds', () => {
    // Set 34: normGauge 400 / recoveryGauge 400, maxGauge 1100 (1200 from MASTER).
    expect(gaugeThresholdPoints(0)).toBe(0);
    expect(gaugeThresholdPoints(200)).toBe(24_000);
    expect(gaugeThresholdPoints(300)).toBe(42_000);
    expect(gaugeThresholdPoints(400)).toBe(60_000);
    expect(gaugeThresholdPoints(1100)).toBe(210_000);
    expect(gaugeThresholdPoints(1200)).toBe(240_000);
    // Fractional box: 1.5 boxes = 12,000 + 6,000.
    expect(gaugeThresholdPoints(150)).toBe(18_000);
    expect(gaugeStockBoxes(59_999.9)).toBe(3);
    expect(gaugeStockBoxes(60_000)).toBe(4);
    expect(gaugeStockBoxes(239_999)).toBe(11);
    expect(gaugeStockBoxes(240_000)).toBe(12);

    expect(resolveDefaultGaugeConfig(2)).toEqual({ normGauge: 400, maxGauge: 1100, recoveryGauge: 400 });
    expect(resolveDefaultGaugeConfig(3)).toEqual({ normGauge: 400, maxGauge: 1200, recoveryGauge: 400 });
  });

  it('clears at normGauge boxes (4 boxes = 60,000 for set 34), not at 70 % of the pool', () => {
    const tracker = new ScoreTracker(10, 1000);
    for (let i = 0; i < 9; i++) tracker.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(54_000 + 0.0001, 6);
    expect(tracker.isCleared()).toBe(false);
    tracker.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(60_000 + 0.0001, 6);
    expect(tracker.isCleared()).toBe(true);
    expect(tracker.getStockBoxes()).toBe(4);

    // Gauge set 31 (normGauge 200 = 2 boxes = 24,000) clears with the same 60,000 pool.
    const easy = new ScoreTracker(10, 1000, null, { normGauge: 200, maxGauge: 900, recoveryGauge: 400 });
    for (let i = 0; i < 4; i++) easy.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(easy.getGaugePoints()).toBeCloseTo(24_000 + 0.0001, 6);
    expect(easy.isCleared()).toBe(true);
  });

  it('distributes the recoveryGauge pool by gauge weight and judge weights 100/80/10/0', () => {
    // 10 ticks: 5 standard (100) + 5 hold/slide (50) = total weight 750.
    const tracker = new ScoreTracker(10, 750);
    // 100-weight JCR = 60000 * 100/750 = 8000 pts
    tracker.record(JudgeGrade.JUSTICE_CRITICAL, 'LATE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(8000 + 0.0001, 6);
    // 50-weight JUSTICE = 60000 * 50/750 * 0.8 = 3200 pts
    tracker.record(JudgeGrade.JUSTICE, 'FAST', 'HOLD_TICK', 50);
    expect(tracker.getGaugePoints()).toBeCloseTo(11_200 + 0.0001, 6);
    // 100-weight ATTACK = 60000 * 100/750 * 0.1 = 800 pts
    tracker.record(JudgeGrade.ATTACK, 'LATE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(12_000 + 0.0001, 6);
    // JusticeHeaven uses the same 100 % gauge weight as JusticeCritical (not 101 %).
    tracker.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(20_000 + 0.0001, 6);

    // Guilty: -3 % of the active box increment × note weight fraction (100 -> 3 %, 50 -> 1.5 %).
    tracker.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(tracker.getGaugePoints()).toBeCloseTo(20_000 - 360 + 0.0001, 6);
    tracker.record(JudgeGrade.GUILTY, 'NONE', 'SLIDE_TICK', 50);
    expect(tracker.getGaugePoints()).toBeCloseTo(20_000 - 360 - 180 + 0.0001, 6);

    // Crossing into the 18,000-point boxes raises the Guilty damage to 540 / 270.
    const high = new ScoreTracker(10, 1000);
    for (let i = 0; i < 7; i++) {
      high.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100); // 7 * 6000 = 42,000 (box 4 begins)
    }
    expect(high.getGaugePoints()).toBeCloseTo(42_000 + 0.0001, 6);
    high.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(high.getGaugePoints()).toBeCloseTo(41_460 + 0.0001, 6);
    high.record(JudgeGrade.GUILTY, 'NONE', 'HOLD_TICK', 50);
    expect(high.getGaugePoints()).toBeCloseTo(41_190 + 0.0001, 6);
  });

  it('evaluates growthExLv bands exactly like chusanApp and the in-game skill text', () => {
    // Gauge Boost: value +10 per grade, growthExLv 401 (stops growing after grade 400).
    expect(evaluateSkillGrowth(1, 17_500, [10], [401])).toBe(17_500);
    expect(evaluateSkillGrowth(2, 17_500, [10], [401])).toBe(17_510);
    expect(evaluateSkillGrowth(151, 17_500, [10], [401])).toBe(19_000);
    expect(evaluateSkillGrowth(400, 17_500, [10], [401])).toBe(21_490);
    expect(evaluateSkillGrowth(401, 17_500, [10], [401])).toBe(21_490);
    // 限界突破の証 100010.txt: grade 1 100 %, 2 170 %, 3 171 %, 101 269 %, 102 269 %.
    expect(evaluateSkillGrowth(1, 10_000, [7000, 100], [3, 102])).toBe(10_000);
    expect(evaluateSkillGrowth(2, 10_000, [7000, 100], [3, 102])).toBe(17_000);
    expect(evaluateSkillGrowth(3, 10_000, [7000, 100], [3, 102])).toBe(17_100);
    expect(evaluateSkillGrowth(101, 10_000, [7000, 100], [3, 102])).toBe(26_900);
    expect(evaluateSkillGrowth(102, 10_000, [7000, 100], [3, 102])).toBe(26_900);
    // 嘆きのしるし 104004.txt: +22.50, +22.60, +32.45 at 101, +32.50 at 102, +42.40 at 301.
    expect(evaluateSkillGrowth(1, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(22.5, 6);
    expect(evaluateSkillGrowth(2, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(22.6, 6);
    expect(evaluateSkillGrowth(101, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(32.45, 6);
    expect(evaluateSkillGrowth(102, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(32.5, 6);
    expect(evaluateSkillGrowth(301, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(42.4, 6);
    expect(evaluateSkillGrowth(500, 2250, [10, 5], [101, 301]) / 100).toBeCloseTo(42.4, 6);
  });

  it('matches notesJudgeResultRange 0/1/2/3 against judge grade ids 0..4', () => {
    // range 0 = all; range 1 = >= id; range 2 = == id; range 3 = <= id.
    expect(matchesJudgeResultRange(0, -1, JudgeGrade.GUILTY)).toBe(true);
    // Attack id 1, range 1: Attack/Justice/JC/JH but not Guilty.
    expect(matchesJudgeResultRange(1, 1, JudgeGrade.GUILTY)).toBe(false);
    expect(matchesJudgeResultRange(1, 1, JudgeGrade.ATTACK)).toBe(true);
    expect(matchesJudgeResultRange(1, 1, JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
    // JusticeCritical id 3, range 1: JC and JH.
    expect(matchesJudgeResultRange(1, 3, JudgeGrade.JUSTICE)).toBe(false);
    expect(matchesJudgeResultRange(1, 3, JudgeGrade.JUSTICE_CRITICAL)).toBe(true);
    expect(matchesJudgeResultRange(1, 3, JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
    // Justice id 2, range 3: Guilty, Attack, Justice.
    expect(matchesJudgeResultRange(3, 2, JudgeGrade.GUILTY)).toBe(true);
    expect(matchesJudgeResultRange(3, 2, JudgeGrade.JUSTICE)).toBe(true);
    expect(matchesJudgeResultRange(3, 2, JudgeGrade.JUSTICE_CRITICAL)).toBe(false);
    // Invalid (-1) with a non-zero range never matches.
    expect(matchesJudgeResultRange(1, -1, JudgeGrade.JUSTICE_HEAVEN)).toBe(false);
  });

  it('applies Gauge Boost 17500 as 1.75x on non-Guilty gains and keeps raw gauge separate', () => {
    const def = BUILTIN_SKILLS['104000'];
    const g1 = new ScoreTracker(10, 1000, buildSkillRuntime(def, 1));
    for (let i = 0; i < 10; i++) g1.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(g1.getGaugePoints()).toBeCloseTo(105_000 + 0.0001, 4);
    expect(g1.getRawGaugePoints()).toBeCloseTo(60_000, 4);
    expect(g1.getSkillRecoverPoints()).toBe(45_000);
    expect(g1.getGauge()).toBeCloseTo(1.75, 6);
    expect(g1.isCleared()).toBe(true);
    // 105,000 points: boxes 1..6 are complete (96,000) and box 7 (18,000) is partially filled.
    expect(g1.getStockBoxes()).toBe(6);

    // Grade 151: 175% + 150 * 0.10% = 190% (matches the community grade table).
    const g151 = buildSkillRuntime(def, 151);
    expect(g151?.rules[0].rate).toBeCloseTo(1.9, 6);
    const t151 = new ScoreTracker(10, 1000, g151);
    for (let i = 0; i < 10; i++) t151.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(t151.getGaugePoints()).toBeCloseTo(114_000 + 0.0001, 4);

    // The Attack filter (range 1, id 1) excludes Guilty: Guilty takes the unscaled -3 % penalty.
    // 105,000 sits in box 7 (96,000..114,000, increment 18,000) -> -540.
    const gBefore = g1.getGaugePoints();
    g1.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(g1.getGaugePoints()).toBeCloseTo(gBefore - 540, 6);
  });

  it('applies combo, JCR-bonus, end-of-song AJC/rank bonuses and death penalties', () => {
    // Combo Extend: +3500 every 100 combo (notesTypes empty -> milestone-only trigger).
    const combo = new ScoreTracker(100, 10_000, buildSkillRuntime(BUILTIN_SKILLS['104001'], 1));
    for (let i = 0; i < 99; i++) combo.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(combo.getGaugePoints()).toBeCloseTo(59_400 + 0.0001, 4);
    combo.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(combo.getGaugePoints()).toBeCloseTo(63_500 + 0.0001, 4);

    // 嘆きのしるし: +22.5 on JCR/JH only; a Justice receives nothing extra.
    const nageki = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['104004'], 1));
    for (let i = 0; i < 9; i++) nageki.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    nageki.record(JudgeGrade.JUSTICE, 'NONE', 'TAP', 100);
    expect(nageki.getGaugePoints()).toBeCloseTo(59_002.5 + 0.0001, 4);

    // 限界突破の証: 100% rate + 30,000 point AJC end bonus (exact 1,010,000).
    const limit = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['100010'], 1));
    for (let i = 0; i < 10; i++) limit.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
    expect(limit.getGaugePoints()).toBeCloseTo(90_000 + 0.0001, 4);

    // キャンペーンブースト: SSS (>= 1,007,500) -> 36,000 + 18,000 + 18,000 = 72,000 end bonus.
    const campaign = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['100013'], 1));
    for (let i = 0; i < 10; i++) campaign.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
    expect(campaign.getGaugePoints()).toBeCloseTo(60_000 + 72_000 + 0.0001, 4);
    // SS rank (1,000,000 exactly): only the first two gates (36,000 + 18,000).
    const campaignSS = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['100013'], 1));
    for (let i = 0; i < 10; i++) campaignSS.record(JudgeGrade.JUSTICE, 'NONE', 'TAP', 100);
    expect(campaignSS.getScore()).toBe(1_000_000);
    // 10 Justice = 60,000 * 0.8 = 48,000 base + 36,000 + 18,000.
    expect(campaignSS.getGaugePoints()).toBeCloseTo(48_000 + 54_000 + 0.0001, 4);

    // 絆・限界突破の証: -3000 additional damage on Justice-or-worse (Guilty excluded from rate).
    const kizuna = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['100012'], 1));
    for (let i = 0; i < 5; i++) kizuna.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(kizuna.getGaugePoints()).toBeCloseTo(60_000 + 0.0001, 4); // 2.0x rate
    kizuna.record(JudgeGrade.JUSTICE, 'NONE', 'TAP', 100);
    expect(kizuna.getGaugePoints()).toBeCloseTo(60_000 + 9_600 - 3_000 + 0.0001, 4);
    const beforeMiss = kizuna.getGaugePoints();
    kizuna.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100); // box 5 = 18,000 -> -540 and -3000
    expect(kizuna.getGaugePoints()).toBeCloseTo(beforeMiss - 540 - 3_000, 4);

    // オーバージャッジ: 10 Guilty ends the song with gauge 0 and failed flag.
    const over = new ScoreTracker(20, 2000, buildSkillRuntime(BUILTIN_SKILLS['104003'], 1));
    for (let i = 0; i < 9; i++) over.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(over.isSkillFailed()).toBe(false);
    over.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(over.isSkillFailed()).toBe(true);
    expect(over.getGaugePoints()).toBe(0);
    expect(over.isCleared()).toBe(false);

    // 嘆きのしるし death penalty counts Guilty + Attack + Justice (JUSTICE-or-worse, id 2).
    const nagekiFail = new ScoreTracker(400, 40_000, buildSkillRuntime(BUILTIN_SKILLS['104004'], 1));
    for (let i = 0; i < 299; i++) nagekiFail.record(JudgeGrade.JUSTICE, 'NONE', 'TAP', 100);
    expect(nagekiFail.isSkillFailed()).toBe(false);
    nagekiFail.record(JudgeGrade.ATTACK, 'NONE', 'TAP', 100);
    expect(nagekiFail.isSkillFailed()).toBe(true);
    expect(nagekiFail.getGaugePoints()).toBe(0);
  });

  it('scales Guilty damage with damageGuard and honors gaugeKeep floors', () => {
    // Synthetic damageGuard 50 % on the final gauge; raw gauge still takes full damage.
    const guardedDef = {
      id: '999001',
      name: 'guard-test',
      category: 'Test',
      maxLv: 1,
      substances: [{ type: 2, damageGuard: { damageRate: 50 } }],
    };
    const guarded = new ScoreTracker(10, 1000, buildSkillRuntime(guardedDef, 1));
    for (let i = 0; i < 5; i++) guarded.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(guarded.getGaugePoints()).toBeCloseTo(30_000 + 0.0001, 6);
    expect(guarded.getRawGaugePoints()).toBeCloseTo(30_000, 6);
    guarded.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(guarded.getGaugePoints()).toBeCloseTo(30_000 - 270 + 0.0001, 6); // 50 % of 540
    expect(guarded.getRawGaugePoints()).toBeCloseTo(30_000 - 540, 6);

    // gaugeKeep 400 (4 boxes = 60,000): after reaching 60,000 once, Guilty cannot drop below it.
    const keepDef = {
      id: '999002',
      name: 'keep-test',
      category: 'Test',
      maxLv: 1,
      substances: [{ type: 1, gaugeKeep: { gaugeNum: 400, section: { rateSetting: true } } }],
    };
    const keep = new ScoreTracker(10, 1000, buildSkillRuntime(keepDef, 1));
    for (let i = 0; i < 10; i++) keep.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(keep.getGaugePoints()).toBeCloseTo(60_000 + 0.0001, 6);
    keep.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(keep.getGaugePoints()).toBeCloseTo(60_000, 6);
    expect(keep.getRawGaugePoints()).toBeCloseTo(59_460, 6);
  });

  it('adds the 0.0001 crossing epsilon after the gauge drops to 0 and recovers', () => {
    const t = new ScoreTracker(10, 1000);
    t.record(JudgeGrade.GUILTY, 'NONE', 'TAP', 100);
    expect(t.getGaugePoints()).toBe(0);
    t.record(JudgeGrade.JUSTICE_CRITICAL, 'NONE', 'TAP', 100);
    expect(t.getGaugePoints()).toBeCloseTo(6000.0001, 4);
  });

  it('exposes the selected map area quota to the HUD', () => {
    const chart = makeTapChart(32);
    expect(resolveMapGaugeConfig(32, 2)).toEqual({ normGauge: 300, maxGauge: 900, recoveryGauge: 400 });
    for (const [id, norm, max] of [[31, 2, 10], [32, 3, 10], [34, 4, 12]] as const) {
      const gaugeConfig = resolveMapGaugeConfig(id, chart.header.difficulty);
      const sim = new SimulationEngine(chart, { mode: 'autoplay', gaugeConfig });
      expect(sim.getSnapshot().gaugeSpec).toEqual({ norm, max });
    }
  });

  it('feeds the skill into SimulationEngine snapshots (autoplay AJC with Gauge Boost)', () => {
    const chart = makeTapChart(32);
    const plain = new SimulationEngine(chart, { mode: 'autoplay' });
    const boosted = new SimulationEngine(chart, {
      mode: 'autoplay',
      skill: '104000',
      skillGrade: 1,
    });
    const endFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 20;
    for (let f = 0; f <= endFrame; f++) {
      plain.step(f);
      boosted.step(f);
    }
    const plainSnap = plain.getSnapshot();
    const boostedSnap = boosted.getSnapshot();
    expect(plainSnap.gaugePoints).toBeCloseTo(60_000, 3);
    expect(plainSnap.gaugeStockBoxes).toBe(4);
    expect(plainSnap.gaugeSpec).toEqual({ norm: 4, max: 12 });
    expect(plainSnap.cleared).toBe(true);
    expect(boostedSnap.gaugePoints).toBeCloseTo(105_000, 2);
    expect(boostedSnap.rawGaugePoints).toBeCloseTo(60_000, 2);
    expect(boostedSnap.gauge).toBeCloseTo(1.75, 4);
    expect(boostedSnap.skillFailed).toBe(false);
    expect(boostedSnap.cleared).toBe(true);
    expect(plain.getSkill()).toBeNull();
    expect(boosted.getSkill()?.id).toBe('104000');

    // Death penalty skill on an autoplay chart never fails (no Guilty judgements).
    const hard = new SimulationEngine(chart, { mode: 'autoplay', skill: '104003' });
    for (let f = 0; f <= endFrame; f++) hard.step(f);
    expect(hard.getSnapshot().skillFailed).toBe(false);
  });

  it('counts Hold and Slide heads in the full-weight pool and bodies at half weight', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'TAP\t1\t0\t0\t4',
        'HLD\t1\t96\t0\t4\t96',
        'SLD\t2\t0\t4\t4\t96\t8\t4\tSLD',
      ]),
    );
    const headHold = chart.judgeTicks.find((t) => t.category === 'HOLD_HEAD');
    const bodyHold = chart.judgeTicks.find((t) => t.category === 'HOLD_TICK');
    const headSlide = chart.judgeTicks.find((t) => t.category === 'SLIDE_HEAD');
    const bodySlide = chart.judgeTicks.find((t) => t.category === 'SLIDE_TICK');
    expect(headHold?.gaugeWeight).toBe(100);
    expect(bodyHold?.gaugeWeight).toBe(50);
    expect(headSlide?.gaugeWeight).toBe(100);
    for (const t of chart.judgeTicks) {
      expect(isHalfGaugeWeightCategory(t.category)).toBe(t.gaugeWeight === 50);
    }
    expect(bodySlide?.gaugeWeight).toBe(50);
    const tap = chart.judgeTicks.find((t) => t.category === 'TAP');
    expect(tap?.gaugeWeight).toBe(100);
  });
});

it('batches skill groups independently of whether a rule grants a start bonus', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t4\t2');
  const engine = new SimulationEngine(chart, { mode: 'autoplay', skill: '100013' });
  expect(engine.getSnapshot()).toMatchObject({ startSkillCount: 3, afterSkillCount: 0 });
  const result = engine.step(300).snapshot;
  expect(result.afterSkillCount).toBe(3);
  expect(result.gaugePoints! - result.beforeAfterPoints!).toBe(72000);
  expect(engine.step(400).snapshot.afterSkillCount).toBe(3);
  expect(engine.seek(0).afterSkillCount).toBe(0);
  const blank = new SimulationEngine(chart, { mode: 'autoplay', skill: '000000' });
  expect(blank.step(300).snapshot).toMatchObject({ startSkillCount: 0, afterSkillCount: 0 });
});

it('awards AJC with timed Criticals and keeps the two grade totals separate', () => {
  const score = new ScoreTracker(3, 300, buildSkillRuntime(BUILTIN_SKILLS['104007'], 6));
  score.record(JudgeGrade.JUSTICE_CRITICAL, 'FAST', 'TAP', 100);
  expect(score.getGaugePoints()).toBeCloseTo(81000, 3);
  expect(score.isTrackSkipped('AJC')).toBe(false);
  score.record(JudgeGrade.JUSTICE_CRITICAL, 'LATE', 'TAP', 100);
  score.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(score.cloneCounts()).toMatchObject({ jcr: 2, jhv: 1, fast: 1, late: 1 });
  expect(score.getSkillRemaining()).toBe(10);
  expect(score.getLamp()).toBe('AJC');
  expect(score.getStockBoxes()).toBe(12);
});

it('counts both BRAVE penalties but requests just one danger cue per update', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t1\t0\t4\t2');
  for (const judgeAppendSe of ['SKILL', 'MISS', 'OFF'] as const) {
    const engine = new SimulationEngine(chart, { mode: 'play', skill: '104005', playOptions: { judgeAppendSe } });
    const r = engine.step(chart.judgeTicks[0].frame + 30);
    expect(r.snapshot.skillRemaining).toBe(148);
    expect(r.seEvents.filter(e => e.kind === 'ERROR_APPEND')).toHaveLength(
      judgeAppendSe === 'SKILL' ? 1 : judgeAppendSe === 'MISS' ? 2 : 0,
    );
    expect(engine.step(200).seEvents.some(e => e.kind === 'ERROR_APPEND')).toBe(false);
  }
});

it('reports each countdown change and suppresses automatic danger on death and OFF', () => {
  const chart = parseC2s('BPM\t0\t0\t120\n' +
    Array.from({ length: 10 }, (_, i) => 'TAP\t' + (i + 1) + '\t0\t0\t2').join('\n'));
  for (const judgeAppendSe of ['SKILL', 'OFF'] as const) {
    const engine = new SimulationEngine(chart, { mode: 'play', skill: '104003', playOptions: { judgeAppendSe } });
    expect(engine.getSnapshot()).toMatchObject({ skillRemaining: 10, startSkillCount: 2 });
    for (let i = 0; i < 10; i++) {
      const r = engine.step(chart.judgeTicks[i].frame + 30);
      expect(r.snapshot.skillRemaining).toBe(9 - i);
      expect(r.seEvents.some(e => e.kind === 'ERROR_APPEND')).toBe(i < 9 && judgeAppendSe === 'SKILL');
    }
    expect(engine.getSnapshot()).toMatchObject({ skillFailed: true, afterSkillCount: 0 });
    expect(engine.seek(0).skillRemaining).toBe(10);
  }
});

it('refreshes the action count on a rule trigger with no forced countdown sound', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t4\t2');
  const boost = new SimulationEngine(chart, { mode: 'autoplay', skill: '104000' });
  const combo = new SimulationEngine(chart, { mode: 'autoplay', skill: '104001' });
  const a = boost.step(150);
  expect(a.snapshot.skillActionCount).toBe(1);
  expect(a.seEvents.some(e => e.kind === 'ERROR_APPEND')).toBe(false);
  expect(combo.step(150).snapshot.skillActionCount).toBe(0);
  expect(boost.step(151).snapshot.skillActionCount).toBe(1);
  expect(boost.seek(0).skillActionCount).toBe(0);
});

it('attributes entry and deferred assist amounts to separate queues', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t4\t2');
  const engine = new SimulationEngine(chart, { mode: 'autoplay', skill: {
    id: '990009', name: 'Test', category: 'Test', maxLv: 1,
    substances: [
      { type: 0, gaugeAssist: { valueAddGauge: 123400, timing: { scene: 1 } } },
      { type: 0, gaugeAssist: { valueAddGauge: 32100, timing: { scene: 2, comboNum: 1 } } },
    ],
  } });
  expect(engine.getSnapshot()).toMatchObject({ startSkillCount: 2, gaugePoints: 1234.0001 });
  expect(engine.step(150).snapshot.afterSkillCount).toBe(0);
  const s = engine.step(300).snapshot;
  expect(s.afterSkillCount).toBe(1);
  expect(s.gaugePoints! - s.beforeAfterPoints!).toBeCloseTo(642);
});
