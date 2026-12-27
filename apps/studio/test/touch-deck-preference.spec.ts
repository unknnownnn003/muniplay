// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';

afterEach(() => localStorage.clear());

it('drops the touch deck default saved by older versions on touch devices but keeps a later choice', () => {
  const desktop = new StudioStore();
  desktop.setQuality('low');
  const key = localStorage.key(0)!;
  const { touchDeckChoice: _, ...legacy } = JSON.parse(localStorage.getItem(key)!);
  localStorage.setItem(key, JSON.stringify({ ...legacy, touchDeckVisible: true }));

  const touch = new StudioStore(false);
  expect(touch.getState()).toMatchObject({ quality: 'low', touchDeckVisible: false });
  touch.setTouchDeckVisible(true);
  expect(new StudioStore(false).getState().touchDeckVisible).toBe(true);

  localStorage.setItem(key, JSON.stringify({ ...legacy, touchDeckVisible: false }));
  expect(new StudioStore().getState().touchDeckVisible).toBe(false);
});
