import { MS_PER_FRAME, TouchStrokeFlags } from '@muniplay/core';
import type { PointerUnprojection, TouchUnprojection } from '../renderer-bridge.js';
import { type InputHub, type PointerTouchSample, rasterizeSweptLanesMask } from './hub.js';
import { TouchStrokeMotion, touchStrokeParameters, type TouchStrokeOptions } from './touch-stroke.js';
export type { TouchStrokeOptions } from './touch-stroke.js';

export function getTouchStrokeDeviceDefaults(screen?: Screen): { cssPxPerMm: number; coverageMm: number } {
  const { travel, coverageMm } = touchStrokeParameters({ minTravelMm: 1 }, screen);
  return { cssPxPerMm: travel, coverageMm };
}

export interface TouchContactStats {
  readonly current: number;
  readonly peak: number;
  readonly interruptions: number;
}

export interface CanvasPointerAdapterOptions {
  slotId?: string;
  unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  /** Touch coordinates still normalize against the canvas, even on a larger surface. */
  touchSurface?: HTMLElement;
  touchTestSurface?: HTMLElement;
  onTouchContactsChange?: (stats: TouchContactStats) => void;
  onTouchStroke?: () => void;
  unprojectTouch?: (normX: number, normY: number) => TouchUnprojection;
  touchStroke?: boolean | TouchStrokeOptions;
  unprojectTouchFixed?: (normX: number) => TouchUnprojection;
  /** Upward normalized Y drag distance for mouse and pen (default `0.06`). */
  upwardAirDragThreshold?: number;
  /** Whether to call `preventDefault()` on mouse and pen pointerdown/move (default `true`). */
  preventDefault?: boolean;
}

interface ActivePointer {
  sample: PointerTouchSample;
  rawLane: number;
  row: 0 | 1;
  startNormY: number;
  airZone: number;
  mask: number;
}

interface ActiveTouch {
  id: number;
  kind: 1 | 2;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  airZone: number;
  mask: number;
  sweptMask: number;
  sample: PointerTouchSample | null;
  radius: number;
  suppressed: boolean;
  stroke?: TouchStrokeMotion;
  lane: number;
  row: 0 | 1;
  index: number;
  generation: number;
  fixedLane: number;
  fixedRadius: number;
  strokeSteady: PointerTouchSample | null;
}

/** A finger whose AIR height has not changed for this long gives way to the next one that moves. */
const AIR_OWNER_REST_MS = 80;

const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;

function newTouch(index: number): ActiveTouch {
  return {
    id: 0, kind: 1, x: 0, y: 0, anchorX: 0, anchorY: 0,
    airZone: 0, mask: 0, sweptMask: 0, sample: null, radius: 0, suppressed: false,
    lane: 0, row: 0,
    index, generation: 0, fixedLane: 0, fixedRadius: 0, strokeSteady: null,
  };
}

export class CanvasPointerAdapter {
  private readonly element: HTMLElement;
  private readonly surface: HTMLElement;
  private readonly testSurface?: HTMLElement;
  private readonly canvasHost: Element | null;
  private readonly hub: InputHub;
  private readonly slotId: string;
  private unprojectPointer: (normX: number, normY: number) => PointerUnprojection;
  private readonly unprojectTouch?: (normX: number, normY: number) => TouchUnprojection;
  private readonly unprojectTouchFixed?: (normX: number) => TouchUnprojection;
  private readonly upwardAirDragThreshold: number;
  private readonly preventDefault: boolean;
  private readonly onTouchContactsChange?: (stats: TouchContactStats) => void;
  private readonly onTouchStroke?: () => void;
  private readonly pointers = new Map<number, ActivePointer>();
  private readonly touches: ActiveTouch[];
  private stroke?: ReturnType<typeof touchStrokeParameters>;
  private newContactMask = 0;
  private hasStrokeContact = false;
  private generation = 0;
  private strokeFrom = Infinity;
  private strokeUntil = -Infinity;
  private readonly samples: PointerTouchSample[] = [];
  private readonly stats = { current: 0, peak: 0, interruptions: 0 };
  private touchCount = 0;
  /** The finger whose height drives the beams. Merging all of them would hide a swipe behind a resting finger. */
  private airOwner: ActiveTouch | null = null;
  private airMovedMs = 0;
  /** Beam the new owner starts from, or -1 without a handover. */
  private airHandover = -1;
  private airZone = 0;
  private cancelReported = false;
  private readonly usesTouchEvents: boolean;
  private attached = false;

