import {
  type ChartData, type ReplayData, type ReplayVerificationResult,
  deserializeReplay, MS_PER_FRAME,
} from '@muniplay/core';
import { type I18nKey, type StudioLocale, t } from '../i18n/index.js';
import { matchesReplayChart, replayChartFingerprint } from '../replay-chart.js';
import { saveFile } from '../ui/save-file.js';
import { createButton, createSection, formatScore, setButtonLabel } from '../ui/primitives.js';
import { readLocalText } from './local-chart-import.js';

export interface ReplayCallbacks {
  getChart: () => ChartData | null;
  getAudioDuration: () => number;
  getReplayName: () => string;
  onExportReplay: () => ReplayData | null;
  onImportReplay: (replay: ReplayData) => void;
  onVerifyReplay: (replay: ReplayData) => ReplayVerificationResult | null;
  onReplayAvailabilityChange: (available: boolean) => void;
}

function decodeReplay(text: string, chart: ChartData, audioDuration: number) {
  const raw = JSON.parse(text) as Partial<ReplayData> & { chartFingerprint?: string };
  const minFrame = Math.min(0, chart.firstMsec) / MS_PER_FRAME - 15_000 / MS_PER_FRAME;
  const maxFrame = (Math.max(chart.finalMsec, audioDuration) + 10_000) / MS_PER_FRAME;
  if (!raw || !raw.options ||
      !Number.isSafeInteger(raw.expectedScore) || !Number.isSafeInteger(raw.expectedMaxCombo) ||
      !raw.expectedCounts || !Array.isArray(raw.inputs) || !raw.inputs.length) {
    throw new Error('Incomplete replay');
  }
  for (const key of ['jhv', 'jcr', 'jus', 'atk', 'mis'] as const) {
    if (!Number.isSafeInteger(raw.expectedCounts[key]) || raw.expectedCounts[key] < 0) {
      throw new Error('Invalid judgement counts');
    }
  }
  for (const key of ['fast', 'late'] as const) {
    const count = raw.expectedCounts[key];
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) {
      throw new Error('Invalid timing counts');
    }
  }
  let previousFrame = minFrame;
  if (raw.startFrame !== undefined &&
      (!Number.isFinite(raw.startFrame) || raw.startFrame < minFrame || raw.startFrame > maxFrame)) {
    throw new Error('Invalid replay start');
  }
  for (const input of raw.inputs) {
    if (!input || !Number.isFinite(input.frame) || input.frame > maxFrame ||
        input.frame < previousFrame || !input.touch || !Number.isInteger(input.touch.lanesMask) ||
        !Number.isInteger(input.touch.pressMask) || !input.air) {
      throw new Error('Invalid replay input');
    }
    previousFrame = input.frame;
  }
  if (raw.chartFingerprint !== undefined && typeof raw.chartFingerprint !== 'string') {
    throw new Error('Invalid chart fingerprint');
  }
  return { replay: deserializeReplay(text), fingerprint: raw.chartFingerprint };
}

export class ReplayPanel {
  private readonly section = createSection('');
  readonly element = this.section.section;
  private readonly save: HTMLButtonElement;
  private readonly open: HTMLButtonElement;
  private readonly status = document.createElement('div');
  private readonly saveHint = document.createElement('div');
  private readonly input = document.createElement('input');
  private recording: ReplayData | null = null;
  private available = false;
  private busy = false;
  private generation = 0;
  private feedback: { key: I18nKey; params?: Record<string, string | number>; status?: 'pass' | 'fail' } | null = null;

  constructor(private locale: StudioLocale, private readonly callbacks: ReplayCallbacks) {
    const actions = document.createElement('div');
    actions.className = 'analytics-actions';
    this.save = createButton({
      label: '', variant: 'ghost', testId: 'replay-export-btn', onClick: () => { void this.saveRecording(); },
    });
    this.open = createButton({
      label: '', variant: 'ghost', testId: 'replay-import-btn', onClick: () => this.input.click(),
    });
    this.input.type = 'file';
    this.input.accept = '.json,application/json';
    this.input.hidden = true;
    this.input.addEventListener('change', () => {
      const file = this.input.files?.[0];
      this.input.value = '';
      if (file) void this.openRecording(file);
    });
    this.status.className = 'verify-badge';
    this.status.dataset.testid = 'replay-verify-status';
    this.status.setAttribute('role', 'status');
    this.status.id = 'replay-status';
    this.saveHint.className = 'ctrl-desc';
    this.saveHint.id = 'replay-save-hint';
    this.save.setAttribute('aria-describedby', `${this.status.id} ${this.saveHint.id}`);
    this.open.setAttribute('aria-describedby', this.status.id);
    actions.append(this.save, this.open);
    this.element.append(actions, this.input, this.saveHint, this.status);
    this.setLocale(locale);
  }

