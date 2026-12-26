import { afterEach, expect, it, vi } from 'vitest';
import { deserializeReplay, normalizePlayOptions, parseC2s, serializeReplay, SimulationEngine } from '@muniplay/core';
import { StudioStore } from '../src/store.js';

afterEach(() => vi.unstubAllGlobals());

it('restores the v1 matrix over its lossy projection and round-trips independent choices', () => {
  let raw = JSON.stringify({
    judgeDetail: { jcr: 'FASTLATE', jus: 'JUDGE', atk: 'OFF' },
    playOptions: { judgeDisplayMode: 'ALL', fastLateMode: 'ALL' },
  });
  vi.stubGlobal('window', { localStorage: {
    getItem: () => raw, setItem: (_: string, value: string) => { raw = value; },
  } });
  const store = new StudioStore();
  expect(store.getState().playOptions.judgeDetail).toEqual(store.getState().judgeDetail);
  store.setJudgeDetail({ jus: 'ALL' });
  const options = new StudioStore().getState().playOptions;
  expect(options.judgeDetail).toEqual({ jcr: 'FASTLATE', jus: 'ALL', atk: 'OFF' });
  const engine = new SimulationEngine(parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t2'), { playOptions: options });
  const replay = deserializeReplay(serializeReplay(engine.exportReplay()));
  expect(replay.options.judgeDetail).toEqual(options.judgeDetail);
  store.resetPlayOptions();
  expect(new StudioStore().getState().playOptions.judgeDetail).toEqual({ jcr: 'JUDGE', jus: 'JUDGE', atk: 'JUDGE' });
});

it('keeps global-only preferences valid after saving unrelated changes', () => {
  let raw = JSON.stringify({ playOptions: { judgeDisplayMode: 'NO_JHV', fastLateMode: 'OFF' } });
  vi.stubGlobal('window', { localStorage: {
    getItem: () => raw, setItem: (_: string, value: string) => { raw = value; },
  } });
  new StudioStore().setPlayOptions({ speed: 9 });
  expect(new StudioStore().getState().playOptions).toEqual(normalizePlayOptions({
    speed: 9, judgeDisplayMode: 'NO_JHV', fastLateMode: 'OFF',
  }));
});
