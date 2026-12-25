import { type InputHub, type PointerTouchSample, rasterizeSweptLanesMask } from './hub.js';

export interface VirtualTouchDeckOptions {
  /** Adapter slot identifier in `InputHub` (default `'touch-deck'`). */
  slotId?: string;
  /** Container for the 16x2 capacitive ground grid (defaults to root `container`). */
  groundElement?: HTMLElement;
  /** Optional container for the 6-IR vertical air strip (bottom=beam 0, top=beam 5). */
  airElement?: HTMLElement | null;
  /** Optional callback whenever visual active masks change (for CSS cell lighting). */
  onVisualUpdate?: (groundMask: number, airMask: number) => void;
}

interface DeckPointer {
  id: number;
  zone: 'ground' | 'air';
  lane: number;
  row: 0 | 1;
  airBeam: number; // 0..5, or -1
  sweptMask: number;
}

/**
 * Virtual 16x2 capacitive touch deck + 6-IR air strip DOM adapter.
 * Supports multi-touch dragging across cells with swept-segment lane rasterization
 * so rapid slides across the touch strip never drop intermediate lanes.
 */
export class VirtualTouchDeckAdapter {
  private readonly groundEl: HTMLElement;
  private readonly airEl: HTMLElement | null;
  private readonly hub: InputHub;
  private readonly slotId: string;
  private readonly onVisualUpdate?: (groundMask: number, airMask: number) => void;

  private readonly pointers = new Map<number, DeckPointer>();
  private attached = false;

  constructor(
    container: HTMLElement,
    hub: InputHub,
    options?: VirtualTouchDeckOptions,
  ) {
    this.groundEl = options?.groundElement ?? container;
    this.airEl = options?.airElement ?? null;
    this.hub = hub;
    this.slotId = options?.slotId ?? 'touch-deck';
    this.onVisualUpdate = options?.onVisualUpdate;
    this.hub.registerAdapter(this.slotId);
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;

    this.groundEl.style.touchAction = 'none';
    this.groundEl.addEventListener('pointerdown', this.onGroundPointerDown);
    this.groundEl.addEventListener('pointermove', this.onGroundPointerMove);
    this.groundEl.addEventListener('pointerup', this.onPointerUp);
    this.groundEl.addEventListener('pointercancel', this.onPointerUp);
    this.groundEl.addEventListener('lostpointercapture', this.onPointerUp);

    if (this.airEl) {
      this.airEl.style.touchAction = 'none';
      this.airEl.addEventListener('pointerdown', this.onAirPointerDown);
      this.airEl.addEventListener('pointermove', this.onAirPointerMove);
      this.airEl.addEventListener('pointerup', this.onPointerUp);
      this.airEl.addEventListener('pointercancel', this.onPointerUp);
      this.airEl.addEventListener('lostpointercapture', this.onPointerUp);
    }
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;

    this.groundEl.removeEventListener('pointerdown', this.onGroundPointerDown);
    this.groundEl.removeEventListener('pointermove', this.onGroundPointerMove);
    this.groundEl.removeEventListener('pointerup', this.onPointerUp);
    this.groundEl.removeEventListener('pointercancel', this.onPointerUp);
    this.groundEl.removeEventListener('lostpointercapture', this.onPointerUp);

    if (this.airEl) {
      this.airEl.removeEventListener('pointerdown', this.onAirPointerDown);
      this.airEl.removeEventListener('pointermove', this.onAirPointerMove);
      this.airEl.removeEventListener('pointerup', this.onPointerUp);
      this.airEl.removeEventListener('pointercancel', this.onPointerUp);
      this.airEl.removeEventListener('lostpointercapture', this.onPointerUp);
    }

    this.pointers.clear();
    this.hub.clearSlot(this.slotId);
    this.syncCellAttributes(0, 0);
  }

  dispose(): void {
    this.detach();
    this.hub.unregisterAdapter(this.slotId);
  }

  private readonly onGroundPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    ev.preventDefault();
    try {
      this.groundEl.setPointerCapture?.(ev.pointerId);
    } catch {
      // ignore in synthetic tests
    }

    const { lane, row } = this.hitTestGround(ev.clientX, ev.clientY);
    const mask = rasterizeSweptLanesMask(lane, lane, row);