  constructor(element: HTMLElement, hub: InputHub, options: CanvasPointerAdapterOptions) {
    this.element = element;
    this.surface = options.touchSurface ?? element;
    this.testSurface = options.touchTestSurface;
    const root = element.getRootNode();
    this.canvasHost = 'host' in root ? (root as ShadowRoot).host : null;
    const view = element.ownerDocument.defaultView;
    this.usesTouchEvents = !!view && (typeof view.Touch === 'function' ||
      (view.navigator.maxTouchPoints > 0 && 'ontouchstart' in view));
    if (options.touchStroke) {
      const settings = options.touchStroke === true ? {} : options.touchStroke;
      this.stroke = touchStrokeParameters(settings, view?.screen);
    }
    this.touches = Array.from({ length: 16 }, (_, index) => newTouch(index));
    this.hub = hub;
    this.slotId = options.slotId ?? 'canvas-pointer';
    this.unprojectPointer = options.unprojectPointer;
    this.unprojectTouch = options.unprojectTouch;
    this.unprojectTouchFixed = options.unprojectTouchFixed;
    this.upwardAirDragThreshold = options.upwardAirDragThreshold ?? 0.06;
    this.preventDefault = options.preventDefault ?? true;
    this.onTouchContactsChange = options.onTouchContactsChange;
    this.onTouchStroke = options.onTouchStroke;
    this.hub.registerAdapter(this.slotId);
    if (this.stroke) this.hub.enableTouchStrokeClock(this.slotId);
  }

  setUnprojector(fn: (normX: number, normY: number) => PointerUnprojection): void {
    this.unprojectPointer = fn;
  }

  setTouchStrokeOptions(options: boolean | TouchStrokeOptions, timestamp = performance.now()): void {
    if (!options && !this.stroke) return;
    this.stroke = options ? touchStrokeParameters(options === true ? {} : options,
      this.element.ownerDocument.defaultView?.screen) : undefined;
    this.hub.setTouchStrokeClock(this.slotId, this.stroke !== undefined);
    this.resetTouchInput(timestamp);
  }

  resetTouchInput(timestamp = performance.now()): void {
    this.clearTouches();
    this.flushToHub(timestamp, true, true);
  }

  getTouchContactStats(): TouchContactStats {
    return this.stats;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.element.style.touchAction = 'none';
    this.attachSurface(this.surface);
    if (this.testSurface) this.attachSurface(this.testSurface);
  }

  private attachSurface(surface: HTMLElement): void {
    for (const name of TOUCH_EVENTS) surface.addEventListener(name, this.onTouches, { passive: false });
    surface.addEventListener('pointerdown', this.onPointerDown);
    surface.addEventListener('pointermove', this.onPointerMove);
    surface.addEventListener('pointerup', this.onPointerUp);
    surface.addEventListener('pointercancel', this.onPointerUp);
    surface.addEventListener('lostpointercapture', this.onPointerUp);
    surface.addEventListener('click', this.onSurfaceClick, true);
    surface.addEventListener('dblclick', this.onSurfaceClick, true);
    surface.addEventListener('contextmenu', this.onSurfaceClick, true);
  }

