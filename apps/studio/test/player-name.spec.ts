// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { OptionsPanel } from '../src/panels/options-drawer.js';
import { StudioStore } from '../src/store.js';

it('edits, persists and resets the canvas name without a catalog', () => {
  window.localStorage.clear();
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe: () => {} });
  const input = () => panel.element.querySelector<HTMLInputElement>('#opt-player-name')!;
  expect(input().value).toBe('MUNIPLAY');
  expect(input().labels?.[0].textContent).toBe('玩家名');

  input().value = ' <b>ｶﾞ\u202e😀abc123';
  input().dispatchEvent(new Event('change'));
  expect(new StudioStore().getState().playerName).toBe('<b>ガ😀abc');
  expect(panel.element.querySelector('b')).toBeNull();

  store.setLocale('en');
  panel.syncState(store.getState());
  expect(input().labels?.[0].textContent).toBe('Player name');
  input().value = ' \u200b ';
  input().dispatchEvent(new Event('change'));
  expect(input().value).toBe('MUNIPLAY');
  expect(new StudioStore().getState().playerName).toBe('MUNIPLAY');
});
