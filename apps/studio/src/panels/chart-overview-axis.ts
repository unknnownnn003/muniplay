import { chartTickAtMs, resTickToMsec, type ChartData, type ChartLayout } from '@muniplay/core';

/**
 * The overview's vertical axis. The game scrolls by time, so charts write tuplets as short BPM changes that look uneven
 * in ticks. Positions are ticks stretched to real time and measured at the chart's main BPM; both agree in a chart
 * with one BPM.
 */
export class OverviewAxis {
  private readonly ticks: number[] = [];
  private readonly positions: number[] = [];
  /** Position units per tick, from each entry to the next. */
  private readonly rates: number[] = [];
  private readonly positionPerMs: number;

  constructor(private readonly chart: ChartData) {
    const bpms = chart.bpmTable.filter(({ bpm }) => bpm > 0);
    const lengths = new Map<number, number>();
    bpms.forEach(({ bpm, resTick }, i) => {
      const end = Math.min(chart.finalRes, bpms[i + 1]?.resTick ?? chart.finalRes);
      if (end > resTick) lengths.set(bpm, (lengths.get(bpm) ?? 0) + (end - resTick) / bpm);
    });
    let main = bpms[0]?.bpm ?? 1;
    for (const [bpm, length] of lengths) if (length > (lengths.get(main) ?? 0)) main = bpm;
    this.positionPerMs = main * chart.header.resolution / 240_000;
    let position = bpms.length ? bpms[0].resTick * (main / bpms[0].bpm) : 0;
    for (let i = 0; i < bpms.length; i++) {
      const rate = main / bpms[i].bpm;
      this.ticks.push(bpms[i].resTick);
      this.positions.push(position);
      this.rates.push(rate);
      if (i + 1 < bpms.length) position += (bpms[i + 1].resTick - bpms[i].resTick) * rate;
    }
  }

  private find(values: readonly number[], value: number): number {
    let lo = 0;
    let hi = values.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (values[mid] <= value) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  toPosition(tick: number): number {
    if (!this.ticks.length) return tick;
    const i = this.find(this.ticks, tick);
    return this.positions[i] + (tick - this.ticks[i]) * this.rates[i];
  }

  toTick(position: number): number {
    if (!this.ticks.length) return position;
    const i = this.find(this.positions, position);
    const tick = this.ticks[i] + (position - this.positions[i]) / this.rates[i];
    const whole = Math.round(tick);
    return Math.abs(tick - whole) < 1e-6 ? whole : tick;
  }

  atMs(ms: number): number {
    // Player times are rounded, so a seek to a note must not land just before it and in the previous column.
    const tick = chartTickAtMs(this.chart, ms);
    const whole = Math.round(tick);
    return this.toPosition(Math.abs(tick - whole) < 0.02 ? whole : tick);
  }

  toMs(position: number): number {
    return resTickToMsec(this.chart.bpmTable, this.toTick(position), this.chart.header.resolution);
  }

  distanceAtMs(duration: number): number {
    return duration * this.positionPerMs;
  }

  place(layout: ChartLayout): ChartLayout {
    const span = <T extends { startTick: number; endTick: number }>(item: T): T =>
      ({ ...item, startTick: this.toPosition(item.startTick), endTick: this.toPosition(item.endTick) });
    const point = <T extends { resTick: number }>(item: T): T => ({ ...item, resTick: this.toPosition(item.resTick) });
    return {
      measures: layout.measures.map(span), moments: layout.moments.map(point), bpms: layout.bpms.map(point),
      soflan: layout.soflan.map(span), endTick: this.toPosition(layout.endTick),
    };
  }
}
