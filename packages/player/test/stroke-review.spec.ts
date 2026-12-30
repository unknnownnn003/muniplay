import {
  deserializeReplay, JudgeGrade, MS_PER_FRAME, parseC2s, serializeReplay, SimulationEngine,
  TouchStrokeFlags, verifySerializedReplay, type JudgeEvent, type SeEvent,
} from '@muniplay/core';
import { expect, it } from 'vitest';
import { CanvasPointerAdapter, InputHub, KeyboardAdapter } from '../src/input/index.js';
import { DEFAULT_TOUCH_AIR_OPTIONS, TOUCH_JUDGE_Y, getTouchAirBeamY, unprojectCameraRay } from '../src/renderer-bridge.js';

const width = 147, height = 68, scale = 5.74, aspect = 16 / 9;
const opticalWidth = height * aspect;
const left = (width - opticalWidth) / 2;
const y = TOUCH_JUDGE_Y * height;
const leftLane = unprojectCameraRay(0, TOUCH_JUDGE_Y, aspect, true).rawLane;
const x = (lane: number) => left + (lane - leftLane) * opticalWidth / (16 - 2 * leftLane);
const tap = (pos = 0, lane = 8) => 'TAP\t1\t' + pos + '\t' + lane + '\t1';
const air = 'AIR\t1\t0\t8\t1\tTAP\tDEF';
const airHold = 'AHD\t1\t0\t8\t1\tTAP\t384\tDEF';
type Point = [number, number, number?];

function rig(notes: string[], pointer = false) {
  const chart = parseC2s(['BPM\t0\t0\t120', ...notes].join('\n'), { difficulty: 3 });
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const hub = new InputHub({ perfTimeToFrame: time => time / MS_PER_FRAME });
  const listeners = new Map<string, EventListener>();
  const target = {
    style: {}, getRootNode: () => ({}),
    ownerDocument: { defaultView: pointer ? null : { Touch: class {} } },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: width * scale, height: height * scale }),
    addEventListener: (name: string, listener: EventListener) => listeners.set(name, listener),
  };
  const opticalX = (nx: number) => (nx * width - left) / opticalWidth;
  const adapter = new CanvasPointerAdapter(target as unknown as HTMLElement, hub, {
    touchStroke: { cssPxPerMm: scale },
    unprojectPointer: (nx, ny) => unprojectCameraRay(opticalX(nx), ny, aspect),
    unprojectTouch: (nx, ny) => unprojectCameraRay(opticalX(nx), ny, aspect, true),
    unprojectTouchFixed: nx => unprojectCameraRay(opticalX(nx), TOUCH_JUDGE_Y, aspect, true),
  });
  adapter.attach();
  const active = new Map<number, object>();
  const hits: JudgeEvent[] = [], sounds: SeEvent[] = [];
  function fire(type: 'down' | 'move' | 'up', timeStamp: number, points: Point[]) {
    const event = { target, timeStamp, cancelable: true, preventDefault() {} };
    const touches = points.map(([px, py, id = 1]) => ({ target, clientX: px * scale, clientY: py * scale, identifier: id }));
    if (pointer) {
      for (const touch of touches) listeners.get('pointer' + type)!({
        ...event, type: 'pointer' + type, ...touch, pointerType: 'touch', pointerId: touch.identifier,
      } as unknown as Event);
    } else {
      for (const touch of touches) {
        if (type === 'up') active.delete(touch.identifier);
        else active.set(touch.identifier, touch);
      }
      const name = type === 'down' ? 'touchstart' : type === 'up' ? 'touchend' : 'touchmove';
      listeners.get(name)!({ ...event, type: name, touches: [...active.values()], changedTouches: touches } as unknown as Event);
    }
  }
  function step(ms: number, collapsed = false) {
    const frame = ms / MS_PER_FRAME;
    const samples = collapsed ? [hub.sampleFrameInput(frame)] : [...hub.drainEvents(frame), hub.sampleCurrentState(frame)];
    for (const event of samples) {
      const result = sim.step(event.frame, event);
      hits.push(...result.judgeEvents.map(judge => ({ ...judge })));
      sounds.push(...result.seEvents.map(sound => ({ ...sound })));
    }
  }
  return { chart, sim, hub, adapter, hits, sounds, fire, step };
}

const touchRates = [false, true].flatMap(pointer => [30, 60, 90, 120].map(hz => ({ pointer, hz })));

