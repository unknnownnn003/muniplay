import type { InputHub } from '../hub.js';
import { assertConnecting, ControllerConnection } from './connection.js';

export interface UsbTransferInResultLike {
  readonly status: 'ok' | 'stall' | 'babble';
  readonly data?: DataView;
}

export interface UsbDeviceLike {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface?(interfaceNumber: number): Promise<void>;
  transferIn(endpointNumber: number, length: number): Promise<UsbTransferInResultLike>;
  transferOut(endpointNumber: number, data: ArrayBufferView | ArrayBuffer): Promise<unknown>;
}

export interface WebUsbControllerOptions {
  slotId?: string;
  onDisconnect?: () => void;
  vendorId?: number;
  productId?: number;
  configurationValue?: number;
  interfaceNumber?: number;
  endpointIn?: number;
  endpointOut?: number;
  packetLength?: number;
  /** Offset of 6-bit Air IR mask byte in packet (default `3` for Tasoller). */
  airByteOffset?: number;
  /** Offset where 32 pressure bytes begin (default `4` for Tasoller). */
  sliderByteOffset?: number;
  /** Normalized pressure threshold [0..1] (default `0.08`). */
  pressureThreshold?: number;
  /** Whether to apply Tasoller paired pressure index reversal (default `true`). */
  reverseTasollerOrder?: boolean;
}

/**
 * Exact Tasoller bulk/interrupt pressure order reversal:
 * `i % 2 === 0 ? 30 - i : 32 - i`
 *
 * Reverses the 16 lane pairs from right-to-left (`lane 15 .. lane 0`) while preserving
 * each lane's `(row 0, row 1)` pair ordering (`0->30, 1->31, 2->28, 3->29, ..., 30->0, 31->1`).
 */
export function mapTasollerPressureIndex(i: number): number {
  return i % 2 === 0 ? 30 - i : 32 - i;
}

/**
 * Pure parser for Tasoller / generic WebUSB bulk/interrupt slider packets.
 */
export function parseTasollerUsbPacket(
  data: DataView,
  options?: {
    airByteOffset?: number;
    sliderByteOffset?: number;
    pressureThreshold?: number;
    reverseTasollerOrder?: boolean;
  },
  outPressure = new Float32Array(32),
): { groundMask: number; airMask: number; pressure: Float32Array } {
  const airOffset = options?.airByteOffset ?? 3;
  const sliderOffset = options?.sliderByteOffset ?? 4;
  const threshold = options?.pressureThreshold ?? 0.08;
  const reverse = options?.reverseTasollerOrder ?? true;

  outPressure.fill(0);
  const airMask = airOffset < data.byteLength ? data.getUint8(airOffset) & 0x3f : 0;

  let groundMask = 0;
  const avail = Math.min(32, Math.max(0, data.byteLength - sliderOffset));
  for (let i = 0; i < avail; i++) {
    const norm = data.getUint8(sliderOffset + i) / 255;
    const dst = reverse ? mapTasollerPressureIndex(i) : i;
    if (dst >= 0 && dst < 32) {
      outPressure[dst] = norm;
      if (norm >= threshold) {
        groundMask = (groundMask | (1 << dst)) >>> 0;
      }
    }
  }

  return { groundMask: groundMask >>> 0, airMask, pressure: outPressure };
}

/**
 * WebUSB controller adapter for Tasoller bulk/interrupt transfers (with reversed pressure order
 * `i % 2 === 0 ? 30 - i : 32 - i`) and RGB LED output.
 */
export class WebUsbControllerAdapter {
  private readonly hub: InputHub;
  private readonly slotId: string;
  private readonly vendorId: number;
  private readonly productId: number;
  private readonly configurationValue: number;
  private readonly interfaceNumber: number;
  private readonly endpointIn: number;
  private readonly endpointOut: number;
  private readonly packetLength: number;
  private readonly airByteOffset: number;
  private readonly sliderByteOffset: number;
  private readonly pressureThreshold: number;
  private readonly reverseTasollerOrder: boolean;

  private device: UsbDeviceLike | null = null;
  private readonly connection = new ControllerConnection(() => this.close());
  private disconnectSource: EventTarget | null = null;
  private readonly onDisconnect?: () => void;
  private readonly pressureScratch = new Float32Array(32);

