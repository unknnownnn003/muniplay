import { describe, expect, it } from 'vitest';
import {
  AirInputProcessor,
  JUDGE_TIMING_PRESETS,
  JudgeGrade,
  MS_PER_FRAME,
  ScoreTracker,
  SimulationEngine,
  deserializeReplay,
  evaluateTapWindow,
  parseC2s,
  serializeReplay,
  verifyReplay,
  type FrameInputEvent,
} from '@muniplay/core';

function makeSimpleC2s(bodyLines: string[], difficulty = 3, bpm = 120): string {
  return [
    'VERSION\t1.11.00\t1.11.00',
    'MUSIC\t1',
    `DIFFICULT\t0${difficulty}`,
    `BPM_DEF\t${bpm}\t${bpm}\t${bpm}\t${bpm}`,
    'MET_DEF\t4\t4',
    'RESOLUTION\t384',
    'PROGJUDGE_BPM\t240.000',
    'PROGJUDGE_AER\t0.999',
    `BPM\t0\t0\t${bpm}`,
    'MET\t0\t0\t4\t4',
    ...bodyLines,
  ].join('\n');
}

function emptyInput(frame: number): FrameInputEvent {
  return { frame, touch: { lanesMask: 0, pressMask: 0 }, air: {} };
}

describe('SimulationEngine: Autoplay, Scoring, Gauge, & SE Cues', () => {
  it('schedules arcade SE cues: count-in, guide per note, tails two frames early, silent body ticks', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'CHR\t1\t0\t4\t4\tUP',
        'HLD\t2\t0\t0\t4\t384',
        'SLD\t2\t0\t8\t4\t384\t12\t4\tSLD',
        'AHD\t3\t0\t0\t4\tHLD\t384\tDEF',
      ]),
    );
    const engine = new SimulationEngine(chart, { mode: 'autoplay' });
    const at = (bar: number) => (bar * chart.judgeTicks[0].msec) / MS_PER_FRAME; // first note: bar 1
    const seen = new Map<string, number[]>();
    let maxLoops = 0;
    for (let f = 0; f <= at(4) + 30; f += 0.25) {
      const res = engine.step(f);
      for (const se of res.seEvents) {
        seen.set(se.kind, [...(seen.get(se.kind) ?? []), f]);
      }
      const keys = res.snapshot.holdLoopKeys ?? [];
      maxLoops = Math.max(maxLoops, Array.from(keys).filter((k) => k >= 0).length);
    }

    expect(seen.get('COUNT_IN')).toHaveLength(4);
    expect(seen.get('EXTAP')).toHaveLength(1);
    expect(seen.get('TAP')).toHaveLength(2);
    // One guide tone per moment: ExTap, both heads, both ends, AirHold action
    const guide = seen.get('GUIDE') ?? [];
    expect(guide).toHaveLength(4);
    for (const [i, bar] of [1, 2, 3, 4].entries()) expect(Math.abs(guide[i] - (at(bar) - 1))).toBeLessThan(0.3);
    for (const kind of ['HOLD_END', 'SLIDE_END']) {
      const tail = seen.get(kind) ?? [];
      expect(tail).toHaveLength(1);
      expect(Math.abs(tail[0] - (at(3) - 2))).toBeLessThan(0.3);
    }
    expect(seen.get('AIR_HOLD_IN')).toHaveLength(1);
    expect(seen.has('AIR')).toBe(false);
    expect(seen.get('AIR_ACTION')).toHaveLength(1);
    // Hold and Slide that start together share one loop voice
    expect(maxLoops).toBe(1);

    // Seeking past the count-in does not replay it
    engine.seek(at(2.5));
    const after = engine.step(at(2.5) + 0.5);
    expect(after.seEvents).toHaveLength(0);
  });

  it('autoplays full chart to 1,010,000 AJC SSS+ with guide cues at -1.0 frame and active loop flags', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'TAP\t1\t0\t0\t4',
        'CHR\t1\t96\t4\t4\tUP',
        'HLD\t1\t192\t8\t4\t192',
        'AHD\t2\t0\t8\t4\tHLD\t192\tDEF',
        'SLD\t3\t0\t0\t4\t192\t12\t4\tSLD',
        'FLK\t4\t0\t6\t4\tL',
        'MNE\t4\t96\t2\t4',
      ]),
    );

    const engine = new SimulationEngine(chart, { mode: 'autoplay' });
    let sawGuide = false;
    let sawHoldLoop = false;
    let sawSlideLoop = false;
    let sawAirHoldLoop = false;

    const endFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 20;
    for (let f = 0; f <= endFrame; f += 1) {
      const res = engine.step(f);
      for (const se of res.seEvents) {
        if (se.kind === 'GUIDE') sawGuide = true;
      }
      if (res.snapshot.holdLoopActive) sawHoldLoop = true;
      if (res.snapshot.slideLoopActive) sawSlideLoop = true;
      if (res.snapshot.airHoldLoopActive) sawAirHoldLoop = true;
    }

    const snap = engine.getSnapshot();
    expect(snap.score).toBe(1_010_000);
    expect(snap.ceilingScore).toBe(1_010_000);
    expect(snap.rank).toBe('SSS+');
    expect(snap.lamp).toBe('AJC');
    expect(snap.combo).toBe(chart.judgeCounts.all);
    expect(snap.maxCombo).toBe(chart.judgeCounts.all);
    expect(snap.gauge).toBe(1.0);
    expect(snap.cleared).toBe(true);
    expect(snap.counts.fast).toBe(0);
    expect(snap.counts.late).toBe(0);
    expect(sawGuide).toBe(true);
    expect(sawHoldLoop).toBe(true);
    expect(sawSlideLoop).toBe(true);
    expect(sawAirHoldLoop).toBe(true);
  });

  it('computes exact BigInt score and ceiling deduction with zero float drift on 5,000+ notes', () => {
    const tracker = new ScoreTracker(5003, 5003 * 100);
    for (let i = 0; i < 5000; i++) {
      tracker.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
    }
    tracker.record(JudgeGrade.JUSTICE_CRITICAL, 'FAST', 'TAP', 100);
    tracker.record(JudgeGrade.JUSTICE, 'LATE', 'TAP', 100);
    tracker.record(JudgeGrade.ATTACK, 'LATE', 'TAP', 100);

    // Exact BigInt: (5000*101 JH + 101 JC + 100 JUS + 50 ATK) * 1_000_000 / (100 * 5003)
    const expected = Number(((5000n * 101n + 251n) * 1_000_000n) / (100n * 5003n));
    expect(tracker.getScore()).toBe(expected);
    expect(tracker.getCeilingScore()).toBe(expected);
    expect(tracker.getCeilingDeduction()).toBe(1_010_000 - expected);
    expect(tracker.getMaxCombo()).toBe(5003);
    expect(tracker.isTrackSkipped('AJ')).toBe(true);
    expect(tracker.isTrackSkipped('FC')).toBe(false);
  });

  it('applies CHUNITHM MATE Clear Gauge Guilty penalties: 3% / 1.5% of the active box increment', () => {
    // 50 JHV of weight 100 out of 10,000 -> 50 * 600 = 30,000 points, which sits in box 3
    // (boxes 1..2 = 12,000 each, box 3 = 18,000 -> 30,000 is inside box 3's 24,000..42,000 range).
    const t1 = new ScoreTracker(100, 10000);
    for (let i = 0; i < 50; i++) t1.record(JudgeGrade.JUSTICE_HEAVEN, 'NONE', 'TAP', 100);
    expect(t1.getGaugePoints()).toBeCloseTo(30_000, 6);
    const before = t1.getGaugePoints();
    t1.record(JudgeGrade.GUILTY, 'LATE', 'HOLD_TICK', 50);
    // 1.5% of the 18,000-point active box = 270 points.
    expect(before - t1.getGaugePoints()).toBeCloseTo(270, 6);

    const beforeTap = t1.getGaugePoints();
    t1.record(JudgeGrade.GUILTY, 'LATE', 'TAP', 100);
    // 3% of the 18,000-point active box = 540 points.
    expect(beforeTap - t1.getGaugePoints()).toBeCloseTo(540, 6);
    expect(t1.getCombo()).toBe(0);
  });
});

