// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';

it('adjusts and restores the independent skill level with both locales', () => {
  window.localStorage.clear();
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe: () => {} });
  const slider = panel.element.querySelector<HTMLInputElement>('[data-testid="opt-skill-se"]')!;
  expect(slider.value).toBe('5');
  expect(slider.getAttribute('aria-label')).toContain('技能');
  slider.value = '0';
  slider.dispatchEvent(new Event('input'));
  expect(new StudioStore().getState().playOptions.skillSeVolume).toBe(0);
  expect(store.getState().playOptions.tapSeVolume).toBe(5);
  store.setLocale('en');
  panel.syncState(store.getState());
  expect(slider.getAttribute('aria-label')).toContain('Skill');
  slider.dispatchEvent(new Event('dblclick'));
  expect(store.getState().playOptions.skillSeVolume).toBe(5);
});
