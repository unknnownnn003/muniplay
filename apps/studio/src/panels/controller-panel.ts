import { DEFAULT_PLAY_OPTIONS } from '@muniplay/core';
import {
  DEFAULT_TOUCH_AIR_OPTIONS, TOUCH_AIR_LIMITS, type InputHub, type TouchContactStats,
} from '@muniplay/player';
import { t, type StudioLocale } from '../i18n/index.js';
import type { StudioState, StudioStore } from '../store.js';
import { createButton, createSection, createSegmented, createSlider, createSwitch, setButtonLabel } from '../ui/primitives.js';
import { InputHardware } from './input-hardware.js';
import { InputKeyboard } from './input-keyboard.js';
import { addSettingReset } from './options-navigation.js';
import { createTouchJudgementPanel } from './touch-judgement.js';

type AirPreview = 'show' | 'hide' | 'flash';

export class ControllerPanel {
  readonly element = document.createElement('div');
  readonly touchTestSurface = document.createElement('div');
  private readonly touch = createSection('');
  private readonly judgement;
  private readonly testTitle = document.createElement('div');
  private readonly stats = document.createElement('div');
  private readonly classic = document.createElement('div');
  private readonly rateLabel = document.createElement('span');
  private readonly airStart;
  private readonly airRange;
  private readonly resetAir;
  private readonly keyboard: InputKeyboard;
  private readonly hardware: InputHardware;
  private readonly touchDeck;
  private readonly deckReset;
  private readonly rate;
  private readonly rateReset;
  private readonly touchDevice = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  private touchStats: TouchContactStats = { current: 0, peak: 0, interruptions: 0 };
  private locale: StudioLocale;
  private dragId: number | null = null;

  constructor(private readonly store: StudioStore, private readonly previewAir?: (mode: AirPreview) => void) {
    const state = store.getState();
    this.locale = state.locale;
    this.element.className = 'drawer-panel settings-panel';
    this.element.dataset.panel = 'input';
    this.element.setAttribute('role', 'tabpanel');
    this.touch.titleEl.tabIndex = -1;

    this.touchTestSurface.className = 'touch-test-surface';
    this.touchTestSurface.dataset.testid = 'touch-test-surface';
    this.stats.className = 'ctrl-desc mono';
    this.stats.dataset.testid = 'touch-test-stats';
    this.testTitle.className = 'ctrl-label';
    this.judgement = createTouchJudgementPanel(store);

    const deck = document.createElement('div');
    deck.className = 'setting-item';
    this.touchDeck = createSwitch({
      label: '',
      checked: state.touchDeckVisible,
      testId: 'input-touch-deck-toggle',
      onChange: visible => store.setTouchDeckVisible(visible),
    });
    deck.append(this.touchDeck.element);
    this.deckReset = addSettingReset(deck, this.touchDeck.element, () => store.setTouchDeckVisible(!this.touchDevice));

    const setUpAir = (key: keyof StudioState['touchAirOptions'], min: number, max: number, testId: string) => {
      const slider = createSlider({
        label: '', min, max, step: 0.1,
        value: state.touchAirOptions[key],
        defaultValue: DEFAULT_TOUCH_AIR_OPTIONS[key],
        formatValue: value => `${value.toFixed(1)}%`,
        onChange: value => {
          store.setTouchAirOptions({ [key]: value });
          this.previewAir?.(this.dragId === null ? 'flash' : 'show');
        },
        testId,
      });
      const row = document.createElement('div');
      row.className = 'setting-item';
      row.append(slider.element);
      const reset = addSettingReset(row, slider.element, () => {
        store.setTouchAirOptions({ [key]: DEFAULT_TOUCH_AIR_OPTIONS[key] });
        this.previewAir?.('flash');
      }, `${testId}-reset`);
      slider.input.addEventListener('pointerdown', event => {
        if (event.button !== 0 || this.dragId !== null) return;
        this.dragId = event.pointerId;
        window.addEventListener('pointerup', this.finishDrag, true);
        window.addEventListener('pointercancel', this.finishDrag, true);
        this.previewAir?.('show');
      });
      return { slider, reset, row };
    };
    this.airStart = setUpAir('startPercent', TOUCH_AIR_LIMITS.minStartPercent, TOUCH_AIR_LIMITS.maxStartPercent, 'opt-touch-air-start');
    this.airRange = setUpAir('rangePercent', TOUCH_AIR_LIMITS.minRangePercent, TOUCH_AIR_LIMITS.maxRangePercent, 'opt-touch-air-range');
    this.resetAir = createButton({
      variant: 'ghost', testId: 'opt-touch-air-reset', onClick: () => {
        store.setTouchAirOptions(DEFAULT_TOUCH_AIR_OPTIONS);
        this.previewAir?.('flash');
      },
    });
    this.classic.className = 'option-subgroup';
    this.classic.append(this.airStart.row, this.airRange.row, this.resetAir);
    this.touch.section.append(this.judgement.element, this.classic, deck, this.testTitle, this.touchTestSurface, this.stats);

    const rateRow = document.createElement('div');
    rateRow.className = 'ctrl-row';
    this.rateLabel.className = 'ctrl-label';
    this.rate = createSegmented({
      ariaLabel: '', value: state.playOptions.inputRateHz,
      testId: 'input-rate-seg',
      options: [
        { value: 60, label: '60 Hz', tone: 'accent' },
        { value: 120, label: '120 Hz', tone: 'accent' },
      ] as const,
      onChange: inputRateHz => store.setPlayOptions({ inputRateHz }),
    });
    rateRow.append(this.rateLabel, this.rate.element);
    const rateItem = document.createElement('div');
    rateItem.className = 'setting-item';
    rateItem.append(rateRow);
    this.rateReset = addSettingReset(rateItem, rateRow, () => store.setPlayOptions({ inputRateHz: DEFAULT_PLAY_OPTIONS.inputRateHz }));

    this.keyboard = new InputKeyboard(store);
    this.hardware = new InputHardware(store, rateItem);
    if (this.touchDevice) this.element.append(this.touch.section, this.keyboard.element);
    else this.element.append(this.keyboard.element, this.touch.section);
    this.element.append(this.hardware.element);
    this.applyLocale();
    this.syncState(state);
  }

