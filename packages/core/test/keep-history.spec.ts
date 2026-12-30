import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';

function body(notes: string) {
  const chart = parseC2s('BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\n' + notes);
  const e = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
  return (frame: number, lanesMask: number, height = 65) => e.step(frame,
    { frame, touch: { lanesMask, pressMask: 0 }, air: { height } }).judgeEvents.find(x => x.category.endsWith('_TICK'));
}

it.each([[3, 4], [3.5, 2], [6, 2], [6.5, 1], [9, 1], [9.5, 0]])(
  'retains a %f frame gap across re-press until the next ground tick', (gap, grade) => {
    const s = body('HLD\t1\t0\t4\t4\t144');
    s(120, 16);
    s(120 + gap, 0);
    expect(s(134.5, 16)).toBeUndefined();
    expect(s(135, 16)?.grade).toBe(grade);
    expect(s(150, 16)?.grade).toBe(4);
  });

it('carries an open gap into the next interval and keeps Hold bounds narrow', () => {
  const s = body('HLD\t1\t0\t4\t1\t192');
  s(120, 16);
  s(128, 16);
  expect(s(135, 8)?.grade).toBe(1);
  expect(s(150, 16)?.grade).toBe(1);
  expect(s(165, 16)?.grade).toBe(4);
});

it('arms on an empty band and retains an Air gap after re-entry', () => {
  const s = body('TAP\t1\t0\t4\t4\nAHD\t1\t0\t4\t4\tTAP\t192\tDEF');
  s(115, 0);
  s(120, 16, 100);
  s(134.5, 0, 100);
  s(147.5, 0, 65);
  s(148, 0, 100);
  expect(s(149, 0, 100)).toBeUndefined();
  expect(s(149.5, 0, 100)?.grade).toBe(2);
  expect(s(164.5, 0, 100)?.grade).toBe(4);
});

it('clears the Air peak on the hidden first tick without emitting a grade', () => {
  const s = body('TAP\t1\t0\t4\t4\nAHD\t1\t0\t4\t4\tTAP\t192\tDEF');
  s(115, 0);
  s(120, 16, 100);
  s(133, 0, 65);
  expect(s(134.5, 0, 100)).toBeUndefined();
  expect(s(149.5, 0, 100)?.grade).toBe(4);
});

it('samples AirSlide keep separately from its terminal Action and uses height, not a lane press', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\nCHR\t1\t0\t6\t4\tUP\nASD\t1\t0\t6\t4\tCHR\t5.0\t192\t8\t4\t6.0\tDEF');
  const e = new SimulationEngine(chart, { mode: 'play' });
  const hits: number[] = [];
  for (let frame = 110; frame <= 196; frame += 0.5) {
    const height = frame < 120 ? 65 : 100;
    const r = e.step(frame, { frame, touch: { lanesMask: 0, pressMask: 0 }, air: { height } });
    for (const ev of r.judgeEvents) {
      if (ev.category === 'AIR_SLIDE_TICK') hits.push(ev.frame, ev.grade);
      if (ev.category === 'AIR_ACTION') hits.push(ev.frame, ev.grade);
    }
  }
  expect(hits).toEqual([149.5, 4, 164.5, 4, 196, 0]);
});

it.each([
  ['AHD\t1\t0\t4\t4\tTAP\t144\tDEF', 'AIR_HOLD_TICK'],
  ['ASD\t1\t0\t4\t4\tTAP\t5.0\t144\t4\t4\t6.0\tDEF', 'AIR_SLIDE_TICK'],
])('does not count a pre-centre-only air contact in %s (0xc46418..0xc46491, 0xc4a465..0xc4a4ec)', (note, category) => {
  const sample = body(`TAP\t1\t0\t4\t4\n${note}`);
  sample(118.5, 0);
  sample(119, 0, 100);
  sample(119.5, 0);
  expect(sample(134.5, 0)).toBeUndefined();
  expect(sample(149.5, 0)).toMatchObject({ category, grade: 0 });
});

it.each(['HLD\t1\t0\t4\t1\t96', 'SLD\t1\t0\t4\t1\t96\t4\t1\tSLD'])(
  'requires a free sensor or a previous accepted contact for %s', notes => {
    const held = body(notes);
    const released = body(notes);
    for (let f = 0; f < 135; f++) {
      held(f, 16);
      released(f, f === 121 ? 0 : 16);
    }
    expect(held(135, 16)?.grade).toBe(0);
    expect(released(135, 16)?.grade).toBe(4);
  });

it('allows the other row to enter a Hold while the first stays blocked', () => {
  const c = parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t4\t1\t96');
  const e = new SimulationEngine(c, { mode: 'play' });
  for (let f = 0; f <= 150; f++) {
    const touch = { lanesMask: 16, pressMask: 0, groundMask: f < 122 ? 0x100 : 0x300 };
    const r = e.step(f, { frame: f, touch, air: {} });
    if (f === 135) expect(r.judgeEvents[0]?.grade).toBe(4);
  }
  expect(e.verifyReplay(e.exportReplay()).valid).toBe(true);
});

it('can transfer an accepted Hold to a Slide without releasing the sensor', () => {
  const c = parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t4\t1\t144\nSLD\t1\t96\t4\t1\t96\t4\t1\tSLD');
  const e = new SimulationEngine(c, { mode: 'play' });
  for (let f = 0; f <= 165; f++) {
    const r = e.step(f, { frame: f, touch: { lanesMask: f >= 119 ? 16 : 0, pressMask: 0 }, air: {} });
    if (f === 165) expect(r.judgeEvents.find(x => x.category === 'SLIDE_TICK')?.grade).toBe(4);
  }
});

it.each([0, -1, 2])('keeps the scoring instant fixed under SFL %f', speed => {
  const sample = body('SFL\t0\t0\t768\t' + speed + '\nHLD\t1\t0\t4\t1\t96');
  for (let f = 0; f < 135; f++) sample(f, f >= 121 ? 16 : 0);
  expect(sample(135, 16)).toMatchObject({ frame: 135, grade: 4 });
});
