import type { ChartData } from '@muniplay/core';
import { type StudioLocale, t } from '../i18n/index.js';
import { formatTimeMs } from './primitives.js';

export interface MinimapScrubberOptions {
  onSeek: (ms: number) => void;
  onLoopChange: (startMs: number | null, endMs: number | null) => void;
}

type DragTarget = 'none' | 'playhead' | 'loopA' | 'loopB';

const DENSITY_BINS = 240;
const HANDLE_HIT_PX = 9;

/**
 * High-DPI Canvas2D Soflan / BPM & Note-Density Minimap Scrubber
 * with draggable A-B practice loop brackets.
 */
export class MinimapScrubber {
  readonly element: HTMLDivElement;
  private readonly slider: HTMLInputElement;
  private locale: StudioLocale = 'en';
  private sliderLabels: string[] = [];
  private lastSliderSecond = -1;
  private hoverLabel = '';
  private hoverWidth = 0;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly base = document.createElement('canvas');
  private readonly playedBase = document.createElement('canvas');
  private readonly baseCtx: CanvasRenderingContext2D | null;
  private readonly playedBaseCtx: CanvasRenderingContext2D | null;
  private readonly opts: MinimapScrubberOptions;
  private readonly resizeObserver: ResizeObserver | null = null;

  private chart: ChartData | null = null;
  private durationMs = 1000;
  private curMs = 0;
  private loopStartMs: number | null = null;
  private loopEndMs: number | null = null;
  private hoverMs: number | null = null;

  private readonly densityBins = new Float32Array(DENSITY_BINS);
  private maxBinDensity = 1;
  private dragTarget: DragTarget = 'none';
  private cssW = 320;
  private cssH = 46;
  private dpr = 1;
  private visible = true;
  private baseDirty = true;
  private lastDrawnMs = -1;

