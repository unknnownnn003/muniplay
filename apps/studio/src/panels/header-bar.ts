import type { SimulationMode, SimulationSnapshot } from '@muniplay/core';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { chartOverviewText } from '@muniplay/overview';
import { type StudioLocale, t } from '../i18n/index.js';
import { formatChartLevel } from '../official-charts.js';
import type { SongPackControls } from '../song-pack/controls.js';
import { LibraryJackets, librarySearch, searchLibrary } from '../song-pack/gallery.js';
import { isPackSong, libraryChartId } from '../song-pack/indexer.js';
import type { ActiveChartMetadata, DrawerTab, StudioState } from '../store.js';
import {
  type SegmentedControl,
  createButton,
  createSegmented,
  getDifficultyCode,
  getRankTier,
  setButtonLabel,
} from '../ui/primitives.js';

const DIGITS = Array.from({ length: 1000 }, (_, i) => String(i));
const PADDED = DIGITS.map(text => text.padStart(3, '0'));
const GROUPS = PADDED.map(text => text + ',');
const LEADING_GROUPS = DIGITS.map(text => text + ',');
const PERCENT = DIGITS.slice(0, 101).map(text => text + '%');

export interface HeaderBarCallbacks {
  onOpenOverview: (origin: HTMLButtonElement) => void;
  onModeChange: (mode: SimulationMode) => void;
  onToggleDrawer: (tab: DrawerTab, origin: HTMLButtonElement) => void;
  onOpenLibrary: (query: string, origin: HTMLButtonElement) => void;
  onOpenShortcuts: (origin: HTMLButtonElement) => void;
  onToggleTheater: () => void;
  onToggleLocale: () => void;
  onSelectOfficialChart: (song: OfficialChartMeta, difficultyIndex: number) => void;
}

export class HeaderBar {
  readonly element: HTMLElement;

  private readonly songBadge: HTMLButtonElement;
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
  private readonly officialPopoverMoreEl: HTMLParagraphElement;
  private readonly officialSearchEl: HTMLInputElement;
  private readonly replayBtn: HTMLButtonElement;
  private readonly shortcutsBtn: HTMLButtonElement;
  private readonly jackets: LibraryJackets;
  private readonly drawerButtons = new Map<DrawerTab, HTMLButtonElement>();
  private readonly localeBtn: HTMLButtonElement;
  private readonly theaterBtn: HTMLButtonElement;
  private readonly overviewBtn: HTMLButtonElement;

  private locale: StudioLocale;
  private officialCatalog: OfficialChartMeta[] = [];
  private activeChart: ActiveChartMetadata;
  private popoverOrigin: HTMLButtonElement | null = null;
  private catalogReady = false;
  private chartVisible = false;
  private lastScore = -1;
  private readonly scoreMillions = document.createTextNode('');
  private readonly scoreThousands = document.createTextNode('');
  private readonly scoreUnits = document.createTextNode('0');

  private lastRank = '';
  private lastLampText = '';
  private lastLampAttr = '';
  private lastPace = '';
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

    const songBadge = this.songBadge = document.createElement('button');
    songBadge.type = 'button';
    songBadge.className = 'song-badge';
    songBadge.dataset.testid = 'song-picker-title';
    songBadge.addEventListener('click', () => this.toggleSongPicker(songBadge));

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
    this.scoreEl.append(this.scoreMillions, this.scoreThousands, this.scoreUnits);

    this.rankEl = document.createElement('span');
    this.rankEl.className = 'rank-badge';
    this.rankEl.dataset.testid = 'header-rank';
    this.rankEl.textContent = 'D';

