import type { SimulationMode, SimulationSnapshot } from '@muniplay/core';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { chartOverviewText, type StudioLocale, t } from '../i18n/index.js';
import { formatChartLevel } from '../official-charts.js';
import type { SongPackControls } from '../song-pack/controls.js';
import { LibraryJackets, searchLibrary } from '../song-pack/gallery.js';
import { isPackSong, libraryChartId } from '../song-pack/indexer.js';
import type { ActiveChartMetadata, DrawerTab, StudioState } from '../store.js';
import {
  type SegmentedControl,
  createButton,
  createSegmented,
  formatScore,
  getDifficultyCode,
  getRankTier,
  setButtonLabel,
} from '../ui/primitives.js';

export interface HeaderBarCallbacks {
  onOpenOverview: (origin: HTMLButtonElement) => void;
  onModeChange: (mode: SimulationMode) => void;
  onToggleDrawer: (tab: DrawerTab) => void;
  onToggleTheater: () => void;
  onToggleLocale: () => void;
  onSelectOfficialChart: (song: OfficialChartMeta, difficultyIndex: number) => void;
}

export class HeaderBar {
  readonly element: HTMLElement;

  private readonly diffPillEl: HTMLSpanElement;
  private readonly songTitleEl: HTMLSpanElement;
  private readonly songSubEl: HTMLSpanElement;

  private readonly scoreEl: HTMLSpanElement;
  private readonly rankEl: HTMLSpanElement;
  private readonly lampEl: HTMLSpanElement;
  private readonly gaugeLblEl: HTMLSpanElement;
  private readonly gaugeNotchEl: HTMLDivElement;
  private readonly gaugePctEl: HTMLSpanElement;
  private readonly gaugeFillEl: HTMLDivElement;

  private readonly modeSegmented: SegmentedControl<SimulationMode>;
  private readonly officialQuickWrap: HTMLDivElement;
  private readonly officialQuickBtn: HTMLButtonElement;
  private readonly officialPopoverEl: HTMLDivElement;
  private readonly officialPopoverHeadEl: HTMLDivElement;
  private readonly officialPopoverListEl: HTMLDivElement;
  private readonly officialPopoverFooterBtn: HTMLButtonElement;
  private readonly officialSearchEl: HTMLInputElement;
  private readonly packView: ReturnType<SongPackControls['createView']>;
  private readonly jackets: LibraryJackets;
  private readonly drawerButtons = new Map<DrawerTab, HTMLButtonElement>();
  private readonly localeBtn: HTMLButtonElement;
  private readonly theaterBtn: HTMLButtonElement;
  private readonly overviewBtn: HTMLButtonElement;

  private locale: StudioLocale;
  private officialCatalog: OfficialChartMeta[] = [];
  private activeChart: ActiveChartMetadata;
  private popoverOpen = false;

  private lastScoreText = '';
  private lastRank = '';
  private lastLampText = '';
  private lastLampAttr = '';
  private lastGaugePct = -1;
  private lastCleared = false;

