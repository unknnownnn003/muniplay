import { expect, it } from 'vitest';
import { SimulationEngine, parseC2s, serializeReplay, verifySerializedReplay } from '@muniplay/core';

const chart = (body: string) => parseC2s('BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\n' + body);
const taps = chart('TAP\t1\t0\t0\t2\nTAP\t2\t0\t0\t2');
const sample = (frame: number, lanesMask = 0) => ({ frame, touch: { lanesMask, pressMask: 0 }, air: {} });

it.each([120, 120.5])('replays both same-time Flick samples at display frame %s', frame => {
  const c = chart('FLK\t1\t0\t4\t4\tL');
  const e = new SimulationEngine(c, { mode: 'play' });
  e.step(120, sample(120, 16));
  e.step(120, sample(120, 32));
  e.step(131, sample(131));
  const replay = e.exportReplay();
  expect(replay.expectedScore).toBe(1_010_000);
  expect(e.verifyReplay(replay).valid).toBe(true);
  const player = new SimulationEngine(c, { mode: 'replay', replay });
  player.step(frame);
  expect(player.step(131).snapshot.score).toBe(replay.expectedScore);
  expect(player.seek(131).score).toBe(replay.expectedScore);
});

it('records empty steps that interrupt Mine contact', () => {
  const e = new SimulationEngine(chart('MNE\t1\t0\t4\t4'), { mode: 'play', playOptions: { judgePreset: 'lv1' } });
  e.step(118);
  e.step(119, sample(119, 16));
  e.step(119.5);
  e.step(120.25, sample(120.25, 16));
  e.step(121);
  const replay = e.exportReplay();
  expect(replay.inputs.map(x => x.frame)).toEqual([118, 119, 119.5, 120.25, 121]);
  expect(replay.expectedScore).toBe(1_010_000);
  expect(e.verifyReplay(replay).valid).toBe(true);
});

