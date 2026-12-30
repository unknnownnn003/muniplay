// @vitest-environment jsdom
import { JudgeGrade, SimulationEngine, SPACE, parseC2s } from '@muniplay/core';
import { createCameraMatrices, projectWorldToScreen } from '@muniplay/renderer';
import { expect, it, vi } from 'vitest';
import { MuniPlayer } from '../src/player.js';
import {
  DEFAULT_TOUCH_AIR_OPTIONS, TOUCH_AIR_LIMITS, getTouchAirBeamY, unprojectCameraRay,
} from '../src/renderer-bridge.js';

const width = 390 * 16 / 9;
const height = 390;
const left = (844 - width) / 2;
const camera = createCameraMatrices();

function project(lane: number, y = 0, z = SPACE.Z_JUDGE) {
  const p = projectWorldToScreen(SPACE.FIELD_X_MIN + lane * SPACE.LANE_WIDTH,
    y, z, width, height, camera.viewProj);
  return [p.x + left, p.y] as const;
}

function setup(notes: string[] = [], scheme: 'classic' | 'default' = 'classic') {
  const surface = document.createElement('div');
  const canvas = document.createElement('canvas');
  const testSurface = document.createElement('div');
  surface.append(canvas);
  const button = document.createElement('button');
  surface.append(button);
  canvas.getBoundingClientRect = () => ({ left, top: 0, width, height }) as DOMRect;
  const player = new MuniPlayer(canvas, {
    touchStroke: scheme === 'classic' ? false : undefined,
    fixedFrame: true, canvasTouchSurface: surface, canvasTouchTestSurface: testSurface, enableKeyboard: false,
  });
  const hub = player.getInputHub();
  let frame = 0;
  hub.setPerfTimeToFrame(() => frame);
  const chart = parseC2s(['BPM\t0\t0\t120', ...notes].join('\n'));
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const judgements: Array<[string, JudgeGrade, string | undefined]> = [];

  function pointer(type: string, point: readonly [number, number], id = 1, pointerType = 'touch') {
    const target = point[0] >= left && point[0] <= left + width ? canvas : surface;
    const event = new MouseEvent(type, { bubbles: true, clientX: point[0], clientY: point[1] });
    Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: pointerType },
      timeStamp: { value: frame * 1000 / 60 } });
    target.dispatchEvent(event);
  }

  function step(at: number, input?: () => void) {
    frame = at;
    input?.();
    for (const sample of [...hub.drainEvents(frame), hub.sampleCurrentState(frame)]) {
      for (const hit of sim.step(sample.frame, sample).judgeEvents) {
        judgements.push([hit.category, hit.grade, hit.flickMotion]);
      }
    }
  }

  return { hub, player, pointer, step, judgements, ticks: chart.judgeTicks, canvas, testSurface, button };
}

it('maps the judge line and ground below and keeps the start lane on a vertical AIR swipe', () => {
  const { hub, player, pointer } = setup();
  pointer('pointerdown', project(5.5), 1);
  pointer('pointerdown', project(10.5, 0, SPACE.Z_JUDGE + 15), 2);
  expect(hub.getLanesMask()).toBe((1 << 5) | (1 << 10));
  expect(hub.getAirMask()).toBe(0);
  pointer('pointermove', project(10.5), 2);
  expect(hub.getAirMask()).toBe(0);
  pointer('pointerup', project(5.5), 1);
  pointer('pointermove', [project(10.5)[0], project(10.5, 30)[1]], 2);
  expect(hub.getLanesMask()).toBe(1 << 10);
  expect(hub.getAirMask()).toBe(63);
  pointer('pointercancel', project(10.5, 30), 2);
  expect(hub.getLanesMask()).toBe(0);
  expect(hub.getAirMask()).toBe(0);
  player.destroy();
});

it('defaults to Stroke for a downward AIR gesture and leaves idle samples untouched', () => {
  const { player, hub, pointer, step, judgements } = setup([
    'TAP\t1\t0\t8\t1', 'AIR\t1\t0\t8\t1\tTAP\tDEF',
  ], 'default');
  expect(player.getTouchStrokeOptions()).toBe(true);
  expect(hub.sampleCurrentState(117).air).toEqual({ irMask: 0 });
  const start = project(8.5);
  const end = [start[0], start[1] + 35] as const;
  step(119, () => pointer('pointerdown', start));
  step(120, () => pointer('pointermove', end));
  step(121, () => pointer('pointerup', end));
  expect(judgements).toContainEqual(['AIR', JudgeGrade.JUSTICE_HEAVEN, undefined]);
  expect(hub.sampleCurrentState(122).air.touchStroke).toBeUndefined();
  player.destroy();
});

