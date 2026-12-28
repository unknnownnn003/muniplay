// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';

it('offers BEST independently for the counter and skip in both locales', () => {
  window.localStorage.clear();
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe: () => {} });
  for (const [id, value, label] of [
    ['field-info', 'BORDER_BEST', '本谱最佳余量'],
    ['track-skip', 'BEST', '本谱最佳'],
  ]) {
    const select = panel.element.querySelector<HTMLSelectElement>(`[data-testid="opt-${id}"]`)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    expect(select.selectedOptions[0].textContent).toBe(label);
  }
  store.setLocale('en');
  panel.syncState(store.getState());
  const saved = new StudioStore().getState();
  expect(saved.fieldInfoMode).toBe('BORDER_BEST');
  expect(saved.playOptions.trackSkip).toBe('BEST');
  expect(panel.element.querySelector('option[value="BORDER_BEST"]')!.textContent).toBe('Personal best margin');
});
