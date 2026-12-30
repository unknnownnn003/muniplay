// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { BUILTIN_SKILLS } from '@muniplay/core';
import { EMPTY_CATALOG } from '../src/catalog.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function setup() {
  const store = new StudioStore();
  const onOpenInput = vi.fn();
  const panel = new OptionsPanel(store, { onPreviewSe() {}, onOpenInput });
  document.body.append(panel.element);
  store.subscribe(state => panel.syncState(state));
  const find = <T extends HTMLElement = HTMLElement>(id: string) =>
    panel.element.querySelector<T>(`[data-testid="${id}"]`)!;
  const category = (value: string) => find('opt-categories').querySelector<HTMLButtonElement>(`[data-value="${value}"]`)!;
  const search = (phrase: string) => {
    const field = find<HTMLInputElement>('opt-search');
    field.value = phrase;
    field.dispatchEvent(new Event('input'));
  };
  const visible = (id: string) => !find(id).closest('[hidden], details:not([open])');
  return { store, panel, find, category, search, visible, onOpenInput };
}

it('filters live controls across categories and returns to the last category when cleared', () => {
  const { store, panel, find, category, search, visible } = setup();
  const mirror = find<HTMLButtonElement>('opt-mirror');
  expect(visible('opt-mirror')).toBe(true);
  expect(visible('opt-quality')).toBe(false);
  category('display').click();
  store.setDrawerTab('options');
  store.setDrawerTab(null);
  store.setDrawerTab('options');
  expect(visible('opt-quality')).toBe(true);
  const reloaded = new OptionsPanel(new StudioStore(), { onPreviewSe() {} });
  expect(reloaded.element.querySelector('[data-value="display"]')!.getAttribute('aria-checked')).toBe('true');

  for (const [phrase, id] of [
    ['流速', 'opt-speed'], ['ｌｓ', 'opt-speed'], ['liusu', 'opt-speed'], ['hs', 'opt-speed'],
    ['offset', 'opt-offset-b'], ['判定偏移', 'opt-offset-b'], ['lane cover', 'opt-field-wall'],
    ['挡板', 'opt-field-wall'], ['dangban', 'opt-field-wall'], ['dajiyin', 'opt-se-preset'],
    ['se', 'opt-se-master'], ['卡顿', 'opt-quality'], ['fps', 'opt-quality'],
    ['企鹅', 'opt-character'], ['avatar', 'opt-character'], ['skill', 'opt-skill'],
    ['分轨线', 'opt-guide-line'], ['判定範囲', 'opt-judge-ranges'], ['连击', 'opt-field-info'],
    ['fast late', 'opt-field-info'], ['本谱最佳', 'opt-track-skip'], ['Clap', 'opt-se-preset'],
    ['绯红', 'opt-stage-palette'],
  ]) {
    search(phrase);
    expect(visible(id), phrase).toBe(true);
    expect(find('opt-categories').querySelector('[aria-checked="true"]')).toBeNull();
  }
  category('display').click();
  expect(find<HTMLInputElement>('opt-search').value).toBe('');
  expect(category('display').getAttribute('aria-checked')).toBe('true');
  expect(visible('opt-quality')).toBe(true);
  store.setLocale('en');
  search('镜像');
  expect(find('opt-mirror')).toBe(mirror);
  mirror.click();
  expect(new StudioStore().getState().playOptions.mirror).toBe(true);
  const reset = find<HTMLButtonElement>('opt-mirror-reset');
  expect(reset.hidden).toBe(false);
  reset.focus();
  reset.click();
  expect(store.getState().playOptions.mirror).toBe(false);
  expect(document.activeElement).toBe(mirror);
  expect(reset.hidden).toBe(true);

  search('unmatched term');
  expect(visible('opt-clear-search')).toBe(true);
  find('opt-clear-search').click();
  expect(visible('opt-quality')).toBe(true);
  expect(visible('opt-mirror')).toBe(false);
  expect(panel.clearSearch()).toBe(false);
});

it('searches folded sound settings and takes input searches to the corresponding section', () => {
  const { store, find, search, category, onOpenInput, visible } = setup();
  category('sound').click();
  const tap = find('opt-tap-se');
  const details = tap.closest('details')!;
  expect(details.open).toBe(false);
  search('tap 音量');
  expect(details.open).toBe(true);
  expect(visible('opt-tap-se')).toBe(true);
  expect(visible('opt-flick-se')).toBe(false);
  search('');
  expect(details.open).toBe(false);
  for (const query of ['触控判定', '轻划', '校准', 'AIR 起始高度', 'stroke', 'calibrate screen', 'extra width', 'classic']) {
    search(query);
    expect(visible('opt-input-touch'), query).toBe(true);
  }
  find('opt-input-touch').click();
  expect(store.getState().activeDrawerTab).toBe('input');
  expect(onOpenInput).toHaveBeenCalledWith('touch');
  store.setDrawerTab('options');
  search('改键');
  find('opt-input-keyboard').click();
  expect(store.getState().activeDrawerTab).toBe('input');
  expect(onOpenInput).toHaveBeenCalledWith('keyboard');
  expect(find<HTMLInputElement>('opt-search').value).toBe('');
});

