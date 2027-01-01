import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/audio/audio-engine.js';
import { OfflineTimeline } from '../src/audio/offline-timeline.js';
import { exportVideo } from '../src/video-export.js';

const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];

class FakeBuffer { duration = 60; }

beforeEach(() => {
  sources.length = 0;
  const param = { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} };
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('OfflineAudioContext', class {
    destination = {};
    constructor(_channels: number, readonly length: number, readonly sampleRate: number) {}
    createGain() { return { gain: param, connect: (node: unknown) => node }; }
    createBufferSource() {
      const source = { playbackRate: {}, start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), connect: (node: unknown) => node };
      sources.push(source);
      return source;
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

async function start(playbackRate: number) {
  const timeline = new OfflineTimeline(10);
  const audio = new AudioEngine({ timeline, playbackRate });
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  await audio.loadBgm(new FakeBuffer() as AudioBuffer);
  await audio.play(1000);
  return { timeline, audio };
}

it.each([0.5, 1, 2])('follows the export clock without drift at rate %s', async rate => {
  const { timeline, audio } = await start(rate);
  expect(sources[0].start).toHaveBeenCalledWith(0, 1);
  for (let step = 1; step <= 2400; step++) {
    timeline.currentTime = step / 240;
    expect(audio.update(timeline.currentTime * 1000)).toBeCloseTo(1000 + timeline.currentTime * 1000 * rate, 5);
  }
});

it('keeps the music before a stop in the mix', async () => {
  const { timeline, audio } = await start(1);
  timeline.currentTime = 4;
  audio.pause();
  expect(sources[0].stop).toHaveBeenCalledWith(4);
  expect(sources[0].disconnect).not.toHaveBeenCalled();
});

it.each([
  [{ width: 1279 }, 'width'], [{ height: 0 }, 'height'], [{ fps: 0 }, 'fps'],
  [{ startMs: 5000, endMs: 5000 }, 'endMs'], [{ startMs: NaN }, 'startMs'],
])('rejects %o', async (options, name) => {
  await expect(exportVideo({ chart: '', ...options })).rejects.toThrow(name);
});
