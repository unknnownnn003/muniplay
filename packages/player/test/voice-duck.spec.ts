import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => vi.unstubAllGlobals());

it('ducks SE during a delayed award line, keeping Music and Voice outside that bus', async () => {
  const node = () => ({
    gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelAndHoldAtTime: vi.fn() },
    connect: vi.fn((n: unknown) => n),
  });
  const gains: ReturnType<typeof node>[] = [];
  const sources: ReturnType<typeof source>[] = [];
  const source = () => ({ connect: (n: unknown) => n, start: vi.fn(), stop: vi.fn(), onended: () => {} });
  vi.stubGlobal('AudioContext', class {
    destination = {};
    state = 'running';
    currentTime = 0;
    createGain() { const g = node(); gains.push(g); return g; }
    createBufferSource() { const s = source(); sources.push(s); return s; }
    async decodeAudioData() { return { duration: 2 }; }
    async close() {}
  });
  const engine = new AudioEngine();
  await engine.unlock();
  vi.spyOn(engine.getSeBank(), 'getCueEntry').mockReturnValue({ buffer: { duration: 1 } as AudioBuffer, gain: 1 });
  engine.playCue('tap', DEFAULT_PLAY_OPTIONS);
  engine.playCue('resultAllJustice', DEFAULT_PLAY_OPTIONS, 0.05);
  const [music, master, duck, tap, voice] = gains;
  expect(music.connect).not.toHaveBeenCalledWith(duck);
  expect(duck.connect).toHaveBeenCalledWith(master);
  expect(tap.connect).toHaveBeenCalledWith(duck);
  expect(voice.connect).toHaveBeenCalledWith(master);
  expect(duck.gain.setValueAtTime.mock.calls).toEqual([[1, 0.05], [0.9, 1.05]]);
  expect(duck.gain.linearRampToValueAtTime.mock.calls).toEqual([[1, 0.05], [0.9, 0.1], [1, 1.1]]);
  expect(await engine.playSystemVoice(new ArrayBuffer(1))).toBe(true);
  expect(sources[1].stop).toHaveBeenCalledOnce();
  sources[1].onended();
  expect(duck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 2.05);
  engine.stop();
  expect(sources[2].stop).toHaveBeenCalledOnce();
  expect(duck.gain.cancelAndHoldAtTime).toHaveBeenCalledTimes(3);
  expect(duck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0.05);
  engine.dispose();
});
