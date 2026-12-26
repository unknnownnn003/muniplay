import {
  type ChartData,
  MS_PER_FRAME,
  type ReplayData,
  type ReplayVerificationResult,
  type SimulationSnapshot,
  deserializeReplay,
  serializeReplay,
  verifyReplay,
} from '@muniplay/core';
import type { JudgeHistoryEntry } from '@muniplay/player';
import { type StudioLocale, t } from '../i18n/index.js';
import { createButton, createSection, formatScore, setButtonLabel } from '../ui/primitives.js';

export interface AnalyticsPanelCallbacks {
  getChart: () => ChartData | null;
  getJudgeHistory: () => readonly JudgeHistoryEntry[];
  getOffsetB: () => number;
  onApplyOffsetB: (nextOffsetBFrames: number) => void;
  onExportReplay: () => ReplayData | null;
  onImportReplay: (replay: ReplayData) => void;
  onVerifyReplay?: (replay: ReplayData) => ReplayVerificationResult | null;
}

const HIST_MIN_MS = -100;
const HIST_MAX_MS = 100;
const BIN_WIDTH_MS = 2;
const BIN_COUNT = (HIST_MAX_MS - HIST_MIN_MS) / BIN_WIDTH_MS; // 100 bins

export class AnalyticsPanel {
  readonly element: HTMLDivElement;

  private locale: StudioLocale;
  private lastSnapshot: SimulationSnapshot | null = null;

