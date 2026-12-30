import { describe, expect, it, vi } from 'vitest';
import { buildSlidePlan, JudgeGrade, MS_PER_FRAME, normalizePlayOptions, parseC2s, SimulationEngine, transformChartMirror, type FrameInputEvent, type SlidePlan } from '@muniplay/core';
import { createSlideJudge, sampleSlideRouteMask } from '../src/analysis/slide-judge.js';
import { createSlideSoloReplay } from '../src/analysis/slide-plan-alone.js';
import { chooseClearerPlan } from '../src/analysis/slide-plan-avoid.js';
import { compareClearance, nearbySlideHeads, slideClearance } from '../src/analysis/slide-plan-clearance.js';
import { describeSlidePlanSteps, slidePlanDistance } from '../src/analysis/slide-plan-gestures.js';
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
  it('finds a narrow static grip and replays the whole advertised extension', () => {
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
    const [{ left, right }] = plan.spare;
    expect(left + right).toBeGreaterThan(0);
    const expanded: SlideRoute = plan.route.map(contact => ({
      rows: contact.rows,
      points: contact.points.map(point => ({ ...point, lane: point.lane - left, width: point.width + left + right })),
    }));
    expect(judge.judge(note.id, expanded).allJhv).toBe(true);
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

  it('reports a SLIDE head with no key on the field as impossible', () => {
    const chart = chartOf('SLD\t1\t0\t16\t1\t384\t16\t1\tSLD');
    expect(buildSlidePlan(chart, chart.notes[0].id)).toMatchObject({ status: 'impossible', route: [], verdict: null });
  });
});
