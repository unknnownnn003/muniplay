import { DEFAULT_TOUCH_AIR_OPTIONS, TOUCH_AIR_LIMITS, getTouchStrokeDeviceDefaults } from '@muniplay/player';
import { t } from '../i18n/index.js';
import { DEFAULT_TOUCH_JUDGEMENT, type StudioState, type StudioStore, type TouchJudgementScheme } from '../store.js';
import { createButton, createSection, createSelect, createSlider, setButtonLabel } from '../ui/primitives.js';

const CARD_WIDTH_MM = 85.6;

export function createTouchJudgementPanel(
  store: StudioStore,
  previewAir?: (mode: 'show' | 'hide' | 'flash') => void,
) {
  const initial = store.getState();
  let locale = initial.locale;
  const defaults = getTouchStrokeDeviceDefaults(window.screen);
  const panel = createSection(t(locale, 'optTouchJudgement'));
  panel.section.dataset.testid = 'opt-touch-judgement';
  panel.section.addEventListener('keydown', ev => {
    if (ev.code === 'Space' && (ev.target as HTMLElement).closest('button')) ev.stopPropagation();
  });

  const schemeOptions = () => [
    { value: 'stroke', label: t(locale, 'optTouchStroke') },
    { value: 'classic', label: t(locale, 'optTouchClassic') },
  ] as const;
  const scheme = createSelect<TouchJudgementScheme>({
    label: t(locale, 'optTouchScheme'), options: schemeOptions(), value: initial.touchJudgement.scheme,
    testId: 'opt-touch-scheme', onChange: value => store.setTouchJudgement({ scheme: value }),
  });

  const stroke = document.createElement('div');
  stroke.className = 'touch-judgement-controls';
  const help = document.createElement('p');
  help.className = 'ctrl-desc touch-judgement-copy';
  const formatMm = (value: number) => `${value.toFixed(1)} mm`;
  const coverage = createSlider({
    label: t(locale, 'optTouchCoverage'), min: 0, max: 4, step: 0.5,
    defaultValue: defaults.coverageMm, value: initial.touchJudgement.coverageMm ?? defaults.coverageMm,
    formatValue: formatMm, testId: 'opt-touch-coverage',
    onChange: coverageMm => store.setTouchJudgement({ coverageMm }),
    onReset: () => store.setTouchJudgement({ coverageMm: undefined }),
  });
  const travel = createSlider({
    label: t(locale, 'optTouchTravel'), min: 2, max: 6, step: 0.5,
    defaultValue: DEFAULT_TOUCH_JUDGEMENT.minTravelMm, value: initial.touchJudgement.minTravelMm,
    formatValue: formatMm, testId: 'opt-touch-travel', onChange: minTravelMm => store.setTouchJudgement({ minTravelMm }),
  });
  const strokeReset = createButton({
    label: t(locale, 'optTouchAirReset'), variant: 'ghost', testId: 'opt-touch-stroke-reset',
    onClick: () => store.setTouchJudgement({ coverageMm: undefined, minTravelMm: DEFAULT_TOUCH_JUDGEMENT.minTravelMm }),
  });
  stroke.append(help, coverage.element, travel.element, strokeReset);

  const classic = document.createElement('div');
  classic.className = 'touch-judgement-controls';
  const classicTitle = document.createElement('div');
  classicTitle.className = 'ctrl-desc';
  let dragId: number | null = null;
  const endDrag = (ev: PointerEvent) => {
    if (ev.pointerId !== dragId) return;
    dragId = null;
    window.removeEventListener('pointerup', endDrag, true);
    window.removeEventListener('pointercancel', endDrag, true);
    previewAir?.('hide');
  };
  const airSlider = (key: 'startPercent' | 'rangePercent', label: 'optTouchAirStart' | 'optTouchAirRange',
    testId: string, min: number, max: number) => {
    const slider = createSlider({
      label: t(locale, label), min, max, step: 0.1, testId,
      value: initial.touchAirOptions[key], defaultValue: DEFAULT_TOUCH_AIR_OPTIONS[key],
      formatValue: value => `${value.toFixed(1)}%`,
      onChange: value => {
        store.setTouchAirOptions({ [key]: value });
        previewAir?.(dragId === null ? 'flash' : 'show');
      },
    });
    slider.element.querySelector('input')!.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || dragId !== null) return;
      dragId = ev.pointerId;
      window.addEventListener('pointerup', endDrag, true);
      window.addEventListener('pointercancel', endDrag, true);
      previewAir?.('show');
    });
    return slider;
  };
  const airStart = airSlider('startPercent', 'optTouchAirStart', 'opt-touch-air-start',
    TOUCH_AIR_LIMITS.minStartPercent, TOUCH_AIR_LIMITS.maxStartPercent);
  const airRange = airSlider('rangePercent', 'optTouchAirRange', 'opt-touch-air-range',
    TOUCH_AIR_LIMITS.minRangePercent, TOUCH_AIR_LIMITS.maxRangePercent);
  const airReset = createButton({
    label: t(locale, 'optTouchAirReset'), variant: 'ghost', testId: 'opt-touch-air-reset',
    onClick: () => {
      store.setTouchAirOptions(DEFAULT_TOUCH_AIR_OPTIONS);
      previewAir?.('flash');
    },
  });
  classic.append(classicTitle, airStart.element, airRange.element, airReset);

  const calibration = createCalibration(store, defaults.cssPxPerMm);
  panel.section.append(scheme.element, stroke, classic, calibration.element);
  let renderedLocale: StudioState['locale'] | undefined;

  function syncState(state: StudioState): void {
    if (renderedLocale !== state.locale) {
      renderedLocale = locale = state.locale;
      const resetTitle = t(locale, 'sliderResetTitle');
      panel.titleEl.textContent = t(locale, 'optTouchJudgement');
      scheme.setCopy(t(locale, 'optTouchScheme'));
      scheme.setOptions(schemeOptions());
      help.textContent = t(locale, 'optTouchStrokeHelp');
      coverage.setLabel(t(locale, 'optTouchCoverage'), resetTitle);
      travel.setLabel(t(locale, 'optTouchTravel'), resetTitle);
      setButtonLabel(strokeReset, t(locale, 'optTouchAirReset'));
      classicTitle.textContent = t(locale, 'optTouchAirTitle');
      airStart.setLabel(t(locale, 'optTouchAirStart'), resetTitle);
      airRange.setLabel(t(locale, 'optTouchAirRange'), resetTitle);
      setButtonLabel(airReset, t(locale, 'optTouchAirReset'));
    }
    scheme.setValue(state.touchJudgement.scheme);

    stroke.hidden = state.touchJudgement.scheme !== 'stroke';
    classic.hidden = !stroke.hidden;
    coverage.setValue(state.touchJudgement.coverageMm ?? defaults.coverageMm);
    travel.setValue(state.touchJudgement.minTravelMm);
    airStart.setValue(state.touchAirOptions.startPercent);
    airRange.setValue(state.touchAirOptions.rangePercent);
    calibration.syncState(state);
  }

  return { element: panel.section, syncState };
}

