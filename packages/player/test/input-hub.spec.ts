// @vitest-environment jsdom
import { AirInputProcessor, JUDGE_TIMING_PRESETS, JudgeGrade, SimulationEngine, parseC2s } from '@muniplay/core';
import { describe, expect, it, vi } from 'vitest';
import {
  BrokenithmWebSocketAdapter,
  CanvasPointerAdapter,
  HID_CONTROLLER_PROFILES,
  InputHub,
  KeyboardAdapter,
  OpenithmFrameDecoder,
  SegaSliderFrameDecoder,
  VirtualTouchDeckAdapter,
  WebHidControllerAdapter,
  WebSerialControllerAdapter,
  WebUsbControllerAdapter,
  type UsbTransferInResultLike,
  encodeBrokenithmLedPacket,
  groundMaskToLanesMask,
  mapTasollerPressureIndex,
  parseBrokenithmBinaryPacket,
  parseHidControllerReport,
  parseTasollerUsbPacket,
  rasterizeSweptLanesMask,
} from '../src/input/index.js';

function makePointerEvent(
  type: string,
  init: {
    pointerId?: number;
    clientX?: number;
    clientY?: number;
    button?: number;
    pointerType?: string;
    coalesced?: PointerEvent[];
  } = {},
): PointerEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  }) as unknown as PointerEvent;

  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'touch' });
  if (init.coalesced) {
    Object.defineProperty(ev, 'getCoalescedEvents', {
      value: () => init.coalesced,
    });
  }
  return ev;
}

describe('InputHub', () => {
  it('merges isolated adapter slots via bitwise OR and preserves other slots on clear', () => {
    const hub = new InputHub({
      perfTimeToFrame: (ts) => ts / 10,
    });

    hub.registerAdapter('kb');
    hub.registerAdapter('deck');

    const pKb = new Float32Array(32);
    pKb[0] = 0.6;
    hub.setSlotState('kb', 1 << 0, 0b000011, pKb, 100);

    const pDeck = new Float32Array(32);
    pDeck[0] = 0.9;
    pDeck[6] = 0.75; // lane 3, row 0
    hub.setSlotState('deck', (1 << 0) | (1 << 6), 0b001100, pDeck, 120);

    expect(hub.getGroundMask()).toBe(((1 << 0) | (1 << 6)) >>> 0);
    expect(hub.getLanesMask()).toBe((1 << 0) | (1 << 3));
    expect(hub.getAirMask()).toBe(0b001111);
    expect(hub.getGroundPressure()[0]).toBeCloseTo(0.9, 5);
    expect(hub.getGroundPressure()[6]).toBeCloseTo(0.75, 5);

    // Clearing 'kb' leaves 'deck' intact
    hub.clearSlot('kb', 130);
    expect(hub.getGroundMask()).toBe(((1 << 0) | (1 << 6)) >>> 0);
    expect(hub.getAirMask()).toBe(0b001100);

    // Queued timestamped events preserve translated frame numbers
    const drained = hub.drainEvents();
    expect(drained.length).toBe(3);
    expect(drained[0].frame).toBeCloseTo(10, 5);
    expect(drained[0].touch.pressMask).toBe(1 << 0);
    expect(drained[1].frame).toBeCloseTo(12, 5);
    expect(drained[1].touch.pressMask).toBe(1 << 3);
  });

  it('latches sub-frame press+release edges so fast taps are never dropped', () => {
    const hub = new InputHub();
    hub.setSlotState('kb', 1 << 10, 0, undefined, 10); // lane 5 pressed
    hub.setSlotState('kb', 0, 0, undefined, 14); // lane 5 released before frame poll

    const sampled = hub.sampleFrameInput(1);
    expect(sampled.touch.pressMask & (1 << 5)).not.toBe(0);
    expect(sampled.touch.lanesMask & (1 << 5)).not.toBe(0);

    // Next sample is clean
    const next = hub.sampleFrameInput(2);
    expect(next.touch.pressMask).toBe(0);
    expect(next.touch.lanesMask).toBe(0);
  });
});

