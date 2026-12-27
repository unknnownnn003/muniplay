import type { PointerUnprojection } from '../renderer-bridge.js';
import { type InputHub, type PointerTouchSample, rasterizeSweptLanesMask } from './hub.js';

export interface CanvasPointerAdapterOptions {
  /** Adapter slot identifier in `InputHub` (default `'canvas-pointer'`). */
  slotId?: string;
  /** Unprojects normalized viewport coords `(normX, normY)` in `[0..1]` into lane/air space. */
  unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  /** Touch coordinates still normalize against the canvas, even on a larger surface. */
  touchSurface?: HTMLElement;
  unprojectTouch?: (normX: number, normY: number) => PointerUnprojection;
  /** Upward normalized Y drag distance that triggers Air IR beams (default `0.06`). */
  upwardAirDragThreshold?: number;
  /** Whether to call `preventDefault()` on pointerdown/move (default `true`). */
  preventDefault?: boolean;
}

interface ActivePointer {
  id: number;
  touch: boolean;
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
  private readonly surface: HTMLElement;
  private readonly hub: InputHub;
  private readonly slotId: string;
  private unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  private readonly unprojectTouch?: (normX: number, normY: number) => PointerUnprojection;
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
    this.surface = options.touchSurface ?? element;
    this.hub = hub;
    this.slotId = options.slotId ?? 'canvas-pointer';
    this.unprojectPointer = options.unprojectPointer;
    this.unprojectTouch = options.unprojectTouch;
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
    this.surface.addEventListener('pointerdown', this.onPointerDown);
    this.surface.addEventListener('pointermove', this.onPointerMove);
    this.surface.addEventListener('pointerup', this.onPointerUp);
    this.surface.addEventListener('pointercancel', this.onPointerUp);
    this.surface.addEventListener('lostpointercapture', this.onPointerUp);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.surface.removeEventListener('pointerdown', this.onPointerDown);
    this.surface.removeEventListener('pointermove', this.onPointerMove);
    this.surface.removeEventListener('pointerup', this.onPointerUp);
    this.surface.removeEventListener('pointercancel', this.onPointerUp);
    this.surface.removeEventListener('lostpointercapture', this.onPointerUp);
    this.pointers.clear();
    this.hub.clearSlot(this.slotId);
  }

  dispose(): void {
    this.detach();
    this.hub.unregisterAdapter(this.slotId);
  }

  clearTouches(): void {
    for (const [id, active] of this.pointers) {
      if (active.touch) this.pointers.delete(id);
    }
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const touch = ev.pointerType === 'touch';
    if (this.surface !== this.element) {
      const target = ev.composedPath()[0];
      if (target !== this.element && (!touch || target !== this.surface)) return;
    }
    if (this.preventDefault) ev.preventDefault();
    try {
      (touch ? this.surface : this.element).setPointerCapture?.(ev.pointerId);
    } catch {
      // Synthetic events in jsdom may not support pointer capture
    }

    const { normX, normY } = this.clientToNorm(ev.clientX, ev.clientY);
    const hit = (touch ? this.unprojectTouch ?? this.unprojectPointer : this.unprojectPointer)(normX, normY);
    const clampedLane = Math.max(0, Math.min(15.999, hit.rawLane));
    const mask =
      touch ? this.touchMask(clampedLane, clampedLane, hit.row)
        : hit.lane >= 0 ? rasterizeSweptLanesMask(hit.lane, hit.lane, hit.row) : 0;

    this.pointers.set(ev.pointerId, {
      id: ev.pointerId,
      touch,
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

    if (active.touch) {
      const unproject = this.unprojectTouch ?? this.unprojectPointer;
      for (const sample of samples) {
        const { normX, normY } = this.clientToNorm(sample.clientX, sample.clientY);
        const hit = unproject(normX, normY);
        const lane = Math.max(0, Math.min(15.999, hit.rawLane));
        const ts = sample.timeStamp || ev.timeStamp;
        const steadyMask = this.touchMask(lane, lane, hit.row);
        active.sweptMask = this.touchMask(active.rawLane, lane, hit.row);
        active.rawLane = lane;
        const upwardDelta = active.startNormY - normY;
        active.airZone = hit.airZone > 0 && upwardDelta >= this.upwardAirDragThreshold
          ? Math.max(hit.airZone, this.dragBeam(upwardDelta)) : hit.airZone;
        this.flushToHub(ts);
        if (active.sweptMask !== steadyMask) {
          active.sweptMask = steadyMask;
          this.flushToHub(ts);
        }
      }
      return;
    }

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
        const dragBeam = this.dragBeam(upwardDelta);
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
    const active = this.pointers.get(ev.pointerId);
    if (!active) return;
    this.pointers.delete(ev.pointerId);
    const target = active.touch ? this.surface : this.element;
    try {
      if (target.hasPointerCapture?.(ev.pointerId)) {
        target.releasePointerCapture?.(ev.pointerId);
      }
    } catch {
      // ignore
    }
    this.flushToHub(ev.timeStamp);
  };

  private touchMask(from: number, to: number, row: 0 | 1): number {
    // A fingertip near a lane boundary can cover both adjacent sensors.
    return rasterizeSweptLanesMask(Math.min(from, to) - 0.35, Math.max(from, to) + 0.35, row);
  }

  private dragBeam(upwardDelta: number): number {
    return Math.min(6, Math.max(1, Math.ceil((upwardDelta / this.upwardAirDragThreshold) * 2)));
  }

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

    this.hub.setPointerState(
      this.slotId,
      groundMask >>> 0,
      airMask & 0x3f,
      timestampPerfMs,
      pointerSamples,
    );
  }
}
