import type { InputHub } from './hub.js';

export interface LaneKeyBinding {
  readonly lanes: readonly number[];
  readonly row?: 0 | 1 | 'both';
}

export type AirKeyAction = 'hold-raise' | 'step-up' | 'step-down' | 'pulse-action';

export interface KeyboardBindingConfig {
  /** Maps `KeyboardEvent.code` -> ground lane(s) and sensor row. */
  lanes: Record<string, LaneKeyBinding>;
  /** Maps `KeyboardEvent.code` -> Air IR beam gesture action. */
  air: Record<string, AirKeyAction>;
}

export interface KeyboardAdapterOptions {
  /** Adapter slot identifier in `InputHub` (default `'keyboard'`). */
  slotId?: string;
  /** Target event receiver (defaults to `window`). */
  target?: EventTarget;
  /** Custom key bindings (merged over `DEFAULT_KEYBOARD_BINDINGS` if partial). */
  bindings?: Partial<KeyboardBindingConfig>;
  /** Ignore key events when focus is inside input/textarea/select/contentEditable (default `true`). */
  ignoreEditableTargets?: boolean;
  /** Prevent default browser scroll on bound keys like Space / ArrowUp / ArrowDown (default `true`). */
  preventDefault?: boolean;
}

/**
 * Comfortable 16-lane QWERTY default layout:
 * - Interleaved Home + Lower rows map 1-to-1 left-to-right across all 16 lanes:
 *   A(0) Z(1) S(2) X(3) D(4) C(5) F(6) V(7) G(8) B(9) H(10) N(11) J(12) M(13) K(14) Comma(15)
 * - Number row (`Digit1..Digit8`) and Upper row (`KeyQ..KeyI`) map 8 comfortable 2-lane-wide zones
 *   for effortless 8-key arcade play alongside 16-lane precision.
 * - `Space` holds/raises Air IR beams (arming Air & AirHold at mid-band height 155, releasing smoothly).
 * - `ArrowUp` / `ArrowDown` step/cycle Air IR beams 0..5 to trigger real AirUp / AirDown / AirAction gestures.
 */
export const DEFAULT_KEYBOARD_BINDINGS: Readonly<KeyboardBindingConfig> = Object.freeze({
  lanes: Object.freeze<Record<string, LaneKeyBinding>>({
    // 16 individual interleaved lanes (home row = row 0, lower row = row 1)
    KeyA: { lanes: [0], row: 0 },
    KeyZ: { lanes: [1], row: 1 },
    KeyS: { lanes: [2], row: 0 },
    KeyX: { lanes: [3], row: 1 },
    KeyD: { lanes: [4], row: 0 },
    KeyC: { lanes: [5], row: 1 },
    KeyF: { lanes: [6], row: 0 },
    KeyV: { lanes: [7], row: 1 },
    KeyG: { lanes: [8], row: 0 },
    KeyB: { lanes: [9], row: 1 },
    KeyH: { lanes: [10], row: 0 },
    KeyN: { lanes: [11], row: 1 },
    KeyJ: { lanes: [12], row: 0 },
    KeyM: { lanes: [13], row: 1 },
    KeyK: { lanes: [14], row: 0 },
    Comma: { lanes: [15], row: 1 },

    // 8 comfortable 2-lane-wide zones on upper/number rows
    KeyQ: { lanes: [0, 1], row: 0 },
    KeyW: { lanes: [2, 3], row: 0 },
    KeyE: { lanes: [4, 5], row: 0 },
    KeyR: { lanes: [6, 7], row: 0 },
    KeyT: { lanes: [8, 9], row: 0 },
    KeyY: { lanes: [10, 11], row: 0 },
    KeyU: { lanes: [12, 13], row: 0 },
    KeyI: { lanes: [14, 15], row: 0 },

    Digit1: { lanes: [0, 1], row: 1 },
    Digit2: { lanes: [2, 3], row: 1 },
    Digit3: { lanes: [4, 5], row: 1 },
    Digit4: { lanes: [6, 7], row: 1 },
    Digit5: { lanes: [8, 9], row: 1 },
    Digit6: { lanes: [10, 11], row: 1 },
    Digit7: { lanes: [12, 13], row: 1 },
    Digit8: { lanes: [14, 15], row: 1 },
  }),
  air: Object.freeze<Record<string, AirKeyAction>>({
    Space: 'hold-raise',
    ArrowUp: 'step-up',
    ArrowDown: 'step-down',
    ShiftLeft: 'pulse-action',
    ShiftRight: 'pulse-action',
  }),
});

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

/**
 * Configurable `KeyboardEvent.code` adapter for 16-lane ground play + 6-IR Air gestures,
 * with automatic stuck-key release on `window.blur` and `document.visibilitychange`.
 */
export class KeyboardAdapter {
  private readonly hub: InputHub;
  private readonly slotId: string;
  private readonly target: EventTarget | null;
  private readonly ignoreEditableTargets: boolean;
  private readonly preventDefault: boolean;

  private bindings: KeyboardBindingConfig;
  private readonly heldLaneCodes = new Set<string>();
  private readonly heldAirCodes = new Set<string>();

  /** Stepped Air IR beam level 0..6 (0 = ground/none, 1..6 = beams 0..5 active). */
  private steppedAirLevel = 0;
  private pulseToggleHigh = false;
  private attached = false;

