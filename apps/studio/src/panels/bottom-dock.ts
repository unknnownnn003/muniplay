import { CHART_RESOLUTION, type ChartData } from '@muniplay/core';
import {
  type InputHub,
  VirtualTouchDeckAdapter,
} from '@muniplay/player';
import { type StudioLocale, t } from '../i18n/index.js';
import type { StudioState } from '../store.js';
import { MinimapScrubber } from '../ui/minimap-scrubber.js';
import { createButton, formatTimeMs, setButtonLabel } from '../ui/primitives.js';

export interface BottomDockCallbacks {
  onTogglePlay: () => void;
  onRestart: () => void;
  onStepMeasure: (deltaBars: number) => void;
  onSeek: (ms: number) => void;
  onSetLoopA: () => void;
  onSetLoopB: () => void;
  onClearLoop: () => void;
  onLoopRangeDrag: (startMs: number | null, endMs: number | null) => void;
  onPlaybackRateChange: (rate: number) => void;
  onPitchModeToggle: () => void;
}

const PLAY_ICON =
  '<svg width="13" height="13" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.8L12.2 7L3 12.2V1.8Z"/></svg>';
const PAUSE_ICON =
  '<svg width="13" height="13" viewBox="0 0 14 14" fill="currentColor"><rect x="2.5" y="2" width="3.2" height="10" rx="0.8"/><rect x="8.3" y="2" width="3.2" height="10" rx="0.8"/></svg>';
const RESTART_ICON =
  '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4L2.5 6.7"/><path d="M2.5 3.2v3.5H6"/></svg>';
const PREV_ICON =
  '<svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M8.8 3L4.8 7l4 4"/><path d="M3 3v8"/></svg>';
const NEXT_ICON =
  '<svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5.2 3l4 4-4 4"/><path d="M11 3v8"/></svg>';

const PLAYBACK_RATES = [0.25, 0.5, 0.75, 0.85, 0.9, 1.0, 1.1, 1.25, 1.5, 2.0];

function sampleChartTelemetry(
  chart: ChartData | null,
  curMs: number,
): { bar: number; tick: number; bpm: number; sfl: number } {
  if (!chart || chart.bpmTable.length === 0) {
    return { bar: 0, tick: 0, bpm: 120, sfl: 1.0 };
  }

  const bpms = chart.bpmTable;
  let lo = 0;
  let hi = bpms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (bpms[mid].msec <= curMs) lo = mid;
    else hi = mid - 1;
  }
  const seg = bpms[lo];
  const bpm = seg.bpm;
  const elapsedMs = Math.max(0, curMs - seg.msec);
  const ticksPerMs = (bpm / 60000) * (CHART_RESOLUTION / 4);
  const resTick = Math.max(0, Math.floor(seg.resTick + elapsedMs * ticksPerMs));
  const bar = Math.floor(resTick / CHART_RESOLUTION);
  const tick = resTick % CHART_RESOLUTION;

  let sfl = 1.0;
  const intervals = chart.soflanIntervals;
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i];
    if (iv.timelineId === 0 && curMs >= iv.startMs && curMs < iv.endMs) {
      sfl += iv.speedRate - 1.0;
    }
  }

  return { bar, tick, bpm, sfl };
}

export class BottomDock {
  readonly element: HTMLElement;
  readonly scrubber: MinimapScrubber;

  private locale: StudioLocale;

  private readonly touchBandEl: HTMLDivElement;
  private readonly opticalContainerEl: HTMLDivElement;
  private readonly leftAirWingEl: HTMLDivElement;
  private readonly rightAirWingEl: HTMLDivElement;
  private readonly sliderGridEl: HTMLDivElement;
  private readonly padEls: HTMLDivElement[] = [];
  private readonly leftBeamEls: HTMLDivElement[] = [];
  private readonly rightBeamEls: HTMLDivElement[] = [];

  private readonly playBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly prevBarBtn: HTMLButtonElement;
  private readonly nextBarBtn: HTMLButtonElement;
  private readonly timeEl: HTMLDivElement;
  private readonly barTickEl: HTMLElement;
  private readonly bpmSflEl: HTMLElement;
  private readonly loopABtn: HTMLButtonElement;
  private readonly loopBBtn: HTMLButtonElement;
  private readonly loopClearBtn: HTMLButtonElement;
  private readonly rateLblEl: HTMLSpanElement;
  private readonly rateSelect: HTMLSelectElement;
  private readonly pitchBtn: HTMLButtonElement;

