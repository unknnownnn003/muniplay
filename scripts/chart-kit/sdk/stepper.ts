export interface StepperOptions {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** Distance of the buttons and arrow keys. Typing reaches the values between. */
  readonly step?: number;
  readonly less: string;
  readonly more: string;
  show(value: number): string;
  /** Reads what the user typed. Null keeps the old value. */
  parse?(typed: string): number | null;
  change(value: number): void;
}

const HOLD_DELAY = 400;
const HOLD_INTERVAL = 70;
/** A finger that starts to scroll cancels the pointer. */
const ENDS = ['pointerup', 'pointercancel'] as const;

/** Reads a number that stands alone, with or without a percent sign. */
export function readNumber(typed: string): number | null {
  const found = /^([-+]?\d+(?:\.\d+)?)\s*%?$/.exec(typed.replace(/[−–]/, '-'));
  return found ? Number(found[1]) : null;
}

/** A value between two buttons: tap for one step, hold for many, or type it. */
export function createStepper(options: StepperOptions): HTMLElement {
  const { label, min, max, step = 1, show, parse = readNumber } = options;
  let { value } = options;
  const group = document.createElement('div');
  group.className = 'group stepper';
  const input = document.createElement('input');
  input.type = 'text';
  // The number pad of iOS has no minus.
  input.inputMode = min < 0 ? 'text' : 'decimal';
  input.autocomplete = 'off';
  input.setAttribute('role', 'spinbutton');
  input.setAttribute('aria-label', label);
  input.setAttribute('aria-valuemin', String(min));
  input.setAttribute('aria-valuemax', String(max));
  const button = (sign: number, name: string) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'btn';
    // The arrow keys of the value do the same.
    element.tabIndex = -1;
    element.textContent = sign < 0 ? '−' : '+';
    element.setAttribute('aria-label', `${label} ${name}`);
    return element;
  };
  const less = button(-1, options.less);
  const more = button(1, options.more);
  const sync = () => {
    input.value = show(value);
    input.setAttribute('aria-valuenow', String(value));
    input.setAttribute('aria-valuetext', input.value);
    less.disabled = value <= min;
    more.disabled = value >= max;
  };
  const set = (next: number) => {
    const old = value;
    value = Math.max(min, Math.min(max, Math.round(next)));
    sync();
    if (value !== old) options.change(value);
  };
  const move = (sign: number) => set(sign > 0 ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step);
  const typed = () => {
    if (!group.isConnected || input.value === show(value)) return;
    set(parse(input.value.normalize('NFKC').trim()) ?? value);
  };

  for (const [element, sign] of [[less, -1], [more, 1]] as const) {
    let timer = 0;
    let held = false;
    const release = () => {
      window.clearTimeout(timer);
      for (const type of ENDS) window.removeEventListener(type, release);
    };
    const repeat = () => {
      // New settings from outside replace the row, and closing hides it, while the finger is still down.
      if (!element.isConnected || element.closest('[hidden]')) return;
      held = true;
      move(sign);
      if (!element.disabled) timer = window.setTimeout(repeat, HOLD_INTERVAL);
    };
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      held = false;
      release();
      // The window hears of the end even when the page hides the button meanwhile.
      for (const type of ENDS) window.addEventListener(type, release);
      timer = window.setTimeout(repeat, HOLD_DELAY);
    });
    element.addEventListener('pointerleave', release);
    element.addEventListener('contextmenu', (event) => event.preventDefault());
    element.addEventListener('click', () => {
      if (!held) move(sign);
      held = false;
    });
  }
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', typed);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const jump = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (jump) {
      event.preventDefault();
      typed();
      move(jump);
    } else if (event.key === 'Enter') {
      typed();
      input.select();
    } else if (event.key === 'Escape') {
      if (input.value !== show(value)) {
        input.value = show(value);
        event.preventDefault();
        event.stopPropagation();
      }
    }
  });
  sync();
  group.append(less, input, more);
  return group;
}