it('preserves a held Classic contact when AIR bands change', () => {
  const { player, hub, pointer } = setup();
  expect(player.getTouchStrokeOptions()).toBe(false);
  pointer('pointerdown', project(5.5));
  player.setTouchAirOptions({ startPercent: 7 });
  expect(hub.drainEvents().map(event => event.touch.pressMask)).toEqual([1 << 5]);
  const held = hub.sampleCurrentState(1);
  expect(held.air.touchStroke).toBeUndefined();
  expect(held.touch.lanesMask).toBe(1 << 5);
  player.destroy();
});

it('releases only touch contacts when changing schemes and applies the new stroke distance', () => {
  const { player, hub, pointer, step } = setup();
  const start = project(8.5);
  const move = [start[0], start[1] - 20] as const;
  const recognized = vi.fn();
  player.on('touchstroke', recognized);
  hub.setSlotState('keyboard', 1, 1, undefined, 0);
  pointer('pointerdown', project(3.5), 2, 'mouse');
  pointer('pointerdown', start);
  expect(hub.getLanesMask()).toBe(1 | (1 << 3) | (1 << 8));

  player.setTouchStrokeOptions({ coverageMm: 0, cssPxPerMm: 5, minTravelMm: 6 });
  expect(hub.getLanesMask()).toBe(1 | (1 << 3));
  expect(hub.getAirMask()).toBe(1);
  expect(hub.drainEvents().some(ev => ev.touch.pressMask & (1 << 8))).toBe(true);
  step(1, () => pointer('pointermove', move));
  expect(hub.getLanesMask()).toBe(1 | (1 << 3));
  step(2, () => pointer('pointerup', move));
  step(3, () => pointer('pointerdown', start));
  step(4, () => pointer('pointermove', move));
  expect(recognized).not.toHaveBeenCalled();

  player.setTouchStrokeOptions({ coverageMm: 0, cssPxPerMm: 5, minTravelMm: 3 });
  step(5, () => pointer('pointerup', move));
  step(6, () => pointer('pointerdown', start));
  step(7, () => pointer('pointermove', move));
  expect(recognized).toHaveBeenCalledTimes(1);
  player.setTouchStrokeOptions(false);
  expect(hub.getLanesMask()).toBe(1 | (1 << 3));
  expect(hub.getAirMask()).toBe(1);
  player.destroy();
});

it('extends touch into both black bars and gives touch contacts a small lane overlap', () => {
  const { hub, player, pointer } = setup();
  const nearBoundary = project(5.9);
  pointer('pointerdown', nearBoundary, 1, 'mouse');
  expect(hub.getLanesMask()).toBe(1 << 5);
  pointer('pointerup', nearBoundary, 1, 'mouse');
  pointer('pointerdown', nearBoundary);
  expect(hub.getLanesMask()).toBe((1 << 5) | (1 << 6));
  const right = [843, nearBoundary[1]] as const;
  const leftEdge = [1, nearBoundary[1]] as const;
  pointer('pointermove', right);
  expect(hub.drainEvents().some(ev => ev.touch.lanesMask === 0xffe0)).toBe(true);
  expect(hub.getLanesMask()).toBe(1 << 15);
  pointer('pointermove', leftEdge);
  expect(hub.getLanesMask()).toBe(1);
  pointer('pointerup', leftEdge);
  pointer('pointerdown', right, 2);
  expect(hub.getLanesMask()).toBe(1 << 15);
  expect(hub.getAirMask()).toBe(0);
  player.destroy();
});

it('judges simultaneous taps, a held HOLD and a moving SLIDE through the touch hub', () => {
  const { player, pointer, step, judgements, ticks } = setup([
    'TAP\t1\t0\t1\t2', 'TAP\t1\t0\t13\t2',
    'HLD\t1\t0\t5\t2\t192', 'SLD\t2\t0\t2\t3\t192\t11\t3\tSLD',
  ]);
  for (let frame = 100; frame <= 315; frame++) {
    step(frame, () => {
      if (frame === 120) {
        pointer('pointerdown', project(1.5), 1);
        pointer('pointerdown', project(13.5), 2);
        pointer('pointerdown', project(5.5), 3);
      } else if (frame === 121) {
        pointer('pointerup', project(1.5), 1);
        pointer('pointerup', project(13.5), 2);
      } else if (frame === 181) {
        pointer('pointerup', project(5.5), 3);
      } else if (frame >= 240 && frame <= 300) {
        pointer(frame === 240 ? 'pointerdown' : 'pointermove', project(3.5 + (frame - 240) / 60 * 9));
      } else if (frame === 301) {
        pointer('pointerup', project(12.5));
      }
    });
  }
  expect(judgements).toHaveLength(ticks.length);
  expect(judgements.map(hit => hit[1])).toEqual(ticks.map(() => JudgeGrade.JUSTICE_HEAVEN));
  player.destroy();
});

