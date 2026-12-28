import { MS_PER_FRAME, type SimulationSnapshot } from '@muniplay/core';
import type { JudgeHistoryEntry } from '@muniplay/player';
import { type StudioLocale, t } from '../i18n/index.js';
import { createButton, createSection, setButtonLabel } from '../ui/primitives.js';
import { ReplayPanel, type ReplayCallbacks } from './replay-panel.js';
import { MIN_CALIBRATION_TAPS, TIMING_BIN_MS, TimingSamples, ZERO_BIN } from './timing-samples.js';

export interface AnalyticsPanelCallbacks extends ReplayCallbacks {
  getJudgeHistory: () => readonly JudgeHistoryEntry[];
  getOffsetB: () => number;
  getAppliedOffsetB: () => number;
  onApplyOffsetB: (nextOffsetBFrames: number) => void;
}

const GRADES = [
  { key: 'jhv', label: 'JHV', color: '#fef08a' },
  { key: 'jcr', label: 'JC', color: 'var(--justice-gold)' },
  { key: 'jus', label: 'JUSTICE', color: 'var(--justice-amber)' },
  { key: 'atk', label: 'ATTACK', color: 'var(--air-emerald)' },
  { key: 'mis', label: 'MISS', color: 'var(--late-rose)' },
] as const;

function offsetMs(frames: number): string {
  const ms = frames * MS_PER_FRAME;
  return (ms > 0 ? '+' : '') + ms.toFixed(1);
}

export class AnalyticsPanel {
  readonly element = document.createElement('div');
  readonly replay: ReplayPanel;
  private readonly breakdown = createSection('');
  private readonly timing = createSection('');
  private readonly gradeBars = document.createElement('div');
  private readonly breakdownEmpty = document.createElement('div');
  private readonly gradeRows: { fill: HTMLDivElement; count: HTMLSpanElement }[] = [];
  private readonly gradeTiming = document.createElement('div');
  private readonly timingSummary = document.createElement('div');
  private readonly histogram = document.createElement('div');
  private readonly histogramCanvas = document.createElement('canvas');
  private readonly histogramCtx: CanvasRenderingContext2D | null;
  private readonly histogramHeight = document.createElement('span');
  private readonly fastAxis = document.createElement('span');
  private readonly lateAxis = document.createElement('span');
  private readonly sampleLabel = document.createElement('div');
  private readonly status = document.createElement('div');
  private readonly apply: HTMLButtonElement;
  private readonly undo: HTMLButtonElement;
  private readonly samples = new TimingSamples();
  private undoOffset: { old: number; next: number } | null = null;
  private notice: 'applied' | 'undone' | null = null;

  private snapshot: SimulationSnapshot | null = null;
  private lastJudged = -1;
  private lastTotal = -1;
  private lastMode: SimulationSnapshot['mode'] | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private dirty = true;