describe('CanvasPointerAdapter', () => {
  it.each([undefined, false])('inherits the hub touch preference (%s) without changing native events', touchStroke => {
    const hub = new InputHub({ touchStroke, perfTimeToFrame: () => 4 });
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 160, 100);
    const adapter = new CanvasPointerAdapter(canvas, hub, {
      unprojectPointer: () => ({ rawLane: 4.5, lane: 4, row: 1, airZone: 0 }),
    });
    adapter.attach();
    for (const source of ['keyboard', 'controller']) {
      hub.setSlotState(source, 1, 3, undefined, 1);
      hub.setSlotState(source, 0, 0, undefined, 2);
      expect(hub.drainEvents().map(e => e.air)).toStrictEqual([{ irMask: 3 }, { irMask: 0 }]);
      expect(hub.sampleCurrentState(3).air).toStrictEqual({ irMask: 0 });
    }
    canvas.dispatchEvent(makePointerEvent('pointerdown', { clientX: 45, clientY: 80 }));
    canvas.dispatchEvent(makePointerEvent('pointermove', { clientX: 45, clientY: 45 }));
    const sample = hub.sampleFrameInput(4);
    expect(sample.air.strokeFrom !== undefined).toBe(touchStroke !== false);
    expect(sample.touch.pressMask).toBe(1 << 4);
    adapter.dispose();
  });

  it('rasterizes swept-segment lanes on rapid swipes and activates Air IR on upward drag', () => {
    const hub = new InputHub();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 160, height: 100, right: 160, bottom: 100, x: 0, y: 0, toJSON: () => {} }) as DOMRect;

    const adapter = new CanvasPointerAdapter(canvas, hub, {
      unprojectPointer: (nx, ny) => ({
        rawLane: nx * 16,
        lane: Math.min(15, Math.max(0, Math.floor(nx * 16))),
        row: ny < 0.5 ? 0 : 1,
        airZone: 0,
      }),
    });
    adapter.attach();

    // Pointer down at lane 2 (x = 25), y = 85
    canvas.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 7, clientX: 25, clientY: 85, pointerType: 'mouse' }));
    expect(hub.getLanesMask()).toBe(1 << 2);

    // Fast swipe across lanes 2 -> 8 in one coalesced move while dragging upward (y = 85 -> 55)
    const c1 = makePointerEvent('pointermove', { pointerId: 7, clientX: 55, clientY: 75 });
    const c2 = makePointerEvent('pointermove', { pointerId: 7, clientX: 85, clientY: 55 });
    canvas.dispatchEvent(
      makePointerEvent('pointermove', {
        pointerId: 7,
        pointerType: 'mouse',
        clientX: 85,
        clientY: 55,
        coalesced: [c1, c2],
      }),
    );

    // Every lane 2, 3, 4, 5, 6, 7, 8 must be lit (zero skipped lanes!)
    const lanes = hub.getLanesMask();
    for (let l = 2; l <= 8; l++) {
      expect((lanes & (1 << l)) !== 0).toBe(true);
    }
    // Upward drag (deltaNormY = 0.30 >= 0.06) must activate Air IR beams
    expect(hub.getAirMask()).toBeGreaterThan(0);

    // Pointer up clears slot
    canvas.dispatchEvent(makePointerEvent('pointerup', { pointerId: 7, clientX: 85, clientY: 55 }));
    expect(hub.getGroundMask()).toBe(0);
    expect(hub.getAirMask()).toBe(0);

    adapter.dispose();
  });

  it('rasterizeSweptLanesMask covers inclusive range cleanly', () => {
    const mask = rasterizeSweptLanesMask(10.8, 4.2, 1);
    const lanes = groundMaskToLanesMask(mask);
    expect(lanes).toBe(0b0000_0111_1111_0000); // lanes 4..10
  });
});

describe('VirtualTouchDeckAdapter', () => {
  it('supports multi-touch drag across 16x2 cells and 6-IR air strip with active attributes', () => {
    const hub = new InputHub();
    const ground = document.createElement('div');
    const air = document.createElement('div');
    ground.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 320, height: 80, right: 320, bottom: 80, x: 0, y: 0, toJSON: () => {} }) as DOMRect;
    air.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 40, height: 120, right: 40, bottom: 120, x: 0, y: 0, toJSON: () => {} }) as DOMRect;

    const cell3Lower = document.createElement('div');
    cell3Lower.dataset.lane = '3';
    cell3Lower.dataset.row = '1';
    ground.appendChild(cell3Lower);

    const beam4 = document.createElement('div');
    beam4.dataset.airBeam = '4';
    air.appendChild(beam4);

    const onVisualUpdate = vi.fn();
    const deck = new VirtualTouchDeckAdapter(ground, hub, {
      groundElement: ground,
      airElement: air,
      onVisualUpdate,
    });
    deck.attach();

    // Touch lane 1 lower (x=30, y=60) then drag to lane 4 lower (x=90, y=60)
    ground.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 1, clientX: 30, clientY: 60 }));
    ground.dispatchEvent(makePointerEvent('pointermove', { pointerId: 1, clientX: 90, clientY: 60 }));
    expect(cell3Lower.getAttribute('data-active')).toBe('true');

    // Second finger on Air strip near top (y=15 -> beam 5)
    air.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 2, clientX: 20, clientY: 15 }));
    expect(hub.getAirMask()).toBe(0b111111);
    expect(beam4.getAttribute('data-active')).toBe('true');
    expect(onVisualUpdate).toHaveBeenCalled();

    deck.dispose();
  });
});

