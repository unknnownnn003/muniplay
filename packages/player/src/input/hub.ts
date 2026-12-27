import { TouchStrokeFlags, type FrameInputEvent, type TouchPointer } from '@muniplay/core';
import type { RenderInputVisualState } from '../renderer-bridge.js';

export interface PointerTouchSample extends TouchPointer {}

export interface InputSlotState {
  groundMask: number;
  airMask: number;
  groundPressure: Float32Array;
  hasCustomPressure: boolean;
  pointers: PointerTouchSample[];
  touchStroke?: number;
  strokeBaseMask?: number;
  nativePointer?: boolean;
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
  private mergedTouchStroke = 0;
  private mergedStrokeBaseMask?: number;
  private strokeSlot?: string;
  private nativeInput = false;
  private strokePoll = false;
  private readonly mergedPressure = new Float32Array(32);
  private readonly mergedPointers: PointerTouchSample[] = [];
  private readonly visualStateScratch: RenderInputVisualState;

  // Rising-edge latch between frame polls (ensures sub-frame tap+release is never missed)
  private latchedPressMask = 0;
  private latchedGroundMask = 0;
  private latchedAirMask = 0;

  // Timestamped event queue
  private readonly eventQueue: FrameInputEvent[] = [];
  // A future sample must not change the poll clock before it is consumed.
  private readonly strokePollBefore = new WeakSet<FrameInputEvent>();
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
    if (this.strokeSlot === slotId) this.strokeSlot = undefined;
    this.recomputeMerged(defaultPerfNow(), true);
  }

  hasAdapter(slotId: string): boolean {
    return this.slots.has(slotId);
  }

  enableTouchStrokeClock(slotId: string): void {
    this.setTouchStrokeClock(slotId, true);
    this.strokePoll = !this.nativeInput;
  }

  /** Change the clock for subsequent input from the touch adapter. */
  setTouchStrokeClock(slotId: string, enabled: boolean): void {
    if (enabled) this.strokeSlot = slotId;
    else if (this.strokeSlot === slotId) this.strokeSlot = undefined;
  }

  getAdapterIds(): string[] {
    return Array.from(this.slots.keys());
  }

  /** Sweep across the lower beams when a virtual pointer skips them in one event.
   * Physical controllers already report sampled beams and must retain their raw masks. */
  setPointerState(
    slotId: string, groundMask: number, airMask: number,
    timestampPerfMs: number, pointers: readonly PointerTouchSample[],
    newContacts = 0, flick = 0,
    strokeBaseMask?: number, strokeFromMs?: number, strokeUntilMs?: number, nativePointer = false, reportStarts = true,
  ): void {
    const prev = this.slots.get(slotId)?.airMask ?? 0;
    // Cumulative masks 0/1 and 15/31/63 can be over 50 units apart.
    // Cross height 110 in both directions, including on a top-edge release.
    if ((prev <= 1 && airMask >= 15) || (prev >= 15 && airMask <= 1)) {
      this.setSlotState(slotId, groundMask, 0b000111, undefined, timestampPerfMs, pointers, 0,
        flick, strokeBaseMask, undefined, undefined, nativePointer);
    }
    this.setSlotState(slotId, groundMask, airMask, undefined, timestampPerfMs, pointers, newContacts, flick,
      strokeBaseMask, strokeFromMs, strokeUntilMs, nativePointer, reportStarts);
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
    newContacts = 0,
    flick = 0,
    strokeBaseMask?: number,
    strokeFromMs?: number,
    strokeUntilMs?: number,
    nativePointer = false,
    reportStarts = true,
  ): void {
    let slot = this.slots.get(slotId);
    if (!slot) {
      this.registerAdapter(slotId);
      slot = this.slots.get(slotId)!;
    }

    slot.groundMask = groundMask >>> 0;
    slot.airMask = airMask & 0x3f;
    if (flick || slot.touchStroke) slot.touchStroke = flick;
    slot.strokeBaseMask = strokeBaseMask;
    slot.nativePointer = nativePointer;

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

    this.recomputeMerged(timestampPerfMs, true, newContacts, strokeFromMs, strokeUntilMs, reportStarts && slotId === this.strokeSlot);
  }

  /** Clears a single adapter slot without affecting other adapters. */
  clearSlot(slotId: string, timestampPerfMs = defaultPerfNow()): void {
    const slot = this.slots.get(slotId);
    if (!slot) return;
    if (slot.groundMask === 0 && slot.airMask === 0 && slot.pointers.length === 0 && !slot.touchStroke && !slot.nativePointer) return;
    slot.groundMask = 0;
    slot.airMask = 0;
    if (slot.touchStroke) slot.touchStroke = 0;
    slot.strokeBaseMask = undefined;
    slot.nativePointer = false;
    slot.hasCustomPressure = false;
    slot.groundPressure.fill(0);
    slot.pointers.length = 0;
    this.recomputeMerged(timestampPerfMs, true);
  }

  /** Releases all adapter slots immediately (e.g. window blur / pause / stop). */
  releaseAll(timestampPerfMs = defaultPerfNow()): void {
    this.nativeInput = false;
    for (const slot of this.slots.values()) {
      slot.groundMask = 0;
      slot.airMask = 0;
      if (slot.touchStroke) slot.touchStroke = 0;
      slot.strokeBaseMask = undefined;
      slot.nativePointer = false;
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
      const air: FrameInputEvent['air'] = { irMask: held?.air.irMask ?? 0 };
      const previous = held?.air.touchStroke ?? 0;
      const clock = this.strokePollBefore.has(this.eventQueue[0])
        ? TouchStrokeFlags.Clock | TouchStrokeFlags.Poll : 0;
      const flick = (previous & ~(TouchStrokeFlags.Clock | TouchStrokeFlags.NativeHeld)) | clock;
      if (flick) air.touchStroke = flick;
      const result = {
        frame: curFrame,
        touch: {
          groundMask: held?.touch.groundMask ?? 0,
          lanesMask: held?.touch.lanesMask ?? 0,
          pressMask: 0,
          pointers: held?.touch.pointers?.slice(),
        },
        air,
      } satisfies FrameInputEvent;
      return this.withStrokeBase(result, held?.touch.strokeBaseMask);
    }
    const clock = this.strokePoll ? TouchStrokeFlags.Clock | TouchStrokeFlags.Poll : 0;
    const air: FrameInputEvent['air'] = { irMask: this.mergedAirMask & 0x3f };
    if (this.mergedTouchStroke || clock) air.touchStroke = this.mergedTouchStroke | clock;
    const result = {
      frame: curFrame,
      touch: {
        groundMask: this.mergedGroundMask,
        lanesMask: this.mergedLanesMask,
        pressMask: 0,
        pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
      },
      air,
    } satisfies FrameInputEvent;
    return this.withStrokeBase(result, this.mergedStrokeBaseMask);
  }

  private withStrokeBase(event: FrameInputEvent, mask?: number): FrameInputEvent {
    if (mask !== undefined) event.touch.strokeBaseMask = mask;
    return event;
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
    const flick = this.mergedTouchStroke;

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

    const air: FrameInputEvent['air'] = { irMask: airMask };
    if (flick) air.touchStroke = flick;
    return {
      frame: curFrame,
      touch: {
        groundMask,
        lanesMask,
        pressMask,
        pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
      },
      air,
    };
  }

  private recomputeMerged(timestampPerfMs: number, enqueueEvent: boolean, newContacts = 0,
    strokeFromMs?: number, strokeUntilMs?: number, strokeSample = false): void {
    let groundMask = 0;
    let airMask = 0;
    let flick = 0;
    let strokeBaseMask = 0;
    let dualProjection = false;
    let nativeHeld = false;
    let strokeStarts = 0;
    this.mergedPressure.fill(0);
    this.mergedPointers.length = 0;

    const strokeSlot = this.strokeSlot === undefined ? undefined : this.slots.get(this.strokeSlot);
    for (const slot of this.slots.values()) {
      groundMask = (groundMask | slot.groundMask) >>> 0;
      airMask |= slot.airMask & 0x3f;
      flick |= slot.touchStroke ?? 0;
      dualProjection ||= slot.strokeBaseMask !== undefined;
      strokeBaseMask |= slot.strokeBaseMask ?? slot.groundMask;
      nativeHeld ||= slot.nativePointer === true || (slot !== strokeSlot && (slot.groundMask | slot.airMask) !== 0);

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
        const pointer = slot.pointers[i];
        const stroke = pointer.stroke;
        if (strokeSample && stroke && stroke.startedMs === timestampPerfMs) strokeStarts |= 1 << stroke.index;
        this.mergedPointers.push(pointer);
      }
    }

    const lanesMask = groundMaskToLanesMask(groundMask);
    // c52295..c524d6 detects rising edges before folding the two rows.
    const pressMask = groundMaskToLanesMask((groundMask & ~this.mergedGroundMask) | newContacts);

    this.mergedGroundMask = groundMask;
    this.mergedLanesMask = lanesMask;
    this.mergedAirMask = airMask;
    this.mergedTouchStroke = flick;
    this.mergedStrokeBaseMask = dualProjection ? strokeBaseMask >>> 0 : undefined;
    const nativeWasHeld = this.nativeInput;
    this.nativeInput = nativeHeld;
    const polledBefore = this.strokePoll;
    this.strokePoll = this.strokeSlot !== undefined && !nativeHeld;

    if (enqueueEvent) {
      this.latchedPressMask |= pressMask;
      this.latchedGroundMask |= groundMask;
      this.latchedAirMask |= airMask;

      const frame = this.perfTimeToFrameFn(timestampPerfMs);
      const air: FrameInputEvent['air'] = { irMask: airMask };
      const clock = this.strokeSlot && !nativeHeld && !nativeWasHeld ? TouchStrokeFlags.Clock : 0;
      const native = this.strokeSlot && nativeHeld ? TouchStrokeFlags.NativeHeld : 0;
      if (flick || clock || native) air.touchStroke = flick | clock | native;
      if (strokeFromMs !== undefined && strokeUntilMs !== undefined) {
        air.strokeFrom = this.perfTimeToFrameFn(strokeFromMs);
        air.strokeUntil = this.perfTimeToFrameFn(strokeUntilMs);
      }
      const event = this.withStrokeBase({
        frame,
        touch: {
          groundMask,
          lanesMask,
          pressMask,
          pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
        },
        air,
      }, this.mergedStrokeBaseMask);
      if (strokeStarts) event.touch.strokeStarts = strokeStarts >>> 0;
      const previous = this.eventQueue.at(-1);
      const previousStarts = previous?.touch.strokeStarts ?? 0;
      if (previous && previousStarts && (strokeStarts & previousStarts) === (previousStarts | 0) &&
          previous.frame === frame && previous.air.irMask === airMask) {
        if (this.strokePollBefore.has(previous)) this.strokePollBefore.add(event);
        event.touch.pressMask |= previous.touch.pressMask;
        if (previous.air.strokeFrom !== undefined) {
          air.strokeFrom = Math.min(air.strokeFrom ?? Infinity, previous.air.strokeFrom);
          air.strokeUntil = Math.max(air.strokeUntil ?? -Infinity, previous.air.strokeUntil!);
        }
        this.eventQueue[this.eventQueue.length - 1] = event;
      } else {
        if (polledBefore) this.strokePollBefore.add(event);
        this.eventQueue.push(event);
      }
      if (this.eventQueue.length > this.maxQueueLength) {
        this.eventQueue.shift();
      }
    }

    if (this.onStateChange) {
      this.onStateChange(this.getVisualState());
    }
  }
}