  private touchDeckLeftAdapter: VirtualTouchDeckAdapter | null = null;
  private touchDeckRightAirAdapter: VirtualTouchDeckAdapter | null = null;
  private chart: ChartData | null = null;
  private durationMs = 1000;
  private timelineVisible = true;
  private readoutVisible = true;

  constructor(initialState: StudioState, callbacks: BottomDockCallbacks) {
    this.locale = initialState.locale;

    this.element = document.createElement('footer');
    this.element.className = 'studio-dock';

    // --- 1. Signature Optical 16x2 Capacitive Touch Slider + Left/Right 6-Beam IR Wings (44px) ---
    this.touchBandEl = document.createElement('div');
    this.touchBandEl.className = 'touch-deck-band';
    this.touchBandEl.dataset.testid = 'studio-touch-deck';

    this.opticalContainerEl = document.createElement('div');
    this.opticalContainerEl.className = 'touch-deck-optical';

    this.leftAirWingEl = document.createElement('div');
    this.leftAirWingEl.className = 'ir-wing';
    this.leftAirWingEl.dataset.side = 'left';
    this.leftAirWingEl.title = t(this.locale, 'leftIrWingTitle');
    for (let b = 0; b < 6; b++) {
      const beam = document.createElement('div');
      beam.className = 'ir-beam';
      beam.dataset.airBeam = String(b);
      this.leftAirWingEl.appendChild(beam);
      this.leftBeamEls.push(beam);
    }

    this.sliderGridEl = document.createElement('div');
    this.sliderGridEl.className = 'slider-grid-16x2';
    this.sliderGridEl.setAttribute('aria-label', t(this.locale, 'sliderGridAria'));
    this.padEls.length = 32;
    for (let row = 0; row < 2; row++) {
      for (let lane = 0; lane < 16; lane++) {
        const pad = document.createElement('div');
        pad.className = 'slider-pad';
        pad.dataset.lane = String(lane);
        pad.dataset.row = String(row);
        if (lane > 0 && lane % 4 === 0) {
          pad.dataset.divider = 'true';
        }
        this.sliderGridEl.appendChild(pad);
        this.padEls[lane * 2 + row] = pad;
      }
    }

    this.rightAirWingEl = document.createElement('div');
    this.rightAirWingEl.className = 'ir-wing';
    this.rightAirWingEl.dataset.side = 'right';
    this.rightAirWingEl.title = t(this.locale, 'rightIrWingTitle');
    for (let b = 0; b < 6; b++) {
      const beam = document.createElement('div');
      beam.className = 'ir-beam';
      beam.dataset.airBeam = String(b);
      this.rightAirWingEl.appendChild(beam);
      this.rightBeamEls.push(beam);
    }

    this.opticalContainerEl.appendChild(this.leftAirWingEl);
    this.opticalContainerEl.appendChild(this.sliderGridEl);
    this.opticalContainerEl.appendChild(this.rightAirWingEl);
    this.touchBandEl.appendChild(this.opticalContainerEl);

    // --- 2. Practice Transport Bar (64px) ---
    const transport = document.createElement('div');
    transport.className = 'transport-bar';

    const controls = document.createElement('div');
    controls.className = 'transport-controls';

    this.playBtn = createButton({
      iconSvg: PLAY_ICON,
      variant: 'primary',
      className: 'btn-play',
      title: t(this.locale, 'playPauseTitle'),
      testId: 'transport-play',
      onClick: callbacks.onTogglePlay,
    });
    this.playBtn.setAttribute('aria-label', t(this.locale, 'playPauseAria'));

    this.restartBtn = createButton({
      iconSvg: RESTART_ICON,
      variant: 'ghost',
      className: 'btn-icon',
      title: t(this.locale, 'restartTitle'),
      testId: 'transport-restart',
      onClick: callbacks.onRestart,
    });
    this.restartBtn.setAttribute('aria-label', t(this.locale, 'restartAria'));

    this.prevBarBtn = createButton({
      iconSvg: PREV_ICON,
      variant: 'ghost',
      className: 'btn-icon',
      title: t(this.locale, 'prevBarTitle'),
      testId: 'transport-prev-bar',
      onClick: () => callbacks.onStepMeasure(-1),
    });
    this.prevBarBtn.setAttribute('aria-label', t(this.locale, 'prevBarAria'));

    this.nextBarBtn = createButton({
      iconSvg: NEXT_ICON,
      variant: 'ghost',
      className: 'btn-icon',
      title: t(this.locale, 'nextBarTitle'),
      testId: 'transport-next-bar',
      onClick: () => callbacks.onStepMeasure(1),
    });
    this.nextBarBtn.setAttribute('aria-label', t(this.locale, 'nextBarAria'));

    controls.appendChild(this.playBtn);
    controls.appendChild(this.restartBtn);
    controls.appendChild(this.prevBarBtn);
    controls.appendChild(this.nextBarBtn);

    // Time + Bar:Tick + BPM/SFL Readout
    const readout = document.createElement('div');
    readout.className = 'transport-readout';
    this.timeEl = document.createElement('div');
    this.timeEl.className = 'transport-time';
    this.timeEl.dataset.testid = 'transport-time';
    this.timeEl.textContent = '00:00.00 / 00:00.00';

    const sub = document.createElement('div');
    sub.className = 'transport-sub';
    this.barTickEl = document.createElement('strong');
    this.barTickEl.textContent = '000:000';
    this.bpmSflEl = document.createElement('span');
    this.bpmSflEl.textContent = '120 BPM · 1.00x';
    sub.appendChild(this.barTickEl);
    sub.appendChild(this.bpmSflEl);

    readout.appendChild(this.timeEl);
    readout.appendChild(sub);

    // Minimap Scrubber
    this.scrubber = new MinimapScrubber({
      onSeek: callbacks.onSeek,
      onLoopChange: callbacks.onLoopRangeDrag,
    });
    this.scrubber.setAriaLabel(t(this.locale, 'scrubberAria'));

    // A-B Loop Controls
    const loopGroup = document.createElement('div');
    loopGroup.className = 'loop-controls';
    this.loopABtn = createButton({
      label: 'A',
      shortcut: '[',
      variant: 'ghost',
      title: t(this.locale, 'loopATitle'),
      testId: 'loop-set-a',
      onClick: callbacks.onSetLoopA,
    });
    this.loopBBtn = createButton({
      label: 'B',
      shortcut: ']',
      variant: 'ghost',
      title: t(this.locale, 'loopBTitle'),
      testId: 'loop-set-b',
      onClick: callbacks.onSetLoopB,
    });
    this.loopClearBtn = createButton({
      label: t(this.locale, 'loopClearBtn'),
      shortcut: '\\',
      variant: 'ghost',
      title: t(this.locale, 'loopClearTitle'),
      testId: 'loop-clear',
      onClick: callbacks.onClearLoop,
    });
    loopGroup.appendChild(this.loopABtn);
    loopGroup.appendChild(this.loopBBtn);
    loopGroup.appendChild(this.loopClearBtn);

    // Rate + Pitch Preserve
    const rateGroup = document.createElement('div');
    rateGroup.className = 'rate-controls';

    const rateChip = document.createElement('div');
    rateChip.className = 'rate-chip';
    this.rateLblEl = document.createElement('span');
    this.rateLblEl.className = 'section-tag';
    this.rateLblEl.textContent = t(this.locale, 'rateLabel');

    this.rateSelect = document.createElement('select');
    this.rateSelect.className = 'rate-select';
    this.rateSelect.setAttribute('aria-label', t(this.locale, 'rateAria'));
    this.rateSelect.dataset.testid = 'playback-rate-select';
    for (const r of PLAYBACK_RATES) {
      const opt = document.createElement('option');
      opt.value = String(r);
      opt.textContent = `${r.toFixed(2)}x`;
      this.rateSelect.appendChild(opt);
    }
    this.rateSelect.value = String(initialState.playbackRate);
    this.rateSelect.addEventListener('change', () => {
      callbacks.onPlaybackRateChange(Number(this.rateSelect.value));
    });

    rateChip.appendChild(this.rateLblEl);
    rateChip.appendChild(this.rateSelect);

    this.pitchBtn = createButton({
      label: t(this.locale, 'pitchBtn'),
      variant: 'ghost',
      title: t(this.locale, 'pitchTitle'),
      testId: 'pitch-preserve-toggle',
      onClick: callbacks.onPitchModeToggle,
    });

    rateGroup.appendChild(rateChip);
    rateGroup.appendChild(this.pitchBtn);

    transport.appendChild(controls);
    transport.appendChild(readout);
    transport.appendChild(this.scrubber.element);
    transport.appendChild(loopGroup);
    transport.appendChild(rateGroup);

    this.element.appendChild(this.touchBandEl);
    this.element.appendChild(transport);

    this.syncState(initialState);
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.leftAirWingEl.title = t(loc, 'leftIrWingTitle');
    this.rightAirWingEl.title = t(loc, 'rightIrWingTitle');
    this.sliderGridEl.setAttribute('aria-label', t(loc, 'sliderGridAria'));
    this.playBtn.title = t(loc, 'playPauseTitle');
    this.playBtn.setAttribute('aria-label', t(loc, 'playPauseAria'));
    this.restartBtn.title = t(loc, 'restartTitle');
    this.restartBtn.setAttribute('aria-label', t(loc, 'restartAria'));
    this.prevBarBtn.title = t(loc, 'prevBarTitle');
    this.prevBarBtn.setAttribute('aria-label', t(loc, 'prevBarAria'));
    this.nextBarBtn.title = t(loc, 'nextBarTitle');
    this.nextBarBtn.setAttribute('aria-label', t(loc, 'nextBarAria'));
    this.scrubber.setAriaLabel(t(loc, 'scrubberAria'));
    this.loopABtn.title = t(loc, 'loopATitle');
    this.loopBBtn.title = t(loc, 'loopBTitle');
    setButtonLabel(this.loopClearBtn, t(loc, 'loopClearBtn'), t(loc, 'loopClearTitle'));
    this.rateLblEl.textContent = t(loc, 'rateLabel');
    this.rateSelect.setAttribute('aria-label', t(loc, 'rateAria'));
    setButtonLabel(this.pitchBtn, t(loc, 'pitchBtn'), t(loc, 'pitchTitle'));
  }

