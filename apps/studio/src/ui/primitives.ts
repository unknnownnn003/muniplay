import type { ScoreRank } from '@muniplay/core';

export interface ButtonProps {
  label?: string;
  title?: string;
  shortcut?: string;
  variant?: 'default' | 'primary' | 'ghost';
  iconSvg?: string;
  className?: string;
  testId?: string;
  onClick: () => void;
}

export function createButton(props: ButtonProps): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  const classes = ['btn'];
  if (props.variant === 'primary') classes.push('btn-primary');
  else if (props.variant === 'ghost') classes.push('btn-ghost');
  if (props.className) classes.push(props.className);
  btn.className = classes.join(' ');
  if (props.title) btn.title = props.title;
  if (props.testId) btn.dataset.testid = props.testId;

  if (props.iconSvg) {
    const iconSpan = document.createElement('span');
    iconSpan.style.display = 'inline-flex';
    iconSpan.style.alignItems = 'center';
    iconSpan.innerHTML = props.iconSvg;
    btn.appendChild(iconSpan);
  }
  if (props.label) {
    const lbl = document.createElement('span');
    lbl.className = 'btn-label';
    lbl.textContent = props.label;
    btn.appendChild(lbl);
  }
  if (props.shortcut) {
    const kbd = document.createElement('span');
    kbd.className = 'kbd-hint';
    kbd.textContent = props.shortcut;
    btn.appendChild(kbd);
  }
  btn.addEventListener('click', props.onClick);
  return btn;
}

export function setButtonLabel(btn: HTMLButtonElement, label: string, title?: string): void {
  const lbl = btn.querySelector<HTMLSpanElement>('.btn-label');
  if (lbl) {
    lbl.textContent = label;
  } else {
    btn.textContent = label;
  }
  if (title !== undefined) {
    btn.title = title;
  }
}

export interface SegmentedOption<T extends string | number> {
  readonly value: T;
  readonly label: string;
  readonly title?: string;
  readonly tone?: 'default' | 'accent';
}

export interface SegmentedControl<T extends string | number> {
  readonly element: HTMLDivElement;
  setValue(value: T): void;
  setLabels(
    labels: ReadonlyArray<{ value: T; label: string; title?: string }>,
    ariaLabel?: string,
  ): void;
}

export function createSegmented<T extends string | number>(props: {
  ariaLabel: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testId?: string;
}): SegmentedControl<T> {
  const root = document.createElement('div');
  root.className = 'segmented';
  root.setAttribute('role', 'radiogroup');
  root.setAttribute('aria-label', props.ariaLabel);
  if (props.testId) root.dataset.testid = props.testId;

  const buttons = new Map<T, HTMLButtonElement>();
  const ordered: Array<{ value: T; btn: HTMLButtonElement }> = [];

  for (const opt of props.options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(opt.value === props.value));
    btn.tabIndex = opt.value === props.value ? 0 : -1;
    btn.textContent = opt.label;
    btn.dataset.value = String(opt.value);
    if (opt.title) btn.title = opt.title;
    if (opt.tone) btn.dataset.tone = opt.tone;

    btn.addEventListener('click', () => {
      setValue(opt.value);
      props.onChange(opt.value);
    });

    btn.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
      ev.preventDefault();
      ev.stopPropagation();
      const idx = ordered.findIndex((o) => o.value === opt.value);
      if (idx < 0) return;
      const nextIdx =
        ev.key === 'ArrowRight'
          ? (idx + 1) % ordered.length
          : (idx - 1 + ordered.length) % ordered.length;
      const target = ordered[nextIdx];
      setValue(target.value);
      target.btn.focus();
      props.onChange(target.value);
    });

    buttons.set(opt.value, btn);
    ordered.push({ value: opt.value, btn });
    root.appendChild(btn);
  }

  function setValue(next: T): void {
    for (const [val, btn] of buttons) {
      const active = val === next;
      btn.setAttribute('aria-checked', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
  }

  function setLabels(
    labels: ReadonlyArray<{ value: T; label: string; title?: string }>,
    ariaLabel?: string,
  ): void {
    if (ariaLabel !== undefined) {
      root.setAttribute('aria-label', ariaLabel);
    }
    for (const item of labels) {
      const btn = buttons.get(item.value);
      if (btn) {
        btn.textContent = item.label;
        if (item.title !== undefined) btn.title = item.title;
      }
    }
  }

  return { element: root, setValue, setLabels };
}

let controlDescriptionId = 0;

function describeControl(control: HTMLElement, description: HTMLElement): void {
  if (!description.id) description.id = `control-description-${++controlDescriptionId}`;
  control.setAttribute('aria-describedby', description.id);
}

export interface SwitchControl {
  readonly element: HTMLDivElement;
  setChecked(checked: boolean): void;
  setCopy(label: string, description?: string): void;
}

export function createSwitch(props: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}): SwitchControl {
  const row = document.createElement('div');
  row.className = 'ctrl-row';

  const labelWrap = document.createElement('div');
  labelWrap.className = 'ctrl-label-wrap';
  const lbl = document.createElement('span');
  lbl.className = 'ctrl-label';
  lbl.textContent = props.label;
  labelWrap.appendChild(lbl);

  let descEl: HTMLSpanElement | null = null;
  if (props.description) {
    descEl = document.createElement('span');
    descEl.className = 'ctrl-desc';
    descEl.textContent = props.description;
    labelWrap.appendChild(descEl);
  }

  const sw = document.createElement('button');
  sw.type = 'button';
  sw.className = 'switch-btn';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-label', props.label);
  sw.setAttribute('aria-checked', String(props.checked));
  if (props.testId) sw.dataset.testid = props.testId;

  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  sw.appendChild(thumb);
  if (descEl) describeControl(sw, descEl);

  let state = props.checked;
  sw.addEventListener('click', () => {
    state = !state;
    sw.setAttribute('aria-checked', String(state));
    props.onChange(state);
  });

  row.appendChild(labelWrap);
  row.appendChild(sw);

  return {
    element: row,
    setChecked(checked: boolean): void {
      state = checked;
      sw.setAttribute('aria-checked', String(checked));
    },
    setCopy(label: string, description?: string): void {
      lbl.textContent = label;
      sw.setAttribute('aria-label', label);
      if (description !== undefined) {
        if (!descEl) {
          descEl = document.createElement('span');
          descEl.className = 'ctrl-desc';
          labelWrap.appendChild(descEl);
        }
        descEl.textContent = description;
        describeControl(sw, descEl);
      }
    },
  };
}

