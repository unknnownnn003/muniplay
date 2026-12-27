import { expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/audio/audio-engine.js';

it.each([0, -600])('starts a 20 ms Music envelope at the first sample for offset %i', async offset => {
  const engine = new AudioEngine();
  const attack = {
    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
  };
  const source = () => ({ playbackRate: {}, connect: vi.fn(), start: vi.fn(), stop() {}, disconnect() {} });
  const first = source();
  const seek = source();
  const ctx = {
    currentTime: 5, state: 'running', destination: {},
    createBufferSource: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(seek),
    createGain: vi.fn(() => attack), decodeAudioData: async () => ({ duration: 4 }),
  };
  engine['ctx'] = ctx as unknown as AudioContext;
  vi.spyOn(engine.getSeBank(), 'isReady').mockReturnValue(true);
  const clock = vi.spyOn(engine['clock'], 'startAudioContext');
  await engine.loadBgm(new ArrayBuffer(8));
  engine.setMusicOffsetMs(offset);
  await engine.play(0);
  const onset = 5.01 - offset / 1000;
  expect(clock).toHaveBeenCalledWith(0, ctx, 5.01);
  expect(first.start).toHaveBeenCalledWith(onset, 0);
  expect(first.connect).toHaveBeenCalledWith(attack);
  expect(attack.connect).toHaveBeenCalledWith(ctx.destination);
  expect(attack.gain.setValueAtTime).toHaveBeenCalledWith(0, onset);
  expect(attack.gain.linearRampToValueAtTime.mock.calls).toEqual([[1, onset + .020]]);
  await engine.play(2000);
  expect(seek.connect).toHaveBeenCalledWith(ctx.destination);
  expect(ctx.createGain).toHaveBeenCalledOnce();
});
