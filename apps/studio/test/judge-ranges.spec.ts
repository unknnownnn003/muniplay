// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_JUDGE_RANGE_CONFIG } from '@muniplay/player';
import { OptionsPanel } from '../src/panels/options-drawer.js';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

it('toggles and filters the overlay from the options drawer and restores the saved settings', () => {
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe() {} });
  document.body.appendChild(panel.element);
  store.subscribe(next => panel.syncState(next));
  const query = <T extends HTMLElement>(id: string) => panel.element.querySelector<T>(`[data-testid="${id}"]`)!;
  const toggle = query<HTMLButtonElement>('opt-judge-ranges');
  const flick = query<HTMLInputElement>('opt-judge-ranges-flick');
  const opacity = query<HTMLInputElement>('opt-judge-ranges-opacity');
  expect(store.getState().judgeRanges).toEqual(DEFAULT_JUDGE_RANGE_CONFIG);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(flick.closest('[hidden]')).not.toBeNull();
  toggle.click();
  expect(flick.closest('[hidden]')).toBeNull();
  flick.click();
  opacity.value = '35';
  opacity.dispatchEvent(new Event('input'));
  expect(new StudioStore().getState().judgeRanges).toMatchObject({ enabled: true, flick: false, opacity: 0.35 });
  expect(panel.element.querySelectorAll('.judge-range-legend li')).toHaveLength(5);
  store.setLocale('en');
  expect(toggle.getAttribute('aria-label')).toBe('Judgement ranges');
  expect(opacity.getAttribute('aria-label')).toBe('Opacity');
  store.resetPlayOptions();
  expect(new StudioStore().getState().judgeRanges).toEqual(DEFAULT_JUDGE_RANGE_CONFIG);
  expect(flick.closest('[hidden]')).not.toBeNull();
});