    this.pointers.set(ev.pointerId, {
      id: ev.pointerId,
      zone: 'ground',
      lane,
      row,
      airBeam: -1,
      sweptMask: mask,
    });
    this.flush(ev.timeStamp);
  };

  private readonly onGroundPointerMove = (ev: PointerEvent): void => {
    const p = this.pointers.get(ev.pointerId);
    if (!p || p.zone !== 'ground') return;
    ev.preventDefault();

    const coalesced =
      typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
    const samples: readonly PointerEvent[] =
      coalesced && coalesced.length > 0 ? coalesced : [ev];

    let sweptMask = 0;
    let lastTs = ev.timeStamp;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      lastTs = s.timeStamp || lastTs;
      const { lane, row } = this.hitTestGround(s.clientX, s.clientY);
      sweptMask = (sweptMask | rasterizeSweptLanesMask(p.lane, lane, row)) >>> 0;
      p.lane = lane;
      p.row = row;
    }

    p.sweptMask = sweptMask;
    this.flush(lastTs);

    // Narrow resting state back to current cell
    p.sweptMask = rasterizeSweptLanesMask(p.lane, p.lane, p.row);
  };

  private readonly onAirPointerDown = (ev: PointerEvent): void => {
    if (!this.airEl) return;
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    ev.preventDefault();
    try {
      this.airEl.setPointerCapture?.(ev.pointerId);
    } catch {
      // ignore
    }

    const beam = this.hitTestAir(ev.clientX, ev.clientY);
    this.pointers.set(ev.pointerId, {
      id: ev.pointerId,
      zone: 'air',
      lane: -1,
      row: 0,
      airBeam: beam,
      sweptMask: 0,
    });
    this.flush(ev.timeStamp);
  };

  private readonly onAirPointerMove = (ev: PointerEvent): void => {
    const p = this.pointers.get(ev.pointerId);
    if (!p || p.zone !== 'air') return;
    ev.preventDefault();

    p.airBeam = this.hitTestAir(ev.clientX, ev.clientY);
    this.flush(ev.timeStamp);
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (!this.pointers.has(ev.pointerId)) return;
    this.pointers.delete(ev.pointerId);
    this.flush(ev.timeStamp);
  };

  private hitTestGround(clientX: number, clientY: number): { lane: number; row: 0 | 1 } {
    const rect = this.groundEl.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 1;
    const h = rect.height > 0 ? rect.height : 1;
    const nx = Math.max(0, Math.min(0.9999, (clientX - rect.left) / w));
    const ny = Math.max(0, Math.min(0.9999, (clientY - rect.top) / h));
    const lane = Math.floor(nx * 16);
    const row: 0 | 1 = ny < 0.5 ? 0 : 1;
    return { lane, row };
  }

  private hitTestAir(clientX: number, clientY: number): number {
    if (!this.airEl) return -1;
    const rect = this.airEl.getBoundingClientRect();
    const h = rect.height > 0 ? rect.height : 1;
    // Bottom of strip = beam 0, top of strip = beam 5
    const nyFromBottom = 1 - Math.max(0, Math.min(0.9999, (clientY - rect.top) / h));
    return Math.max(0, Math.min(5, Math.floor(nyFromBottom * 6)));
  }

  private flush(timestampPerfMs: number): void {
    let groundMask = 0;
    let airMask = 0;
    const samples: PointerTouchSample[] = [];

    for (const p of this.pointers.values()) {
      if (p.zone === 'ground') {
        groundMask = (groundMask | p.sweptMask) >>> 0;
        samples.push({ id: p.id, lane: p.lane + 0.5, pressed: true });
      } else if (p.airBeam >= 0 && p.airBeam <= 5) {
        airMask |= (1 << (p.airBeam + 1)) - 1;
      }
    }

    this.hub.setSlotState(
      this.slotId,
      groundMask >>> 0,
      airMask & 0x3f,
      undefined,
      timestampPerfMs,
      samples,
    );
    this.syncCellAttributes(groundMask >>> 0, airMask & 0x3f);
  }

  private syncCellAttributes(groundMask: number, airMask: number): void {
    const cells = this.groundEl.querySelectorAll<HTMLElement>('[data-lane]');
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const lane = Number(cell.dataset.lane);
      const row = cell.dataset.row !== undefined ? Number(cell.dataset.row) : -1;
      let active = false;
      if (row === 0 || row === 1) {
        active = ((groundMask >>> (lane * 2 + row)) & 1) !== 0;
      } else if (lane >= 0 && lane < 16) {
        active = ((groundMask >>> (lane * 2)) & 0x3) !== 0;
      }
      if (active) {
        cell.setAttribute('data-active', 'true');
      } else {
        cell.removeAttribute('data-active');
      }
    }

    if (this.airEl) {
      const beams = this.airEl.querySelectorAll<HTMLElement>('[data-air-beam]');
      for (let i = 0; i < beams.length; i++) {
        const beamEl = beams[i];
        const b = Number(beamEl.dataset.airBeam);
        const active = b >= 0 && b < 6 && ((airMask >>> b) & 1) !== 0;
        if (active) {
          beamEl.setAttribute('data-active', 'true');
        } else {
          beamEl.removeAttribute('data-active');
        }
      }
    }

    this.onVisualUpdate?.(groundMask, airMask);
  }
}