  openSection(section: 'keyboard' | 'touch' | 'hardware'): void {
    if (section === 'hardware') this.hardware.element.open = true;
    const heading = section === 'keyboard' ? this.keyboard.heading
      : section === 'touch' ? this.touch.titleEl : this.hardware.heading;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView?.({ block: 'start' });
  }

  attachInputHub(hub: InputHub): void {
    this.hardware.attachInputHub(hub);
  }

  isListeningForKey(): boolean {
    return this.keyboard.isListening;
  }

  syncState(state: StudioState): void {
    if (state.locale !== this.locale) {
      this.locale = state.locale;
      this.applyLocale();
    }
    const visible = state.activeDrawerTab === 'input' && !state.theaterMode;
    if (!visible) this.keyboard.cancel();
    this.judgement.syncState(state);
    this.classic.hidden = state.touchJudgement.scheme !== 'classic';
    if (!visible || this.classic.hidden) this.endDrag();
    this.keyboard.sync(this.locale);
    this.hardware.sync(state, visible);
    this.touchDeck.setChecked(state.touchDeckVisible);
    this.deckReset.sync(this.locale, state.touchDeckVisible === this.touchDevice);
    this.rate.setValue(state.playOptions.inputRateHz);
    this.rateReset.sync(this.locale, state.playOptions.inputRateHz !== DEFAULT_PLAY_OPTIONS.inputRateHz);
    const { startPercent, rangePercent } = state.touchAirOptions;
    this.airStart.slider.setValue(startPercent);
    this.airRange.slider.setValue(rangePercent);
    this.airStart.reset.sync(this.locale, startPercent !== DEFAULT_TOUCH_AIR_OPTIONS.startPercent);
    this.airRange.reset.sync(this.locale, rangePercent !== DEFAULT_TOUCH_AIR_OPTIONS.rangePercent);
    const defaults = startPercent === DEFAULT_TOUCH_AIR_OPTIONS.startPercent && rangePercent === DEFAULT_TOUCH_AIR_OPTIONS.rangePercent;
    if (defaults && document.activeElement === this.resetAir) this.airStart.slider.input.focus({ preventScroll: true });
    this.resetAir.hidden = defaults;
  }

  updateTouchStats(stats: TouchContactStats): void {
    this.touchStats = stats;
    this.stats.textContent = t(this.locale, 'inpTouchTestStats', {
      current: stats.current, peak: stats.peak, interruptions: stats.interruptions,
    });
  }

  updateLiveMonitor(groundMask: number, airMask: number): void {
    this.hardware.updateLiveMonitor(groundMask, airMask);
  }

  dispose(): void {
    this.keyboard.cancel();
    this.endDrag();
    this.judgement.close();
    this.hardware.dispose();
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.touch.titleEl.textContent = t(loc, 'inpSecDeckTitle');
    this.testTitle.textContent = t(loc, 'inpTouchTestTitle');
    this.touchTestSurface.textContent = t(loc, 'inpTouchTestPrompt');
    this.updateTouchStats(this.touchStats);
    this.airStart.slider.setLabel(t(loc, 'optTouchAirStart'), t(loc, 'sliderResetTitle'));
    this.airRange.slider.setLabel(t(loc, 'optTouchAirRange'), t(loc, 'sliderResetTitle'));
    setButtonLabel(this.resetAir, t(loc, 'optTouchAirReset'));
    this.touchDeck.setCopy(t(loc, 'inpTouchDeckLabel'));
    this.rateLabel.textContent = t(loc, 'inpPollingRateLabel');
    this.rate.setLabels([], t(loc, 'inpPollingRateLabel'));
  }

  private readonly finishDrag = (event: PointerEvent): void => {
    if (event.pointerId === this.dragId) this.endDrag();
  };

  private endDrag(): void {
    if (this.dragId === null) return;
    this.dragId = null;
    window.removeEventListener('pointerup', this.finishDrag, true);
    window.removeEventListener('pointercancel', this.finishDrag, true);
    this.previewAir?.('hide');
  }
}
