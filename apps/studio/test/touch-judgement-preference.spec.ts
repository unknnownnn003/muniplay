// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';

const key = 'muniplay.studio.prefs.v1';

afterEach(() => localStorage.clear());

it('defaults to Stroke for new profiles and unknown schemes', () => {
  expect(new StudioStore().getState().touchJudgement).toEqual({ scheme: 'stroke', minTravelMm: 3 });
  localStorage.setItem(key, JSON.stringify({ touchJudgement: { scheme: 'unknown' } }));
  expect(new StudioStore().getState().touchJudgement.scheme).toBe('stroke');
});

it('retains legacy AIR bands and restores an explicit Stroke choice', () => {
  localStorage.setItem(key, JSON.stringify({ touchAirOptions: { startPercent: 7.3, rangePercent: 25 } }));
  const store = new StudioStore();
  expect(store.getState().touchJudgement).toEqual({ scheme: 'stroke', minTravelMm: 3 });
  store.setTouchJudgement({ scheme: 'classic' });
  expect(new StudioStore().getState().touchJudgement.scheme).toBe('classic');
  store.setTouchJudgement({ scheme: 'stroke' });
  const restored = new StudioStore().getState();
  expect(restored.touchJudgement.scheme).toBe('stroke');
  expect(restored.touchAirOptions).toEqual({ startPercent: 7.3, rangePercent: 25 });
});

it('persists calibrated scale and tuning across schemes and restores the device default coverage', () => {
  const store = new StudioStore();
  store.setTouchJudgement({ scheme: 'stroke', coverageMm: 0, minTravelMm: 3.6, cssPxPerMm: 4.75 });
  store.setTouchJudgement({ scheme: 'classic' });
  const restored = new StudioStore();
  expect(restored.getState().touchJudgement.scheme).toBe('classic');
  restored.setTouchJudgement({ scheme: 'stroke' });
  expect(restored.getState().touchJudgement).toEqual({ scheme: 'stroke', coverageMm: 0, minTravelMm: 3.5, cssPxPerMm: 4.75 });
  restored.setTouchJudgement({ coverageMm: undefined, minTravelMm: 3 });
  expect(new StudioStore().getState().touchJudgement).toEqual({ scheme: 'stroke', minTravelMm: 3, cssPxPerMm: 4.75 });
  restored.setTouchJudgement({ cssPxPerMm: undefined });
  expect(new StudioStore().getState().touchJudgement.cssPxPerMm).toBeUndefined();
});
