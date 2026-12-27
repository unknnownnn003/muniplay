import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, SimulationEngine, parseC2s, type SeEvent } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';
import { getCueOptionGain } from '../src/audio/synth-se.js';

afterEach(() => { vi.unstubAllGlobals(); });

function buffer(length: number) {
  const data = new Float32Array(length);
  return { numberOfChannels: 1, sampleRate: 1000, length, duration: length / 1000, getChannelData: () => data };
}

it('derives the short body from its shared waveform once, without changing the hold or arbitrary packs', async () => {
  const hold = buffer(1000);
  const pcm = hold.getChannelData();
  pcm.fill(1);
  pcm[0] = .13;
  pcm[50] = .14 + .14 * 17 / 24;
  pcm[100] = .51 + .49 * 17 / 18;
  const ctx = { state: 'running', decodeAudioData: async () => hold, createBuffer: (_: number, n: number) => buffer(n) };
  const audio = new AudioEngine();
  audio['ctx'] = ctx as unknown as AudioContext;
  vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(8)));
  await audio.loadCustomSePack({ holdLoop: { source: '/audio/se/se_touch_hold_loop.audio.json', gain: .3 } });
  const body = audio.getSeBank().getCueEntry('tapLoopAction')!;
  expect(body.gain).toBeCloseTo(.1);
  const out = body.buffer.getChannelData(0);
  expect(out.length).toBe(550);
  expect(out[0]).toBeCloseTo(.05);
  expect(out[50]).toBeCloseTo(.2875);
  expect(out[100]).toBeCloseTo(.81);
  expect(out[300]).toBeCloseTo(.25);
  expect(pcm[300]).toBe(1);
  expect(getCueOptionGain('tapLoopAction', { ...DEFAULT_PLAY_OPTIONS, slideHoldSeVolume: 0 })).toBe(0);
  expect(getCueOptionGain('tapLoopAction', { ...DEFAULT_PLAY_OPTIONS, tapSeVolume: 0 })).toBe(1);
  await audio.loadCustomSePack({ holdLoop: { source: '/custom.wav', gain: 1 } });
  expect(audio.getSeBank().getCueEntry('tapLoopAction')).toBeNull();
});

it('issues one cue 57 for a chord, and only for non-compound Tap actions', async () => {
  const audio = new AudioEngine();
  audio['ctx'] = { state: 'running' } as AudioContext;
  await audio.loadCustomSePack({ tapLoopAction: buffer(550) as unknown as AudioBuffer });
  const play = vi.spyOn(audio, 'playCue').mockImplementation(() => {});
  const bodies = (events: readonly SeEvent[]) => {
    play.mockClear();
    audio.playSeEvents(events, DEFAULT_PLAY_OPTIONS);
    return play.mock.calls.filter(c => c[0] === 'tapLoopAction').length;
  };
  expect(bodies([{ kind: 'TAP', grade: 1, frame: 0, lane: 0 },
    { kind: 'EXTAP', grade: 4, frame: 0, lane: 8 }])).toBe(1);
  expect(bodies([{ kind: 'TAP_MISS', grade: 0, frame: 1, lane: 0 }])).toBe(0);
  const sim = new SimulationEngine(parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t0\t4\t192\nHLD\t2\t0\t0\t4\t12\nTAP\t3\t0\t0\t4'));
  expect(bodies(sim.step(120).seEvents)).toBe(0);
  expect(bodies(sim.step(240).seEvents)).toBe(1);
  expect(bodies(sim.step(360).seEvents)).toBe(1);
});