function pollRun(r: ReturnType<typeof rig>, hz: number) {
  const frameMs = 1000 / hz;
  for (let f = 0; f * frameMs <= r.chart.finalMsec + 500; f++) r.step(f * frameMs);
  expect(verifySerializedReplay(r.chart, serializeReplay(r.sim.exportReplay())).valid).toBe(true);
}

function swipe(r: ReturnType<typeof rig>, time: number, lane: number, delay = 50) {
  r.fire('down', time, [[x(lane + 0.5), y]]);
  r.fire('move', time + delay, [[x(lane + 0.5), y - 5]]);
  r.fire('up', time + 60, [[x(lane + 0.5), y - 5]]);
}

function keyboard(hub: InputHub) {
  const target = new EventTarget();
  new KeyboardAdapter(hub, { target }).attach();
  return (code: string, ms: number, down = true) => {
    const event = new Event(down ? 'keydown' : 'keyup');
    Object.defineProperties(event, { code: { value: code }, timeStamp: { value: ms } });
    target.dispatchEvent(event);
  };
}

it('does not lend a blocked HOLD sensor through an unrelated touch', () => {
  function run(touch: boolean) {
    const r = rig(['HLD\t1\t0\t4\t4\t192']);
    const key = keyboard(r.hub);
    key('KeyD', 0);
    if (touch) r.fire('down', 500, [[x(14.5), y]]);
    key('KeyV', 2000);
    key('KeyV', 2010, false);
    for (let f = 0; f <= 200; f++) r.step(f * MS_PER_FRAME);
    expect(r.hits[0]).toMatchObject({ category: 'HOLD_HEAD', grade: JudgeGrade.JUSTICE_HEAVEN });
    expect(verifySerializedReplay(r.chart, serializeReplay(r.sim.exportReplay())).valid).toBe(true);
    return r.hits.filter(hit => hit.category === 'HOLD_TICK').map(hit => hit.grade);
  }
  expect(run(false)).toEqual(Array(4).fill(JudgeGrade.GUILTY));
  expect(run(true)).toEqual(Array(4).fill(JudgeGrade.GUILTY));
});

it('keeps a widened HOLD tied to the finger that landed, including after slot reuse', () => {
  const r = rig(['HLD\t1\t0\t9\t1\t192']);
  r.fire('down', 2000, [[x(8.5), y, 1]]);
  r.fire('down', 2100, [[x(8.5), y, 2]]);
  r.fire('up', 2300, [[x(8.5), y, 1]]);
  r.fire('down', 2350, [[x(8.5), y, 3]]);
  for (let f = 0; f <= 200; f++) r.step(f * MS_PER_FRAME);
  const replay = r.sim.exportReplay();
  expect(r.hits.map(hit => hit.grade)).toEqual([
    JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.GUILTY, JudgeGrade.GUILTY, JudgeGrade.GUILTY,
  ]);
  expect(replay.strokeKeeps?.map(change => change.rows)).toEqual([expect.any(Number), 0]);
  expect(verifySerializedReplay(r.chart, serializeReplay(replay)).valid).toBe(true);
  expect(() => deserializeReplay(JSON.stringify({
    ...replay, strokeKeeps: [{ sample: replay.inputs.length, noteId: 0, rows: 0 }],
  }))).toThrow('Invalid stroke replay contacts');
});

it.each(touchRates)('restores the same finger’s width after crossing an edge (pointer $pointer, $hz Hz)', ({ pointer, hz }) => {
  for (const lane of [0, 15]) {
    const pos = (distance: number) => x(lane === 0 ? distance : 16 - distance);
    for (const note of [`HLD\t1\t0\t${lane}\t1\t192`, `SLD\t1\t0\t${lane}\t1\t192\t${lane}\t1\tSLD`]) {
      for (const edge of [0.05, -0.05]) {
        const r = rig([note], pointer);
        r.fire('down', 2000, [[pos(0.6), y]]);
        r.fire('move', 2100, [[pos(edge), y]]);
        r.fire('move', 2220, [[pos(1.45), y]]);
        pollRun(r, hz);
        expect(r.hits.map(hit => hit.grade), [note, edge].join(' ')).toEqual(Array(5).fill(JudgeGrade.JUSTICE_HEAVEN));
      }
    }
  }
});

it('clears the widened rows while the finger stays outside the field', () => {
  const r = rig(['HLD\t1\t0\t1\t1\t192']);
  r.fire('down', 2000, [[x(0.6), y]]);
  r.fire('move', 2300, [[x(-0.05), y]]);
  pollRun(r, 60);
  expect(r.hits.map(hit => hit.grade)).toEqual([
    JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.GUILTY, JudgeGrade.GUILTY, JudgeGrade.GUILTY,
  ]);
});

