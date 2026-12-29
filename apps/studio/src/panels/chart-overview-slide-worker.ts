import { buildSlidePlan, createSlideJudge, type ChartData, type PlayOptions, type SlideRoute, type SlideVerdict } from '@muniplay/core';

import type { SlideTarget, TargetSlideOptions, TargetSlidePlan } from './chart-overview-slide-target.js';

type Init = { kind: 'init'; chart: ChartData; options: PlayOptions };
type Job = { id: number; noteId: number } & ({ kind: 'plan'; target: SlideTarget } | { kind: 'judge'; route: SlideRoute });
export type SlideWorkerRequest = Init | Job;
export type SlideWorkerReply = { id: number } & ({ kind: 'plan'; plan: TargetSlidePlan } |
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
      // The displayed chart is already mirrored.
      judge ??= createSlideJudge(data.chart, { ...data.options, mirror: false });
      if (job.kind === 'judge') return { id: job.id, kind: 'judge', verdict: judge.judge(job.noteId, job.route) };
      const options: TargetSlideOptions = { playOptions: data.options, judge, target: job.target };
      return { id: job.id, kind: 'plan', plan: buildSlidePlan(data.chart, job.noteId, options) };
    } catch {
      return { id: job.id, kind: 'error' };
    }
  };
}
