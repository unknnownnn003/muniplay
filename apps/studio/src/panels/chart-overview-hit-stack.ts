import type { OverviewMark, OverviewRibbon } from './chart-overview-model.js';

type BodyMark = { -readonly [K in keyof OverviewMark]: OverviewMark[K] };

export function sameOverviewNote(a: OverviewMark, b: OverviewMark): boolean {
  return a === b || (!!a.longJudgements && a.longJudgements === b.longJudgements);
}

export function isOverviewBody(mark: OverviewMark): boolean {
  return mark.tickIndex < 0 && mark.style === 'checkpoint';
}

interface RankedMark {
  mark: OverviewMark;
  rank: number;
  distance: number;
}

export class OverviewHitStack {
  count = 0;
  private readonly ranked: RankedMark[] = [];
  private readonly bodies: BodyMark[] = [];
  private readonly hoverBodies: BodyMark[] = [];
  private bodyCount = 0;
  private readonly hit: { resTick: number; mark?: OverviewMark } = { resTick: 0 };
  private readonly emptyHit = { resTick: 0 };

  reset(): void {
    this.count = this.bodyCount = 0;
    this.hit.mark = undefined;
  }

  release(): void {
    this.reset();
    this.ranked.length = this.bodies.length = this.hoverBodies.length = 0;
  }

  markAt(index: number): OverviewMark {
    return this.ranked[index].mark;
  }

  body(ribbon: OverviewRibbon, resTick: number, lane: number, width: number): OverviewMark {
    const i = this.bodyCount++;
    const mark = this.bodies[i] ?? (this.bodies[i] = {
      kind: ribbon.kind, style: 'checkpoint', tickIndex: -1, height: 1.6, resTick, lane, width,
    });
    mark.kind = ribbon.kind;
    mark.resTick = resTick;
    mark.lane = lane;
    mark.width = width;
    mark.color = ribbon.color;
    mark.longJudgements = ribbon.judgements;
    return mark;
  }

  add(mark: OverviewMark, rank: number, distance = 0, laterWins = false): void {
    const ranked = this.ranked;
    let insert = this.count;
    let replace = this.count;
    for (let i = 0; i < this.count; i++) {
      const other = ranked[i];
      const before = rank > other.rank || (rank === other.rank && (distance < other.distance ||
        (laterWins && distance === other.distance)));
      if (before && insert === this.count) insert = i;
      if (sameOverviewNote(mark, other.mark)) {
        if (!before) return;
        replace = i;
        break;
      }
    }
    const entry = ranked[replace] ?? { mark, rank, distance };
    if (replace === this.count) this.count++;
    entry.mark = mark;
    entry.rank = rank;
    entry.distance = distance;
    for (let j = replace; j > insert; j--) ranked[j] = ranked[j - 1];
    ranked[insert] = entry;
  }

  finish(resTick: number, mark?: OverviewMark): typeof this.hit {
    if (!mark) {
      this.count = 0;
      this.emptyHit.resTick = resTick;
      return this.emptyHit;
    }
    // Touch slop and snapped tails can win the original hit without adding nearby alternatives.
    this.add(mark, Infinity);
    this.hit.resTick = resTick;
    this.hit.mark = mark;
    return this.hit;
  }

  hoverMark(mark: OverviewMark | undefined, previous: OverviewMark | undefined): OverviewMark | undefined {
    if (!mark || !isOverviewBody(mark)) return mark;
    if (previous && isOverviewBody(previous) && sameOverviewNote(mark, previous) &&
      mark.resTick === previous.resTick && mark.lane === previous.lane && mark.width === previous.width) return previous;
    const i = previous && previous === this.hoverBodies[0] ? 1 : 0;
    const saved = this.hoverBodies[i];
    return saved ? Object.assign(saved, mark) : (this.hoverBodies[i] = { ...mark });
  }
}
