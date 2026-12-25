import type { InputHub } from '../hub.js';

export interface BrokenithmLedState {
  /** 16 lanes x 3 bytes (R, G, B) = 48 bytes (or 32 cells x 3 = 96 bytes). */
  readonly rgb: Uint8Array;
}

export interface BrokenithmWebSocketOptions {
  /** Adapter slot identifier in `InputHub` (default `'brokenithm-ws'`). */
  slotId?: string;
  /** WebSocket endpoint URL (e.g. `'ws://localhost:1606'`). */
  url: string;
  /** Normalized pressure threshold [0..1] for bit activation (default `0.05`). */
  pressureThreshold?: number;
  /** Auto-reconnect interval in ms (0 disables auto-reconnect, default `3000`). */
  reconnectMs?: number;
  /** Invoked whenever the server pushes LED updates or local LED state is mirrored. */
  onLedState?: (state: BrokenithmLedState) => void;
  /** Connection status callback. */
  onStatusChange?: (status: 'connecting' | 'connected' | 'disconnected') => void;
  /** Optional custom WebSocket constructor for testing/SSR. */
  WebSocketCtor?: typeof WebSocket;
}

export interface ParsedBrokenithmPacket {
  readonly groundMask: number;
  readonly airMask: number;
  readonly pressure: Float32Array;
}

/**
 * Pure parser for Brokenithm-compatible binary input packets.
 * Standard layout: `[0x49 ('I'), airMask (1 byte, 6 bits), slider[0..31] (32 pressure bytes)]`
 * (also accepts 38-byte packets with 6 separate air bytes + 32 slider bytes).
 */
export function parseBrokenithmBinaryPacket(
  bytes: Uint8Array,
  pressureThreshold = 0.05,
  outPressure = new Float32Array(32),
): ParsedBrokenithmPacket | null {
  if (bytes.length < 34) return null;

  let airMask = 0;
  let sliderOffset = 2;

  if (bytes[0] === 0x49 && bytes.length >= 38) {
    // 6 individual air beam bytes [1..6], 32 slider bytes [7..38]
    for (let b = 0; b < 6; b++) {
      if (bytes[1 + b] > 0) airMask |= 1 << b;
    }
    sliderOffset = 7;
  } else if (bytes[0] === 0x49) {
    // Packed 1-byte air mask at [1], 32 slider bytes [2..33]
    airMask = bytes[1] & 0x3f;
    sliderOffset = 2;
  } else {
    return null;
  }

  let groundMask = 0;
  outPressure.fill(0);
  const avail = Math.min(32, bytes.length - sliderOffset);
  for (let i = 0; i < avail; i++) {
    const norm = bytes[sliderOffset + i] / 255;
    outPressure[i] = norm;
    if (norm >= pressureThreshold) {
      groundMask = (groundMask | (1 << i)) >>> 0;
    }
  }

  return {
    groundMask: groundMask >>> 0,
    airMask: airMask & 0x3f,
    pressure: outPressure,
  };
}

/**
 * Encodes a 16-lane RGB LED frame (48 bytes) into a Brokenithm `'L'` (0x4c) binary packet.
 */
export function encodeBrokenithmLedPacket(rgb16x3: Uint8Array): Uint8Array {
  const len = Math.min(96, rgb16x3.length);
  const packet = new Uint8Array(1 + len);
  packet[0] = 0x4c; // 'L'
  packet.set(rgb16x3.subarray(0, len), 1);
  return packet;
}

/**
 * Brokenithm-compatible WebSocket controller adapter with bidirectional 16-lane RGB LED support.
 */
export class BrokenithmWebSocketAdapter {
  private readonly hub: InputHub;
  private readonly slotId: string;
  private readonly url: string;
  private readonly pressureThreshold: number;
  private readonly reconnectMs: number;
  private readonly onLedState?: (state: BrokenithmLedState) => void;
  private readonly onStatusChange?: (status: 'connecting' | 'connected' | 'disconnected') => void;
  private readonly WsCtor: typeof WebSocket | null;

  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;
  private readonly pressureScratch = new Float32Array(32);