it.each(['L', 'R'])('judges a fast %s FLICK between two samples', direction => {
  const { player, pointer, step, judgements } = setup(['FLK\t1\t0\t6\t4']);
  const [from, to] = direction === 'L' ? [9.5, 6.5] : [6.5, 9.5];
  step(119);
  step(120, () => pointer('pointerdown', project(from)));
  step(121, () => pointer('pointermove', project(to)));
  step(122, () => pointer('pointerup', project(to)));
  expect(judgements).toEqual([['FLICK', JudgeGrade.JUSTICE_HEAVEN, direction]]);
  player.destroy();
});

it('keeps far lane boundaries continuous and caps fingertip overlap', () => {
  const [, farY] = project(8, 0, SPACE.VISIBILITY_Z_MIN);
  const hit = (y: number) => unprojectCameraRay(0.54, y / height, undefined, true);
  expect(hit(farY).rawLane).toBeCloseTo(hit(farY + 0.001).rawLane, 3);
  expect(hit(farY).rawLane).toBeCloseTo(hit(0).rawLane, 5);
  expect(hit(0).laneRadius).toBe(0.95);
  expect(hit(project(8)[1]).laneRadius).toBeCloseTo(0.35);
});

it('judges a direct TAP on the visible lane high in the track', () => {
  const { player, pointer, step, judgements } = setup(['TAP\t1\t0\t1\t1']);
  step(119);
  step(120, () => pointer('pointerdown', project(1.5, 0, -340)));
  expect(judgements).toEqual([['TAP', JudgeGrade.JUSTICE_HEAVEN, undefined]]);
  player.destroy();
});

it.each([[2, 1, 0], [13, 14, 15]])('keeps an edge AIR swipe in lane %i through Core judgement', (lane, tap, flick) => {
  const { hub, player, pointer, step, judgements } = setup([
    `TAP\t1\t0\t${lane}\t1`, `AIR\t1\t0\t${lane}\t1\tTAP\tAIR`,
    `TAP\t1\t0\t${tap}\t1`, `FLK\t1\t0\t${flick}\t1`,
  ]);
  const base = project(lane + 0.5);
  const beam6 = getTouchAirBeamY(DEFAULT_TOUCH_AIR_OPTIONS, 6) * height - 1;
  step(119);
  step(120, () => pointer('pointerdown', base));
  for (let i = 1; i <= 3; i++) {
    step(120 + i, () => pointer('pointermove', [base[0], base[1] + (beam6 - base[1]) * i / 3]));
    expect(hub.getLanesMask()).toBe(1 << lane);
  }
  step(126, () => pointer('pointerup', [base[0], beam6]));
  for (let f = 127; f <= 150; f++) step(f);
  expect(judgements).toEqual(expect.arrayContaining([
    ['TAP', JudgeGrade.JUSTICE_HEAVEN, undefined], ['AIR', JudgeGrade.JUSTICE_HEAVEN, undefined],
    ['TAP', JudgeGrade.GUILTY, undefined], ['FLICK', JudgeGrade.GUILTY, undefined],
  ]));
  player.destroy();
});

it.each(['diagonal', 'drift'])('judges a %s SLIDE through Core', motion => {
  const { player, pointer, step, ticks, judgements } = setup(['SLD\t1\t0\t2\t3\t192\t11\t3\tSLD']);
  for (let frame = 110; frame <= 185; frame++) {
    step(frame, () => {
      if (frame < 120 || frame > 181) return;
      const progress = Math.min(1, (frame - 120) / 60);
      const drift = motion === 'diagonal' ? 42 * progress : 8 * Math.sin(progress * Math.PI);
      pointer(frame === 120 ? 'pointerdown' : frame === 181 ? 'pointerup' : 'pointermove',
        project(3.5 + progress * 9, 0, SPACE.Z_JUDGE - drift));
    });
  }
  expect(judgements.map(hit => hit[1])).toEqual(ticks.map(() => JudgeGrade.JUSTICE_HEAVEN));
  player.destroy();
});

