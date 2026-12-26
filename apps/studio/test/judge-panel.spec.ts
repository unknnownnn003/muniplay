// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { StudioStore } from '../src/store.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';

it('sends three independent tier choices and retains them when changing locale', () => {
  window.localStorage.clear();
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe: () => {} });
  const button = (tier: string, value: string) => panel.element.querySelector<HTMLButtonElement>(
    `[data-testid="opt-judge-detail-${tier}"] button[data-value="${value}"]`,
  )!;
  expect(button('jcr', 'ALL').textContent).toContain('两者');
  button('jcr', 'OFF').click();
  button('jus', 'FASTLATE').click();
  button('atk', 'JUDGE').click();
  store.setLocale('en');
  panel.syncState(store.getState());
  expect(button('jcr', 'ALL').textContent).toContain('Both');
  expect(new StudioStore().getState().playOptions.judgeDetail)
    .toEqual({ jcr: 'OFF', jus: 'FASTLATE', atk: 'JUDGE' });
});
