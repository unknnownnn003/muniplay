// @vitest-environment jsdom
import { JudgeGrade, MS_PER_FRAME, parseC2s, SimulationEngine } from '@muniplay/core';
import { expect, it } from 'vitest';
import { CanvasPointerAdapter, InputHub, type TouchStrokeOptions } from '../src/input/index.js';

type Contact = [string, number, number, number, number?];

function play(lines: string[], contacts: Contact[], settings: TouchStrokeOptions | false = {}, hz = 60, bpm = 120) {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 160, 120);
  const hub = new InputHub({ perfTimeToFrame: time => time / MS_PER_FRAME });
  const project = (lane: number, y: number) => ({
    laneRadius: 0.4, lane: Math.floor(lane), rawLane: lane, row: 0 as const,
    airZone: y < 0.46 ? 2 : y < 0.50 ? 1 : 0,
  });
  const adapter = new CanvasPointerAdapter(canvas, hub, {
    touchStroke: settings === false ? false : { cssPxPerMm: 1, coverageMm: 0, ...settings },
    unprojectPointer: (x, y) => project(x * 16, y),
    unprojectTouch: (x, y) => project(x * 16 + (y < 0.5 ? 3 : 0), y),
    unprojectTouchFixed: x => project(x * 16, 0.65),
  });
  adapter.attach();
  const chart = parseC2s([`BPM\t0\t0\t${bpm}`, ...lines].join('\n'), { difficulty: 3 });
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const grades = new Map<number, JudgeGrade>();
  let cursor = 0;
  const samples: number[] = [];
  const frameMs = 1000 / hz;
  const end = Math.max(chart.finalMsec, contacts.at(-1)?.[1] ?? 0) + 500;
  for (let i = 0; i <= Math.ceil(end / frameMs); i++) {
    const time = i * frameMs;
    while (cursor < contacts.length && contacts[cursor][1] <= time) {
      const [type, timeStamp, clientX, clientY, id] = contacts[cursor++];
      const event = new MouseEvent('pointer' + type, { clientX, clientY });
      Object.defineProperties(event, {
        timeStamp: { value: timeStamp }, pointerId: { value: id ?? 1 }, pointerType: { value: 'touch' },
      });
      canvas.dispatchEvent(event);
    }
    const frame = time / MS_PER_FRAME;
    for (const event of [...hub.drainEvents(frame), hub.sampleCurrentState(frame)]) {
      if (event.air.strokeUntil !== undefined) samples.push(Math.round(event.air.strokeUntil * MS_PER_FRAME));
      for (const hit of sim.step(event.frame, event).judgeEvents) {
        if (grades.has(hit.tickId)) throw new Error(`Duplicate judgement ${hit.tickId}`);
        grades.set(hit.tickId, hit.grade);
      }
    }
  }
  const recording = sim.exportReplay();
  expect(sim.verifyReplay(recording).valid).toBe(true);
  adapter.dispose();
  return { all: chart.judgeTicks.map(t => ({ ...t, grade: grades.get(t.id) })), recording, samples };
}

