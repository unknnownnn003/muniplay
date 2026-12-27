import type { FrameInputEvent } from '@muniplay/core';
import type { RenderInputVisualState } from '../renderer-bridge.js';

export interface PointerTouchSample {
  readonly id: number;
  readonly lane: number;
  readonly pressed: boolean;
}

export interface InputSlotState {
  groundMask: number;
  airMask: number;
  groundPressure: Float32Array;
  hasCustomPressure: boolean;
  pointers: PointerTouchSample[];
}

export interface InputHubOptions {
  /** Translates a `performance.now()` timestamp into exact 60fps chart frames. */
  perfTimeToFrame?: (perfTimeMs: number) => number;
  /** Maximum queued timestamped events before dropping oldest (default `256`). */
  maxQueueLength?: number;
  /** Optional listener invoked whenever merged visual state changes. */
  onStateChange?: (state: RenderInputVisualState) => void;
}

/**
 * Collapses a 32-bit `(lane * 2 + row)` ground mask into a 16-bit lane mask (bits 0..15).
 */
export function groundMaskToLanesMask(groundMask: number): number {
  let lanes = 0;
  const u = groundMask >>> 0;
  for (let lane = 0; lane < 16; lane++) {
    if (((u >>> (lane * 2)) & 0x3) !== 0) {
      lanes |= 1 << lane;
    }
  }
  return lanes;
}

/**
 * Rasterizes a swept horizontal segment `[fromRawLane, toRawLane]` into a 32-bit
 * ground bitmask for the given sensor `row` (`0` = upper, `1` = lower, `'both'` = both rows).
 * Guarantees fast swipes never skip intermediate lanes.
 */
export function rasterizeSweptLanesMask(
  fromRawLane: number,
  toRawLane: number,
  row: 0 | 1 | 'both' = 1,
): number {
  const minRaw = fromRawLane < toRawLane ? fromRawLane : toRawLane;
  const maxRaw = fromRawLane > toRawLane ? fromRawLane : toRawLane;
  const lo = Math.max(0, Math.floor(minRaw));
  const hi = Math.min(15, Math.floor(maxRaw));
  if (hi < 0 || lo > 15 || lo > hi) return 0;

  let mask = 0;
  for (let lane = lo; lane <= hi; lane++) {
    if (row === 'both') {
      mask = (mask | (1 << (lane * 2)) | (1 << (lane * 2 + 1))) >>> 0;
    } else {
      mask = (mask | (1 << (lane * 2 + row))) >>> 0;
    }
  }
  return mask >>> 0;
}

function defaultPerfNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Multi-adapter input multiplexer merging isolated adapter slots via bitwise OR
 * into 32-bit `groundMask`, `Float32Array(32)` `groundPressure`, and 6-bit `airMask`,
 * while queueing sub-frame timestamped `FrameInputEvent`s translated via `perfTimeToFrame`.
 */
export class InputHub {
  private readonly slots = new Map<string, InputSlotState>();
  private perfTimeToFrameFn: (perfTimeMs: number) => number;
  private readonly maxQueueLength: number;
  private onStateChange?: (state: RenderInputVisualState) => void;

  // Merged state (zero-GC pre-allocated buffers)
  private mergedGroundMask = 0;
  private mergedLanesMask = 0;
  private mergedAirMask = 0;
  private readonly mergedPressure = new Float32Array(32);
  private readonly mergedPointers: PointerTouchSample[] = [];
  private readonly visualStateScratch: RenderInputVisualState;

  // Rising-edge latch between frame polls (ensures sub-frame tap+release is never missed)
  private latchedPressMask = 0;
  private latchedGroundMask = 0;
  private latchedAirMask = 0;

  // Timestamped event queue
  private readonly eventQueue: FrameInputEvent[] = [];
  // Live masks may already include samples newer than the rAF timestamp.
  private lastConsumed: FrameInputEvent | undefined;

  constructor(options?: InputHubOptions) {
    this.perfTimeToFrameFn = options?.perfTimeToFrame ?? ((ts) => ts / (1000 / 60));
    this.maxQueueLength = options?.maxQueueLength ?? 256;
    this.onStateChange = options?.onStateChange;
    this.visualStateScratch = {
      groundMask: 0,
      groundPressure: this.mergedPressure,
      airMask: 0,
    };
  }

