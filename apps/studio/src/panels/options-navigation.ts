import { JUDGE_RANGE_COPY, t, type I18nKey, type StudioLocale } from '../i18n/index.js';
import type { StudioState } from '../store.js';
import { createButton, createSection, createSegmented, setButtonLabel } from '../ui/primitives.js';

const SESSION_CATEGORY = 'muniplay.studio.options.category';
const CATEGORIES = ['play', 'timing', 'display', 'sound', 'profile'] as const;
type Category = typeof CATEGORIES[number];
const TITLES: Record<Category, I18nKey> = {
  play: 'optSecScrollTitle',
  timing: 'optSecTimingTitle',
  display: 'optSecFieldTitle',
  sound: 'optSecAudioTitle',
  profile: 'optSecProfileTitle',
};

type InputSection = 'keyboard' | 'touch' | 'hardware';
const INPUT_RESULTS: ReadonlyArray<{ target: InputSection; title: I18nKey; aliases: string; copy?: readonly I18nKey[] }> = [
  { target: 'keyboard', title: 'inpSecKbTitle', aliases: '键位 改键 按键绑定 jianwei jw gaijian gj remap keybind key mapping' },
  {
    target: 'touch', title: 'inpSecDeckTitle', aliases: '触屏 触控 划动 覆盖 宽度 chumo cm chukong swipe multitouch calibration',
    copy: ['inpTouchTestTitle', 'inpTouchDeckLabel', 'optTouchJudgement', 'optTouchClassic', 'optTouchStroke',
      'optTouchCoverage', 'optTouchTravel', 'optTouchCalibrate', 'optTouchAirStart', 'optTouchAirRange'],
  },
  { target: 'hardware', title: 'inpSecHwTitle', aliases: '手台 shoutai st controller tasoller 源控 yuancon brokenithm sega openithm hid usb serial' },
];

const ALIASES: Record<string, string> = {
  'opt-speed': '音符速度 高速 liusu ls yinfusudu yfsd speed hs ハイスピ 6 9 12 sonic',
  'opt-mirror': 'jingxiang jx mirror',
  'opt-track-skip': '跳过 tiaoguo tg track skip early end',
  'opt-offset-a': '延迟 延时 yanchi yc yanshi ys offset latency delay',
  'opt-offset-b': '延迟 判定偏移 yanchi yc pianyi py pandingpianyi pdpy offset latency delay 判定調整',
  'opt-judge-ranges': '判定区间 判定范围 pandingqujian pdqj judgement windows',
  'opt-quality': '画质 卡顿 帧率 huazhi hz kadun kd zhenlv zl fps graphics performance',
  'opt-field-wall': 'sudden lane cover dangban db',
  'opt-field-wall-skin': 'sudden lane cover dangban db',
  'opt-guide-line': '分轨线 fenguixian fgx lane lines guide',
  'opt-skill': 'jineng jn skill 技能 血条 gauge',
  'opt-skill-grade': 'jineng jn skill rank level',
  'opt-se-master': '打击音 dajiyin djy se hit sounds 打音',
  'opt-se-preset': '打击音 dajiyin djy se hit sounds 打音',
  'opt-character': '企鹅 qie qe penguin avatar',
  'opt-field-info': '连击 lianji lj combo fast late',
};