  constructor(
    initialState: StudioState,
    private readonly callbacks: HeaderBarCallbacks,
    songPacks: SongPackControls,
  ) {
    this.locale = initialState.locale;
    this.activeChart = initialState.activeChart;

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
    this.gaugeLblEl = document.createElement('span');
    this.gaugeLblEl.textContent = t(this.locale, 'headerGaugeLabel');
    this.gaugePctEl = document.createElement('span');
    this.gaugePctEl.textContent = '0%';
    gaugeHead.appendChild(this.gaugeLblEl);
    gaugeHead.appendChild(this.gaugePctEl);

    const gaugeTrack = document.createElement('div');
    gaugeTrack.className = 'gauge-track';
    this.gaugeFillEl = document.createElement('div');
    this.gaugeFillEl.className = 'gauge-fill';
    this.gaugeNotchEl = document.createElement('div');
    this.gaugeNotchEl.className = 'gauge-notch';
    this.gaugeNotchEl.title = t(this.locale, 'headerGaugeBorderTitle');
    gaugeTrack.appendChild(this.gaugeFillEl);
    gaugeTrack.appendChild(this.gaugeNotchEl);

    gaugeWrap.appendChild(gaugeHead);
    gaugeWrap.appendChild(gaugeTrack);

    center.appendChild(scoreBlock);
    center.appendChild(gaugeWrap);

    // --- Right: Official Quick-Picker + Mode Switch + Drawer Triggers + Locale + Theater ---
    const right = document.createElement('div');
    right.className = 'header-right';

    // 1-Click Official Showcase Quick-Switcher Popover
    this.officialQuickWrap = document.createElement('div');
    this.officialQuickWrap.className = 'official-quick-wrap';

    this.officialQuickBtn = createButton({
      label: t(this.locale, 'officialQuickBtn'),
      variant: 'primary',
      className: 'btn-official-quick',
      title: t(this.locale, 'officialQuickTitle'),
      testId: 'official-charts-quick',
      onClick: () => this.setPopoverOpen(!this.popoverOpen),
    });

    this.officialPopoverEl = document.createElement('div');
    this.officialPopoverEl.className = 'official-quick-popover';
    this.officialPopoverEl.dataset.open = 'false';
    this.officialPopoverEl.setAttribute('role', 'dialog');

    this.officialPopoverHeadEl = document.createElement('div');
    this.officialPopoverHeadEl.className = 'official-quick-head';

    this.packView = songPacks.createView(this.locale);
    this.jackets = new LibraryJackets(songPacks.library);
    const libraryControls = document.createElement('div');
    libraryControls.className = 'official-quick-foot';
    this.officialSearchEl = document.createElement('input');
    this.officialSearchEl.type = 'search';
    this.officialSearchEl.className = 'select-field';
    this.officialSearchEl.style.width = '100%';
    this.officialSearchEl.style.minHeight = '40px';
    this.officialSearchEl.addEventListener('input', () => this.renderOfficialPopover());
    libraryControls.append(this.packView.element, this.officialSearchEl);

    this.officialPopoverListEl = document.createElement('div');
    this.officialPopoverListEl.className = 'official-quick-list';

    const popFoot = document.createElement('div');
    popFoot.className = 'official-quick-foot';
    this.officialPopoverFooterBtn = createButton({
      label: t(this.locale, 'officialQuickOpenDrawer'),
      variant: 'ghost',
      onClick: () => {
        this.setPopoverOpen(false);
        this.callbacks.onToggleDrawer('charts');
      },
    });
    this.officialPopoverFooterBtn.style.width = '100%';
    popFoot.appendChild(this.officialPopoverFooterBtn);

    this.officialPopoverEl.appendChild(this.officialPopoverHeadEl);
    this.officialPopoverEl.appendChild(libraryControls);
    this.officialPopoverEl.appendChild(this.officialPopoverListEl);
    this.officialPopoverEl.appendChild(popFoot);

    this.officialQuickWrap.appendChild(this.officialQuickBtn);
    this.officialQuickWrap.appendChild(this.officialPopoverEl);

    this.modeSegmented = createSegmented<SimulationMode>({
      ariaLabel: t(this.locale, 'modeAriaLabel'),
      value: initialState.mode,
      testId: 'mode-switch',
      options: [
        {
          value: 'play',
          label: t(this.locale, 'modePlay'),
          tone: 'accent',
          title: t(this.locale, 'modePlayTitle'),
        },
        {
          value: 'autoplay',
          label: t(this.locale, 'modeAuto'),
          tone: 'accent',
          title: t(this.locale, 'modeAutoTitle'),
        },
        {
          value: 'replay',
          label: t(this.locale, 'modeReplay'),
          tone: 'accent',
          title: t(this.locale, 'modeReplayTitle'),
        },
      ],
      onChange: callbacks.onModeChange,
    });

    const drawerGroup = document.createElement('div');
    drawerGroup.className = 'drawer-trigger-group';

    const tabs: ReadonlyArray<{ id: DrawerTab; label: string; key: string }> = [
      { id: 'options', label: t(this.locale, 'tabOptions'), key: 'O' },
      { id: 'charts', label: t(this.locale, 'tabCharts'), key: 'L' },
      { id: 'analytics', label: t(this.locale, 'tabAnalytics'), key: 'A' },
      { id: 'input', label: t(this.locale, 'tabInput'), key: 'I' },
    ];

    for (const tab of tabs) {
      const btn = createButton({
        label: tab.label,
        shortcut: tab.key,
        variant: 'ghost',
        testId: `drawer-trigger-${tab.id}`,
        onClick: () => {
          this.setPopoverOpen(false);
          callbacks.onToggleDrawer(tab.id);
        },
      });
      this.drawerButtons.set(tab.id, btn);
      drawerGroup.appendChild(btn);
    }

    this.localeBtn = createButton({
      label: this.locale === 'zh-CN' ? '中文 / EN' : 'EN / 中文',
      variant: 'ghost',
      className: 'btn-locale-switch',
      title: t(this.locale, 'localeSwitchTitle'),
      testId: 'locale-switch',
      onClick: callbacks.onToggleLocale,
    });

    this.theaterBtn = createButton({
      label: t(this.locale, 'theaterBtn'),
      shortcut: 'F',
      variant: 'ghost',
      title: t(this.locale, 'theaterTitle'),
      testId: 'theater-toggle',
      onClick: () => {
        this.setPopoverOpen(false);
        callbacks.onToggleTheater();
      },
    });

    const overviewCopy = chartOverviewText(this.locale);
    this.overviewBtn = createButton({
      label: overviewCopy.title,
      title: overviewCopy.title,
      iconSvg: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true" focusable="false"><rect x="2" y="3" width="14" height="12" rx="1.5"/><path d="M7 3v12m4-12v12M3.5 11h2m3-4h1m3 3h2"/></svg>',
      variant: 'ghost',
      className: 'overview-trigger',
      testId: 'chart-overview-open',
      onClick: () => {
        this.setPopoverOpen(false);
        callbacks.onOpenOverview(this.overviewBtn);
      },
    });
    this.overviewBtn.setAttribute('aria-label', overviewCopy.title);
    this.overviewBtn.setAttribute('aria-haspopup', 'dialog');
    right.appendChild(this.officialQuickWrap);
    right.appendChild(this.modeSegmented.element);
    right.appendChild(this.overviewBtn);
    right.appendChild(drawerGroup);
    right.appendChild(this.localeBtn);
    right.appendChild(this.theaterBtn);

    this.element.appendChild(left);
    this.element.appendChild(center);
    this.element.appendChild(right);

    // Close quick popover on outside pointerdown or Escape
    window.addEventListener('pointerdown', (ev) => {
      if (!this.popoverOpen) return;
      const target = ev.target as Node | null;
      if (target && !this.officialQuickWrap.contains(target)) {
        this.setPopoverOpen(false);
      }
    });
    window.addEventListener('keydown', (ev) => {
      if (this.popoverOpen && ev.code === 'Escape') {
        this.setPopoverOpen(false);
      }
    });

    this.renderOfficialPopover();
    this.syncState(initialState);
  }