  attachInputHub(hub: InputHub): void {
    this.detachInputHub();
    this.touchDeckLeftAdapter = new VirtualTouchDeckAdapter(this.sliderGridEl, hub, {
      slotId: 'studio-touch-deck-ground-left',
      groundElement: this.sliderGridEl,
      airElement: this.leftAirWingEl,
    });
    this.touchDeckLeftAdapter.attach();

    const dummyGround = document.createElement('div');
    this.touchDeckRightAirAdapter = new VirtualTouchDeckAdapter(dummyGround, hub, {
      slotId: 'studio-touch-deck-air-right',
      groundElement: dummyGround,
      airElement: this.rightAirWingEl,
    });
    this.touchDeckRightAirAdapter.attach();
  }

  detachInputHub(): void {
    this.touchDeckLeftAdapter?.dispose();
    this.touchDeckLeftAdapter = null;
    this.touchDeckRightAirAdapter?.dispose();
    this.touchDeckRightAirAdapter = null;
  }

  syncOpticalWidth(stageWidthPx: number, stageHeightPx: number): void {
    if (stageWidthPx <= 0 || stageHeightPx <= 0) return;
    const optical16x9Width = Math.min(stageWidthPx, stageHeightPx * (16 / 9));
    const deckWidth = Math.max(320, Math.min(stageWidthPx - 24, Math.round(optical16x9Width * 0.72)));
    this.opticalContainerEl.style.setProperty('--optical-deck-width', `${deckWidth}px`);
  }