export interface SliderControl {
  readonly element: HTMLDivElement;
  readonly input: HTMLInputElement;
  setValue(value: number): void;
  setLabel(label: string, resetTitle?: string, description?: string): void;
  refreshReadout(): void;
}

export function createSlider(props: {
  label: string;
  description?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  defaultValue: number;
  formatValue: (v: number) => string;
  formatSub?: (v: number) => string;
  onChange: (v: number) => void;
  onReset?: () => void;
  testId?: string;
}): SliderControl {
  const wrap = document.createElement('div');
  wrap.className = 'slider-control';

  const top = document.createElement('div');
  top.className = 'slider-top';

  const lbl = document.createElement('label');
  lbl.className = 'ctrl-label';
  lbl.textContent = props.label;

  const readouts = document.createElement('div');
  readouts.className = 'slider-readouts';

  const valEl = document.createElement('span');
  valEl.className = 'slider-val';
  valEl.title = 'Double-click to reset to default';

  const subEl = document.createElement('span');
  subEl.className = 'slider-sub';

  readouts.appendChild(valEl);
  if (props.formatSub) readouts.appendChild(subEl);

  top.appendChild(lbl);
  top.appendChild(readouts);

  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'range-input';
  input.min = String(props.min);
  input.max = String(props.max);
  input.step = String(props.step);
  input.value = String(props.value);
  input.setAttribute('aria-label', props.label);
  if (props.testId) input.dataset.testid = props.testId;

  const desc = props.description ? document.createElement('span') : null;
  if (desc) {
    desc.className = 'ctrl-desc';
    desc.textContent = props.description!;
    describeControl(input, desc);
  }

  function renderReadouts(v: number): void {
    const value = props.formatValue(v);
    valEl.textContent = value;
    input.setAttribute('aria-valuetext', value);
    if (props.formatSub) {
      subEl.textContent = props.formatSub(v);
    }
  }

  function applyReset(): void {
    input.value = String(props.defaultValue);
    renderReadouts(props.defaultValue);
    if (props.onReset) props.onReset();
    else props.onChange(props.defaultValue);
  }

  input.addEventListener('input', () => {
    const v = Number(input.value);
    renderReadouts(v);
    props.onChange(v);
  });

  input.addEventListener('dblclick', applyReset);
  valEl.addEventListener('dblclick', applyReset);

  renderReadouts(Number(input.value));

  wrap.appendChild(top);
  wrap.appendChild(input);
  if (desc) wrap.appendChild(desc);

  return {
    element: wrap,
    input,
    setValue(v: number): void {
      input.value = String(v);
      renderReadouts(Number(input.value));
    },
    setLabel(label: string, resetTitle?: string, description?: string): void {
      lbl.textContent = label;
      input.setAttribute('aria-label', label);
      if (desc && description !== undefined) desc.textContent = description;
      if (resetTitle !== undefined) {
        valEl.title = resetTitle;
      }
    },
    refreshReadout(): void {
      renderReadouts(Number(input.value));
    },
  };
}