  setPerfTimeToFrame(fn: (perfTimeMs: number) => number): void {
    this.perfTimeToFrameFn = fn;
  }

  setOnStateChange(fn?: (state: RenderInputVisualState) => void): void {
    this.onStateChange = fn;
  }

  /** Registers an isolated adapter slot (idempotent). */
  registerAdapter(slotId: string): void {
    if (this.slots.has(slotId)) return;
    this.slots.set(slotId, {
      groundMask: 0,
      airMask: 0,
      groundPressure: new Float32Array(32),
      hasCustomPressure: false,
      pointers: [],
    });
  }

  /** Unregisters an adapter slot and recomputes merged masks. */
  unregisterAdapter(slotId: string): void {
    if (!this.slots.delete(slotId)) return;
    this.recomputeMerged(defaultPerfNow(), true);
  }

  hasAdapter(slotId: string): boolean {
    return this.slots.has(slotId);
  }

  getAdapterIds(): string[] {
    return Array.from(this.slots.keys());
  }

  /** Sweep across the lower beams when a virtual pointer skips them in one event.
   * Physical controllers already report sampled beams and must retain their raw masks. */
  setPointerState(
    slotId: string, groundMask: number, airMask: number,
    timestampPerfMs: number, pointers: readonly PointerTouchSample[],
  ): void {
    const prev = this.slots.get(slotId)?.airMask ?? 0;
    // Cumulative masks 0/1 and 15/31/63 can be over 50 units apart.
    // Cross height 110 in both directions, including on a top-edge release.
    if ((prev <= 1 && airMask >= 15) || (prev >= 15 && airMask <= 1)) {
      this.setSlotState(slotId, groundMask, 0b000111, undefined, timestampPerfMs, pointers);
    }
    this.setSlotState(slotId, groundMask, airMask, undefined, timestampPerfMs, pointers);
  }

  /**
   * Updates an isolated adapter slot and recomputes the bitwise-OR merged state.
   * Automatically registers the slot if not yet registered.
   */
  setSlotState(
    slotId: string,
    groundMask: number,
    airMask: number,
    groundPressure?: Float32Array | ArrayLike<number>,
    timestampPerfMs = defaultPerfNow(),
    pointers?: readonly PointerTouchSample[],
  ): void {
    let slot = this.slots.get(slotId);
    if (!slot) {
      this.registerAdapter(slotId);
      slot = this.slots.get(slotId)!;
    }

    slot.groundMask = groundMask >>> 0;
    slot.airMask = airMask & 0x3f;

    if (groundPressure) {
      slot.hasCustomPressure = true;
      const len = Math.min(32, groundPressure.length);
      for (let i = 0; i < len; i++) {
        const v = groundPressure[i];
        slot.groundPressure[i] = v < 0 ? 0 : v > 1 ? 1 : v;
      }
      for (let i = len; i < 32; i++) {
        slot.groundPressure[i] = 0;
      }
    } else {
      slot.hasCustomPressure = false;
      slot.groundPressure.fill(0);
    }

    slot.pointers.length = 0;
    if (pointers) {
      for (let i = 0; i < pointers.length; i++) {
        slot.pointers.push(pointers[i]);
      }
    }

    this.recomputeMerged(timestampPerfMs, true);
  }

  /** Clears a single adapter slot without affecting other adapters. */
  clearSlot(slotId: string, timestampPerfMs = defaultPerfNow()): void {
    const slot = this.slots.get(slotId);
    if (!slot) return;
    if (slot.groundMask === 0 && slot.airMask === 0 && slot.pointers.length === 0) return;
    slot.groundMask = 0;
    slot.airMask = 0;
    slot.hasCustomPressure = false;
    slot.groundPressure.fill(0);
    slot.pointers.length = 0;
    this.recomputeMerged(timestampPerfMs, true);
  }

