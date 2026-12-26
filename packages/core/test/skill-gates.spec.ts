import { expect, it } from 'vitest';
import { ScoreTracker, JudgeGrade as G, buildSkillRuntime, BUILTIN_SKILLS } from '@muniplay/core';

it('triggers the same 100-combo milestone after a break', () => {
  const s = new ScoreTracker(201, 20_100, buildSkillRuntime(BUILTIN_SKILLS['104001'], 1));
  for (let i = 0; i < 201; i++) s.record(i === 100 ? G.GUILTY : G.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(s.getSkillRecoverPoints()).toBe(7000);
});

it('compares lost points, including equality, independently of achieved score', () => {
  const skill = buildSkillRuntime({
    id: '990001', name: 'loss', category: 'Test', maxLv: 1,
    substances: [{ type: 3, deathPenalty: { enableLostScoreNum: true, lostScoreNum: 255_000 } }],
  }, 1);
  const s = new ScoreTracker(2, 200, skill);
  s.record(G.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(false);
  s.record(G.ATTACK, 'LATE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(true);
});

it('checks possible max combo after a miss and keeps the previous best', () => {
  const skill = buildSkillRuntime({
    id: '990002', name: 'combo', category: 'Test', maxLv: 1,
    substances: [{ type: 3, deathPenalty: { enablePossibleMaxComboNum: true, possibleMaxComboNum: 2 } }],
  }, 1);
  const s = new ScoreTracker(3, 300, skill);
  s.record(G.JUSTICE, 'FAST', 'TAP', 100);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(true);
  s.reset();
  s.record(G.JUSTICE, 'FAST', 'TAP', 100);
  s.record(G.ATTACK, 'FAST', 'TAP', 100);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(false);
});

it('checks the countdown after consuming a use, independently of the grade count limit', () => {
  const skill = buildSkillRuntime({
    id: '990003', name: 'counter', category: 'Test', maxLv: 1,
    useLimit: true, counterType: 2, useNum: 1,
    substances: [{ type: 3, deathPenalty: {
      notesJudgeResultId: 1, countNum: 3, enableSkillCounterZero: true,
    } }],
  }, 1);
  const s = new ScoreTracker(4, 400, skill);
  s.record(G.JUSTICE, 'FAST', 'TAP', 100);
  expect(s.getSkillRemaining()).toBe(1);
  s.record(G.ATTACK, 'FAST', 'TAP', 100);
  expect(s.getSkillRemaining()).toBe(0);
  expect(s.getSkillActionCount()).toBe(1);
  expect(s.isSkillFailed()).toBe(true);
  expect(s.getGaugePoints()).toBe(0);
  expect(s.checkArcadeSkip('SSS+')).toBe(false);
  s.reset();
  expect(s.isSkillFailed()).toBe(false);
  expect(s.getSkillRemaining()).toBe(1);
});

it('only compares a zero count on a qualifying grade and evaluates every penalty', () => {
  const skill = buildSkillRuntime({
    id: '990004', name: 'parallel', category: 'Test', maxLv: 1,
    useLimit: true, counterType: 2, useNum: 3,
    substances: [0, 1].map(countNum => ({
      type: 3, deathPenalty: { notesJudgeResultId: 0, countNum },
    })),
  }, 1);
  const s = new ScoreTracker(3, 300, skill);
  s.record(G.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(false);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.isSkillFailed()).toBe(true);
  expect(s.getSkillActionCount()).toBe(2);
  expect(s.getSkillRemaining()).toBe(1);
});

it('adds one crossing epsilon for a whole end group that recovers from zero', () => {
  const skill = buildSkillRuntime({
    id: '990005', name: 'after', category: 'Test', maxLv: 1,
    substances: [100, 250].map(valueAddGauge => ({
      type: 0, gaugeAssist: { timing: { scene: 3 }, valueAddGauge },
    })),
  }, 1);
  const s = new ScoreTracker(1, 100, skill);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.getBeforeAfterPoints()).toBe(0);
  expect(s.getAfterSkillCount()).toBe(2);
  expect(s.getGaugePoints()).toBe(3.5001);
  expect(s.getRawGaugePoints()).toBe(0);
});

it.each([
  [G.GUILTY, 0], [G.ATTACK, 1], [G.JUSTICE, 2],
  [G.JUSTICE_CRITICAL, 3], [G.JUSTICE_HEAVEN, 3],
] as const)('adds qualifying solo end awards once for grade %i', (grade, earned) => {
  const skill = buildSkillRuntime({
    id: '990006', name: 'award', category: 'Test', maxLv: 1,
    substances: [1, 2, 3, 4].map(award => ({
      type: 0, gaugeAssist: { timing: { scene: 2, award }, valueAddGauge: 100 },
    })),
  }, 1);
  const s = new ScoreTracker(1, 100, skill);
  s.record(grade, 'NONE', 'TAP', 100);
  expect(s.getAfterSkillCount()).toBe(earned);
  expect(s.getGaugePoints() - s.getBeforeAfterPoints()).toBeCloseTo(earned, 6);
});

it('combines a scene 2 award with its accumulated points in one entry', () => {
  const skill = buildSkillRuntime({
    id: '990007', name: 'combined', category: 'Test', maxLv: 1,
    substances: [{ type: 0, gaugeAssist: {
      timing: { scene: 2, award: 1, comboNum: 1 }, valueAddGauge: 100,
    } }],
  }, 1);
  const s = new ScoreTracker(2, 200, skill);
  for (let i = 0; i < 2; i++) s.record(G.JUSTICE, 'NONE', 'TAP', 100);
  expect(s.getAfterSkillCount()).toBe(1);
  expect(s.getGaugePoints() - s.getBeforeAfterPoints()).toBeCloseTo(3, 6);
});