export interface SelectControl<T extends string> {
  readonly element: HTMLDivElement;
  readonly selectEl: HTMLSelectElement;
  setValue(value: T): void;
  setCopy(label: string, description?: string): void;
  setOptions(options: ReadonlyArray<{ value: T; label: string }>): void;
}

export function createSelect<T extends string>(props: {
  label: string;
  description?: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  testId?: string;
}): SelectControl<T> {
  const row = document.createElement('div');
  row.className = 'ctrl-row';

  const labelWrap = document.createElement('div');
  labelWrap.className = 'ctrl-label-wrap';
  const lbl = document.createElement('label');
  lbl.className = 'ctrl-label';
  lbl.textContent = props.label;
  labelWrap.appendChild(lbl);
  let descEl: HTMLSpanElement | null = null;
  if (props.description) {
    descEl = document.createElement('span');
    descEl.className = 'ctrl-desc';
    descEl.textContent = props.description;
    labelWrap.appendChild(descEl);
  }

  const select = document.createElement('select');
  select.className = 'select-field';
  select.setAttribute('aria-label', props.label);
  if (props.testId) select.dataset.testid = props.testId;

  function populateOptions(opts: ReadonlyArray<{ value: T; label: string }>, keepValue: string): void {
    select.innerHTML = '';
    for (const opt of opts) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      select.appendChild(o);
    }
    select.value = keepValue;
  }

  populateOptions(props.options, props.value);
  if (descEl) describeControl(select, descEl);

  select.addEventListener('change', () => {
    props.onChange(select.value as T);
  });

  row.appendChild(labelWrap);
  row.appendChild(select);

  return {
    element: row,
    selectEl: select,
    setValue(v: T): void {
      select.value = v;
    },
    setCopy(label: string, description?: string): void {
      lbl.textContent = label;
      select.setAttribute('aria-label', label);
      if (description !== undefined) {
        if (!descEl) {
          descEl = document.createElement('span');
          descEl.className = 'ctrl-desc';
          labelWrap.appendChild(descEl);
        }
        descEl.textContent = description;
        describeControl(select, descEl);
      }
    },
    setOptions(options: ReadonlyArray<{ value: T; label: string }>): void {
      const cur = select.value;
      populateOptions(options, cur);
    },
  };
}

export function createSection(title: string, tag?: string): {
  section: HTMLElement;
  titleEl: HTMLHeadingElement;
  tagEl: HTMLSpanElement | null;
} {
  const section = document.createElement('section');
  section.className = 'panel-section';

  const head = document.createElement('div');
  head.className = 'section-head';

  const h = document.createElement('h3');
  h.className = 'section-title';
  h.textContent = title;
  head.appendChild(h);

  let tagEl: HTMLSpanElement | null = null;
  if (tag !== undefined) {
    tagEl = document.createElement('span');
    tagEl.className = 'section-tag';
    tagEl.textContent = tag;
    head.appendChild(tagEl);
  }

  section.appendChild(head);
  return { section, titleEl: h, tagEl };
}

export function formatScore(score: number): string {
  const safe = Math.max(0, Math.min(1_010_000, Math.round(score)));
  return safe.toLocaleString('en-US');
}

export function formatTimeMs(ms: number): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = Math.floor(safe / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const centi = Math.floor((safe % 1000) / 10);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(centi).padStart(2, '0')}`;
}

export function getDifficultyCode(diff: number): string {
  switch (diff) {
    case 0:
      return 'BAS';
    case 1:
      return 'ADV';
    case 2:
      return 'EXP';
    case 3:
      return 'MAS';
    case 4:
      return 'ULT';
    case 5:
      return 'WE';
    default:
      return 'MAS';
  }
}

export function getDifficultyLabel(diff: number): string {
  switch (diff) {
    case 0:
      return 'BASIC';
    case 1:
      return 'ADVANCED';
    case 2:
      return 'EXPERT';
    case 3:
      return 'MASTER';
    case 4:
      return 'ULTIMA';
    case 5:
      return "WORLD'S END";
    default:
      return 'MASTER';
  }
}

export function getRankTier(rank: ScoreRank): 'sss' | 'ss' | 's' | 'base' {
  if (rank === 'SSS+' || rank === 'SSS') return 'sss';
  if (rank === 'SS+' || rank === 'SS') return 'ss';
  if (rank === 'S+' || rank === 'S') return 's';
  return 'base';
}