it('leaves a pending keyboard AIR open for a better motion with a resting finger', () => {
  function run(touch: boolean) {
    const r = rig([tap(), air]);
    const key = keyboard(r.hub);
    key('KeyA', 0);
    if (touch) r.fire('down', 500, [[x(1.5), y]]);
    key('Space', 108 * MS_PER_FRAME);
    key('Space', 111 * MS_PER_FRAME, false);
    key('Space', 121 * MS_PER_FRAME);
    for (let f = 0; f <= 150; f++) r.step(f * MS_PER_FRAME);
    return r.hits.filter(hit => hit.category === 'AIR');
  }
  const native = run(false);
  expect(native).toEqual([expect.objectContaining({ frame: 121, grade: JudgeGrade.JUSTICE_HEAVEN })]);
  expect(run(true)).toEqual(native);
});

it.each(touchRates)('waits for the next AIR stroke from sixteenths to eighths (pointer $pointer, $hz Hz)', ({ pointer, hz }) => {
  for (const gap of [24, 32, 36, 48]) {
    const second = 2000 + gap * 2000 / 384;
    for (const lane of [8, 3]) {
      for (const hold of ['none', 'first', 'second']) {
        const firstHead = hold === 'first' ? 'AHD\t1\t0\t8\t1\tTAP\t192\tDEF' : air;
        const secondHead = hold === 'second' ? `AHD\t1\t${gap}\t${lane}\t1\tTAP\t192\tDEF`
          : `AIR\t1\t${gap}\t${lane}\t1\tTAP\tDEF`;
        const r = rig([tap(), firstHead, tap(gap, lane), secondHead], pointer);
        swipe(r, 2000, 8);
        swipe(r, second, lane);
        if (hold === 'first') swipe(r, 3000, 8);
        if (hold === 'second') swipe(r, second + 1000, lane);
        pollRun(r, hz);
        expect(r.hits.map(hit => hit.grade), [gap, lane, hold].join(' '))
          .toEqual(Array(hold === 'none' ? 4 : 7).fill(JudgeGrade.JUSTICE_HEAVEN));
        expect(r.hits.filter(hit => hit.category === 'AIR').map(hit => hit.frame))
          .toEqual([2050 / MS_PER_FRAME, (second + 50) / MS_PER_FRAME]);
      }
    }
  }
});

it.each([
  [50, 137, JudgeGrade.JUSTICE],
  [20, 142, JudgeGrade.ATTACK],
])('settles a saved FAST AIR only when the window loses priority (first swipe at +%i ms)', (delay, frame, grade) => {
  const r = rig([tap(), air, tap(24), 'AIR\t1\t24\t8\t1\tTAP\tDEF']);
  swipe(r, 2000, 8, delay);
  r.fire('down', 2125, [[x(8.5), y]]);
  r.fire('up', 2185, [[x(8.5), y]]);
  pollRun(r, 60);
  const hits = r.hits.filter(hit => hit.category === 'AIR');
  expect(hits[1]).toMatchObject({ frame, timingSide: 'FAST', grade });
});

it.each([false, true])('assigns simultaneous contacts from one snapshot independent of order (pointer %s)', pointer => {
  const a: Point = [x(4.5), y - 30, 2], b: Point = [x(1.5), y, 3];
  function run(order: Point[]) {
    const r = rig([tap(0, 4), tap(0, 1)], pointer);
    r.step(1900);
    r.fire('down', 2000, order);
    expect(r.hub.getQueuedEventCount()).toBe(1);
    r.step(2000);
    r.step(2300);
    expect(r.sim.getSnapshot().score).toBe(1_010_000);
    return r.hits;
  }
  expect(run([a,b])).toEqual(run([b,a]));
});

it('retains an existing finger’s sweep in a touchstart that also places a new finger', () => {
  const r = rig([tap(0, 6)]);
  r.fire('down', 1900, [[x(5.5), y, 1]]);
  r.step(1900);
  r.fire('down', 2000, [[x(8.5), y, 1], [x(12.5), y, 2]]);
  r.step(2000);
  expect(r.hits).toEqual([expect.objectContaining({ lane: 6, grade: JudgeGrade.JUSTICE_HEAVEN })]);
});

