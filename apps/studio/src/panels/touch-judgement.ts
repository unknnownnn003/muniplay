import { getTouchStrokeDeviceDefaults } from '@muniplay/player';
import { t } from '../i18n/index.js';
import { DEFAULT_TOUCH_JUDGEMENT, type StudioState, type StudioStore, type TouchJudgementScheme } from '../store.js';
import { createButton, createSelect, createSlider, setButtonLabel } from '../ui/primitives.js';
import { addSettingReset } from './options-navigation.js';

const CARD_WIDTH_MM = 85.6;

function setting(control: HTMLElement, reset: () => void, testId: string) {
  const row = document.createElement('div');
  row.className = 'setting-item';
  row.append(control);
  return { row, ...addSettingReset(row, control, reset, testId) };
}

export function createTouchJudgementPanel(store: StudioStore) {
  const initial = store.getState().touchJudgement;
  const defaults = getTouchStrokeDeviceDefaults(window.screen);
  const element = document.createElement('div');
  element.className = 'option-subgroup';
  element.dataset.testid = 'opt-touch-judgement';
  const scheme = createSelect<TouchJudgementScheme>({
    label: '', options: [], value: initial.scheme,
    testId: 'opt-touch-scheme', onChange: value => store.setTouchJudgement({ scheme: value }),
  });
  const schemeItem = setting(scheme.element,
    () => store.setTouchJudgement({ scheme: DEFAULT_TOUCH_JUDGEMENT.scheme }), 'opt-touch-scheme-reset');
  const help = document.createElement('div');
  help.className = 'ctrl-desc';
  const stroke = document.createElement('div');
  stroke.className = 'option-subgroup';
  const formatMm = (value: number) => `${value.toFixed(1)} mm`;
  const resetCoverage = () => store.setTouchJudgement({ coverageMm: undefined });
  const coverage = createSlider({
    label: '', min: 0, max: 4, step: 0.5,
    defaultValue: defaults.coverageMm, value: initial.coverageMm ?? defaults.coverageMm,
    formatValue: formatMm, testId: 'opt-touch-coverage',
    onChange: coverageMm => store.setTouchJudgement({ coverageMm }),
    onReset: resetCoverage,
  });
  const coverageItem = setting(coverage.element, resetCoverage, 'opt-touch-coverage-reset');
  const travel = createSlider({
    label: '', min: 2, max: 6, step: 0.5,
    defaultValue: DEFAULT_TOUCH_JUDGEMENT.minTravelMm, value: initial.minTravelMm,
    formatValue: formatMm, testId: 'opt-touch-travel', onChange: minTravelMm => store.setTouchJudgement({ minTravelMm }),
  });
  const travelItem = setting(travel.element,
    () => store.setTouchJudgement({ minTravelMm: DEFAULT_TOUCH_JUDGEMENT.minTravelMm }), 'opt-touch-travel-reset');
  const calibration = createCalibration(store, defaults.cssPxPerMm);
  stroke.append(coverageItem.row, travelItem.row, calibration.element);
  element.append(schemeItem.row, help, stroke);
  let renderedLocale: StudioState['locale'] | undefined;

  function syncState(state: StudioState): void {
    const { locale, touchJudgement: options } = state;
    if (renderedLocale !== locale) {
      renderedLocale = locale;
      scheme.setCopy(t(locale, 'optTouchJudgement'));
      scheme.setOptions([
        { value: 'stroke', label: t(locale, 'optTouchStroke') },
        { value: 'classic', label: t(locale, 'optTouchClassic') },
      ]);
      coverage.setLabel(t(locale, 'optTouchCoverage'), t(locale, 'sliderResetTitle'));
      travel.setLabel(t(locale, 'optTouchTravel'), t(locale, 'sliderResetTitle'));
    }
    scheme.setValue(options.scheme);
    const changed = options.scheme !== DEFAULT_TOUCH_JUDGEMENT.scheme;
    scheme.selectEl.dataset.modified = String(changed);
    schemeItem.sync(locale, changed);
    stroke.hidden = options.scheme !== 'stroke';
    help.textContent = t(locale, stroke.hidden ? 'shellManualTouch' : 'optTouchStrokeHelp');
    coverage.setValue(options.coverageMm ?? defaults.coverageMm);
    coverageItem.sync(locale, options.coverageMm !== undefined);
    travel.setValue(options.minTravelMm);
    travelItem.sync(locale, options.minTravelMm !== DEFAULT_TOUCH_JUDGEMENT.minTravelMm);
    calibration.syncState(state);
    if (stroke.hidden || state.activeDrawerTab !== 'input' || state.theaterMode) calibration.close();
  }

  return { element, syncState, close: calibration.close };
}

