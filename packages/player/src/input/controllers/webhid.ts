import type { InputHub } from '../hub.js';
import { assertConnecting, ControllerConnection } from './connection.js';

export interface HidDeviceLike {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName?: string;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport?(reportId: number, data: ArrayBufferView | ArrayBuffer): Promise<void>;
  addEventListener(type: 'inputreport', listener: (ev: HidInputReportEventLike) => void): void;
  removeEventListener(type: 'inputreport', listener: (ev: HidInputReportEventLike) => void): void;
}

export interface HidInputReportEventLike {
  readonly device: HidDeviceLike;
  readonly reportId: number;
  readonly data: DataView;
  readonly timeStamp?: number;
}

export interface HidControllerProfile {
  readonly name: string;
  readonly vendorId: number;
  readonly productId?: number;
  /** Optional HID input report ID filter (undefined accepts any). */
  readonly reportId?: number;
  /** Byte offset in input report containing the 6-bit Air IR mask. */
  readonly airByteOffset: number;
  /** Optional bit remapping for 6 air beams (default `[0, 1, 2, 3, 4, 5]`). */
  readonly airBitOrder?: readonly [number, number, number, number, number, number];
  /** Byte offset where 32 slider pressure bytes begin. */
  readonly sliderByteOffset: number;
  /** Whether slider bytes are reversed right-to-left (lane 15 -> lane 0). */
  readonly reverseLanes?: boolean;
  /** Normalized pressure activation threshold [0..1] (default `0.08`). */
  readonly pressureThreshold?: number;
  /** Optional output report ID for RGB LED frames. */
  readonly ledReportId?: number;
}

/** Pre-configured HID profiles for common CHUNITHM arcade controllers. */
export const HID_CONTROLLER_PROFILES: Readonly<Record<'tasoller' | 'yuancon' | 'generic', HidControllerProfile>> =
  Object.freeze({
    tasoller: Object.freeze<HidControllerProfile>({
      name: 'Tasoller (HID Mode)',
      vendorId: 0x1ccf,
      productId: 0x2333,
      airByteOffset: 3,
      airBitOrder: [0, 1, 2, 3, 4, 5],
      sliderByteOffset: 4,
      reverseLanes: true,
      pressureThreshold: 0.08,
      ledReportId: 0x01,
    }),
    yuancon: Object.freeze<HidControllerProfile>({
      name: 'Yuancon CHUNITHM',
      vendorId: 0x1973,
      productId: 0x2001,
      airByteOffset: 0,
      airBitOrder: [0, 1, 2, 3, 4, 5],
      sliderByteOffset: 1,
      reverseLanes: false,
      pressureThreshold: 0.08,
      ledReportId: 0x02,
    }),
    generic: Object.freeze<HidControllerProfile>({
      name: 'Generic 32-Cell HID Slider',
      vendorId: 0x0000,
      airByteOffset: 0,
      airBitOrder: [0, 1, 2, 3, 4, 5],
      sliderByteOffset: 1,
      reverseLanes: false,
      pressureThreshold: 0.08,
    }),
  });

export interface WebHidControllerOptions {
  slotId?: string;
  onDisconnect?: () => void;
  profile?: HidControllerProfile;
}

/**
 * Pure parser for HID input reports using a `HidControllerProfile`.
 */
export function parseHidControllerReport(
  data: DataView,
  profile: HidControllerProfile,
  outPressure = new Float32Array(32),
): { groundMask: number; airMask: number; pressure: Float32Array } {
  const threshold = profile.pressureThreshold ?? 0.08;
  outPressure.fill(0);

  let airMask = 0;
  if (profile.airByteOffset < data.byteLength) {
    const rawAir = data.getUint8(profile.airByteOffset);
    const bitOrder = profile.airBitOrder ?? [0, 1, 2, 3, 4, 5];
    for (let b = 0; b < 6; b++) {
      if ((rawAir & (1 << bitOrder[b])) !== 0) {
        airMask |= 1 << b;
      }
    }
  }

  let groundMask = 0;
  const available = Math.min(32, Math.max(0, data.byteLength - profile.sliderByteOffset));
  for (let i = 0; i < available; i++) {
    const rawVal = data.getUint8(profile.sliderByteOffset + i);
    const norm = rawVal / 255;
    const dstIdx = profile.reverseLanes
      ? (i % 2 === 0 ? 30 - i : 32 - i)
      : i;
    if (dstIdx >= 0 && dstIdx < 32) {
      outPressure[dstIdx] = norm;
      if (norm >= threshold) {
        groundMask = (groundMask | (1 << dstIdx)) >>> 0;
      }
    }
  }

  return { groundMask: groundMask >>> 0, airMask: airMask & 0x3f, pressure: outPressure };
}