  constructor(opts: MinimapScrubberOptions) {
    this.opts = opts;
    this.element = document.createElement('div');
    this.element.className = 'scrubber-host';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'scrubber-canvas';
    this.canvas.dataset.testid = 'minimap-scrubber';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.slider = document.createElement('input');
    this.slider.type = 'range';
    this.slider.className = 'scrubber-slider';
    this.slider.dataset.testid = 'playback-position';
    this.slider.min = '0';
    this.slider.step = 'any';
    this.slider.disabled = true;
    this.slider.addEventListener('input', () => this.opts.onSeek(this.slider.valueAsNumber * 1000));
    this.slider.addEventListener('keydown', this.onSliderKey);
    this.element.append(this.canvas, this.slider);
    this.ctx = this.canvas.getContext('2d');
    this.baseCtx = this.ctx ? this.base.getContext('2d') : null;
    this.playedBaseCtx = this.ctx ? this.playedBase.getContext('2d') : null;

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (let i = 0; i < entries.length; i++) {
          const cr = entries[i].contentRect;
          if (cr.width > 0 && cr.height > 0) {
            this.resize(cr.width, cr.height);
          }
        }
      });
      this.resizeObserver.observe(this.element);
    }
    this.resize(320, 46);
  }

  setChart(chart: ChartData | null, audioDurationMs = 0): void {
    this.chart = chart;
    this.baseDirty = true;
    this.densityBins.fill(0);
    this.maxBinDensity = 1;

    if (!chart) {
      this.durationMs = 1000;
      this.updateSliderLabels();
      this.draw();
      return;
    }

    this.durationMs = Math.max(1000, chart.finalMsec + 1500, audioDurationMs);
    this.updateSliderLabels();
    const invDur = 1 / this.durationMs;
    const ticks = chart.judgeTicks;
    for (let i = 0; i < ticks.length; i++) {
      const b = Math.floor(ticks[i].msec * invDur * DENSITY_BINS);
      if (b >= 0 && b < DENSITY_BINS) {
        this.densityBins[b] += 1;
        if (this.densityBins[b] > this.maxBinDensity) {
          this.maxBinDensity = this.densityBins[b];
        }
      }
    }
    this.draw();
  }

  setProgress(curMs: number): void {
    this.curMs = Math.max(0, Math.min(this.durationMs, curMs));
    this.updateSlider();
    if (this.curMs !== this.lastDrawnMs || this.baseDirty) this.draw();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.lastDrawnMs = -1;
      this.hoverMs = null;
      this.dragTarget = 'none';
    }
  }

  setLoopRange(startMs: number | null, endMs: number | null): void {
    if (this.loopStartMs === startMs && this.loopEndMs === endMs) return;
    this.loopStartMs = startMs;
    this.loopEndMs = endMs;
    this.baseDirty = true;
    this.draw();
  }

  getDurationMs(): number {
    return this.durationMs;
  }

  setLocale(locale: StudioLocale): void {
    this.locale = locale;
    this.slider.setAttribute('aria-label', t(locale, 'scrubberAria'));
    this.updateSliderLabels();
  }

  setEnabled(enabled: boolean): void {
    this.slider.disabled = !enabled;
  }

  private updateSliderLabels(): void {
    const duration = formatTimeMs(this.durationMs);
    this.slider.max = String(this.durationMs / 1000);
    this.sliderLabels = Array.from({ length: Math.floor(this.durationMs / 1000) + 1 }, (_, i) =>
      t(this.locale, 'scrubberPosition', { time: formatTimeMs(i * 1000).slice(0, -3), duration }));
    this.lastSliderSecond = -1;
    this.curMs = Math.min(this.curMs, this.durationMs);
    this.updateSlider();
  }

  private updateSlider(): void {
    if (this.slider.valueAsNumber !== this.curMs / 1000) this.slider.valueAsNumber = this.curMs / 1000;
    const second = Math.floor(this.curMs / 1000);
    if (this.lastSliderSecond === second) return;
    this.lastSliderSecond = second;
    this.slider.setAttribute('aria-valuetext', this.sliderLabels[second]);
  }

  private readonly onSliderKey = (ev: KeyboardEvent): void => {
    let ms = this.curMs;
    switch (ev.key) {
      case 'ArrowLeft':
      case 'ArrowDown': ms -= 1000; break;
      case 'ArrowRight':
      case 'ArrowUp': ms += 1000; break;
      case 'PageDown': ms -= 10_000; break;
      case 'PageUp': ms += 10_000; break;
      case 'Home': ms = 0; break;
      case 'End': ms = this.durationMs; break;
      default: return;
    }
    ev.preventDefault();
    if (ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    this.setProgress(Math.max(0, Math.min(this.durationMs, ms)));
    this.opts.onSeek(this.curMs);
  };

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
  }

  private resize(w: number, h: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!this.baseDirty && w === this.cssW && h === this.cssH && dpr === this.dpr) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    const width = Math.max(1, Math.round(w * dpr));
    const height = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.baseDirty = true;
    this.draw();
  }

  private clientXToMs(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 1;
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    return norm * this.durationMs;
  }

  private msToX(ms: number): number {
    return (Math.max(0, Math.min(this.durationMs, ms)) / this.durationMs) * this.cssW;
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (this.slider.disabled || (ev.button !== 0 && ev.pointerType === 'mouse')) return;
    ev.preventDefault();
    try {
      this.canvas.setPointerCapture(ev.pointerId);
    } catch {
      // ignore
    }

    const rect = this.canvas.getBoundingClientRect();
    const localX = ev.clientX - rect.left;

    const a = this.loopStartMs === null ? Infinity : Math.abs(localX - this.msToX(this.loopStartMs));
    const b = this.loopEndMs === null ? Infinity : Math.abs(localX - this.msToX(this.loopEndMs));
    if (Math.min(a, b) <= HANDLE_HIT_PX) {
      this.dragTarget = a <= b ? 'loopA' : 'loopB';
      return;
    }

    this.dragTarget = 'playhead';
    const ms = this.clientXToMs(ev.clientX);
    this.setProgress(ms);
    this.opts.onSeek(ms);
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (this.slider.disabled) return;
    const ms = this.clientXToMs(ev.clientX);
    this.hoverMs = ms;
    this.hoverLabel = formatTimeMs(ms);
    if (this.ctx) {
      this.ctx.font = '500 10px JetBrains Mono, monospace';
      this.hoverWidth = this.ctx.measureText(this.hoverLabel).width + 8;
    }

    if (this.dragTarget === 'playhead') {
      this.curMs = ms;
      this.updateSlider();
      this.opts.onSeek(ms);
    } else if (this.dragTarget === 'loopA') {
      const end = this.loopEndMs ?? this.durationMs;
      const clampedA = Math.max(0, Math.min(end - 250, ms));
      this.loopStartMs = clampedA;
      this.baseDirty = true;
      this.opts.onLoopChange(this.loopStartMs, this.loopEndMs);
    } else if (this.dragTarget === 'loopB') {
      const start = this.loopStartMs ?? 0;
      const clampedB = Math.min(this.durationMs, Math.max(start + 250, ms));
      this.loopEndMs = clampedB;
      this.baseDirty = true;
      this.opts.onLoopChange(this.loopStartMs, this.loopEndMs);
    } else {
      // Update hover cursor for draggable A/B handles
      const rect = this.canvas.getBoundingClientRect();
      const localX = ev.clientX - rect.left;
      const nearA =
        this.loopStartMs !== null && Math.abs(localX - this.msToX(this.loopStartMs)) <= HANDLE_HIT_PX;
      const nearB =
        this.loopEndMs !== null && Math.abs(localX - this.msToX(this.loopEndMs)) <= HANDLE_HIT_PX;
      this.canvas.style.cursor = nearA || nearB ? 'ew-resize' : 'pointer';
    }

    this.draw();
  };

  private readonly onPointerUp = (): void => {
    this.dragTarget = 'none';
  };

  private readonly onPointerLeave = (): void => {
    if (this.dragTarget === 'none') {
      this.hoverMs = null;
      this.draw();
    }
  };

  private drawBase(ctx: CanvasRenderingContext2D, played: boolean): void {
    const w = this.cssW;
    const h = this.cssH;
    const canvas = ctx.canvas;
    if (canvas.width !== this.canvas.width) canvas.width = this.canvas.width;
    if (canvas.height !== this.canvas.height) canvas.height = this.canvas.height;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Inset well background
    ctx.fillStyle = '#080b12';
    ctx.fillRect(0, 0, canvas.width / this.dpr, canvas.height / this.dpr);

    // Subtle baseline & mid grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 10);
    ctx.lineTo(w, h - 10);
    ctx.stroke();

    if (this.chart) {
      // 2. Soflan & DCM bands (top 8px telemetry strip)
      const sfl = this.chart.soflanIntervals;
      for (let i = 0; i < sfl.length; i++) {
        const iv = sfl[i];
        const x0 = this.msToX(iv.startMs);
        const x1 = Math.max(x0 + 1.5, this.msToX(iv.endMs));
        if (iv.speedRate < 0) {
          ctx.fillStyle = 'rgba(242, 75, 153, 0.72)'; // Reverse scroll: magenta
        } else if (iv.speedRate === 0) {
          ctx.fillStyle = 'rgba(245, 200, 76, 0.78)'; // Freeze: gold
        } else if (iv.speedRate > 1.05) {
          ctx.fillStyle = 'rgba(58, 196, 255, 0.55)'; // Speed up: cyan
        } else if (iv.speedRate < 0.95) {
          ctx.fillStyle = 'rgba(46, 232, 154, 0.5)'; // Slow down: emerald
        } else {
          continue;
        }
        ctx.fillRect(x0, 0, x1 - x0, 5);
      }

      const dcms = this.chart.dcmIntervals;
      ctx.fillStyle = 'rgba(168, 85, 247, 0.65)';
      for (let i = 0; i < dcms.length; i++) {
        const x0 = this.msToX(dcms[i].startMs);
        const x1 = Math.max(x0 + 1.5, this.msToX(dcms[i].endMs));
        ctx.fillRect(x0, 5, x1 - x0, 3);
      }

      // 3. BPM Change ticks
      const bpms = this.chart.bpmTable;
      ctx.fillStyle = 'rgba(245, 200, 76, 0.55)';
      for (let i = 1; i < bpms.length; i++) {
        const x = this.msToX(bpms[i].msec);
        ctx.fillRect(x, 0, 1, h);
      }

      // 4. Note-Density Histogram Bars
      const barW = w / DENSITY_BINS;
      const plotH = h - 14;
      for (let i = 0; i < DENSITY_BINS; i++) {
        const v = this.densityBins[i];
        if (v <= 0) continue;
        const norm = v / this.maxBinDensity;
        const barH = Math.max(2, norm * plotH);
        const bx = i * barW;
        ctx.fillStyle = played
          ? `rgba(58, 196, 255, ${0.35 + norm * 0.5})`
          : `rgba(148, 168, 198, ${0.18 + norm * 0.34})`;
        ctx.fillRect(bx, h - 4 - barH, Math.max(1, barW - 0.6), barH);
      }
    }

    // 5. A-B Practice Loop Region & Draggable Handles
    if (this.loopStartMs !== null || this.loopEndMs !== null) {
      const ax = this.loopStartMs !== null ? this.msToX(this.loopStartMs) : 0;
      const bx = this.loopEndMs !== null ? this.msToX(this.loopEndMs) : w;

      if (this.loopStartMs !== null && this.loopEndMs !== null && bx > ax) {
        ctx.fillStyle = 'rgba(245, 200, 76, 0.14)';
        ctx.fillRect(ax, 0, bx - ax, h);
      }

      if (this.loopStartMs !== null) {
        ctx.fillStyle = '#f5c84c';
        ctx.fillRect(ax - 1, 0, 2, h);
        ctx.fillRect(ax - 1, 0, 11, 13);
        ctx.fillStyle = '#06080d';
        ctx.font = '700 9px JetBrains Mono, monospace';
        ctx.fillText('A', ax + 1.5, 10);
      }
      if (this.loopEndMs !== null) {
        ctx.fillStyle = '#f5c84c';
        ctx.fillRect(bx - 1, 0, 2, h);
        ctx.fillRect(bx - 10, 0, 11, 13);
        ctx.fillStyle = '#06080d';
        ctx.font = '700 9px JetBrains Mono, monospace';
        ctx.fillText('B', bx - 7.5, 10);
      }
    }

    ctx.restore();
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || !this.visible || !this.baseCtx || !this.playedBaseCtx) return;
    if (this.baseDirty) {
      this.drawBase(this.baseCtx, false);
      this.drawBase(this.playedBaseCtx, true);
      this.baseDirty = false;
    }
    const w = this.cssW;
    const h = this.cssH;
    const px = this.msToX(this.curMs);
    const barW = w / DENSITY_BINS;
    const playedWidth = Math.min(this.canvas.width, Math.round((Math.floor(px / barW) + 1) * barW * this.dpr));
    ctx.drawImage(this.base, 0, 0);
    if (playedWidth > 0) {
      const height = this.canvas.height;
      ctx.drawImage(this.playedBase, 0, 0, playedWidth, height, 0, 0, playedWidth, height);
    }
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 6. Hover Preview Line + Time Readout
    if (this.hoverMs !== null) {
      const hx = this.msToX(this.hoverMs);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(hx, 0, 1, h);

      ctx.font = '500 10px JetBrains Mono, monospace';
      const tw = this.hoverWidth;
      const tx = Math.max(2, Math.min(w - tw - 2, hx - tw / 2));
      ctx.fillStyle = 'rgba(11, 15, 23, 0.9)';
      ctx.fillRect(tx, h - 16, tw, 14);
      ctx.fillStyle = '#eef2f9';
      ctx.fillText(this.hoverLabel, tx + 4, h - 6);
    }

    // 7. Live Playhead Cursor
    ctx.fillStyle = '#eef2f9';
    ctx.fillRect(px - 1, 0, 2, h);
    ctx.fillStyle = '#3ac4ff';
    ctx.beginPath();
    ctx.moveTo(px - 4, 0);
    ctx.lineTo(px + 4, 0);
    ctx.lineTo(px, 5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    this.lastDrawnMs = this.curMs;
  }
}
