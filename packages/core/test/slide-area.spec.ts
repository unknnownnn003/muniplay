import { expect, it } from 'vitest';
import {
  buildSlideContactAreas,
  buildSlideGuide,
  JUDGE_TIMING_PRESETS,
  JudgeGrade,
  MS_PER_FRAME,
  parseC2s,
  sampleSlideGuideMask,
  SimulationEngine,
  touchesSlideArea,
  transformChartMirror,
  type ChartData,
  type FrameInputEvent,
  type SlideGuideKeyframe,
  type SlideGuideOptions,
} from '@muniplay/core';

it('admits lane centres from AREA_FAST through AREA_LATE for a moving slide', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t0\t4\t192\t6\t4\tSLD');
  const areas = buildSlideContactAreas(chart.notes[0].slideNodes!, JUDGE_TIMING_PRESETS.normal, 0);
  // Right edge reaches 4.5 at 125, left edge at 165.
  expect(touchesSlideArea(areas, 121.5, 16)).toBe(false);
  expect(touchesSlideArea(areas, 122, 16)).toBe(true);
  expect(touchesSlideArea(areas, 168, 16)).toBe(true);
  expect(touchesSlideArea(areas, 168.5, 16)).toBe(false);
});

it('does not expand a stationary one-lane slide onto adjacent lane centres', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t5\t1\t192\t5\t1\tSLD');
  const areas = buildSlideContactAreas(chart.notes[0].slideNodes!, JUDGE_TIMING_PRESETS.normal, 0);
  expect(touchesSlideArea(areas, 135, 16 | 64)).toBe(false);
  expect(touchesSlideArea(areas, 135, 32)).toBe(true);
});

function slideChart(...records: string[]): ChartData {
  return parseC2s(['RESOLUTION\t384', 'BPM\t0\t0\t120', ...records].join('\n'));
}

function replaySlide(
  chart: ChartData, hand: readonly SlideGuideKeyframe[], hz: 60 | 120,
  playOptions?: SlideGuideOptions['playOptions'], allHeld = false,
) {
  const ticks = chart.judgeTicks.filter(t => t.category === 'SLIDE_HEAD' || t.category === 'SLIDE_TICK');
  const sim = new SimulationEngine({ ...chart, judgeTicks: ticks }, {
    mode: 'play', playOptions: { ...playOptions, inputRateHz: hz }, recordReplay: false,
  });
  const input: FrameInputEvent = { frame: 0, touch: { lanesMask: 0, pressMask: 0 }, air: {} };
  if (allHeld) sim.seedHeldLanes(0xffff);
  const grades: { category: string; grade: JudgeGrade }[] = [];
  const start = Math.floor(ticks[0].frame) - 40;
  const end = Math.ceil(ticks[ticks.length - 1].frame) + 15;
  for (let frame = start; frame <= end; frame += 60 / hz) {
    input.frame = frame;
    input.touch.lanesMask = allHeld ? 0xffff : sampleSlideGuideMask(hand, frame * MS_PER_FRAME);
    for (const event of sim.step(frame, input).judgeEvents) {
      grades.push({ category: event.category, grade: event.grade });
    }
  }
  expect(grades.map(g => g.category)).toEqual(ticks.map(t => t.category));
  return grades.map(g => g.grade);
}

function expectHeaven(
  chart: ChartData, hand: readonly SlideGuideKeyframe[], playOptions?: SlideGuideOptions['playOptions'],
) {
  for (const hz of [60, 120] as const) {
    expect(replaySlide(chart, hand, hz, playOptions).every(g => g === JudgeGrade.JUSTICE_HEAVEN)).toBe(true);
  }
}