function createCalibration(store: StudioStore, estimatedScale: number) {
  const status = document.createElement('span');
  status.className = 'ctrl-desc';
  status.id = 'touch-calibration-status';
  const dialog = document.createElement('dialog');
  dialog.className = 'panel-section touch-calibration';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'touch-calibration-title');
  dialog.setAttribute('aria-describedby', 'touch-calibration-help');
  dialog.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.code === 'Escape') {
      ev.preventDefault();
      close();
    }
  });
  const title = document.createElement('h3');
  title.className = 'section-title';
  title.id = 'touch-calibration-title';
  const help = document.createElement('div');
  help.id = 'touch-calibration-help';
  help.className = 'ctrl-desc';
  const track = document.createElement('div');
  track.className = 'touch-calibration-track';
  track.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('div');
  bar.className = 'touch-calibration-bar';
  track.append(bar);

  const estimatedWidth = estimatedScale * CARD_WIDTH_MM;
  const setBarWidth = (width: number) => { bar.style.width = `${width}px`; };
  const slider = createSlider({
    label: '', min: 1, max: 820, step: 0.5, value: estimatedWidth, defaultValue: estimatedWidth,
    formatValue: width => `${(width / estimatedWidth * 100).toFixed(1)}%`,
    onChange: setBarWidth, testId: 'opt-touch-calibration-width',
    onReset: () => fitWidth(estimatedWidth),
  });
  const range = slider.input;
  function fitWidth(width: number): void {
    range.max = String(Math.max(1, track.clientWidth));
    slider.setValue(width);
    setBarWidth(Number(range.value));
  }
  const onResize = () => fitWidth(Number(range.value));
  const open = createButton({
    variant: 'ghost', testId: 'opt-touch-calibrate',
    onClick: () => {
      if (dialog.showModal) dialog.showModal();
      else {
        // Old Safari confines fixed descendants to the transformed drawer.
        (element.closest('.studio-shell') ?? document.body).append(dialog);
        dialog.setAttribute('open', '');
      }
      const scale = store.getState().touchJudgement.cssPxPerMm ?? estimatedScale;
      fitWidth(scale * CARD_WIDTH_MM);
      range.focus();
      window.addEventListener('resize', onResize);
    },
  });
  open.setAttribute('aria-describedby', status.id);
  open.setAttribute('aria-haspopup', 'dialog');
  const row = document.createElement('div');
  row.className = 'touch-calibration-row';
  row.append(open, status);
  const item = setting(row, () => store.setTouchJudgement({ cssPxPerMm: undefined }), 'opt-touch-calibrate-reset');
  const element = item.row;

  function close(): void {
    if (!dialog.hasAttribute('open')) return;
    window.removeEventListener('resize', onResize);
    if (dialog.close) dialog.close();
    else {
      dialog.removeAttribute('open');
      element.append(dialog);
      open.focus();
    }
  }
  dialog.addEventListener('cancel', close);
  const save = createButton({
    variant: 'primary', testId: 'opt-touch-calibration-save',
    onClick: () => {
      store.setTouchJudgement({ cssPxPerMm: Number(range.value) / CARD_WIDTH_MM });
      close();
    },
  });
  const cancel = createButton({ variant: 'ghost', onClick: close });
  const actions = document.createElement('div');
  actions.className = 'input-actions';
  actions.append(cancel, save);
  dialog.append(title, help, track, slider.element, actions);
  element.append(dialog);

  return {
    element, close,
    syncState(state: StudioState) {
      const { locale, touchJudgement } = state;
      const calibrated = touchJudgement.cssPxPerMm !== undefined;
      status.textContent = t(locale, calibrated ? 'optTouchCalibratedScale' : 'optTouchEstimatedScale');
      title.textContent = t(locale, 'optTouchCalibrate');
      help.textContent = t(locale, 'optTouchCalibrationHelp');
      slider.setLabel(t(locale, 'optTouchCalibrationWidth'), t(locale, 'sliderResetTitle'));
      setButtonLabel(open, title.textContent);
      setButtonLabel(cancel, t(locale, 'optCancel'));
      setButtonLabel(save, t(locale, 'optTouchCalibrationSave'));
      item.sync(locale, calibrated);
    },
  };
}
