import { afterEach, expect, it, vi } from 'vitest';
import { parseC2s, type SimulationMode } from '@muniplay/core';
import { RESULT_RANK_FRAME, RESULT_SCORE_FRAME, ResultScreen, type IFieldRenderer } from '@muniplay/renderer';
import { MuniPlayer } from '../src/player.js';

const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2');
let player: MuniPlayer;
let raf: FrameRequestCallback;
let context: { fillText: ReturnType<typeof vi.fn> };
afterEach(() => {
  player?.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(mode: SimulationMode = 'autoplay', autoResult = true) {
  context = { fillText: vi.fn() };
  const ctx = { ...context, setTransform() {}, fillRect() {}, clearRect() {}, drawImage() {} };
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {
    style = {};
    width = 1920;
    height = 1080;
    getContext() { return ctx; }
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    raf = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const renderer = { backend: 'canvas2d', resize() {}, setChart() {}, render() {}, dispose() {} } as unknown as IFieldRenderer;
  player = new MuniPlayer(new HTMLCanvasElement(), {
    renderer, mode, autoResult, hudCanvas: new HTMLCanvasElement(),
    enableCanvasPointer: false, enableKeyboard: false,
  });
  await player.load(chart);
  return vi.spyOn(player.getAudioEngine(), 'playCue');
}

function finishNaturally() {
  player['state'] = 'playing';
  const playhead = vi.spyOn(player.getAudioEngine(), 'update');
  playhead.mockReturnValue(chart.finalMsec + 500);
  player['tickFrame'](100);
  playhead.mockReturnValue(chart.finalMsec + 20000);
  player['tickFrame'](116);
  playhead.mockRestore();
}

it('enters once after the normal flow, captures the previous best, and stops drawing on exit', async () => {
  const cues = await setup();
  player.setBestScore(0);
  const show = vi.spyOn(ResultScreen.prototype, 'show');
  player.on('ended', () => player.setBestScore(999000));
  finishNaturally();
  expect(player.getState()).toBe('ended');
  expect(player.isResultVisible()).toBe(true);
  expect(show.mock.calls[0][0].previousBest).toBe(0);
  const later = performance.now() + (RESULT_RANK_FRAME + 2) * 1000 / 60;
  raf(later);
  raf(later + 20);
  expect(cues.mock.calls.filter(([cue]) => cue === 'resultScore' || cue === 'resultRank').map(([cue]) => cue))
    .toEqual(['resultScore', 'resultRank']);
  const paint = context.fillText.mock.calls.length;
  player.stop();
  expect(player.isResultVisible()).toBe(false);
  raf(later + 40);
  expect(context.fillText).toHaveBeenCalledTimes(paint);
  expect(RESULT_SCORE_FRAME).toBeLessThan(RESULT_RANK_FRAME);
});

it('allows deliberate inspection when automatic results are disabled', async () => {
  await setup('autoplay', false);
  finishNaturally();
  expect(player.isResultVisible()).toBe(false);
  expect(player.showResult()).toBe(true);
  player.hideResult();
  expect(player.isResultVisible()).toBe(false);
});

it.each(['seek', 'step', 'replay', 'rate', 'loop'] as const)('keeps automatic results off for %s runs', async kind => {
  await setup(kind === 'replay' ? 'replay' : 'autoplay');
  if (kind === 'seek') player.seek(10);
  if (kind === 'step') player.stepFrame(0, undefined, false);
  if (kind === 'rate') {
    player['state'] = 'playing';
    player.setPlaybackRate(0.8);
    player.setPlaybackRate(1);
  }
  if (kind === 'loop') {
    player['state'] = 'playing';
    player.setLoopRange(0, 1000);
    player.setLoopRange(null, null);
  }
  finishNaturally();
  expect(player.isResultVisible()).toBe(false);
});