  setLocale(locale: StudioLocale): void {
    this.locale = locale;
    this.section.titleEl.textContent = t(locale, 'anaSecReplayTitle');
    setButtonLabel(this.save, t(locale, 'anaExportBtn'));
    setButtonLabel(this.open, t(locale, 'anaImportBtn'));
    this.render();
  }

  chartChanged(): void {
    this.generation++;
    this.recording = null;
    this.feedback = null;
    this.busy = false;
    if (this.available) {
      this.available = false;
      this.callbacks.onReplayAvailabilityChange(false);
    }
    this.render();
  }

  captureFinishedRun(): void {
    const recording = this.callbacks.onExportReplay();
    if (!recording?.inputs.length) return;
    this.recording = recording;
    this.feedback = null;
    this.render();
  }

  private report(key: I18nKey, status?: 'pass' | 'fail', params?: Record<string, string | number>): void {
    this.feedback = { key, status, params };
    this.render();
  }

  private render(): void {
    const chart = this.callbacks.getChart();
    this.save.disabled = this.busy || !this.recording;
    this.open.disabled = this.busy || !chart;
    const feedback = this.feedback;
    const key = feedback?.key ?? (!chart ? 'anaVerifyNoChart' :
      this.recording ? 'anaReplayReady' : undefined);
    const message = key ? t(this.locale, key, feedback?.params) : '';
    this.saveHint.textContent = chart && !this.recording ? t(this.locale, 'anaVerifyNothingToExport') : '';
    if (feedback?.status) this.status.dataset.status = feedback.status;
    else delete this.status.dataset.status;
    if (this.status.textContent !== message) this.status.textContent = message;
  }

  private async saveRecording(): Promise<void> {
    const replay = this.recording;
    const chart = this.callbacks.getChart();
    if (this.busy || !replay || !chart) return;
    const generation = this.generation;
    this.busy = true;
    this.report('anaReplaySaving');
    try {
      const name = this.callbacks.getReplayName().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100);
      await saveFile(`${name || 'MuniPlay'}.json`, new Blob([JSON.stringify({
        ...replay, chartFingerprint: replayChartFingerprint(chart),
      })], { type: 'application/json' }));
      if (generation === this.generation) this.report('anaVerifyExported', 'pass');
    } catch {
      if (generation === this.generation) this.report('anaReplaySaveFailed', 'fail');
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async openRecording(file: File): Promise<void> {
    const chart = this.callbacks.getChart();
    if (!chart || this.busy) return;
    const generation = this.generation;
    this.busy = true;
    this.report('anaReplayChecking');
    try {
      const text = await readLocalText(file);
      if (generation !== this.generation) return;
      const { replay, fingerprint } = decodeReplay(text, chart, this.callbacks.getAudioDuration());
      const legacy = fingerprint === undefined;
      if (!legacy && !matchesReplayChart(chart, fingerprint)) {
        this.report('anaReplayWrongChart', 'fail');
        return;
      }
      const result = this.callbacks.onVerifyReplay(replay);
      if (!result?.valid) {
        this.report(legacy ? 'anaVerifyLegacyFail' : 'anaVerifyFail', 'fail');
        return;
      }
      const first = !this.available;
      if (first) this.callbacks.onReplayAvailabilityChange(true);
      try {
        this.callbacks.onImportReplay(replay);
      } catch (error) {
        if (first) this.callbacks.onReplayAvailabilityChange(false);
        throw error;
      }
      this.available = true;
      this.report(legacy ? 'anaVerifyLegacyPass' : 'anaVerifyPass', 'pass', {
        score: formatScore(result.actualScore), maxCombo: result.actualMaxCombo,
      });
    } catch {
      if (generation === this.generation) this.report('anaVerifyImportErr', 'fail', { name: file.name });
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.render();
      }
    }
  }
}
