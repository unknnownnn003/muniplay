import type { PointerUnprojection } from '../renderer-bridge.js';
import { type InputHub, type PointerTouchSample, rasterizeSweptLanesMask } from './hub.js';

export interface CanvasPointerAdapterOptions {
  /** Adapter slot identifier in `InputHub` (default `'canvas-pointer'`). */
  slotId?: string;
  /** Unprojects normalized viewport coords `(normX, normY)` in `[0..1]` into lane/air space. */
  unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  /** Upward normalized Y drag distance that triggers Air IR beams (default `0.06`). */
  upwardAirDragThreshold?: number;
  /** Whether to call `preventDefault()` on pointerdown/move (default `true`). */
  preventDefault?: boolean;
}

interface ActivePointer {
  id: number;
  rawLane: number;
  row: 0 | 1;
  startNormY: number;
  lastNormY: number;
  airZone: number;
  sweptMask: number;
}

/**
 * Multi-touch / mouse / stylus canvas pointer adapter with:
 * - `PointerEvent.getCoalescedEvents?.()` high-polling-rate support
 * - Swept-segment lane rasterization (never skips lanes during rapid swipes/flicks)
 * - Upward drag and upper-viewport Air IR beam activation (`bits 0..5`)
 */
export class CanvasPointerAdapter {
  private readonly element: HTMLElement;
  private readonly hub: InputHub;
  private readonly slotId: string;
  private unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  private readonly upwardAirDragThreshold: number;
  private readonly preventDefault: boolean;

  private readonly pointers = new Map<number, ActivePointer>();
  private attached = false;

  constructor(
    element: HTMLElement,
    hub: InputHub,
    options: CanvasPointerAdapterOptions,
  ) {
    this.element = element;
    this.hub = hub;
    this.slotId = options.slotId ?? 'canvas-pointer';
    this.unprojectPointer = options.unprojectPointer;
    this.upwardAirDragThreshold = options.upwardAirDragThreshold ?? 0.06;
    this.preventDefault = options.preventDefault ?? true;
    this.hub.registerAdapter(this.slotId);
  }

  setUnprojector(fn: (normX: number, normY: number) => PointerUnprojection): void {
    this.unprojectPointer = fn;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.element.style.touchAction = 'none';
    this.element.addEventListener('pointerdown', this.onPointerDown);
    this.element.addEventListener('pointermove', this.onPointerMove);
    this.element.addEventListener('pointerup', this.onPointerUp);
    this.element.addEventListener('pointercancel', this.onPointerUp);
    this.element.addEventListener('lostpointercapture', this.onPointerUp);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerUp);
    this.element.removeEventListener('lostpointercapture', this.onPointerUp);
    this.pointers.clear();
    this.hub.clearSlot(this.slotId);
  }

  dispose(): void {
    this.detach();
    this.hub.unregisterAdapter(this.slotId);
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    if (this.preventDefault) ev.preventDefault();
    try {
      this.element.setPointerCapture?.(ev.pointerId);
    } catch {
      // Synthetic events in jsdom may not support pointer capture
    }

    const { normX, normY } = this.clientToNorm(ev.clientX, ev.clientY);
    const hit = this.unprojectPointer(normX, normY);
    const clampedLane = Math.max(0, Math.min(15.999, hit.rawLane));
    const mask =
      hit.lane >= 0 ? rasterizeSweptLanesMask(hit.lane, hit.lane, hit.row) : 0;

    this.pointers.set(ev.pointerId, {
      id: ev.pointerId,
      rawLane: clampedLane,
      row: hit.row,
      startNormY: normY,
      lastNormY: normY,
      airZone: hit.airZone,
      sweptMask: mask,
    });

    this.flushToHub(ev.timeStamp);
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    const active = this.pointers.get(ev.pointerId);
    if (!active) return;
    if (this.preventDefault) ev.preventDefault();

    const coalesced =
      typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
    const samples: readonly PointerEvent[] =
      coalesced && coalesced.length > 0 ? coalesced : [ev];

    let sweptMask = 0;
    let lastTs = ev.timeStamp;

    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      lastTs = sample.timeStamp || lastTs;
      const { normX, normY } = this.clientToNorm(sample.clientX, sample.clientY);
      const hit = this.unprojectPointer(normX, normY);

      const prevRaw = active.rawLane;
      const nextRaw = Math.max(-0.5, Math.min(16.5, hit.rawLane));

      // Swept-segment rasterization across all intermediate lanes
      const segMask = rasterizeSweptLanesMask(prevRaw, nextRaw, hit.row);
      sweptMask = (sweptMask | segMask) >>> 0;

      // Upward drag -> Air IR zone activation
      const upwardDelta = active.startNormY - normY;
      let airZone = hit.airZone;
      if (upwardDelta >= this.upwardAirDragThreshold) {
        const dragBeam = Math.min(
          6,
          Math.max(1, Math.ceil((upwardDelta / this.upwardAirDragThreshold) * 2)),
        );
        if (dragBeam > airZone) {
          airZone = dragBeam;
        }
      } else if (normY > active.lastNormY + 0.02 && hit.airZone === 0) {
        // Dragging back downward clears air zone for AirDown gesture
        airZone = 0;
      }

      active.rawLane = nextRaw;
      active.row = hit.row;
      active.lastNormY = normY;
      active.airZone = airZone;
    }

    // Preserve swept mask for this event step
    active.sweptMask = sweptMask;
    this.flushToHub(lastTs);

    // After emitting swept step, narrow steady-state mask back to pointer's current lane
    const curLane = Math.floor(active.rawLane);
    active.sweptMask =
      curLane >= 0 && curLane < 16
        ? rasterizeSweptLanesMask(curLane, curLane, active.row)
        : 0;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (!this.pointers.has(ev.pointerId)) return;
    this.pointers.delete(ev.pointerId);
    try {
      if (this.element.hasPointerCapture?.(ev.pointerId)) {
        this.element.releasePointerCapture?.(ev.pointerId);
      }
    } catch {
      // ignore
    }
    this.flushToHub(ev.timeStamp);
  };

  private clientToNorm(clientX: number, clientY: number): { normX: number; normY: number } {
    const rect = this.element.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 1;
    const h = rect.height > 0 ? rect.height : 1;
    return {
      normX: (clientX - rect.left) / w,
      normY: (clientY - rect.top) / h,
    };
  }

  private flushToHub(timestampPerfMs: number): void {
    let groundMask = 0;
    let airMask = 0;
    const pointerSamples: PointerTouchSample[] = [];

    for (const p of this.pointers.values()) {
      groundMask = (groundMask | p.sweptMask) >>> 0;
      if (p.airZone >= 1 && p.airZone <= 6) {
        // Activate beams 0..(airZone-1) for realistic IR sensor curtain
        airMask |= (1 << p.airZone) - 1;
      }
      pointerSamples.push({
        id: p.id,
        lane: Math.max(0, Math.min(16, p.rawLane)),
        pressed: true,
      });
    }

    this.hub.setSlotState(
      this.slotId,
      groundMask >>> 0,
      airMask & 0x3f,
      undefined,
      timestampPerfMs,
      pointerSamples,
    );
  }
}