  constructor(private locale: StudioLocale, private readonly callbacks: AnalyticsPanelCallbacks) {
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'analytics';
    this.element.setAttribute('role', 'tabpanel');

    this.gradeBars.className = 'grade-bars';
    for (const { key, label, color } of GRADES) {
      const row = document.createElement('div');
      row.className = 'grade-row';
      const name = document.createElement('span');
      name.textContent = label;
      const track = document.createElement('div');
      track.className = 'grade-bar-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('div');
      fill.className = 'grade-bar-fill';
      fill.style.background = color;
      track.appendChild(fill);
      const count = document.createElement('span');
      count.className = 'grade-count';
      count.dataset.testid = `analytics-count-${key}`;
      row.append(name, track, count);
      this.gradeBars.appendChild(row);
      this.gradeRows.push({ fill, count });
    }
    this.breakdownEmpty.className = this.gradeTiming.className = 'ctrl-desc';
    this.breakdown.section.append(this.breakdownEmpty, this.gradeBars, this.gradeTiming);

    this.timingSummary.className = 'timing-summary';
    this.timingSummary.dataset.testid = 'analytics-mean-ms';
    this.sampleLabel.className = 'ctrl-desc';
    this.sampleLabel.dataset.testid = 'analytics-samples';
    this.histogram.className = 'timing-histogram';
    this.histogram.setAttribute('aria-hidden', 'true');
    this.histogramHeight.className = 'ctrl-desc';
    this.histogramCanvas.className = 'histogram-canvas';
    this.histogramCanvas.width = 640;
    this.histogramCanvas.height = 200;
    this.histogramCtx = this.histogramCanvas.getContext('2d');

    const axis = document.createElement('div');
    axis.className = 'timing-axis ctrl-desc';
    const zero = document.createElement('span');
    zero.textContent = '0';
    axis.append(this.fastAxis, zero, this.lateAxis);
    this.histogram.append(this.histogramHeight, this.histogramCanvas, axis);

    const actions = document.createElement('div');
    actions.className = 'analytics-actions';
    this.apply = createButton({
      label: '', variant: 'primary', testId: 'apply-suggested-offset-b',
      onClick: () => this.applySuggestion(),
    });
    this.undo = createButton({
      label: '', variant: 'ghost', testId: 'undo-suggested-offset-b',
      onClick: () => this.undoSuggestion(),
    });
    actions.append(this.apply, this.undo);
    this.status.className = 'ctrl-desc';
    this.status.setAttribute('role', 'status');
    this.timing.section.append(this.timingSummary, this.sampleLabel, this.histogram, actions, this.status);
    this.replay = new ReplayPanel(locale, callbacks);
    this.element.append(this.breakdown.section, this.timing.section, this.replay.element);
    this.applyLocale();
    this.render();
  }

  setLocale(locale: StudioLocale): void {
    if (locale === this.locale) return;
    this.locale = locale;
    this.applyLocale();
    this.render();
  }

  private applyLocale(): void {
    this.breakdown.titleEl.textContent = t(this.locale, 'anaSecBreakdownTitle');
    this.timing.titleEl.textContent = t(this.locale, 'anaSecTimingTitle');
    setButtonLabel(this.undo, t(this.locale, 'anaUndoOffset'));
    this.replay.setLocale(this.locale);
  }

  resetTiming(): void {
    this.samples.reset(this.callbacks.getJudgeHistory().length);
    this.dirty = true;
  }

