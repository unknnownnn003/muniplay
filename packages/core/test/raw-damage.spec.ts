import { expect, it } from 'vitest';
import { BUILTIN_SKILLS, buildSkillRuntime, gaugeStockBoxes, JudgeGrade as G, ScoreTracker } from '@muniplay/core';

it('uses separate active boxes when boosted and raw gauges straddle 24,000', () => {
  const s = new ScoreTracker(10, 1000, buildSkillRuntime(BUILTIN_SKILLS['104000'], 1));
  for (let i = 0; i < 3; i++) s.record(G.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(s.getGaugePoints()).toBe(31_500.0001);
  expect(s.getRawGaugePoints()).toBe(18_000);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.getGaugePoints()).toBe(30_960.0001);
  expect(s.getRawGaugePoints()).toBe(17_640);
  expect(s.getSkillRecoverPoints()).toBe(13_320);
  expect(gaugeStockBoxes(60_000 - 0.0000001)).toBe(3);
});