describe('SimulationEngine: Verified Judgement Mechanics', () => {
  it('enforces EASY (<2) vs HARD (>=2) windows, Offset B shift, and unconditional JHV FAST/LATE suppression', () => {
    const out = { grade: JudgeGrade.GUILTY, timingSide: 'NONE' as const };
    // JHV at +0.75 frame MUST suppress FAST/LATE!
    expect(evaluateTapWindow(0.75, JUDGE_TIMING_PRESETS.normal.TAP.HARD, out)).toBe(true);
    expect(out.grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(out.timingSide).toBe('NONE');

    // JCR at +1.5 frame reports LATE
    expect(evaluateTapWindow(1.5, JUDGE_TIMING_PRESETS.normal.TAP.HARD, out)).toBe(true);
    expect(out.grade).toBe(JudgeGrade.JUSTICE_CRITICAL);
    expect(out.timingSide).toBe('LATE');

    // Delta -5.5 frames: EASY (diff 0) hits ATTACK, HARD (diff 3) is too early
    const easyChart = parseC2s(makeSimpleC2s(['TAP\t1\t0\t0\t4'], 0));
    const hardChart = parseC2s(makeSimpleC2s(['TAP\t1\t0\t0\t4'], 3));
    const targetFrame = easyChart.judgeTicks[0].frame; // 120.0

    const easyEng = new SimulationEngine(easyChart, { mode: 'play' });
    const hardEng = new SimulationEngine(hardChart, { mode: 'play' });

    const rEasy = easyEng.step(targetFrame - 5.5, {
      frame: targetFrame - 5.5,
      touch: { lanesMask: 0b0001, pressMask: 0b0001 },
      air: {},
    });
    const rHard = hardEng.step(targetFrame - 5.5, {
      frame: targetFrame - 5.5,
      touch: { lanesMask: 0b0001, pressMask: 0b0001 },
      air: {},
    });
    expect(rEasy.judgeEvents).toHaveLength(1);
    expect(rEasy.judgeEvents[0].grade).toBe(JudgeGrade.ATTACK);
    expect(rHard.judgeEvents).toHaveLength(0);

    // Offset B shifts judge timing without changing chart ticks
    const offBEng = new SimulationEngine(hardChart, {
      mode: 'play',
      playOptions: { offsetB: 1.5, offsetA: -2.0 },
    });
    // Pressing at targetFrame - 1.5 with offsetB = +1.5 -> judgeFrame == targetFrame -> JHV!
    const rOffB = offBEng.step(targetFrame - 1.5, {
      frame: targetFrame - 1.5,
      touch: { lanesMask: 0b0001, pressMask: 0b0001 },
      air: {},
    });
    expect(rOffB.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(rOffB.judgeEvents[0].timingSide).toBe('NONE');
  });

  it('resolves Flick 2-stage tap+slash with outer-edge snap and unslashed Attack fallback', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'FLK\t1\t0\t0\t2\tL', // edge flick at lane 0..2
        'FLK\t2\t0\t6\t4\tL', // center flick tapped without slash -> Attack
      ]),
    );
    const f1 = chart.judgeTicks[0].frame;
    const f2 = chart.judgeTicks[1].frame;

    const eng = new SimulationEngine(chart, { mode: 'play' });
    const hitCues = (r: { seEvents: readonly { kind: string }[] }) =>
      r.seEvents.map((s) => s.kind).filter((k) => k !== 'GUIDE' && k !== 'COUNT_IN');

    // Flick 1: tap lane 0 at f1, then release off left edge at f1+1 -> snaps centroid to -0.5!
    const tapRes = eng.step(f1, { frame: f1, touch: { lanesMask: 1 << 0, pressMask: 1 << 0 }, air: {} });
    expect(hitCues(tapRes)).toEqual(['TAP']);
    const slashRes = eng.step(f1 + 1, { frame: f1 + 1, touch: { lanesMask: 0, pressMask: 0 }, air: {} });
    expect(slashRes.judgeEvents).toHaveLength(1);
    expect(slashRes.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(hitCues(slashRes)).toEqual(['FLICK']);

    // Flick 2: tap lane 6 at f2 and hold still without moving until after SLASH LATE_MIS (+10)
    eng.step(f2, { frame: f2, touch: { lanesMask: 1 << 6, pressMask: 1 << 6 }, air: {} });
    let flick2Grade: JudgeGrade | null = null;
    for (let f = f2 + 1; f <= f2 + 12; f++) {
      const r = eng.step(f, { frame: f, touch: { lanesMask: 1 << 6, pressMask: 0 }, air: {} });
      if (r.judgeEvents.length > 0) flick2Grade = r.judgeEvents[0].grade;
      expect(hitCues(r)).toEqual([]); // no slash, no flick cue
    }
    expect(flick2Grade).toBe(JudgeGrade.ATTACK);
  });

  it('grades the Hold end cue by how long the lane has been released', () => {
    const chart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t4\t4\t384']));
    const start = chart.notes[0].msec / MS_PER_FRAME;
    const end = chart.notes[0].endMsec / MS_PER_FRAME;
    const endCue = (releasedFrames: number) => {
      const eng = new SimulationEngine(chart, { mode: 'play' });
      const cues: Array<JudgeGrade | undefined> = [];
      for (let f = start; f <= end + 4; f += 0.5) {
        const lanesMask = f < end - 2 - releasedFrames ? 1 << 4 : 0;
        const pressMask = f === start ? 1 << 4 : 0;
        const r = eng.step(f, { frame: f, touch: { lanesMask, pressMask }, air: {} });
        for (const s of r.seEvents) if (s.kind === 'HOLD_END') cues.push(s.grade);
      }
      return cues;
    };
    expect(endCue(0)).toEqual([JudgeGrade.JUSTICE_HEAVEN]);
    expect(endCue(7.5)).toEqual([JudgeGrade.ATTACK]);
    expect(endCue(30)).toEqual([]);
  });

  it('misses every tick of a Hold that was never held, however short it is', () => {
    const chart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t4\t4\t24']));
    const eng = new SimulationEngine(chart, { mode: 'play' });
    const grades: JudgeGrade[] = [];
    for (let f = 0; f < chart.notes[0].endMsec / MS_PER_FRAME + 20; f++) {
      for (const e of eng.step(f).judgeEvents) grades.push(e.grade);
    }
    expect(grades.length).toBeGreaterThan(1);
    expect(new Set(grades)).toEqual(new Set([JudgeGrade.GUILTY]));
  });

  it('awards nothing without input after seeking into a running Hold', () => {
    const chart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t4\t4\t768']));
    const ticks = chart.judgeTicks.filter((t) => t.category === 'HOLD_TICK');
    const middle = ticks[Math.floor(ticks.length / 2)].frame - 2;
    const eng = new SimulationEngine(chart, { mode: 'play' });
    const run = (lanesMask: number) => {
      eng.seek(middle);
      const grades = new Set<JudgeGrade>();
      for (let f = middle; f < middle + 40; f++) {
        const res = eng.step(f, { frame: f, touch: { lanesMask, pressMask: 0 }, air: {} });
        for (const e of res.judgeEvents) if (e.category === 'HOLD_TICK') grades.add(e.grade);
      }
      return [...grades];
    };
    expect(run(0)).toEqual([JudgeGrade.GUILTY]);
    expect(run(0b1111 << 4)).toEqual([JudgeGrade.JUSTICE_HEAVEN]);
  });

  it('resolves Mines early as JHV at OUT (+1.0) when untouched and GUILTY when touched', () => {
    const chart = parseC2s(makeSimpleC2s(['MNE\t1\t0\t0\t4', 'MNE\t2\t0\t8\t4']));
    const f1 = chart.judgeTicks[0].frame;
    const f2 = chart.judgeTicks[1].frame;

    const eng = new SimulationEngine(chart, { mode: 'play' });
    // Mine 1: untouched at f1 + 1.05 -> early JHV!
    const r1 = eng.step(f1 + 1.05, emptyInput(f1 + 1.05));
    expect(r1.judgeEvents).toHaveLength(1);
    expect(r1.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(r1.seEvents.every((e) => e.kind === 'COUNT_IN' || e.kind === 'GUIDE')).toBe(true); // silent

    // Mine 2: touched at f2 -> immediate GUILTY + MINE_HIT SE!
    const r2 = eng.step(f2, { frame: f2, touch: { lanesMask: 1 << 8, pressMask: 0 }, air: {} });
    expect(r2.judgeEvents).toHaveLength(1);
    expect(r2.judgeEvents[0].grade).toBe(JudgeGrade.GUILTY);
    expect(r2.seEvents.some((e) => e.kind === 'MINE_HIT')).toBe(true);
  });

  it('enforces 6-IR AirInput glitch clamping, 120Hz substep scaling, and anti-camping AirHold latch', () => {
    // AirInputProcessor glitch clamp |dh| > 50
    const air60 = new AirInputProcessor(60);
    air60.push(0b000001); // 65
    air60.push(0b100000); // 215 (raw dh = +150, clamped to +50!)
    const m60 = air60.queryMotion(6);
    expect(m60.absSum).toBe(50);

    const air120 = new AirInputProcessor(120);
    air120.push(0b000001); // 65
    air120.push(0b100000); // 215 (clamped to +25 per 120Hz substep)
    expect(air120.queryMotion(6).absSum).toBe(25);

    // Anti-camping AirHold latch test: holding statically at height 155 without lifting -> GUILTY!
    const chart = parseC2s(
      makeSimpleC2s(['TAP\t1\t0\t4\t4', 'AHD\t1\t0\t4\t4\tTAP\t192\tDEF']),
    );
    const tapFrame = chart.judgeTicks[0].frame;
    const endFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 25;

    const camper = new SimulationEngine(chart, { mode: 'play' });
    for (let f = tapFrame - 20; f <= endFrame; f++) {
      const press = f === tapFrame ? 1 << 4 : 0;
      camper.step(f, {
        frame: f,
        touch: { lanesMask: press, pressMask: press },
        air: { height: 155 }, // static camping, dh === 0!
      });
    }
    const camperSnap = camper.getSnapshot();
    // Tap succeeded, but AIR lift & AirHold ticks failed because hand never moved!
    expect(camperSnap.counts.mis).toBeGreaterThanOrEqual(3);

    // Proper lift arms AirHold -> AirHold keep ticks succeed!
    const lifter = new SimulationEngine(chart, { mode: 'play' });
    for (let f = tapFrame - 10; f <= endFrame; f++) {
      const press = f === tapFrame ? 1 << 4 : 0;
      let height = 0;
      if (f >= tapFrame && f < tapFrame + 2) height = 95;
      else if (f >= tapFrame + 2) height = 155;
      lifter.step(f, {
        frame: f,
        touch: { lanesMask: press, pressMask: press },
        air: { height },
      });
    }
    const lifterSnap = lifter.getSnapshot();
    expect(lifterSnap.counts.jhv).toBeGreaterThanOrEqual(4); // Tap + AIR + 2 AirHold keep ticks
  });

  it('enforces per-lane FIFO anti-mash, error append SE, seek, and deterministic Replay round-trip', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'TAP\t1\t0\t0\t4',
        'TAP\t1\t48\t0\t4', // close second note on same lane
        'TAP\t2\t0\t4\t4',
      ]),
    );
    const f0 = chart.judgeTicks[0].frame;
    const f1 = chart.judgeTicks[1].frame;
    const f2 = chart.judgeTicks[2].frame;

    const eng = new SimulationEngine(chart, {
      mode: 'play',
      playOptions: { judgeAppendSe: 'JUSTICE' },
    });

    // Hit note 0 accurately (JHV), hit note 1 late by 3.0 frames (JUSTICE -> triggers ERROR_APPEND), miss note 2
    eng.step(f0, { frame: f0, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
    const r1 = eng.step(f1 + 3.0, {
      frame: f1 + 3.0,
      touch: { lanesMask: 1, pressMask: 1 },
      air: {},
    });
    expect(r1.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE);
    expect(r1.seEvents.some((e) => e.kind === 'ERROR_APPEND')).toBe(true);

    // Advance past note 2 so it misses
    for (let f = Math.ceil(f1 + 4); f <= f2 + 12; f++) {
      eng.step(f, emptyInput(f));
    }

    const replay = eng.exportReplay();
    const json = serializeReplay(replay);
    const parsed = deserializeReplay(json);
    const check = verifyReplay(chart, parsed);

    expect(check.valid).toBe(true);
    expect(check.actualScore).toBe(replay.expectedScore);
    expect(check.actualMaxCombo).toBe(2);
    expect(check.actualCounts.jhv).toBe(1);
    expect(check.actualCounts.jus).toBe(1);
    expect(check.actualCounts.mis).toBe(1);

    // Seek backward/forward in autoplay mode
    const autoEng = new SimulationEngine(chart, { mode: 'autoplay' });
    const midSnap = autoEng.seek(f1 + 2);
    expect(midSnap.judgedCount).toBe(2);
    const startSnap = autoEng.seek(0);
    expect(startSnap.judgedCount).toBe(0);
  });

  it('deduplicates per-note keep miss frames and tracks instantaneous moving SLIDE position', () => {
    // 2-beat moving SLIDE sweeping from lane 0..4 to lane 12..16 with multiple SLIDE_TICKs inside 36-frame lookahead
    const chart = parseC2s(
      makeSimpleC2s(['SLD\t1\t0\t0\t4\t192\t12\t4\tSLD']),
    );
    const slideNote = chart.notes[0];
    const slideTicks = chart.judgeTicks.filter((t) => t.category === 'SLIDE_TICK');
    expect(slideTicks.length).toBeGreaterThanOrEqual(2);

    const eng = new SimulationEngine(chart, { mode: 'play' });
    const startFrame = Math.floor(slideNote.msec / MS_PER_FRAME);
    const endFrame = Math.ceil(slideNote.endMsec / MS_PER_FRAME);

    // Hold the exact instantaneous lane of the moving slide starting on startFrame -> must earn ALL JHV (0 penalties from future ticks)
    for (let f = startFrame; f <= endFrame + 2; f++) {
      const curMs = f * MS_PER_FRAME;
      const u = Math.max(0, Math.min(1, (curMs - slideNote.msec) / (slideNote.endMsec - slideNote.msec)));
      const lane = Math.round(0 + 12 * u);
      const mask = 0b1111 << lane;
      const press = f === startFrame ? mask : 0;
      eng.step(f, { frame: f, touch: { lanesMask: mask, pressMask: press }, air: {} });
    }
    const snap = eng.getSnapshot();
    expect(snap.score).toBe(1_010_000);
    expect(snap.counts.jhv).toBe(chart.judgeTicks.length);
    expect(snap.counts.jus).toBe(0);
    expect(snap.counts.atk).toBe(0);
    expect(snap.counts.mis).toBe(0);

    // Releasing a multi-tick HOLD for 2 frames (< KEEP_JHV=3.0) must NOT multiply miss frames by K future ticks
    const holdChart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t4\t4\t192']));
    const holdEng = new SimulationEngine(holdChart, { mode: 'play' });
    const hStart = Math.floor(holdChart.notes[0].msec / MS_PER_FRAME);
    const hEnd = Math.ceil(holdChart.notes[0].endMsec / MS_PER_FRAME);
    for (let f = hStart; f <= hEnd + 2; f++) {
      // Release for exactly 2 frames right before the first tick (would blow past KEEP_JHV if multiplied by K ticks)
      const released = f === hStart + 10 || f === hStart + 11;
      const mask = released ? 0 : 0b1111 << 4;
      holdEng.step(f, { frame: f, touch: { lanesMask: mask, pressMask: f === hStart ? mask : 0 }, air: {} });
    }
    const holdSnap = holdEng.getSnapshot();
    expect(holdSnap.counts.mis).toBe(0);
    expect(holdSnap.counts.atk).toBe(0);
  });

  it('verifyReplay() succeeds bit-for-bit across >1.0-frame 57Hz gaps and mirrored charts', () => {
    const chart = parseC2s(
      makeSimpleC2s([
        'HLD\t1\t0\t0\t4\t192', // Mirrored -> lanes 12..15
        'TAP\t2\t0\t2\t4',      // Mirrored -> lanes 10..13
      ]),
    );
    const eng = new SimulationEngine(chart, {
      mode: 'play',
      playOptions: { mirror: true },
    });

    // Simulate a 57Hz browser loop (dt = 1.05 frames > 1.0) holding mirrored HOLD lanes 12..15
    const mirroredHoldMask = 0b1111 << 12;
    const mirroredTapMask = 0b1111 << 10;
    const holdStart = chart.notes[0].msec / MS_PER_FRAME;
    const holdEnd = chart.notes[0].endMsec / MS_PER_FRAME;
    const tapFrame = chart.notes[1].msec / MS_PER_FRAME;

    let tapPressed = false;
    let holdPressed = false;
    for (let f = holdStart - 4; f <= tapFrame + 16; f += 1.05) {
      let lanesMask = 0;
      let pressMask = 0;
      if (f >= holdStart && f <= holdEnd + 1) {
        lanesMask |= mirroredHoldMask;
        if (!holdPressed) {
          pressMask |= mirroredHoldMask;
          holdPressed = true;
        }
      }
      if (!tapPressed && f >= tapFrame - 0.5) {
        lanesMask |= mirroredTapMask;
        pressMask |= mirroredTapMask;
        tapPressed = true;
      }
      eng.step(f, { frame: f, touch: { lanesMask, pressMask }, air: {} });
    }

    const replay = eng.exportReplay();
    expect(replay.expectedScore).toBe(1_010_000);
    // Verify against unmirrored base chart via engine.verifyReplay()
    const check = eng.verifyReplay(replay);
    expect(check.valid).toBe(true);
    expect(check.actualScore).toBe(replay.expectedScore);
    expect(check.actualCounts).toEqual(replay.expectedCounts);
  });
});