  private detachSurface(surface: HTMLElement): void {
    for (const name of TOUCH_EVENTS) surface.removeEventListener(name, this.onTouches);
    surface.removeEventListener('pointerdown', this.onPointerDown);
    surface.removeEventListener('pointermove', this.onPointerMove);
    surface.removeEventListener('pointerup', this.onPointerUp);
    surface.removeEventListener('pointercancel', this.onPointerUp);
    surface.removeEventListener('lostpointercapture', this.onPointerUp);
    surface.removeEventListener('click', this.onSurfaceClick, true);
    surface.removeEventListener('dblclick', this.onSurfaceClick, true);
    surface.removeEventListener('contextmenu', this.onSurfaceClick, true);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.detachSurface(this.surface);
    if (this.testSurface) this.detachSurface(this.testSurface);
    this.pointers.clear();
    this.touchCount = 0;
    this.resetAir();
    this.cancelReported = false;
    this.publishStats();
    this.hub.clearSlot(this.slotId);
  }

  dispose(): void {
    this.detach();
    this.hub.unregisterAdapter(this.slotId);
  }

  clearTouches(): void {
    for (let i = 0; i < this.touchCount; i++) this.touches[i].suppressed = true;
    this.resetAir();
  }

  private resetAir(): void {
    this.airOwner = null;
    this.airHandover = -1;
    this.airZone = 0;
    this.newContactMask = 0;
    this.hasStrokeContact = false;
    this.strokeFrom = Infinity;
    this.strokeUntil = -Infinity;
  }

  private touchKind(target: EventTarget | null): 0 | 1 | 2 {
    return target === this.element || target === this.surface ? 1 : target === this.testSurface ? 2 : 0;
  }

  private eventTarget(ev: Event): EventTarget | null {
    return ev.target === this.canvasHost ? ev.composedPath()[0] : ev.target;
  }

