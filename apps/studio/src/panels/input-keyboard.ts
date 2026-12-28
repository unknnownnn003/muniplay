import { DEFAULT_KEYBOARD_BINDINGS, type AirKeyAction, type KeyboardBindingConfig } from '@muniplay/player';
import { t, type StudioLocale } from '../i18n/index.js';
import type { StudioStore } from '../store.js';
import { createButton, createSection, setButtonLabel } from '../ui/primitives.js';
import { createSettingsConfirmation } from './options-navigation.js';

type Target = number | AirKeyAction;
const AIR_KEYS: readonly AirKeyAction[] = ['hold-raise', 'pulse-action', 'step-up', 'step-down'];

function shortKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  switch (code) {
    case 'Comma': return ',';
    case 'Period': return '.';
    case 'Slash': return '/';
    case 'Semicolon': return ';';
    case 'Space': return 'Space';
    case 'ArrowUp': return '↑';
    case 'ArrowDown': return '↓';
    case 'ArrowLeft': return '←';
    case 'ArrowRight': return '→';
    case 'ShiftLeft': return 'L Shift';
    case 'ShiftRight': return 'R Shift';
    default: return code;
  }
}

function bindingKeys(config: KeyboardBindingConfig, target: Target): string[] {
  return typeof target === 'number'
    ? Object.keys(config.lanes).filter(code => config.lanes[code].lanes.length === 1 && config.lanes[code].lanes[0] === target)
    : Object.keys(config.air).filter(code => config.air[code] === target);
}

export class InputKeyboard {
  private readonly section = createSection('');
  readonly element = this.section.section;
  readonly heading = this.section.titleEl;
  private readonly status = document.createElement('div');
  private readonly confirmation = createSettingsConfirmation('keybind-confirm');
  private readonly resetAll: HTMLButtonElement;
  private readonly resetBinding: HTMLButtonElement;
  private readonly banks: HTMLHeadingElement[] = [];
  private readonly buttons = new Map<Target, HTMLButtonElement>();
  private readonly wideKeys = document.createElement('details');
  private readonly shortcuts = document.createElement('div');
  private readonly shortcutLabel = document.createElement('summary');
  private readonly changed = new Set<Target>();
  private locale: StudioLocale;
  private listening: Target | null = null;
  private selected: Target | null = null;
  private pendingShift: string | null = null;

  constructor(private readonly store: StudioStore) {
    this.locale = store.getState().locale;
    this.heading.tabIndex = -1;
    this.status.className = 'ctrl-desc';
    this.status.setAttribute('role', 'status');
    this.status.dataset.testid = 'keybind-status';
    this.element.append(this.status, this.confirmation.element);

    for (let bank = 0; bank < 2; bank++) {
      const group = document.createElement('div');
      group.className = 'keybind-bank';
      const title = document.createElement('h4');
      title.className = 'ctrl-label';
      const grid = document.createElement('div');
      grid.className = 'keybind-grid-16';
      grid.setAttribute('role', 'group');
      this.banks.push(title);
      group.append(title, grid);
      this.element.append(group);
      for (let column = 0; column < 8; column++) {
        const lane = bank * 8 + column;
        const button = this.addBinding(lane, `keybind-lane-${lane}`);
        button.className = 'keybind-cell';
        const position = document.createElement('span');
        position.className = 'keybind-lane';
        position.textContent = String(lane + 1);
        button.prepend(position);
        grid.append(button);
      }
    }

    const air = document.createElement('div');
    air.className = 'keybind-air';
    for (const action of AIR_KEYS) {
      const button = this.addBinding(action, `keybind-air-${action}`);
      const name = document.createElement('span');
      name.className = 'keybind-action';
      button.prepend(name);
      air.append(button);
    }

    const footer = document.createElement('div');
    footer.className = 'input-actions';
    this.resetBinding = createButton({
      variant: 'ghost', testId: 'keybind-reset-one', onClick: () => this.restoreSelected(),
    });
    this.resetAll = createButton({
      variant: 'ghost', testId: 'keybind-reset-btn', onClick: () => {
        this.cancel();
        this.confirmation.show(this.locale, t(this.locale, 'inpResetKeybindsConfirm'),
          t(this.locale, 'inpResetKeybindsBtn'), this.resetAll, () => {
            this.store.resetKeyboardBindings();
            this.sync(this.locale);
            this.status.textContent = t(this.locale, 'inpKeysRestored');
          });
      },
    });
    footer.append(this.resetBinding, this.resetAll);
    this.shortcuts.className = 'ctrl-desc';
    this.wideKeys.className = 'setting-details';
    this.wideKeys.append(this.shortcutLabel, this.shortcuts);
    this.element.append(air, this.wideKeys, footer);
    this.applyLocale();
    this.sync(this.locale);
  }