  setChart(chart: ChartData | null, audioDurationMs = 0): void {
    this.chart = chart;
    this.scrubber.setChart(chart, audioDurationMs);
    this.durationMs = this.scrubber.getDurationMs();
    this.lastPlaybackMs = -1;
    this.updatePlaybackTime(0);
  }

  setPlaying(playing: boolean): void {
    this.playBtn.dataset.playing = String(playing);
    const iconSpan = this.playBtn.firstElementChild;
    if (iconSpan) {
      iconSpan.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    }
  }

  syncState(state: StudioState): void {
    if (state.locale !== this.locale) {
      this.locale = state.locale;
      this.applyLocale();
    }
    this.touchBandEl.dataset.hidden = String(!state.touchDeckVisible);
    this.scrubber.setLoopRange(state.loopStartMs, state.loopEndMs);
    this.loopABtn.dataset.active = String(state.loopStartMs !== null);
    this.loopBBtn.dataset.active = String(state.loopEndMs !== null);
    this.loopClearBtn.disabled = state.loopStartMs === null && state.loopEndMs === null;
    this.rateSelect.value = String(state.playbackRate);
    this.pitchBtn.dataset.active = String(state.pitchMode === 'preserve-pitch');
  }

  private lastPlaybackMs = -1;

  setTimelineVisibility(visible: boolean, readout: boolean): void {
    if (visible !== this.timelineVisible || readout !== this.readoutVisible) this.lastPlaybackMs = -1;
    this.timelineVisible = visible;
    this.readoutVisible = readout;
    this.scrubber.setVisible(visible);
  }