it('restores the resting projection on the poll after a collapsed sweep', () => {
  function run(collapsed: boolean) {
    const r = rig(['HLD\t1\t0\t4\t1\t192']);
    for (let f = 0; f <= 200; f++) {
      if (f === 120) r.fire('down', 2000, [[x(4.5), y]]);
      if (f === 123) r.fire('move', 2050, [[x(10.5), y]]);
      r.step(f * MS_PER_FRAME, collapsed);
    }
    const replay = r.sim.exportReplay();
    expect(verifySerializedReplay(r.chart, serializeReplay(replay)).valid).toBe(true);
    return { ticks: r.hits.filter(hit => hit.category === 'HOLD_TICK'), replay };
  }
  const direct = run(false);
  const single = run(true);
  expect(direct.ticks.map(hit => hit.grade)).toEqual(Array(4).fill(JudgeGrade.GUILTY));
  expect(single.ticks).toEqual(direct.ticks);
  expect(single.replay.inputs.find(input => input.frame === 124)?.touch.lanesMask).toBe(1 << 10);
});

it('snaps to the physically closest eligible head before considering timing', () => {
  const r = rig([tap(4, 7), tap(0, 9)]);
  r.step(1900);
  r.fire('down', 2000, [[x(8.4), y]]);
  r.step(2000);
  r.step(2300);
  expect(r.hits).toEqual([
    expect.objectContaining({ lane: 7, grade: JudgeGrade.JUSTICE_CRITICAL }),
    expect.objectContaining({ lane: 9, grade: JudgeGrade.GUILTY }),
  ]);
});

it.each([false, true])('keeps captured AIR timing and long AIR sustain across pause (long %s)', long => {
  function run(pause: boolean) {
    const r = rig([tap(), long ? airHold : air]);
    r.step(1900);
    r.fire('down', 1940, [[x(8.5), y]]);
    r.fire('move', 1980, [[x(8.5), y - 4]]);
    r.step(1980);
    if (long) {
      r.fire('up', 2020, [[x(8.5), y - 4]]);
      r.step(2500);
    }
    if (pause) { r.adapter.clearTouches(); r.hub.releaseAll(); }
    for (let t = long ? 2500 : 2000; t <= 4520; t += 20) r.step(t);
    expect(r.hits).toContainEqual(expect.objectContaining({ category: 'AIR', grade: JudgeGrade.JUSTICE_HEAVEN }));
    if (long) expect(r.hits.filter(j => j.category === 'AIR_HOLD_TICK'))
      .toEqual(Array.from({ length: 6 }, () => expect.objectContaining({ grade: JudgeGrade.JUSTICE_HEAVEN })));
    return r.hits;
  }
  expect(run(true)).toEqual(run(false));
});

it('round-trips supplemental presses, keep masks and stroke intervals through the public replay interface', () => {
  const r = rig([tap(), tap(0,9), airHold]);
  r.step(1900);
  r.fire('down', 1968, [[x(8.5), y]]);
  r.fire('move', 1996, [[x(8.5), y - 4]]);
  r.fire('up', 2005, [[x(8.5), y - 4]]);
  for (let t = 1970; t <= 4500; t += 10) r.step(t);
  const recording = r.sim.exportReplay();
  expect(recording.strokeCoverage?.length).toBeGreaterThan(0);
  expect(recording.inputs.some(ev => ev.touch.keepGroundMask !== undefined)).toBe(true);
  expect(recording.inputs.some(ev => ev.air.strokeFrom !== undefined)).toBe(true);
  const json = serializeReplay(recording);
  expect(verifySerializedReplay(r.chart, json).valid).toBe(true);
  const replay = new SimulationEngine(r.chart, { mode: 'replay', replay: deserializeReplay(json) });
  const hits: JudgeEvent[] = [], sounds: SeEvent[] = [];
  for (const input of recording.inputs) {
    const out = replay.step(input.frame);
    hits.push(...out.judgeEvents.map(j => ({ ...j })));
    sounds.push(...out.seEvents.map(s => ({ ...s })));
  }
  expect(hits).toEqual(r.hits);
  expect(sounds).toEqual(r.sounds);
  expect(() => deserializeReplay(JSON.stringify({
    ...recording, strokeCoverage: [{ sample: recording.inputs.length, tick: 0 }],
  }))).toThrow('Invalid stroke replay coverage');
  expect(() => deserializeReplay(JSON.stringify({
    ...recording, strokeCoverage: undefined,
    inputs: [{ ...recording.inputs[0], air: { strokeFrom: 1, strokeUntil: 0 } }],
  }))).toThrow('Invalid stroke replay interval');
  const oldChart = parseC2s(['BPM\t0\t0\t120', tap()].join('\n'), { difficulty: 3 });
  const old = new SimulationEngine(oldChart, { mode: 'play' });
  for (let frame = 90; frame <= 150; frame++) {
    const press = frame === 120 ? 1 << 8 : 0;
    old.step(frame, { frame, touch: { lanesMask: press, pressMask: press }, air: {} });
  }
  const oldJson = serializeReplay(old.exportReplay());
  expect(deserializeReplay(oldJson).strokeCoverage).toBeUndefined();
  expect(verifySerializedReplay(oldChart, oldJson).valid).toBe(true);
});

