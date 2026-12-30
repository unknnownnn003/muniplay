import { describe, expect, it, vi } from 'vitest';
import { buildSlidePlan, JudgeGrade, MS_PER_FRAME, normalizePlayOptions, parseC2s, SimulationEngine, transformChartMirror, type FrameInputEvent, type SlidePlan } from '@muniplay/core';
import { createSlideJudge, sampleSlideRouteMask } from '../src/analysis/slide-judge.js';
import { createSlideSoloReplay } from '../src/analysis/slide-plan-alone.js';
import { chooseClearerPlan } from '../src/analysis/slide-plan-avoid.js';
import { compareClearance, nearbySlideHeads, slideClearance } from '../src/analysis/slide-plan-clearance.js';
import { HAND_SPEED, slideSpeedCheck } from '../src/analysis/slide-plan-clearance-search.js';
import { describeSlidePlanSteps, shiftSlideBody, slidePlanDistance } from '../src/analysis/slide-plan-gestures.js';
import { movingDuration, settleStrokes } from '../src/analysis/slide-plan-settle.js';
import { slidePlanTicks, slideSearchTiming } from '../src/analysis/slide-plan-search.js';
import type { SlideRoute } from '../src/analysis/slide-route.js';

const chartOf = (...rows: string[]) => parseC2s(['RESOLUTION\t384', 'BPM\t0\t0\t120', ...rows].join('\n'), { difficulty: 3 });

