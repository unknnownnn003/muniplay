import type { ChartData, PlayOptions, SlideRoute, SlideVerdict } from '@muniplay/core';
import type { SlidePlan } from './chart-overview-slide-plan-types.js';
import { createSlideJudge } from '@muniplay/core';
import { buildSlidePlan } from './chart-overview-slide-stub.js';

type Init = { kind: 'init'; chart: ChartData; options: PlayOptions };
type Job = { id: number; noteId: number } & ({ kind: 'plan' } | { kind: 'judge'; route: SlideRoute });
export type SlideWorkerRequest = Init | Job;
export type SlideWorkerReply = { id: number } & ({ kind: 'plan'; plan: SlidePlan } |
  { kind: 'judge'; verdict: SlideVerdict } | { kind: 'error' });

export function slideWorkerSession() {
  let data: Init | undefined;
  let judge: ReturnType<typeof createSlideJudge> | undefined;
  return (job: SlideWorkerRequest): SlideWorkerReply | undefined => {
    if (job.kind === 'init') {
      data = job;
      judge = undefined;
      return;
    }
    try {
      if (!data) return { id: job.id, kind: 'error' };
      judge ??= createSlideJudge(data.chart, data.options);
      if (job.kind === 'judge') return { id: job.id, kind: 'judge', verdict: judge.judge(job.noteId, job.route) };
      return { id: job.id, kind: 'plan', plan: buildSlidePlan(data.chart, job.noteId, { playOptions: data.options, judge }) };
    } catch {
      return { id: job.id, kind: 'error' };
    }
  };
}
