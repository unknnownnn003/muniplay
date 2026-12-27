import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS as options } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => { vi.restoreAllMocks(); });

function setup() {
  const audio = new AudioEngine();
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  let finish!: () => void;
  const ctx = {
    state: 'running', currentTime: 1, close: async () => {},
    decodeAudioData: () => new Promise(resolve => { finish = () => resolve({ duration: 1 }); }),
    createBufferSource() {
      const src = { connect: (n: unknown) => n, start: vi.fn(), stop: vi.fn() };
      sources.push(src);
      return src;
    },
    createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
  };
  audio['ctx'] = ctx as unknown as AudioContext;
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockReturnValue({
    gain: 1, buffer: { duration: 1 } as AudioBuffer, releaseSec: 0.5,
  });
  return { audio, ctx, sources, finish: () => finish() };
}

it.each(['pause', 'seek', 'replace', 'award', 'dispose'])('rejects a stale preview decoded after %s', async action => {
  const { audio, sources, finish } = setup();
  const pending = audio.playSystemVoice(new ArrayBuffer(1));
  if (action === 'pause') audio.pause();
  if (action === 'seek') audio.seek(3000);
  if (action === 'replace') await audio.loadBgm(null);
  if (action === 'dispose') audio.dispose();
  if (action === 'award') audio.playCue('resultAllJustice', options);
  finish();
  expect(await pending).toBe(false);
  expect(sources.length).toBe(Number(action === 'award'));
  if (action === 'award') expect(sources[0].stop).not.toHaveBeenCalled();
  audio.dispose();
});

it.each(['pause', 'seek', 'stop'] as const)('cancels pending AIR and award starts on %s before release tails', action => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const { audio, sources, ctx } = setup();
  audio['playing'] = true;
  audio.updateLoopVoices({ holdLoopActive: false, slideLoopActive: false, airHoldLoopActive: true,
    airHoldLoopKeys: [4, 5], airHoldLoopLevels: [1, 1] }, options);
  audio.playCue('resultFullCombo', options, 0.05);
  ctx.currentTime += 0.004;
  if (action === 'seek') audio.seek(3000);
  else audio[action]();
  expect(sources).toHaveLength(3);
  expect(sources[0].stop).toHaveBeenCalledWith(ctx.currentTime + 0.5);
  for (const source of sources.slice(1)) {
    expect(source.stop.mock.calls[0][0]).toBeLessThanOrEqual(source.start.mock.calls[0][0]);
  }
  audio.dispose();
});

it('releases an already sounding preview even when seeking a paused transport', async () => {
  const { audio, sources, finish } = setup();
  const pending = audio.playSystemVoice(new ArrayBuffer(1));
  finish();
  expect(await pending).toBe(true);
  audio.seek(3000);
  expect(sources[0].stop).toHaveBeenCalledOnce();
  audio.dispose();
});
