// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';

it('localizes graphics presets and keeps a chosen preset across Studio reloads', () => {
  window.localStorage.clear();
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe() {} });
  const select = panel.element.querySelector<HTMLSelectElement>('[data-testid="opt-quality"]')!;
  expect(select.value).toBe('auto');
  expect(select.getAttribute('aria-label')).toBe('画质');
  expect(select.options[3].textContent).toBe('低');
  expect(select.options[4].textContent).toBe('极速');
  select.value = 'minimal';
  select.dispatchEvent(new Event('change'));
  expect(new StudioStore().getState().quality).toBe('minimal');
  store.setLocale('en');
  panel.syncState(store.getState());
  expect(select.getAttribute('aria-label')).toBe('Graphics quality');
  expect(select.options[2].textContent).toBe('Medium');
  expect(select.options[4].textContent).toBe('Fastest');
  expect(select.value).toBe('minimal');
  store.resetPlayOptions();
  expect(new StudioStore().getState().quality).toBe('auto');
});
