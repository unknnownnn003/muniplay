import { type StudioLocale, t } from '../i18n/index.js';
import { createButton } from './primitives.js';

export class ShortcutHelp {
  readonly element = document.createElement('div');
  private readonly heading = document.createElement('h2');
  private readonly list = document.createElement('dl');
  private readonly closeBtn = createButton({ label: '×', variant: 'ghost', className: 'btn-icon',
    onClick: () => this.close() });
  private origin: HTMLElement | null = null;

  constructor() {
    this.element.className = 'shortcut-help';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.heading.id = 'studio-shortcuts-title';
    this.element.setAttribute('aria-labelledby', this.heading.id);
    const head = document.createElement('div');
    head.className = 'shortcut-help-head';
    head.append(this.heading, this.closeBtn);
    this.element.append(head, this.list);
    window.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (!this.element.contains(target) && !this.origin?.contains(target)) this.close();
    });
  }

  open(locale: StudioLocale, origin: HTMLElement, rows: readonly (readonly [string, string])[]): void {
    this.origin = origin;
    this.heading.textContent = t(locale, 'shortcutHelp');
    this.closeBtn.setAttribute('aria-label', t(locale, 'shortcutClose'));
    this.list.replaceChildren();
    for (const [key, label] of rows) {
      const term = document.createElement('dt');
      const desc = document.createElement('dd');
      term.textContent = key;
      desc.textContent = label;
      this.list.append(term, desc);
    }
    this.element.hidden = false;
    this.closeBtn.focus();
  }

  close(restoreFocus = true): boolean {
    if (this.element.hidden) return false;
    this.element.hidden = true;
    if (restoreFocus) this.origin?.focus();
    this.origin = null;
    return true;
  }
}