function expectReady(plan: SlidePlan): void {
  expect(plan.status).toBe('ready');
  expect(plan.verdict?.allJhv).toBe(true);
  expect(plan.verdict?.slide.length).toBeGreaterThan(0);
  expect([...plan.verdict!.slide, ...plan.verdict!.nearby].every(tick => tick.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
}

describe('slide plan', () => {
  it('separates verified full coverage from the narrow recommended grip', () => {
    const chart = chartOf(
      'SLD\t1\t0\t4\t2\t96\t5\t2\tSLD',
      'SLD\t1\t96\t5\t2\t96\t4\t2\tSLD',
    );
    const note = chart.notes[0];
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, note.id, { judge });
    expectReady(plan);
    expect(plan.distance).toBe(0);
    expect(plan.tight).toBe(false);
    for (const shift of [-MS_PER_FRAME, MS_PER_FRAME]) {
      const shifted: SlideRoute = plan.route.map(contact => ({
        ...contact, points: [contact.points[0], { ...contact.points[1], ms: contact.points[1].ms + shift }],
      }));
      expect(judge.judge(note.id, shifted).allJhv).toBe(true);
    }
    expect(plan.steps).toMatchObject([{ kind: 'hold', fromLane: 5, fromWidth: 1, rows: 3 }]);
    expect(plan.fullCover).toBe(true);
    expect(plan.spare).toEqual([{ left: 0, right: 0 }]);
    const expanded = plan.route.map(contact => ({
      rows: contact.rows, points: contact.points.map(point => ({ ...point, lane: 0, width: 16 })),
    }));
    for (const shift of [-MS_PER_FRAME, 0, MS_PER_FRAME]) {
      expect(judge.judge(note.id, shiftSlideBody(expanded, shift)!).allJhv).toBe(true);
    }
  });

  it('respects the hand limit even when the other head is far outside the search lanes', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t96\t0\t1\tSLD', 'TAP\t1\t48\t15\t1');
    const judge = createSlideJudge(chart);
    for (const maxWidth of [1, 3, 5]) {
      const plan = buildSlidePlan(chart, 0, { judge, maxWidth });
      expectReady(plan);
      expect(plan.fullCover).toBeFalsy();
      expect(plan.spare).toEqual([{ left: 0, right: maxWidth - 1 }]);
      const expanded = plan.route.map(c => ({ ...c, points: c.points.map(p => ({ ...p, width: p.width + plan.spare[0].right })) }));
      expect(judge.judge(0, expanded).allJhv).toBe(true);
    }
  });

  it('limits the expanded mask at continuous edge crossings between samples', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t192\t8\t1\tSLD', 'TAP\t1\t96\t15\t1');
    const plan = buildSlidePlan(chart, 0);
    expectReady(plan);
    const [{ left, right }] = plan.spare;
    expect(left + right).toBeGreaterThan(0);
    const wide = plan.route.map(c => ({ ...c, points: c.points.map(p => ({
      ...p, lane: p.lane - left, width: p.width + left + right,
    })) }));
    let betweenSamples = false;
    for (const { points } of wide) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        if (a.toNext !== 'slide') continue;
        for (const edge of [0, 1]) for (let k = 0.5; k < 16; k++) {
          const start = a.lane + edge * a.width, end = b.lane + edge * b.width;
          const t = (k - start) / (end - start);
          if (!(t >= 0 && t <= 1)) continue;
          const ms = a.ms + t * (b.ms - a.ms);
          betweenSamples ||= Math.abs(ms * 0.12 - Math.round(ms * 0.12)) > 0.01;
          const mask = sampleSlideRouteMask(wide, ms);
          expect(mask & (mask >>> 10)).toBe(0);
        }
      }
    }
    expect(betweenSamples).toBe(true);
  });

  it('finds a three-key extension when four would leave too little room', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t96\t0\t1\tSLD', 'TAP\t1\t48\t5\t2');
    const plan = buildSlidePlan(chart, 0);
    expectReady(plan);
    expect(plan.spare).toEqual([{ left: 0, right: 3 }]);
  });

  it('rejects an expansion of the retimed stroke that would touch a fourth key', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t96\t7\t1\tSLD', 'TAP\t1\t88\t2\t4');
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, 0, { maxWidth: 3, judge });
    expectReady(plan);
    expect(plan.distance).toBe(1);
    expect(plan.spare).toEqual([{ left: 0, right: 0 }]);
    const wide = plan.route.map(c => ({ ...c, points: c.points.map(p => ({ ...p, width: p.width + 1 })) }));
    expect(judge.judge(0, wide).allJhv).toBe(true);
    const i = wide[0].points.findIndex(p => p.toNext === 'slide');
    const mask = sampleSlideRouteMask(wide, (wide[0].points[i].ms + wide[0].points[i + 1].ms) / 2);
    expect(mask & (mask >>> 6)).not.toBe(0);
  });

  it('keeps two neighboring TAP keys free even if one is enough to score', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t96\t0\t1\tSLD', 'TAP\t1\t48\t1\t2');
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, 0, { judge });
    const blocked = plan.route.map(c => ({ ...c, points: c.points.map(p => ({ ...p, width: 2 })) }));
    expect(judge.judge(0, blocked).allJhv).toBe(true);
    const heads = nearbySlideHeads(chart, chart.notes[0], normalizePlayOptions({}));
    expect(slideClearance(blocked, heads).jc).toBeGreaterThan(slideClearance(plan.route, heads).jc);
    expect(plan.fullCover).toBeFalsy();
    expect(plan.spare).toEqual([{ left: 0, right: 0 }]);
  });

  it('rejects an otherwise safe extension when releasing a frame late hits a mine', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t96\t0\t1\tSLD', 'MNE\t1\t101\t1\t1');
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, 0, { judge });
    const wide = plan.route.map(c => ({ ...c, points: c.points.map(p => ({ ...p, width: 2 })) }));
    for (const shift of [-MS_PER_FRAME, MS_PER_FRAME]) {
      expect(judge.judge(0, shiftSlideBody(plan.route, shift)!).allJhv).toBe(true);
    }
    expect(judge.judge(0, wide).allJhv).toBe(true);
    expect(judge.judge(0, shiftSlideBody(wide, MS_PER_FRAME)!).nearby).toMatchObject([{ cause: 'mine' }]);
    expect(plan.fullCover).toBeFalsy();
    expect(plan.spare).toEqual([{ left: 0, right: 0 }]);
  });

  it('keeps the margin requirement when an original shifted replay is missing', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t96\t0\t1\tSLD', 'MNE\t1\t101\t1\t1', 'MNE\t1\t104\t0\t1');
    const real = createSlideJudge(chart);
    const base = buildSlidePlan(chart, 0, { judge: real });
    const end = base.route[0].points[1].ms;
    let missing = 0;
    const plan = buildSlidePlan(chart, 0, { judge: {
      judge(id, route, options) {
        const points = route[0].points;
        if (points[0].width === 1 && Math.abs(points[1].ms - end) > 1) {
          missing++;
          return { slide: [], nearby: [], helpers: [], allJhv: false };
        }
        return real.judge(id, route, options);
      },
    } });
    expectReady(plan);
    expect(missing).toBeGreaterThan(0);
    for (const delta of [-MS_PER_FRAME, MS_PER_FRAME]) {
      expect(real.judge(0, shiftSlideBody(plan.route, delta)!).allJhv).toBe(true);
    }
    expect(plan.fullCover).toBeFalsy();
    expect(plan.spare).toEqual([{ left: 0, right: 0 }]);
  });

  it('chooses a static grip that leaves the neighboring TAP free', () => {
    const chart = chartOf('SLD\t1\t0\t4\t3\t96\t4\t3\tSLD', 'TAP\t1\t48\t5\t1');
    const note = chart.notes.find(n => n.noteType === 2)!;
    const tap = chart.judgeTicks.find(tick => tick.category === 'TAP')!;
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, note.id, { judge });
    expectReady(plan);
    expect(plan.distance).toBe(0);
    expect(plan.route[0].rows).toBe(3);
    expect(sampleSlideRouteMask(plan.route, tap.msec) & (3 << (2 * tap.lane))).toBe(0);
    const covering = plan.route.map(contact => ({
      ...contact, points: contact.points.map(point => ({ ...point, lane: tap.lane })),
    }));
    const blocked = judge.judge(note.id, covering);
    expect(blocked.allJhv).toBe(false);
    expect(blocked.nearby.find(tick => tick.noteId === tap.noteId)?.grade).toBeLessThan(JudgeGrade.JUSTICE_HEAVEN);
  });

  it('can leave one row free for the neighboring TAP on a stationary strip', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t96\t4\t1\tSLD', 'TAP\t1\t48\t4\t1');
    const note = chart.notes.find(n => n.noteType === 2)!;
    const tap = chart.judgeTicks.find(tick => tick.category === 'TAP')!;
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, note.id, { judge });
    expectReady(plan);
    expect(plan.verdict?.nearby).toMatchObject([{ noteId: tap.noteId, grade: JudgeGrade.JUSTICE_HEAVEN }]);
    const points = [
      { ms: note.msec - MS_PER_FRAME / 2, lane: note.lane, width: 1, toNext: 'hold' as const },
      { ms: note.endMsec + MS_PER_FRAME, lane: note.lane, width: 0, toNext: 'hold' as const },
    ];
    expect(judge.judge(note.id, [{ rows: 1, points }]).allJhv).toBe(true);
    expect(judge.judge(note.id, [{ rows: 3, points }]).nearby).toMatchObject([
      { noteId: tap.noteId, grade: JudgeGrade.GUILTY, cause: 'covered' },
    ]);
  });

  it('moves exactly one key without a regrip when restricted to a single key', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t5\t1\tSLD');
    const note = chart.notes[0];
    const plan = buildSlidePlan(chart, note.id, { maxWidth: 1 });
    expectReady(plan);
    expect(plan.distance).toBe(1);
    expect(plan.steps.filter(step => step.kind !== 'hold')).toMatchObject([{ kind: 'slide', fromLane: 4, toLane: 5 }]);
    expect(plan.route[0].points.every(point => point.width === 1)).toBe(true);
  });

  it('replays a mirrored jump and return with fractional timing offsets', () => {
    const chart = transformChartMirror(chartOf(
      'SLD\t1\t0\t0\t1\t96\t0\t1\tSLD',
      'SLC\t1\t96\t0\t1\t0\t15\t1\tSLD',
      'SLD\t1\t96\t15\t1\t96\t15\t1\tSLD',
      'SLD\t1\t192\t15\t1\t96\t0\t2\tSLD',
      'SLD\t1\t288\t0\t2\t96\t0\t1\tSLD',
    ));
    const options = { offsetA: 0.3, applyOffsetA: true, offsetB: -0.4, mirror: true };
    const plan = buildSlidePlan(chart, chart.notes[0].id, { playOptions: options });
    expectReady(plan);
    const shifts = plan.steps.filter(step => step.kind === 'slide');
    expect(shifts).toHaveLength(2);
    expect(shifts[0].toLane).toBeLessThan(shifts[0].fromLane);
    expect(shifts[1].toLane).toBeGreaterThan(shifts[1].fromLane);
  });

  it('releases after the last ground checkpoint before an AIR tail', () => {
    const chart = chartOf('SLD\t1\t0\t0\t4\t384\t12\t4\tSLD', 'AIR\t2\t0\t12\t4\tSLD\tDEF');
    const note = chart.notes[0];
    const plan = buildSlidePlan(chart, note.id);
    expectReady(plan);
    const contact = plan.route[plan.route.length - 1];
    const release = contact.points[contact.points.length - 1].ms;
    expect(release).toBeLessThan(note.endMsec - 5 * MS_PER_FRAME);
    expect(sampleSlideRouteMask(plan.route, release)).toBe(0);
  });

  it('retimes the landing of a short SLIDE in a run and keeps the result independent of the clock', () => {
    const chart = chartOf(
      'BPM\t0\t0\t190',
      'SLD\t2\t0\t1\t4\t48\t12\t4\tSLD',
      'SLD\t2\t48\t0\t4\t48\t12\t4\tSLD',
      'SLD\t2\t96\t0\t4\t48\t12\t4\tSLD',
      'SLD\t2\t144\t0\t4\t48\t12\t4\tSLD',
    );
    const id = chart.notes[2].id;
    const judge = createSlideJudge(chart);
    const expected = buildSlidePlan(chart, id, { judge });
    expectReady(expected);
    expect(judge.judge(id, expected.route, { fullReplay: true }).allJhv).toBe(true);

    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now += 10_000);
    let actual: SlidePlan;
    try {
      actual = buildSlidePlan(chart, id, { judge: createSlideJudge(chart) });
    } finally {
      clock.mockRestore();
    }
    expect(actual).toEqual(expected);
  });

  it('returns the verified body as partial when the head predates the judgement clock', () => {
    const chart = chartOf('SLD\t0\t-96\t4\t1\t192\t4\t1\tSLD');
    const id = chart.notes[0].id;
    const plan = buildSlidePlan(chart, id);
    expect(plan.status).toBe('partial');
    expect(plan.route).not.toHaveLength(0);
    expect(plan.verdict?.slide[0]).toMatchObject({
      category: 'SLIDE_HEAD', grade: JudgeGrade.GUILTY, unavoidable: true,
    });
    expect(plan.verdict?.slide.slice(1)).not.toHaveLength(0);
    expect(plan.verdict?.slide.slice(1).every(tick => tick.grade === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
  });

  it('skips two-hand search for a 147-second SLIDE over a HOLD', () => {
    const rows = Array.from({ length: 74 }, (_, i) => {
      const from = i % 2 ? 14 : 0;
      return `SLD\t${i + 1}\t0\t${from}\t2\t${i === 73 ? 192 : 384}\t${14 - from}\t2\tSLD`;
    });
    const chart = chartOf(...rows, 'HLD\t1\t0\t8\t8\t28224');
    const judge = createSlideJudge(chart);
    const replay = vi.spyOn(judge, 'judge');
    const plan = buildSlidePlan(chart, 0, { judge });
    expect(plan.distance).toBeGreaterThan(0);
    expect(replay.mock.calls.filter(call => call[2]?.twoHands)).toHaveLength(0);
    expect(plan.borrow).toBeUndefined();
  });

  it('joins a long SLIDE across search segments without dropping contact', () => {
    const chart = chartOf('SLD\t1\t0\t0\t4\t8192\t12\t4\tSLD');
    const note = chart.notes[0];
    const plan = buildSlidePlan(chart, note.id);
    expect(['ready', 'partial']).toContain(plan.status);
    expect(plan.route).toHaveLength(1);
    expect(plan.steps.some(step => step.kind === 'slide')).toBe(true);
    for (const [hz, phase] of [[120, 0], [60, 0], [60, 0.5]] as const) {
      const engine = new SimulationEngine(chart, { mode: 'play', recordReplay: false, playOptions: { inputRateHz: hz } });
      const input: FrameInputEvent = { frame: 0, touch: { lanesMask: 0, groundMask: 0, pressMask: 0 }, air: {} };
      const grades: JudgeGrade[] = [];
      for (let frame = phase; frame < note.endMsec / MS_PER_FRAME + 10; frame += 60 / hz) {
        input.frame = frame;
        const raw = sampleSlideRouteMask(plan.route, frame * MS_PER_FRAME);
        input.touch.groundMask = raw;
        input.touch.lanesMask = 0;
        for (let lane = 0; lane < 16; lane++) if (raw & (3 << (lane * 2))) input.touch.lanesMask |= 1 << lane;
        for (const event of engine.step(frame, input).judgeEvents) grades.push(event.grade);
      }
      expect(grades).toEqual(chart.judgeTicks.map(() => JudgeGrade.JUSTICE_HEAVEN));
    }
  });

  it('offers a stationary Justice route when the Heaven route must move', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t5\t1\tSLD');
    const note = chart.notes[0];
    const judge = createSlideJudge(chart);
    const heaven = buildSlidePlan(chart, note.id, { judge, maxWidth: 1 });
    const justice = buildSlidePlan(chart, note.id, { judge, maxWidth: 1, target: JudgeGrade.JUSTICE });

    expectReady(heaven);
    expect(heaven.target).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(heaven.distance).toBe(1);
    expect(justice).toMatchObject({ status: 'ready', target: JudgeGrade.JUSTICE, distance: 0, tight: false });
    expect(justice.verdict?.allJhv).toBe(false);
    expect(justice.verdict?.slide.at(-1)?.grade).toBe(JudgeGrade.JUSTICE);

    for (const shift of [-MS_PER_FRAME, 0, MS_PER_FRAME]) {
      const shifted: SlideRoute = justice.route.map(contact => ({
        rows: contact.rows, points: contact.points.map((point, i) => i ? { ...point, ms: point.ms + shift } : point),
      }));
      const verdict = judge.judge(note.id, shifted, { fullReplay: true });
      expect(verdict.slide).toHaveLength(heaven.verdict!.slide.length);
      expect([...verdict.slide, ...verdict.nearby].every(tick => tick.grade >= JudgeGrade.JUSTICE)).toBe(true);
    }
  });

  it('reuses the Heaven plan when Justice still needs the same movement', () => {
    const chart = chartOf(
      'SLD\t1\t0\t4\t1\t96\t4\t1\tSLD',
      'SLC\t1\t96\t4\t1\t0\t8\t1\tSLD',
      'SLD\t1\t96\t8\t1\t192\t8\t1\tSLD',
    );
    const options = { judge: createSlideJudge(chart), maxWidth: 1 };
    const id = chart.notes[0].id;
    const heaven = buildSlidePlan(chart, id, options);
    expectReady(heaven);
    expect(heaven.distance).toBe(4);
    expect(buildSlidePlan(chart, id, { ...options, target: JudgeGrade.JUSTICE })).toBe(heaven);
  });

  it('does not promote a missed head to a Justice recommendation', () => {
    const chart = chartOf('SLD\t0\t-96\t4\t1\t192\t4\t1\tSLD');
    const plan = buildSlidePlan(chart, chart.notes[0].id, { target: JudgeGrade.JUSTICE });
    expect(plan).toMatchObject({ status: 'partial', target: JudgeGrade.JUSTICE });
    expect(plan.verdict?.slide[0]).toMatchObject({ category: 'SLIDE_HEAD', grade: JudgeGrade.GUILTY });
  });

  it('checks a cheaper relaxed corridor at Heaven without relying on a helper', () => {
    const chart = chartOf(...Array.from({ length: 8 }, (_, i) =>
      `SLD\t1\t${48 * i}\t${i % 2 ? 9 : 0}\t1\t48\t${i % 2 ? 0 : 9}\t1\tSLD`));
    const note = chart.notes[0];
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, note.id, { judge });
    expectReady(plan);
    expect(plan.distance).toBe(2);
    for (const shift of [-MS_PER_FRAME, MS_PER_FRAME]) {
      const shifted: SlideRoute = plan.route.map((contact, j) => ({
        rows: contact.rows,
        points: contact.points.map((point, i) => j || i ? { ...point, ms: point.ms + shift } : point),
      }));
      expect(judge.judge(note.id, shifted).allJhv).toBe(true);
    }
  });

  it('keeps CUT and Heaven promotion when checking a Slide without the other hand', () => {
    const chart = chartOf(
      'PROGJUDGE_BPM\t240',
      'SLD\t2\t0\t4\t1\t96\t4\t1\tSLD',
      'TAP\t2\t5\t4\t1',
      'TAP\t2\t-1\t4\t1',
    );
    const note = chart.notes.find(n => n.noteType === 2)!;
    const route: SlideRoute = [{ rows: 1, points: [
      { ms: 240.4375 * MS_PER_FRAME, lane: 4, width: 1, toNext: 'hold' },
      { ms: 271 * MS_PER_FRAME, lane: 4, width: 0, toNext: 'hold' },
    ] }];
    const play = normalizePlayOptions();
    const ticks = slidePlanTicks(chart, note);
    const solo = createSlideSoloReplay(chart, note, ticks, play, slideSearchTiming(note, ticks, chart.header.difficulty, play));
    const judge = createSlideJudge(chart);

    const mixed = judge.judge(note.id, route, { fullReplay: true, maxAttempts: 5 });
    expect(mixed.allJhv).toBe(true);
    expect(mixed.helpers.some(press => press.fromMs < route[0].points[0].ms)).toBe(true);
    expect([...solo.gradesFor(route)]).toEqual(ticks.map(() => JudgeGrade.JUSTICE_HEAVEN));
    expectReady(buildSlidePlan(chart, note.id, { judge }));
  });

  it('cannot use a neighboring hold to satisfy its own Heaven checkpoint', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t5\t1\tSLD', 'HLD\t1\t0\t5\t1\t384');
    const note = chart.notes.find(n => n.noteType === 2)!;
    const judge = createSlideJudge(chart);
    const alone = createSlideJudge({ ...chart, judgeTicks: chart.judgeTicks.filter(t => t.noteId === note.id && t.judgeGroup !== 'AIR') });
    const borrowed: SlideRoute = [{ rows: 3, points: [
      { ms: note.msec - 8.5, lane: 4, width: 2, toNext: 'hold' },
      { ms: note.endMsec - 50, lane: 4, width: 1, toNext: 'hold' },
      { ms: note.endMsec + 20, lane: 4, width: 1, toNext: 'hold' },
    ] }];
    expect(judge.judge(note.id, borrowed).allJhv).toBe(true);
    expect(alone.judge(note.id, borrowed).slide.at(-1)?.grade).toBe(JudgeGrade.JUSTICE);

    const heaven = buildSlidePlan(chart, note.id, { judge });
    expectReady(heaven);
    expect(alone.judge(note.id, heaven.route).allJhv).toBe(true);

    const justice = buildSlidePlan(chart, note.id, { judge, target: JudgeGrade.JUSTICE });
    expect(justice.status).toBe('ready');
    expect(justice.distance).toBeLessThanOrEqual(heaven.distance);
    const played = alone.judge(note.id, justice.route);
    expect(played.slide).toHaveLength(heaven.verdict!.slide.length);
    expect(played.slide.every(tick => tick.grade >= JudgeGrade.JUSTICE)).toBe(true);
  });

  it('requires the held key and a separate head press for a stationary HOLD alternative', () => {
    const slide = 'SLD\t1\t0\t4\t1\t384\t5\t1\tSLD';
    const chart = chartOf(slide, 'HLD\t0\t192\t5\t1\t576');
    const judge = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, 0, { judge, maxWidth: 1 });
    expectReady(plan);
    expect(plan.distance).toBe(1);
    const borrowed = plan.borrow!;
    expectReady(borrowed);
    expect(borrowed.distance).toBe(0);
    const [head, support] = borrowed.hands;
    expect(head[0].points[1].ms - head[0].points[0].ms).toBeLessThan(60);
    expect(support[0].points.map(p => [p.lane, p.width])).toEqual([[5, 1], [5, 1]]);
    expect(judge.judge(0, support).slide[0].grade).toBe(JudgeGrade.GUILTY);
    const full = judge.judge(0, borrowed.route, { fullReplay: true });
    expect(full.allJhv).toBe(true);
    expect(full.nearby.map(t => t.tickIndex)).toEqual(chart.judgeTicks.flatMap((t, i) => t.noteId === 1 ? [i] : []));
    const alone = chartOf(slide);
    const missed = createSlideJudge(alone).judge(0, borrowed.route, { fullReplay: true });
    expect(missed.slide[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(missed.slide.slice(1).some(t => t.grade < JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
    expect(buildSlidePlan(alone, 0, { maxWidth: 1 }).borrow).toBeUndefined();
  });

  it('uses the HOLD hand even when those same keys would work without a HOLD in the chart', () => {
    const slide = 'SLD\t1\t0\t4\t1\t384\t5\t1\tSLD';
    const chart = chartOf(slide, 'HLD\t1\t0\t5\t1\t384');
    const plan = buildSlidePlan(chart, 0, { maxWidth: 1 });
    expect(plan.distance).toBeGreaterThan(0);
    const option = plan.borrow!;
    expectReady(option);
    expect(option.verdict.helpers).toEqual([]);
    expect(createSlideJudge(chartOf(slide)).judge(0, option.route, { twoHands: true }).allJhv).toBe(true);
    const headOnly = createSlideJudge(chart).judge(0, option.hands[option.headHand], { twoHands: true });
    expect(headOnly.slide[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(headOnly.slide.slice(1).some(t => t.grade < option.target)).toBe(true);
  });

  it('keeps a natural HOLD grip on a fast sweep that works without shared arming', () => {
    const slide = ['SLD\t1\t0\t0\t6\t24\t10\t6\tSLD', 'SLD\t1\t24\t10\t6\t168\t10\t6\tSLD'];
    const chart = chartOf(...slide, 'HLD\t1\t0\t10\t6\t576');
    const option = buildSlidePlan(chart, 0).borrow!;
    expectReady(option);
    const head = option.hands[option.headHand];
    const hold = option.hands[1 - option.headHand][0];
    expect(head[0].points[0].width).toBeGreaterThanOrEqual(3);
    expect(hold.points.every(p => p.width >= 3 && p.width <= 5 && p.lane >= 10 && p.lane + p.width <= 16)).toBe(true);
    expect(createSlideJudge(chartOf(...slide)).judge(0, option.route, { twoHands: true }).allJhv).toBe(true);
    const alone = createSlideJudge(chart).judge(0, head, { twoHands: true });
    expect(alone.slide.slice(1).some(t => t.grade < option.target)).toBe(true);
  });

  it('only uses HOLD keys that meet the SLIDE trigger while both notes are active', () => {
    const slide = 'SLD\t1\t0\t0\t1\t192\t8\t1\tSLD';
    const ended = chartOf(slide, 'HLD\t1\t0\t8\t1\t48');
    const separate = chartOf(slide, 'HLD\t1\t0\t15\t1\t192');
    for (const chart of [ended, separate]) {
      const plan = buildSlidePlan(chart, 0);
      expect(plan.distance).toBeGreaterThan(0);
      expect(plan.borrow).toBeUndefined();
    }
    const shared = chartOf(slide, 'HLD\t1\t0\t8\t1\t192');
    const option = buildSlidePlan(shared, 0).borrow!;
    expectReady(option);
    expect(option.hands[1 - option.headHand][0].points.every(p => p.lane === 8 && p.width === 1)).toBe(true);
  });

  it('prefers a natural grip with both one-frame margins to a wider nominal pass', () => {
    const slide = 'SLD\t1\t0\t0\t1\t192\t8\t1\tSLD';
    const hold = 'HLD\t1\t0\t4\t5\t192';
    const wide = buildSlidePlan(chartOf(slide, hold), 0).borrow!;
    const chart = chartOf(slide, hold, 'MNE\t1\t196\t8\t1');
    const judge = createSlideJudge(chart);
    const check = (hands: readonly SlideRoute[], delta: number) =>
      judge.judge(0, hands.flatMap(hand => shiftSlideBody(hand, delta)!), { twoHands: true, fullReplay: true }).allJhv;
    expect(check(wide.hands, 0)).toBe(true);
    expect(check(wide.hands, MS_PER_FRAME)).toBe(false);
    const option = buildSlidePlan(chart, 0).borrow!;
    expectReady(option);
    expect(option.tight).toBe(false);
    expect(option.hands.every(hand => hand[0].points[0].width >= 3)).toBe(true);
    for (const delta of [-MS_PER_FRAME, MS_PER_FRAME]) expect(check(option.hands, delta)).toBe(true);
  });

  it('marks the remaining HOLD option tight if a late release hits a mine', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t192\t8\t1\tSLD', 'HLD\t1\t0\t8\t1\t192', 'MNE\t1\t196\t8\t1');
    const option = buildSlidePlan(chart, 0).borrow!;
    expectReady(option);
    expect(option.tight).toBe(true);
    const late = option.hands.flatMap(hand => shiftSlideBody(hand, MS_PER_FRAME)!);
    expect(createSlideJudge(chart).judge(0, late, { twoHands: true }).nearby.some(t => t.cause === 'mine')).toBe(true);
  });

  it('rejects a borrowed grip blocking a TAP before the SLIDE starts', () => {
    const rows = ['SLD\t1\t0\t4\t1\t384\t5\t1\tSLD', 'HLD\t0\t192\t5\t1\t576'];
    const clear = buildSlidePlan(chartOf(...rows), 0, { maxWidth: 1 });
    const blocked = chartOf(...rows, 'TAP\t0\t280\t5\t1');
    const verdict = createSlideJudge(blocked).judge(0, clear.borrow!.route, { fullReplay: true });
    expect(verdict.nearby.find(t => t.category === 'TAP')?.grade).toBe(JudgeGrade.GUILTY);
    const plan = buildSlidePlan(blocked, 0, { maxWidth: 1 });
    expectReady(plan);
    expect(plan.borrow).toBeUndefined();
  });

  it('checks distant heads and permits a simultaneous TAP actually struck by the two hands', () => {
    const rows = ['SLD\t1\t0\t0\t1\t192\t8\t1\tSLD', 'HLD\t1\t0\t4\t5\t192'];
    const near = chartOf(...rows, 'TAP\t1\t0\t1\t1');
    const far = chartOf(...rows, 'TAP\t1\t0\t15\t1');
    const borrowed = buildSlidePlan(near, 0).borrow!;
    expectReady(borrowed);
    expect(borrowed.verdict.helpers).toHaveLength(0);
    expect(borrowed.verdict.nearby.find(t => t.category === 'TAP')?.grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(borrowed.hands.every(hand => hand[0].points[0].width >= 3)).toBe(true);
    const replay = createSlideJudge(far).judge(0, borrowed.route, { twoHands: true, fullReplay: true });
    expect(replay.nearby.find(t => t.category === 'TAP')?.grade).toBe(JudgeGrade.GUILTY);
    expect(buildSlidePlan(far, 0).borrow).toBeUndefined();
  });

  it('will not add a helper to sustain a third, already active HOLD', () => {
    const rows = ['SLD\t1\t0\t0\t1\t192\t8\t1\tSLD', 'HLD\t1\t0\t4\t5\t192'];
    const plan = buildSlidePlan(chartOf(...rows), 0);
    const chart = chartOf(...rows, 'HLD\t0\t192\t15\t1\t384');
    const replay = createSlideJudge(chart).judge(0, plan.borrow!.route, { twoHands: true, fullReplay: true });
    expect(replay.helpers).toHaveLength(0);
    expect(replay.nearby.some(t => t.noteId === 2 && t.grade < JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
    expect(buildSlidePlan(chart, 0).borrow).toBeUndefined();
  });

  it('assigns the SLIDE head to the hand on its side of the HOLD', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t192\t8\t1\tSLD', 'HLD\t1\t0\t4\t5\t144');
    for (const [i, display] of [chart, transformChartMirror(chart)].entries()) {
      const plan = buildSlidePlan(display, 0).borrow!;
      expectReady(plan);
      expect(plan.headHand).toBe(i);
      expect(plan.hands[0][0].points[0].lane).toBeLessThan(plan.hands[1][0].points[0].lane);
      expect(plan.extendHold).toBe(true);
      const support = plan.hands[1 - i][0];
      const release = { ...support.points[1], ms: display.notes[1].endMsec };
      const early = plan.route.map(c => c === support ? { ...c, points: [c.points[0], release] } : c);
      expect(createSlideJudge(display).judge(0, early, { twoHands: true }).slide.some(t => t.grade < plan.target)).toBe(true);
    }
  });

  it('lets a later HOLD take over only the last part of a shorter stroke', () => {
    const chart = chartOf('SLD\t1\t0\t0\t2\t192\t14\t2\tSLD', 'HLD\t1\t96\t9\t4\t96');
    const plan = buildSlidePlan(chart, 0, { maxWidth: 2 });
    const borrowed = plan.borrow!;
    expectReady(borrowed);
    expect(borrowed.distance).toBeGreaterThan(0);
    expect(borrowed.distance).toBeLessThan(plan.distance);
    expect(borrowed.hands[1][0].points[0].ms).toBeGreaterThan(chart.notes[0].msec);
    expect(borrowed.steps.some(step => step.kind === 'slide')).toBe(true);
    expect(borrowed.hands.every(slideSpeedCheck([], HAND_SPEED))).toBe(true);
  });

  it('rejects a relay that changes lanes with no travel time', () => {
    const chart = chartOf('SLD\t1\t0\t0\t1\t48\t10\t1\tSLD', 'SLD\t1\t48\t10\t1\t48\t0\t1\tSLD',
      'SLD\t1\t96\t0\t1\t48\t10\t1\tSLD', 'SLD\t1\t144\t10\t1\t48\t0\t1\tSLD',
      'HLD\t0\t192\t4\t5\t288', 'HLD\t1\t96\t3\t5\t96');
    const plan = buildSlidePlan(chart, 0);
    expectReady(plan);
    expect(plan.borrow).toBeUndefined();
  });

  it('counts the regrip between successive HOLDs in the savings', () => {
    const chart = chartOf('SLD\t1\t0\t1\t1\t48\t7\t1\tSLD', 'SLD\t1\t48\t7\t1\t48\t1\t1\tSLD',
      'SLD\t1\t96\t1\t1\t12\t1\t1\tSLD', 'SLD\t1\t108\t1\t1\t48\t7\t1\tSLD', 'SLD\t1\t156\t7\t1\t48\t1\t1\tSLD',
      'HLD\t0\t192\t4\t4\t288', 'HLD\t1\t108\t4\t4\t96');
    const plan = buildSlidePlan(chart, 0, { maxWidth: 4 });
    const borrowed = plan.borrow!;
    expectReady(borrowed);
    expect(borrowed.holdIds).toEqual([1, 2]);
    expect(borrowed.hands[1]).toHaveLength(2);
    expect(borrowed.distance).toBe(2);
    expect(borrowed.distance).toBeLessThan(plan.distance);
  });

  it('finishes a wide detour before a row of TAPs even when it costs over six extra keys', () => {
    const chart = chartOf(
      'SLD\t1\t0\t0\t1\t96\t0\t16\tSLD',
      'SLD\t1\t96\t0\t16\t48\t4\t12\tSLD',
      'SLD\t1\t144\t4\t12\t96\t4\t12\tSLD',
      'SLD\t1\t240\t4\t12\t48\t0\t16\tSLD',
      'SLD\t1\t288\t0\t16\t96\t0\t1\tSLD',
      ...Array.from({ length: 6 }, (_, i) => `TAP\t1\t192\t${i * 2}\t2`),
    );
    const note = chart.notes.find(n => n.noteType === 2)!;
    const plan = buildSlidePlan(chart, note.id, { maxWidth: 1 });
    expectReady(plan);
    expect(plan.distance).toBeGreaterThan(11);
    const tap = chart.judgeTicks.find(t => t.category === 'TAP')!;
    const occupied = sampleSlideRouteMask(plan.route, tap.msec);
    expect(occupied >>> 24).not.toBe(0);
    for (let i = -12; i <= 12; i++) {
      expect(sampleSlideRouteMask(plan.route, tap.msec + i * MS_PER_FRAME / 2)).toBe(occupied);
    }
    expect(plan.tight).toBe(false);
  });

  it('marks the route tight if the only keep key cannot stay free for a TAP', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t4\t1\tSLD', 'TAP\t1\t192\t4\t1');
    const plan = buildSlidePlan(chart, chart.notes[0].id, { maxWidth: 1 });
    expectReady(plan);
    expect(plan.distance).toBe(0);
    expect(plan.tight).toBe(true);
  });

  it('counts a coverage change even when two adjacent TAP keys stay free throughout', () => {
    const chart = chartOf('SLD\t1\t0\t4\t3\t96\t5\t3\tSLD', 'TAP\t1\t48\t1\t4');
    const note = chart.notes.find(n => n.noteType === 2)!;
    const tap = chart.judgeTicks.find(t => t.category === 'TAP')!;
    const route: SlideRoute = [{ rows: 3, points: [
      { ms: note.msec - MS_PER_FRAME / 2, lane: 4, width: 3, toNext: 'hold' },
      { ms: tap.msec - MS_PER_FRAME, lane: 4, width: 3, toNext: 'slide' },
      { ms: tap.msec + MS_PER_FRAME, lane: 5, width: 3, toNext: 'hold' },
      { ms: note.endMsec + MS_PER_FRAME * 3, lane: 5, width: 3, toNext: 'hold' },
    ] }];
    expect(sampleSlideRouteMask(route, tap.msec - MS_PER_FRAME) & (3 << 8)).not.toBe(0);
    expect(sampleSlideRouteMask(route, tap.msec + MS_PER_FRAME) & (3 << 8)).toBe(0);
    expect(createSlideJudge(chart).judge(note.id, route).allJhv).toBe(true);
    expect(slideClearance(route, nearbySlideHeads(chart, note, normalizePlayOptions())))
      .toMatchObject({ jc: 0, outer: 0, movingJC: 1, movingOuter: 1 });
  });

  it.each([352, 368])('holds its coverage steady for a TAP at tick %s even with enough keys free', tick => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t5\t1\tSLD', `TAP\t1\t${tick}\t1\t4`);
    const note = chart.notes.find(n => n.noteType === 2)!;
    const tap = chart.judgeTicks.find(t => t.category === 'TAP')!;
    const plan = buildSlidePlan(chart, note.id, { maxWidth: 1 });
    expectReady(plan);
    expect(plan.distance).toBe(1);
    expect(plan.tight).toBe(false);
    const keys = 0x3fc;
    const atTap = sampleSlideRouteMask(plan.route, tap.msec) & keys;
    for (let i = -12; i <= 12; i++) {
      expect(sampleSlideRouteMask(plan.route, tap.msec + i * MS_PER_FRAME / 2) & keys).toBe(atTap);
    }
  });

  it('compresses a slow or interrupted stroke and keeps the better replayed clearance', () => {
    const chart = chartOf('SLD\t1\t0\t4\t1\t384\t5\t1\tSLD', 'TAP\t1\t304\t1\t4');
    const note = chart.notes[0];
    const judge = createSlideJudge(chart);
    const heads = nearbySlideHeads(chart, note, normalizePlayOptions());
    const base = buildSlidePlan(chart, note.id, { maxWidth: 1, judge });
    for (const middle of [[], [
      { ms: 3574, lane: 4.45, width: 1, toNext: 'hold' as const },
      { ms: 3608, lane: 4.45, width: 1, toNext: 'slide' as const },
    ]]) {
      const slow: SlideRoute = [{ rows: 3, points: [
        { ms: note.msec - 8, lane: 4, width: 1, toNext: 'hold' },
        { ms: 3300, lane: 4, width: 1, toNext: 'slide' },
        ...middle,
        { ms: 3900, lane: 5, width: 1, toNext: 'hold' },
        { ms: note.endMsec + 25, lane: 5, width: 1, toNext: 'hold' },
      ] }];
      const settled = [...settleStrokes(slow, heads, 0.5)].find(route =>
        !slideClearance(route, heads).movingOuter && movingDuration(route) <= 2 * MS_PER_FRAME + 1e-6 &&
        judge.judge(note.id, route).allJhv);
      expect(settled).toBeDefined();
      function plan(route: SlideRoute): SlidePlan {
        return { ...base, route, distance: slidePlanDistance(route), steps: describeSlidePlanSteps(route),
          verdict: judge.judge(note.id, route) };
      }
      const original = plan(slow), candidate = plan(settled!);
      expectReady(original);
      expectReady(candidate);
      expect(compareClearance(slideClearance(candidate.route, heads), slideClearance(original.route, heads))).toBeLessThan(0);
      expect(chooseClearerPlan(original, candidate, heads)).toBe(candidate);
      expect(chooseClearerPlan(candidate, original, heads)).toBe(candidate);
    }
  });

  it('offers no HOLD route when the supporting HOLD outlasts the replay limit', () => {
    const slide = ['SLD\t1\t0\t0\t6\t24\t10\t6\tSLD', 'SLD\t1\t24\t10\t6\t168\t10\t6\tSLD'];
    for (const [length, offered] of [[384, true], [28224, false]] as const) {
      const chart = chartOf(`HLD\t1\t0\t10\t6\t${length}`, ...slide);
      const note = chart.notes.find(n => n.noteType === 2)!;
      expect(Boolean(buildSlidePlan(chart, note.id).borrow)).toBe(offered);
    }
  });

  it('reports a SLIDE head with no key on the field as impossible', () => {
    const chart = chartOf('SLD\t1\t0\t16\t1\t384\t16\t1\tSLD');
    expect(buildSlidePlan(chart, chart.notes[0].id)).toMatchObject({ status: 'impossible', route: [], verdict: null });
  });
});
