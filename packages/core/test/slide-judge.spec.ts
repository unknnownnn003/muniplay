import { describe, expect, it } from 'vitest';
import {
  buildSlidePlan, createSlideJudge, JudgeGrade, MS_PER_FRAME, parseC2s, sampleSlideRouteMask, SimulationEngine,
  slideContactKeyMask, transformChartMirror, type ChartData, type PlayOptions, type SlideContact,
  type SlideRoute, type SlideRows,
} from '@muniplay/core';

const HEADER = 'BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\n';
const SLIDE = 'SLD\t2\t0\t4\t1\t96\t4\t1\tSLD\n';
const JHV = JudgeGrade.JUSTICE_HEAVEN;
const MISS = JudgeGrade.GUILTY;
const ATTACK = JudgeGrade.ATTACK;

function hand(from: number, to: number, lane = 4, width = 1, rows: SlideRows = 3): SlideContact {
  return { rows, points: [
    { ms: from * MS_PER_FRAME, lane, width, toNext: 'hold' },
    { ms: to * MS_PER_FRAME, lane, width: 0, toNext: 'hold' },
  ] };
}

function slideId(chart: ChartData): number {
  return chart.notes.find(note => note.noteType === 2)!.id;
}

function judge(extra: string, route: SlideRoute, options?: Partial<PlayOptions>) {
  const chart = parseC2s(HEADER + SLIDE + extra);
  return createSlideJudge(chart, options).judge(slideId(chart), route);
}

function columns(rows: number): number {
  let keys = 0;
  for (let lane = 0; lane < 16; lane++) if (rows & (3 << (2 * lane))) keys |= 1 << lane;
  return keys;
}