it.each([
  ['minimum', TOUCH_AIR_LIMITS.minStartPercent, TOUCH_AIR_LIMITS.minRangePercent],
  ['default', DEFAULT_TOUCH_AIR_OPTIONS.startPercent, DEFAULT_TOUCH_AIR_OPTIONS.rangePercent],
  ['maximum', TOUCH_AIR_LIMITS.maxStartPercent, TOUCH_AIR_LIMITS.maxRangePercent],
] as const)('judges AIR up, AIR down and AIR-HOLD/ACTION at the %s setting', (_, startPercent, rangePercent) => {
  const { hub, player, pointer, step, judgements } = setup([
    'TAP\t1\t0\t4\t4', 'AHD\t1\t0\t4\t4\tTAP\t192\tDEF',
    'TAP\t2\t0\t4\t4', 'AIR\t2\t0\t4\t4\tTAP\tADW',
  ]);
  player.setTouchAirOptions({ startPercent, rangePercent });
  const base = project(5.5);
  const air = player.getTouchAirOptions();
  const point = (beam: number) => [base[0], getTouchAirBeamY(air, beam) * height - 0.05] as const;
  const belowAir = [base[0], getTouchAirBeamY(air, 1) * height + 0.05] as const;
  for (let frame = 100; frame <= 270; frame++) {
    step(frame, () => {
      if (frame === 120) {
        pointer('pointerdown', base);
        expect(hub.getAirMask()).toBe(0);
        pointer('pointermove', belowAir);
        expect(hub.getAirMask()).toBe(0);
        pointer('pointermove', point(6));
        expect(hub.getAirMask()).toBe(63);
      } else if (frame === 180) {
        pointer('pointermove', belowAir);
        expect(hub.getAirMask()).toBe(0);
      } else if (frame === 181) {
        pointer('pointerup', belowAir);
      } else if (frame === 230) {
        pointer('pointerdown', point(6));
      } else if (frame === 240) {
        pointer('pointermove', base);
        expect(hub.getAirMask()).toBe(0);
      } else if (frame === 241) {
        pointer('pointerup', base);
      }
    });
  }
  expect(judgements.filter(([kind]) => kind !== 'TAP').map(([kind, grade]) => [kind, grade])).toEqual(
    ['AIR', 'AIR_HOLD_TICK', 'AIR_HOLD_TICK', 'AIR_ACTION', 'AIR']
      .map(kind => [kind, JudgeGrade.JUSTICE_HEAVEN]),
  );
  player.destroy();
});