it('locks finishFrame to the first finished grid sample across a skipped poll', () => {
  const r = rig([tap()]);
  r.fire('down', 1200, [[x(1.5), y]]);
  r.step(124 * MS_PER_FRAME);
  expect(r.sim.getSnapshot().finished).toBe(false);
  r.step(128 * MS_PER_FRAME);
  const replay = new SimulationEngine(r.chart, { mode: 'replay', replay: r.sim.exportReplay() });
  expect(replay.step(128).snapshot.finishFrame).toBe(125);
  expect(r.sim.getSnapshot()).toMatchObject({ curFrame: 128, finishFrame: 125 });
});

it('retains a stationary touch on a Mine after seek without replaying a press', () => {
  const r = rig(['MNE\t1\t0\t8\t1']);
  r.fire('down', 1200, [[x(8.5), y]]);
  r.step(1500);
  r.sim.seek(110);
  r.sim.seedHeldLanes(r.hub.getLanesMask(), r.hub.getGroundMask());
  for (let f = 110; f <= 140; f++) r.step(f * MS_PER_FRAME);
  expect(r.hits).toEqual([expect.objectContaining({ category: 'MINE', grade: JudgeGrade.GUILTY })]);
  const replay = r.sim.exportReplay();
  expect(replay.inputs.length).toBeGreaterThan(0);
  for (const input of replay.inputs) {
    expect(input.touch).toMatchObject({ groundMask: r.hub.getGroundMask(), lanesMask: 1 << 8, pressMask: 0 });
  }
  expect(verifySerializedReplay(r.chart, serializeReplay(replay)).valid).toBe(true);
});

it('does not promote an old touch to a new press after seek', () => {
  const r = rig([tap()]);
  r.fire('down', 1900, [[x(8.79), y]]);
  r.step(1900);
  r.sim.seek(1990 / MS_PER_FRAME);
  r.sim.seedHeldLanes(r.hub.getLanesMask(), r.hub.getGroundMask());
  r.fire('move', 2000, [[x(8.79) - 2.5, y]]);
  r.step(2000);
  expect(r.hits).toHaveLength(0);
  r.fire('up', 2005, [[x(8.79) - 2.5, y]]);
  r.fire('down', 2009, [[x(8.5), y]]);
  r.step(2015);
  expect(r.hits).toEqual([expect.objectContaining({ grade: JudgeGrade.JUSTICE_HEAVEN })]);
});

it('recognizes a thumb arc and returns a dominant lateral leg to FLICK', () => {
  const arc = rig([tap(), air]);
  const centre = x(8.5);
  arc.fire('down', 1960, [[centre, y]]);
  arc.fire('move', 1980, [[centre + 2, y - 1.5]]);
  arc.fire('move', 2000, [[centre + 4, y - 3.5]]);
  arc.step(2000);
  expect(arc.hits).toContainEqual(expect.objectContaining({ category: 'AIR', grade: JudgeGrade.JUSTICE_HEAVEN }));
  const flick = rig(['FLK\t1\t0\t8\t2\tR']);
  flick.fire('down', 2000, [[centre, y]]);
  flick.fire('move', 2008, [[centre, y - 3.2]]);
  flick.fire('move', 2028, [[centre + 9, y - 3.2]]);
  flick.step(2030);
  expect(flick.hits).toContainEqual(expect.objectContaining({ category: 'FLICK', grade: JudgeGrade.JUSTICE_HEAVEN }));
  const lateral = rig([tap(), air]);
  lateral.fire('down', 1960, [[centre, y]]);
  lateral.fire('move', 1980, [[centre + 4.5, y - 1.5]]);
  lateral.fire('move', 2000, [[centre + 9, y - 3.5]]);
  lateral.step(2380);
  expect(lateral.hits).toContainEqual(expect.objectContaining({ category: 'AIR', grade: JudgeGrade.GUILTY }));
});

