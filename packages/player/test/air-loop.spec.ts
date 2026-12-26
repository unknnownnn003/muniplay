import { expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, SimulationEngine, parseC2s } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

it.each([
  'AHD\t1\t0\t6\t4\tCHR\t192\tDEF',
  'ASD\t1\t0\t6\t4\tCHR\t5.0\t192\t8\t4\t6.0\tDEF',
])('keeps one advancing source across short and long Air gaps for %s', line => {
  const chart = parseC2s('BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\nCHR\t1\t0\t6\t4\tUP\n' + line);
  const sim = new SimulationEngine(chart, { mode: 'play' });
  const audio = new AudioEngine();
  const start = vi.fn(), stop = vi.fn(), setValueAtTime = vi.fn();
  audio['ctx'] = {
    currentTime: 0, state: 'running',
    createBufferSource: () => ({ connect: (node: unknown) => node, start, stop }),
    createGain: () => ({ connect() {}, gain: { setValueAtTime, linearRampToValueAtTime() {} } }),
  } as unknown as AudioContext;
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockReturnValue({ gain: 1, buffer: {} as AudioBuffer });
  function step(frame: number, height: number) {
    const { snapshot } = sim.step(frame, { frame, touch: { lanesMask: 0, pressMask: 0 }, air: { height } });
    audio.updateLoopVoices(snapshot, DEFAULT_PLAY_OPTIONS);
    return snapshot;
  }
  for (let f = 110; f <= 130; f++) step(f, f >= 120 ? 100 : 65);
  const saved = sim.getSnapshot();
  expect(step(142, 65).airHoldLoopActive).toBe(false);
  expect(setValueAtTime.mock.calls.map(c => c[0])).toEqual([1]);
  expect(step(142.5, 65).airHoldLoopLevels![0]).toBe(0);
  expect(saved.airHoldLoopLevels![0]).toBe(1);
  step(143, 100);
  expect(setValueAtTime.mock.calls.map(c => c[0])).toEqual([1, 0, 1]);
  expect(start).toHaveBeenCalledOnce();
  for (let f = 144; f < 196; f++) step(f, 100);
  expect(stop).not.toHaveBeenCalled();
  step(196, 100);
  expect(stop).toHaveBeenCalledOnce();
  expect(sim.seek(180).airHoldLoopLevels![0]).toBe(0);
});
