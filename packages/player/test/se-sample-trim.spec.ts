import { afterEach, expect, it, vi } from 'vitest';
import { AudioEngine, type SePackManifestCueEntry } from '../src/audio/audio-engine.js';

afterEach(() => vi.unstubAllGlobals());

const native = {
  originalSampleCount: 8, sourceSampleRate: 48000, encoderDelaySamples: 4, encoderPaddingSamples: 2,
};

function fakeBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  const data = Array.from({ length: channels }, (_, ch) =>
    Float32Array.from({ length }, (_, i) => ch * length + i));
  return { length, sampleRate, numberOfChannels: channels, duration: length / sampleRate,
    getChannelData: (channel: number) => data[channel] } as AudioBuffer;
}

it.each([
  { name: 'untrimmed MP3', length: 14, rate: 48000, trim: native, start: 4, count: 8 },
  { name: 'gapless decode', length: 8, rate: 48000, trim: native, start: 0, count: 8 },
  { name: 'decoder removed the delay alone', length: 10, rate: 48000, trim: native, start: 0, count: 8 },
  { name: 'decoder removed the end alone', length: 12, rate: 48000, trim: native, start: 4, count: 8 },
  { name: 'resampled MP3', length: 28, rate: 96000, trim: native, start: 8, count: 16 },
  { name: 'resampled gapless decode rounded up', length: 8, rate: 44100, trim: native, start: 0, count: 7 },
  { name: 'padded loop with gapless decode', length: 14, rate: 48000, trim: { ...native, loopPaddingSamples: 3 }, start: 3, count: 8 },
  { name: 'padded loop with untrimmed decode', length: 20, rate: 48000, trim: { ...native, loopPaddingSamples: 3 }, start: 7, count: 8 },
  { name: 'decoder removed the delay alone, resampled and rounded down', length: 21, rate: 22050,
    trim: { originalSampleCount: 31, sourceSampleRate: 44100, encoderDelaySamples: 20, encoderPaddingSamples: 13 }, start: 0, count: 16 },
  { name: 'decoder removed the delay alone, resampled and rounded up', length: 90, rate: 88200,
    trim: { originalSampleCount: 31, sourceSampleRate: 44100, encoderDelaySamples: 20, encoderPaddingSamples: 13 }, start: 0, count: 62 },
  { name: 'legacy cue', length: 14, rate: 48000, trim: {}, start: 0, count: 14 },
])('loads $name with sample-aligned cues', async ({ length, rate, trim, start, count }) => {
  const original = fakeBuffer(2, length, rate);
  const createBuffer = vi.fn(fakeBuffer);
  const audio = new AudioEngine();
  audio['ctx'] = { decodeAudioData: vi.fn(async () => original), createBuffer } as unknown as AudioContext;
  const entry: SePackManifestCueEntry = { file: 'test.audio.json', ...trim };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/se-manifest.json')
    ? { ok: true, json: async () => ({ files: { airup: entry } }) }
    : { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));

  expect(await audio.loadSePackManifest('/se-manifest.json')).toBe(true);
  const cue = audio.getSeBank().getCueEntry('airUp')!;
  expect(cue.buffer.length).toBe(count);
  expect(cue.buffer.sampleRate).toBe(rate);
  for (let ch = 0; ch < 2; ch++) {
    expect(cue.buffer.getChannelData(ch)).toEqual(original.getChannelData(ch).slice(start, start + count));
  }
  if (length === count) {
    expect(cue.buffer).toBe(original);
    expect(createBuffer).not.toHaveBeenCalled();
  }
});
