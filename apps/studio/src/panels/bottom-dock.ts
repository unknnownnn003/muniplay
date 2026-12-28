import { getBpmAtMsec, type ChartData } from '@muniplay/core';
import {
  type InputHub,
  VirtualTouchDeckAdapter,
} from '@muniplay/player';
import { type StudioLocale, t } from '../i18n/index.js';
import type { StudioState } from '../store.js';
import { playbackMeasureAt, playbackMeasureStarts, stepPlaybackMeasure } from '../ui/playback-measures.js';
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

const TWO_DIGITS = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0'));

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
  private readonly minutesEl = document.createTextNode('00');
  private readonly secondsEl = document.createTextNode('00');
  private readonly hundredthsEl = document.createTextNode('00');
  private readonly durationEl = document.createTextNode('');
  private readonly measureEl: HTMLElement;
  private readonly bpmEl: HTMLElement;
  private readonly loopToggle: HTMLButtonElement;
  private readonly loopPanel: HTMLDivElement;
  private readonly loopABtn: HTMLButtonElement;
  private readonly loopBBtn: HTMLButtonElement;
  private readonly loopClearBtn: HTMLButtonElement;
  private readonly rateLblEl: HTMLSpanElement;
  private readonly rateSelect: HTMLSelectElement;
  private readonly pitchBtn: HTMLButtonElement;

  private touchDeckLeftAdapter: VirtualTouchDeckAdapter | null = null;
  private touchDeckRightAirAdapter: VirtualTouchDeckAdapter | null = null;
  private chart: ChartData | null = null;
  private measureStarts: readonly number[] = [];
  private measureLabels: readonly string[] = [];
  private minuteLabels: readonly string[] = TWO_DIGITS;
  private readonly bpmLabels = new Map<number, string>();
  private lastMeasure = -1;
  private lastBpm = NaN;
  private timelineVisible = true;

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
      label: t(this.locale, 'transportPlay'),
      iconSvg: PLAY_ICON,
      variant: 'primary',
      className: 'btn-play',
      testId: 'transport-play',
      onClick: callbacks.onTogglePlay,
    });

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

    // Playback readout
    const readout = document.createElement('div');
    readout.className = 'transport-readout';
    const timeEl = document.createElement('div');
    timeEl.className = 'transport-time';
    timeEl.dataset.testid = 'transport-time';
    timeEl.append(this.minutesEl, ':', this.secondsEl, '.', this.hundredthsEl, this.durationEl);

    const sub = document.createElement('div');
    sub.className = 'transport-sub';
    this.measureEl = document.createElement('strong');
    this.bpmEl = document.createElement('span');
    sub.append(this.measureEl, this.bpmEl);

    readout.appendChild(timeEl);
    readout.appendChild(sub);

    // Minimap Scrubber
    this.scrubber = new MinimapScrubber({
      onSeek: callbacks.onSeek,
      onLoopChange: callbacks.onLoopRangeDrag,
    });
    this.scrubber.setLocale(this.locale);

    // A-B Loop Controls
    const loopGroup = document.createElement('div');
    loopGroup.className = 'loop-controls';
    this.loopToggle = createButton({
      label: t(this.locale, 'loopSection'),
      variant: 'ghost',
      testId: 'loop-open',
      onClick: () => {
        if (this.closeLoop()) return;
        this.loopPanel.hidden = false;
        this.element.dataset.loopOpen = 'true';
        this.loopToggle.setAttribute('aria-expanded', 'true');
        this.loopABtn.focus();
      },
    });
    this.loopPanel = document.createElement('div');
    this.loopPanel.className = 'loop-panel';
    this.loopPanel.id = 'studio-loop-panel';
    this.loopPanel.hidden = true;
    this.loopPanel.setAttribute('role', 'group');
    this.loopPanel.setAttribute('aria-label', t(this.locale, 'loopSection'));
    this.loopToggle.setAttribute('aria-controls', this.loopPanel.id);
    this.loopToggle.setAttribute('aria-expanded', 'false');
    window.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (!loopGroup.contains(target) && !this.scrubber.element.contains(target)) this.closeLoop();
    });
    this.loopABtn = createButton({
      label: t(this.locale, 'loopABtn'),
      variant: 'ghost',
      title: t(this.locale, 'loopATitle'),
      testId: 'loop-set-a',
      onClick: callbacks.onSetLoopA,
    });
    this.loopBBtn = createButton({
      label: t(this.locale, 'loopBBtn'),
      variant: 'ghost',
      title: t(this.locale, 'loopBTitle'),
      testId: 'loop-set-b',
      onClick: callbacks.onSetLoopB,
    });
    this.loopClearBtn = createButton({
      label: t(this.locale, 'loopClearBtn'),
      variant: 'ghost',
      title: t(this.locale, 'loopClearTitle'),
      testId: 'loop-clear',
      onClick: callbacks.onClearLoop,
    });
    this.loopPanel.append(this.loopABtn, this.loopBBtn, this.loopClearBtn);
    loopGroup.append(this.loopToggle, this.loopPanel);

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
    transport.appendChild(this.scrubber.element);
    transport.appendChild(readout);
    transport.appendChild(loopGroup);
    transport.appendChild(rateGroup);

    this.element.appendChild(this.touchBandEl);
    this.element.appendChild(transport);

    this.syncState(initialState);
    this.setReady(false);
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.leftAirWingEl.title = t(loc, 'leftIrWingTitle');
    this.rightAirWingEl.title = t(loc, 'rightIrWingTitle');
    this.sliderGridEl.setAttribute('aria-label', t(loc, 'sliderGridAria'));
    this.setPlaying(this.playBtn.dataset.playing === 'true');
    this.restartBtn.title = t(loc, 'restartTitle');
    this.restartBtn.setAttribute('aria-label', t(loc, 'restartAria'));
    this.prevBarBtn.title = t(loc, 'prevBarTitle');
    this.prevBarBtn.setAttribute('aria-label', t(loc, 'prevBarAria'));
    this.nextBarBtn.title = t(loc, 'nextBarTitle');
    this.nextBarBtn.setAttribute('aria-label', t(loc, 'nextBarAria'));
    this.scrubber.setLocale(loc);
    setButtonLabel(this.loopToggle, t(loc, 'loopSection'));
    this.loopPanel.setAttribute('aria-label', t(loc, 'loopSection'));
    this.cacheMeasureLabels();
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
    this.measureStarts = chart ? playbackMeasureStarts(chart) : [];
    this.cacheMeasureLabels();
    this.bpmLabels.clear();
    for (const { bpm } of chart?.bpmTable ?? []) this.bpmLabels.set(bpm, `${Math.round(bpm)} BPM`);
    this.scrubber.setChart(chart, audioDurationMs);
    this.setDuration();
    this.setReady(!!chart);
    this.lastPlaybackMs = -1;
    this.updatePlaybackTime(0);
  }

  setPlaying(playing: boolean): void {
    this.playBtn.dataset.playing = String(playing);
    setButtonLabel(this.playBtn, t(this.locale, playing ? 'transportPause' : 'transportPlay'));
    const iconSpan = this.playBtn.firstElementChild;
    if (iconSpan) {
      iconSpan.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    }
  }

  syncState(state: StudioState): void {
    if (state.locale !== this.locale) {
      const position = this.lastPlaybackMs;
      this.locale = state.locale;
      this.applyLocale();
      this.updatePlaybackTime(position);
    }
    this.touchBandEl.dataset.hidden = String(!state.touchDeckVisible);
    this.scrubber.setLoopRange(state.loopStartMs, state.loopEndMs);
    this.loopABtn.dataset.active = String(state.loopStartMs !== null);
    this.loopBBtn.dataset.active = String(state.loopEndMs !== null);
    this.loopClearBtn.disabled = state.loopStartMs === null && state.loopEndMs === null;
    this.loopToggle.dataset.active = String(state.loopStartMs !== null);
    setButtonLabel(this.loopABtn, state.loopStartMs === null ? t(state.locale, 'loopABtn') : `A ${formatTimeMs(state.loopStartMs)}`);
    setButtonLabel(this.loopBBtn, state.loopEndMs === null ? t(state.locale, 'loopBBtn') : `B ${formatTimeMs(state.loopEndMs)}`);
    this.loopABtn.setAttribute('aria-label', `${this.loopABtn.title} · ${this.loopABtn.textContent}`);
    this.loopBBtn.setAttribute('aria-label', `${this.loopBBtn.title} · ${this.loopBBtn.textContent}`);
    this.rateSelect.value = String(state.playbackRate);
    this.pitchBtn.hidden = state.playbackRate === 1;
    this.pitchBtn.dataset.active = String(state.pitchMode === 'preserve-pitch');
    this.pitchBtn.setAttribute('aria-pressed', this.pitchBtn.dataset.active);
  }

  private lastPlaybackMs = -1;

  setTimelineVisibility(visible: boolean): void {
    if (visible !== this.timelineVisible) this.lastPlaybackMs = -1;
    this.timelineVisible = visible;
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
    const centi = Math.floor(Math.min(this.scrubber.getDurationMs(), clamped) / 10);
    const sec = Math.floor(centi / 100);
    this.minutesEl.data = this.minuteLabels[Math.floor(sec / 60)];
    this.secondsEl.data = TWO_DIGITS[sec % 60];
    this.hundredthsEl.data = TWO_DIGITS[centi % 100];
    const measure = playbackMeasureAt(this.measureStarts, clamped);
    if (measure !== this.lastMeasure) {
      this.lastMeasure = measure;
      this.measureEl.textContent = this.measureLabels[measure] ?? '';
    }
    const bpm = this.chart ? getBpmAtMsec(this.chart.bpmTable, clamped) : 0;
    if (bpm !== this.lastBpm) {
      this.lastBpm = bpm;
      this.bpmEl.textContent = this.bpmLabels.get(bpm) ?? '';
    }
  }

  private setDuration(): void {
    const durationMs = this.scrubber.getDurationMs();
    this.durationEl.data = this.chart ? ' / ' + formatTimeMs(durationMs) : '';
    this.minuteLabels = Array.from(
      { length: Math.floor(durationMs / 60_000) + 1 },
      (_, minute) => String(minute).padStart(2, '0'),
    );
  }

  updateAudioDuration(durationMs: number, positionMs: number): void {
    this.scrubber.setChart(this.chart, durationMs);
    this.setDuration();
    this.lastPlaybackMs = -1;
    this.updatePlaybackTime(positionMs);
  }

  setReady(ready: boolean): void {
    this.playBtn.disabled = !ready;
    this.restartBtn.disabled = !ready;
    this.prevBarBtn.disabled = !ready;
    this.nextBarBtn.disabled = !ready;
    this.loopToggle.disabled = !ready;
    this.scrubber.setEnabled(ready);
  }

  stepMeasure(ms: number, direction: number): number {
    return stepPlaybackMeasure(this.measureStarts, ms, direction);
  }

  closeLoop(restoreFocus = true): boolean {
    if (this.loopPanel.hidden) return false;
    this.loopPanel.hidden = true;
    this.element.dataset.loopOpen = 'false';
    this.loopToggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) this.loopToggle.focus();
    return true;
  }

  private cacheMeasureLabels(): void {
    this.measureLabels = this.measureStarts.map((_, index) => t(this.locale, 'transportMeasure', { bar: index }));
    this.lastMeasure = -1;
    this.lastBpm = NaN;
    this.lastPlaybackMs = -1;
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