  get isListening(): boolean {
    return this.listening !== null;
  }

  cancel(): void {
    this.confirmation.dismiss();
    if (this.listening === null) return;
    this.listening = null;
    this.pendingShift = null;
    this.status.textContent = t(this.locale, 'inpRemapCancelled');
    this.sync(this.locale);
  }

  sync(locale: StudioLocale): void {
    if (this.locale !== locale) {
      this.locale = locale;
      this.confirmation.dismiss();
      this.applyLocale();
    }
    const current = this.store.getState().keyboardBindings;
    this.changed.clear();
    for (const [target, button] of this.buttons) {
      const codes = bindingKeys(current, target);
      const defaults = bindingKeys(DEFAULT_KEYBOARD_BINDINGS, target);
      if (codes.length !== defaults.length || defaults.some(code => !codes.includes(code))) this.changed.add(target);
      const keys = codes.map(shortKeyLabel).join(' / ') || '—';
      button.querySelector('.keybind-key')!.textContent = this.listening === target ? '…' : keys;
      button.setAttribute('aria-label', t(this.locale, 'inpKeyBinding', { action: this.targetLabel(target), keys }));
      button.dataset.listening = String(this.listening === target);
      button.dataset.modified = String(this.changed.has(target));
    }
    this.shortcuts.textContent = Object.entries(current.lanes)
      .filter(([, binding]) => binding.lanes.length > 1)
      .map(([code, binding]) => `${shortKeyLabel(code)} ${binding.lanes.map(lane => lane + 1).join('–')}`)
      .join('  ·  ');
    this.wideKeys.hidden = !this.shortcuts.textContent;
    const selected = this.selected;
    this.resetBinding.hidden = selected === null || !this.changed.has(selected);
    if (selected !== null) {
      const label = t(this.locale, 'inpResetSelected', { action: this.targetLabel(selected) });
      setButtonLabel(this.resetBinding, label);
    }
  }

  private applyLocale(): void {
    this.heading.textContent = t(this.locale, 'inpSecKbTitle');
    for (let i = 0; i < 2; i++) {
      const title = t(this.locale, i === 0 ? 'inpLeftBank' : 'inpRightBank');
      this.banks[i].textContent = title;
      this.banks[i].nextElementSibling!.setAttribute('aria-label', title);
    }
    for (const action of AIR_KEYS) this.buttons.get(action)!.querySelector('.keybind-action')!.textContent = this.targetLabel(action);
    setButtonLabel(this.resetAll, t(this.locale, 'inpResetKeybindsBtn'));
    this.shortcutLabel.textContent = t(this.locale, 'inpWideKeys');
    this.status.textContent = this.listening === null ? t(this.locale, 'inpRemapIdle')
      : t(this.locale, 'inpRemapListening', { action: this.targetLabel(this.listening) });
  }

  private addBinding(target: Target, testId: string): HTMLButtonElement {
    const button = createButton({
      variant: 'ghost',
      testId,
      onClick: () => {
        this.confirmation.dismiss();
        button.focus({ preventScroll: true });
        this.selected = target;
        this.listening = target;
        this.pendingShift = null;
        this.status.textContent = t(this.locale, 'inpRemapListening', { action: this.targetLabel(target) });
        this.sync(this.locale);
      },
    });
    const value = document.createElement('span');
    value.className = 'keybind-key';
    button.append(value);
    button.addEventListener('blur', () => { if (this.listening !== null) this.cancel(); });
    button.addEventListener('keydown', this.onKeyDown);
    button.addEventListener('keyup', this.onKeyUp);
    this.buttons.set(target, button);
    return button;
  }