/**
 * WebHID controller adapter supporting Tasoller, Yuancon, and custom HID profiles.
 */
export class WebHidControllerAdapter {
  private readonly hub: InputHub;
  private readonly slotId: string;
  private profile: HidControllerProfile;
  private device: HidDeviceLike | null = null;
  private readonly connection = new ControllerConnection(() => this.close());
  private disconnectSource: EventTarget | null = null;
  private readonly onDisconnect?: () => void;
  private readonly pressureScratch = new Float32Array(32);

  constructor(hub: InputHub, options?: WebHidControllerOptions) {
    this.hub = hub;
    this.onDisconnect = options?.onDisconnect;
    this.slotId = options?.slotId ?? 'webhid';
    this.profile = options?.profile ?? HID_CONTROLLER_PROFILES.tasoller;
    this.hub.registerAdapter(this.slotId);
  }

  setProfile(profile: HidControllerProfile): void {
    this.profile = profile;
  }

  getProfile(): HidControllerProfile {
    return this.profile;
  }

  getDevice(): HidDeviceLike | null {
    return this.device;
  }

  /** Prompts the user via `navigator.hid.requestDevice()` and attaches the chosen controller. */
  async requestAndConnect(
    filters?: Array<{ vendorId?: number; productId?: number }>,
  ): Promise<HidDeviceLike | null> {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          hid?: {
            requestDevice(opts: {
              filters: Array<{ vendorId?: number; productId?: number }>;
            }): Promise<HidDeviceLike[]>;
          };
        })
      : undefined;

    if (!nav?.hid) {
      throw new Error('WebHID API (navigator.hid) is not supported in this browser.');
    }

    const reqFilters =
      filters ??
      (this.profile.vendorId !== 0
        ? [
            {
              vendorId: this.profile.vendorId,
              ...(this.profile.productId !== undefined
                ? { productId: this.profile.productId }
                : {}),
            },
          ]
        : []);

    const devices = await nav.hid.requestDevice({ filters: reqFilters });
    if (!devices.length) return null;
    await this.attachDevice(devices[0]);
    return devices[0];
  }

  attachDevice(device: HidDeviceLike): Promise<void> {
    return this.connection.attach(signal => this.open(device, signal));
  }

  private async open(device: HidDeviceLike, signal: AbortSignal): Promise<void> {
    try {
      if (!device.opened) await device.open();
      assertConnecting(signal);
    } catch (error) {
      if (device.opened) await device.close().catch(() => {});
      throw error;
    }
    device.addEventListener('inputreport', this.onInputReport);
    this.device = device;
    this.disconnectSource = typeof navigator === 'undefined' ? null
      : (navigator as Navigator & { hid?: EventTarget }).hid ?? null;
    this.disconnectSource?.addEventListener?.('disconnect', this.onDeviceRemoved);
  }

  async sendLedReport(rgb: Uint8Array): Promise<void> {
    if (!this.device || !this.device.opened || !this.device.sendReport) return;
    const reportId = this.profile.ledReportId ?? 0x01;
    await this.device.sendReport(reportId, rgb);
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
      device.removeEventListener('inputreport', this.onInputReport);
      if (device.opened) await device.close().catch(() => {});
    }
  }

  private readonly onDeviceRemoved = (event: Event): void => {
    if ((event as Event & { device: HidDeviceLike }).device === this.device && this.device) {
      void this.disconnect().then(() => this.onDisconnect?.());
    }
  };

  dispose(): void {
    if (this.connection.dispose()) this.hub.unregisterAdapter(this.slotId);
  }

  private readonly onInputReport = (ev: HidInputReportEventLike): void => {
    if (this.profile.reportId !== undefined && ev.reportId !== this.profile.reportId) {
      return;
    }
    const parsed = parseHidControllerReport(ev.data, this.profile, this.pressureScratch);
    const ts =
      typeof ev.timeStamp === 'number' && ev.timeStamp > 0
        ? ev.timeStamp
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    this.hub.setSlotState(this.slotId, parsed.groundMask, parsed.airMask, parsed.pressure, ts);
  };
}