describe('SLIDE route judgement', () => {
  it('rounds both edges, combines overlapping rows, and releases at the last point', () => {
    const slide: SlideContact = { rows: 1, points: [
      { ms: 0, lane: 1.4, width: 1, toNext: 'slide' },
      { ms: 20, lane: 1.6, width: 2, toNext: 'hold' },
      { ms: 40, lane: 1.6, width: 0, toNext: 'hold' },
    ] };
    const upper: SlideContact = { rows: 2, points: [
      { ms: 10, lane: 2.49, width: 1, toNext: 'hold' },
      { ms: 30, lane: 2.49, width: 1, toNext: 'hold' },
    ] };
    expect(slideContactKeyMask(1.5, 1.5)).toBe(0b110);
    expect(slideContactKeyMask(-1.4, 2.8)).toBe(1);
    expect(sampleSlideRouteMask([slide, upper], 9)).toBe(0x28);
    expect(sampleSlideRouteMask([slide, upper], 10)).toBe(0x38);
    expect(sampleSlideRouteMask([slide, upper], 20)).toBe(0xb0);
    expect(sampleSlideRouteMask([slide, upper], 30)).toBe(0xa0);
    expect(sampleSlideRouteMask([slide, upper], 40)).toBe(0);
  });

  it.each([
    [236, 'head-early'],
    [242, 'head-late'],
  ] as const)('reports the adopted press at frame %i', (frame, cause) => {
    const verdict = judge('', [hand(frame, 271)]);
    expect(verdict.slide[0]).toMatchObject({ cause, grade: JudgeGrade.JUSTICE, unavoidable: false });
    expect(verdict.slide[0].fromMs).toBeCloseTo(frame * MS_PER_FRAME);
    expect(verdict.slide[0].ms).toBeCloseTo(4000);
  });

  it('returns the worst sampled timing when a landing succeeds only at the finer rate', () => {
    const result = judge('', [hand(240.25, 271)]);
    expect(result.allJhv).toBe(false);
    expect(result.slide[0]).toMatchObject({ grade: JudgeGrade.JUSTICE_CRITICAL, cause: 'head-late' });
    expect(result.slide[0].fromMs).toBeCloseTo(241 * MS_PER_FRAME);
  });

  it.each([hand(220, 271), hand(220, 271, 4, 1, 1), hand(220, 271, 0, 16), hand(-360_000, 271)])(
    'reports presettled contact without a free sample',
    contact => {
      const verdict = judge('', [contact]);
      expect(verdict.slide.map(t => [t.grade, t.cause])).toEqual([
        [MISS, 'never-released'], [MISS, 'never-released'], [MISS, 'never-released'],
      ]);
    },
  );

  it('reports a missed head away from the strip', () => {
    expect(judge('', [hand(239, 271, 1)]).slide[0]).toMatchObject({ grade: MISS, cause: 'head-missing' });
  });

  it('reports the keep gap even after contact returns before the checkpoint', () => {
    const result = judge('', [hand(239, 244), hand(251, 271)]);
    expect(result.slide.map(t => t.grade)).toEqual([JHV, ATTACK, JHV]);
    expect(result.slide[1]).toMatchObject({ cause: 'gap', unavoidable: false });
    expect(result.slide[1].fromMs).toBeCloseTo(243.5 * MS_PER_FRAME);
    expect(result.slide[1].toMs).toBeCloseTo(250.5 * MS_PER_FRAME);
  });

  it('carries the gap of a HOLD that the route leaves before its previous checkpoint', () => {
    const chart = parseC2s(HEADER.replace('240', '360') +
      'SLD\t2\t0\t4\t1\t96\t7\t1\tSLD\nHLD\t2\t0\t4\t1\t88');
    const noteId = slideId(chart);
    const route: SlideRoute = [{ rows: 3, points: [
      { ms: 239.4375 * MS_PER_FRAME, lane: 4, width: 2, toNext: 'hold' },
      { ms: 260 * MS_PER_FRAME, lane: 4, width: 2, toNext: 'slide' },
      { ms: 262.9375 * MS_PER_FRAME, lane: 5, width: 2, toNext: 'hold' },
      { ms: 271.625 * MS_PER_FRAME, lane: 5, width: 2, toNext: 'hold' },
    ] }];
    const judge = createSlideJudge(chart);
    const verdict = judge.judge(noteId, route, { maxAttempts: 1 });
    const tail = chart.judgeTicks.filter(tick => tick.category === 'HOLD_TICK').at(-1)!;
    expect(verdict.allJhv).toBe(true);
    expect(verdict.nearby.find(tick => tick.tickIndex === tail.id)).toMatchObject({ grade: JHV });
    expect(verdict.nearby).toEqual(judge.judge(noteId, route, { maxAttempts: 1, fullReplay: true }).nearby);
    const helper = verdict.helpers.map(press => hand(press.fromMs / MS_PER_FRAME, press.toMs / MS_PER_FRAME,
      press.lane, press.width, press.rows));
    for (const [stride, phase] of [[0.5, 0], [1, 0], [1, 0.5]]) {
      const engine = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
      let previous = 0;
      let tailGrade: JudgeGrade | undefined;
      for (let frame = -120 + phase; frame < 280; frame += stride) {
        const ms = frame * MS_PER_FRAME;
        const rows = sampleSlideRouteMask(route, ms) | sampleSlideRouteMask(helper, ms);
        const events = engine.step(frame, { frame,
          touch: { groundMask: rows >>> 0, lanesMask: columns(rows), pressMask: columns(rows & ~previous) }, air: {} }).judgeEvents;
        for (const event of events) if (event.tickId === tail.id) tailGrade = event.grade;
        previous = rows;
      }
      expect(tailGrade).toBe(JHV);
    }
  });

  it('reports a taken edge without ruling out a different route', () => {
    const extra = 'TAP\t1\t383\t4\t1';
    const result = judge(extra, [hand(238, 272)]);
    expect(result.slide[0]).toMatchObject({ grade: MISS, cause: 'taken', unavoidable: false });
    expect(result.nearby).toHaveLength(1);
    expect(judge(extra, [hand(240, 272, 4, 1, 1)]).allJhv).toBe(true);
  });

  it('marks a head unavoidable when no sensor can ever produce a JHV edge', () => {
    const chart = parseC2s(HEADER + 'SLD\t0\t48\t16\t1\t192\t8\t1\tSLD');
    const verdict = createSlideJudge(chart).judge(slideId(chart), [hand(15, 76, 8, 8)]);
    expect(verdict.allJhv).toBe(false);
    expect(verdict.slide.map(t => t.tickIndex)).toEqual(chart.judgeTicks.map(t => t.id));
    expect(verdict.slide[0]).toMatchObject({ category: 'SLIDE_HEAD', grade: MISS, unavoidable: true });
  });

  it('includes both half-key contacts under reflection', () => {
    expect(slideContactKeyMask(4.5, 1)).toBe(0x30);
    expect(slideContactKeyMask(10.5, 1)).toBe(0xc00);
    expect(slideContactKeyMask(4.5, 0)).toBe(0);
    for (let left = 0; left < 16; left += 0.25) {
      for (let right = left + 0.25; right <= 16; right += 0.25) {
        const original = slideContactKeyMask(left, right - left);
        const mirrored = slideContactKeyMask(16 - right, right - left);
        let reflected = 0;
        for (let key = 0; key < 16; key++) if (original & (1 << key)) reflected |= 1 << (15 - key);
        expect(mirrored).toBe(reflected);
      }
    }
  });

  it('leaves a playable edge for a TAP outside the recommended route', () => {
    const chart = parseC2s(HEADER + SLIDE + 'TAP\t2\t48\t4\t2\nTAP\t2\t56\t5\t1');
    const noteId = slideId(chart);
    const checker = createSlideJudge(chart);
    const plan = buildSlidePlan(chart, noteId, { judge: checker });
    expect(plan.status).toBe('ready');
    const result = plan.verdict!;
    expect(result.nearby.map(tick => [tick.noteId, tick.grade])).toEqual([[1, JHV]]);
    const helper = result.helpers.map(press => hand(press.fromMs / MS_PER_FRAME, press.toMs / MS_PER_FRAME,
      press.lane, press.width, press.rows));
    for (const edge of [[], [hand(257, 258, 5, 1, 2)]]) {
      for (const [stride, phase] of [[0.5, 0], [1, 0], [1, 0.5]]) {
        const engine = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
        const grades = new Map<number, JudgeGrade>();
        let previous = 0;
        for (let frame = -120 + phase; frame < 290; frame += stride) {
          const ms = frame * MS_PER_FRAME;
          const raw = sampleSlideRouteMask(plan.route, ms) | sampleSlideRouteMask(helper, ms) | sampleSlideRouteMask(edge, ms);
          const events = engine.step(frame, { frame,
            touch: { groundMask: raw >>> 0, lanesMask: columns(raw), pressMask: columns(raw & ~previous) }, air: {} }).judgeEvents;
          for (const event of events) grades.set(event.tickId, event.grade);
          previous = raw;
        }
        const independent = chart.judgeTicks.find(tick => tick.noteId === 2)!;
        expect(grades.get(independent.id)).toBe(edge.length ? JHV : MISS);
        expect(chart.judgeTicks.filter(tick => tick.noteId !== 2).map(tick => grades.get(tick.id))).toEqual([JHV, JHV, JHV, JHV]);
      }
    }
  });

  it('retries on a different exposed lane to avoid starting an unrelated FLICK', () => {
    const chart = parseC2s(HEADER + 'SLD\t2\t0\t6\t1\t96\t6\t1\tSLD\nTAP\t2\t48\t4\t3\nFLK\t2\t48\t4\t1');
    const result = createSlideJudge(chart).judge(slideId(chart), [hand(239, 271, 6)]);
    expect(result.allJhv).toBe(true);
    expect(result.nearby).toEqual([expect.objectContaining({ category: 'TAP', grade: JHV })]);
    expect(result.helpers).toEqual([expect.objectContaining({ noteId: 1, lane: 5 })]);
  });

  it('returns engine judgements for a short SLIDE that crosses an 8000-tick HOLD', () => {
    const chart = parseC2s(HEADER + 'HLD\t1\t0\t4\t1\t8000\nSLD\t20\t0\t4\t1\t96\t4\t1\tSLD');
    const id = slideId(chart);
    const route = [hand(2399.5, 2432)];
    const checker = createSlideJudge(chart);
    const result = checker.judge(id, route);
    expect(result.slide.map(tick => tick.grade)).toEqual([JHV, JHV, JHV]);
    expect(result.nearby.some(tick => tick.category === 'HOLD_TICK')).toBe(true);
    expect(result).toEqual(checker.judge(id, route, { fullReplay: true }));
  });

  it('lets both a same-rank TAP and a HOLD use the route contact', () => {
    const result = judge('TAP\t2\t0\t4\t1\nHLD\t2\t0\t4\t1\t96', [hand(239, 272)]);
    expect(result.allJhv).toBe(true);
    expect(result.nearby.map(t => t.category)).toEqual(['TAP', 'HOLD_HEAD', 'HOLD_TICK', 'HOLD_TICK']);
    expect(result.helpers).toEqual([]);
  });

  it('reports blocked TAPs, exposes part of a wide TAP, and excludes a distant TAP and AIR', () => {
    const extra = 'TAP\t2\t48\t4\t1\nTAP\t2\t48\t12\t2\nAIR\t2\t48\t4\t1\tTAP\tUP';
    const blocked = judge(extra, [hand(239, 271)]);
    expect(blocked.nearby).toHaveLength(1);
    expect(blocked.nearby[0]).toMatchObject({ grade: MISS, cause: 'covered', unavoidable: false });
    const wide = judge('TAP\t2\t48\t4\t2', [hand(239, 271)]);
    expect(wide.allJhv).toBe(true);
    expect(wide.helpers).toEqual([expect.objectContaining({ lane: 5, width: 1 })]);
  });

  it('can aim for Justice when the route only frees a late press', () => {
    const chart = parseC2s(HEADER + SLIDE + 'TAP\t2\t48\t5\t1');
    const checker = createSlideJudge(chart);
    const route = [hand(239, 271), hand(242, 256.25, 5)];
    expect(checker.judge(slideId(chart), route).nearby[0].grade).toBe(MISS);
    const result = checker.judge(slideId(chart), route, { target: JudgeGrade.JUSTICE });
    expect(result.nearby[0].grade).toBe(JudgeGrade.JUSTICE);
    expect(result.allJhv).toBe(false);
  });

  it('strikes an adjacent note on its free row across all three sampling grids', () => {
    const chart = parseC2s(HEADER + SLIDE + 'TAP\t2\t48\t4\t1');
    const route = [hand(239, 271, 4, 1, 1)];
    const result = createSlideJudge(chart).judge(slideId(chart), route);
    expect(result.allJhv).toBe(true);
    expect(result.helpers).toEqual([expect.objectContaining({ lane: 4, rows: 2 })]);
    const helper = result.helpers.map(press => hand(press.fromMs / MS_PER_FRAME, press.toMs / MS_PER_FRAME,
      press.lane, press.width, press.rows));
    for (const [stride, phase] of [[0.5, 0], [1, 0], [1, 0.5]]) {
      const engine = new SimulationEngine(chart, { mode: 'play', recordReplay: false });
      const grades = new Map<number, JudgeGrade>();
      let previous = 0;
      for (let frame = 210 + phase; frame < 290; frame += stride) {
        const ms = frame * MS_PER_FRAME;
        const routeRows = sampleSlideRouteMask(route, ms);
        const helperRows = sampleSlideRouteMask(helper, ms);
        expect(routeRows & helperRows).toBe(0);
        const raw = routeRows | helperRows;
        const events = engine.step(frame, { frame,
          touch: { groundMask: raw >>> 0, lanesMask: columns(raw), pressMask: columns(raw & ~previous) }, air: {} }).judgeEvents;
        for (const event of events) grades.set(event.tickId, event.grade);
        previous = raw;
      }
      expect([...grades.values()]).toEqual(chart.judgeTicks.map(() => JHV));
    }
  });

  it('excludes the settled early TAP and keeps the blocked late TAP', () => {
    const result = judge('TAP\t1\t380\t4\t1\nTAP\t2\t100\t4\t1', [hand(239, 275)]);
    expect(result.nearby.map(t => [t.grade, t.cause])).toEqual([[MISS, 'covered']]);
    expect(result.nearby[0].ms).toBeGreaterThan(270 * MS_PER_FRAME);
  });

  it('uses media time, the chosen preset, and an already displayed mirrored chart', () => {
    const base = parseC2s(HEADER + SLIDE + 'TAP\t2\t48\t4\t1');
    const chart = transformChartMirror(base);
    const route = [hand(241.5, 273, 11, 1, 1)];
    const options = { offsetA: 1.5, offsetB: 0.5, applyOffsetA: true, judgePreset: 'lv3' } as const;
    const result = createSlideJudge(chart, options).judge(slideId(chart), route);
    expect(result.allJhv).toBe(true);
    expect(result.slide[0].ms).toBeCloseTo(242 * MS_PER_FRAME);
    expect(result.helpers.every(p => p.lane === 11)).toBe(true);
    expect(createSlideJudge(base, { ...options, mirror: true }).judge(slideId(base), route)).toEqual(result);
  });

  it('exposes an early-rise prune only before a neighboring head can first be hit at JHV', () => {
    const chart = parseC2s(HEADER + SLIDE + 'TAP\t2\t48\t4\t1');
    const { firstSample, forbid, noRise, priorFree } = createSlideJudge(chart).constraints(slideId(chart));
    expect(forbid.length).toBe(noRise.length);
    expect(priorFree.length).toBe(noRise.length);
    expect(noRise[252 * 2 - firstSample]).toBe(1 << 4);
    expect(noRise[254 * 2 - firstSample]).toBe(0);
    expect(forbid[255 * 2 - firstSample]).toBe(0);
    const narrow = createSlideJudge(chart, { judgePreset: 'lv3' }).constraints(slideId(chart));
    expect(narrow.forbid[253.5 * 2 - narrow.firstSample]).toBe(1 << 4);
    expect(narrow.forbid[254 * 2 - narrow.firstSample]).toBe(1 << 4);
  });

  it('keeps an observed failure unattributed when a HOLD has no visible break in contact', () => {
    const result = judge('HLD\t2\t48\t5\t1\t96', [hand(239, 271), hand(150, 289, 5)]);
    expect(result.nearby.find(t => t.category === 'HOLD_TICK')).toMatchObject({ grade: MISS, cause: 'other' });
    expect(result.nearby.find(t => t.category === 'HOLD_TICK')?.fromMs).toBeUndefined();
  });

  it('judges an empty route and reserves an empty verdict for invalid input', () => {
    const verdict = judge('', []);
    expect(verdict.allJhv).toBe(false);
    expect(verdict.slide.map(t => t.grade)).toEqual([MISS, MISS, MISS]);
    const invalid = judge('', [hand(239, 238)]);
    expect(invalid).toEqual({ slide: [], nearby: [], helpers: [], allJhv: false });
  });

  it('grades a long route through every keep checkpoint', () => {
    const chart = parseC2s(HEADER.replace('240', '480') + 'SLD\t0\t96\t4\t1\t28224\t4\t1\tSLD');
    const id = slideId(chart);
    const checker = createSlideJudge(chart);
    const route = [hand(29.5, 8852)];
    const result = checker.judge(id, route);
    expect(result.slide.length).toBeGreaterThan(640);
    expect(result.slide.map(t => t.grade)).toEqual(chart.judgeTicks.map(() => JHV));
    expect(checker.judge(id, route, { fullReplay: true }).slide).toEqual(result.slide);
    const empty = checker.judge(id, []);
    expect(empty.slide.map(t => t.grade)).toEqual(chart.judgeTicks.map(() => MISS));
  });

  it('keeps sampling when closely spaced checkpoints settle beyond the tail', () => {
    const chart = parseC2s(HEADER + 'BPM\t2\t0\t60000\nSLD\t1\t0\t4\t1\t30000\t4\t1\tSLD');
    const id = slideId(chart);
    const end = chart.notes[id].endMsec / MS_PER_FRAME;
    const result = createSlideJudge(chart).judge(id, [hand(119.5, end + 1)]);
    expect(result.slide.length).toBeGreaterThan(75);
    expect(result.slide.map(t => t.grade)).toEqual(chart.judgeTicks.map(() => JHV));
  });

  it('keeps the overlapping body caught without charging its earlier primer to the route', () => {
    const chart = parseC2s(HEADER + 'SLD\t1\t0\t4\t2\t30000\t4\t2\tSLD\nSLD\t60\t0\t4\t1\t96\t4\t1\tSLD');
    const target = chart.notes.find(note => note.bar === 60)!;
    const route = [hand(7199.5, 7231)];
    const checker = createSlideJudge(chart);
    const sliced = checker.judge(target.id, route);
    const full = checker.judge(target.id, route, { fullReplay: true });
    expect(sliced.allJhv).toBe(true);
    expect(sliced.slide.every(t => t.grade === JHV)).toBe(true);
    expect(sliced.nearby.map(t => [t.category, t.grade])).toEqual([
      ['SLIDE_TICK', JHV], ['SLIDE_TICK', JHV], ['SLIDE_TICK', JHV], ['SLIDE_TICK', JHV],
    ]);
    expect(sliced.helpers.length).toBeGreaterThan(0);
    expect(Math.min(...sliced.helpers.map(press => press.fromMs))).toBeGreaterThan(target.msec - 700);
    expect(full).toEqual(sliced);
  });

  it('samples a hand-drawn route with more than 4096 points', () => {
    const { rows } = hand(239, 271);
    const points = Array.from({ length: 4200 }, (_, i) => ({
      ms: (239 + i * 32 / 4199) * MS_PER_FRAME, lane: 4, width: 1, toNext: 'hold' as const,
    }));
    expect(judge('', [{ rows, points }]).slide.map(t => t.grade)).toEqual([JHV, JHV, JHV]);
  });
});

