import { expect, it } from 'vitest';
import { JudgeGrade as G, ScoreTracker } from '@muniplay/core';

it('caps streaks independently of counts and restarts on Attack after Guilty', () => {
  const s = new ScoreTracker(100_003, 10_000_300);
  for (let i = 0; i < 100_000; i++) s.record(G.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
  expect(s.getCombo()).toBe(99_999);
  expect(s.cloneCounts().jhv).toBe(100_000);
  s.record(G.GUILTY, 'LATE', 'TAP', 100);
  expect(s.getCombo()).toBe(0);
  s.record(G.ATTACK, 'FAST', 'TAP', 100);
  s.record(G.JUSTICE, 'LATE', 'TAP', 100);
  expect(s.getCombo()).toBe(2);
  expect(s.getMaxCombo()).toBe(99_999);
  expect(s.getScore()).toBe(Math.floor((101 * 100_000 + 150) * 10_000 / 100_003));
  expect(s.getScore() + s.getCeilingDeduction()).toBe(1_010_000);
});