  private targetLabel(target: Target): string {
    if (typeof target === 'number') return t(this.locale, 'inpLane', { lane: target + 1 });
    switch (target) {
      case 'hold-raise': return t(this.locale, 'inpAirHold');
      case 'pulse-action': return t(this.locale, 'inpAirAction');
      case 'step-up': return t(this.locale, 'inpIrStepUp');
      case 'step-down': return t(this.locale, 'inpIrStepDown');
    }
  }

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.code === 'Tab') {
      ev.stopPropagation();
      this.cancel();
      return;
    }
    if (this.listening === null) {
      if (ev.code === 'Enter' || ev.code === 'Space') ev.stopPropagation();
      return;
    }
    if (ev.repeat) return;
    this.pendingShift = null;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) {
      ev.stopPropagation();
      return;
    }
    if (ev.code === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      this.cancel();
      return;
    }
    if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') {
      this.pendingShift = ev.code;
      ev.stopPropagation();
      return;
    }
    if (ev.shiftKey || !ev.code || ev.code === 'Unidentified' || /^(F(?:[1-9]|1[0-2])$|Control|Meta|Alt|OS|PrintScreen)/.test(ev.code)) {
      ev.stopPropagation();
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    this.commitKeys(this.listening, [ev.code]);
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    if (this.listening === null || this.pendingShift !== ev.code) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.commitKeys(this.listening, [ev.code]);
  };

  private restoreSelected(): void {
    if (this.selected === null) return;
    this.buttons.get(this.selected)!.focus({ preventScroll: true });
    this.commitKeys(this.selected, bindingKeys(DEFAULT_KEYBOARD_BINDINGS, this.selected));
  }

  private commitKeys(target: Target, codes: string[]): void {
    const current = this.store.getState().keyboardBindings;
    const oldCodes = bindingKeys(current, target);
    const conflicts: string[] = [];
    for (const code of codes) {
      if (oldCodes.includes(code)) continue;
      const lanes = current.lanes[code]?.lanes;
      const air = current.air[code];
      const action = lanes?.map(lane => this.targetLabel(lane)).join(' / ') || (air && this.targetLabel(air));
      if (action) conflicts.push(t(this.locale, 'inpRemapConflict', { key: shortKeyLabel(code), action }));
    }
    this.listening = null;
    this.pendingShift = null;
    if (conflicts.length) {
      this.status.textContent = t(this.locale, 'inpRemapIdle');
      this.sync(this.locale);
      this.confirmation.show(this.locale, conflicts.join('\n'), t(this.locale, 'inpRemapApply'), this.buttons.get(target)!, () => {
        if (current === this.store.getState().keyboardBindings) this.saveKeys(target, codes, current, oldCodes);
        else this.commitKeys(target, codes);
      }, () => { this.status.textContent = t(this.locale, 'inpRemapCancelled'); });
      return;
    }
    this.saveKeys(target, codes, current, oldCodes);
  }

  private saveKeys(target: Target, codes: string[], current: KeyboardBindingConfig, oldCodes: string[]): void {
    const lanes = { ...current.lanes };
    const air = { ...current.air };
    for (const code of [...oldCodes, ...codes]) {
      delete lanes[code];
      delete air[code];
    }
    for (const code of codes) {
      if (typeof target === 'number') lanes[code] = { lanes: [target], row: target % 2 === 0 ? 0 : 1 };
      else air[code] = target;
    }
    this.store.setKeyboardBindings({ lanes, air });
    this.sync(this.locale);
    this.status.textContent = t(this.locale, codes.length ? 'inpRemapSaved' : 'inpRemapUnassigned', {
      action: this.targetLabel(target), keys: codes.map(shortKeyLabel).join(' / '),
    });
  }
}