  constructor(hub: InputHub, options?: KeyboardAdapterOptions) {
    this.hub = hub;
    this.slotId = options?.slotId ?? 'keyboard';
    this.target = options?.target ?? (typeof window !== 'undefined' ? window : null);
    this.ignoreEditableTargets = options?.ignoreEditableTargets ?? true;
    this.preventDefault = options?.preventDefault ?? true;
    this.bindings = {
      lanes: { ...DEFAULT_KEYBOARD_BINDINGS.lanes, ...(options?.bindings?.lanes ?? {}) },
      air: { ...DEFAULT_KEYBOARD_BINDINGS.air, ...(options?.bindings?.air ?? {}) },
    };
    this.hub.registerAdapter(this.slotId);
  }

  setBindings(bindings: Partial<KeyboardBindingConfig>): void {
    this.bindings = {
      lanes: bindings.lanes ? { ...bindings.lanes } : { ...this.bindings.lanes },
      air: bindings.air ? { ...bindings.air } : { ...this.bindings.air },
    };
    this.releaseAll();
  }

  getBindings(): KeyboardBindingConfig {
    return {
      lanes: { ...this.bindings.lanes },
      air: { ...this.bindings.air },
    };
  }

  private enabled = true;

  getSteppedAirLevel(): number {
    return this.steppedAirLevel;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.releaseAll();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  attach(): void {
    if (this.attached || !this.target) return;
    this.attached = true;
    this.target.addEventListener('keydown', this.onKeyDown as EventListener);
    this.target.addEventListener('keyup', this.onKeyUp as EventListener);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.onWindowBlur);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    if (this.target) {
      this.target.removeEventListener('keydown', this.onKeyDown as EventListener);
      this.target.removeEventListener('keyup', this.onKeyUp as EventListener);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.onWindowBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.releaseAll();
  }

  releaseAll(): void {
    this.heldLaneCodes.clear();
    this.heldAirCodes.clear();
    this.steppedAirLevel = 0;
    this.pulseToggleHigh = false;
    this.hub.clearSlot(this.slotId);
  }

  dispose(): void {
    this.detach();
    this.hub.unregisterAdapter(this.slotId);
  }

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (this.ignoreEditableTargets && isEditableElement(ev.target)) return;
    const code = ev.code;
    const laneBinding = this.bindings.lanes[code];
    const airAction = this.bindings.air[code];

    if (!laneBinding && !airAction) return;
    if (this.preventDefault) ev.preventDefault();
    if (ev.repeat) return;

    let changed = false;

    if (laneBinding) {
      if (!this.heldLaneCodes.has(code)) {
        this.heldLaneCodes.add(code);
        changed = true;
      }
    }

    if (airAction) {
      this.heldAirCodes.add(code);
      if (airAction === 'step-up') {
        this.steppedAirLevel = Math.min(6, this.steppedAirLevel + 2);
        changed = true;
      } else if (airAction === 'step-down') {
        this.steppedAirLevel = Math.max(0, this.steppedAirLevel - 2);
        changed = true;
      } else if (airAction === 'hold-raise') {
        changed = true;
      } else if (airAction === 'pulse-action') {
        this.pulseToggleHigh = !this.pulseToggleHigh;
        changed = true;
      }
    }

    if (changed) {
      this.flush(ev.timeStamp);
    }
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    const code = ev.code;
    let changed = false;

    if (this.heldLaneCodes.delete(code)) {
      changed = true;
    }

    if (this.heldAirCodes.delete(code)) {
      const airAction = this.bindings.air[code];
      if (airAction === 'hold-raise' || airAction === 'pulse-action') {
        changed = true;
      }
    }

    if (changed) {
      this.flush(ev.timeStamp);
    }
  };

  private readonly onWindowBlur = (): void => {
    this.releaseAll();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.releaseAll();
    }
  };

  private flush(timestampPerfMs: number): void {
    let groundMask = 0;

    for (const code of this.heldLaneCodes) {
      const binding = this.bindings.lanes[code];
      if (!binding) continue;
      const row = binding.row ?? 1;
      for (let i = 0; i < binding.lanes.length; i++) {
        const lane = binding.lanes[i];
        if (lane < 0 || lane > 15) continue;
        if (row === 'both') {
          groundMask = (groundMask | (1 << (lane * 2)) | (1 << (lane * 2 + 1))) >>> 0;
        } else {
          groundMask = (groundMask | (1 << (lane * 2 + row))) >>> 0;
        }
      }
    }

    // Compute 6-bit Air IR beam mask from stepped level + active hold-raise/pulse keys
    let level = this.steppedAirLevel;
    for (const code of this.heldAirCodes) {
      const action = this.bindings.air[code];
      if (action === 'hold-raise') {
        // Level 4 -> beams 0..3 active -> highest bit 3 -> height 155 (center of AirHold band 75..205)
        level = Math.max(level, 4);
      } else if (action === 'pulse-action') {
        // Alternates between level 3 (height 125) and level 6 (height 215) to trigger AirAction swings
        level = this.pulseToggleHigh ? 6 : 3;
      }
    }

    const airMask = level > 0 ? ((1 << Math.min(6, level)) - 1) & 0x3f : 0;

    this.hub.setSlotState(
      this.slotId,
      groundMask >>> 0,
      airMask,
      undefined,
      timestampPerfMs,
    );
  }
}