  private readonly onSurfaceClick = (ev: MouseEvent): void => {
    const pointerType = (ev as PointerEvent).pointerType;
    const fromTouch = pointerType === 'touch' ||
      (ev as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }).sourceCapabilities?.firesTouchEvents;
    if (!fromTouch && !(ev.type === 'contextmenu' && !pointerType)) return;
    if (!this.touchKind(this.eventTarget(ev))) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };

  private findTouch(id: number): number {
    for (let i = 0; i < this.touchCount; i++) if (this.touches[i].id === id) return i;
    return -1;
  }

  private addTouch(id: number, kind: 1 | 2): ActiveTouch {
    const i = this.touchCount++;
    const contact = this.touches[i] ?? (this.touches[i] = newTouch(i));
    contact.id = id;
    contact.kind = kind;
    contact.sample = null;
    contact.strokeSteady = null;
    contact.generation = ++this.generation;
    contact.mask = contact.sweptMask = contact.airZone = 0;
    contact.suppressed = false;
    return contact;
  }

  private removeTouch(index: number): void {
    const removed = this.touches[index];
    if (removed === this.airOwner) this.airOwner = null;
    this.touches[index] = this.touches[--this.touchCount];
    this.touches[this.touchCount] = removed;
  }

  private publishStats(interrupted = false): void {
    if (interrupted) this.stats.interruptions++;
    if (!interrupted && this.stats.current === this.touchCount) return;
    this.stats.current = this.touchCount;
    this.stats.peak = Math.max(this.stats.peak, this.touchCount);
    this.onTouchContactsChange?.(this.stats);
  }

  private readonly onTouches = (ev: TouchEvent): void => {
    const target = this.eventTarget(ev);
    const origin = this.touchKind(target);
    if (origin && ev.cancelable) ev.preventDefault();
    const list = ev.touches;
    let changed = false;
    let interrupted = false;

    for (let i = this.touchCount - 1; i >= 0; i--) {
      const p = this.touches[i];
      let j = 0;
      while (j < list.length && list[j].identifier !== p.id) j++;
      if (j < list.length) continue;
      interrupted ||= ev.type === 'touchcancel' && this.stats.current >= 3 && !this.cancelReported;
      changed ||= p.kind === 1 && !p.suppressed;
      if (this.stroke?.useReleasePosition && ev.type === 'touchend' && p.kind === 1 && !p.suppressed) {
        const ended = ev.changedTouches;
        for (let k = 0; k < (ended?.length ?? 0); k++) {
          const sample = ended[k];
          if (sample.identifier === p.id && this.finishStroke(p, sample.clientX, sample.clientY, ev.timeStamp)) {
            this.flushTouch(ev.timeStamp);
          }
        }
      }
      this.removeTouch(i);
    }

    let rect: DOMRect | undefined;
    for (let i = 0; i < list.length; i++) {
      const touch = list[i];
      const index = this.findTouch(touch.identifier);
      const kind = this.touchKind(touch.target === ev.target ? target : touch.target);
      if (index < 0 && !kind) continue;
      const p = index < 0 ? this.addTouch(touch.identifier, kind as 1 | 2) : this.touches[index];
      if (index < 0 || p.x !== touch.clientX || p.y !== touch.clientY) {
        if (p.kind === 1 && !p.suppressed) {
          rect ??= this.element.getBoundingClientRect();
          changed = this.updateTouch(p, touch.clientX, touch.clientY, rect, index < 0, ev.timeStamp) || changed;
        }
        p.x = touch.clientX;
        p.y = touch.clientY;
      }
    }
    if (interrupted) this.cancelReported = true;
    else if (origin && (ev.type === 'touchstart' || ev.type === 'touchmove')) this.cancelReported = false;
    this.publishStats(interrupted);
    if (changed) this.flushTouch(ev.timeStamp, ev.type === 'touchstart');
  };

  private updateTouch(p: ActiveTouch, x: number, y: number, rect: DOMRect, start: boolean, nowMs: number): boolean {
    if (this.stroke) return this.updateStrokeTouch(p, x, y, rect, start, nowMs);
    const hit = (this.unprojectTouch ?? this.unprojectPointer)(
      (x - rect.left) / (rect.width || 1), (y - rect.top) / (rect.height || 1),
    );
    let changed = p.airZone !== hit.airZone;
    if (changed) {
      if (p !== this.airOwner && (!this.airOwner || nowMs - this.airMovedMs >= AIR_OWNER_REST_MS)) {
        this.airOwner = p;
        this.airHandover = p.airZone;
      }
      if (p === this.airOwner) this.airMovedMs = nowMs;
      p.airZone = hit.airZone;
    }

    const dx = Math.abs(x - p.anchorX);
    const dy = Math.abs(y - p.anchorY);
    if (start || (dx >= 3 && dx >= 0.65 * dy)) {
      const lane = Math.max(0, Math.min(15.999, hit.rawLane));
      const radius = hit.rawLane < 0 || hit.rawLane >= 16 ? 0 : (hit as TouchUnprojection).laneRadius ?? 0.35;
      const mask = rasterizeSweptLanesMask(lane - radius, lane + radius, hit.row);
      const previous = p.sample;
      p.sweptMask = previous ? rasterizeSweptLanesMask(
        Math.min(previous.lane - p.radius, lane - radius), Math.max(previous.lane + p.radius, lane + radius), hit.row,
      ) : mask;
      if (previous?.lane !== lane) {
        p.sample = { id: -1 - p.id, lane, pressed: true };
        changed = true;
      }
      changed ||= p.mask !== mask || p.sweptMask !== mask;
      p.mask = mask;
      p.radius = radius;
      p.anchorX = x;
      p.anchorY = y;
    } else if (dy >= 3 && dx < 0.65 * dy) {
      p.anchorX = x;
      p.anchorY = y;
    }
    return changed;
  }

  private updateStrokeTouch(p: ActiveTouch, x: number, y: number, rect: DOMRect, start: boolean, nowMs: number): boolean {
    const settings = this.stroke!;
    const motion = p.stroke ??= new TouchStrokeMotion();
    let fired = false;
    if (start) {
      this.hasStrokeContact = true;
      motion.start(x, y, nowMs);
    } else {
      fired = this.finishStroke(p, x, y, nowMs);
      if (settings.groundGuard && (fired || motion.locked)) return fired;
      const dx = Math.abs(x - motion.groundX);
      const dy = Math.abs(y - motion.groundY);
      const distance = settings.groundGuard ? settings.groundTravel : 3;
      const ratio = settings.groundGuard ? 1.05 : 0.65;
      if (dx < distance || dx < ratio * dy) {
        if (dy >= distance && dx < ratio * dy) {
          motion.groundX = x;
          motion.groundY = y;
        }
        return fired;
      }
    }
    const nx = (x - rect.left) / (rect.width || 1);
    const ny = (y - rect.top) / (rect.height || 1);
    const projection = settings.projection;
    const fixedProject = this.unprojectTouchFixed;
    const project = projection === 'fixed' && fixedProject
      ? fixedProject : this.unprojectTouch ?? this.unprojectPointer;
    const hit = project(nx, ny) as TouchUnprojection;
    const raw = hit.rawLane;
    const lane = Math.max(0, Math.min(15.999, hit.rawLane));
    const radius = hit.rawLane < 0 || hit.rawLane >= 16 ? 0 : hit.laneRadius ?? 0.35;
    if (start) p.row = hit.row;
    const mask = rasterizeSweptLanesMask(lane - radius, lane + radius, p.row);
    p.sweptMask = start ? mask : rasterizeSweptLanesMask(
      Math.min(p.lane - p.radius, lane - radius), Math.max(p.lane + p.radius, lane + radius), p.row,
    );
    let changed = fired || start || mask !== p.mask || p.sweptMask !== mask;
    const dual = projection !== 'visible' && projection !== 'fixed' && fixedProject;
    const dxNorm = settings.coveragePx / (rect.width || 1);
    if ((dual || dxNorm) && p.index < 32) {
      const extra = dxNorm && raw >= 0 && raw < 16 ? Math.abs(project(nx + dxNorm, ny).rawLane - raw) : 0;
      const fixed = dual ? dual(nx) : undefined;
      const fixedRaw = fixed?.rawLane ?? raw;
      const fixedLane = Math.max(0, Math.min(15.999, fixedRaw));
      const fixedRadius = fixedRaw < 0 || fixedRaw >= 16 ? 0 : dual ? fixed?.laneRadius ?? 0.35 : radius;
      const fixedExtra = !dual ? extra : dxNorm && fixedRaw >= 0 && fixedRaw < 16
        ? Math.abs(dual(nx + dxNorm).rawLane - fixedRaw) : 0;
      const fixedMask = rasterizeSweptLanesMask(fixedLane - fixedRadius, fixedLane + fixedRadius, p.row);
      const fixedSweep = start ? fixedMask : rasterizeSweptLanesMask(
        Math.min(p.fixedLane - p.fixedRadius, fixedLane - fixedRadius),
        Math.max(p.fixedLane + p.fixedRadius, fixedLane + fixedRadius), p.row,
      );
      changed ||= p.strokeSteady?.stroke?.fixed !== fixedMask || fixedSweep !== fixedMask ||
        (dxNorm > 0 && (lane !== p.lane || radius !== p.radius || fixedLane !== p.fixedLane || fixedRadius !== p.fixedRadius));
      if (changed) {
        const stroke = {
          index: p.index, generation: p.generation, visible: mask, fixed: fixedMask, row: p.row,
          startedMs: motion.startedMs,
          tieFrames: settings.projectionTieMs / MS_PER_FRAME,
          projectionsOverlap: Math.abs(lane - fixedLane) <= radius + fixedRadius + extra + fixedExtra,
          visibleFootprint: dxNorm ? { lane, radius, extra, snapTieLanes: extra * 0.3 / settings.coverageMm } : undefined,
          fixedFootprint: dxNorm ? {
            lane: fixedLane, radius: fixedRadius, extra: fixedExtra, snapTieLanes: fixedExtra * 0.3 / settings.coverageMm,
          } : undefined,
        };
        p.strokeSteady = { id: -1 - p.id, lane, pressed: true, stroke };
        p.sample = p.sweptMask === mask && fixedSweep === fixedMask ? p.strokeSteady : {
          id: -1 - p.id, lane, pressed: true, stroke: { ...stroke, visible: p.sweptMask, fixed: fixedSweep },
        };
      }
      p.fixedLane = fixedLane;
      p.fixedRadius = fixedRadius;
    } else if (start) {
      this.newContactMask |= mask;
    }
    p.mask = mask;
    p.lane = lane;
    p.radius = radius;
    motion.groundX = x;
    motion.groundY = y;
    return changed;
  }

  private finishStroke(p: ActiveTouch, x: number, y: number, nowMs: number): boolean {
    const fired = p.stroke!.move(x, y, nowMs, this.stroke!);
    if (fired) {
      this.strokeFrom = Math.min(this.strokeFrom, p.stroke!.strokeFrom);
      this.strokeUntil = Math.max(this.strokeUntil, nowMs + this.stroke!.tailMs);
    }
    return fired;
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    const touch = ev.pointerType === 'touch';
    if (touch && this.usesTouchEvents) return;
    const target = this.eventTarget(ev);
    const kind = this.touchKind(target);
    if (touch ? !kind : (target !== this.element || (ev.button !== 0 && ev.pointerType === 'mouse'))) return;
    if (touch || this.preventDefault) ev.preventDefault();
    const capture = kind === 2 ? this.testSurface : touch ? this.surface : this.element;
    try {
      capture?.setPointerCapture?.(ev.pointerId);
    } catch {
      // Synthetic events may lack an active pointer.
    }

    if (touch) {
      if (this.findTouch(ev.pointerId) >= 0) return;
      this.cancelReported = false;
      const p = this.addTouch(ev.pointerId, kind as 1 | 2);
      if (kind === 1) {
        this.updateTouch(p, ev.clientX, ev.clientY, this.element.getBoundingClientRect(), true, ev.timeStamp);
        this.flushTouch(ev.timeStamp, true);
      }
      this.publishStats();
      return;
    }

    const rect = this.element.getBoundingClientRect();
    const normY = (ev.clientY - rect.top) / (rect.height || 1);
    const hit = this.unprojectPointer((ev.clientX - rect.left) / (rect.width || 1), normY);
    const lane = Math.max(0, Math.min(15.999, hit.rawLane));
    this.pointers.set(ev.pointerId, {
      sample: { id: ev.pointerId, lane, pressed: true },
      rawLane: lane, row: hit.row, startNormY: normY, airZone: hit.airZone,
      mask: hit.lane >= 0 ? rasterizeSweptLanesMask(hit.lane, hit.lane, hit.row) : 0,
    });
    this.flushToHub(ev.timeStamp);
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    const touch = ev.pointerType === 'touch';
    if (touch && this.usesTouchEvents) return;
    const index = touch ? this.findTouch(ev.pointerId) : -1;
    const pointer = touch ? undefined : this.pointers.get(ev.pointerId);
    if (index < 0 && !pointer) return;
    if (touch || this.preventDefault) ev.preventDefault();
    const samples = ev.getCoalescedEvents?.();
    const rect = this.element.getBoundingClientRect();
    let lastTs = ev.timeStamp;

    if (index >= 0) {
      this.cancelReported = false;
      const p = this.touches[index];
      if (p.kind !== 1 || p.suppressed) return;
      for (let i = 0; i < (samples?.length || 1); i++) {
        const sample = samples?.[i] ?? ev;
        if (this.updateTouch(p, sample.clientX, sample.clientY, rect, false, sample.timeStamp || ev.timeStamp)) {
          this.flushTouch(sample.timeStamp || ev.timeStamp);
        }
      }
      const last = samples?.[samples.length - 1];
      if (this.stroke && last && (last.clientX !== ev.clientX || last.clientY !== ev.clientY) &&
          this.updateTouch(p, ev.clientX, ev.clientY, rect, false, ev.timeStamp)) this.flushTouch(ev.timeStamp);
      return;
    }

    const p = pointer!;
    let sweptMask = 0;
    for (let i = 0; i < (samples?.length || 1); i++) {
      const sample = samples?.[i] ?? ev;
      lastTs = sample.timeStamp || lastTs;
      const nx = (sample.clientX - rect.left) / (rect.width || 1);
      const ny = (sample.clientY - rect.top) / (rect.height || 1);
      const hit = this.unprojectPointer(nx, ny);
      const nextRaw = Math.max(-0.5, Math.min(16.5, hit.rawLane));
      sweptMask |= rasterizeSweptLanesMask(p.rawLane, nextRaw, hit.row);
      const drag = (p.startNormY - ny) / this.upwardAirDragThreshold;
      p.airZone = drag >= 1 ? Math.max(hit.airZone, Math.min(6, Math.ceil(drag * 2))) : hit.airZone;
      p.rawLane = nextRaw;
      p.row = hit.row;
    }
    const lane = Math.max(0, Math.min(16, p.rawLane));
    if (lane !== p.sample.lane) p.sample = { id: ev.pointerId, lane, pressed: true };
    p.mask = sweptMask >>> 0;
    this.flushToHub(lastTs);
    const curLane = Math.floor(p.rawLane);
    p.mask = curLane >= 0 && curLane < 16 ? rasterizeSweptLanesMask(curLane, curLane, p.row) : 0;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (this.pointers.delete(ev.pointerId)) {
      try {
        if (this.element.hasPointerCapture?.(ev.pointerId)) this.element.releasePointerCapture?.(ev.pointerId);
      } catch {
        // Capture may already have been released.
      }
      this.flushToHub(ev.timeStamp);
      return;
    }
    if (ev.pointerType !== 'touch') return;
    if (this.usesTouchEvents) {
      if (ev.type === 'pointercancel' && this.touchCount >= 3 && !this.cancelReported &&
          this.touchKind(this.eventTarget(ev))) {
        this.cancelReported = true;
        this.publishStats(true);
      }
      return;
    }
    const index = this.findTouch(ev.pointerId);
    if (index < 0) return;
    const p = this.touches[index];
    const interrupted = ev.type === 'pointercancel' && this.touchCount >= 3 && !this.cancelReported;
    if (interrupted) this.cancelReported = true;
    if (this.stroke?.useReleasePosition && ev.type === 'pointerup' && p.kind === 1 && !p.suppressed &&
        this.finishStroke(p, ev.clientX, ev.clientY, ev.timeStamp)) {
      this.flushTouch(ev.timeStamp);
    }
    this.removeTouch(index);
    this.publishStats(interrupted);
    if (p.kind === 1 && !p.suppressed) this.flushToHub(ev.timeStamp);
  };

  private flushTouch(timestamp: number, placement = false): void {
    this.flushToHub(timestamp);
    let swept = false;
    for (let i = 0; i < this.touchCount; i++) {
      const p = this.touches[i];
      swept ||= p.sweptMask !== p.mask;
      if (p.strokeSteady && p.sample !== p.strokeSteady) {
        p.sample = p.strokeSteady;
        swept = true;
      }
      p.sweptMask = p.mask;
    }
    // The steady restore after a joint landing must not replace its swept snapshot.
    if (swept) this.flushToHub(timestamp, !placement);
  }

  private flushToHub(timestamp: number, reportStarts = true, reset = false): void {
    let groundMask = 0;
    let airMask = 0;
    let strokeBaseMask = 0;
    let dualProjection = false;
    this.samples.length = 0;
    if (this.pointers.size > 0) {
      for (const p of this.pointers.values()) {
        groundMask |= p.mask;
        if (p.airZone >= 1 && p.airZone <= 6) airMask |= (1 << p.airZone) - 1;
        this.samples.push(p.sample);
      }
    }
    if (reset) {
      this.hub.setSlotState(this.slotId, groundMask, airMask, undefined, timestamp, this.samples,
        0, 0, undefined, undefined, undefined, this.pointers.size > 0);
      return;
    }
    strokeBaseMask = groundMask;
    for (let i = 0; i < this.touchCount; i++) {
      const p = this.touches[i];
      if (p.suppressed || p.kind !== 1) continue;
      if (!p.sample && !this.stroke) continue;
      groundMask |= p.sweptMask;
      if (p.sample?.stroke) dualProjection = true;
      else strokeBaseMask |= p.sweptMask;
      if (p.sample) this.samples.push(p.sample);
    }
    groundMask >>>= 0;

    if (this.stroke && this.hasStrokeContact) {
      const recognized = this.strokeFrom !== Infinity;
      const flags = TouchStrokeFlags.Enabled |
        (this.stroke.autoKeep ? TouchStrokeFlags.AutoKeep : 0) |
        (this.stroke.recoverKeep ? TouchStrokeFlags.Recover : 0) |
        (this.stroke.boundTail ? 0 : TouchStrokeFlags.UnboundedTail) |
        (this.stroke.coverageHeads ? 0 : TouchStrokeFlags.NoCoverageHeads) |
        (this.stroke.coverageKeep ? 0 : TouchStrokeFlags.NoCoverageKeep) |
        (this.stroke.coverageSnap ? 0 : TouchStrokeFlags.NoCoverageSnap) |
        (this.stroke.coverageChord ? 0 : TouchStrokeFlags.NoCoverageChord) |
        (this.stroke.legacyProjectionPriority ? TouchStrokeFlags.LegacyProjectionPriority : 0) |
        (this.stroke.projection === 'both-on-tie' ? TouchStrokeFlags.BothOnProjectionTie : 0) |
        (this.stroke.projection === 'both-near' ? TouchStrokeFlags.NearProjectionTie : 0) |
        (this.stroke.projection === 'fixed-first' ? TouchStrokeFlags.FixedFirst : 0);
      this.hub.setPointerState(this.slotId, groundMask, airMask, timestamp, this.samples, this.newContactMask, flags,
        dualProjection ? strokeBaseMask : undefined,
        this.strokeFrom === Infinity ? undefined : this.strokeFrom,
        this.strokeUntil === -Infinity ? undefined : this.strokeUntil, this.pointers.size > 0, reportStarts);
      this.newContactMask = 0;
      this.strokeFrom = Infinity;
      this.strokeUntil = -Infinity;
      if (recognized) this.onTouchStroke?.();
      return;
    }

    if (this.airHandover >= 0) {
      if (this.airZone > 0) this.placeHand(this.airHandover, groundMask, airMask, timestamp);
      this.airHandover = -1;
    }
    this.airZone = this.airOwner?.airZone ?? 0;
    this.hub.setPointerState(this.slotId, groundMask, airMask | ((1 << this.airZone) - 1), timestamp, this.samples,
      0, 0, undefined, undefined, undefined, this.pointers.size > 0);
    if (this.airZone > 0) return;

    // A finger still resting in the air keeps an AIR-HOLD going.
    this.airOwner = null;
    for (let i = 0; i < this.touchCount; i++) {
      const p = this.touches[i];
      if (!p.suppressed && p.airZone > (this.airOwner?.airZone ?? 0)) this.airOwner = p;
    }
    if (this.airOwner) {
      this.airMovedMs = -Infinity;
      this.airZone = this.airOwner.airZone;
      this.placeHand(this.airZone, groundMask, airMask, timestamp);
    }
  }

  /**
   * Moves the sensed hand to another finger without that counting as motion. Core drops height steps
   * over 50, so the path goes through the top beam (205), and two samples without the lower beams
   * free those that it disabled for being held.
   */
  private placeHand(zone: number, groundMask: number, airMask: number, timestamp: number): void {
    const send = (mask: number) =>
      this.hub.setSlotState(this.slotId, groundMask, airMask | mask, undefined, timestamp, this.samples);
    send(0b100000);
    send(0b100000);
    if (zone === 0) send(0b001111);
    send((1 << zone) - 1);
  }
}
