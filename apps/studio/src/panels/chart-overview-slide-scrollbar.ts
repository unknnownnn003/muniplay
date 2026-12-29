import { slideClamp } from './chart-overview-slide-route.js';

export class SlideTimeScrollbar {
  readonly element = document.createElement('div');
  private readonly thumb = document.createElement('span');
  private from = 0;
  private end = 0;
  private current = 0;
  private span = 1;
  private grab = 0;
  private pointer = -1;
  private frame = 0;
  private next?: PointerEvent;

  constructor(private readonly change: (start: number) => void) {
    this.element.className = 'overview-slide-editor-nav';
    this.element.tabIndex = 0;
    this.element.setAttribute('role', 'scrollbar');
    this.element.setAttribute('aria-orientation', 'vertical');
    this.thumb.className = 'overview-slide-editor-nav-thumb';
    this.element.append(this.thumb);
    this.element.addEventListener('keydown', this.key);
    this.element.addEventListener('pointerdown', this.down);
    this.element.addEventListener('pointermove', this.move);
    this.element.addEventListener('pointerup', this.up);
    this.element.addEventListener('pointercancel', this.cancel);
    this.element.addEventListener('lostpointercapture', this.cancel);
    this.element.addEventListener('wheel', event => {
      if (!event.deltaY) return;
      event.preventDefault();
      this.change(slideClamp(this.current - Math.sign(event.deltaY) * 250, this.from, this.end));
    }, { passive: false });
  }

  update(from: number, to: number, current: number, span: number, text: string): void {
    this.from = from;
    this.end = Math.max(from, to - span);
    this.current = current;
    this.span = span;
    const height = this.thumbFraction();
    const portion = this.end > from ? (current - from) / (this.end - from) : 0;
    this.thumb.style.height = height * 100 + '%';
    this.thumb.style.bottom = portion * (1 - height) * 100 + '%';
    this.element.setAttribute('aria-valuemin', String(from));
    this.element.setAttribute('aria-valuemax', String(this.end));
    this.element.setAttribute('aria-valuenow', String(current));
    this.element.setAttribute('aria-valuetext', text);
  }

  private thumbFraction(): number {
    const height = this.element.clientHeight || 600;
    return Math.min(1, Math.max(28 / height, this.span / (this.span + this.end - this.from)));
  }

  private seek(pointer: PointerEvent): void {
    const bounds = this.element.getBoundingClientRect();
    const height = this.thumbFraction();
    const low = (bounds.bottom - pointer.clientY) / Math.max(1, bounds.height) - this.grab;
    const portion = height < 1 ? slideClamp(low / (1 - height), 0, 1) : 0;
    this.change(this.from + portion * (this.end - this.from));
  }

  private readonly down = (event: PointerEvent): void => {
    if (event.button !== 0 || this.pointer !== -1) return;
    event.preventDefault();
    this.element.focus();
    this.pointer = event.pointerId;
    this.element.setPointerCapture?.(event.pointerId);
    const bounds = this.element.getBoundingClientRect();
    this.grab = event.target === this.thumb ?
      (this.thumb.getBoundingClientRect().bottom - event.clientY) / Math.max(1, bounds.height) : this.thumbFraction() / 2;
    if (event.target !== this.thumb) this.seek(event);
  };

  private readonly move = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointer) return;
    this.next = event;
    if (!this.frame) this.frame = requestAnimationFrame(this.paint);
  };

  private readonly paint = (): void => {
    this.frame = 0;
    const next = this.next;
    this.next = undefined;
    if (next) this.seek(next);
  };

  private readonly up = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointer) return;
    if (this.next) this.seek(event);
    this.cancel(event);
  };

  private readonly cancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointer) return;
    this.pointer = -1;
    this.next = undefined;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  };

  private readonly key = (event: KeyboardEvent): void => {
    let next: number;
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowRight': next = this.current + 250; break;
      case 'ArrowDown':
      case 'ArrowLeft': next = this.current - 250; break;
      case 'PageUp': next = this.current + this.span; break;
      case 'PageDown': next = this.current - this.span; break;
      case 'Home': next = this.from; break;
      case 'End': next = this.end; break;
      default: return;
    }
    event.preventDefault();
    this.change(slideClamp(next, this.from, this.end));
  };
}
