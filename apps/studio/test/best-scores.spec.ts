import { afterEach, expect, it, vi } from 'vitest';
import { SimulationEngine, parseC2s } from '@muniplay/core';
import type { ChartData, SimulationMode, SimulationSnapshot } from '@muniplay/core';
import type { MuniPlayer } from '@muniplay/player';
import { BestScores, localChartKey } from '../src/best-scores.js';
import { StudioStore } from '../src/store.js';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const data = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } });
  const chart = {} as ChartData;
  const listeners = new Map<string, (arg?: unknown) => void>();
  const emit = (name: string, arg?: unknown) => listeners.get(name)!(arg);
  const audio = { rate: 1, loop: false };
  const setBestScore = vi.fn();
  let mode: SimulationMode = 'play';
  const best = new BestScores({
    on: (name: string, fn: () => void) => listeners.set(name, fn),
    getMode: () => mode, getChart: () => chart, getState: () => 'playing',
    getAudioEngine: () => ({ getPlaybackRate: () => audio.rate, getLoopRange: () => audio.loop }),
    setBestScore,
  } as unknown as MuniPlayer);
  function select(key: string) {
    emit('load');
    best.select(chart, key);
  }
  function play(value: SimulationMode = 'play') {
    mode = value;
    emit('play');
  }
  function finish(overrides: Partial<SimulationSnapshot> = {}) {
    emit('ended', { snapshot: { mode, finished: true, score: 975000,
      judgedCount: 4, totalCount: 4, ...overrides } });
  }
  select('official.2999.4');
  return { data, chart, emit, best, setBestScore, select, play, finish, audio };
}

it('keeps the highest full manual run locally and isolates charts and difficulties', () => {
  const f = fixture();
  f.play();
  f.finish({ cleared: false });
  expect(f.setBestScore).toHaveBeenLastCalledWith(975000);
  f.play();
  f.finish({ score: 800000 });
  f.select('official.2999.3');
  expect(f.best.score).toBe(0);
  f.play();
  f.finish({ score: 1000000 });
  f.select('official.2999.4');
  f.best.select({} as ChartData, 'official.2999.3');
  expect(f.best.score).toBe(975000);
  expect(f.data.size).toBe(2);
  expect(localChartKey('x', 'sus', 1)).not.toBe(localChartKey('y', 'sus', 1));
  expect(localChartKey('x', 'sus', 1)).not.toBe(localChartKey('x', 'sus', 2));
});

it('excludes assisted, interrupted, incomplete and invalid results across pause/resume', () => {
  const f = fixture();
  f.finish();
  for (const mode of ['autoplay', 'replay'] as const) {
    f.play(mode);
    f.finish();
  }
  for (const event of ['seek', 'practice', 'modechange']) {
    f.play();
    f.emit(event);
    f.play();
    f.finish();
  }
  for (const args of [{ rate: 0.5, loop: false }, { rate: 1, loop: true }]) {
    Object.assign(f.audio, args);
    f.play();
    f.audio.rate = 1;
    f.audio.loop = false;
    f.play();
    f.finish();
  }
  for (const args of [{ trackSkipped: true }, { skillFailed: true }, { judgedCount: 3 },
    { finished: false }, { score: 1010001 }, { score: NaN }, { mode: 'replay' }] as const) {
    f.play();
    f.finish(args);
  }
  expect(f.data.size).toBe(0);
  f.emit('seek');
  f.emit('stop');
  f.play();
  f.finish();
  expect(f.best.score).toBe(975000);
});

it('keeps a chart record out of global prefs and tolerates blocked storage', () => {
  const f = fixture();
  const store = new StudioStore();
  store.setPlayOptions({ trackSkip: 'BEST', trackSkipBestScore: 900000 });
  store.setFieldInfoMode('BORDER_BEST');
  const prefs = new StudioStore().getState();
  expect(prefs.playOptions.trackSkipBestScore).toBe(0);
  expect(prefs.fieldInfoMode).toBe('BORDER_BEST');
  vi.stubGlobal('window', { get localStorage() { throw Error('blocked'); } });
  new StudioStore().setFieldInfoMode('BORDER_BEST');
  f.select('demo');
  f.play();
  f.finish();
  expect(f.best.score).toBe(975000);
});

it('saves a perfect BORDER run with mixed hold and tap gauge weights', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nPROGJUDGE_BPM\t240\nHLD\t1\t0\t4\t4\t192\nTAP\t2\t0\t0\t2');
  const e = new SimulationEngine(chart, { mode: 'play', playOptions: { trackSkip: 'BORDER' } });
  const f = fixture();
  f.play();
  for (let frame = 0; frame <= 240; frame++) {
    const lanesMask = frame === 240 ? 1 : frame >= 120 ? 16 : 0;
    e.step(frame, { frame, touch: { lanesMask, pressMask: 0 }, air: {} });
  }
  f.finish(e.getSnapshot());
  expect(f.best.score).toBe(1_010_000);
  expect(f.data.size).toBe(1);
});

it('distinguishes a zero-point local record from a chart with no record', () => {
  const f = fixture();
  expect(f.setBestScore).toHaveBeenLastCalledWith(null);
  f.play();
  f.finish({ score: 0, cleared: false });
  expect(f.setBestScore).toHaveBeenLastCalledWith(0);
  expect([...f.data.values()]).toEqual(['0']);
  f.select('official.2999.4');
  expect(f.setBestScore).toHaveBeenLastCalledWith(0);
  f.select('official.2999.3');
  expect(f.setBestScore).toHaveBeenLastCalledWith(null);
});