  private readonly breakdownSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly timingSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly replaySecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };

  private readonly gradeRowMap = new Map<
    'jhv' | 'jcr' | 'jus' | 'atk' | 'mis',
    { fill: HTMLDivElement; count: HTMLSpanElement }
  >();
  private readonly integrityEl: HTMLDivElement;
  private readonly fastLateEl: HTMLDivElement;

  private readonly meanKeyEl: HTMLSpanElement;
  private readonly stdDevKeyEl: HTMLSpanElement;
  private readonly samplesKeyEl: HTMLSpanElement;
  private readonly meanEl: HTMLSpanElement;
  private readonly stdDevEl: HTMLSpanElement;
  private readonly samplesEl: HTMLSpanElement;
  private readonly applyOffsetBtn: HTMLButtonElement;
  private readonly histCanvas: HTMLCanvasElement;
  private readonly histCtx: CanvasRenderingContext2D | null;

  private readonly exportBtn: HTMLButtonElement;
  private readonly importBtn: HTMLButtonElement;
  private readonly verifyBtn: HTMLButtonElement;
  private readonly replayFileInput: HTMLInputElement;
  private readonly verifyBadgeEl: HTMLDivElement;

  private latestMeanMs = 0;
  private latestSampleCount = 0;
  private importedReplay: ReplayData | null = null;
  private verifyIdle = true;

  constructor(
    initialLocale: StudioLocale,
    private readonly callbacks: AnalyticsPanelCallbacks,
  ) {
    this.locale = initialLocale;

    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'analytics';
    this.element.setAttribute('role', 'tabpanel');

    // =========================================================================
    // 1. Live Judgement Breakdown
    // =========================================================================
    const breakdownSec = createSection(
      t(this.locale, 'anaSecBreakdownTitle'),
      t(this.locale, 'anaSecBreakdownTag'),
    );
    this.breakdownSecHead = breakdownSec;

    const bars = document.createElement('div');
    bars.className = 'grade-bars';

    const grades: ReadonlyArray<{
      key: 'jhv' | 'jcr' | 'jus' | 'atk' | 'mis';
      label: string;
      color: string;
    }> = [
      { key: 'jhv', label: 'JHV', color: '#fef08a' },
      { key: 'jcr', label: 'JCR', color: '#f5c84c' },
      { key: 'jus', label: 'JUSTICE', color: '#fb923c' },
      { key: 'atk', label: 'ATTACK', color: '#2ee89a' },
      { key: 'mis', label: 'MISS', color: '#f43f5e' },
    ];

    for (const g of grades) {
      const row = document.createElement('div');
      row.className = 'grade-row';
      const lbl = document.createElement('span');
      lbl.textContent = g.label;
      lbl.style.color = g.color;

      const track = document.createElement('div');
      track.className = 'grade-bar-track';
      const fill = document.createElement('div');
      fill.className = 'grade-bar-fill';
      fill.style.background = g.color;
      track.appendChild(fill);

      const count = document.createElement('span');
      count.style.textAlign = 'right';
      count.textContent = '0';
      count.dataset.testid = `analytics-count-${g.key}`;

      row.appendChild(lbl);
      row.appendChild(track);
      row.appendChild(count);
      bars.appendChild(row);
      this.gradeRowMap.set(g.key, { fill, count });
    }

    this.fastLateEl = document.createElement('div');
    this.fastLateEl.className = 'ctrl-row mono';
    this.fastLateEl.style.fontSize = '11px';
    this.fastLateEl.innerHTML =
      '<span style="color:var(--fast-cyan)">FAST 0</span><span style="color:var(--late-rose)">LATE 0</span>';

    this.integrityEl = document.createElement('div');
    this.integrityEl.className = 'ctrl-desc mono';
    this.integrityEl.textContent = t(this.locale, 'anaCeilingSummary', {
      ceiling: '1,010,000',
      deduction: '0',
      combo: 0,
      maxCombo: 0,
    });

    breakdownSec.section.appendChild(bars);
    breakdownSec.section.appendChild(this.fastLateEl);
    breakdownSec.section.appendChild(this.integrityEl);
    this.element.appendChild(breakdownSec.section);

    // =========================================================================
    // 2. Timing Offset Analysis & 2ms Histogram
    // =========================================================================
    const timingSec = createSection(
      t(this.locale, 'anaSecTimingTitle'),
      t(this.locale, 'anaSecTimingTag'),
    );
    this.timingSecHead = timingSec;

    const statGrid = document.createElement('div');
    statGrid.className = 'stat-grid-3';

    const makeStat = (
      label: string,
      testId: string,
    ): { keyEl: HTMLSpanElement; valEl: HTMLSpanElement } => {
      const cell = document.createElement('div');
      cell.className = 'stat-cell';
      const k = document.createElement('span');
      k.className = 'stat-k';
      k.textContent = label;
      const v = document.createElement('span');
      v.className = 'stat-v';
      v.dataset.testid = testId;
      v.textContent = '—';
      cell.appendChild(k);
      cell.appendChild(v);
      statGrid.appendChild(cell);
      return { keyEl: k, valEl: v };
    };

    const meanStat = makeStat(t(this.locale, 'anaMeanOffset'), 'analytics-mean-ms');
    const stdStat = makeStat(t(this.locale, 'anaStdDev'), 'analytics-stddev-ms');
    const sampleStat = makeStat(t(this.locale, 'anaSamples'), 'analytics-samples');
    this.meanKeyEl = meanStat.keyEl;
    this.meanEl = meanStat.valEl;
    this.stdDevKeyEl = stdStat.keyEl;
    this.stdDevEl = stdStat.valEl;
    this.samplesKeyEl = sampleStat.keyEl;
    this.samplesEl = sampleStat.valEl;

    this.histCanvas = document.createElement('canvas');
    this.histCanvas.className = 'histogram-canvas';
    this.histCanvas.width = 680;
    this.histCanvas.height = 248;
    this.histCtx = this.histCanvas.getContext('2d');

    this.applyOffsetBtn = createButton({
      label: t(this.locale, 'anaApplyOffsetBBtn'),
      variant: 'primary',
      testId: 'apply-suggested-offset-b',
      onClick: () => {
        if (this.latestSampleCount === 0) return;
        const deltaFrames = this.latestMeanMs / MS_PER_FRAME;
        const next = Math.max(
          -2.0,
          Math.min(2.0, Math.round((this.callbacks.getOffsetB() - deltaFrames) * 10) / 10),
        );
        this.callbacks.onApplyOffsetB(next);
      },
    });
    this.applyOffsetBtn.disabled = true;

    timingSec.section.appendChild(statGrid);
    timingSec.section.appendChild(this.histCanvas);
    timingSec.section.appendChild(this.applyOffsetBtn);
    this.element.appendChild(timingSec.section);

    // =========================================================================
    // 3. Deterministic Replay Export / Import / Verify
    // =========================================================================
    const replaySec = createSection(
      t(this.locale, 'anaSecReplayTitle'),
      t(this.locale, 'anaSecReplayTag'),
    );
    this.replaySecHead = replaySec;

    const replayBtns = document.createElement('div');
    replayBtns.style.display = 'flex';
    replayBtns.style.flexWrap = 'wrap';
    replayBtns.style.gap = '6px';

    this.replayFileInput = document.createElement('input');
    this.replayFileInput.type = 'file';
    this.replayFileInput.accept = '.json,application/json';
    this.replayFileInput.style.display = 'none';
    this.replayFileInput.addEventListener('change', () => {
      const f = this.replayFileInput.files?.[0];
      if (!f) return;
      void f.text().then((txt) => {
        try {
          const replay = deserializeReplay(txt);
          this.importedReplay = replay;
          this.callbacks.onImportReplay(replay);
          this.runVerify(replay);
        } catch (err) {
          this.verifyIdle = false;
          this.verifyBadgeEl.dataset.status = 'fail';
          this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyImportErr', {
            msg: (err as Error).message,
          });
        }
      });
      this.replayFileInput.value = '';
    });

    this.exportBtn = createButton({
      label: t(this.locale, 'anaExportBtn'),
      variant: 'ghost',
      testId: 'replay-export-btn',
      onClick: () => this.handleExport(),
    });
    this.importBtn = createButton({
      label: t(this.locale, 'anaImportBtn'),
      variant: 'ghost',
      testId: 'replay-import-btn',
      onClick: () => this.replayFileInput.click(),
    });
    this.verifyBtn = createButton({
      label: t(this.locale, 'anaVerifyBtn'),
      variant: 'primary',
      testId: 'replay-verify-btn',
      onClick: () => {
        const r = this.callbacks.onExportReplay() ?? this.importedReplay;
        if (!r) {
          this.verifyIdle = false;
          this.verifyBadgeEl.dataset.status = 'fail';
          this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyNoReplay');
          return;
        }
        this.runVerify(r);
      },
    });

    replayBtns.appendChild(this.exportBtn);
    replayBtns.appendChild(this.importBtn);
    replayBtns.appendChild(this.verifyBtn);

    this.verifyBadgeEl = document.createElement('div');
    this.verifyBadgeEl.className = 'verify-badge';
    this.verifyBadgeEl.dataset.testid = 'replay-verify-status';
    this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyIdle');

    replaySec.section.appendChild(replayBtns);
    replaySec.section.appendChild(this.replayFileInput);
    replaySec.section.appendChild(this.verifyBadgeEl);
    this.element.appendChild(replaySec.section);

    this.drawHistogram([], 0);
  }

  setLocale(locale: StudioLocale): void {
    if (locale === this.locale) return;
    this.locale = locale;
    this.breakdownSecHead.titleEl.textContent = t(locale, 'anaSecBreakdownTitle');
    if (this.breakdownSecHead.tagEl) {
      this.breakdownSecHead.tagEl.textContent = t(locale, 'anaSecBreakdownTag');
    }
    this.timingSecHead.titleEl.textContent = t(locale, 'anaSecTimingTitle');
    if (this.timingSecHead.tagEl) {
      this.timingSecHead.tagEl.textContent = t(locale, 'anaSecTimingTag');
    }
    this.replaySecHead.titleEl.textContent = t(locale, 'anaSecReplayTitle');
    if (this.replaySecHead.tagEl) {
      this.replaySecHead.tagEl.textContent = t(locale, 'anaSecReplayTag');
    }
    this.meanKeyEl.textContent = t(locale, 'anaMeanOffset');
    this.stdDevKeyEl.textContent = t(locale, 'anaStdDev');
    this.samplesKeyEl.textContent = t(locale, 'anaSamples');
    setButtonLabel(this.applyOffsetBtn, t(locale, 'anaApplyOffsetBBtn'));
    setButtonLabel(this.exportBtn, t(locale, 'anaExportBtn'));
    setButtonLabel(this.importBtn, t(locale, 'anaImportBtn'));
    setButtonLabel(this.verifyBtn, t(locale, 'anaVerifyBtn'));
    if (this.verifyIdle) {
      this.verifyBadgeEl.textContent = t(locale, 'anaVerifyIdle');
    }
    if (this.lastSnapshot) {
      this.update(this.lastSnapshot);
    }
  }

  update(snapshot: SimulationSnapshot | null): void {
    this.lastSnapshot = snapshot;
    const history = this.callbacks.getJudgeHistory();

    if (snapshot) {
      const denom = Math.max(1, snapshot.totalCount);
      const counts = snapshot.counts;
      const entries: ReadonlyArray<['jhv' | 'jcr' | 'jus' | 'atk' | 'mis', number]> = [
        ['jhv', counts.jhv],
        ['jcr', counts.jcr],
        ['jus', counts.jus],
        ['atk', counts.atk],
        ['mis', counts.mis],
      ];
      for (const [k, v] of entries) {
        const ref = this.gradeRowMap.get(k);
        if (!ref) continue;
        ref.count.textContent = String(v);
        ref.fill.style.width = `${Math.min(100, (v / denom) * 100)}%`;
      }
      this.fastLateEl.innerHTML = `<span style="color:var(--fast-cyan)">FAST ${counts.fast}</span><span style="color:var(--late-rose)">LATE ${counts.late}</span>`;
      const deduction = snapshot.maxScore - snapshot.ceilingScore;
      this.integrityEl.textContent = t(this.locale, 'anaCeilingSummary', {
        ceiling: formatScore(snapshot.ceilingScore),
        deduction: formatScore(deduction),
        combo: snapshot.combo,
        maxCombo: snapshot.maxCombo,
      });
    }

    let sum = 0;
    let n = 0;
    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      if (h.grade === 0) continue;
      sum += h.deltaMs;
      n++;
    }
    this.latestSampleCount = n;

    if (n === 0) {
      this.latestMeanMs = 0;
      this.meanEl.textContent = '—';
      this.stdDevEl.textContent = '—';
      this.samplesEl.textContent = '0';
      this.applyOffsetBtn.disabled = true;
      this.drawHistogram([], 0);
      return;
    }

    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      if (h.grade === 0) continue;
      const d = h.deltaMs - mean;
      sq += d * d;
    }
    const stdDev = Math.sqrt(sq / n);
    this.latestMeanMs = mean;

    this.meanEl.textContent = `${mean >= 0 ? '+' : ''}${mean.toFixed(1)}ms`;
    this.stdDevEl.textContent = `${stdDev.toFixed(1)}ms`;
    this.samplesEl.textContent = String(n);
    this.applyOffsetBtn.disabled = false;

    this.drawHistogram(history, mean);
  }

  private handleExport(): void {
    const replay = this.callbacks.onExportReplay();
    if (!replay) {
      this.verifyIdle = false;
      this.verifyBadgeEl.dataset.status = 'fail';
      this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyNothingToExport');
      return;
    }
    const json = serializeReplay(replay);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `muniplay-replay-${replay.chartId}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    this.verifyIdle = false;
    this.verifyBadgeEl.dataset.status = 'pass';
    this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyExported', {
      inputs: replay.inputs.length,
      score: formatScore(replay.expectedScore),
    });
  }

  private runVerify(replay: ReplayData): void {
    this.verifyIdle = false;
    const res = this.callbacks.onVerifyReplay
      ? this.callbacks.onVerifyReplay(replay)
      : (() => {
          const chart = this.callbacks.getChart();
          return chart ? verifyReplay(chart, replay) : null;
        })();
    if (!res) {
      this.verifyBadgeEl.dataset.status = 'fail';
      this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyNoChart');
      return;
    }
    if (res.valid) {
      this.verifyBadgeEl.dataset.status = 'pass';
      this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyPass', {
        score: formatScore(res.actualScore),
        maxCombo: res.actualMaxCombo,
      });
    } else {
      this.verifyBadgeEl.dataset.status = 'fail';
      this.verifyBadgeEl.textContent = t(this.locale, 'anaVerifyFail', {
        reason: res.mismatchReason ?? 'Mismatch',
        actual: formatScore(res.actualScore),
        expected: formatScore(res.expectedScore),
      });
    }
  }

  private drawHistogram(history: readonly JudgeHistoryEntry[], meanMs: number): void {
    const ctx = this.histCtx;
    if (!ctx) return;

    const w = this.histCanvas.width;
    const h = this.histCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#080b12';
    ctx.fillRect(0, 0, w, h);

    const padL = 16;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const msToX = (ms: number) => padL + ((ms - HIST_MIN_MS) / (HIST_MAX_MS - HIST_MIN_MS)) * plotW;

    const drawBand = (halfMs: number, color: string) => {
      const x0 = msToX(-halfMs);
      const x1 = msToX(halfMs);
      ctx.fillStyle = color;
      ctx.fillRect(x0, padT, x1 - x0, plotH);
    };
    drawBand(66.7, 'rgba(251, 146, 60, 0.06)');
    drawBand(33.3, 'rgba(245, 200, 76, 0.08)');
    drawBand(16.7, 'rgba(58, 196, 255, 0.09)');

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.font = '500 18px JetBrains Mono, monospace';
    ctx.fillStyle = '#6d7c94';
    for (const tick of [-100, -50, 0, 50, 100]) {
      const x = msToX(tick);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.textAlign =
        tick === HIST_MIN_MS ? 'left' : tick === HIST_MAX_MS ? 'right' : 'center';
      ctx.fillText(`${tick > 0 ? '+' : ''}${tick}`, x, h - 8);
    }
    ctx.textAlign = 'center';

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.moveTo(msToX(0), padT);
    ctx.lineTo(msToX(0), padT + plotH);
    ctx.stroke();

    const bins = new Uint32Array(BIN_COUNT);
    let maxBin = 1;
    for (let i = 0; i < history.length; i++) {
      const hEv = history[i];
      if (hEv.grade === 0) continue;
      const idx = Math.floor((hEv.deltaMs - HIST_MIN_MS) / BIN_WIDTH_MS);
      if (idx >= 0 && idx < BIN_COUNT) {
        bins[idx]++;
        if (bins[idx] > maxBin) maxBin = bins[idx];
      }
    }

    const binW = plotW / BIN_COUNT;
    for (let i = 0; i < BIN_COUNT; i++) {
      const c = bins[i];
      if (c === 0) continue;
      const binCenterMs = HIST_MIN_MS + (i + 0.5) * BIN_WIDTH_MS;
      const absMs = Math.abs(binCenterMs);
      if (absMs <= 16.7) ctx.fillStyle = '#fef08a';
      else if (absMs <= 33.3) ctx.fillStyle = '#f5c84c';
      else if (absMs <= 66.7) ctx.fillStyle = binCenterMs < 0 ? '#38bdf8' : '#fb7185';
      else ctx.fillStyle = '#2ee89a';

      const bh = Math.max(4, (c / maxBin) * (plotH - 6));
      ctx.fillRect(padL + i * binW, padT + plotH - bh, Math.max(2, binW - 1), bh);
    }

    if (history.length > 0 && meanMs >= HIST_MIN_MS && meanMs <= HIST_MAX_MS) {
      const mx = msToX(meanMs);
      ctx.strokeStyle = '#3ac4ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx, padT);
      ctx.lineTo(mx, padT + plotH);
      ctx.stroke();
    }
  }
}
