import { JudgeGrade, type JudgeTick } from '../types.js';

export const RESULT_NOTE_GROUPS = ['TAP', 'HLD', 'SLD', 'AIR', 'FLK'] as const;

export interface ResultJudgement {
  readonly tickId: number;
  readonly grade: JudgeGrade;
  readonly fastLate: 'NONE' | 'FAST' | 'LATE';
}

/** Result rows are TAP, HOLD, SLIDE, AIR and FLICK in SRD order. */
export function summarizeResultJudgements(ticks: readonly JudgeTick[], history: readonly ResultJudgement[]) {
  const notes = RESULT_NOTE_GROUPS.map(() => [0, 0, 0, 0]);
  const fast = [0, 0, 0];
  const late = [0, 0, 0];
  for (const event of history) {
    const group = ticks[event.tickId]?.judgeGroup;
    if (!group) continue;
    const grade = event.grade >= JudgeGrade.JUSTICE_CRITICAL ? 0
      : event.grade === JudgeGrade.JUSTICE ? 1
      : event.grade === JudgeGrade.ATTACK ? 2 : 3;
    if (group !== 'MNE') notes[RESULT_NOTE_GROUPS.indexOf(group)][grade]++;
    if (grade < 3) {
      if (event.fastLate === 'FAST') fast[grade]++;
      if (event.fastLate === 'LATE') late[grade]++;
    }
  }
  return { notes, fast, late };
}

export function resultRecord(score: number, previousBest: number | undefined, eligible: boolean) {
  return {
    previousBest,
    difference: previousBest === undefined ? undefined : score - previousBest,
    isNew: eligible && score > (previousBest ?? -1),
  };
}
