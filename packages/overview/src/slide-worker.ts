import { buildSlidePlan, createSlideJudge, type ChartData, type PlayOptions, type SlideRoute, type SlideVerdict, type SlidePlan, type SlidePlanOptions, type SlidePlanTarget } from '@muniplay/core';

type Init = { kind: 'init'; chart: ChartData; options: PlayOptions };
type Job = { id: number; noteId: number } & ({ kind: 'plan'; target: SlidePlanTarget } | { kind: 'judge'; route: SlideRoute; target: SlidePlanTarget; twoHands?: boolean; holdIds?: readonly number[] });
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
      // The displayed chart is already mirrored.
      judge ??= createSlideJudge(data.chart, { ...data.options, mirror: false });
      if (job.kind === 'judge') return { id: job.id, kind: 'judge', verdict: judge.judge(job.noteId, job.route, { target: job.target, twoHands: job.twoHands, holdIds: job.holdIds }) };
      const options: SlidePlanOptions = { playOptions: data.options, judge, target: job.target };
      return { id: job.id, kind: 'plan', plan: buildSlidePlan(data.chart, job.noteId, options) };
    } catch {
      return { id: job.id, kind: 'error' };
    }
  };
}