describe('Shared hold loop voice', () => {
  it('keeps its key when the first of two simultaneous holds ends', () => {
    const chart = parseC2s(
      ['VERSION\t1.13.00\t1.13.00', 'BPM_DEF\t120.000\t120.000\t120.000\t120.000', 'RESOLUTION\t384',
        'PROGJUDGE_BPM\t240.000', 'PROGJUDGE_AER\t0.999', 'BPM\t0\t0\t120.000', 'MET\t0\t0\t4\t4',
        'HLD\t1\t0\t0\t4\t384', 'HLD\t1\t0\t8\t4\t768'].join('\n'),
    );
    const engine = new SimulationEngine(chart, { mode: 'autoplay' });
    let early = -1;
    let late = -1;
    for (let f = 0; f <= 320; f++) {
      const { snapshot } = engine.step(f);
      if (f === 200) early = snapshot.holdLoopKeys[0];
      if (f === 300) late = snapshot.holdLoopKeys[0];
    }
    expect(early).toBeGreaterThanOrEqual(0);
    expect(late).toBe(early);
  });

  it('misses an AIR by the window of the note it is attached to', () => {
    const missFrame = (parent: string, tag: string): number => {
      const chart = parseC2s(['BPM\t0\t0\t120', parent, `${tag}\t1\t0\t0\t4\t${parent.slice(0, 3)}\tDEF`].join('\n'));
      const engine = new SimulationEngine(chart, { mode: 'play' });
      for (let frame = 110; frame < 170; frame++) {
        for (const ev of engine.step(frame + 0.5).judgeEvents) if (ev.category === 'AIR') return frame - 120;
      }
      return -1;
    };
    expect(missFrame('TAP\t1\t0\t0\t4', 'AIR')).toBe(19);
    expect(missFrame('TAP\t1\t0\t0\t4', 'ADL')).toBe(16);
    expect(missFrame('FLK\t1\t0\t0\t4\tL', 'AIR')).toBe(22);
    expect(missFrame('FLK\t1\t0\t0\t4\tL', 'ADL')).toBe(19);
  });
});