  /** Releases all adapter slots immediately (e.g. window blur / pause / stop). */
  releaseAll(timestampPerfMs = defaultPerfNow()): void {
    for (const slot of this.slots.values()) {
      slot.groundMask = 0;
      slot.airMask = 0;
      slot.hasCustomPressure = false;
      slot.groundPressure.fill(0);
      slot.pointers.length = 0;
    }
    this.latchedPressMask = 0;
    this.latchedGroundMask = 0;
    this.latchedAirMask = 0;
    this.eventQueue.length = 0;
    this.lastConsumed = undefined;
    this.recomputeMerged(timestampPerfMs, false);
  }

  getGroundMask(): number {
    return this.mergedGroundMask;
  }

  getLanesMask(): number {
    return this.mergedLanesMask;
  }

  getAirMask(): number {
    return this.mergedAirMask;
  }

  getGroundPressure(): Float32Array {
    return this.mergedPressure;
  }

  /** Returns zero-GC visual input state for `IFieldRenderer.render()`. */
  getVisualState(): RenderInputVisualState {
    this.visualStateScratch.groundMask = this.mergedGroundMask;
    this.visualStateScratch.airMask = this.mergedAirMask;
    return this.visualStateScratch;
  }

  getQueuedEventCount(): number {
    return this.eventQueue.length;
  }

  /**
   * Drains all queued timestamped `FrameInputEvent`s (optionally up to `upToFrame`).
   */
  drainEvents(upToFrame?: number): FrameInputEvent[] {
    if (this.eventQueue.length === 0) return [];
    if (upToFrame === undefined) {
      const drained = this.eventQueue.slice();
      this.lastConsumed = drained[drained.length - 1];
      this.eventQueue.length = 0;
      this.latchedPressMask = 0;
      this.latchedGroundMask = 0;
      this.latchedAirMask = 0;
      return drained;
    }

    const out: FrameInputEvent[] = [];
    let keepFrom = 0;
    for (let i = 0; i < this.eventQueue.length; i++) {
      if (this.eventQueue[i].frame <= upToFrame) {
        out.push(this.eventQueue[i]);
        keepFrom = i + 1;
      } else {
        break;
      }
    }
    if (keepFrom > 0) {
      this.lastConsumed = this.eventQueue[keepFrom - 1];
      this.eventQueue.splice(0, keepFrom);
      // Clear latched masks for drained events; preserve latches only for remaining future events
      let remPress = 0;
      let remGround = 0;
      let remAir = 0;
      for (let i = 0; i < this.eventQueue.length; i++) {
        remPress |= this.eventQueue[i].touch.pressMask;
        remGround |= this.eventQueue[i].touch.groundMask ?? 0;
        remAir |= this.eventQueue[i].air.irMask ?? 0;
      }
      this.latchedPressMask = remPress;
      this.latchedGroundMask = remGround;
      this.latchedAirMask = remAir & 0x3f;
    }
    return out;
  }

  /**
   * Samples steady-state held lanes & Air IR beams at `curFrame` with `pressMask = 0`,
   * without touching `eventQueue` or `latchedPressMask` (safe to call after `drainEvents(curFrame)`).
   */
  sampleCurrentState(curFrame: number): FrameInputEvent {
    if (this.eventQueue.length && this.eventQueue[0].frame > curFrame) {
      const held = this.lastConsumed;
      return {
        frame: curFrame,
        touch: {
          groundMask: held?.touch.groundMask ?? 0,
          lanesMask: held?.touch.lanesMask ?? 0,
          pressMask: 0,
          pointers: held?.touch.pointers?.slice(),
        },
        air: { irMask: held?.air.irMask ?? 0 },
      };
    }
    return {
      frame: curFrame,
      touch: {
        groundMask: this.mergedGroundMask,
        lanesMask: this.mergedLanesMask,
        pressMask: 0,
        pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
      },
      air: {
        irMask: this.mergedAirMask & 0x3f,
      },
    };
  }

