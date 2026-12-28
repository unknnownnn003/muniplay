import type { PlayerTelemetry } from '@muniplay/player';
import { version } from '../../package.json';
import { type I18nKey, type StudioLocale, t } from '../i18n/index.js';
import type { StudioQuality } from '../store.js';
import { createButton, createSwitch, setButtonLabel } from '../ui/primitives.js';
import { addSettingReset } from './options-navigation.js';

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
  const rate = (value: number | undefined, unit = overlay ? '' : ' Hz') =>
    value !== undefined && value > 0 && value < 0.01 ? value.toPrecision(2) + unit
      : number(value, value !== undefined && value > 0 && value < 10 ? 2 : overlay ? 0 : 1, unit);
  const size = (w?: number, h?: number) => w !== undefined && h !== undefined ? `${w}×${h}` : missing;
  const qualityLabel = (value: StudioQuality) => t(locale, QUALITY_LABELS[value]);
  const timeUnit = overlay ? '' : ' ms';
  return {
    number, size, qualityLabel,
    active: qualityLabel(telemetry.activeQuality),
    internalSize: size(renderer.renderWidth, renderer.renderHeight),
    msaa: number(renderer.msaaSamples, 0),
    raf: rate(telemetry.rafHz),
    present: rate(telemetry.presentHz),
    hudSize: size(telemetry.hudWidth, telemetry.hudHeight),
    hudRate: rate(telemetry.hudHz, overlay ? 'Hz' : ' Hz'),
    p95: number(telemetry.frameP95Ms, 1, timeUnit),
    longFrames: number(
      telemetry.longFrameRatio === undefined ? undefined : telemetry.longFrameRatio * 100,
      overlay ? 0 : 1, '%'),
    frameTime: [telemetry.cpuFrameMs, telemetry.hudCpuMs, renderer.gpuFrameMs]
      .map(value => number(value, overlay ? 1 : 2, timeUnit)).join(overlay ? '/' : ' / '),
    clock: number(telemetry.clock.lastPhaseErrorMs, overlay ? 1 : 2, timeUnit),
  };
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
  private readonly timingReset;
  private readonly debugReset;
  private timingEnabled = false;
  private debugEnabled: boolean;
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

  constructor(private locale: StudioLocale, private readonly options: PerformancePanelOptions) {
    this.element.className = 'performance-panel setting-details';
    this.debugEnabled = options.debugOverlay;
    this.summary.className = 'ctrl-label';
    this.report.readOnly = true;
    this.report.rows = 12;
    this.report.className = 'performance-report';
    this.report.dataset.testid = 'performance-report';
    this.status.className = 'ctrl-desc';
    this.status.setAttribute('role', 'status');
    this.timing = createSwitch({
      label: t(locale, 'performanceGpuTiming'), description: t(locale, 'performanceGpuTimingDesc'),
      checked: false, testId: 'performance-gpu-timing', onChange: enabled => {
        this.timingEnabled = enabled;
        this.timingReset.sync(this.locale, enabled);
        options.onGpuTiming(enabled);
      },
    });
    this.debugSwitch = createSwitch({
      label: t(locale, 'performanceDebugOverlay'), description: t(locale, 'performanceDebugOverlayDesc'),
      checked: options.debugOverlay, testId: 'performance-debug-overlay', onChange: options.onDebugOverlay,
    });
    this.copyButton = createButton({
      label: t(locale, 'performanceCopy'), variant: 'ghost', testId: 'performance-copy',
      onClick: () => { void this.copy(); },
    });
    const debug = document.createElement('div');
    debug.className = 'setting-item';
    debug.append(this.debugSwitch.element);
    this.debugReset = addSettingReset(debug, this.debugSwitch.element, () => options.onDebugOverlay(false));
    const timing = document.createElement('div');
    timing.className = 'setting-item';
    timing.append(this.timing.element);
    this.timingReset = addSettingReset(timing, this.timing.element, () => this.resetGpuTiming());
    this.element.append(this.summary, debug, timing, this.report, this.copyButton, this.status);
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
    this.debugReset.sync(locale, this.debugEnabled);
    this.timingReset.sync(locale, this.timingEnabled);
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

  get gpuTimingEnabled(): boolean {
    return this.timingEnabled;
  }

  resetGpuTiming(): void {
    if (!this.timingEnabled) return;
    this.timingEnabled = false;
    this.timing.setChecked(false);
    this.timingReset.sync(this.locale, false);
    this.options.onGpuTiming(false);
  }

  setDebugOverlay(enabled: boolean): void {
    this.debugEnabled = enabled;
    this.debugSwitch.setChecked(enabled);
    this.debugReset.sync(this.locale, enabled);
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
    const stackedHeight = 39;
    const compactHeight = 29;
    const sideWidth = 144;
    const sideHeight = 36;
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
      width: Math.max(0, Math.min(frame.right - padding, area.right - padding,
        Math.max(cornerX + 224, frame.left + frame.width * 0.30)) - cornerX),
      layout: 'corner',
    };
    if (this.overlayBox.dataset.layout !== placement.layout) this.overlayBox.dataset.layout = placement.layout;
    const style = this.overlayBox.style;
    style.left = `${placement.x - area.left}px`;
    style.top = `${placement.y - area.top}px`;
    style.maxHeight = placement.layout === 'bar' ? '' : `${stackedHeight}px`;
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
      line('performanceEngine', this.browser.engine ?? (telemetry.chromiumMajor ? `Chromium ${telemetry.chromiumMajor}` : unknown)),
      line('performanceDevice', this.browser.model ?? unknown),
      line('performanceGpu', renderer.adapter || unknown),
      line('performanceBackend', renderer.backend),
      line('performanceQuality', `${qualityLabel(quality)} / ${metrics.active}`),
      line('performanceCanvas', size(renderer.canvasWidth ?? canvasWidth, renderer.canvasHeight ?? canvasHeight)),
      line('performanceInternal', metrics.internalSize),
      line('performanceHud', `${metrics.hudSize} / ${metrics.hudRate}`),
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
    const { present, raf, p95, longFrames, frameTime, hudSize, hudRate } =
      formatMetrics(telemetry, this.locale, true);
    const engine = telemetry.chromiumMajor ? ` · Chromium ${telemetry.chromiumMajor}` : '';
    const fps = `${present}/${raf} FPS/rAF${engine}`;
    const hud = `HUD ${hudSize} ${hudRate}`;
    const text = this.overlayBox.dataset.layout === 'bar'
      ? `${fps} · P95 ${p95}ms · ${longFrames}\nC/H/G ${frameTime}ms · ${hud}`
      : `${fps}\nC/H/G ${frameTime}ms\n${hud}`;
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
