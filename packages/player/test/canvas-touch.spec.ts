// @vitest-environment jsdom
import { JudgeGrade, SimulationEngine, SPACE, parseC2s } from '@muniplay/core';
import { createCameraMatrices, projectWorldToScreen } from '@muniplay/renderer';
import { expect, it } from 'vitest';
import { MuniPlayer } from '../src/player.js';

const width = 390 * 16 / 9;
const height = 390;
const left = (844 - width) / 2;
const camera = createCameraMatrices();

function project(lane: number, y = 0, z = SPACE.Z_JUDGE) {
  const p = projectWorldToScreen(SPACE.FIELD_X_MIN + lane * SPACE.LANE_WIDTH,
    y, z, width, height, camera.viewProj);
  return [p.x + left, p.y] as const;
}

function setup(notes: string[] = []) {
  const surface = document.createElement('div');
  const canvas = document.createElement('canvas');
  surface.append(canvas);
  canvas.getBoundingClientRect = () => ({ left, top: 0, width, height }) as DOMRect;
  const player = new MuniPlayer(canvas, { fixedFrame: true, canvasTouchSurface: surface, enableKeyboard: false });
  const hub = player.getInputHub();
  let frame = 0;
  hub.setPerfTimeToFrame(() => frame);
  const chart = parseC2s(['BPM\t0\t0\t120', ...notes].join('\n'));
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const judgements: Array<[string, JudgeGrade, string | undefined]> = [];

  function pointer(type: string, point: readonly [number, number], id = 1, pointerType = 'touch') {
    const target = point[0] >= left && point[0] <= left + width ? canvas : surface;
    const event = new MouseEvent(type, { bubbles: true, clientX: point[0], clientY: point[1] });
    Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: pointerType } });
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

  return { hub, player, pointer, step, judgements, ticks: chart.judgeTicks };
}

it('maps the projected judge line, ground below and height above to optical lanes on touch', () => {
  const { hub, player, pointer } = setup();
  pointer('pointerdown', project(5.5), 1);
  pointer('pointerdown', project(10.5, 0, SPACE.Z_JUDGE + 15), 2);
  expect(hub.getLanesMask()).toBe((1 << 5) | (1 << 10));
  expect(hub.getAirMask()).toBe(0);
  pointer('pointermove', project(10.5), 2);
  expect(hub.getAirMask()).toBe(0);
  pointer('pointerup', project(5.5), 1);
  pointer('pointermove', project(10.5, 30), 2);
  expect(hub.getLanesMask()).toBe(1 << 10);
  expect(hub.getAirMask()).toBe(63);
  pointer('pointercancel', project(10.5, 30), 2);
  expect(hub.getLanesMask()).toBe(0);
  expect(hub.getAirMask()).toBe(0);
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

it('judges an upward swipe, sustained AIR-HOLD and AIR-ACTION on release', () => {
  const { player, pointer, step, judgements } = setup([
    'TAP\t1\t0\t4\t4', 'AHD\t1\t0\t4\t4\tTAP\t192\tDEF',
  ]);
  for (let frame = 100; frame <= 205; frame++) {
    step(frame, () => {
      if (frame === 120) {
        pointer('pointerdown', project(5.5));
        pointer('pointermove', project(5.5, 12));
      }
      if (frame === 180) pointer('pointerup', project(5.5, 12));
    });
  }
  expect(judgements.map(([kind, grade]) => [kind, grade])).toEqual(
    ['TAP', 'AIR', 'AIR_HOLD_TICK', 'AIR_HOLD_TICK', 'AIR_ACTION']
      .map(kind => [kind, JudgeGrade.JUSTICE_HEAVEN]),
  );
  player.destroy();
});
