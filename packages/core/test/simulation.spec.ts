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
    'CLK_DEF\t384',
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
    // Independent action targets 47 and 48, even at equal timestamps.
    expect(maxLoops).toBe(2);

    // Seeking past the count-in does not replay it
    engine.seek(at(2.5));
    const after = engine.step(at(2.5) + 0.5);
    expect(after.seEvents).toHaveLength(0);
  });

  it('queues answer tones for Air Ladder steps even without a successful hit', () => {
    const chart = parseC2s(makeSimpleC2s(['ALD\t3\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN']));
    const ticks = chart.judgeTicks.filter(t => t.category === 'AIR_CRUSH_TICK');
    expect(ticks).toHaveLength(3);
    for (const mode of ['play', 'autoplay'] as const) {
      const eng = new SimulationEngine(chart, { mode });
      for (const t of ticks) {
        const sounds = eng.step(t.frame - 0.9).seEvents;
        expect(sounds.filter(e => e.kind === 'GUIDE')).toHaveLength(1);
        expect(sounds.some(e => e.kind === 'AIR_CRUSH')).toBe(false);
        const hit = eng.step(t.frame).seEvents;
        expect(hit.some(e => e.kind === 'AIR_CRUSH')).toBe(mode === 'autoplay');
      }
    }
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
    expect(t1.getGaugePoints()).toBeCloseTo(30_000.0001, 6);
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
      playOptions: { offsetB: 1.5, offsetA: 0 },
    });
    // Positive B delays the centre of the hit window.
    const rOffB = offBEng.step(targetFrame + 1.5, {
      frame: targetFrame + 1.5,
      touch: { lanesMask: 0b0001, pressMask: 0b0001 },
      air: {},
    });
    expect(rOffB.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(rOffB.judgeEvents[0].timingSide).toBe('NONE');
  });

  it('shifts guide with A and hit windows with A+B, preserving media timestamps on replay', () => {
    const chart = parseC2s(makeSimpleC2s(['TAP\t1\t0\t0\t4']));
    const target = chart.judgeTicks[0].frame;
    for (const b of [-1.5, 1.5]) {
      const playOptions = { offsetA: 1, offsetB: b };
      const play = new SimulationEngine(chart, { mode: 'play', playOptions });
      const frame = target + 1 + b;
      const hit = play.step(frame, { frame, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
      expect(hit.judgeEvents[0].deltaFrame).toBeCloseTo(0);
      expect(hit.judgeEvents[0].frame).toBe(frame);
      const replay = new SimulationEngine(chart, { mode: 'replay', replay: play.exportReplay() });
      expect(replay.step(frame).judgeEvents[0].deltaFrame).toBeCloseTo(0);
      const auto = new SimulationEngine(chart, { mode: 'autoplay', playOptions });
      auto.seek(frame - 0.75);
      expect(auto.step(frame - 0.6).judgeEvents).toHaveLength(0);
      expect(auto.step(frame - 0.5).judgeEvents).toHaveLength(1);
      auto.seek(target - 2);
      expect(auto.step(target - 0.1).seEvents.some(e => e.kind === 'GUIDE')).toBe(false);
      expect(auto.step(target + 0.1).seEvents.some(e => e.kind === 'GUIDE')).toBe(true);
    }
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

  it('rounds the Flick centroid division before adding the lane centre (0xc448ca..0xc448d6)', () => {
    const chart = parseC2s(makeSimpleC2s(['FLK\t1\t0\t1\t4']));
    const engine = new SimulationEngine(chart, { mode: 'play' });
    engine.step(119, emptyInput(119));
    engine.step(120, { ...emptyInput(120), touch: { lanesMask: 0x1a, groundMask: 0x144, pressMask: 0x1a } });
    const result = engine.step(121, {
      ...emptyInput(121), touch: { lanesMask: 0x34, groundMask: 0x510, pressMask: 0x24 },
    });
    expect(result.judgeEvents).toHaveLength(1);
    expect(result.judgeEvents[0]).toMatchObject({
      category: 'FLICK', grade: JudgeGrade.JUSTICE_HEAVEN, frame: 121, flickMotion: 'R',
    });
    expect(engine.verifyReplay(engine.exportReplay()).valid).toBe(true);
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

  it('plays one miss per ground head and none for an untouched Flick or body tick', () => {
    for (const [line, expected] of [
      ['TAP\t1\t0\t0\t4', 1],
      ['CHR\t1\t0\t0\t4\tUP', 1],
      ['HLD\t1\t0\t0\t4\t192', 1],
      ['SLD\t1\t0\t0\t4\t192\t4\t4\tSLD', 1],
      ['FLK\t1\t0\t0\t4', 0],
    ] as const) {
      const chart = parseC2s(makeSimpleC2s([line]));
      expect(chart.judgeTicks.length).toBeGreaterThan(0);
      const eng = new SimulationEngine(chart, { mode: 'play' });
      const events = eng.step(chart.finalMsec / MS_PER_FRAME + 30).seEvents;
      expect(events.filter((e) => e.kind === 'TAP_MISS')).toHaveLength(expected);
      expect(events.some((e) => e.kind === 'EXTAP')).toBe(false);
    }
  });

  it('resolves safe Mines after centre and plays MINE_HIT at the contact limit', () => {
    const chart = parseC2s(makeSimpleC2s(['MNE\t1\t0\t0\t4', 'MNE\t2\t0\t8\t4']));
    const f1 = chart.judgeTicks[0].frame;
    const f2 = chart.judgeTicks[1].frame;

    const eng = new SimulationEngine(chart, { mode: 'play' });
    // Mine 1: untouched at f1 + 1.05 -> early JHV!
    const r1 = eng.step(f1 + 1.05, emptyInput(f1 + 1.05));
    expect(r1.judgeEvents).toHaveLength(1);
    expect(r1.judgeEvents[0].grade).toBe(JudgeGrade.JUSTICE_HEAVEN);
    expect(r1.seEvents.filter((e) => e.kind === 'TAP').map((e) => e.grade)).toEqual([4]);

    // Mine 2: cover the full interval through the centre (including the INI bias).
    const r2 = eng.step(f2 + 0.5, { frame: f2 + 0.5, touch: { lanesMask: 1 << 8, pressMask: 0 }, air: {} });
    expect(r2.judgeEvents).toHaveLength(1);
    expect(r2.judgeEvents[0].grade).toBe(JudgeGrade.GUILTY);
    expect(r2.seEvents.some((e) => e.kind === 'MINE_HIT')).toBe(true);
  });

  it('rejects oversized Air deltas at both polling rates and gates AirHold', () => {
    for (const rate of [60, 120] as const) {
      const sensor = new AirInputProcessor(rate);
      sensor.push(1); // 65 -> 75
      sensor.push(32); // 75 -> 205, ignored
      expect(sensor.queryMotion(6).absSum).toBe(10);
    }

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
      let height = 65;
      if (f >= tapFrame && f < tapFrame + 2) height = 95;
      else if (f >= tapFrame + 2) height = 135;
      lifter.step(f, {
        frame: f,
        touch: { lanesMask: press, pressMask: press },
        air: { height },
      });
    }
    const lifterSnap = lifter.getSnapshot();
    expect(lifterSnap.counts.jhv).toBeGreaterThanOrEqual(4); // Tap + AIR + 2 AirHold keep ticks
  });

  it('emits the skill penalty once and suppresses further tap and append cues', () => {
    const chart = parseC2s(makeSimpleC2s(
      Array.from({ length: 12 }, (_, i) => 'TAP\t' + (i + 1) + '\t0\t0\t4'),
    ));
    const eng = new SimulationEngine(chart, {
      mode: 'play', skill: '104003', playOptions: { judgeAppendSe: 'MISS' },
    });
    const heard: string[] = [];
    for (const tick of chart.judgeTicks) {
      for (const se of eng.step(tick.frame + 30).seEvents) {
        if (se.kind !== 'GUIDE' && se.kind !== 'COUNT_IN') heard.push(se.kind);
      }
    }
    expect(eng.getSnapshot().skillFailed).toBe(true);
    expect(heard.filter(x => x === 'SKILL_PENALTY')).toHaveLength(1);
    expect(heard.filter(x => x === 'ERROR_APPEND')).toHaveLength(9);
    expect(heard[heard.length - 1]).toBe('SKILL_PENALTY');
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

describe('Long-note loop owners', () => {
  it('starts at judgement, excludes short bodies and stops at the tail cue', () => {
    const chart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t0\t4\t384', 'HLD\t1\t0\t8\t4\t12']));
    const eng = new SimulationEngine(chart, { mode: 'play' });
    expect(eng.step(120).snapshot.holdLoopActive).toBe(false);
    const down = { frame: 121, touch: { lanesMask: 257, pressMask: 257 }, air: {} };
    const s = eng.step(121, down).snapshot;
    expect(Array.from(s.holdLoopKeys!).filter(k => k >= 0)).toHaveLength(1);
    expect(eng.step(126).snapshot.holdLoopLevels![0]).toBeCloseTo(0.1);
    expect(eng.step(127, { ...down, frame: 127 }).snapshot.holdLoopLevels![0]).toBe(1);
    expect(eng.step(238.1).snapshot.holdLoopActive).toBe(false);
    const short = new SimulationEngine(parseC2s(makeSimpleC2s(['HLD\t1\t0\t8\t4\t12'])));
    expect(short.step(120).snapshot.holdLoopActive).toBe(false);
  });

  it.each([true, false])('uses one clock for count, auto, tail and seek with applyOffsetA=%s', applyOffsetA => {
    const chart = parseC2s(makeSimpleC2s(['HLD\t1\t0\t0\t4\t384']));
    const playOptions = { offsetA: 1, offsetB: 1.5, applyOffsetA };
    const eng = new SimulationEngine(chart, { playOptions });
    const a = applyOffsetA ? 1 : 0;
    const head = 120 + a + 1.5 - 0.5;
    const tail = 240 + a + 1.5 - 2;
    const kinds = (f: number) => eng.step(f).seEvents.map(e => e.kind);
    expect(kinds(a + 0.5)).toEqual([]);
    expect(kinds(a + 1)).toEqual(['COUNT_IN']);
    eng.seek(head - 0.25);
    expect(kinds(head)).toEqual(['TAP']);
    const held = eng.seek(tail - 0.25);
    expect(held.holdLoopActive).toBe(true);
    expect(kinds(tail)).toEqual(['HOLD_END']);
    expect(eng.getSnapshot().holdLoopActive).toBe(false);
    expect(held.holdLoopKeys![0]).toBe(0);
    eng.seek(tail + 0.25);
    expect(kinds(tail + 1)).toEqual([]);
    eng.seek(0);
    expect(eng.step(1).snapshot.holdLoopActive).toBe(false);
    const play = new SimulationEngine(chart, { mode: 'play', playOptions });
    // Missed and untouched: the voice goes on quietly, but nothing is held.
    const missed = play.seek(180);
    expect(missed.holdLoopKeys![0]).toBe(0);
    expect(missed.holdLoopActive).toBe(false);
    expect(play.step(181).snapshot.holdLoopLevels![0]).toBeCloseTo(0.1);
  });

  it('tracks staggered AirHold owners alongside ground voices', () => {
    const chart = parseC2s(makeSimpleC2s([
      'TAP\t1\t0\t0\t4', 'AHD\t1\t0\t0\t4\tTAP\t192\tDEF',
      'TAP\t1\t48\t8\t4', 'AHD\t1\t48\t8\t4\tTAP\t384\tDEF',
    ]));
    const eng = new SimulationEngine(chart);
    const keys = (f: number) => Array.from(eng.step(f).snapshot.airHoldLoopKeys!).filter(k => k >= 0);
    // AIR is centre-gated, even when the attached Tap has already fired.
    expect(keys(119.6)).toEqual([]);
    expect(keys(120)).toEqual([0]);
    expect(keys(130)).toEqual([0]);
    expect(keys(150)).toEqual([0, 1]);
    expect(keys(200)).toEqual([1]);
  });

  it('retires only the shorter simultaneous hold', () => {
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
      if (f === 200) {
        expect(snapshot.holdLoopKeys![0]).toBe(0);
        early = snapshot.holdLoopKeys![1];
      }
      if (f === 300) late = snapshot.holdLoopKeys![0];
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
    expect(play(HOLD_WITH_AIR(24), (f) => f >= 118 ? 0xf0 : 0).cues).toContain('HOLD_END');
    expect(play(HOLD_WITH_AIR(96), (f) => f >= 118 ? 0xf0 : 0).cues).toContain('HOLD_END');
  });

  it('does not play the end cue for a contact held continuously since song start', () => {
    expect(play(HOLD_WITH_AIR(24), () => 0xf0).cues).not.toContain('HOLD_END');
    expect(play(HOLD_WITH_AIR(96), () => 0xf0).cues).not.toContain('HOLD_END');
  });

  it('stays silent at the end when the body was let go before it', () => {
    // 96 ticks at 120 BPM last 30 frames from frame 120 on.
    expect(play(HOLD_WITH_AIR(96), (f) => (f >= 118 && f < 134 ? 0xf0 : 0)).cues).not.toContain('HOLD_END');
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

  it.each([
    ['SLD\t1\t0\t4\t1\t4\t4\t1\tSLD', 'SLIDE_TICK', JudgeGrade.JUSTICE_HEAVEN],
    ['SLD\t1\t0\t4\t1\t11\t4\t1\tSLD', 'SLIDE_TICK', JudgeGrade.JUSTICE],
    ['HLD\t1\t0\t4\t1\t4', 'HOLD_TICK', JudgeGrade.GUILTY],
  ])('judges an early-only touch in %s (0xc3236d, 0xc3d97d, 0xc4df1b)', (body, category, grade) => {
    const chart = parseC2s(makeSimpleC2s([body]));
    const engine = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 1.5, inputRateHz: 120 } });
    engine.step(120, emptyInput(120));
    const head = engine.step(120.5, { ...emptyInput(120.5), touch: { lanesMask: 16, pressMask: 16 } });
    expect(head.judgeEvents.map(e => e.grade)).toEqual([JudgeGrade.JUSTICE_HEAVEN]);
    const tail = [];
    for (let f = 121; f <= 125; f += 0.5) {
      for (const e of engine.step(f, emptyInput(f)).judgeEvents) tail.push({ category: e.category, grade: e.grade });
    }
    expect(tail).toEqual([{ category, grade }]);
    expect(engine.verifyReplay(engine.exportReplay()).valid).toBe(true);
  });

  it('tests the AER margin on every keep, not only until the first cut (0x11f3a2e..0x11f3a41)', () => {
    const chart = parseC2s(makeSimpleC2s([
      'PROGJUDGE_AER\t2',
      'PROGJUDGE_BPM\t60',
      'BPM\t2\t192\t60',
      'HLD\t1\t0\t4\t1\t1000',
      'AIR\t3\t232\t4\t1\tHLD\tDEF',
    ], 3, 240, 60));
    const kept = chart.judgeTicks.filter(t => t.category === 'HOLD_TICK').map(t => t.resTick - 384);
    // The entry at 384 is cut under the longer interval, yet 768 stays.
    expect(kept).toEqual([768]);
  });

  it('consumes an AER-disabled keep before a due relay (0x11f3a32, 0xc325f9, 0xc3269f)', () => {
    const chart = parseC2s(makeSimpleC2s([
      'PROGJUDGE_AER\t2',
      'BPM\t1\t120\t120',
      'SLD\t1\t0\t4\t1\t126\t4\t1\tSLD',
      'SLD\t1\t126\t4\t1\t98\t4\t1\tSLD',
      'AIR\t1\t224\t4\t1\tSLD\tDEF',
    ], 3, 240));
    expect(chart.judgeCounts).toMatchObject({ tap: 1, sld: 1, air: 1, all: 3 });
    expect(chart.judgeTicks.filter(t => t.category === 'SLIDE_TICK').map(t => t.resTick)).toEqual([510]);
    expect(chart.notes[0].disabledKeepMsec?.map(ms => Math.round(ms / MS_PER_FRAME * 8) / 8))
      .toEqual([75, 95.625, 110.625, 111.25]);

    const engine = new SimulationEngine(chart, { mode: 'play' });
    const touch = (frame: number) => ({ ...emptyInput(frame), touch: { lanesMask: 16, pressMask: 0 } });
    const play = () => {
      engine.step(59, emptyInput(59));
      engine.step(60, touch(60));
      engine.step(65, emptyInput(65));
      engine.step(66, touch(66));
      expect(engine.step(81, touch(81)).judgeEvents).toHaveLength(0);
      expect(engine.step(82, touch(82)).judgeEvents).toMatchObject([
        { category: 'SLIDE_TICK', grade: JudgeGrade.JUSTICE_HEAVEN },
      ]);
    };
    play();
    engine.step(150, emptyInput(150));
    expect(engine.verifyReplay(engine.exportReplay()).valid).toBe(true);
    engine.seek(80);
    expect(engine.step(81, touch(81)).judgeEvents).toMatchObject([
      { category: 'SLIDE_TICK', grade: JudgeGrade.JUSTICE_HEAVEN },
    ]);
    engine.reset();
    play();
  });
});