  constructor(hub: InputHub, options: BrokenithmWebSocketOptions) {
    this.hub = hub;
    this.slotId = options.slotId ?? 'brokenithm-ws';
    this.url = options.url;
    this.pressureThreshold = options.pressureThreshold ?? 0.05;
    this.reconnectMs = options.reconnectMs ?? 3000;
    this.onLedState = options.onLedState;
    this.onStatusChange = options.onStatusChange;
    this.WsCtor = options.WebSocketCtor ?? (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.hub.registerAdapter(this.slotId);
  }

  private status: 'connecting' | 'connected' | 'disconnected' = 'disconnected';

  private setStatus(next: 'connecting' | 'connected' | 'disconnected'): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  connect(): void {
    if (!this.WsCtor) {
      throw new Error('WebSocket is not available in this environment.');
    }
    this.closedByUser = false;
    this.clearReconnectTimer();
    this.setStatus('connecting');

    const ws = new this.WsCtor(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.setStatus('connected');
    };

    ws.onmessage = (ev: MessageEvent) => {
      this.handleMessage(ev.data);
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.hub.clearSlot(this.slotId);
      this.setStatus('disconnected');
      if (!this.closedByUser && this.reconnectMs > 0) {
        this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectMs);
      }
    };

    ws.onerror = () => {
      // onclose will handle cleanup and optional reconnect
    };
  }

  disconnect(): void {
    this.closedByUser = true;
    this.clearReconnectTimer();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.hub.clearSlot(this.slotId);
    this.setStatus('disconnected');
  }

  /**
   * Sends 16-lane RGB LED colors (48 bytes: `[r0, g0, b0, ..., r15, g15, b15]`)
   * to the connected Brokenithm client and notifies `onLedState`.
   */
  sendLedColors(rgb: Uint8Array): void {
    this.onLedState?.({ rgb });
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(encodeBrokenithmLedPacket(rgb));
    }
  }

  dispose(): void {
    this.disconnect();
    this.hub.unregisterAdapter(this.slotId);
  }

  private handleMessage(data: unknown): void {
    const ts = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(data);
      if (bytes.length > 1 && bytes[0] === 0x4c) {
        this.onLedState?.({ rgb: bytes.slice(1) });
        return;
      }
      const parsed = parseBrokenithmBinaryPacket(
        bytes,
        this.pressureThreshold,
        this.pressureScratch,
      );
      if (parsed) {
        this.hub.setSlotState(
          this.slotId,
          parsed.groundMask,
          parsed.airMask,
          parsed.pressure,
          ts,
        );
      }
      return;
    }

    if (typeof data === 'string') {
      try {
        const msg = JSON.parse(data) as {
          air?: number;
          slider?: number[];
          groundMask?: number;
          led?: number[];
        };
        if (Array.isArray(msg.led)) {
          this.onLedState?.({ rgb: new Uint8Array(msg.led) });
          return;
        }
        let groundMask = typeof msg.groundMask === 'number' ? msg.groundMask >>> 0 : 0;
        this.pressureScratch.fill(0);
        if (Array.isArray(msg.slider)) {
          const len = Math.min(32, msg.slider.length);
          for (let i = 0; i < len; i++) {
            const norm = msg.slider[i] > 1 ? msg.slider[i] / 255 : msg.slider[i];
            this.pressureScratch[i] = Math.max(0, Math.min(1, norm));
            if (this.pressureScratch[i] >= this.pressureThreshold) {
              groundMask = (groundMask | (1 << i)) >>> 0;
            }
          }
        }
        const airMask = typeof msg.air === 'number' ? msg.air & 0x3f : 0;
        this.hub.setSlotState(this.slotId, groundMask, airMask, this.pressureScratch, ts);
      } catch {
        // Ignore malformed JSON frames
      }
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
