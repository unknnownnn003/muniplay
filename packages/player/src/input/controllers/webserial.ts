import type { InputHub } from '../hub.js';

export type SerialProtocolMode = 'sega-slider' | 'openithm';

export interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

export interface WebSerialControllerOptions {
  slotId?: string;
  protocol?: SerialProtocolMode;
  baudRate?: number;
  pressureThreshold?: number;
}

export interface DecodedSerialSliderFrame {
  readonly command: number;
  readonly groundMask: number;
  readonly airMask: number;
  readonly pressure: Float32Array;
}

const SEGA_SYNC = 0xff;
const SEGA_ESCAPE = 0xfd;

/**
 * Stateful SEGA Slider (`0xff` sync, `0xfd` escape, 2's-complement checksum) stream decoder.
 * Wire format: `[0xff, cmd, len, payload[0..len-1], checksum]` where any `0xff` or `0xfd`
 * inside cmd/len/payload/checksum is escaped as `[0xfd, byte - 1]`.
 */
export class SegaSliderFrameDecoder {
  private synced = false;
  private escaped = false;
  private readonly buf: number[] = [];
  private readonly pressureThreshold: number;
  private readonly pressureScratch = new Float32Array(32);

  constructor(pressureThreshold = 0.08) {
    this.pressureThreshold = pressureThreshold;
  }

  reset(): void {
    this.synced = false;
    this.escaped = false;
    this.buf.length = 0;
  }

  /** Encodes a SEGA slider command frame with sync, escaping, and checksum. */
  static encodeFrame(command: number, payload: Uint8Array): Uint8Array {
    const raw = new Uint8Array(2 + payload.length + 1);
    raw[0] = command & 0xff;
    raw[1] = payload.length & 0xff;
    raw.set(payload, 2);

    let sum = SEGA_SYNC;
    for (let i = 0; i < raw.length - 1; i++) {
      sum = (sum + raw[i]) & 0xff;
    }
    raw[raw.length - 1] = (-sum) & 0xff;

    const out: number[] = [SEGA_SYNC];
    for (let i = 0; i < raw.length; i++) {
      const b = raw[i];
      if (b === SEGA_SYNC || b === SEGA_ESCAPE) {
        out.push(SEGA_ESCAPE, (b - 1) & 0xff);
      } else {
        out.push(b);
      }
    }
    return new Uint8Array(out);
  }

  push(chunk: Uint8Array): DecodedSerialSliderFrame[] {
    const frames: DecodedSerialSliderFrame[] = [];

    for (let i = 0; i < chunk.length; i++) {
      let b = chunk[i];

      if (b === SEGA_SYNC) {
        this.synced = true;
        this.escaped = false;
        this.buf.length = 0;
        continue;
      }

      if (!this.synced) continue;

      if (this.escaped) {
        b = (b + 1) & 0xff;
        this.escaped = false;
      } else if (b === SEGA_ESCAPE) {
        this.escaped = true;
        continue;
      }

      this.buf.push(b);

      if (this.buf.length >= 2) {
        const expectedLen = 2 + this.buf[1] + 1; // cmd + len + payload + checksum
        if (this.buf.length === expectedLen) {
          let sum = SEGA_SYNC;
          for (let k = 0; k < this.buf.length; k++) {
            sum = (sum + this.buf[k]) & 0xff;
          }
          if (sum === 0) {
            const cmd = this.buf[0];
            const len = this.buf[1];
            const payload = this.buf.slice(2, 2 + len);
            const parsed = this.decodePayload(cmd, payload);
            if (parsed) frames.push(parsed);
          }
          this.synced = false;
          this.buf.length = 0;
        }
      }
    }

    return frames;
  }

  private decodePayload(command: number, payload: number[]): DecodedSerialSliderFrame | null {
    // SEGA Slider scan report command (0x01) carries 32 pressure bytes
    if (command !== 0x01 || payload.length < 32) return null;

    let groundMask = 0;
    this.pressureScratch.fill(0);
    for (let i = 0; i < 32; i++) {
      const norm = payload[i] / 255;
      this.pressureScratch[i] = norm;
      if (norm >= this.pressureThreshold) {
        groundMask = (groundMask | (1 << i)) >>> 0;
      }
    }

    return {
      command,
      groundMask: groundMask >>> 0,
      airMask: 0,
      pressure: new Float32Array(this.pressureScratch),
    };
  }
}

/**
 * Stateful OpeNITHM serial stream decoder.
 * Accepts newline-delimited or binary `[0xaa, airMask, mask0..mask3]` / 34-byte `[0xaa, airMask, p0..p31]` frames.
 */
export class OpenithmFrameDecoder {
  private readonly pressureThreshold: number;
  private readonly buf: number[] = [];

  constructor(pressureThreshold = 0.08) {
    this.pressureThreshold = pressureThreshold;
  }