it('reserves dense recording batches before entering step', () => {
  const r = rig([tap()]);
  const storage = r.sim as unknown as { recordedInputs: number[]; recordedLength: number };
  const initialLength = storage.recordedInputs.length;
  r.fire('down', 0, [[x(8.5), y]]);
  for (let i = 1; i < 151; i++) {
    const time = i * 1000 / 60;
    r.fire('move', time + 0.1, [[x(8.5) + (i % 2) * 5, y]]);
    r.step(time + 0.2);
  }
  expect(storage.recordedInputs.length).toBe(initialLength);
  r.sim.reserveInputSamples(initialLength);
  const grown = storage.recordedInputs.length;
  expect(grown).toBeGreaterThan(initialLength);
  for (let i = 1; i <= initialLength; i++) {
    r.sim.step(155 + i * 0.001, { frame: 155 + i * 0.001, touch: { pressMask: 0, lanesMask: 0 }, air: {} });
  }
  expect(storage.recordedLength).toBeLessThanOrEqual(grown);
  expect(storage.recordedInputs.length).toBe(grown);
});

it('restores the fixed touch clock as soon as native contacts are released', () => {
  function run(withKey: boolean) {
    const r = rig([tap(), air]);
    expect(r.hub.sampleCurrentState(100).air.touchStroke).toBeUndefined();
    r.fire('down', 1780, [[x(2.5), y, 2]]);
    r.step(1790);
    if (withKey) {
      r.hub.setSlotState('keyboard', 1, 0, undefined, 1800);
      r.step(1800);
      expect((r.hub.sampleCurrentState(108).air.touchStroke ?? 0) & TouchStrokeFlags.Clock).toBe(0);
      r.hub.setSlotState('keyboard', 0, 0, undefined, 1810);
      r.step(1830);
      expect((r.hub.sampleCurrentState(110).air.touchStroke ?? 0) & TouchStrokeFlags.Clock).toBeTruthy();
    }
    r.fire('up', 1840, [[x(2.5), y, 2]]);
    r.step(1850);
    expect(r.hub.sampleCurrentState(112).air.touchStroke).toBeUndefined();
    r.fire('down', 1940, [[x(8.5), y]]);
    r.fire('move', 1980, [[x(8.5), y - 4]]);
    r.fire('up', 1990, [[x(8.5), y - 4]]);
    for (let t = 1950; t < 2400; t += 30) r.step(t);
    return r.hits;
  }
  expect(run(true)).toEqual(run(false));
});

it('switches schemes during a run and preserves AIR hold scoring and replay', () => {
  const r = rig([tap(), airHold, 'TAP\t2\t0\t8\t1']);
  r.step(1900);
  r.fire('down', 1988, [[x(8.5), y]]);
  r.fire('move', 1996, [[x(8.5), y - 4]]);
  r.step(2010);

  r.adapter.setTouchStrokeOptions(false, 2030);
  expect(r.hub.getLanesMask()).toBe(0);
  expect((r.hub.sampleCurrentState(2020 / MS_PER_FRAME).air.touchStroke ?? 0) & TouchStrokeFlags.Clock).toBeTruthy();
  r.fire('move', 2040, [[x(8.5), y - 50]]);
  expect(r.hub.getAirMask()).toBe(0);
  r.step(2050);
  expect(r.hub.sampleCurrentState(2050 / MS_PER_FRAME).air.touchStroke).toBeUndefined();
  r.fire('up', 2060, [[x(8.5), y - 50]]);
  for (let t = 2080; t < 4000; t += 20) r.step(t);
  r.fire('down', 4000, [[x(8.5), y]]);
  r.fire('move', 4000, [[x(8.5), getTouchAirBeamY(DEFAULT_TOUCH_AIR_OPTIONS, 6) * height - 1]]);
  r.step(4000);
  r.fire('up', 4010, [[x(8.5), y]]);
  for (let t = 4020; t <= 4500; t += 20) r.step(t);

  expect(r.hits.map(hit => hit.grade)).toEqual(r.chart.judgeTicks.map(() => JudgeGrade.JUSTICE_HEAVEN));
  expect(r.sim.getSnapshot()).toMatchObject({ finished: true, score: 1_010_000 });
  expect(verifySerializedReplay(r.chart, serializeReplay(r.sim.exportReplay())).valid).toBe(true);
});
