import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, parseC2s } from '@muniplay/core';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => { vi.useRealTimers(); });

async function setup(music: boolean) {
  vi.useFakeTimers();
  const audio = new AudioEngine({ clockOptions: { now: () => 0 } });
  const voices: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const ctx = {
    currentTime: 5, state: 'running', baseLatency: .01, outputLatency: .04,
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }),
    createBufferSource() {
      const source = { start: vi.fn(), stop: vi.fn(), disconnect() {}, playbackRate: {}, connect: (node: unknown) => node };
      voices.push(source);
      return source;
    },
    decodeAudioData: async () => ({ duration: 10 }),
  };
  audio['ctx'] = ctx as unknown as AudioContext;
  if (music) await audio.loadBgm(new ArrayBuffer(4));
  vi.spyOn(audio.getSeBank(), 'isReady').mockReturnValue(true);
  vi.spyOn(audio.getSeBank(), 'getCueEntry').mockImplementation(slot =>
    slot === 'tap' ? { buffer: { duration: .4 } as AudioBuffer, gain: 1 } : null);
  const taps = Array.from({ length: 16 }, (_, i) => 'TAP\t1\t' + i * 6 + '\t0\t2');
  audio.setPreviewChart(parseC2s(['BPM\t0\t0\t120', ...taps, 'TAP\t1\t0\t4\t2'].join('\n')), DEFAULT_PLAY_OPTIONS);
  await audio.play(1975);
  if (music) expect(voices.shift()!.start).toHaveBeenCalledWith(5.01, 1.975);
  return { audio, ctx, voices };
}

it.each([true, false])('keeps dense taps separate without a render callback (music %s)', async music => {
  const { audio, ctx, voices } = await setup(music);
  expect(voices.length).toBeGreaterThan(2);
  const starts = () => voices.map(v => Number(v.start.mock.calls[0][0]));
  expect(starts()[0]).toBeCloseTo(5.01 + 1 / 60, 5);
  expect(voices[0].stop.mock.calls[0][0]).toBeGreaterThanOrEqual(starts()[1]);
  ctx.currentTime += .09;
  vi.advanceTimersByTime(90);
  const times = starts();
  expect(times.length).toBeGreaterThan(5);
  for (let i = 1; i < times.length; i++) {
    expect(times[i] - times[i - 1]).toBeGreaterThan(.028);
    expect(times[i] - times[i - 1]).toBeLessThan(.034);
  }
  audio.pause();
  expect(voices.at(-1)!.stop).toHaveBeenLastCalledWith(ctx.currentTime);
  expect(vi.getTimerCount()).toBe(0);
});

it('holds once for device latency, runs at 1x and drops expired attacks after a long stall', async () => {
  const { audio, ctx, voices } = await setup(true);
  for (const t of [30, 80, 102, 273]) {
    ctx.currentTime = 5 + t / 1000;
    expect(audio.update(t)).toBeCloseTo(1975 + Math.max(0, t - 60));
    expect(audio.getDiagnostics().skew).toBeCloseTo(1);
  }
  const count = voices.length;
  vi.advanceTimersByTime(273);
  expect(voices.length).toBeGreaterThan(count);
  for (const v of voices.slice(count)) expect(v.start.mock.calls[0][0]).toBeGreaterThanOrEqual(ctx.currentTime);
  const pending = voices.at(-1)!;
  audio.seek(4000);
  expect(pending.stop).toHaveBeenLastCalledWith(ctx.currentTime);
  expect(vi.getTimerCount()).toBe(1);
  audio.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('never rewinds a running preview when the device reports an old timestamp', async () => {
  const { audio, ctx } = await setup(true);
  ctx.currentTime = 5.2;
  const before = audio.update(200);
  ctx.outputLatency += .15;
  expect(audio.update(216)).toBeGreaterThanOrEqual(before);
  ctx.outputLatency = .04;
  ctx.currentTime = 5.232;
  expect(audio.update(232)).toBeGreaterThan(before);
  audio.stop();
});