  reset(): void {
    this.buf.length = 0;
  }

  push(chunk: Uint8Array): DecodedSerialSliderFrame[] {
    const frames: DecodedSerialSliderFrame[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (this.buf.length === 0) {
        if (b === 0xaa) this.buf.push(b);
        continue;
      }
      this.buf.push(b);
      if (this.buf.length === 34) {
        const airMask = this.buf[1] & 0x3f;
        const pressure = new Float32Array(32);
        let groundMask = 0;
        for (let k = 0; k < 32; k++) {
          const norm = this.buf[2 + k] / 255;
          pressure[k] = norm;
          if (norm >= this.pressureThreshold) {
            groundMask = (groundMask | (1 << k)) >>> 0;
          }
        }
        frames.push({ command: 0xaa, groundMask: groundMask >>> 0, airMask, pressure });
        this.buf.length = 0;
      }
    }
    return frames;
  }
}

/**
 * WebSerial controller adapter supporting SEGA Slider and OpeNITHM serial protocols.
 */
export class WebSerialControllerAdapter {
  private readonly hub: InputHub;
  private readonly slotId: string;
  private readonly protocol: SerialProtocolMode;
  private readonly baudRate: number;
  private readonly segaDecoder: SegaSliderFrameDecoder;
  private readonly openithmDecoder: OpenithmFrameDecoder;

  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private reading = false;

  constructor(hub: InputHub, options?: WebSerialControllerOptions) {
    this.hub = hub;
    this.slotId = options?.slotId ?? 'webserial';
    this.protocol = options?.protocol ?? 'sega-slider';
    this.baudRate = options?.baudRate ?? 115200;
    const threshold = options?.pressureThreshold ?? 0.08;
    this.segaDecoder = new SegaSliderFrameDecoder(threshold);
    this.openithmDecoder = new OpenithmFrameDecoder(threshold);
    this.hub.registerAdapter(this.slotId);
  }

  getPort(): SerialPortLike | null {
    return this.port;
  }

  async requestAndConnect(): Promise<SerialPortLike> {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          serial?: { requestPort(): Promise<SerialPortLike> };
        })
      : undefined;

    if (!nav?.serial) {
      throw new Error('WebSerial API (navigator.serial) is not supported in this browser.');
    }

    const port = await nav.serial.requestPort();
    await this.attachPort(port);
    return port;
  }

  async attachPort(port: SerialPortLike): Promise<void> {
    await this.disconnect();
    this.port = port;
    await port.open({ baudRate: this.baudRate });

    // For SEGA slider protocol, send auto-scan start command (0x03)
    if (this.protocol === 'sega-slider' && port.writable) {
      await this.writeBytes(SegaSliderFrameDecoder.encodeFrame(0x03, new Uint8Array(0)));
    }

    this.reading = true;
    void this.readLoop();
  }

  async sendLedColors(rgb: Uint8Array): Promise<void> {
    if (!this.port?.writable) return;
    if (this.protocol === 'sega-slider') {
      // SEGA Slider LED command (0x02): [brightness, G/R/B triplets...]
      const payload = new Uint8Array(1 + rgb.length);
      payload[0] = 0x3f;
      payload.set(rgb, 1);
      await this.writeBytes(SegaSliderFrameDecoder.encodeFrame(0x02, payload));
    } else {
      await this.writeBytes(rgb);
    }
  }

  async disconnect(): Promise<void> {
    this.reading = false;
    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch {
        // ignore
      }
      try {
        this.reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }
    if (this.port) {
      const p = this.port;
      this.port = null;
      try {
        await p.close();
      } catch {
        // ignore
      }
    }
    this.segaDecoder.reset();
    this.openithmDecoder.reset();
    this.hub.clearSlot(this.slotId);
  }

  dispose(): void {
    void this.disconnect();
    this.hub.unregisterAdapter(this.slotId);
  }

  private async writeBytes(bytes: Uint8Array): Promise<void> {
    if (!this.port?.writable) return;
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(bytes);
    } finally {
      writer.releaseLock();
    }
  }

  private async readLoop(): Promise<void> {
    if (!this.port?.readable) return;
    this.reader = this.port.readable.getReader();
    try {
      while (this.reading) {
        const { value, done } = await this.reader.read();
        if (done || !this.reading) break;
        if (!value) continue;

        const frames =
          this.protocol === 'sega-slider'
            ? this.segaDecoder.push(value)
            : this.openithmDecoder.push(value);

        const ts = typeof performance !== 'undefined' ? performance.now() : Date.now();
        for (let i = 0; i < frames.length; i++) {
          const f = frames[i];
          this.hub.setSlotState(this.slotId, f.groundMask, f.airMask, f.pressure, ts);
        }
      }
    } catch {
      // Serial disconnect
    } finally {
      try {
        this.reader?.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
      this.hub.clearSlot(this.slotId);
    }
  }
}