it('carries a moving interval across the AIR centre and preserves the simultaneous chord at any display rate', () => {
  const chart = [
    'TAP\t1\t0\t8\t1', 'AIR\t1\t0\t8\t1\tTAP\tDEF',
    'TAP\t1\t0\t5\t1', 'AIR\t1\t0\t5\t1\tTAP\tDEF',
  ];
  const input: Contact[] = [
    ['down', 1925, 85, 64], ['move', 1940, 85, 59], ['move', 1955, 85, 54], ['up', 1960, 85, 54],
  ];
  const air = (result: ReturnType<typeof play>) => result.all.filter(t => t.category === 'AIR').map(t => t.grade);
  for (const hz of [30, 60, 90, 120]) {
    expect(air(play(chart, input, { tailMs: 83 }, hz))).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  }
  const reference = air(play(chart, input, false));
  expect(air(play(chart, input, { tailMs: 83 })).every((grade, i) => grade! >= reference[i]!)).toBe(true);
  expect(air(play(chart, input, { tailMs: 0 })).some(grade => grade! < JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
});

it('does not improve the 150 ms later AIR with the first stroke tail', () => {
  const chart = [
    'TAP\t1\t6\t8\t1', 'AIR\t1\t6\t8\t1\tTAP\tDEF',
    'TAP\t1\t35\t10\t1', 'ADW\t1\t35\t10\t1\tTAP\tDEF',
  ];
  const input: Contact[] = [
    ['down', 1994, 85, 64], ['move', 2009, 85, 59], ['move', 2024, 85, 54],
    ['up', 2524, 85, 54],
  ];
  const air = (result: ReturnType<typeof play>) => result.all.filter(t => t.category === 'AIR').map(t => t.grade);
  const bounded = air(play(chart, input, { tailMs: 83 }));
  const unbounded = air(play(chart, input, { tailMs: 83, boundTail: false }));
  expect(bounded[0]).toBe(JudgeGrade.JUSTICE_HEAVEN);
  expect(bounded[1]).toBeLessThan(unbounded[1]!);
});

it.each([100, 125, 150])('leaves room for a fresh AIR stroke %i ms after the previous stroke', (gap) => {
  const offset = gap / 5;
  const lines = [
    'TAP\t1\t0\t8\t1', 'AIR\t1\t0\t8\t1\tTAP\tDEF',
    `TAP\t1\t${offset}\t10\t1`, `AIR\t1\t${offset}\t10\t1\tTAP\tDEF`,
  ];
  const t = 1920 + gap;
  const first: Contact[] = [['down', 1890, 85, 64], ['move', 1905, 85, 59], ['move', 1922, 85, 54]];
  const both: Contact[] = [
    ...first, ['up', 1927, 85, 54], ['down', t - 20, 105, 64],
    ['move', t - 6, 105, 63], ['move', t + 6, 105, 59], ['move', t + 19, 105, 54],
    ['up', t + 24, 105, 54],
  ];
  const air = (result: ReturnType<typeof play>) => result.all.filter(tick => tick.category === 'AIR').map(tick => tick.grade);
  for (const hz of [30, 60, 90, 120]) {
    expect(air(play(lines, both, {}, hz, 125))).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  }

  const chart = parseC2s(['BPM\t0\t0\t125', ...lines].join('\n'), { difficulty: 3 });
  const hardware = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
  const native = [];
  for (let i = 0; i < 185; i++) {
    const time = i * MS_PER_FRAME;
    const irMask = time < 1905 ? 0 : time < 1922 ? 1 : 3;
    for (const hit of hardware.step(i, { frame: i, touch: { lanesMask: 0, pressMask: 0 }, air: { irMask } }).judgeEvents) {
      if (hit.category === 'AIR') native.push(hit.grade);
    }
  }
  const only: Contact[] = [...first, ['up', t + 500, 85, 54]];
  const single = air(play(lines, only, {}, 60, 125));
  expect(single[1]).toBe(JudgeGrade.ATTACK);
  expect(single[1]).toBeLessThanOrEqual(native[1]);
});

it('updates the stroke on threshold-length reversal, without counting a static release', () => {
  const input: Contact[] = [
    ['down', 1960, 85, 80], ['move', 1980, 85, 72], ['move', 2000, 85, 76], ['up', 2010, 85, 76],
  ];
  expect(play([], input, { tailMs: 83 }).samples).toEqual([2063, 2083]);
  expect(play([], input, { tailMs: 83, reversals: false }).samples).toEqual([2063]);
  const horizontal: Contact[] = [
    ['down', 1960, 85, 80], ['move', 1980, 105, 76], ['up', 2010, 125, 74],
  ];
  expect(play([], horizontal).samples).toHaveLength(0);
  const drift: Contact[] = [['down', 1900, 85, 95], ['move', 1915, 85, 90]];
  for (let i = 1; i <= 100; i++) drift.push(['move', 1915 + i * 10, 85, 90 - i * 0.3]);
  drift.push(['up', 2920, 85, 60]);
  expect(play([], drift, { tailMs: 83 }).samples).toEqual([1998]);
  expect(play([], [['down', 1915, 85, 90], ...drift.slice(2)]).samples).toHaveLength(0);
  const slow: Contact[] = [['down', 1900, 85, 80]];
  for (let i = 1; i <= 11; i++) slow.push(['move', 1900 + i * 10, 85, 80 - i * 0.55]);
  slow.push(['up', 2015, 85, 73.95]);
  expect(play([], slow).samples.length).toBeGreaterThan(0);
});

it('keeps a horizontal FLICK and SLIDE on the fixed mapping chosen on contact', () => {
  const flick = play(['FLK\t1\t0\t8\t2\tR'], [
    ['down', 2000, 85, 35], ['move', 2028, 105, 35], ['up', 2040, 105, 35],
  ]);
  expect(flick.all.find(t => t.category === 'FLICK')?.grade).toBeGreaterThanOrEqual(JudgeGrade.JUSTICE);
  const slideInput: Contact[] = [['down', 2000, 87, 35]];
  for (let i = 1; i <= 40; i++) slideInput.push(['move', 2000 + i * 25, 87 + i * 0.75, 35]);
  slideInput.push(['up', 3020, 117, 35]);
  const slide = play(['SLD\t1\t0\t8\t2\t192\t11\t2\tSLD'], slideInput);
  const ticks = slide.all.filter(t => t.category === 'SLIDE_TICK');
  expect(ticks.length).toBeGreaterThan(0);
  expect(ticks.every(t => t.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
});

it.each([60, 120])('keeps pre-centre SLIDE contact separate from HOLD through InputHub at %i Hz', hz => {
  const input: Contact[] = [['down', 1984, 45, 35], ['up', 1992, 45, 35]];
  const slide = play(['SLD\t1\t0\t4\t1\t4\t4\t1\tSLD'], input, {}, hz);
  const hold = play(['HLD\t1\t0\t4\t1\t4'], input, {}, hz);
  expect(slide.all.map(t => t.grade)).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  expect(hold.all.map(t => t.grade)).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.GUILTY]);
});

it('uses both lanes from one contact and retains the selected mapping after movement', () => {
  const input: Contact[] = [
    ['down', 2000, 80, 35], ['move', 2020, 100, 35], ['up', 2040, 100, 35],
  ];
  const fixed = play(['TAP\t1\t0\t7\t1', 'TAP\t1\t0\t8\t1'], input);
  expect(fixed.all.map(t => t.grade)).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  const moved = fixed.recording.inputs.filter(s => Math.abs(s.frame * MS_PER_FRAME - 2020) < 1e-6);
  expect(moved.at(-1)?.touch.lanesMask).toBe((1 << 9) | (1 << 10));
  const visible = play(['TAP\t1\t0\t10\t1', 'TAP\t1\t0\t11\t1'], input);
  expect(visible.all.map(t => t.grade)).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN]);
  const conflict = play(['TAP\t1\t0\t7\t1', 'TAP\t1\t0\t10\t1'], input);
  expect(conflict.all.map(t => t.grade)).toEqual([JudgeGrade.GUILTY, JudgeGrade.JUSTICE_HEAVEN]);
});

