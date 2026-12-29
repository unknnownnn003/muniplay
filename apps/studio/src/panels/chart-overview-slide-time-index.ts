import { firstIndex } from './chart-overview-model.js';

/** A start-time index that also finds long spans entering the window from below. */
export class SlideTimeIndex<T> {
  private readonly values: T[];
  private readonly ends: Float64Array;
  private readonly base: number;

  constructor(values: readonly T[], private readonly start: (entry: T) => number, end: (entry: T) => number) {
    this.values = Array.from(values).sort((a, b) => start(a) - start(b));
    let base = 1;
    while (base < values.length) base *= 2;
    this.base = base;
    this.ends = new Float64Array(base * 2);
    this.ends.fill(-Infinity);
    for (let i = 0; i < this.values.length; i++) this.ends[base + i] = end(this.values[i]);
    for (let i = base - 1; i > 0; i--) this.ends[i] = Math.max(this.ends[i * 2], this.ends[i * 2 + 1]);
  }

  visit(from: number, to: number, receive: (entry: T) => void): void {
    const upper = firstIndex(this.values, to + 1e-6, this.start);
    if (upper) this.visitNode(1, 0, this.base, upper, from, receive);
  }

  private visitNode(node: number, lo: number, hi: number, upper: number, from: number, receive: (entry: T) => void): void {
    if (lo >= upper || this.ends[node] < from) return;
    if (hi - lo === 1) { receive(this.values[lo]); return; }
    const mid = (lo + hi) >>> 1;
    this.visitNode(node * 2, lo, mid, upper, from, receive);
    this.visitNode(node * 2 + 1, mid, hi, upper, from, receive);
  }
}