  setVisible(visible: boolean): void {
    if (visible) {
      this.timer ??= setInterval(this.renderPending, 120);
    } else if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  update(snapshot: SimulationSnapshot | null): void {
    this.snapshot = snapshot;
    const timingChanged = this.samples.read(this.callbacks.getJudgeHistory(), snapshot?.mode ?? 'autoplay');
    if (!timingChanged && this.lastJudged === (snapshot?.judgedCount ?? 0) && this.lastMode === snapshot?.mode &&
        this.lastTotal === (snapshot?.totalCount ?? 0)) return;
    this.lastJudged = snapshot?.judgedCount ?? 0;
    this.lastTotal = snapshot?.totalCount ?? 0;
    this.lastMode = snapshot?.mode;
    this.dirty = true;
  }

  private readonly renderPending = () => {
    if (this.dirty) this.render();
  };

  private applySuggestion(): void {
    const current = this.callbacks.getOffsetB();
    if (current !== this.callbacks.getAppliedOffsetB()) return;
    const next = this.samples.suggestedOffset(current);
    if (next === current) return;
    this.undoOffset = { old: current, next };
    this.notice = 'applied';
    this.resetTiming();
    this.callbacks.onApplyOffsetB(next);
    this.render();
  }

  private undoSuggestion(): void {
    const offset = this.undoOffset;
    if (!offset || offset.next !== this.callbacks.getOffsetB()) return;
    this.undoOffset = null;
    this.notice = 'undone';
    this.resetTiming();
    this.callbacks.onApplyOffsetB(offset.old);
    this.render();
  }

  private render(): void {
    this.dirty = false;
    const snapshot = this.snapshot;
    const loc = this.locale;
    const hasStats = Boolean(snapshot?.judgedCount);
    this.breakdownEmpty.hidden = hasStats;
    this.gradeBars.hidden = this.gradeTiming.hidden = !hasStats;
    this.breakdownEmpty.textContent = t(loc, 'anaBreakdownEmpty');
    if (snapshot && hasStats) {
      const counts = snapshot.counts;
      for (let i = 0; i < GRADES.length; i++) {
        const count = counts[GRADES[i].key];
        this.gradeRows[i].count.textContent = String(count);
        this.gradeRows[i].fill.style.width = `${count / Math.max(1, snapshot.judgedCount) * 100}%`;
      }
      this.gradeTiming.textContent = `FAST ${counts.fast} · LATE ${counts.late}`;
    }

    const mode = snapshot?.mode;
    const count = mode === 'play' ? this.samples.count : 0;
    this.histogram.hidden = this.sampleLabel.hidden = count === 0;
    if (count) {
      const mean = this.samples.mean;
      this.timingSummary.textContent = Math.abs(mean) < 0.05 ? t(loc, 'anaTimingOnTime') :
        t(loc, mean < 0 ? 'anaTimingFast' : 'anaTimingLate', { ms: Math.abs(mean).toFixed(1) });
      this.sampleLabel.textContent = t(loc, 'anaTimingSamples', { count });
      this.drawHistogram();
    } else {
      this.timingSummary.textContent = t(loc, 'anaTimingEmpty');
    }

    const current = this.callbacks.getOffsetB();
    const pending = current !== this.callbacks.getAppliedOffsetB();
    const next = count && !pending ? this.samples.suggestedOffset(current) : current;
    this.apply.hidden = this.apply.disabled = next === current;
    setButtonLabel(this.apply, t(loc, 'anaApplyOffsetBBtn', { old: offsetMs(current), next: offsetMs(next) }));
    if (this.undoOffset && current !== this.undoOffset.next) {
      this.undoOffset = null;
      this.notice = null;
    }
    this.undo.hidden = this.undo.disabled = !this.undoOffset;

    let status = '';
    const tapCount = mode === 'play' ? this.samples.tapCount : 0;
    if (tapCount >= MIN_CALIBRATION_TAPS) this.notice = null;
    if (mode === 'play' && pending) {
      status = t(loc, 'judgementNextRun');
    } else if (this.notice) {
      status = t(loc, this.notice === 'applied' ? 'anaOffsetApplied' : 'anaOffsetUndone', { offset: offsetMs(current) });
    } else if (count && tapCount < MIN_CALIBRATION_TAPS) {
      status = t(loc, 'anaTimingMoreTaps', { count: MIN_CALIBRATION_TAPS - tapCount });
    } else if (count && current === next) {
      status = t(loc, Math.abs(current) === 2 && Math.abs(this.samples.tapMean) >= MS_PER_FRAME / 20
        ? 'anaOffsetAtLimit' : 'anaOffsetNoChange', { offset: offsetMs(current) });
    }
    if (this.status.textContent !== status) this.status.textContent = status;
  }

  private drawHistogram(): void {
    const ctx = this.histogramCtx;
    const { bins, extent } = this.samples;
    const radius = extent / TIMING_BIN_MS;
    let peak = 1;
    for (let i = ZERO_BIN - radius; i <= ZERO_BIN + radius; i++) peak = Math.max(peak, bins[i]);
    this.histogramHeight.textContent = t(this.locale, 'anaHistogramCount', { count: peak });
    this.fastAxis.textContent = `FAST −${extent} ms`;
    this.lateAxis.textContent = `+${extent} ms LATE`;
    if (!ctx) return;
    const w = this.histogramCanvas.width;
    const h = this.histogramCanvas.height;
    const step = w / (radius * 2 + 1);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#3ac4ff';
    for (let bin = -radius; bin <= radius; bin++) {
      const value = bins[ZERO_BIN + bin];
      if (!value) continue;
      const bar = value * (h - 4) / peak;
      ctx.fillRect((bin + radius) * step, h - bar, Math.max(1, step - 1), bar);
    }
    ctx.fillStyle = '#a4b1c6';
    ctx.fillRect(w / 2 - 1, 0, 2, h);
  }
}