it('selects the closer eligible head by fall time and keeps that projection while sliding', () => {
  const input: Contact[] = [
    ['down', 2000, 80, 35], ['move', 2020, 100, 35], ['up', 2040, 100, 35],
  ];
  const chart = ['TAP\t1\t0\t7\t1', 'TAP\t1\t8\t10\t1'];
  const timed = play(chart, input, { projectionTieMs: 3 });
  const landing: Contact[] = [input[0], ['up', 2010, 80, 35]];
  expect(play(chart, landing, { projectionTieMs: 3 }).all.map(t => t.grade))
    .toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.GUILTY]);
  const moved = timed.recording.inputs.filter(s => Math.abs(s.frame * MS_PER_FRAME - 2020) < 1e-6);
  expect(moved.at(-1)?.touch.lanesMask).toBe((1 << 9) | (1 << 10));
  const visible = play(chart, landing, { legacyProjectionPriority: true });
  expect(visible.all[0].grade).toBe(JudgeGrade.GUILTY);
  expect(visible.all[1].grade).toBeGreaterThan(JudgeGrade.GUILTY);
});

it('uses the tie policy for nearby timing errors and limits the double press to the exact chart time', () => {
  const input: Contact[] = [['down', 2000, 80, 35], ['up', 2040, 80, 35]];
  const chord = ['TAP\t1\t0\t7\t1', 'TAP\t1\t0\t10\t1', 'TAP\t1\t4\t8\t1'];
  for (const [projection, grades] of [
    ['visible-first', [0, 4, 0]], ['fixed-first', [4, 0, 3]], ['both-on-tie', [4, 4, 0]],
    ['both-near', [0, 4, 0]],
  ] as const) {
    expect(play(chord, input, { projection, projectionTieMs: 6 }).all.map(t => t.grade)).toEqual(grades);
  }
  const near = ['TAP\t1\t0\t7\t1', 'TAP\t1\t1\t10\t1'];
  expect(play(near, input, { projectionTieMs: 0 }).all.map(t => t.grade)).toEqual([4, 0]);
  expect(play(near, input, { projection: 'both-on-tie', projectionTieMs: 6 }).all.map(t => t.grade)).toEqual([0, 4]);
  const same = chord.slice(0, 2);
  const wide = { cssPxPerMm: 2, coverageMm: 8 } as const;
  expect(play(same, input, { ...wide, projection: 'both-near' }).all.map(t => t.grade)).toEqual([4, 4]);
  expect(play(same, input, { ...wide, projection: 'visible-first' }).all.map(t => t.grade)).toEqual([0, 4]);
});

