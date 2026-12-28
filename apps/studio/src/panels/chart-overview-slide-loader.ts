/// <reference types="vite/client" />
import type { ChartData, NoteData, PlayOptions } from '@muniplay/core';
import SlideWorker from './chart-overview-slide-worker.ts?worker&inline';
import { EMPTY_SLIDE_DEMO, prepareSlideDemo, type SlideDemo, type SlideDemoRequest } from './chart-overview-slide-demo.js';
import { firstIndex } from './chart-overview-model.js';

interface PendingDemo {
  note: NoteData;
  receive: (demo: SlideDemo) => void;
}

const tickPosition = (tick: ChartData['judgeTicks'][number]) => tick.resTick;

export class OverviewSlideLoader {
  private cache = new WeakMap<NoteData, SlideDemo>();
  private worker?: Worker;
  private workerFailed = false;
  private chart?: ChartData;
  private playOptions?: PlayOptions;
  private pending?: PendingDemo;
  private running?: PendingDemo;
  private input?: SlideDemoRequest;
  private timer = 0;

  configure(chart: ChartData, play: PlayOptions): void {
    const old = this.playOptions;
    if (chart === this.chart && old && old.judgePreset === play.judgePreset && old.offsetA === play.offsetA &&
      old.offsetB === play.offsetB && old.applyOffsetA === play.applyOffsetA && old.mirror === play.mirror) return;
    this.reset();
    this.chart = chart;
    this.playOptions = play;
  }

  show(note: NoteData, receive: PendingDemo['receive']): void {
    const cached = this.cache.get(note);
    if (cached) {
      receive(cached);
      return;
    }
    this.pending = { note, receive };
    this.queue();
  }

  hide(): void {
    this.pending = undefined;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = 0;
  }

  reset(): void {
    this.hide();
    this.worker?.terminate();
    this.worker = undefined;
    this.running = this.input = undefined;
    this.chart = this.playOptions = undefined;
    this.cache = new WeakMap();
  }

  private queue(): void {
    if (!this.pending || this.running || this.timer) return;
    // Give the card a paint opportunity and avoid starting work for a passing hover.
    this.timer = window.setTimeout(this.start, 40);
  }

  private readonly start = (): void => {
    this.timer = 0;
    if (!this.pending || !this.chart || !this.playOptions) return;
    const { note } = this.running = this.pending;
    const { header, judgeTicks } = this.chart;
    const first = firstIndex(judgeTicks, note.resTick, tickPosition);
    const ticks = [];
    for (let i = first; i < judgeTicks.length && judgeTicks[i].resTick <= note.endResTick; i++) {
      if (judgeTicks[i].noteId === note.id) ticks.push(judgeTicks[i]);
    }
    this.input = { chart: { header, judgeTicks: ticks }, note, playOptions: this.playOptions };
    if (!this.workerFailed && typeof Worker !== 'undefined') {
      try {
        const worker = this.worker ??= new SlideWorker();
        worker.onmessage = this.receive;
        worker.onerror = this.workerError;
        worker.postMessage(this.input);
        return;
      } catch {
        this.workerError();
        return;
      }
    }
    this.compute();
  };

  private readonly receive = (event: MessageEvent<SlideDemo>): void => {
    if (event.currentTarget === this.worker) this.finish(event.data);
  };

  private readonly workerError = (event?: Event): void => {
    if (event && event.currentTarget !== this.worker) return;
    event?.preventDefault();
    this.workerFailed = true;
    this.worker?.terminate();
    this.worker = undefined;
    if (!this.input) return;
    if (this.pending?.note === this.running?.note) this.compute();
    else this.finish(undefined);
  };

  private compute(): void {
    let demo;
    try {
      demo = prepareSlideDemo(this.input!);
    } catch {
      demo = EMPTY_SLIDE_DEMO;
    }
    this.finish(demo);
  }

  private finish(demo: SlideDemo | undefined): void {
    const note = this.running?.note;
    this.running = this.input = undefined;
    if (note && demo) {
      this.cache.set(note, demo);
      if (this.pending?.note === note) {
        const { receive } = this.pending;
        this.pending = undefined;
        receive(demo);
      }
    }
    this.queue();
  }
}
