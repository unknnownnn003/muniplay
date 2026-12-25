import type { SimulationMode, SimulationSnapshot } from '@muniplay/core';
import type { ActiveChartMetadata, DrawerTab, StudioState } from '../store.js';
import {
  type SegmentedControl,
  createButton,
  createSegmented,
  formatScore,
  getDifficultyCode,
  getRankTier,
} from '../ui/primitives.js';

export interface HeaderBarCallbacks {
  onModeChange: (mode: SimulationMode) => void;
  onToggleDrawer: (tab: DrawerTab) => void;
  onToggleTheater: () => void;
}

export class HeaderBar {
  readonly element: HTMLElement;

  private readonly diffPillEl: HTMLSpanElement;
  private readonly songTitleEl: HTMLSpanElement;
  private readonly songSubEl: HTMLSpanElement;

  private readonly scoreEl: HTMLSpanElement;
  private readonly rankEl: HTMLSpanElement;
  private readonly lampEl: HTMLSpanElement;
  private readonly gaugePctEl: HTMLSpanElement;
  private readonly gaugeFillEl: HTMLDivElement;

  private readonly modeSegmented: SegmentedControl<SimulationMode>;
  private readonly drawerButtons = new Map<DrawerTab, HTMLButtonElement>();
  private readonly theaterBtn: HTMLButtonElement;

  private lastScoreText = '';
  private lastRank = '';
  private lastLampText = '';
  private lastLampAttr = '';
  private lastGaugePct = -1;
  private lastCleared = false;

  constructor(initialState: StudioState, callbacks: HeaderBarCallbacks) {
    this.element = document.createElement('header');
    this.element.className = 'studio-header';

    // --- Left: Brand + Active Chart Badge ---
    const left = document.createElement('div');
    left.className = 'header-left';

    const brand = document.createElement('div');
    brand.className = 'brand-mark';
    const glyph = document.createElement('span');
    glyph.className = 'brand-glyph';
    glyph.textContent = 'M';
    const wordmark = document.createElement('span');
    wordmark.className = 'brand-wordmark';
    wordmark.innerHTML = 'MUNI<span>PLAY</span>';
    brand.appendChild(glyph);
    brand.appendChild(wordmark);

    const songBadge = document.createElement('div');
    songBadge.className = 'song-badge';

    this.diffPillEl = document.createElement('span');
    this.diffPillEl.className = 'diff-pill tabular';
    this.diffPillEl.dataset.testid = 'header-diff-pill';

    const songMeta = document.createElement('div');
    songMeta.className = 'song-meta';
    this.songTitleEl = document.createElement('span');
    this.songTitleEl.className = 'song-title';
    this.songTitleEl.dataset.testid = 'header-song-title';
    this.songSubEl = document.createElement('span');
    this.songSubEl.className = 'song-sub mono';
    songMeta.appendChild(this.songTitleEl);
    songMeta.appendChild(this.songSubEl);

    songBadge.appendChild(this.diffPillEl);
    songBadge.appendChild(songMeta);

    left.appendChild(brand);
    left.appendChild(songBadge);

    // --- Center: Hero Score + Rank + Lamp + Clear Gauge ---
    const center = document.createElement('div');
    center.className = 'header-center';

    const scoreBlock = document.createElement('div');
    scoreBlock.className = 'hero-score-block';

    this.scoreEl = document.createElement('span');
    this.scoreEl.className = 'hero-score';
    this.scoreEl.dataset.testid = 'header-score';
    this.scoreEl.textContent = '0';

    this.rankEl = document.createElement('span');
    this.rankEl.className = 'rank-badge';
    this.rankEl.dataset.testid = 'header-rank';
    this.rankEl.textContent = 'D';

    this.lampEl = document.createElement('span');
    this.lampEl.className = 'lamp-badge';
    this.lampEl.dataset.testid = 'header-lamp';
    this.lampEl.textContent = 'READY';

    scoreBlock.appendChild(this.scoreEl);
    scoreBlock.appendChild(this.rankEl);
    scoreBlock.appendChild(this.lampEl);

    const gaugeWrap = document.createElement('div');
    gaugeWrap.className = 'gauge-wrap';
    const gaugeHead = document.createElement('div');
    gaugeHead.className = 'gauge-head mono';
    const gaugeLbl = document.createElement('span');
    gaugeLbl.textContent = 'GAUGE';
    this.gaugePctEl = document.createElement('span');
    this.gaugePctEl.textContent = '0%';
    gaugeHead.appendChild(gaugeLbl);
    gaugeHead.appendChild(this.gaugePctEl);

    const gaugeTrack = document.createElement('div');
    gaugeTrack.className = 'gauge-track';
    this.gaugeFillEl = document.createElement('div');
    this.gaugeFillEl.className = 'gauge-fill';
    const notch = document.createElement('div');
    notch.className = 'gauge-notch';
    notch.title = '70% Clear Border';
    gaugeTrack.appendChild(this.gaugeFillEl);
    gaugeTrack.appendChild(notch);

    gaugeWrap.appendChild(gaugeHead);
    gaugeWrap.appendChild(gaugeTrack);

    center.appendChild(scoreBlock);
    center.appendChild(gaugeWrap);

    // --- Right: Mode Switch + Drawer Triggers + Theater ---
    const right = document.createElement('div');
    right.className = 'header-right';

    this.modeSegmented = createSegmented<SimulationMode>({
      ariaLabel: 'Simulation mode',
      value: initialState.mode,
      testId: 'mode-switch',
      options: [
        { value: 'play', label: 'PLAY', tone: 'accent', title: 'Interactive gameplay mode' },
        { value: 'autoplay', label: 'AUTO', tone: 'accent', title: 'Perfect AJC Autoplay mode' },
        { value: 'replay', label: 'REPLAY', tone: 'accent', title: 'Deterministic Replay playback' },
      ],
      onChange: callbacks.onModeChange,
    });

    const drawerGroup = document.createElement('div');
    drawerGroup.className = 'drawer-trigger-group';

    const tabs: ReadonlyArray<{ id: DrawerTab; label: string; key: string }> = [
      { id: 'options', label: 'Options', key: 'O' },
      { id: 'charts', label: 'Charts', key: 'L' },
      { id: 'analytics', label: 'Analytics', key: 'A' },
      { id: 'input', label: 'Input', key: 'I' },
    ];

    for (const t of tabs) {
      const btn = createButton({
        label: t.label,
        shortcut: t.key,
        variant: 'ghost',
        testId: `drawer-trigger-${t.id}`,
        onClick: () => callbacks.onToggleDrawer(t.id),
      });
      this.drawerButtons.set(t.id, btn);
      drawerGroup.appendChild(btn);
    }

    this.theaterBtn = createButton({
      label: 'Theater',
      shortcut: 'F',
      variant: 'ghost',
      title: 'Toggle distraction-free Theater mode (F)',
      testId: 'theater-toggle',
      onClick: callbacks.onToggleTheater,
    });

    right.appendChild(this.modeSegmented.element);
    right.appendChild(drawerGroup);
    right.appendChild(this.theaterBtn);

    this.element.appendChild(left);
    this.element.appendChild(center);
    this.element.appendChild(right);

    this.syncState(initialState);
  }