it('reconciles all native contacts, ignores compatibility pointers and isolates test and control touches', () => {
  vi.stubGlobal('Touch', class {});
  const { hub, player, pointer, canvas, testSurface, button } = setup();
  vi.unstubAllGlobals();

  function contact(target: HTMLElement, id: number, lane: number): Touch {
    const [clientX, clientY] = project(lane);
    return { target, identifier: id, clientX, clientY } as Touch;
  }

  function send(target: HTMLElement, type: string, touches: Touch[], changedTouches: Touch[]) {
    const ev = new TouchEvent(type, { bubbles: true, cancelable: true, touches, changedTouches });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  const contacts = Array.from({ length: 10 }, (_, id) => contact(canvas, id, id + 0.5));
  const ui = contact(button, 10, 11.5);
  expect(send(button, 'touchstart', [ui], [ui])).toBe(false);
  pointer('pointerdown', project(12.5), 40);
  expect(hub.getLanesMask()).toBe(0);
  expect(send(canvas, 'touchstart', [...contacts, ui], [contacts[0]])).toBe(true);
  expect(player.getTouchContactStats()).toEqual({ current: 10, peak: 10, interruptions: 0 });
  expect(hub.getLanesMask()).toBe(0x3ff);
  expect(send(canvas, 'touchend', [...contacts.slice(0, 9), ui], [contacts[9]])).toBe(true);
  expect(hub.getLanesMask()).toBe(0x1ff);
  pointer('pointercancel', project(9.5), 40);
  expect(player.getTouchContactStats()).toEqual({ current: 9, peak: 10, interruptions: 1 });
  expect(hub.getLanesMask()).toBe(0x1ff);
  expect(send(canvas, 'touchcancel', contacts.slice(0, 3), contacts.slice(3, 9))).toBe(true);
  expect(player.getTouchContactStats()).toEqual({ current: 3, peak: 10, interruptions: 1 });
  expect(hub.getLanesMask()).toBe(7);
  send(canvas, 'touchcancel', [], contacts.slice(0, 3));
  expect(player.getTouchContactStats()).toEqual({ current: 0, peak: 10, interruptions: 1 });
  expect(hub.getLanesMask()).toBe(0);

  for (const type of ['click', 'dblclick', 'contextmenu']) {
    const mouseEvent = () => Object.defineProperty(new MouseEvent(type, { bubbles: true, cancelable: true }),
      'pointerType', { value: 'touch' });
    expect(canvas.dispatchEvent(mouseEvent())).toBe(false);
    expect(button.dispatchEvent(mouseEvent())).toBe(true);
  }

  const testContacts = contacts.map((_, id) => contact(testSurface, id, id + 0.5));
  expect(send(testSurface, 'touchstart', testContacts, testContacts)).toBe(true);
  expect(player.getTouchContactStats().current).toBe(10);
  expect(hub.getLanesMask()).toBe(0);
  player.destroy();
});

it.each([1, 3, 4, 6])('judges every AIR swipe while another finger rests at beam %i', (rest) => {
  const { player, pointer, step, judgements } = setup([
    'TAP\t1\t0\t8\t4', 'AIR\t1\t0\t8\t4\tTAP\tDEF',
    'TAP\t1\t192\t8\t4', 'AIR\t1\t192\t8\t4\tTAP\tDEF',
    'TAP\t2\t0\t8\t4', 'AIR\t2\t0\t8\t4\tTAP\tADW',
  ]);
  const air = player.getTouchAirOptions();
  const at = (lane: number, beam: number) =>
    [project(lane)[0], beam ? getTouchAirBeamY(air, beam) * height - 0.05 : project(lane)[1]] as const;
  for (let frame = 0; frame <= 270; frame++) {
    step(frame, () => {
      if (frame === 10) pointer('pointerdown', at(2.5, 0));
      if (frame > 10 && frame <= 10 + rest) pointer('pointermove', at(2.5, frame - 10));
      for (const note of [120, 180, 240]) {
        if (frame === note) pointer('pointerdown', at(9.5, 0), 2);
        if (frame > note && frame <= note + 3) pointer('pointermove', at(9.5, frame - note), 2);
        if (frame === note + 5) pointer('pointerup', at(9.5, 3), 2);
      }
    });
  }
  expect(judgements.filter(([kind]) => kind === 'AIR')).toHaveLength(3);
  for (const [, grade] of judgements) expect(grade).toBeGreaterThanOrEqual(JudgeGrade.JUSTICE);
  player.destroy();
});

it('does not turn a resting finger, a tap or a handover into an AIR swipe', () => {
  const { player, pointer, step, judgements } = setup([
    'TAP\t1\t0\t8\t4', 'AIR\t1\t0\t8\t4\tTAP\tDEF',
  ]);
  const beam = (lane: number, n: number) =>
    [project(lane)[0], getTouchAirBeamY(player.getTouchAirOptions(), n) * height - 0.05] as const;
  for (let frame = 0; frame <= 150; frame++) {
    step(frame, () => {
      if (frame === 10) pointer('pointerdown', beam(2.5, 4));
      if (frame === 120) pointer('pointerdown', project(9.5), 2);
      if (frame === 126) pointer('pointerup', project(9.5), 2);
    });
  }
  expect(judgements.filter(([kind]) => kind === 'AIR').map(([, grade]) => grade)).toEqual([JudgeGrade.GUILTY]);
  player.destroy();
});

it('keeps an AIR-HOLD on a resting finger while another one swipes', () => {
  const { player, pointer, step, judgements } = setup([
    'TAP\t1\t0\t0\t4', 'AHD\t1\t0\t0\t4\tTAP\t384\tDEF',
    'TAP\t1\t192\t8\t4', 'AIR\t1\t192\t8\t4\tTAP\tDEF',
  ]);
  const air = player.getTouchAirOptions();
  const at = (lane: number, beam: number) =>
    [project(lane)[0], beam ? getTouchAirBeamY(air, beam) * height - 0.05 : project(lane)[1]] as const;
  for (let frame = 60; frame <= 300; frame++) {
    step(frame, () => {
      if (frame === 120) pointer('pointerdown', at(1.5, 0));
      if (frame > 120 && frame <= 124) pointer('pointermove', at(1.5, frame - 120));
      if (frame === 180) pointer('pointerdown', at(9.5, 0), 2);
      if (frame > 180 && frame <= 183) pointer('pointermove', at(9.5, frame - 180), 2);
      if (frame === 186) pointer('pointerup', at(9.5, 3), 2);
      if (frame > 239 && frame <= 243) pointer('pointermove', at(1.5, 243 - frame));
    });
  }
  expect(judgements.map(([kind]) => kind)).toContain('AIR_HOLD_TICK');
  for (const [, grade] of judgements) expect(grade).toBeGreaterThanOrEqual(JudgeGrade.JUSTICE_CRITICAL);
  player.destroy();
});
