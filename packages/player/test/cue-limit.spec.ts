import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS as opts, type SeEvent } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => { vi.restoreAllMocks(); });

async function setup() {
  const audio = new AudioEngine();
  const stops: ReturnType<typeof vi.fn>[] = [];
  audio['ctx'] = {
    state: 'running', currentTime: 1,
    createBufferSource() {
      const stop = vi.fn();
      stops.push(stop);
      return { connect: (n: unknown) => n, start() {}, stop };
    },
    createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
  } as unknown as AudioContext;
  const sample = { duration: 3, length: 144000, sampleRate: 48000, numberOfChannels: 2, getChannelData() {} } as unknown as AudioBuffer;
  await audio.loadCustomSePack({ flick: sample, count: sample, guideBeat: sample });
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  return { audio, stops };
}

it('shares the sample but keeps independent CueIds 97, 98 and 99 on a chord and retrigger', async () => {
  const { audio, stops } = await setup();
  const event = (grade: SeEvent['grade']): SeEvent => ({ kind: 'FLICK', grade, frame: 100, lane: 0 });
  audio.playSeEvents([event(1), event(2), event(3), event(4)], opts);
  expect(stops).toHaveLength(3);
  audio.playSeEvents([event(2)], opts);
  expect(stops.map(stop => stop.mock.calls.length)).toEqual([0, 1, 0, 0]);
  audio.playSeEvents([event(2)], { ...opts, flickSeVolume: 0 });
  expect(stops).toHaveLength(4);
});

it('keeps count tails across steps on channel 17 while guide retriggers replace cue 44', async () => {
  const { audio, stops } = await setup();
  for (const frame of [1, 31]) {
    const count: SeEvent = { kind: 'COUNT_IN', frame, lane: 0 };
    audio.playSeEvents([count, count, { ...count, kind: 'GUIDE' }], opts);
  }
  expect(stops.map(stop => stop.mock.calls.length)).toEqual([0, 1, 0, 0]);
});
