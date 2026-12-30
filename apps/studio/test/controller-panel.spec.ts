// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_KEYBOARD_BINDINGS, InputHub } from '@muniplay/player';
import { ControllerPanel } from '../src/panels/controller-panel.js';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  Reflect.deleteProperty(navigator, 'hid');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  const store = new StudioStore();
  const panel = new ControllerPanel(store);
  document.body.append(panel.element);
  store.subscribe(state => panel.syncState(state));
  store.setDrawerTab('input');
  const find = <T extends HTMLElement = HTMLElement>(id: string) =>
    panel.element.querySelector<T>(`[data-testid="${id}"]`)!;
  return { store, panel, find };
}

it('keeps Tab available for navigation when restoring old keyboard bindings', () => {
  localStorage.setItem('muniplay.studio.prefs.v1', JSON.stringify({
    keyboardBindings: { lanes: { Tab: { lanes: [1] }, KeyA: { lanes: [0] } }, air: { Tab: 'hold-raise' } },
  }));
  const { keyboardBindings } = new StudioStore().getState();
  expect(keyboardBindings.lanes.Tab).toBeUndefined();
  expect(keyboardBindings.air.Tab).toBeUndefined();
  expect(keyboardBindings.lanes.KeyA.lanes).toEqual([0]);
});

it('keeps the full binding map on cancel and on unconfirmed key collisions', () => {
  const { store, panel, find } = setup();
  const lane = find<HTMLButtonElement>('keybind-lane-0');
  const press = (code: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { code, cancelable: true, bubbles: true, ...init });
    lane.dispatchEvent(event);
    return event;
  };
  lane.click();
  expect(panel.isListeningForKey()).toBe(true);
  expect(press('Tab').defaultPrevented).toBe(false);
  expect(panel.isListeningForKey()).toBe(false);
  lane.click();
  expect(press('KeyW', { ctrlKey: true }).defaultPrevented).toBe(false);
  expect(panel.isListeningForKey()).toBe(true);
  expect(press('Escape').defaultPrevented).toBe(true);
  expect(panel.isListeningForKey()).toBe(false);
  lane.click();
  find<HTMLButtonElement>('keybind-lane-1').focus();
  expect(panel.isListeningForKey()).toBe(false);
  lane.click();
  store.setDrawerTab('options');
  expect(panel.isListeningForKey()).toBe(false);
  expect(store.getState().keyboardBindings).toEqual(DEFAULT_KEYBOARD_BINDINGS);

  store.setDrawerTab('input');
  lane.click();
  expect(press('KeyQ').defaultPrevented).toBe(true);
  expect(find('keybind-confirm').hidden).toBe(false);
  expect(find('keybind-confirm').textContent).toContain('轨道 1 / 轨道 2');
  expect(store.getState().keyboardBindings).toEqual(DEFAULT_KEYBOARD_BINDINGS);
  const dismiss = new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true });
  find('keybind-confirm-cancel').dispatchEvent(dismiss);
  expect(dismiss.defaultPrevented).toBe(true);
  expect(find('keybind-confirm').hidden).toBe(true);
  expect(document.activeElement).toBe(lane);
  lane.click();
  press('KeyQ');
  find('keybind-confirm-apply').click();
  const saved = new StudioStore().getState().keyboardBindings;
  expect(saved.lanes.KeyQ).toEqual({ lanes: [0], row: 0 });
  expect(saved.lanes.KeyA).toBeUndefined();
  expect(saved.lanes.KeyZ).toEqual(DEFAULT_KEYBOARD_BINDINGS.lanes.KeyZ);
});

it('puts touch first on coarse pointers and moves both AIR controls into that section', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { panel, find, store } = setup();
  store.setTouchJudgement({ scheme: 'classic' });
  const touch = find('touch-test-surface').closest('section');
  expect(panel.element.firstElementChild).toBe(touch);
  const range = find<HTMLInputElement>('opt-touch-air-range');
  expect(range.closest('section')).toBe(touch);
  expect(find('opt-touch-air-start').closest('section')).toBe(touch);
  const options = store.getState().touchAirOptions;
  range.value = String(options.rangePercent + 1);
  range.dispatchEvent(new Event('input'));
  expect(store.getState().touchAirOptions.rangePercent).toBeCloseTo(options.rangePercent + 1);
  find('opt-touch-air-reset').click();
  expect(store.getState().touchAirOptions).toEqual(options);
});