  setOfficialCatalog(catalog: OfficialChartMeta[]): void {
    this.officialCatalog = catalog;
    this.renderOfficialPopover();
  }

  setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    this.officialPopoverEl.dataset.open = String(open);
    this.officialQuickBtn.dataset.active = String(open);
  }

  isPopoverOpen(): boolean {
    return this.popoverOpen;
  }

  syncState(state: StudioState): void {
    const localeChanged = state.locale !== this.locale;
    this.locale = state.locale;
    this.activeChart = state.activeChart;

    if (localeChanged) {
      this.applyLocale();
    }

    this.updateChartMeta(state.activeChart);
    this.modeSegmented.setValue(state.mode);
    for (const [id, btn] of this.drawerButtons) {
      btn.dataset.active = String(state.activeDrawerTab === id);
    }
    this.theaterBtn.dataset.active = String(state.theaterMode);
    this.syncOfficialPopoverActive();
  }

  private applyLocale(): void {
    const loc = this.locale;
    const overviewCopy = chartOverviewText(loc);
    setButtonLabel(this.overviewBtn, overviewCopy.title, overviewCopy.title);
    this.overviewBtn.setAttribute('aria-label', overviewCopy.title);
    this.gaugeLblEl.textContent = t(loc, 'headerGaugeLabel');
    this.gaugeNotchEl.title = t(loc, 'headerGaugeBorderTitle');
    this.modeSegmented.setLabels(
      [
        { value: 'play', label: t(loc, 'modePlay'), title: t(loc, 'modePlayTitle') },
        { value: 'autoplay', label: t(loc, 'modeAuto'), title: t(loc, 'modeAutoTitle') },
        { value: 'replay', label: t(loc, 'modeReplay'), title: t(loc, 'modeReplayTitle') },
      ],
      t(loc, 'modeAriaLabel'),
    );

    const tabKeyMap: Record<DrawerTab, 'tabOptions' | 'tabCharts' | 'tabAnalytics' | 'tabInput'> = {
      options: 'tabOptions',
      charts: 'tabCharts',
      analytics: 'tabAnalytics',
      input: 'tabInput',
    };
    for (const [id, btn] of this.drawerButtons) {
      setButtonLabel(btn, t(loc, tabKeyMap[id]));
    }

    this.packView.setLocale(loc);
    setButtonLabel(this.officialQuickBtn, t(loc, 'officialQuickBtn'), t(loc, 'officialQuickTitle'));
    setButtonLabel(this.officialPopoverFooterBtn, t(loc, 'officialQuickOpenDrawer'));
    setButtonLabel(
      this.localeBtn,
      loc === 'zh-CN' ? '中文 / EN' : 'EN / 中文',
      t(loc, 'localeSwitchTitle'),
    );
    setButtonLabel(this.theaterBtn, t(loc, 'theaterBtn'), t(loc, 'theaterTitle'));
    this.renderOfficialPopover();
  }

  private renderOfficialPopover(): void {
    const loc = this.locale;
    this.officialPopoverHeadEl.textContent = t(loc, 'officialQuickHeader');
    this.officialSearchEl.placeholder = t(loc, 'loadSearchPlaceholder');
    this.officialSearchEl.setAttribute('aria-label', this.officialSearchEl.placeholder);
    this.jackets.clear();
    this.officialPopoverListEl.replaceChildren();

    const query = this.officialSearchEl.value;
    const songs = searchLibrary(this.officialCatalog, query).slice(0, 36);
    if (songs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ctrl-desc';
      empty.style.padding = '10px 8px';
      empty.textContent = t(loc, this.officialCatalog.length > 0 ? 'loadNoResults' : 'packsEmpty');
      this.officialPopoverListEl.appendChild(empty);
      return;
    }

    for (const song of songs) {
      const fromPack = isPackSong(song);
      const row = document.createElement('div');
      row.className = 'official-quick-row';
      row.dataset.musicId = song.musicId;

      const thumb = this.jackets.create(song, 'official-quick-thumb');

      const meta = document.createElement('div');
      meta.className = 'official-quick-meta';

      const title = document.createElement('div');
      title.className = 'official-quick-title';
      title.textContent = song.title;

      const sub = document.createElement('div');
      sub.className = 'official-quick-sub mono';
      const source = fromPack ? t(loc, 'packsSource', { name: song.packName }) : song.stageName || song.stageId;
      sub.textContent = [song.artist, source].filter(Boolean).join(' · ');

      const pills = document.createElement('div');
      pills.className = 'official-diff-pills';
      song.difficulties.forEach((diff, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'diff-pill-btn tabular';
        pill.dataset.diff = String(diff.id);
        pill.dataset.musicId = song.musicId;
        pill.dataset.diffId = String(diff.id);
        pill.dataset.chartId = libraryChartId(song, idx);
        if (fromPack) {
          pill.style.minHeight = '40px';
          pill.style.minWidth = '40px';
        }
        pill.textContent = `${getDifficultyCode(diff.id)} ${formatChartLevel(song, diff)}`;
        pill.title = fromPack ? `${diff.type} · ${diff.file}`
          : `${diff.type} ${diff.constant.toFixed(1)} · ${diff.totalNotes} notes`;
        pill.addEventListener('click', () => {
          this.setPopoverOpen(false);
          this.callbacks.onSelectOfficialChart(song, idx);
        });
        pills.appendChild(pill);
      });

      meta.appendChild(title);
      meta.appendChild(sub);
      meta.appendChild(pills);

      row.appendChild(thumb);
      row.appendChild(meta);
      this.officialPopoverListEl.appendChild(row);
    }

    this.syncOfficialPopoverActive();
  }

  private syncOfficialPopoverActive(): void {
    const pills = this.officialPopoverListEl.querySelectorAll<HTMLButtonElement>('.diff-pill-btn');
    for (let i = 0; i < pills.length; i++) {
      const p = pills[i];
      const active = this.activeChart.musicId === p.dataset.musicId && this.activeChart.id === p.dataset.chartId;
      p.dataset.active = String(active);
    }
  }

  updateChartMeta(meta: ActiveChartMetadata): void {
    this.diffPillEl.dataset.diff = String(meta.difficulty);
    const lv = meta.levelDisplay
      ? ` ${meta.levelDisplay}`
      : Number.isFinite(meta.level) && meta.level > 0
        ? ` ${meta.level.toFixed(1)}`
        : '';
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
        ? snap.counts.atk === 0 && snap.counts.jus === 0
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