// v1 exports from 5bab6ec. Freeze the expected judgements independently of today's engine.
it.each([
  [{ offsetB: 2 }, 118, 238, 2],
  [{ offsetA: 2 }, 120, 240, 2],
  [{ trackSkip: 'S' }, 130, 240, 1],
] as const)('verifies legacy clock and advisory skip settings %j', (options, first, second, hits) => {
  const press = (frame: number) => ({ frame, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
  const json = JSON.stringify({
    version: 1, options: { inputRateHz: 60, applyOffsetA: true, ...options },
    inputs: [press(first), sample(140), press(second), sample(260)],
    expectedScore: hits * 505_000, expectedMaxCombo: hits, expectedCounts: { jhv: hits, mis: 2 - hits },
  });
  expect(verifySerializedReplay(taps, json).valid).toBe(true);
});

it('checks recorded FAST/LATE counts and accepts legacy omissions', () => {
  const e = new SimulationEngine(taps, { mode: 'play' });
  e.step(121.4, { ...sample(121.4, 1), touch: { lanesMask: 1, pressMask: 1 } });
  e.step(130);
  e.step(240, { ...sample(240, 1), touch: { lanesMask: 1, pressMask: 1 } });
  e.step(260);
  const replay = e.exportReplay();
  expect(replay.expectedCounts.late).toBe(1);
  expect(verifySerializedReplay(taps, serializeReplay(replay)).valid).toBe(true);
  for (const key of ['fast', 'late'] as const) {
    const bad = { ...replay, expectedCounts: { ...replay.expectedCounts, [key]: 3 } };
    expect(verifySerializedReplay(taps, serializeReplay(bad)).valid).toBe(false);
  }
  const old = { ...replay, expectedCounts: { ...replay.expectedCounts, fast: undefined, late: undefined } };
  expect(verifySerializedReplay(taps, serializeReplay(old)).valid).toBe(true);
});

it('rejects verification that would need excessive synthetic tail samples', () => {
  const e = new SimulationEngine(taps, { mode: 'play' });
  e.step(260);
  const replay = e.exportReplay();
  replay.inputs[0].frame = -10_000_000;
  expect(e.verifyReplay(replay)).toMatchObject({
    valid: false, mismatchReason: expect.stringContaining('frame budget'),
  });
});

it('stops verification at recorded skill death', () => {
  const e = new SimulationEngine(taps, { mode: 'play', skill: {
    id: '990001', name: 'loss', category: 'Test', maxLv: 1,
    substances: [{ type: 3, deathPenalty: { enableLostScoreNum: true, lostScoreNum: 255_000 } }],
  } });
  expect(e.step(130, sample(130)).snapshot.skillFailed).toBe(true);
  const replay = e.exportReplay();
  expect(replay.expectedCounts.mis).toBe(1);
  expect(verifySerializedReplay(taps, serializeReplay(replay)).valid).toBe(true);
});

it.each([
  ['TAP\t1\t0\t4\t1', 126],
  ['FLK\t1\t0\t4\t1\tR', 125],
])('keeps the no-input finish frame across a tail seek for %s', (note, finishFrame) => {
  const e = new SimulationEngine(chart(note), { mode: 'play' });
  for (let frame = 0; frame <= finishFrame; frame++) e.step(frame);
  expect(e.getSnapshot()).toMatchObject({ finishFrame, counts: { mis: 1 } });
  expect(e.seek(finishFrame + 66)).toMatchObject({ finishFrame, finished: true, judgedCount: 0 });
  expect(e.exportReplay().inputs).toHaveLength(0);
});

it('keeps the final AIR deadline open and restores its age on a later unscored seek', () => {
  const c = chart('TAP\t1\t0\t0\t4\nAIR\t1\t0\t0\t4\tTAP\tDEF');
  const e = new SimulationEngine(c, { mode: 'play' });
  expect(e.seek(132)).toMatchObject({ finished: false, judgedCount: 0 });
  expect(e.step(138).snapshot.finished).toBe(false);
  expect(e.step(139).snapshot).toMatchObject({ finishFrame: 139, judgedCount: 1 });
  expect(e.seek(205)).toMatchObject({ finishFrame: 139, score: 0, judgedCount: 0 });
  const tail = e.step(206);
  expect(tail.seEvents).toHaveLength(0);
  expect(tail.judgeEvents).toHaveLength(0);
  expect(e.exportReplay().inputs.map(x => x.frame)).toEqual([206]);
  expect(e.seek(0).finishFrame).toBeUndefined();
});

it('does not add misses before a practice seek', () => {
  const e = new SimulationEngine(taps, { mode: 'play' });
  e.seek(200);
  e.step(240, sample(240, 1));
  e.step(260, sample(260));
  const replay = e.exportReplay();
  expect(replay.expectedCounts).toMatchObject({ jhv: 1, mis: 0 });
  expect(verifySerializedReplay(taps, serializeReplay(replay)).valid).toBe(true);
});

it.each(['speed', 'applyDcm'] as const)('replays Hold admission across a mid-run %s change', key => {
  const c = chart('DCM\t1\t0\t384\t4\nHLD\t1\t0\t4\t1\t192');
  const e = new SimulationEngine(c, { mode: 'play', playOptions: { speed: 6, applyDcm: false } });
  for (let f = 0; f <= 196; f++) {
    if (f === 110) e.updateOptions(key === 'speed' ? { speed: 'SONIC' } : { applyDcm: true });
    e.step(f, sample(f, f >= 80 ? 16 : 0));
  }
  const replay = e.exportReplay();
  expect(replay.expectedCounts.jhv).toBeGreaterThan(0);
  expect(verifySerializedReplay(c, serializeReplay(replay)).actualScore).toBe(replay.expectedScore);
  const p = new SimulationEngine(c, { mode: 'replay', replay });
  expect(p.step(196).snapshot.score).toBe(replay.expectedScore);
  expect(p.seek(196).score).toBe(replay.expectedScore);
});
