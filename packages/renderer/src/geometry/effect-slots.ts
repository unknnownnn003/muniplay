/**
 * The game removes completed entries (b36460), then evicts the first
 * survivor only at capacity (b33270) and appends the new one (b35d60).
 * Keep storage indices stable. Use insertion order even on a chord.
 */
export class EffectSlots {
  private readonly order: Float64Array;
  private readonly end: Float64Array;
  private serial = 0;
  /** Slot indices from the oldest to the newest acquisition. */
  readonly drawOrder: Uint16Array;

  constructor(size: number) {
    this.order = new Float64Array(size);
    this.drawOrder = Uint16Array.from({ length: size }, (_, i) => i);
    this.end = new Float64Array(size).fill(-Infinity);
  }

  reset(): void {
    this.serial = 0;
    this.end.fill(-Infinity);
  }

  acquire(start: number, duration: number, first = 0, count = this.end.length): number {
    let slot = first;
    for (let i = first; i < first + count; i++) {
      if (this.end[i] <= start) {
        slot = i;
        break;
      }
      if (this.order[i] < this.order[slot]) slot = i;
    }
    this.order[slot] = ++this.serial;
    const list = this.drawOrder;
    list.copyWithin(list.indexOf(slot), list.indexOf(slot) + 1);
    list[list.length - 1] = slot;
    this.end[slot] = start + duration;
    return slot;
  }
}
