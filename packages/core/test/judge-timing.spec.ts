import { expect, it } from 'vitest';
import { JUDGE_TIMING_PRESETS as P, JudgeGrade as G, SimulationEngine, evaluateTapWindow, parseC2s } from '@muniplay/core';

it('includes the fast edge and excludes the late edge at each grade', () => {
  const out = { grade: G.GUILTY, timingSide: 'NONE' as const };
  for (const win of [P.normal.TAP.HARD, P.lv1.TAP.EASY]) {
    expect(evaluateTapWindow(win.FAST_MIS - 0.5, win, out)).toBe(false);
    for (const [frame, grade] of [
      [win.FAST_ATK, 1], [win.FAST_JUS, 2], [win.FAST_JCR, 3], [win.FAST_JHV, 4],
      [win.LATE_JHV, 3], [win.LATE_JCR, 2], [win.LATE_JUS, 1], [win.LATE_ATK, 0],
    ]) {
      expect(evaluateTapWindow(frame, win, out)).toBe(true);
      expect(out.grade).toBe(grade);
      expect(out.timingSide).toBe(grade === 4 ? 'NONE' : frame < 0 ? 'FAST' : 'LATE');
    }
  }
});

it('shifts centres by A+B, including half frames and strict ExTap expiry', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t4\nCHR\t1\t0\t4\t4\tUP');
  const playOptions = { offsetA: -0.5, offsetB: 1.5, judgePreset: 'lv1' as const };
  const e = new SimulationEngine(chart, { mode: 'play', playOptions });
  const press = (frame: number) => e.step(frame, { frame, touch: { lanesMask: 17, pressMask: 17 }, air: {} });
  expect(press(116).judgeEvents).toHaveLength(0);
  expect(press(116.5).judgeEvents.map(x => x.grade)).toEqual([1, 4]);
  e.reset();
  expect(press(121).judgeEvents.map(x => x.grade)).toEqual([4, 4]);
  e.reset();
  expect(press(125.5).judgeEvents.map(x => x.grade)).toEqual([0, 0]);
});