  constructor(hub: InputHub, options?: WebUsbControllerOptions) {
    this.hub = hub;
    this.onDisconnect = options?.onDisconnect;
    this.slotId = options?.slotId ?? 'webusb';
    this.vendorId = options?.vendorId ?? 0x1ccf;
    this.productId = options?.productId ?? 0x2333;
    this.configurationValue = options?.configurationValue ?? 1;
    this.interfaceNumber = options?.interfaceNumber ?? 0;
    this.endpointIn = options?.endpointIn ?? 4;
    this.endpointOut = options?.endpointOut ?? 3;
    this.packetLength = options?.packetLength ?? 36;
    this.airByteOffset = options?.airByteOffset ?? 3;
    this.sliderByteOffset = options?.sliderByteOffset ?? 4;
    this.pressureThreshold = options?.pressureThreshold ?? 0.08;
    this.reverseTasollerOrder = options?.reverseTasollerOrder ?? true;
    this.hub.registerAdapter(this.slotId);
  }

  getDevice(): UsbDeviceLike | null {
    return this.device;
  }

  async requestAndConnect(): Promise<UsbDeviceLike> {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          usb?: {
            requestDevice(opts: {
              filters: Array<{ vendorId?: number; productId?: number }>;
            }): Promise<UsbDeviceLike>;
          };
        })
      : undefined;

    if (!nav?.usb) {
      throw new Error('WebUSB API (navigator.usb) is not supported in this browser.');
    }

    const device = await nav.usb.requestDevice({
      filters: [{ vendorId: this.vendorId, productId: this.productId }],
    });
    await this.attachDevice(device);
    return device;
  }

  attachDevice(device: UsbDeviceLike): Promise<void> {
    return this.connection.attach(signal => this.open(device, signal));
  }

  private async open(device: UsbDeviceLike, signal: AbortSignal): Promise<void> {
    try {
      if (!device.opened) await device.open();
      assertConnecting(signal);
      await device.selectConfiguration(this.configurationValue);
      assertConnecting(signal);
      await device.claimInterface(this.interfaceNumber);
      if (signal.aborted) {
        await device.releaseInterface?.(this.interfaceNumber).catch(() => {});
      }
      assertConnecting(signal);
    } catch (error) {
      if (device.opened) await device.close().catch(() => {});
      throw error;
    }
    this.device = device;
    this.disconnectSource = typeof navigator === 'undefined' ? null
      : (navigator as Navigator & { usb?: EventTarget }).usb ?? null;
    this.disconnectSource?.addEventListener?.('disconnect', this.onDeviceRemoved);
    void this.pollLoop(device);
  }

  async sendLedPacket(payload: Uint8Array): Promise<void> {
    if (!this.device || !this.device.opened) return;
    await this.device.transferOut(this.endpointOut, payload);
  }

  disconnect(): Promise<void> {
    return this.connection.disconnect();
  }

  private async close(): Promise<void> {
    const device = this.device;
    this.device = null;
    this.disconnectSource?.removeEventListener?.('disconnect', this.onDeviceRemoved);
    this.disconnectSource = null;
    this.hub.clearSlot(this.slotId);
    if (device) {
      await device.releaseInterface?.(this.interfaceNumber).catch(() => {});
      if (device.opened) await device.close().catch(() => {});
    }
  }

  private readonly onDeviceRemoved = (event: Event): void => {
    if ((event as Event & { device: UsbDeviceLike }).device === this.device && this.device) {
      void this.disconnect().then(() => this.onDisconnect?.());
    }
  };

  dispose(): void {
    if (this.connection.dispose()) this.hub.unregisterAdapter(this.slotId);
  }

  private async pollLoop(device: UsbDeviceLike): Promise<void> {
    while (this.device === device && device.opened) {
      try {
        const res = await device.transferIn(this.endpointIn, this.packetLength);
        if (this.device !== device) return;
        if (res.status === 'ok' && res.data) {
          const parsed = parseTasollerUsbPacket(
            res.data,
            {
              airByteOffset: this.airByteOffset,
              sliderByteOffset: this.sliderByteOffset,
              pressureThreshold: this.pressureThreshold,
              reverseTasollerOrder: this.reverseTasollerOrder,
            },
            this.pressureScratch,
          );
          const ts = typeof performance !== 'undefined' ? performance.now() : Date.now();
          this.hub.setSlotState(
            this.slotId,
            parsed.groundMask,
            parsed.airMask,
            parsed.pressure,
            ts,
          );
        }
      } catch {
        break;
      }
    }
    if (this.device === device) {
      await this.disconnect();
      this.onDisconnect?.();
    }
  }
}
