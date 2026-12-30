import { JudgeGrade, type ChartData, type PlayOptions, type SlideRoute, type SlideVerdict, type SlidePlan, type SlidePlanTarget } from '@muniplay/core';
import type { SlideWorkerReply, SlideWorkerRequest, slideWorkerSession } from './slide-worker.js';

type Job = Exclude<SlideWorkerRequest, { kind: 'init' }>;
type Engine = typeof import('./slide-engine.js');

/** The planner is as large as the picture itself. It loads with the first request. */
let engine: Engine | undefined;

export async function loadSlideEngine(): Promise<void> {
  engine = await import('./slide-engine.js');
}

export class OverviewSlideService {
  private readonly cache = new Map<number, SlidePlan>();
  private readonly plans = new Map<number, (plan?: SlidePlan) => void>();
  private readonly requests = new Map<number, (reply?: SlideWorkerReply) => void>();
  private data?: Extract<SlideWorkerRequest, { kind: 'init' }>;
  private worker?: Worker;
  private local?: ReturnType<typeof slideWorkerSession>;
  private sequence = 0;
  private timer = 0;
  private hover = 0;

  configure(chart: ChartData, options: PlayOptions): void {
    const old = this.data?.options;
    if (this.data?.chart === chart && old && old.judgePreset === options.judgePreset &&
        old.offsetA === options.offsetA && old.offsetB === options.offsetB && old.applyOffsetA === options.applyOffsetA &&
        old.mirror === options.mirror) return;
    this.reset();
    this.data = { kind: 'init', chart, options: { ...options } };
  }

  hide(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    this.hover++;
  }

  reset(): void {
    this.hide();
    this.worker?.terminate();
    this.worker = this.local = this.data = undefined;
    this.cache.clear();
    this.plans.clear();
    this.fail();
  }

  plan(noteId: number, receive: (plan?: SlidePlan) => void, receiveJustice?: (plan?: SlidePlan) => void): void {
    this.hide();
    const hover = this.hover;
    this.requestPlan(noteId, JudgeGrade.JUSTICE_HEAVEN, 40, hover, plan => {
      receive(plan);
      if (plan && (plan.distance > 0 || plan.status === 'partial') && receiveJustice && this.hover === hover) this.requestPlan(noteId, JudgeGrade.JUSTICE, 40, hover, receiveJustice);
    });
  }

  private requestPlan(noteId: number, target: SlidePlanTarget, delay: number, hover: number,
    receive: (plan?: SlidePlan) => void): void {
    const key = noteId * 2 + Number(target === JudgeGrade.JUSTICE);
    const cached = this.cache.get(key);
    if (cached) { receive(cached); return; }
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const { data } = this;
      const computing = this.plans.has(key);
      this.plans.set(key, plan => { if (this.hover === hover) receive(plan); });
      if (computing) return;
      this.send({ kind: 'plan', id: ++this.sequence, noteId, target }, reply => {
        // A reply for the previous chart must not answer for the same note of the next one.
        if (this.data !== data) return;
        const plan = reply?.kind === 'plan' ? reply.plan : undefined;
        if (plan) this.cache.set(key, plan);
        const finish = this.plans.get(key);
        this.plans.delete(key);
        finish?.(plan);
      });
    }, delay);
  }

  judge(noteId: number, route: SlideRoute, receive: (verdict?: SlideVerdict) => void,
    target: SlidePlanTarget = JudgeGrade.JUSTICE_HEAVEN, twoHands = false, holdIds?: readonly number[]): void {
    this.send({ kind: 'judge', id: ++this.sequence, noteId, route, target, twoHands, holdIds }, reply => {
      receive(reply?.kind === 'judge' ? reply.verdict : undefined);
    });
  }

  private send(job: Job, receive: (reply?: SlideWorkerReply) => void): void {
    const { data } = this;
    if (!data) { receive(); return; }
    if (!engine) {
      void loadSlideEngine().then(
        () => { if (this.data === data) this.send(job, receive); else receive(); }, () => receive());
      return;
    }
    const { SlideWorker, slideWorkerSession } = engine;
    if (!this.worker && !this.local) {
      if (typeof Worker !== 'undefined') {
        try {
          const worker = this.worker = new SlideWorker();
          worker.onmessage = (event: MessageEvent<SlideWorkerReply>) => {
            if (this.worker !== worker) return;
            const callback = this.requests.get(event.data.id);
            this.requests.delete(event.data.id);
            callback?.(event.data);
          };
          worker.onerror = (event) => {
            if (this.worker !== worker) return;
            event.preventDefault();
            worker.terminate();
            this.worker = undefined;
            if (this.data) { this.local = slideWorkerSession(); this.local(this.data); }
            this.fail();
          };
          worker.postMessage(this.data);
        } catch {
          this.worker?.terminate();
          this.worker = undefined;
        }
      }
      if (!this.worker) {
        this.local = slideWorkerSession();
        this.local(data);
      }
    }
    if (this.worker) {
      this.requests.set(job.id, receive);
      try { this.worker.postMessage(job); }
      catch { this.requests.delete(job.id); receive(); }
    } else receive(this.local?.(job));
  }

  private fail(): void {
    const pending = [...this.requests.values()];
    this.requests.clear();
    for (const callback of pending) callback();
  }
}
