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
