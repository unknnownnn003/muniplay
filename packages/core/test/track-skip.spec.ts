import { expect, it } from 'vitest';
import { JudgeGrade as G, ScoreTracker, SimulationEngine, parseC2s } from '@muniplay/core';

it('does not skip when the ceiling equals BEST or there is no previous record', () => {
  const s = new ScoreTracker(2, 200);
  s.record(G.ATTACK, 'LATE', 'TAP', 100);
  expect(s.isTrackSkipped('BEST')).toBe(false);
  expect(s.isTrackSkipped('BEST', 755000)).toBe(false);
  expect(s.isTrackSkipped('BEST', 755001)).toBe(true);
});

it.each(['BEST', 'S'] as const)('stops at the failing judgement and clears final gauge for %s', trackSkip => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t1\t0\t4\t2');
  const e = new SimulationEngine(chart, { mode: 'play', playOptions: { trackSkip, trackSkipBestScore: 900000 } });
  const r = e.step(115.5, { frame: 115.5, touch: { lanesMask: 17, pressMask: 17 }, air: {} });
  expect(r.judgeEvents).toHaveLength(1);
  expect(r.seEvents.some(e => e.kind === 'SKILL_PENALTY')).toBe(false);
  expect(r.snapshot).toMatchObject({ judgedCount: 1, finished: true, trackSkipped: true, gaugePoints: 0 });
  expect(r.snapshot.rawGaugePoints).toBeGreaterThan(0);
  expect(e.step(130).judgeEvents).toHaveLength(0);
});

it('latches the first terminal frame, even on late inputs and clears it on seek', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t1\t0\t4\t2');
  const e = new SimulationEngine(chart, { mode: 'play', playOptions: { trackSkip: 'SS' } });
  const r = e.step(150.25);
  expect(r.snapshot.finishFrame).toBe(150.25);
  const tail = e.step(163);
  expect(tail.snapshot).toMatchObject({ finishFrame: 150.25, curFrame: 163, lamp: 'NONE', judgedCount: 1 });
  expect(tail.seEvents).toHaveLength(0);
  expect(tail.judgeEvents).toHaveLength(0);
  expect(e.seek(0).finishFrame).toBeUndefined();
});

it.each(['FC', 'S'] as const)('death wins over a previous advisory flag or concurrent %s skip', mode => {
  const chart = parseC2s('BPM\t0\t0\t120\n' +
    Array.from({ length: 12 }, (_, i) => 'TAP\t' + (i + 1) + '\t0\t0\t2').join('\n'));
  const e = new SimulationEngine(chart, { mode: 'play', skill: '104003', playOptions: { trackSkip: 'FC' } });
  e.step(9 * 120 + 30);
  expect(e.getSnapshot()).toMatchObject({ trackSkipped: true, skillFailed: false });
  e.updateOptions({ trackSkip: mode });
  const r = e.step(10 * 120 + 30);
  expect(r.snapshot).toMatchObject({ skillFailed: true, trackSkipped: false, judgedCount: 10 });
  expect(r.seEvents.filter(ev => ev.kind === 'SKILL_PENALTY')).toHaveLength(1);
});
