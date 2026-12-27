import type { PlayerTelemetry } from '@muniplay/player';
import { version } from '../../package.json';
import { type I18nKey, type StudioLocale, t } from '../i18n/index.js';
import type { StudioQuality } from '../store.js';
import { createButton, createSwitch, setButtonLabel } from '../ui/primitives.js';

export type StudioTelemetry = PlayerTelemetry & {
  qualityPending?: boolean;
  rafHz?: number;
  presentHz?: number;
  frameP95Ms?: number;
  longFrameRatio?: number;
  renderer: { adapter?: string; canvasWidth?: number; canvasHeight?: number };
};

export const QUALITY_LABELS: Record<StudioQuality, I18nKey> = {
  auto: 'optQualityAuto',
  high: 'optQualityHigh',
  medium: 'optQualityMedium',
  low: 'optQualityLow',
  minimal: 'optQualityMinimal',
};

function browserInfo(ua: string) {
  const version = /\b(?:Headless)?Chrome\/([\d.]+)/.exec(ua)?.[1];
  const firefox = /\bFirefox\/([\d.]+)/.exec(ua)?.[1];
  const webkit = /\bAppleWebKit\/([\d.]+)/.exec(ua)?.[1];
  const engine = version ? `Chromium ${version}` : firefox ? `Gecko ${firefox}` : webkit ? `WebKit ${webkit}` : undefined;
  const android = /\bAndroid[^;)]*;([^)]*)\)/.exec(ua)?.[1];
  const model = android?.split(';')
    .map(part => part.trim().replace(/\s+Build\/.*$/, ''))
    .find(part => part && !/^(?:K|wv|mobile|[a-z]{2}(?:-[a-z]{2})?)$/i.test(part));
  const appleDevice = /\((iPad|iPhone|iPod)(?:[; )])/.exec(ua)?.[1];
  return { engine, model: model ?? appleDevice };
}

function formatMetrics(telemetry: StudioTelemetry, locale: StudioLocale, overlay = false) {
  const { renderer } = telemetry;
  const missing = overlay ? '--' : t(locale, 'performanceUnknown');
  const number = (value: number | null | undefined, digits: number, unit = '') =>
    typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : missing;
  const size = (w?: number, h?: number) => w !== undefined && h !== undefined ? `${w}×${h}` : missing;
  const qualityLabel = (value: StudioQuality) => t(locale, QUALITY_LABELS[value]);
  const timeUnit = overlay ? '' : ' ms';
  return {
    number, size, qualityLabel,
    active: qualityLabel(telemetry.activeQuality),
    internalSize: size(renderer.renderWidth, renderer.renderHeight),
    msaa: number(renderer.msaaSamples, 0),
    raf: number(telemetry.rafHz, overlay ? 0 : 1, overlay ? '' : ' Hz'),
    present: number(telemetry.presentHz, overlay ? 0 : 1, overlay ? '' : ' Hz'),
    p95: number(telemetry.frameP95Ms, 1, timeUnit),
    longFrames: number(
      telemetry.longFrameRatio === undefined ? undefined : telemetry.longFrameRatio * 100,
      overlay ? 0 : 1, '%'),
    frameTime: [telemetry.cpuFrameMs, telemetry.hudCpuMs, renderer.gpuFrameMs]
      .map(value => number(value, overlay ? 1 : 2, timeUnit)).join(overlay ? '/' : ' / '),
    clock: number(telemetry.clock.lastPhaseErrorMs, overlay ? 1 : 2, timeUnit),
  };
}