function searchTerms(query: string): string[] {
  return normalize(query).trim().split(/[\s,/]+/).filter(Boolean);
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function matches(terms: readonly string[], normalized: string): boolean {
  return terms.every(term => /^[a-z0-9]{1,2}$/.test(term)
    ? normalized.split(/[^a-z0-9]+/).includes(term)
    : normalized.includes(term));
}

export function addSettingReset(
  parent: HTMLElement,
  control: HTMLElement,
  onReset: () => void,
  testId?: string,
) {
  const button = createButton({
    variant: 'ghost', className: 'setting-reset', testId, onClick: onReset,
  });
  button.hidden = true;
  parent.append(button);
  return {
    sync(locale: StudioLocale, changed: boolean): void {
      const label = t(locale, 'optResetItem');
      setButtonLabel(button, label);
      const field = control.matches('button, input, select, [role="radiogroup"]') ? control
        : control.querySelector<HTMLElement>('input, select, [role="radiogroup"], button');
      const name = field?.getAttribute('aria-label') || control.querySelector('label, .ctrl-label')?.textContent || (control.matches('label') ? control.textContent : null);
      button.setAttribute('aria-label', name ? t(locale, 'optResetNamed', { name }) : label);
      if (!changed && document.activeElement === button) {
        const focusable = field?.matches('[role="radiogroup"]')
          ? field.querySelector<HTMLElement>('[tabindex="0"]') : field;
        focusable?.focus({ preventScroll: true });
      }
      button.hidden = !changed;
    },
  };
}

interface Setting {
  control: HTMLElement;
  copy?: readonly I18nKey[] | ((locale: StudioLocale) => string);
  aliases?: string;
  available?: (state: StudioState) => boolean;
  changed?: (state: StudioState) => boolean;
  reset?: () => void;
  searchGroup?: HTMLDetailsElement;
  children?: HTMLElement[];
}

type RegisteredSetting = Setting & {
  row: HTMLDivElement;
  group?: HTMLElement;
  resetControl?: ReturnType<typeof addSettingReset>;
};

export class OptionsNavigation {
  readonly search = document.createElement('input');
  private readonly categories;
  private readonly header = document.createElement('div');
  private readonly empty = document.createElement('div');
  private readonly emptyText = document.createElement('p');
  private readonly clearButton: HTMLButtonElement;
  private readonly inputResults = createSection('');
  private readonly inputLinks;
  private readonly inputIndex = INPUT_RESULTS.map(result => {
    const keys = [result.title, ...(result.copy ?? [])];
    return normalize([result.aliases, ...keys.map(key => t('zh-CN', key)), ...keys.map(key => t('en', key))].join(' '));
  });
  private readonly sections = new Map<Category, ReturnType<typeof createSection>>();
  private readonly settings = new Map<Category, RegisteredSetting[]>();
  private readonly groups = new Map<HTMLElement, boolean>();
  private readonly searchGroups = new Map<HTMLDetailsElement, boolean>();
  private readonly temporarilyOpened = new Map<HTMLDetailsElement, boolean>();
  private selected: Category = 'play';
  private searchIndex = new WeakMap<HTMLElement, string>();
  private state: StudioState;

  constructor(private readonly root: HTMLDivElement, state: StudioState, openInput: (target: InputSection) => void) {
    this.state = state;
    try {
      const saved = window.sessionStorage.getItem(SESSION_CATEGORY);
      this.selected = CATEGORIES.find(category => category === saved) ?? this.selected;
    } catch {
      // Session storage may be unavailable in embedded WebViews.
    }
    this.search.type = 'search';
    this.search.className = 'text-input';
    this.search.dataset.testid = 'opt-search';
    this.search.spellcheck = false;
    this.search.autocomplete = 'off';
    this.search.addEventListener('input', () => this.refreshFromTop());
    this.categories = createSegmented({
      ariaLabel: '',
      testId: 'opt-categories',
      options: CATEGORIES.map(value => ({ value, label: '', tone: 'accent' })),
      value: this.selected,
      onChange: value => {
        this.selected = value;
        try {
          window.sessionStorage.setItem(SESSION_CATEGORY, value);
        } catch {
          // Keep the selection in memory.
        }
        this.search.value = '';
        this.refreshFromTop();
      },
    });
    this.header.className = 'options-toolbar';
    this.header.append(this.search, this.categories.element);
    root.append(this.header);
    for (const category of CATEGORIES) {
      const section = createSection('');
      this.sections.set(category, section);
      this.settings.set(category, []);
      root.append(section.section);
    }
    this.inputLinks = INPUT_RESULTS.map(result => createButton({
      variant: 'ghost',
      testId: `opt-input-${result.target}`,
      onClick: () => {
        this.clearSearch();
        openInput(result.target);
      },
    }));
    this.inputResults.section.append(...this.inputLinks);
    this.empty.className = 'panel-section options-empty';
    this.emptyText.className = 'ctrl-desc';
    this.emptyText.setAttribute('role', 'status');
    this.clearButton = createButton({
      variant: 'ghost', testId: 'opt-clear-search', onClick: () => {
        this.clearSearch();
        this.search.focus();
      },
    });
    this.empty.append(this.emptyText, this.clearButton);
    root.append(this.inputResults.section, this.empty);
    this.setLocale(state.locale);
  }

  section(category: Category): HTMLElement {
    return this.sections.get(category)!.section;
  }

  add(category: Category, setting: Setting, parent = this.section(category)): void {
    const row = document.createElement('div');
    row.className = 'setting-item';
    row.append(setting.control, ...(setting.children ?? []));
    const id = setting.control.dataset.testid ?? setting.control.querySelector<HTMLElement>('[data-testid]')?.dataset.testid;
    const resetControl = setting.reset
      ? addSettingReset(row, setting.control, setting.reset, id ? `${id}-reset` : undefined)
      : undefined;
    const group = parent === this.section(category) ? undefined : parent;
    if (group) this.groups.set(group, false);
    if (setting.searchGroup) this.searchGroups.set(setting.searchGroup, false);
    parent.append(row);
    this.settings.get(category)!.push({
      ...setting, aliases: [setting.aliases, id && ALIASES[id]].filter(Boolean).join(' '),
      row, group, resetControl,
    });
  }

  removeWithin(category: Category, container: HTMLElement): void {
    const settings = this.settings.get(category)!;
    this.settings.set(category, settings.filter(setting => !container.contains(setting.row)));
  }

  invalidateSearch(control?: HTMLElement): void {
    if (control) this.searchIndex.delete(control);
    else this.searchIndex = new WeakMap();
  }

  setLocale(locale: StudioLocale): void {
    this.invalidateSearch();
    const label = t(locale, 'optSearch');
    this.search.placeholder = label;
    this.search.setAttribute('aria-label', label);
    this.categories.setLabels(CATEGORIES.map(value => ({ value, label: t(locale, TITLES[value]) })), t(locale, 'optCategoryAria'));
    for (const [category, section] of this.sections) section.titleEl.textContent = t(locale, TITLES[category]);
    this.inputResults.titleEl.textContent = t(locale, 'optInputResults');
    this.inputLinks.forEach((link, i) => setButtonLabel(link, t(locale, 'optInputResult', { name: t(locale, INPUT_RESULTS[i].title) })));
    this.emptyText.textContent = t(locale, 'optSearchEmpty');
    setButtonLabel(this.clearButton, t(locale, 'optClearSearch'));
  }

  clearSearch(): boolean {
    if (!this.search.value) return false;
    this.search.value = '';
    this.refreshFromTop();
    return true;
  }

  private refreshFromTop(): void {
    this.sync(this.state);
    if (this.root.parentElement) this.root.parentElement.scrollTop = 0;
  }

  sync(state: StudioState): void {
    this.state = state;
    const terms = searchTerms(this.search.value);
    const searching = terms.length > 0;
    if (!searching) {
      for (const [details, open] of this.temporarilyOpened) details.open = open;
      this.temporarilyOpened.clear();
    }
    for (const group of this.groups.keys()) this.groups.set(group, false);
    for (const group of this.searchGroups.keys()) this.searchGroups.set(group, false);
    let found = false;
    for (const category of CATEGORIES) {
      let categoryFound = false;
      let modified = false;
      for (const setting of this.settings.get(category)!) {
        const changed = setting.changed?.(state) ?? false;
        const available = setting.available?.(state) ?? true;
        const visible = available && (!searching || this.matchesSetting(terms, setting));
        setting.row.hidden = !visible;
        setting.resetControl?.sync(state.locale, changed);
        modified ||= changed;
        categoryFound ||= visible;
        if (visible && setting.group) this.groups.set(setting.group, true);
        if (visible && setting.searchGroup) this.searchGroups.set(setting.searchGroup, true);
      }
      const button = this.categories.element.querySelector<HTMLElement>(`[data-value="${category}"]`)!;
      button.setAttribute('aria-checked', String(!searching && this.selected === category));
      button.dataset.modified = String(modified && !searching);
      if (modified) button.setAttribute('aria-label', t(state.locale, 'optCategoryModified', { name: t(state.locale, TITLES[category]) }));
      else button.removeAttribute('aria-label');
      const section = this.sections.get(category)!;
      section.section.hidden = searching ? !categoryFound : this.selected !== category;
      section.titleEl.parentElement!.hidden = !searching;
      found ||= categoryFound;
    }
    for (const [group, visible] of this.groups) group.hidden = !visible;
    for (const [group, visible] of this.searchGroups) {
      group.hidden = !visible;
      if (searching && visible) {
        if (!this.temporarilyOpened.has(group)) this.temporarilyOpened.set(group, group.open);
        group.open = true;
      }
    }
    let inputFound = false;
    this.inputLinks.forEach((link, i) => {
      const visible = searching && matches(terms, this.inputIndex[i]);
      link.hidden = !visible;
      inputFound ||= visible;
    });
    this.root.dataset.searching = String(searching);
    this.inputResults.section.hidden = !inputFound;
    this.empty.hidden = !searching || found || inputFound;
  }

  private matchesSetting(terms: readonly string[], setting: RegisteredSetting): boolean {
    const control = setting.control;
    const cached = this.searchIndex.get(control);
    if (cached !== undefined) return matches(terms, cached);
    const copy = setting.copy;
    const translated = (['zh-CN', 'en'] as const).map(locale => typeof copy === 'function' ? copy(locale)
      : copy?.map(key => t(locale, key)).join(' ') ?? '');
    const labels = Array.from(control.querySelectorAll('[aria-label], option, .ctrl-desc, .ctrl-label, .palette-name, .seg-btn'))
      .map(node => node.getAttribute('aria-label') ?? node.textContent);
    const descriptions = setting.children?.filter(child => child.classList.contains('ctrl-desc'))
      .map(child => child.textContent) ?? [];
    const index = normalize([setting.aliases, ...translated, ...labels, ...descriptions].join(' '));
    this.searchIndex.set(control, index);
    return matches(terms, index);
  }
}

export function judgeRangeSearch(locale: StudioLocale): string {
  const copy = JUDGE_RANGE_COPY[locale];
  const ja = JUDGE_RANGE_COPY.ja;
  return [copy.enabled, copy.inPlay, copy.ground, copy.flick, copy.air, copy.mine, copy.opacity, copy.hint, ja.enabled].join(' ');
}

export function createSettingsConfirmation(testId: string) {
  const element = document.createElement('div');
  element.className = 'settings-confirmation';
  element.dataset.testid = testId;
  element.hidden = true;
  const message = document.createElement('div');
  message.className = 'ctrl-desc';
  message.id = `${testId}-message`;
  element.setAttribute('role', 'group');
  element.setAttribute('aria-labelledby', message.id);
  const actions = document.createElement('div');
  actions.className = 'input-actions';
  let pending: { run: () => void; cancel?: () => void; trigger: HTMLElement } | null = null;

  function dismiss(restoreFocus = false): void {
    const previous = pending;
    pending = null;
    element.hidden = true;
    if (restoreFocus) previous?.trigger.focus();
  }

  function cancel(): void {
    const previous = pending;
    dismiss(true);
    previous?.cancel?.();
  }

  const cancelButton = createButton({
    variant: 'ghost', testId: `${testId}-cancel`, onClick: cancel,
  });
  const confirmButton = createButton({
    variant: 'primary', testId: `${testId}-apply`, onClick: () => {
      const previous = pending;
      dismiss(true);
      previous?.run();
    },
  });
  element.addEventListener('keydown', event => {
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.code === 'Space' || event.code === 'Enter') {
      event.stopPropagation();
    }
  });
  actions.append(cancelButton, confirmButton);
  element.append(message, actions);
  return {
    element,
    dismiss,
    show(locale: StudioLocale, prompt: string, label: string, trigger: HTMLElement, run: () => void, onCancel?: () => void) {
      pending = { run, cancel: onCancel, trigger };
      message.textContent = prompt;
      setButtonLabel(cancelButton, t(locale, 'optCancel'));
      setButtonLabel(confirmButton, label);
      cancelButton.setAttribute('aria-describedby', message.id);
      element.hidden = false;
      cancelButton.focus();
    },
  };
}