it('gates dependent options and clamps the displayed skill level without rewriting saved grades', () => {
  const { store, panel, category, find, visible } = setup();
  category('display').click();
  expect(visible('opt-stage-palette')).toBe(true);
  expect(visible('opt-official-stage')).toBe(false);
  const character = {
    id: '000000', name: 'Penguin', works: '', illustrator: '', releaseTag: '',
    rareType: 0, defaultHave: true, defaultImageId: null, addImages: [],
  };
  panel.setCatalog({
    ...EMPTY_CATALOG,
    characters: [
      character,
      { ...character, id: '000001', name: 'Alternate', addImages: [{ imageId: '000010', name: 'Winter', rank: 3 }] },
    ],
    skills: [
      { ...BUILTIN_SKILLS['100010'], maxLv: 20 },
      { ...BUILTIN_SKILLS['100011'], maxLv: 3 },
    ],
  });
  expect(visible('opt-stage-palette')).toBe(false);
  expect(visible('opt-official-stage')).toBe(true);
  expect(visible('opt-field-wall-skin')).toBe(false);
  store.setPlayOptions({ fieldWallLevel: 3 });
  expect(visible('opt-field-wall-skin')).toBe(true);
  category('profile').click();
  expect(visible('opt-character-image')).toBe(false);
  const characterSelect = find<HTMLSelectElement>('opt-character');
  characterSelect.value = '000001';
  characterSelect.dispatchEvent(new Event('change'));
  expect(visible('opt-character-image')).toBe(true);
  expect(find<HTMLSelectElement>('opt-character-image').options[1].textContent).toBe('Winter');
  characterSelect.value = '000000';
  characterSelect.dispatchEvent(new Event('change'));
  expect(visible('opt-character-image')).toBe(false);
  category('play').click();
  expect(visible('opt-skill-grade')).toBe(false);
  store.setSkill('100010', 12);
  const slider = find<HTMLInputElement>('opt-skill-grade');
  expect(visible('opt-skill-grade')).toBe(true);
  expect([slider.value, slider.max]).toEqual(['12', '20']);
  const select = find<HTMLSelectElement>('opt-skill');
  select.value = '100011';
  select.dispatchEvent(new Event('change'));
  expect([slider.value, slider.max, slider.getAttribute('aria-valuetext')]).toEqual(['3', '3', '3']);
  expect(new StudioStore().getState().skillGrade).toBe(12);
  store.setSkill('100010');
  expect([slider.value, slider.max]).toEqual(['12', '20']);
});

it('confirms the settings reset and preserves hardware settings, Classic bands and calibration', () => {
  const { store, find, category } = setup();
  store.setPlayOptions({ speed: 9, inputRateHz: 120 });
  store.setTouchAirOptions({ rangePercent: 15 });
  store.setTouchJudgement({ scheme: 'classic', minTravelMm: 5, coverageMm: 0, cssPxPerMm: 4 });
  const touch = store.getState().touchAirOptions;
  expect(category('play').dataset.modified).toBe('true');
  store.setDrawerTab('options');
  find('opt-reset-all').click();
  expect(store.getState().playOptions.speed).toBe(9);
  expect(find('opt-reset-confirm').textContent).toContain('玩家名');
  expect(document.activeElement).toBe(find('opt-reset-confirm-cancel'));
  find('opt-reset-confirm-cancel').click();
  expect(store.getState().playOptions.speed).toBe(9);
  expect(store.getState().touchJudgement.scheme).toBe('classic');
  expect(document.activeElement).toBe(find('opt-reset-all'));
  find('opt-reset-all').click();
  find('opt-reset-confirm-apply').click();
  expect(store.getState().playOptions).toMatchObject({ speed: 6, inputRateHz: 120 });
  expect(store.getState().touchAirOptions).toEqual(touch);
  expect(new StudioStore().getState().touchJudgement).toEqual({ scheme: 'stroke', minTravelMm: 3, cssPxPerMm: 4 });
  expect(category('play').dataset.modified).toBe('false');
});
