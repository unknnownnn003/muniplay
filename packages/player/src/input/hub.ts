import { TouchStrokeFlags, type FrameInputEvent, type TouchPointer } from '@muniplay/core';
import { DEFAULT_TOUCH_STROKE, type TouchStrokeConfig } from './touch-stroke.js';
import type { RenderInputVisualState } from '../renderer-bridge.js';

export type PointerTouchSample = TouchPointer;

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
  /** Canvas adapters inherit Stroke unless overridden. Pass false for Classic. */
  touchStroke?: TouchStrokeConfig;
  /** Translates a `performance.now()` timestamp into exact 60fps chart frames. */
  perfTimeToFrame?: (perfTimeMs: number) => number;
  /** Maximum queued timestamped events before dropping oldest (default `256`). */
  maxQueueLength?: number;
  /** Reserve recording space while collecting events, before the next frame. */
  onQueueInput?: (count: number) => void;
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
  static readonly DEFAULT_QUEUE_LENGTH = 256;
  private readonly onQueueInput?: (count: number) => void;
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
  readonly defaultTouchStroke: TouchStrokeConfig;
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
    this.defaultTouchStroke = options?.touchStroke ?? DEFAULT_TOUCH_STROKE;
    this.maxQueueLength = options?.maxQueueLength ?? InputHub.DEFAULT_QUEUE_LENGTH;
    this.onQueueInput = options?.onQueueInput;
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

    this.recomputeMerged(timestampPerfMs, true, newContacts, strokeFromMs, strokeUntilMs, reportStarts && (flick & TouchStrokeFlags.Enabled) !== 0);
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
    const out: FrameInputEvent[] = [];
    this.drainEventsInto(out, upToFrame);
    return out;
  }

  /** Write the due prefix into reusable storage and return its length. */
  drainEventsInto(out: FrameInputEvent[], upToFrame?: number): number {
    const queue = this.eventQueue;
    let keepFrom = 0;
    while (keepFrom < queue.length && (upToFrame === undefined || queue[keepFrom].frame <= upToFrame)) {
      out[keepFrom] = queue[keepFrom];
      keepFrom++;
    }
    this.consumeEvents(keepFrom);
    return keepFrom;
  }

  private consumeEvents(keepFrom: number): void {
    const queue = this.eventQueue;
    if (keepFrom > 0) {
      this.lastConsumed = queue[keepFrom - 1];
      queue.copyWithin(0, keepFrom);
      queue.length -= keepFrom;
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
  }

  /**
   * Samples steady-state held lanes & Air IR beams at `curFrame` with `pressMask = 0`,
   * without touching `eventQueue` or `latchedPressMask` (safe to call after `drainEvents(curFrame)`).
   */
  sampleCurrentState(curFrame: number): FrameInputEvent {
    const sample = this.sampleInto(curFrame, { frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0 }, air: {} });
    sample.touch.pointers = sample.touch.pointers?.slice();
    return sample;
  }

  /** Borrow pointer data only until the next adapter update. */
  sampleInto(curFrame: number, sample: FrameInputEvent): FrameInputEvent {
    const future = this.eventQueue.length > 0 && this.eventQueue[0].frame > curFrame;
    const held = this.lastConsumed;
    const touch = sample.touch;
    sample.frame = curFrame;
    touch.pressMask = 0;
    touch.groundMask = future ? held?.touch.groundMask ?? 0 : this.mergedGroundMask;
    touch.lanesMask = future ? held?.touch.lanesMask ?? 0 : this.mergedLanesMask;
    touch.pointers = future ? held?.touch.pointers : this.mergedPointers.length ? this.mergedPointers : undefined;
    const base = future ? held?.touch.strokeBaseMask : this.mergedStrokeBaseMask;
    if (base !== undefined || touch.strokeBaseMask !== undefined) touch.strokeBaseMask = base;
    sample.air.irMask = future ? held?.air.irMask ?? 0 : this.mergedAirMask;
    const poll = future ? this.strokePollBefore.has(this.eventQueue[0]) : this.strokePoll;
    const flags = future
      ? (held?.air.touchStroke ?? 0) & ~(TouchStrokeFlags.Clock | TouchStrokeFlags.NativeHeld)
      : this.mergedTouchStroke;
    const stroke = poll ? flags | TouchStrokeFlags.Clock | TouchStrokeFlags.Poll : flags;
    if (stroke || sample.air.touchStroke !== undefined) sample.air.touchStroke = stroke || undefined;
    return sample;
  }

  /**
   * Samples the current merged `FrameInputEvent` at `curFrame`, incorporating any
   * rising-edge taps latched since the previous sample so sub-frame taps are never missed.
   * Preserves any future-timestamped events (`ev.frame > curFrame`) in `eventQueue`.
   */
  sampleFrameInput(curFrame: number): FrameInputEvent {
    const queue = this.eventQueue;
    const future = queue.length > 0 && queue[queue.length - 1].frame > curFrame;
    let ground = future ? 0 : this.latchedGroundMask;
    let presses = future ? 0 : this.latchedPressMask;
    let beams = future ? 0 : this.latchedAirMask;
    let starts = 0;
    let motion: FrameInputEvent['air'] | undefined;
    let count = 0;
    while (count < queue.length && queue[count].frame <= curFrame) {
      const event = queue[count++];
      if (future) {
        ground |= event.touch.groundMask ?? 0;
        presses |= event.touch.pressMask;
        beams |= event.air.irMask ?? 0;
      }
      starts |= event.touch.strokeStarts ?? 0;
      if (event.air.strokeFrom !== undefined) motion = event.air;
    }
    this.consumeEvents(count);
    const sample = this.sampleCurrentState(curFrame);
    const { touch, air } = sample;
    const held = touch.groundMask ?? 0;
    touch.groundMask = (held | ground) >>> 0;
    touch.lanesMask = groundMaskToLanesMask(touch.groundMask);
    touch.pressMask = presses;
    air.irMask = ((air.irMask ?? 0) | beams) & 0x3f;
    // A collapsed sweep may contain contacts no longer in the pointer list.
    if (touch.strokeBaseMask !== undefined) {
      touch.strokeBaseMask = (touch.strokeBaseMask | (ground & ~held)) >>> 0;
      if (starts) touch.strokeStarts = starts >>> 0;
    }
    if (motion) {
      air.strokeFrom = motion.strokeFrom;
      air.strokeUntil = motion.strokeUntil;
      air.touchStroke = motion.touchStroke;
    }
    if (count && air.touchStroke) air.touchStroke &= ~TouchStrokeFlags.Poll;
    return sample;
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

    for (const slot of this.slots.values()) {
      groundMask = (groundMask | slot.groundMask) >>> 0;
      airMask |= slot.airMask & 0x3f;
      flick |= slot.touchStroke ?? 0;
      dualProjection ||= slot.strokeBaseMask !== undefined;
      strokeBaseMask |= slot.strokeBaseMask ?? slot.groundMask;
      nativeHeld ||= slot.nativePointer === true || (!slot.touchStroke && (slot.groundMask | slot.airMask) !== 0);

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
    // An idle canvas must not resample keyboard or hardware input.
    this.strokePoll = (flick & TouchStrokeFlags.Enabled) !== 0 && !nativeHeld;

    if (enqueueEvent) {
      this.latchedPressMask |= pressMask;
      this.latchedGroundMask |= groundMask;
      this.latchedAirMask |= airMask;

      const frame = this.perfTimeToFrameFn(timestampPerfMs);
      const air: FrameInputEvent['air'] = { irMask: airMask };
      const clock = (polledBefore || this.strokePoll) && !nativeHeld && !nativeWasHeld ? TouchStrokeFlags.Clock : 0;
      const native = flick && nativeHeld ? TouchStrokeFlags.NativeHeld : 0;
      if (flick || clock || native) air.touchStroke = flick | clock | native;
      if (strokeFromMs !== undefined && strokeUntilMs !== undefined) {
        air.strokeFrom = this.perfTimeToFrameFn(strokeFromMs);
        air.strokeUntil = this.perfTimeToFrameFn(strokeUntilMs);
      }
      const event: FrameInputEvent = {
        frame,
        touch: {
          groundMask,
          lanesMask,
          pressMask,
          pointers: this.mergedPointers.length > 0 ? this.mergedPointers.slice() : undefined,
        },
        air,
      };
      if (this.mergedStrokeBaseMask !== undefined) event.touch.strokeBaseMask = this.mergedStrokeBaseMask;
      if (strokeStarts) event.touch.strokeStarts = strokeStarts >>> 0;
      const previous = this.eventQueue[this.eventQueue.length - 1];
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
      this.onQueueInput?.(this.eventQueue.length);
    }

    if (this.onStateChange) {
      this.onStateChange(this.getVisualState());
    }
  }
}