  updatePlaybackTime(curMs: number): void {
    if (!this.timelineVisible) return;
    const clamped = Math.max(0, Number.isFinite(curMs) ? curMs : 0);
    if (this.lastPlaybackMs >= 0 && Math.abs(clamped - this.lastPlaybackMs) < 1) {
      return;
    }
    this.lastPlaybackMs = clamped;
    this.scrubber.setProgress(clamped);
    if (!this.readoutVisible) return;
    const time = `${formatTimeMs(clamped)} / ${formatTimeMs(this.durationMs)}`;
    if (this.timeEl.textContent !== time) this.timeEl.textContent = time;
    const tel = sampleChartTelemetry(this.chart, clamped);
    const barTick = `${String(tel.bar).padStart(3, '0')}:${String(tel.tick).padStart(3, '0')}`;
    if (this.barTickEl.textContent !== barTick) this.barTickEl.textContent = barTick;
    const bpmSfl = `${Math.round(tel.bpm)} BPM · ${tel.sfl.toFixed(2)}x`;
    if (this.bpmSflEl.textContent !== bpmSfl) this.bpmSflEl.textContent = bpmSfl;
  }

  private lastManualGround = 0;
  private lastAutoGround = 0;
  private lastCombinedAir = 0;

  updateSensorLights(
    manualGroundMask: number,
    manualAirMask: number,
    autoGroundMask: number,
    autoAirMask: number,
  ): void {
    const uManual = manualGroundMask >>> 0;
    const uAuto = autoGroundMask >>> 0;
    const manualChanged = uManual ^ this.lastManualGround;
    const autoChanged = uAuto ^ this.lastAutoGround;
    this.lastManualGround = uManual;
    this.lastAutoGround = uAuto;
    if (manualChanged || autoChanged) for (let i = 0; i < 32; i++) {
      const bit = 1 << i;
      const pad = this.padEls[i];
      if (manualChanged & bit) {
        if (uManual & bit) pad.dataset.active = 'true';
        else delete pad.dataset.active;
      }
      if (autoChanged & bit) {
        if (uAuto & bit) pad.dataset.auto = 'true';
        else delete pad.dataset.auto;
      }
    }

    const combinedAir = (manualAirMask | autoAirMask) & 0x3f;
    const airChanged = combinedAir ^ this.lastCombinedAir;
    this.lastCombinedAir = combinedAir;
    if (airChanged) for (let b = 0; b < 6; b++) {
      if ((airChanged & (1 << b)) === 0) continue;
      const lit = ((combinedAir >>> b) & 1) !== 0;
      if (lit) {
        this.leftBeamEls[b].dataset.active = 'true';
        this.rightBeamEls[b].dataset.active = 'true';
      } else {
        delete this.leftBeamEls[b].dataset.active;
        delete this.rightBeamEls[b].dataset.active;
      }
    }
  }

  dispose(): void {
    this.detachInputHub();
    this.scrubber.dispose();
  }
}