describe('synthetic counterparts of corpus conflicts', () => {
  it('Cyberozar: sliding into an early TAP gives its actual press time', () => {
    const extra = 'TAP\t2\t48\t5\t1';
    const result = judge(extra, [hand(239, 271), hand(252, 254, 5)]);
    expect(result.nearby[0]).toMatchObject({ grade: JudgeGrade.JUSTICE, cause: 'pressed-early' });
    expect(result.nearby[0].fromMs).toBeCloseTo(252 * MS_PER_FRAME);
    expect(judge(extra, [hand(239, 271)]).allJhv).toBe(true);
    const late = judge(extra, [hand(239, 271), hand(242, 255.25, 5), hand(257.25, 260, 5)]);
    expect(late.nearby[0]).toMatchObject({ grade: JudgeGrade.JUSTICE, cause: 'pressed-late' });
    expect(late.nearby[0].fromMs).toBeCloseTo(257.5 * MS_PER_FRAME);
  });

  it('Blue Noise: part of a HOLD can lose its keep interval while the selected SLIDE succeeds', () => {
    const extra = 'HLD\t2\t0\t5\t1\t96\nMNE\t2\t40\t5\t2\nMNE\t2\t48\t5\t2';
    const result = judge(extra, [hand(239, 271), hand(239, 250, 5), hand(252, 254, 6)]);
    expect(result.slide.every(t => t.grade === JHV)).toBe(true);
    expect(result.nearby.find(t => t.category === 'HOLD_TICK')).toMatchObject({ grade: JudgeGrade.JUSTICE, cause: 'gap' });
  });

  it('Sweet Devil: an independent SLIDE head needs an edge, unlike a chained relay', () => {
    const separate = 'SLD\t2\t96\t4\t1\t96\t4\t1\tNCL';
    const result = judge(separate, [hand(239, 271)]);
    expect(result.nearby).toEqual([
      expect.objectContaining({ category: 'SLIDE_HEAD', grade: MISS, cause: 'covered' }),
      expect.objectContaining({ category: 'SLIDE_TICK', grade: JHV }),
    ]);
    expect(judge(separate, [hand(239, 271, 4, 1, 1)]).allJhv).toBe(true);
    const chained = judge(separate.replace('NCL', 'SLD'), [hand(239, 302)]);
    expect(chained.allJhv).toBe(true);
    expect(chained.nearby).toEqual([]);
    expect(chained.slide.filter(t => t.category === 'SLIDE_HEAD')).toHaveLength(1);
  });

  it('創世のコンツェルティーナ: permits a helper slash if a broad landing fails to move the centroid', () => {
    const extra = 'FLK\t2\t0\t4\t1';
    const result = judge(extra, [hand(239, 271, 3, 3)]);
    expect(result.nearby[0]).toMatchObject({ category: 'FLICK', grade: ATTACK, cause: 'flick' });
    expect(result.nearby[0].fromMs).toBeCloseTo(239 * MS_PER_FRAME);
    expect(judge(extra, [hand(239, 271, 4, 1, 1)]).allJhv).toBe(true);
  });

  it('Melodiniq: detects accumulated contact and accepts the narrowed route', () => {
    const extra = 'MNE\t2\t48\t5\t1';
    const result = judge(extra, [hand(239, 271, 4, 2)]);
    expect(result.nearby).toEqual([expect.objectContaining({ category: 'MINE', cause: 'mine', grade: MISS, unavoidable: false })]);
    expect(result.nearby[0].fromMs).toBeCloseTo((255 - 2.1) * MS_PER_FRAME, 2);
    expect(judge(extra, [hand(239, 271)]).allJhv).toBe(true);
  });
});
