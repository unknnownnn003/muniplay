/// <reference types="vite/client" />
import type { ChartData, PlayOptions, SlideRoute, SlideVerdict } from '@muniplay/core';
import type { SlidePlan } from './chart-overview-slide-plan-types.js';
import { slideWorkerSession, type SlideWorkerReply, type SlideWorkerRequest } from './chart-overview-slide-worker.js';
import WorkerEntry from './chart-overview-slide-worker-entry.ts?worker&inline';

type Job = Exclude<SlideWorkerRequest, { kind: 'init' }>;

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

  plan(noteId: number, receive: (plan?: SlidePlan) => void): void {
    this.hide();
    const cached = this.cache.get(noteId);
    if (cached) { receive(cached); return; }
    const hover = this.hover;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const computing = this.plans.has(noteId);
      this.plans.set(noteId, plan => { if (this.hover === hover) receive(plan); });
      if (computing) return;
      this.send({ kind: 'plan', id: ++this.sequence, noteId }, reply => {
        const plan = reply?.kind === 'plan' ? reply.plan : undefined;
        if (plan) this.cache.set(noteId, plan);
        const finish = this.plans.get(noteId);
        this.plans.delete(noteId);
        finish?.(plan);
      });
    }, 40);
  }

  judge(noteId: number, route: SlideRoute, receive: (verdict?: SlideVerdict) => void): void {
    this.send({ kind: 'judge', id: ++this.sequence, noteId, route }, reply => {
      receive(reply?.kind === 'judge' ? reply.verdict : undefined);
    });
  }

  private send(job: Job, receive: (reply?: SlideWorkerReply) => void): void {
    if (!this.data) { receive(); return; }
    if (!this.worker && !this.local) {
      if (typeof Worker !== 'undefined') {
        try {
          const worker = this.worker = new WorkerEntry();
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
        this.local(this.data);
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