describe('KeyboardAdapter', () => {
  it('leaves Space and Enter on focused buttons and preserves AIR on the field', () => {
    const hub = new InputHub();
    const kb = new KeyboardAdapter(hub, { target: window, bindings: { air: { Enter: 'hold-raise' } } });
    kb.attach();
    const button = document.createElement('button');
    const label = document.createElement('span');
    button.append(label);
    document.body.append(button);
    button.focus();
    const press = (code: string, target: EventTarget) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    try {
      expect(press('Space', label)).toBe(false);
      expect(press('Enter', button)).toBe(false);
      expect(hub.getAirMask()).toBe(0);
      expect(press('KeyA', button)).toBe(true);
      expect(hub.getLanesMask()).toBe(1);
      expect(press('Space', document.body)).toBe(true);
      expect(hub.getAirMask()).toBeGreaterThan(0);
    } finally {
      kb.dispose();
      button.remove();
    }
  });

  it('maps 16-lane QWERTY keys, triggers genuine AirUp/AirDown gestures, and auto-releases on blur', () => {
    const hub = new InputHub();
    const kb = new KeyboardAdapter(hub, { target: window });
    kb.attach();

    // Press KeyA (lane 0) and Comma (lane 15)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Comma' }));
    expect(hub.getLanesMask()).toBe((1 << 0) | (1 << 15));

    // Space raises Air IR beams -> feeds AirInputProcessor and triggers TAPUP!
    const airProc = new AirInputProcessor(60);
    airProc.push(hub.getAirMask()); // baseline 0

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(hub.getAirMask()).toBeGreaterThan(0);
    const raisedHeight = airProc.push(hub.getAirMask());
    expect(raisedHeight).toBeGreaterThanOrEqual(75);
    expect(raisedHeight).toBeLessThanOrEqual(205);
    expect(airProc.hasTriggeredMotion('UP', JUDGE_TIMING_PRESETS.normal.AIR.TAPUP)).toBe(true);

    // Hold Space steady for LOG=6 frames (simulating an AirHold duration), then release -> triggers TAPDOWN!
    for (let f = 0; f < 6; f++) {
      airProc.push(hub.getAirMask());
    }
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    airProc.push(hub.getAirMask());
    expect(airProc.hasTriggeredMotion('DOWN', JUDGE_TIMING_PRESETS.normal.AIR.TAPDOWN)).toBe(true);

    // ArrowUp steps Air level up; window blur releases all stuck keys & air beams
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    expect(hub.getAirMask()).toBeGreaterThan(0);

    window.dispatchEvent(new Event('blur'));
    expect(hub.getGroundMask()).toBe(0);
    expect(hub.getAirMask()).toBe(0);

    kb.dispose();
  });

  it('ignores Ctrl/Meta/Alt shortcuts and honors setEnabled(false)', () => {
    const hub = new InputHub();
    const kb = new KeyboardAdapter(hub, { target: window });
    kb.attach();

    const ctrlR = new KeyboardEvent('keydown', { code: 'KeyR', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlR);
    expect(ctrlR.defaultPrevented).toBe(false);
    expect(hub.getLanesMask()).toBe(0);

    const metaC = new KeyboardEvent('keydown', { code: 'KeyC', metaKey: true, cancelable: true });
    window.dispatchEvent(metaC);
    expect(metaC.defaultPrevented).toBe(false);
    expect(hub.getLanesMask()).toBe(0);

    kb.setEnabled(false);
    const keyA = new KeyboardEvent('keydown', { code: 'KeyA', cancelable: true });
    window.dispatchEvent(keyA);
    expect(keyA.defaultPrevented).toBe(false);
    expect(hub.getLanesMask()).toBe(0);

    kb.dispose();
  });

  it('separates live lights from future presses and releases across a reset', () => {
    const hub = new InputHub({ perfTimeToFrame: (ts) => ts });
    const points = [{ id: 1, lane: 0.5, pressed: true }];
    hub.setSlotState('p', 1, 4, undefined, 2, points);
    expect(hub.drainEvents(1)).toHaveLength(0);
    expect(hub.sampleCurrentState(1).touch.lanesMask).toBe(0);
    expect(hub.getGroundMask()).toBe(1);
    expect(hub.drainEvents(2)[0].touch.pressMask).toBe(1);
    hub.clearSlot('p', 4);
    expect(hub.drainEvents(3)).toHaveLength(0);
    expect(hub.sampleCurrentState(3).touch.pointers).toEqual(points);
    expect(hub.sampleCurrentState(3).air.irMask).toBe(4);
    expect(hub.getGroundMask()).toBe(0);
    hub.releaseAll();
    hub.setSlotState('p', 2, 8, undefined, 8);
    expect(hub.sampleCurrentState(7).air.irMask).toBe(0);
    expect(hub.sampleCurrentState(7).touch.lanesMask).toBe(0);
  });

  it('preserves future queued events in InputHub and merges airMask with bitwise OR', () => {
    let curFrame = 10.0;
    const hub = new InputHub({ perfTimeToFrame: (ts) => ts });
    hub.registerAdapter('test');

    // Queue event at frame 9.8 (lanes 0, air beams 0b001000) and future event at frame 10.2 (lanes 4)
    hub.setSlotState('test', 1 << 0, 0b001000, undefined, 9.8);
    // Lower air beam drops to 0b000001 while latched air had 0b001000 -> bitwise OR must keep both bits!
    hub.setSlotState('test', (1 << 0) | (1 << 8), 0b000001, undefined, 10.2);

    const drained = hub.drainEvents(curFrame);
    expect(drained.length).toBe(1);
    expect(drained[0].frame).toBe(9.8);
    expect(hub.getQueuedEventCount()).toBe(1);

    // sampleCurrentState must NOT wipe future events or double-fire pressMask
    const steady = hub.sampleCurrentState(curFrame);
    expect(steady.touch.pressMask).toBe(0);
    expect(steady.touch.lanesMask).toBe(1);
    expect(steady.air.irMask).toBe(0b001000);
    expect(hub.getQueuedEventCount()).toBe(1);

    // Next frame drains the future event cleanly
    const nextDrained = hub.drainEvents(10.5);
    expect(nextDrained.length).toBe(1);
    expect(nextDrained[0].frame).toBe(10.2);

    // Bitwise OR airMask check on sampleFrameInput
    hub.setSlotState('test', 0, 0b001000, undefined, 11.0);
    hub.setSlotState('test', 0, 0b000001, undefined, 11.1);
    const sampled = hub.sampleFrameInput(11.5);
    expect(sampled.air.irMask).toBe(0b001001);
  });

  it('does not recurse infinitely when BrokenithmWebSocketAdapter onStatusChange disposes adapter', () => {
    const hub = new InputHub();
    let wsAdapter: BrokenithmWebSocketAdapter | null = null;
    class FakeWebSocket {
      binaryType = 'arraybuffer';
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close(): void {
        this.readyState = 3;
        this.onclose?.();
      }
      send(): void {}
    }

    const statuses: string[] = [];
    wsAdapter = new BrokenithmWebSocketAdapter(hub, {
      url: 'ws://localhost:1606',
      reconnectMs: 0,
      WebSocketCtor: FakeWebSocket as unknown as typeof WebSocket,
      onStatusChange: (status) => {
        statuses.push(status);
        if (status === 'disconnected' && wsAdapter) {
          const ref = wsAdapter;
          wsAdapter = null;
          ref.dispose();
        }
      },
    });
    wsAdapter.connect();
    // Simulate immediate close / disconnect -> must not throw RangeError: Maximum call stack size exceeded
    expect(() => wsAdapter?.dispose()).not.toThrow();
    expect(statuses).toContain('disconnected');
  });
});

describe('Hardware Controller Protocol Parsers', () => {
  it('reverses Tasoller WebUSB pressure order using i%2===0 ? 30-i : 32-i', () => {
    expect(mapTasollerPressureIndex(0)).toBe(30);
    expect(mapTasollerPressureIndex(1)).toBe(31);
    expect(mapTasollerPressureIndex(2)).toBe(28);
    expect(mapTasollerPressureIndex(3)).toBe(29);
    expect(mapTasollerPressureIndex(30)).toBe(0);
    expect(mapTasollerPressureIndex(31)).toBe(1);

    // Bijection over 0..31
    const seen = new Set<number>();
    for (let i = 0; i < 32; i++) {
      seen.add(mapTasollerPressureIndex(i));
    }
    expect(seen.size).toBe(32);

    // Build a 36-byte Tasoller packet: airMask at offset 3 = 0b101010, raw slider[30] = 255 -> dst index 0
    const raw = new Uint8Array(36);
    raw[3] = 0b101010;
    raw[4 + 30] = 255; // maps to lane 0, row 0 (bit 0)
    raw[4 + 1] = 200; // maps to lane 15, row 1 (bit 31)

    const parsed = parseTasollerUsbPacket(new DataView(raw.buffer));
    expect(parsed.airMask).toBe(0b101010);
    expect(parsed.groundMask).toBe(((1 << 0) | (1 << 31)) >>> 0);
    expect(parsed.pressure[0]).toBeCloseTo(1.0, 5);
    expect(parsed.pressure[31]).toBeCloseTo(200 / 255, 5);
  });

  it('releases a failed USB claim, retries and clears held input on read failure', async () => {
    const hub = new InputHub();
    const onDisconnect = vi.fn();
    const adapter = new WebUsbControllerAdapter(hub, { onDisconnect });
    const raw = new Uint8Array(36);
    raw[3] = 0b000011;
    raw[34] = 255;
    let rejectRead: (error: Error) => void = () => {};
    const device = {
      vendorId: 0x1ccf,
      productId: 0x2333,
      opened: false,
      open: vi.fn(async () => { device.opened = true; }),
      close: vi.fn(async () => { device.opened = false; }),
      selectConfiguration: vi.fn(async () => {}),
      claimInterface: vi.fn(async () => {}).mockRejectedValueOnce(new Error('Device busy')),
      releaseInterface: vi.fn(async () => {}),
      transferIn: vi.fn<() => Promise<UsbTransferInResultLike>>()
        .mockResolvedValueOnce({ status: 'ok', data: new DataView(raw.buffer) })
        .mockImplementation(() => new Promise((_, reject) => { rejectRead = reject; })),
      transferOut: vi.fn(async () => {}),
    };

    await expect(adapter.attachDevice(device)).rejects.toThrow('Device busy');
    expect(adapter.getDevice()).toBeNull();
    expect(device.opened).toBe(false);
    await adapter.attachDevice(device);
    await vi.waitFor(() => expect(hub.getGroundMask()).toBe(1));
    expect(hub.getAirMask()).toBe(0b000011);
    rejectRead(new Error('Unplugged'));
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    expect(adapter.getDevice()).toBeNull();
    expect(device.opened).toBe(false);
    expect(hub.getGroundMask()).toBe(0);
    expect(hub.getAirMask()).toBe(0);
    adapter.dispose();
  });

  it.each(['hid', 'usb', 'serial'] as const)('cleans up a %s device that opens after disposal', async (kind) => {
    const hub = new InputHub();
    const adapter = kind === 'hid' ? new WebHidControllerAdapter(hub)
      : kind === 'usb' ? new WebUsbControllerAdapter(hub)
        : new WebSerialControllerAdapter(hub, { protocol: 'openithm' });
    const eventTarget = new EventTarget();
    Object.defineProperty(navigator, kind, { configurable: true, value: eventTarget });
    const addDisconnect = vi.spyOn(eventTarget, 'addEventListener');
    let finishOpen!: () => void;
    const device = {
      vendorId: 1, productId: 2, opened: false,
      open: vi.fn(() => new Promise<void>(resolve => {
        finishOpen = () => { device.opened = true; resolve(); };
      })),
      close: vi.fn(async () => { device.opened = false; }),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      selectConfiguration: vi.fn(async () => {}), claimInterface: vi.fn(async () => {}),
      transferIn: vi.fn(), transferOut: vi.fn(),
      readable: new ReadableStream<Uint8Array>(), writable: null,
    };
    try {
      const opening = adapter instanceof WebSerialControllerAdapter ? adapter.attachPort(device) : adapter.attachDevice(device);
      const rejected = expect(opening).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(device.open).toHaveBeenCalledOnce());
      adapter.dispose();
      finishOpen();
      await rejected;
      expect(device.close).toHaveBeenCalledOnce();
      expect(device.opened).toBe(false);
      expect(device.readable.locked).toBe(false);
      expect(device.addEventListener).not.toHaveBeenCalled();
      expect(addDisconnect).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, kind);
    }
  });

  it('parses Brokenithm binary packets and encodes LED frames', () => {
    const pkt = new Uint8Array(34);
    pkt[0] = 0x49; // 'I'
    pkt[1] = 0b000101;
    pkt[2 + 4] = 255; // bit 4 (lane 2, row 0)

    const parsed = parseBrokenithmBinaryPacket(pkt);
    expect(parsed).not.toBeNull();
    expect(parsed!.airMask).toBe(0b000101);
    expect(parsed!.groundMask).toBe(1 << 4);

    const rgb = new Uint8Array(48).fill(0x80);
    const ledPkt = encodeBrokenithmLedPacket(rgb);
    expect(ledPkt.length).toBe(49);
    expect(ledPkt[0]).toBe(0x4c); // 'L'

    // Verify adapter LED callback without live socket
    const hub = new InputHub();
    const onLed = vi.fn();
    const wsAdapter = new BrokenithmWebSocketAdapter(hub, {
      url: 'ws://localhost:1606',
      onLedState: onLed,
    });
    wsAdapter.sendLedColors(rgb);
    expect(onLed).toHaveBeenCalledWith({ rgb });
    wsAdapter.dispose();
  });

  it('parses WebHID controller reports for Tasoller and Yuancon profiles', () => {
    const raw = new Uint8Array(36);
    raw[3] = 0b000111;
    raw[4 + 30] = 180; // Tasoller reversed -> index 0
    const parsed = parseHidControllerReport(
      new DataView(raw.buffer),
      HID_CONTROLLER_PROFILES.tasoller,
    );
    expect(parsed.airMask).toBe(0b000111);
    expect(parsed.groundMask).toBe(1 << 0);
  });

  it('decodes SEGA Slider escaped checksummed frames and OpeNITHM serial packets', () => {
    const payload = new Uint8Array(32);
    payload[0] = 0xff; // Must be escaped on wire as 0xfd 0xfe!
    payload[5] = 0xfd; // Must be escaped on wire as 0xfd 0xfc!
    payload[10] = 128;

    const encoded = SegaSliderFrameDecoder.encodeFrame(0x01, payload);
    expect(encoded[0]).toBe(0xff);
    // Confirm 0xff/0xfd do not appear unescaped after sync byte
    for (let i = 1; i < encoded.length; i++) {
      expect(encoded[i]).not.toBe(0xff);
    }

    const decoder = new SegaSliderFrameDecoder(0.1);
    // Feed in fragmented chunks
    const f1 = decoder.push(encoded.subarray(0, 10));
    const f2 = decoder.push(encoded.subarray(10));
    expect(f1.length).toBe(0);
    expect(f2.length).toBe(1);
    expect(f2[0].groundMask).toBe(((1 << 0) | (1 << 5) | (1 << 10)) >>> 0);

    const openDecoder = new OpenithmFrameDecoder(0.1);
    const opkt = new Uint8Array(34);
    opkt[0] = 0xaa;
    opkt[1] = 0b010101;
    opkt[2 + 7] = 220;
    const oframes = openDecoder.push(opkt);
    expect(oframes.length).toBe(1);
    expect(oframes[0].airMask).toBe(0b010101);
    expect(oframes[0].groundMask).toBe(1 << 7);
  });

  it('closes a serial port on end-of-stream and accepts another connection', async () => {
    const hub = new InputHub();
    const onDisconnect = vi.fn();
    const adapter = new WebSerialControllerAdapter(hub, { protocol: 'openithm', onDisconnect });
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const port = {
      readable: new ReadableStream<Uint8Array>({ start: controller => { stream = controller; } }),
      writable: null,
      open: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    await adapter.attachPort(port);
    const packet = new Uint8Array(34);
    packet[0] = 0xaa;
    packet[1] = 1;
    packet[2] = 255;
    stream.enqueue(packet);
    await vi.waitFor(() => expect(hub.getGroundMask()).toBe(1));
    stream.close();
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    expect(port.readable.locked).toBe(false);
    expect(port.close).toHaveBeenCalledOnce();
    expect(adapter.getPort()).toBeNull();
    expect(hub.getGroundMask()).toBe(0);

    const replacement = { ...port, readable: new ReadableStream<Uint8Array>() };
    await adapter.attachPort(replacement);
    expect(adapter.getPort()).toBe(replacement);
    await adapter.disconnect();
    expect(replacement.readable.locked).toBe(false);
    expect(onDisconnect).toHaveBeenCalledOnce();
    adapter.dispose();
  });
});

