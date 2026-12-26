import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => { vi.restoreAllMocks(); });

it('cycles rapid starts independently per loop cue, including the 30 ms boundary', () => {
  const audio = new AudioEngine();
  const starts: number[] = [];
  const ctx = {
    currentTime: 0, state: 'running',
    createBufferSource: () => ({
      connect: (node: unknown) => node, stop() {},
      start(when: number) { starts.push(Math.round(1000 * (when - ctx.currentTime))); },
    }),
    createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
  };
  audio['ctx'] = ctx as unknown as AudioContext;
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockReturnValue({ gain: 1, buffer: {} as AudioBuffer });
  const random = vi.spyOn(Math, 'random').mockReturnValue(.5);
  function update(t: number, key: number) {
    ctx.currentTime = t;
    audio.updateLoopVoices({
      holdLoopActive: true, slideLoopActive: true, airHoldLoopActive: true,
      holdLoopKeys: [key, 100], holdLoopSlides: [0, 1], airHoldLoopKeys: [100],
    }, DEFAULT_PLAY_OPTIONS);
  }
  update(1, 1);
  update(1.03, 2);
  update(1.04, 2);
  update(1.06, 3);
  update(1.07, 4);
  update(1.08, 5);
  update(1.110001, 6);
  random.mockReturnValueOnce(0).mockReturnValueOnce(.999);
  update(1.12, 7);
  update(1.13, 8);
  expect(starts).toEqual([0, 0, 0, 10, 20, 30, 0, 0, 9, 21]);
  expect(random).toHaveBeenCalledTimes(5);
});