function shortAdapter(adapter: string | undefined, limit: number): string {
  if (!adapter) return '--';
  const name = /^ANGLE \([^,]+,\s*([^,]+)/.exec(adapter)?.[1] ?? adapter;
  return name.replace(/\s*\((?:R|TM)\)/gi, '')
    .replace(/^(?:NVIDIA|Qualcomm|ARM|Intel|AMD|Apple)\s+/i, '').trim().slice(0, limit);
}

interface PerformancePanelOptions {
  debugOverlay: boolean;
  onDebugOverlay(enabled: boolean): void;
  onGpuTiming(enabled: boolean): void;
}

export class PerformancePanel {
  readonly element = document.createElement('details');
  readonly overlay = document.createElement('div');
  private readonly overlayBox = document.createElement('div');
  private readonly overlayText = document.createTextNode('');
  private readonly summary = document.createElement('summary');
  private readonly report = document.createElement('textarea');
  private readonly status = document.createElement('div');
  private readonly timing;
  private readonly debugSwitch;
  private readonly copyButton;
  private readonly browser = browserInfo(navigator.userAgent);
  private visible = false;
  private sample: {
    telemetry: StudioTelemetry;
    quality: StudioQuality;
    canvasWidth: number;
    canvasHeight: number;
    width: number;
    height: number;
    dpr: number;
  } | null = null;

  constructor(private locale: StudioLocale, options: PerformancePanelOptions) {
    this.element.className = 'performance-panel';
    this.summary.className = 'ctrl-label';
    this.report.readOnly = true;
    this.report.rows = 12;
    this.report.className = 'performance-report';
    this.report.dataset.testid = 'performance-report';
    this.status.className = 'ctrl-desc';
    this.status.setAttribute('role', 'status');
    this.timing = createSwitch({
      label: t(locale, 'performanceGpuTiming'), description: t(locale, 'performanceGpuTimingDesc'),
      checked: false, testId: 'performance-gpu-timing', onChange: options.onGpuTiming,
    });
    this.debugSwitch = createSwitch({
      label: t(locale, 'performanceDebugOverlay'), description: t(locale, 'performanceDebugOverlayDesc'),
      checked: options.debugOverlay, testId: 'performance-debug-overlay', onChange: options.onDebugOverlay,
    });
    this.copyButton = createButton({
      label: t(locale, 'performanceCopy'), variant: 'ghost', testId: 'performance-copy',
      onClick: () => { void this.copy(); },
    });
    this.element.append(this.summary, this.debugSwitch.element, this.timing.element, this.report, this.copyButton, this.status);
    this.overlay.className = 'stage-debug-overlay';
    this.overlay.dataset.testid = 'stage-debug-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.hidden = true;
    this.overlayBox.className = 'stage-debug-text';
    this.overlayBox.append(this.overlayText);
    this.overlay.append(this.overlayBox);
    this.element.addEventListener('toggle', () => this.render());
    this.setLocale(locale);
  }

  setLocale(locale: StudioLocale): void {
    this.locale = locale;
    const title = t(locale, 'performanceTitle');
    this.summary.textContent = title;
    this.report.setAttribute('aria-label', title);
    this.timing.setCopy(t(locale, 'performanceGpuTiming'), t(locale, 'performanceGpuTimingDesc'));
    this.debugSwitch.setCopy(t(locale, 'performanceDebugOverlay'), t(locale, 'performanceDebugOverlayDesc'));
    setButtonLabel(this.copyButton, t(locale, 'performanceCopy'));
    this.status.textContent = '';
    this.render();
  }

  update(telemetry: StudioTelemetry, quality: StudioQuality, canvas: HTMLCanvasElement): void {
    this.sample = {
      telemetry: { ...telemetry, renderer: { ...telemetry.renderer } },
      quality, canvasWidth: canvas.width, canvasHeight: canvas.height,
      width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio,
    };
    this.render();
    this.renderOverlay(telemetry);
  }

  setDebugOverlay(enabled: boolean): void {
    this.debugSwitch.setChecked(enabled);
  }

  setOverlayVisible(visible: boolean): void {
    if (this.overlay.hidden === visible) this.overlay.hidden = !visible;
  }

  positionOverlay(frame: DOMRectReadOnly, controls: readonly DOMRectReadOnly[]): void {
    if (this.overlay.hidden) return;
    const area = this.overlay.getBoundingClientRect();
    if (!area.width || !area.height || !frame.width || !frame.height) return;
    const padding = 4;
    const barWidth = Math.min(420, area.width - padding * 2);
    const stackedWidth = 224;
    const stackedHeight = 56;
    const compactHeight = 29;
    const sideWidth = 144;
    const sideHeight = 68;
    const candidates = [
      { x: area.left + padding, y: area.top + padding, width: stackedWidth, height: stackedHeight,
        fits: frame.left - area.left >= stackedWidth + padding * 2, layout: 'stacked' },
      { x: area.right - stackedWidth - padding, y: area.top + padding, width: stackedWidth, height: stackedHeight,
        fits: area.right - frame.right >= stackedWidth + padding * 2, layout: 'stacked' },
      { x: area.left + padding, y: area.top + padding, width: barWidth, height: compactHeight,
        fits: frame.top - area.top >= compactHeight + padding * 2 && barWidth >= 224, layout: 'bar' },
      { x: area.left + padding, y: area.bottom - compactHeight - padding, width: barWidth, height: compactHeight,
        fits: area.bottom - frame.bottom >= compactHeight + padding * 2 && barWidth >= 224, layout: 'bar' },
      { x: area.left + padding, y: area.top + padding, width: sideWidth, height: sideHeight,
        fits: frame.left - area.left >= sideWidth + padding * 2, layout: 'side' },
      { x: area.right - sideWidth - padding, y: area.top + padding, width: sideWidth, height: sideHeight,
        fits: area.right - frame.right >= sideWidth + padding * 2, layout: 'side' },
    ];
    const cornerX = Math.max(area.left, frame.left) + padding;
    const placement = candidates.find(({ x, y, width, height, fits }) => fits && controls.every(rect =>
      !rect.width || !rect.height || x + width + padding <= rect.left || x >= rect.right + padding ||
      y + height + padding <= rect.top || y >= rect.bottom + padding,
    )) ?? {
      x: cornerX,
      y: Math.max(area.top, frame.top) + padding,
      width: Math.max(0, frame.left + frame.width * 0.30 - cornerX),
      layout: 'corner',
    };
    if (this.overlayBox.dataset.layout !== placement.layout) this.overlayBox.dataset.layout = placement.layout;
    const style = this.overlayBox.style;
    style.left = `${placement.x - area.left}px`;
    style.top = `${placement.y - area.top}px`;
    style.setProperty('--debug-width', `${placement.width}px`);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.render();
  }

  private render(): void {
    if (!this.visible || !this.element.open) return;
    const text = this.sample ? this.format() : t(this.locale, 'performanceNoSample');
    if (this.report.value !== text) this.report.value = text;
    this.copyButton.disabled = !this.sample;
  }

  private format(): string {
    const { telemetry, quality, canvasWidth, canvasHeight, width, height, dpr } = this.sample!;
    const { renderer } = telemetry;
    const loc = this.locale;
    const unknown = t(loc, 'performanceUnknown');
    const metrics = formatMetrics(telemetry, loc);
    const { number, size, qualityLabel } = metrics;
    const line = (key: I18nKey, value: string) => `${t(loc, key)}  ${value}`;
    return [
      line('performanceVersion', version),
      line('performanceEngine', this.browser.engine ?? unknown),
      line('performanceDevice', this.browser.model ?? unknown),
      line('performanceGpu', renderer.adapter || unknown),
      line('performanceBackend', renderer.backend),
      line('performanceQuality', `${qualityLabel(quality)} / ${metrics.active}`),
      line('performanceCanvas', size(renderer.canvasWidth ?? canvasWidth, renderer.canvasHeight ?? canvasHeight)),
      line('performanceInternal', metrics.internalSize),
      line('performanceHud', size(telemetry.hudWidth, telemetry.hudHeight)),
      line('performanceMsaa', metrics.msaa),
      line('performanceRaf', metrics.raf),
      line('performancePresent', metrics.present),
      line('performanceP95', metrics.p95),
      line('performanceLongFrames', metrics.longFrames),
      line('performanceFrameTime', metrics.frameTime),
      line('performanceClockError', metrics.clock),
      line('performanceViewport', `${size(width, height)} / ${number(dpr, 2)}`),
    ].join('\n');
  }

  private renderOverlay(telemetry: StudioTelemetry): void {
    if (this.overlay.hidden) return;
    const { present, raf, p95, longFrames, frameTime, active, internalSize, msaa, clock } =
      formatMetrics(telemetry, this.locale, true);
    const { adapter, backend } = telemetry.renderer;
    const layout = this.overlayBox.dataset.layout;
    const fps = `${present}/${raf} FPS/rAF`;
    const pacing = `P95 ${p95}ms · ${longFrames}`;
    const quality = `${active} ${internalSize}`;
    const backendShort = backend === 'webgl2' ? 'GL2' : '2D';
    let text: string;
    if (layout === 'stacked') {
      text = `${fps} · ${pacing}\nCPU/HUD/GPU ${frameTime}ms · PLL ${clock}\n${quality} · MSAA ${msaa}\n${backend} ${shortAdapter(adapter, 22)}`;
    } else if (layout === 'side') {
      text = `${fps}\n${pacing}\nC/H/G ${frameTime}ms\n${quality}\n${msaa}× ${backendShort} ${shortAdapter(adapter, 13)}\nPLL ${clock}ms`;
    } else {
      text = `${fps} ${pacing} PLL${clock}\n${layout === 'bar' ? 'C/H/G ' : ''}${frameTime}ms ${quality} ${msaa}× ${backendShort} ${shortAdapter(adapter, 10)}`;
    }
    if (this.overlayText.data !== text) this.overlayText.data = text;
  }

  private async copy(): Promise<void> {
    if (!this.sample) return;
    const text = this.report.value;
    try {
      await navigator.clipboard.writeText(text);
      this.status.textContent = t(this.locale, 'performanceCopied');
      return;
    } catch {
      this.report.focus();
      this.report.select();
    }
    let copied = false;
    try {
      copied = document.execCommand?.('copy') ?? false;
    } catch {
      // Leave the text selected for manual copying.
    }
    this.status.textContent = t(this.locale, copied ? 'performanceCopied' : 'performanceCopyFailed');
  }
}