describe('AIR input through the timestamped player path', () => {
  it.each(['keyboard', 'deck', 'canvas', 'controller'])('raises, sustains and accents with %s', source => {
    const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t4\nAHD\t1\t0\t4\t4\tTAP\t192\tDEF');
    const sim = new SimulationEngine(chart, { mode: 'play' });
    let frame = 100;
    const hub = new InputHub({ perfTimeToFrame: () => frame });
    const pad = document.createElement('div');
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 120 }) as DOMRect;
    const adapter = source === 'keyboard' ? new KeyboardAdapter(hub, { target: pad })
      : source === 'deck' ? new VirtualTouchDeckAdapter(pad, hub, { airElement: pad })
      : source === 'canvas' ? new CanvasPointerAdapter(pad, hub, {
          touchStroke: false, unprojectPointer: () => ({ rawLane: 4, lane: 4, row: 1, airZone: 6 }),
        }) : null;
    adapter?.attach();
    const grades: Array<[string, number]> = [];
    const sample = (input: ReturnType<InputHub['sampleCurrentState']>) => {
      for (const e of sim.step(frame, input).judgeEvents) {
        if (e.category !== 'TAP') grades.push([e.category, e.grade]);
      }
    };
    for (; frame <= 205; frame++) {
      if (frame === 120 || frame === 180) {
        const up = frame === 120;
        if (source === 'keyboard') {
          pad.dispatchEvent(new KeyboardEvent('keydown', { code: up ? 'Space' : 'ShiftLeft' }));
        } else if (source === 'controller') {
          const raw = new Uint8Array(36);
          raw[3] = up ? 2 : 8;
          const report = parseTasollerUsbPacket(new DataView(raw.buffer));
          hub.setSlotState('usb', report.groundMask, report.airMask, report.pressure);
        } else {
          pad.dispatchEvent(makePointerEvent(up ? 'pointerdown' : 'pointerup', { clientY: 5 }));
        }
      }
      for (const input of hub.drainEvents(frame)) sample(input);
      sample(hub.sampleCurrentState(frame));
    }
    adapter?.dispose();
    expect(grades).toEqual(['AIR', 'AIR_HOLD_TICK', 'AIR_HOLD_TICK', 'AIR_ACTION']
      .map(kind => [kind, JudgeGrade.JUSTICE_HEAVEN]));
  });
});