function createCalibration(store: StudioStore, estimatedScale: number) {
  const locale = store.getState().locale;
  const element = document.createElement('div');
  element.className = 'touch-calibration-row';
  const status = document.createElement('span');
  status.className = 'ctrl-desc';
  status.id = 'touch-calibration-status';
  const dialog = document.createElement('dialog');
  dialog.className = 'panel-section touch-calibration';
  dialog.setAttribute('aria-labelledby', 'touch-calibration-title');
  dialog.setAttribute('aria-describedby', 'touch-calibration-help');
  dialog.addEventListener('keydown', ev => {
    if (ev.code === 'Escape') ev.stopPropagation();
  });
  const title = document.createElement('h3');
  title.className = 'section-title';
  title.id = 'touch-calibration-title';
  const help = document.createElement('p');
  help.id = 'touch-calibration-help';
  help.className = 'ctrl-desc touch-judgement-copy';
  const track = document.createElement('div');
  track.className = 'touch-calibration-track';
  track.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('div');
  bar.className = 'touch-calibration-bar';
  track.append(bar);

  const estimatedWidth = estimatedScale * CARD_WIDTH_MM;
  const setBarWidth = (width: number) => { bar.style.width = `${width}px`; };
  const slider = createSlider({
    label: t(locale, 'optTouchCalibrationWidth'), min: 1, max: 820, step: 0.5,
    value: estimatedWidth, defaultValue: estimatedWidth, formatValue: width => `${width.toFixed(1)} px`,
    onChange: setBarWidth, testId: 'opt-touch-calibration-width',
    onReset: () => fitWidth(estimatedWidth),
  });
  const range = slider.element.querySelector('input')!;
  function fitWidth(width: number): void {
    range.max = String(Math.max(1, track.clientWidth));
    range.value = String(width);
    const fitted = Number(range.value);
    slider.setValue(fitted);
    setBarWidth(fitted);
  }
  const onResize = () => { if (dialog.open) fitWidth(Number(range.value)); };
  const open = createButton({
    label: t(locale, 'optTouchCalibrate'), variant: 'ghost', testId: 'opt-touch-calibrate',
    onClick: () => {
      dialog.showModal();
      const scale = store.getState().touchJudgement.cssPxPerMm ?? estimatedScale;
      fitWidth(scale * CARD_WIDTH_MM);
      window.addEventListener('resize', onResize);
    },
  });
  open.setAttribute('aria-describedby', status.id);
  open.setAttribute('aria-haspopup', 'dialog');
  dialog.addEventListener('close', () => window.removeEventListener('resize', onResize));
  const save = createButton({
    label: t(locale, 'optTouchCalibrationSave'), variant: 'primary', testId: 'opt-touch-calibration-save',
    onClick: () => {
      store.setTouchJudgement({ cssPxPerMm: Number(range.value) / CARD_WIDTH_MM });
      dialog.close();
    },
  });
  const auto = createButton({
    label: t(locale, 'optTouchCalibrationAuto'), variant: 'ghost',
    onClick: () => {
      store.setTouchJudgement({ cssPxPerMm: undefined });
      dialog.close();
    },
  });
  const cancel = createButton({
    label: t(locale, 'optTouchCalibrationCancel'), variant: 'ghost', onClick: () => dialog.close(),
  });
  const actions = document.createElement('div');
  actions.className = 'touch-calibration-actions';
  actions.append(auto, cancel, save);
  dialog.append(title, help, track, slider.element, actions);
  element.append(open, status, dialog);

  return {
    element,
    syncState(state: StudioState) {
      const loc = state.locale;
      const scale = state.touchJudgement.cssPxPerMm;
      status.textContent = t(loc, scale === undefined ? 'optTouchEstimatedScale' : 'optTouchCalibratedScale',
        { scale: (scale ?? estimatedScale).toFixed(2) });
      title.textContent = t(loc, 'optTouchCalibrate');
      help.textContent = t(loc, 'optTouchCalibrationHelp');
      slider.setLabel(t(loc, 'optTouchCalibrationWidth'), t(loc, 'sliderResetTitle'));
      setButtonLabel(open, title.textContent);
      setButtonLabel(auto, t(loc, 'optTouchCalibrationAuto'));
      setButtonLabel(cancel, t(loc, 'optTouchCalibrationCancel'));
      setButtonLabel(save, t(loc, 'optTouchCalibrationSave'));
    },
  };
}