describe('Ground keep state', () => {
  const HOLD_WITH_AIR = (ticks: number) =>
    `BPM\t0\t0\t120\nHLD\t1\t0\t4\t4\t${ticks}\nAIR\t1\t${ticks}\t4\t4\tHLD\tDEF`;
  const play = (text: string, touched: (frame: number) => number) => {
    const chart = parseC2s(text);
    const engine = new SimulationEngine(chart, { mode: 'play' });
    const cues: string[] = [];
    const judged: { category: string; grade: number }[] = [];
    for (let f = 0; f <= chart.finalMsec / MS_PER_FRAME + 30; f += 0.5) {
      const mask = touched(f);
      const res = engine.step(f, { frame: f, touch: { lanesMask: mask, pressMask: 0 }, air: {} });
      for (const e of res.seEvents) cues.push(e.kind);
      for (const e of res.judgeEvents) judged.push({ category: e.category, grade: e.grade });
    }
    return { cues, judged };
  };

  it('plays the end cue of a held body that carries an AIR, however short', () => {
    expect(play(HOLD_WITH_AIR(24), () => 0xf0).cues).toContain('HOLD_END');
    expect(play(HOLD_WITH_AIR(96), () => 0xf0).cues).toContain('HOLD_END');
  });

  it('stays silent at the end when the body was let go before it', () => {
    // 96 ticks at 120 BPM last 30 frames from frame 120 on.
    expect(play(HOLD_WITH_AIR(96), (f) => (f < 134 ? 0xf0 : 0)).cues).not.toContain('HOLD_END');
  });

  it('counts a touch on the tick span itself as holding', () => {
    const { judged } = play(
      'BPM\t0\t0\t120\nSLD\t1\t0\t0\t4\t4\t12\t4\tSLD\nSLD\t1\t4\t12\t4\t4\t12\t4\tSLD',
      (f) => (f === 121 ? 0x8000 : 0),
    );
    const ticks = judged.filter((e) => e.category === 'SLIDE_TICK').map((e) => e.grade);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks).not.toContain(JudgeGrade.GUILTY);
  });
});