it('reports a fractional-frame press only once and never early', () => {
  const hub = new InputHub({ perfTimeToFrame: t => t });
  hub.setSlotState('keys', 1, 3, undefined, 10.25);
  expect([10, 10.5, 11].map(frame => {
    const { touch, air } = hub.sampleFrameInput(frame);
    return [touch.pressMask, air.irMask];
  })).toEqual([[0, 0], [1, 3], [0, 3]]);
});

it('detects presses per sensor before folding rows, including lane 15', () => {
  const h = new InputHub({ perfTimeToFrame: x => x });
  h.setSlotState('a', 0x40000000, 0, undefined, 1);
  h.setSlotState('b', 0x80000000, 0, undefined, 2);
  h.setSlotState('b', 0x80000000, 0, undefined, 3);
  expect(h.drainEvents(1)[0].touch.pressMask).toBe(0x8000);
  expect(h.sampleCurrentState(1).touch.groundMask).toBe(0x40000000);
  expect(h.sampleFrameInput(2).touch).toMatchObject({ groundMask: 0xc0000000, pressMask: 0x8000 });
  expect(h.sampleFrameInput(3).touch.pressMask).toBe(0);
  const e = new SimulationEngine(parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t15\t1'), { mode: 'play' });
  e.step(100, h.sampleCurrentState(100));
  h.setSlotState('b', 0, 0, undefined, 119);
  h.setSlotState('b', 0x80000000, 0, undefined, 120);
  expect(e.step(120, h.sampleFrameInput(120)).judgeEvents[0]?.grade).toBe(4);
});
