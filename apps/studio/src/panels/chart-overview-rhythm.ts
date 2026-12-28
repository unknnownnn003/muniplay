import { formatNoteFraction, noteFraction, type ChartLayout, type NoteFraction } from '@muniplay/core';
import type { BeatScale } from './chart-overview-bpm.js';
import type { OverviewAxis } from './chart-overview-axis.js';

const CHORD_MS = 4;
const EPSILON = 1e-6;

interface RhythmMoment {
  readonly resTick: number;
  lastPosition: number;
  text: string;
  minWidth: number;
  previousChange: number;
  nextChange: number;
}

export function formatOverviewFraction(fraction: NoteFraction | null): string {
  if (fraction?.approximate && fraction.numerator === 1 && fraction.denominator === 128) return '<1/64';
  return formatNoteFraction(fraction);
}

export class OverviewRhythm {
  readonly moments: readonly RhythmMoment[];

  constructor(layout: ChartLayout, private readonly axis: OverviewAxis,
    private readonly beats: BeatScale, private readonly resolution: number) {
    const moments: RhythmMoment[] = [];
    const chord = axis.distanceAtMs(CHORD_MS);
    for (const { resTick } of layout.moments) {
      const previous = moments[moments.length - 1];
      // Compare against the first strike so a run of fast notes cannot chain into one chord.
      if (previous && resTick - previous.resTick <= chord + EPSILON) previous.lastPosition = resTick;
      else moments.push({ resTick, lastPosition: resTick, text: '', minWidth: 0, previousChange: -1, nextChange: -1 });
    }

    let previousChange = -1;
    for (let i = 0; i < moments.length; i++) {
      const moment = moments[i];
      moment.previousChange = previousChange;
      if (i + 1 === moments.length) break;
      moment.text = formatOverviewFraction(this.fraction(moment.resTick, moments[i + 1].resTick));
      moment.minWidth = moment.text.length * 4 - 1;
      if (moment.text !== moments[i - 1]?.text) previousChange = i;
    }
    let nextChange = moments.length;
    for (let i = moments.length - 1; i >= 0; i--) {
      const moment = moments[i];
      moment.nextChange = nextChange;
      if (moment.text && moment.text !== moments[i - 1]?.text) nextChange = i;
    }
    this.moments = moments;
  }

  fractionsAt(position: number): { previous: NoteFraction | null; next: NoteFraction | null } {
    const { moments } = this;
    let lo = 0;
    let hi = moments.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (moments[mid].resTick <= position + EPSILON) lo = mid + 1;
      else hi = mid;
    }
    const chord = moments[lo - 1];
    const inside = chord && position <= chord.lastPosition + EPSILON;
    const before = moments[lo - (inside ? 2 : 1)];
    const after = moments[lo];
    const origin = inside ? chord.resTick : position;
    return {
      previous: before ? this.fraction(before.resTick, origin) : null,
      next: after ? this.fraction(origin, after.resTick) : null,
    };
  }

  private fraction(from: number, to: number): NoteFraction {
    const start = this.axis.toTick(from);
    const end = this.axis.toTick(to);
    const counted = this.fractionOf(this.beats.at(end) - this.beats.at(start));
    // A brief real tempo change has no clean value in the tempo around it, but its written one is exact.
    const written = counted.approximate ? this.fractionOf(end - start) : counted;
    return written.approximate ? counted : written;
  }

  private fractionOf(distance: number): NoteFraction {
    const whole = Math.round(distance);
    return noteFraction(Math.abs(whole - distance) < EPSILON ? whole : distance, this.resolution);
  }
}
