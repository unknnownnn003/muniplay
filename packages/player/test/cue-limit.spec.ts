import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS as opts, type SeEvent } from '@muniplay/core';
import { cueTracks } from '../src/audio/synth-se.js';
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

it('counts parallel wave tracks but only one selected timbre or rotating loop', () => {
  expect(cueTracks('/audio/se/se_air_cut_up.audio.json?v=1')).toBe(3);
  expect(cueTracks('se_air_cut_break.audio.json')).toBe(2);
  expect(cueTracks('se_touch_hold_jcritical.audio.json')).toBe(2);
  expect(cueTracks('se_touch_hold_loop.audio.json')).toBe(1);
  expect(cueTracks('custom.wav')).toBe(1);
});

it('checks 152 before replacing a cue, counting tails until release or natural end', async () => {
  const { audio, stops } = await setup();
  const play = () => audio.playCue('guideBeat', opts);
  for (let i = 0; i < 153; i++) play();
  expect(stops).toHaveLength(152);
  expect(stops[151]).not.toHaveBeenCalled();
  Object.assign(audio['ctx']!, { currentTime: 1.01 });
  play();
  expect(stops).toHaveLength(153);
  expect(stops[151]).toHaveBeenCalledOnce();
  for (let i = 0; i < 151; i++) audio.playCue('count', opts);
  Object.assign(audio['ctx']!, { currentTime: 4.02 });
  play();
  expect(stops).toHaveLength(304);
});

it('admits a three-track start at 151 and steals the oldest wave only', async () => {
  const { audio, stops } = await setup();
  for (let i = 0; i < 151; i++) audio.playCue('count', opts);
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockReturnValue({
    buffer: { duration: 1 } as AudioBuffer, gain: 1, tracks: 3,
  });
  audio.playCue('airUp', opts);
  audio.playCue('airUp', opts);
  expect(stops).toHaveLength(152);
  expect(stops[0]).toHaveBeenCalledWith(1);
  expect(stops[1]).not.toHaveBeenCalled();
  expect(stops[151]).not.toHaveBeenCalled();
});