    this.lampEl = document.createElement('span');
    this.lampEl.className = 'lamp-badge';
    this.lampEl.dataset.testid = 'header-lamp';
    this.lampEl.hidden = true;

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
      variant: 'ghost',
      className: 'btn-official-quick',
      title: t(this.locale, 'officialQuickTitle'),
      testId: 'official-charts-quick',
      onClick: () => this.toggleSongPicker(this.officialQuickBtn),
    });

    this.officialPopoverEl = document.createElement('div');
    this.officialPopoverEl.className = 'official-quick-popover';
    this.officialPopoverEl.hidden = true;
    this.officialPopoverEl.dataset.open = 'false';
    this.officialPopoverEl.id = 'studio-song-picker';
    this.officialPopoverEl.setAttribute('role', 'dialog');

    this.officialPopoverHeadEl = document.createElement('div');
    this.officialPopoverHeadEl.className = 'official-quick-head';
    this.officialPopoverHeadEl.id = 'studio-song-picker-title';
    this.officialPopoverEl.setAttribute('aria-labelledby', this.officialPopoverHeadEl.id);
    for (const trigger of [songBadge, this.officialQuickBtn]) {
      this.connectSongPicker(trigger);
    }

    this.jackets = new LibraryJackets(songPacks.library);
    const libraryControls = document.createElement('div');
    libraryControls.className = 'official-quick-foot';
    this.officialSearchEl = document.createElement('input');
    this.officialSearchEl.type = 'search';
    this.officialSearchEl.className = 'select-field';
    this.officialSearchEl.style.width = '100%';
    this.officialSearchEl.style.minHeight = '40px';
    this.officialSearchEl.addEventListener('input', () => this.renderOfficialPopover());
    libraryControls.append(this.officialSearchEl);

    this.officialPopoverListEl = document.createElement('div');
    this.officialPopoverListEl.className = 'official-quick-list';

    const popFoot = document.createElement('div');
    popFoot.className = 'official-quick-foot official-quick-actions';
    this.officialPopoverMoreEl = document.createElement('p');
    this.officialPopoverMoreEl.className = 'official-quick-status';
    this.officialPopoverMoreEl.setAttribute('role', 'status');
    this.officialPopoverFooterBtn = createButton({
      label: t(this.locale, 'officialQuickOpenDrawer'),
      variant: 'ghost',
      testId: 'drawer-trigger-charts',
      onClick: () => {
        const origin = this.popoverOrigin ?? this.officialQuickBtn;
        this.closePopover(false);
        this.callbacks.onOpenLibrary(this.officialSearchEl.value, origin);
      },
    });
    popFoot.append(this.officialPopoverFooterBtn, this.officialPopoverMoreEl);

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
      ],
      onChange: callbacks.onModeChange,
    });

    this.replayBtn = createButton({
      label: t(this.locale, 'modeReplay'),
      variant: 'ghost',
      className: 'replay-mode-btn',
      testId: 'mode-replay',
      onClick: () => callbacks.onModeChange('replay'),
    });

    const drawerGroup = document.createElement('div');
    drawerGroup.className = 'drawer-trigger-group';

    const tabs: ReadonlyArray<{ id: DrawerTab; label: string }> = [
      { id: 'options', label: t(this.locale, 'tabOptions') },
      { id: 'analytics', label: t(this.locale, 'tabAnalytics') },
      { id: 'input', label: t(this.locale, 'tabInput') },
    ];

    for (const tab of tabs) {
      const btn = createButton({
        label: tab.label,
        variant: 'ghost',
        testId: `drawer-trigger-${tab.id}`,
        onClick: () => {
          this.closePopover(false);
          callbacks.onToggleDrawer(tab.id, btn);
        },
      });
      this.drawerButtons.set(tab.id, btn);
      drawerGroup.appendChild(btn);
    }

    this.localeBtn = createButton({
      label: t(this.locale, 'localeSwitchLabel'),
      variant: 'ghost',
      className: 'btn-locale-switch',
      title: t(this.locale, 'localeSwitchTitle'),
      testId: 'locale-switch',
      onClick: callbacks.onToggleLocale,
    });

    this.theaterBtn = createButton({
      label: t(this.locale, 'theaterBtn'),
      variant: 'ghost',
      title: t(this.locale, 'theaterTitle'),
      testId: 'theater-toggle',
      onClick: () => {
        this.closePopover(false);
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
        this.closePopover(false);
        callbacks.onOpenOverview(this.overviewBtn);
      },
    });
    this.overviewBtn.setAttribute('aria-label', overviewCopy.title);
    this.overviewBtn.setAttribute('aria-haspopup', 'dialog');
    right.appendChild(this.officialQuickWrap);
    right.append(this.modeSegmented.element, this.replayBtn);
    right.appendChild(this.overviewBtn);
    right.appendChild(drawerGroup);
    right.appendChild(this.localeBtn);
    right.appendChild(this.theaterBtn);
    this.shortcutsBtn = createButton({
      label: '?',
      title: t(this.locale, 'shortcutHelp'),
      variant: 'ghost',
      className: 'shortcut-trigger',
      testId: 'shortcuts-open',
      onClick: () => callbacks.onOpenShortcuts(this.shortcutsBtn),
    });
    this.shortcutsBtn.setAttribute('aria-label', t(this.locale, 'shortcutHelp'));
    this.shortcutsBtn.setAttribute('aria-haspopup', 'dialog');
    right.append(this.shortcutsBtn);

    this.element.appendChild(left);
    this.element.appendChild(center);
    this.element.appendChild(right);

    window.addEventListener('pointerdown', (ev) => {
      const target = ev.target as Node | null;
      if (target && !this.officialQuickWrap.contains(target) && !songBadge.contains(target)) {
        this.closePopover();
      }
    });

    this.applyLocale();
    this.syncState(initialState);
  }

  setOfficialCatalog(catalog: OfficialChartMeta[], ready: boolean): void {
    this.officialCatalog = catalog;
    this.catalogReady = ready;
    if (this.popoverOrigin) this.renderOfficialPopover();
  }

  setReplayAvailable(available: boolean): void {
    this.replayBtn.hidden = !available;
  }

  setChartAvailable(available: boolean): void {
    this.overviewBtn.disabled = !available;
    if (available && !this.chartVisible) {
      this.chartVisible = true;
      this.element.dataset.chartReady = 'true';
      this.updateChartMeta(this.activeChart);
    }
  }

  connectSongPicker(button: HTMLButtonElement): void {
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', this.officialPopoverEl.id);
    button.setAttribute('aria-expanded', 'false');
  }

  focusSongPicker(): void {
    this.officialQuickBtn.focus();
  }

  restoreTheaterFocus(): void {
    this.theaterBtn.focus();
  }

  toggleSongPicker(origin: HTMLButtonElement): void {
    if (this.popoverOrigin) {
      this.closePopover();
      return;
    }
    this.popoverOrigin = origin;
    this.renderOfficialPopover();
    this.officialPopoverEl.hidden = false;
    this.officialPopoverEl.dataset.open = 'true';
    for (const trigger of [this.songBadge, this.officialQuickBtn, origin]) trigger.setAttribute('aria-expanded', 'true');
    this.officialSearchEl.focus();
  }

  closePopover(restoreFocus = true): boolean {
    const origin = this.popoverOrigin;
    if (!origin) return false;
    this.popoverOrigin = null;
    this.officialPopoverEl.hidden = true;
    this.officialPopoverEl.dataset.open = 'false';
    for (const trigger of [this.songBadge, this.officialQuickBtn, origin]) trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) origin.focus();
    return true;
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
    if (state.mode === 'replay') {
      const first = this.modeSegmented.element.querySelector<HTMLButtonElement>('.seg-btn');
      if (first) first.tabIndex = 0;
    }
    this.replayBtn.setAttribute('aria-pressed', String(state.mode === 'replay'));
    for (const [id, btn] of this.drawerButtons) {
      btn.setAttribute('aria-controls', 'studio-sidebar');
      btn.setAttribute('aria-expanded', String(state.activeDrawerTab === id));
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

    this.songBadge.title = t(loc, 'officialQuickBtn');
    setButtonLabel(this.replayBtn, t(loc, 'modeReplay'));
    setButtonLabel(this.officialQuickBtn, t(loc, 'officialQuickBtn'), t(loc, 'officialQuickTitle'));
    setButtonLabel(this.officialPopoverFooterBtn, t(loc, 'officialQuickOpenDrawer'));
    setButtonLabel(
      this.localeBtn,
      t(loc, 'localeSwitchLabel'),
      t(loc, 'localeSwitchTitle'),
    );
    setButtonLabel(this.theaterBtn, t(loc, 'theaterBtn'), t(loc, 'theaterTitle'));
    this.shortcutsBtn.title = t(loc, 'shortcutHelp');
    this.shortcutsBtn.setAttribute('aria-label', this.shortcutsBtn.title);
    if (this.popoverOrigin) this.renderOfficialPopover();
  }

  private renderOfficialPopover(): void {
    const loc = this.locale;
    this.officialPopoverHeadEl.textContent = t(loc, 'officialQuickHeader');
    this.officialSearchEl.placeholder = t(loc, 'loadSearchPlaceholder');
    this.officialSearchEl.setAttribute('aria-label', this.officialSearchEl.placeholder);
    this.jackets.clear();
    this.officialPopoverListEl.replaceChildren();

    const query = this.officialSearchEl.value;
    const search = librarySearch(query);
    const matches = searchLibrary(this.officialCatalog, query);
    const songs = matches.slice(0, 36);
    const remaining = matches.length - songs.length;
    this.officialPopoverMoreEl.textContent = remaining > 0 ? t(loc, 'songPickerMore', { count: remaining }) : '';
    if (songs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'official-quick-status';
      empty.setAttribute('role', 'status');
      empty.textContent = t(loc, !this.catalogReady ? 'songPickerLoading'
        : this.officialCatalog.length > 0 ? 'loadNoResults' : 'songPickerEmpty');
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
      sub.className = 'official-quick-sub';
      const source = fromPack ? song.packName : '';
      sub.textContent = [song.artist, source].filter(Boolean).join(' · ');

      const pills = document.createElement('div');
      pills.className = 'official-diff-pills';
      song.difficulties.forEach((diff, idx) => {
        if (!search.matchesDifficulty(song, diff)) return;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'diff-pill-btn tabular';
        pill.dataset.diff = String(diff.id);
        pill.dataset.musicId = song.musicId;
        pill.dataset.diffId = String(diff.id);
        pill.dataset.chartId = libraryChartId(song, idx);
        pill.textContent = `${getDifficultyCode(diff.id)} ${formatChartLevel(song, diff)}`;
        pill.setAttribute('aria-label', `${song.title} · ${pill.textContent}`);
        pill.addEventListener('click', () => {
          this.closePopover();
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
    this.diffPillEl.hidden = !this.chartVisible;
    this.diffPillEl.dataset.diff = String(meta.difficulty);
    const lv = meta.levelDisplay
      ? ` ${meta.levelDisplay}`
      : Number.isFinite(meta.level) && meta.level > 0
        ? ` ${meta.level.toFixed(1)}`
        : '';
    this.diffPillEl.textContent = `${getDifficultyCode(meta.difficulty)}${lv}`;
    this.songTitleEl.textContent = this.chartVisible ? meta.title : 'MuniPlay';
    this.songSubEl.textContent = this.chartVisible ? meta.artist : '';
  }

  updateSnapshot(snap: SimulationSnapshot | null): void {
    const score = Math.max(0, Math.min(1_010_000, Math.round(snap?.score ?? 0)));
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.scoreMillions.data = score >= 1_000_000 ? '1,' : '';
      this.scoreThousands.data = score >= 1_000_000 ? GROUPS[Math.floor(score / 1000) % 1000]
        : score >= 1000 ? LEADING_GROUPS[Math.floor(score / 1000)] : '';
      this.scoreUnits.data = score >= 1000 ? PADDED[score % 1000] : DIGITS[score];
    }
    if (!snap) {
      this.lampEl.hidden = true;
      this.lastLampText = '';
      return;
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
        : 'NONE';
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
                : '';
    if (lampText !== this.lastLampText) {
      this.lastLampText = lampText;
      this.lampEl.hidden = !lampText;
      this.lampEl.textContent = lampText;
    }
    if (snap.lamp !== this.lastLampAttr) {
      this.lastLampAttr = snap.lamp;
      this.lampEl.dataset.lamp = snap.lamp;
    }
    if (this.lastPace !== paceCode) {
      this.lastPace = paceCode;
      this.lampEl.dataset.pace = paceCode;
    }

    const pct = Math.max(0, Math.min(100, Math.round(snap.gauge * 100)));
    if (pct !== this.lastGaugePct) {
      this.lastGaugePct = pct;
      this.gaugePctEl.textContent = PERCENT[pct];
      this.gaugeFillEl.style.width = PERCENT[pct];
    }
    if (snap.cleared !== this.lastCleared) {
      this.lastCleared = snap.cleared;
      this.gaugeFillEl.dataset.cleared = snap.cleared ? 'true' : 'false';
    }
  }
}