it('recommends a stationary hand for a narrow sway and rejects held input without a fresh press', () => {
  const chart = slideChart(
    'SLD\t1\t0\t4\t2\t96\t5\t2\tSLD',
    'SLD\t1\t96\t5\t2\t48\t5\t2\tSLD',
    'SLD\t1\t144\t5\t2\t96\t4\t2\tSLD',
  );
  const guide = buildSlideGuide(chart, chart.notes[0]);
  expect(guide).toMatchObject({ possible: true, status: 'ready', verified: false });
  expect(guide.steps).toHaveLength(1);
  const step = guide.steps[0];
  expect(step).toMatchObject({ kind: 'hold', fromWidth: 4, toWidth: 4 });
  expect(sampleSlideGuideMask(guide.hand, chart.notes[0].msec) & (1 << 5)).toBe(1 << 5);
  expectHeaven(chart, guide.hand);
  for (const hz of [60, 120] as const) {
    const grades = replaySlide(chart, [], hz, undefined, true);
    expect(grades[0]).toBe(JudgeGrade.GUILTY);
    expect(grades.slice(1)).not.toContain(JudgeGrade.JUSTICE_HEAVEN);
  }
});

it('replays a mirrored same-tick jump and a width-changing return within the reported tolerance', () => {
  const chart = transformChartMirror(slideChart(
    'SLD\t1\t0\t0\t1\t96\t0\t1\tSLD',
    'SLC\t1\t96\t0\t1\t0\t15\t1\tSLD',
    'SLD\t1\t96\t15\t1\t96\t15\t1\tSLD',
    'SLD\t1\t192\t15\t1\t96\t0\t2\tSLD',
    'SLD\t1\t288\t0\t2\t96\t0\t1\tSLD',
  ));
  const playOptions = { offsetA: 0.3, applyOffsetA: true, offsetB: -0.4 };
  const guide = buildSlideGuide(chart, chart.notes[0], { playOptions });
  const visits = guide.lanes.filter(l => l.lane === 15);
  expect(visits).toHaveLength(2);
  expect(visits[0].contactFromMs).toBeCloseTo(chart.notes[0].msec - 3.1 * MS_PER_FRAME, 1);
  expect(visits[0].prepareToMs).toBeLessThan(visits[1].prepareFromMs);
  expect(guide.steps.filter(s => s.kind === 'slide')).toHaveLength(2);
  expectHeaven(chart, guide.hand, playOptions);
  const tolerance = guide.bodyTolerance!;
  expect(Math.min(tolerance.earlyMs, tolerance.lateMs)).toBeGreaterThanOrEqual(MS_PER_FRAME);
  for (let shift = -tolerance.earlyMs; shift <= tolerance.lateMs + 0.001; shift += MS_PER_FRAME / 2) {
    const hand = guide.hand.map((point, i) => i ? { ...point, ms: point.ms + shift } : point);
    expectHeaven(chart, hand, playOptions);
  }
});

it('briefly releases covered keys to arm them again', () => {
  const chart = slideChart('SLD\t1\t0\t0\t1\t384\t15\t1\tSLD');
  const guide = buildSlideGuide(chart, chart.notes[0], { handWidth: 16 });
  const move = guide.steps.find(step => step.kind === 'move')!;
  expect(move).toBeDefined();
  expect(move.landFromMs).toBeLessThanOrEqual(move.toMs);
  expect(move.landToMs).toBeGreaterThanOrEqual(move.toMs);
  expect(sampleSlideGuideMask(guide.hand, (move.fromMs + move.toMs) / 2)).toBe(0);
  expect(sampleSlideGuideMask(guide.hand, move.toMs)).toBe(0xffff);
  expectHeaven(chart, guide.hand);
});

it('releases before an AIR tail after the last ground checkpoint', () => {
  const chart = slideChart(
    'SLD\t1\t0\t0\t4\t384\t12\t4\tSLD',
    'AIR\t2\t0\t12\t4\tSLD\tDEF',
  );
  const note = chart.notes[0];
  const guide = buildSlideGuide(chart, note);
  const release = guide.hand[guide.hand.length - 1];
  expect(chart.judgeTicks[chart.judgeTicks.length - 1].category).toBe('AIR');
  expect(release.ms).toBeLessThan(note.endMsec - 5 * MS_PER_FRAME);
  expect(sampleSlideGuideMask(guide.hand, release.ms)).toBe(0);
  expectHeaven(chart, guide.hand);
});

it('reports a slide head with no key on the field as impossible', () => {
  const chart = slideChart('SLD\t1\t0\t16\t1\t384\t16\t1\tSLD');
  const guide = buildSlideGuide(chart, chart.notes[0]);
  expect(guide).toMatchObject({ possible: false, status: 'impossible', hand: [], steps: [], tolerance: null });
});