it('switches touch controls in Input and resets each stroke option independently', () => {
  const { find, store } = setup();
  const scheme = find<HTMLSelectElement>('opt-touch-scheme');
  const visible = (id: string) => !find(id).closest('[hidden]');
  expect(scheme.closest('section')).toBe(find('touch-test-surface').closest('section'));
  expect(Array.from(scheme.options, option => option.value)).toEqual(['stroke', 'classic']);
  expect(scheme.value).toBe('stroke');
  expect(scheme.dataset.modified).toBe('false');
  expect(visible('opt-touch-scheme-reset')).toBe(false);
  scheme.value = 'classic';
  scheme.dispatchEvent(new Event('change'));
  expect(scheme.dataset.modified).toBe('true');
  expect(visible('opt-touch-scheme-reset')).toBe(true);
  expect(visible('opt-touch-air-range')).toBe(true);
  expect(visible('opt-touch-travel')).toBe(false);
  expect(visible('opt-touch-calibrate')).toBe(false);
  find('opt-touch-scheme-reset').click();
  expect(scheme.value).toBe('stroke');
  expect(scheme.dataset.modified).toBe('false');
  expect(visible('opt-touch-air-range')).toBe(false);
  expect(visible('opt-touch-travel')).toBe(true);
  expect(visible('opt-touch-calibrate')).toBe(true);

  const coverage = find<HTMLInputElement>('opt-touch-coverage');
  const initial = coverage.value;
  coverage.value = '0';
  coverage.dispatchEvent(new Event('input'));
  const travel = find<HTMLInputElement>('opt-touch-travel');
  travel.value = '5';
  travel.dispatchEvent(new Event('input'));
  const track = find('opt-touch-judgement').querySelector('.touch-calibration-track')!;
  Object.defineProperty(track, 'clientWidth', { value: 600 });
  find('opt-touch-calibrate').click();
  const dialog = document.querySelector('dialog[open]')!;
  const length = dialog.querySelector<HTMLInputElement>('[data-testid="opt-touch-calibration-width"]')!;
  length.value = '428';
  length.dispatchEvent(new Event('input'));
  expect(track.firstElementChild?.getAttribute('style')).toContain('428px');
  dialog.querySelector<HTMLButtonElement>('[data-testid="opt-touch-calibration-save"]')!.click();
  expect(dialog.hasAttribute('open')).toBe(false);
  expect(new StudioStore().getState().touchJudgement).toEqual({
    scheme: 'stroke', minTravelMm: 5, coverageMm: 0, cssPxPerMm: 5,
  });
  store.setLocale('en');
  expect(scheme.selectedOptions[0].textContent).toBe('Stroke');
  expect(find('opt-touch-judgement').textContent).toContain('Calibrated');
  find('opt-touch-calibrate-reset').click();
  expect(store.getState().touchJudgement.cssPxPerMm).toBeUndefined();
  expect(visible('opt-touch-calibrate-reset')).toBe(false);
  find('opt-touch-coverage-reset').click();
  expect(coverage.value).toBe(initial);
  expect(store.getState().touchJudgement.coverageMm).toBeUndefined();
  expect(travel.value).toBe('5');
  find('opt-touch-travel-reset').click();
  expect(travel.value).toBe('3');
  expect(scheme.value).toBe('stroke');
  expect(visible('opt-touch-scheme-reset')).toBe(false);
});

it('retries a failed HID open, distinguishes cancellation and clears the connection on unplug', async () => {
  const device = Object.assign(new EventTarget(), {
    opened: false,
    open: vi.fn().mockRejectedValueOnce(new Error('Device busy')).mockImplementation(async () => { device.opened = true; }),
    close: vi.fn(async () => { device.opened = false; }),
  });
  const hid = Object.assign(new EventTarget(), {
    requestDevice: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([device]),
  });
  Object.defineProperty(navigator, 'hid', { value: hid, configurable: true });
  const { panel, find } = setup();
  panel.attachInputHub(new InputHub());
  const button = find<HTMLButtonElement>('webhid-connect-btn');
  const status = find('webhid-connect-status');
  expect(button.closest('details')!.open).toBe(false);
  panel.openSection('hardware');
  button.click();
  expect(button.disabled).toBe(true);
  await vi.waitFor(() => expect(status.textContent).toContain('已取消'));
  button.click();
  await vi.waitFor(() => expect(status.textContent).toContain('连接失败'));
  expect(button.textContent).toBe('连接');
  button.click();
  await vi.waitFor(() => expect(button.textContent).toBe('断开'));
  expect(hid.requestDevice).toHaveBeenCalledTimes(3);
  expect(device.open).toHaveBeenCalledTimes(2);

  hid.dispatchEvent(Object.assign(new Event('disconnect'), { device }));
  await vi.waitFor(() => expect(status.textContent).toContain('连接已中断'));
  expect(button.textContent).toBe('连接');
  expect(device.close).toHaveBeenCalledOnce();
  panel.dispose();
});