  /**
   * Samples the current merged `FrameInputEvent` at `curFrame`, incorporating any
   * rising-edge taps latched since the previous sample so sub-frame taps are never missed.
   * Preserves any future-timestamped events (`ev.frame > curFrame`) in `eventQueue`.
   */
  sampleFrameInput(curFrame: number): FrameInputEvent {
    const queue = this.eventQueue;
    if (queue.length && queue[queue.length - 1].frame > curFrame) {
      const due = this.drainEvents(curFrame);
      const result = this.sampleCurrentState(curFrame);
      for (const ev of due) {
        result.touch.groundMask = ((result.touch.groundMask ?? 0) | (ev.touch.groundMask ?? 0)) >>> 0;
        result.touch.lanesMask |= ev.touch.lanesMask;
        result.touch.pressMask |= ev.touch.pressMask;
        result.air.irMask = (result.air.irMask ?? 0) | (ev.air.irMask ?? 0);
      }
      return result;
    }
    const groundMask = (this.mergedGroundMask | this.latchedGroundMask) >>> 0;
    const lanesMask = groundMaskToLanesMask(groundMask);
    const pressMask = this.latchedPressMask;
    const airMask = (this.mergedAirMask | this.latchedAirMask) & 0x3f;

    // Prune only events <= curFrame so future sub-frame events remain queued for the next rAF
    let drop = 0;
    for (let i = 0; i < this.eventQueue.length; i++) {
      if (this.eventQueue[i].frame <= curFrame) {
        drop = i + 1;
      } else {
        break;
      }
    }
    if (drop > 0) {
      this.lastConsumed = this.eventQueue[drop - 1];
      this.eventQueue.splice(0, drop);
    }

    if (this.eventQueue.length === 0) {
      this.latchedPressMask = 0;
      this.latchedGroundMask = 0;
      this.latchedAirMask = 0;
    } else {
      let remPress = 0;
      let remGround = 0;
      let remAir = 0;
      for (let i = 0; i < this.eventQueue.length; i++) {
        remPress |= this.eventQueue[i].touch.pressMask;
        remGround |= this.eventQueue[i].touch.groundMask ?? 0;
        remAir |= this.eventQueue[i].air.irMask ?? 0;
      }
      this.latchedPressMask = remPress;
      this.latchedGroundMask = remGround;
      this.latchedAirMask = remAir & 0x3f;
    }

    return {
      frame: curFrame,
      touch: {
        groundMask,
        lanesMask,
        pressMask,
        pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
      },
      air: {
        irMask: airMask,
      },
    };
  }

  private recomputeMerged(timestampPerfMs: number, enqueueEvent: boolean): void {
    let groundMask = 0;
    let airMask = 0;
    this.mergedPressure.fill(0);
    this.mergedPointers.length = 0;

    for (const slot of this.slots.values()) {
      groundMask = (groundMask | slot.groundMask) >>> 0;
      airMask |= slot.airMask & 0x3f;

      if (slot.hasCustomPressure) {
        for (let i = 0; i < 32; i++) {
          const p = slot.groundPressure[i];
          if (p > this.mergedPressure[i]) {
            this.mergedPressure[i] = p;
          }
        }
      } else if (slot.groundMask !== 0) {
        for (let i = 0; i < 32; i++) {
          if (((slot.groundMask >>> i) & 1) !== 0) {
            this.mergedPressure[i] = 1.0;
          }
        }
      }

      for (let i = 0; i < slot.pointers.length; i++) {
        this.mergedPointers.push(slot.pointers[i]);
      }
    }

    const lanesMask = groundMaskToLanesMask(groundMask);
    // c52295..c524d6 detects rising edges before folding the two rows.
    const pressMask = groundMaskToLanesMask(groundMask & ~this.mergedGroundMask);

    this.mergedGroundMask = groundMask;
    this.mergedLanesMask = lanesMask;
    this.mergedAirMask = airMask;

    if (enqueueEvent) {
      this.latchedPressMask |= pressMask;
      this.latchedGroundMask |= groundMask;
      this.latchedAirMask |= airMask;

      const frame = this.perfTimeToFrameFn(timestampPerfMs);
      this.eventQueue.push({
        frame,
        touch: {
          groundMask,
          lanesMask,
          pressMask,
          pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
        },
        air: {
          irMask: airMask,
        },
      });
      if (this.eventQueue.length > this.maxQueueLength) {
        this.eventQueue.shift();
      }
    }

    if (this.onStateChange) {
      this.onStateChange(this.getVisualState());
    }
  }
}
