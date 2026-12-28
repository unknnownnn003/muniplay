import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS as options } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture() {
  const audio = new AudioEngine();
  let active = 0;
  audio['ctx'] = {
    state: 'running', currentTime: 0, close: async () => {},
    decodeAudioData: async (bytes: ArrayBuffer) => ({ duration: new Uint8Array(bytes)[0] }),
    createBufferSource: () => ({
      playbackRate: {}, connect: (node: unknown) => node, start() { active++; }, stop() { active--; },
    }),
    createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
  } as unknown as AudioContext;
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  return { audio, active: () => active };
}

it.each(['replace', 'dispose'])('ignores late BGM and releases owned URLs after %s', async action => {
  const { audio } = fixture();
  const pending = new Map<string, (response: Response) => void>();
  vi.stubGlobal('fetch', (key: string) => new Promise<Response>(resolve => pending.set(key, resolve)));
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const old = audio.loadBgm('old');
  if (action === 'replace') {
    const next = audio.loadBgm('new');
    pending.get('new')!(new Response(Uint8Array.of(2)));
    await next;
  } else audio.dispose();
  pending.get('old')!(new Response(Uint8Array.of(1)));
  await old;
  expect(audio.getDurationMs()).toBe(action === 'replace' ? 2000 : 0);
  expect(audio.hasBgm()).toBe(action === 'replace');
  audio.dispose();
  expect(create).toHaveBeenCalledTimes(action === 'replace' ? 1 : 0);
  expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
});

it('applies wave offset to both live and rebuilt A–B loops', async () => {
  const { audio } = fixture();
  await audio.loadBgm(Uint8Array.of(10).buffer);
  audio.setMusicOffsetMs(300);
  await audio.play(1000);
  audio.setLoopRange(1000, 2000);
  const live = audio['bufferSource'];
  await audio.play(1000);
  expect(audio['bufferSource']).not.toBe(live);
  for (const src of [live, audio['bufferSource']]) expect(src).toMatchObject({ loopStart: 1.3, loopEnd: 2.3 });
  audio.dispose();
});

it('keeps the previous audio until a replacement decodes successfully', async () => {
  const { audio } = fixture();
  await audio.loadBgm(Uint8Array.of(10).buffer);
  await audio.play(2300);
  const pausedMs = audio.pause();
  const decode = vi.spyOn(audio.getAudioContext()!, 'decodeAudioData')
    .mockRejectedValueOnce(new Error('bad audio'));
  await expect(audio.loadBgm(Uint8Array.of(2).buffer)).rejects.toThrow('bad audio');
  expect(audio.hasBgm()).toBe(true);
  expect(audio.getDurationMs()).toBe(10_000);
  expect(audio.getMediaMs()).toBe(pausedMs);

  await audio.loadBgm(Uint8Array.of(4).buffer);
  expect(decode).toHaveBeenCalledTimes(2);
  expect(audio.getDurationMs()).toBe(4000);
  audio.dispose();
});

it('leaves the existing audio installed when a chart is superseded during decoding', async () => {
  const { audio } = fixture();
  await audio.loadBgm(Uint8Array.of(10).buffer);
  const request = new AbortController();
  let finishDecode!: (buffer: AudioBuffer) => void;
  const decode = vi.spyOn(audio.getAudioContext()!, 'decodeAudioData').mockImplementationOnce(
    () => new Promise(resolve => { finishDecode = resolve; }),
  );
  const loading = audio.loadBgm(Uint8Array.of(8).buffer, request.signal);
  expect(decode).toHaveBeenCalledOnce();
  request.abort();
  finishDecode({ duration: 8 } as AudioBuffer);
  await loading;
  expect(audio.getDurationMs()).toBe(10_000);
  audio.dispose();
});

it('stops ground and AirHold sources on category or master mute', () => {
  const { audio, active } = fixture();
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockReturnValue({ gain: 1, buffer: {} as AudioBuffer });
  const state = { holdLoopActive: true, slideLoopActive: false, airHoldLoopActive: true };
  audio.updateLoopVoices(state, options);
  expect(active()).toBe(2);
  audio.updateLoopVoices(state, { ...options, slideHoldSeVolume: 0, airSeVolume: 0 });
  expect(active()).toBe(0);
  audio.updateLoopVoices(state, options);
  expect(active()).toBe(2);
  audio.setMasterSeVolume(0);
  audio.updateLoopVoices(state, options);
  expect(active()).toBe(0);
  audio.dispose();
});
