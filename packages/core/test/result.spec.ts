import { expect, it } from 'vitest';
import { JudgeGrade, resolveScoreRank, resultRecord, summarizeResultJudgements, type JudgeTick } from '../src/index.js';

it('uses the Mate score-rank table at both sides of every boundary', () => {
  const boundaries = [
    [0, 'D'], [500000, 'C'], [600000, 'B'], [700000, 'BB'], [800000, 'BBB'],
    [900000, 'A'], [925000, 'AA'], [950000, 'AAA'], [975000, 'S'], [990000, 'S+'],
    [1000000, 'SS'], [1005000, 'SS+'], [1007500, 'SSS'], [1009000, 'SSS+'],
  ] as const;
  for (let i = 0; i < boundaries.length; i++) {
    const [score, rank] = boundaries[i];
    expect(resolveScoreRank(score)).toBe(rank);
    if (i > 0) expect(resolveScoreRank(score - 1)).toBe(boundaries[i - 1][1]);
  }
});

it('keeps the old best, signed difference, ties and record eligibility distinct', () => {
  expect(resultRecord(900000, undefined, true)).toEqual({ previousBest: undefined, difference: undefined, isNew: true });
  expect(resultRecord(900000, 900000, true).isNew).toBe(false);
  expect(resultRecord(900000, 900500, true).difference).toBe(-500);
  expect(resultRecord(900000, 899000, false)).toEqual({ previousBest: 899000, difference: 1000, isNew: false });
});

it('groups result details by the chart judge group and combines Heaven with Critical', () => {
  const ticks = [{ judgeGroup: 'AIR' }, { judgeGroup: 'TAP' }, { judgeGroup: 'MNE' },
    { judgeGroup: 'SLD' }, { judgeGroup: 'FLK' }] as JudgeTick[];
  const detail = summarizeResultJudgements(ticks, [
    { tickId: 0, grade: JudgeGrade.JUSTICE_HEAVEN, fastLate: 'NONE' },
    { tickId: 1, grade: JudgeGrade.JUSTICE, fastLate: 'FAST' },
    { tickId: 2, grade: JudgeGrade.GUILTY, fastLate: 'NONE' },
    { tickId: 3, grade: JudgeGrade.ATTACK, fastLate: 'LATE' },
    { tickId: 4, grade: JudgeGrade.GUILTY, fastLate: 'NONE' },
  ]);
  expect(detail.notes).toEqual([[0, 1, 0, 0], [0, 0, 0, 0], [0, 0, 1, 0], [1, 0, 0, 0], [0, 0, 0, 1]]);
  expect(detail.fast).toEqual([0, 1, 0]);
  expect(detail.late).toEqual([0, 0, 1]);
});