it('can recover AIR hold after a missed start while leaving its tail ACTION to a fresh move', () => {
  const chart = ['TAP\t1\t0\t8\t1', 'AHD\t1\t0\t8\t1\tTAP\t384\tDEF'];
  const input: Contact[] = [['down', 2490, 85, 65], ['up', 2510, 85, 54]];
  const enabled = play(chart, input).all;
  const disabled = play(chart, input, { recoverKeep: false }).all;
  expect(enabled.find(t => t.category === 'AIR')?.grade).toBe(JudgeGrade.GUILTY);
  expect(enabled.some(t => t.category === 'AIR_HOLD_TICK' && t.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
  expect(disabled.some(t => t.category === 'AIR_HOLD_TICK' && t.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(false);
  expect(enabled.find(t => t.category === 'AIR_ACTION')?.grade).toBe(JudgeGrade.GUILTY);
});

it('covers same-time neighbours with one landing, leaves the basis grade alone and skips a later TAP', () => {
  const chart = ['TAP\t1\t0\t8\t1', 'TAP\t1\t0\t9\t1', 'TAP\t1\t12\t7\t1'];
  const contacts: Contact[] = [['down', 2018, 85, 80], ['up', 2050, 85, 80]];
  const narrow = play(chart, contacts).all;
  const wide = play(chart, contacts, { coverageMm: 8 }).all;
  expect(narrow.find(t => t.lane === 8)?.grade).toBe(JudgeGrade.JUSTICE_CRITICAL);
  expect(wide.find(t => t.lane === 8)?.grade).toBe(JudgeGrade.JUSTICE_CRITICAL);
  expect(wide.find(t => t.lane === 9)?.grade).toBe(JudgeGrade.JUSTICE_CRITICAL);
  expect(wide.find(t => t.lane === 7)?.grade).toBe(JudgeGrade.GUILTY);
  for (const hz of [30, 90, 120]) {
    expect(play(chart, contacts, { coverageMm: 8 }, hz).all.map(t => t.grade)).toEqual(wide.map(t => t.grade));
  }
  const second: Contact[] = [['down', 2018, 85, 80], ['down', 2018, 95, 80, 2],
    ['up', 2050, 85, 80], ['up', 2050, 95, 80, 2]];
  expect(play(chart, second, { coverageMm: 8 }).all.map(t => t.grade)).toEqual(wide.map(t => t.grade));
});

it('enables whole-hand coverage when stroke is selected, with the arcade touch mode independent', () => {
  const chart = ['TAP\t1\t0\t8\t1', 'TAP\t1\t0\t9\t1'];
  const contacts: Contact[] = [['down', 2000, 85, 80], ['up', 2030, 85, 80]];
  const grades = (result: ReturnType<typeof play>) => result.all.map(t => t.grade);
  expect(grades(play(chart, contacts, { coverageMm: undefined }))).toEqual([
    JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.JUSTICE_HEAVEN,
  ]);
  expect(grades(play(chart, contacts, false))).toEqual([JudgeGrade.JUSTICE_HEAVEN, JudgeGrade.GUILTY]);
});

it('snaps to the closest-time reachable group without crossing a nearer eligible key on that side', () => {
  const chart = ['TAP\t1\t4\t9\t1', 'TAP\t1\t0\t10\t1', 'TAP\t1\t8\t7\t1'];
  const hits = play(chart, [['down', 2000, 85, 80], ['up', 2030, 85, 80]], {
    coverageMm: 8, cssPxPerMm: 3,
  }).all;
  expect(hits.find(t => t.lane === 9)?.grade).toBe(JudgeGrade.JUSTICE_CRITICAL);
  expect(hits.find(t => t.lane === 10)?.grade).toBe(JudgeGrade.GUILTY);
  expect(hits.find(t => t.lane === 7)?.grade).toBe(JudgeGrade.GUILTY);
});

it('sustains a rescued HOLD with the wide footprint, without emitting a wide edge during a slide', () => {
  const start: Contact[] = [['down', 2000, 85, 80], ['move', 2200, 85, 82], ['up', 3012, 85, 82]];
  const chart = ['HLD\t1\t0\t9\t1\t192'];
  const wide = play(chart, start, { coverageMm: 8 }).all;
  expect(wide.find(t => t.category === 'HOLD_HEAD')?.grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
  const keeps = wide.filter(t => t.category === 'HOLD_TICK');
  expect(keeps.length).toBeGreaterThan(0);
  expect(keeps.every(t => t.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
  const disabled = play(chart, start, { coverageMm: 8, coverageKeep: false }).all;
  expect(disabled.some(t => t.category === 'HOLD_TICK' && t.grade === JudgeGrade.GUILTY)).toBe(true);

  const swipe = play(['TAP\t1\t24\t9\t1'], [
    ['down', 1950, 55, 80], ['move', 2125, 85, 80], ['up', 2150, 85, 80],
  ], { coverageMm: 8 });
  expect(swipe.all[0].grade).toBe(JudgeGrade.GUILTY);
  const slashChart = ['FLK\t1\t0\t8\t2\tR'];
  const slash: Contact[] = [['down', 2000, 85, 80], ['move', 2028, 105, 80], ['up', 2040, 105, 80]];
  expect(play(slashChart, slash, { coverageMm: 8 }).all[0].grade).toBe(play(slashChart, slash).all[0].grade);
});