  syncState(state: StudioState): void {
    this.updateChartMeta(state.activeChart);
    this.modeSegmented.setValue(state.mode);
    for (const [id, btn] of this.drawerButtons) {
      btn.dataset.active = String(state.activeDrawerTab === id);
    }
    this.theaterBtn.dataset.active = String(state.theaterMode);
  }

  updateChartMeta(meta: ActiveChartMetadata): void {
    this.diffPillEl.dataset.diff = String(meta.difficulty);
    const lv = Number.isFinite(meta.level) && meta.level > 0 ? ` ${meta.level.toFixed(1)}` : '';
    this.diffPillEl.textContent = `${getDifficultyCode(meta.difficulty)}${lv}`;
    this.songTitleEl.textContent = meta.title;
    this.songSubEl.textContent = `${meta.artist} · BPM ${meta.bpmDisplay} · .${meta.format}`;
  }

  updateSnapshot(snap: SimulationSnapshot | null): void {
    if (!snap) {
      this.lastScoreText = '0';
      this.lastRank = 'D';
      this.lastLampText = 'READY';
      this.lastLampAttr = 'NONE';
      this.lastGaugePct = 0;
      this.lastCleared = false;
      this.scoreEl.textContent = '0';
      this.rankEl.textContent = 'D';
      this.rankEl.dataset.tier = 'base';
      this.lampEl.textContent = 'READY';
      this.lampEl.dataset.lamp = 'NONE';
      this.lampEl.dataset.pace = 'READY';
      this.gaugePctEl.textContent = '0%';
      this.gaugeFillEl.style.width = '0%';
      this.gaugeFillEl.dataset.cleared = 'false';
      return;
    }

    const scoreText = formatScore(snap.score);
    if (scoreText !== this.lastScoreText) {
      this.lastScoreText = scoreText;
      this.scoreEl.textContent = scoreText;
    }
    if (snap.rank !== this.lastRank) {
      this.lastRank = snap.rank;
      this.rankEl.textContent = snap.rank;
      this.rankEl.dataset.tier = getRankTier(snap.rank);
    }

    const paceCode = snap.trackSkipped
      ? 'SKIPPED'
      : snap.judgedCount > 0 && snap.counts.mis === 0
        ? snap.counts.atk === 0 && snap.counts.jus === 0 && snap.counts.jcr === 0
          ? 'AJC'
          : snap.counts.atk === 0
            ? 'AJ'
            : 'FC'
        : 'LIVE';
    const lampText =
      snap.trackSkipped
        ? 'SKIPPED'
        : snap.lamp !== 'NONE'
          ? snap.lamp
          : paceCode === 'AJC'
            ? 'AJC PACE'
            : paceCode === 'AJ'
              ? 'AJ PACE'
              : paceCode === 'FC'
                ? 'FC PACE'
                : 'LIVE';
    if (lampText !== this.lastLampText) {
      this.lastLampText = lampText;
      this.lampEl.textContent = lampText;
    }
    if (snap.lamp !== this.lastLampAttr) {
      this.lastLampAttr = snap.lamp;
      this.lampEl.dataset.lamp = snap.lamp;
    }
    if (this.lampEl.dataset.pace !== paceCode) {
      this.lampEl.dataset.pace = paceCode;
    }

    const pct = Math.max(0, Math.min(100, Math.round(snap.gauge * 100)));
    if (pct !== this.lastGaugePct) {
      this.lastGaugePct = pct;
      this.gaugePctEl.textContent = `${pct}%`;
      this.gaugeFillEl.style.width = `${pct}%`;
    }
    if (snap.cleared !== this.lastCleared) {
      this.lastCleared = snap.cleared;
      this.gaugeFillEl.dataset.cleared = String(snap.cleared);
    }
  }
}
