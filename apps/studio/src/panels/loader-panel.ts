import {
  type ChartData,
  type ChartFormat,
  type FumenSlot,
  type MusicMetadata,
  parseMusicXml,
} from '@muniplay/core';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { DEMO_CATALOG, type DemoEntry } from '../demos/index.js';
import { type StudioLocale, t } from '../i18n/index.js';
import { formatChartLevel } from '../official-charts.js';
import { isSongPackFile, type SongPackControls } from '../song-pack/controls.js';
import { LibraryJackets, searchLibrary } from '../song-pack/gallery.js';
import { isPackSong, libraryChartId } from '../song-pack/indexer.js';
import type { ActiveChartMetadata, StudioState } from '../store.js';
import {
  createButton,
  createSection,
  formatTimeMs,
  getDifficultyCode,
  setButtonLabel,
} from '../ui/primitives.js';

export interface LoadedLocalBundle {
  musicXml?: MusicMetadata;
  chartFiles: Map<string, { name: string; text: string }>;
  audioFile?: File;
}

export interface LoaderPanelCallbacks {
  onReadLocalCharts?: () => { isCurrent(): boolean; finish(): void };
  onLoadOfficialChart: (
    song: OfficialChartMeta,
    difficultyIndex: number,
    attachedBgm?: File | null,
  ) => Promise<void>;
  onAttachOfficialBgm: (song: OfficialChartMeta, audioFile: File) => Promise<void>;
  onLoadDemo: (demo: DemoEntry, format: ChartFormat) => Promise<void>;
  onLoadLocalChart: (
    text: string,
    filename: string,
    metaOverride?: Partial<ActiveChartMetadata>,
    audioFile?: File | null,
  ) => Promise<void>;
  onLoadLocalAudio: (audioFile: File) => Promise<void>;
  onImportSongPacks: (files: File[]) => Promise<void>;
}

const CHART_EXT_RE = /\.(c2s|sus|ugc)$/i;
const AUDIO_EXT_RE = /\.(mp3|ogg|wav|flac|m4a|opus|aac)$/i;

interface FsEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?: (success: (f: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: FsEntryLike[]) => void, error?: (err: unknown) => void) => void;
  };
}

function normalizeBasename(path: string): string {
  const parts = path.split(/[\\/]/);
  return (parts[parts.length - 1] ?? path).toLowerCase();
}

async function readAllDirectoryEntries(dirEntry: FsEntryLike): Promise<FsEntryLike[]> {
  if (!dirEntry.createReader) return [];
  const reader = dirEntry.createReader();
  const all: FsEntryLike[] = [];
  for (;;) {
    const batch = await new Promise<FsEntryLike[]>((resolve) => {
      try {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      } catch {
        resolve([]);
      }
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function collectEntryFiles(entry: FsEntryLike, out: File[], depth = 0): Promise<void> {
  if (depth > 8) return;
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((resolve) => {
      try {
        entry.file!(
          (file) => resolve(file),
          () => resolve(null),
        );
      } catch {
        resolve(null);
      }
    });
    if (f) out.push(f);
  } else if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    for (let i = 0; i < children.length; i++) {
      await collectEntryFiles(children[i], out, depth + 1);
    }
  }
}

/**
 * Recursively extracts all dropped files — including full song folders — using
 * `DataTransferItem.webkitGetAsEntry()` with graceful fallback to `dataTransfer.files`.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer | null): Promise<File[]> {
  if (!dataTransfer) return [];
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const entries: FsEntryLike[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & { webkitGetAsEntry?: () => FsEntryLike | null };
      if (typeof item.webkitGetAsEntry === 'function') {
        const entry = item.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
    }
    if (entries.length > 0) {
      const out: File[] = [];
      for (let i = 0; i < entries.length; i++) {
        await collectEntryFiles(entries[i], out, 0);
      }
      if (out.length > 0) return out;
    }
  }
  return dataTransfer.files ? Array.from(dataTransfer.files) : [];
}

export class LoaderPanel {
  readonly element: HTMLDivElement;

  private locale: StudioLocale;
  private activeChartMeta: ActiveChartMetadata;
  private officialCatalog: OfficialChartMeta[] = [];
  private officialCatalogLoaded = false;
  private readonly attachedOfficialBgm = new Map<string, File>();
  private pendingBgmSong: OfficialChartMeta | null = null;
  private lastTelemetryChart: ChartData | null = null;

  // Section headings
  private readonly officialSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly officialListEl: HTMLDivElement;
  private readonly officialSearchEl: HTMLInputElement;
  private readonly officialPagerEl: HTMLDivElement;
  private officialQuery = '';
  private officialPage = 0;
  private readonly packView: ReturnType<SongPackControls['createView']>;
  private readonly jackets: LibraryJackets;
  private readonly officialBgmInput: HTMLInputElement;

  private readonly demosSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly demoCards = new Map<string, HTMLDivElement>();
  private readonly demoLoadButtons: HTMLButtonElement[] = [];
  private readonly prismFormatButtons = new Map<ChartFormat, HTMLButtonElement>();

  private readonly localSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly dropzoneEl: HTMLDivElement;
  private readonly dzTextEl: HTMLDivElement;
  private readonly pickFilesBtn: HTMLButtonElement;
  private readonly pickFolderBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;
  private readonly dirInput: HTMLInputElement;

  private readonly fumenSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly fumenSection: HTMLElement;
  private readonly fumenListEl: HTMLDivElement;
  private readonly fumenTitleEl: HTMLSpanElement;

  private readonly statsSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly statsGridEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;

  private activeBundle: LoadedLocalBundle | null = null;
  private activeFumenFile = '';
  private lastLoadedAudioFile: File | null = null;

  constructor(
    initialState: StudioState,
    private readonly callbacks: LoaderPanelCallbacks,
    songPacks: SongPackControls,
  ) {
    this.locale = initialState.locale;
    this.activeChartMeta = initialState.activeChart;

    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'charts';
    this.element.setAttribute('role', 'tabpanel');

    // =========================================================================
    // 1. Official CHUNITHM MATE Showcase Gallery (Top of Charts Drawer!)
    // =========================================================================
    const officialSec = createSection(
      t(this.locale, 'chartsSecOfficialTitle'),
      t(this.locale, 'chartsSecOfficialTag'),
    );
    this.officialSecHead = officialSec;
    this.packView = songPacks.createView(this.locale, true);
    this.jackets = new LibraryJackets(songPacks.library);
    officialSec.section.appendChild(this.packView.element);

    this.officialSearchEl = document.createElement('input');
    this.officialSearchEl.type = 'search';
    this.officialSearchEl.className = 'select-field';
    this.officialSearchEl.dataset.testid = 'official-search';
    this.officialSearchEl.placeholder = t(this.locale, 'loadSearchPlaceholder');
    this.officialSearchEl.style.width = '100%';
    this.officialSearchEl.setAttribute('aria-label', this.officialSearchEl.placeholder);
    this.officialSearchEl.style.marginBottom = '8px';
    this.officialSearchEl.addEventListener('input', () => {
      this.setLibraryQuery(this.officialSearchEl.value);
    });

    this.officialPagerEl = document.createElement('div');
    this.officialPagerEl.style.display = 'flex';
    this.officialPagerEl.style.justifyContent = 'center';
    this.officialPagerEl.style.marginTop = '8px';
    this.officialPagerEl.style.alignItems = 'center';
    this.officialPagerEl.style.gap = '8px';

    this.officialListEl = document.createElement('div');
    this.officialListEl.className = 'official-gallery';
    this.officialListEl.dataset.testid = 'official-charts-gallery';

    this.officialBgmInput = document.createElement('input');
    this.officialBgmInput.type = 'file';
    this.officialBgmInput.accept = '.mp3,.ogg,.wav,.flac,.m4a,.opus,.aac';
    this.officialBgmInput.style.display = 'none';
    this.officialBgmInput.addEventListener('change', () => {
      const f = this.officialBgmInput.files?.[0];
      const song = this.pendingBgmSong;
      this.officialBgmInput.value = '';
      this.pendingBgmSong = null;
      if (f && song) {
        void this.callbacks.onAttachOfficialBgm(song, f).then(() => {
          this.attachedOfficialBgm.set(song.musicId, f);
          this.renderOfficialGallery();
        }).catch(() => undefined);
      }
    });

    officialSec.section.appendChild(this.officialSearchEl);
    officialSec.section.appendChild(this.officialListEl);
    officialSec.section.appendChild(this.officialPagerEl);
    officialSec.section.appendChild(this.officialBgmInput);
    this.element.appendChild(officialSec.section);
    this.renderOfficialGallery();

    // =========================================================================
    // 2. Bundled Clean-Room Showcase Demos (3 Built-In)
    // =========================================================================
    const demosSec = createSection(
      t(this.locale, 'chartsSecDemosTitle'),
      t(this.locale, 'chartsSecDemosTag'),
    );
    this.demosSecHead = demosSec;

    for (const demo of DEMO_CATALOG) {
      const card = document.createElement('div');
      card.className = 'demo-card';
      card.dataset.demoId = demo.id;
      card.dataset.testid = `demo-card-${demo.id}`;

      const top = document.createElement('div');
      top.className = 'demo-card-top';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'demo-title';
      title.textContent = demo.title;
      const sub = document.createElement('div');
      sub.className = 'demo-sub';
      sub.textContent = demo.subtitle;
      info.appendChild(title);
      info.appendChild(sub);

      const pill = document.createElement('span');
      pill.className = 'diff-pill tabular';
      pill.dataset.diff = String(demo.difficulty);
      pill.textContent = `${getDifficultyCode(demo.difficulty)} ${demo.level.toFixed(1)}`;

      top.appendChild(info);
      top.appendChild(pill);

      const tags = document.createElement('div');
      tags.className = 'demo-tags';
      for (const tg of demo.tags) {
        const chip = document.createElement('span');
        chip.className = 'tag-chip';
        chip.textContent = tg;
        tags.appendChild(chip);
      }

      const actions = document.createElement('div');
      actions.className = 'demo-actions';

      const metaLbl = document.createElement('span');
      metaLbl.className = 'section-tag';
      metaLbl.textContent = `BPM ${demo.bpmDisplay}`;
      actions.appendChild(metaLbl);

      const btnWrap = document.createElement('div');
      btnWrap.style.display = 'flex';
      btnWrap.style.gap = '4px';

      if (demo.id === 'prism-calibration') {
        const formats: ChartFormat[] = ['c2s', 'sus', 'ugc'];
        for (const fmt of formats) {
          const btn = createButton({
            label: `.${fmt.toUpperCase()}`,
            variant: 'ghost',
            testId: `load-demo-prism-${fmt}`,
            onClick: () => {
              void this.callbacks.onLoadDemo(demo, fmt);
            },
          });
          this.prismFormatButtons.set(fmt, btn);
          btnWrap.appendChild(btn);
        }
      } else {
        const loadBtn = createButton({
          label: t(this.locale, 'chartsLoadDemoBtn'),
          variant: 'primary',
          testId: `load-demo-${demo.id}`,
          onClick: () => {
            void this.callbacks.onLoadDemo(demo, demo.defaultFormat);
          },
        });
        this.demoLoadButtons.push(loadBtn);
        btnWrap.appendChild(loadBtn);
      }

      actions.appendChild(btnWrap);

      card.appendChild(top);
      card.appendChild(tags);
      card.appendChild(actions);

      this.demoCards.set(demo.id, card);
      demosSec.section.appendChild(card);
    }

    this.element.appendChild(demosSec.section);

    // =========================================================================
    // 3. Local Chart / Music.xml / Audio Loader
    // =========================================================================
    const localSec = createSection(
      t(this.locale, 'chartsSecLocalTitle'),
      t(this.locale, 'chartsSecLocalTag'),
    );
    this.localSecHead = localSec;

    this.dropzoneEl = document.createElement('div');
    this.dropzoneEl.className = 'dropzone';
    this.dropzoneEl.dataset.testid = 'chart-dropzone';

    this.dzTextEl = document.createElement('div');
    this.dzTextEl.className = 'ctrl-desc';
    this.dzTextEl.textContent = t(this.locale, 'chartsDropzoneDesc');

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.accept = '.zip,.c2s,.sus,.ugc,.xml,.mp3,.ogg,.wav,.flac,.m4a,.opus,.aac';
    this.fileInput.style.display = 'none';
    this.fileInput.addEventListener('change', () => {
      if (this.fileInput.files && this.fileInput.files.length > 0) {
        void this.handleFiles(Array.from(this.fileInput.files));
        this.fileInput.value = '';
      }
    });

    this.dirInput = document.createElement('input');
    this.dirInput.type = 'file';
    this.dirInput.multiple = true;
    this.dirInput.setAttribute('webkitdirectory', '');
    this.dirInput.style.display = 'none';
    this.dirInput.addEventListener('change', () => {
      if (this.dirInput.files && this.dirInput.files.length > 0) {
        void this.handleFiles(Array.from(this.dirInput.files));
        this.dirInput.value = '';
      }
    });

    const dzBtns = document.createElement('div');
    dzBtns.className = 'dropzone-actions';
    this.pickFilesBtn = createButton({
      label: t(this.locale, 'chartsSelectFilesBtn'),
      variant: 'primary',
      testId: 'pick-files-btn',
      onClick: () => this.fileInput.click(),
    });
    this.pickFolderBtn = createButton({
      label: t(this.locale, 'chartsSelectFolderBtn'),
      variant: 'ghost',
      testId: 'pick-folder-btn',
      onClick: () => this.dirInput.click(),
    });
    dzBtns.appendChild(this.pickFilesBtn);
    dzBtns.appendChild(this.pickFolderBtn);

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'ctrl-desc mono';
    this.statusEl.textContent = '';

    this.dropzoneEl.appendChild(this.dzTextEl);
    this.dropzoneEl.appendChild(dzBtns);
    this.dropzoneEl.appendChild(this.statusEl);
    this.dropzoneEl.appendChild(this.fileInput);
    this.dropzoneEl.appendChild(this.dirInput);

    this.dropzoneEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      this.dropzoneEl.dataset.dragover = 'true';
    });
    this.dropzoneEl.addEventListener('dragleave', () => {
      this.dropzoneEl.dataset.dragover = 'false';
    });
    this.dropzoneEl.addEventListener('drop', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.dropzoneEl.dataset.dragover = 'false';
      void extractDroppedFiles(ev.dataTransfer).then((files) => {
        if (files.length > 0) {
          void this.handleFiles(files);
        }
      });
    });

    localSec.section.appendChild(this.dropzoneEl);
    this.element.appendChild(localSec.section);

    // =========================================================================
    // 4. Music.xml Multi-Difficulty Selector (auto-populated when XML present)
    // =========================================================================
    const fumenSec = createSection(
      t(this.locale, 'chartsSecFumenTitle'),
      t(this.locale, 'chartsSecFumenTag'),
    );
    this.fumenSecHead = fumenSec;
    this.fumenSection = fumenSec.section;
    this.fumenSection.style.display = 'none';
    this.fumenTitleEl = document.createElement('span');
    this.fumenTitleEl.className = 'ctrl-desc';
    this.fumenListEl = document.createElement('div');
    this.fumenListEl.className = 'fumen-list';
    this.fumenSection.appendChild(this.fumenTitleEl);
    this.fumenSection.appendChild(this.fumenListEl);
    this.element.appendChild(this.fumenSection);

    // =========================================================================
    // 5. Active Chart Inspection Telemetry
    // =========================================================================
    const statsSec = createSection(
      t(this.locale, 'chartsSecStatsTitle'),
      t(this.locale, 'chartsSecStatsTag'),
    );
    this.statsSecHead = statsSec;
    this.statsGridEl = document.createElement('div');
    this.statsGridEl.className = 'stat-grid-3';
    statsSec.section.appendChild(this.statsGridEl);
    this.element.appendChild(statsSec.section);

    this.syncState(initialState);
  }

  getAttachedOfficialBgm(musicId: string): File | null {
    return this.attachedOfficialBgm.get(musicId) ?? null;
  }

  setLibraryQuery(query: string): void {
    this.officialSearchEl.value = query;
    this.officialQuery = query.trim().toLowerCase();
    this.officialPage = 0;
    this.renderOfficialGallery();
  }

  setOfficialCatalog(catalog: OfficialChartMeta[]): void {
    this.officialCatalog = catalog;
    this.officialCatalogLoaded = true;
    this.updateLibraryCount();
    this.renderOfficialGallery();
  }

  private updateLibraryCount(): void {
    const tag = this.officialSecHead.tagEl;
    if (!tag) return;
    const count = this.officialCatalog.length;
    const charts = this.officialCatalog.reduce((acc, song) => acc + song.difficulties.length, 0);
    tag.textContent = count === 0
      ? t(this.locale, 'chartsSecOfficialTag')
      : this.locale === 'zh-CN' ? `${count} 曲 · ${charts} 谱` : `${count} SONGS · ${charts} CHARTS`;
  }

  private renderOfficialGallery(): void {
    const loc = this.locale;
    this.jackets.clear();
    this.officialListEl.replaceChildren();
    this.officialPagerEl.replaceChildren();

    if (!this.officialCatalogLoaded) {
      const loading = document.createElement('div');
      loading.className = 'ctrl-desc';
      loading.textContent = t(loc, 'chartsOfficialLoading');
      this.officialListEl.appendChild(loading);
      return;
    }

    if (this.officialCatalog.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ctrl-desc';
      empty.textContent = t(loc, 'packsEmpty');
      this.officialListEl.appendChild(empty);
      return;
    }

    const filtered = searchLibrary(this.officialCatalog, this.officialQuery);
    const pageSize = 48;
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    this.officialPage = Math.min(this.officialPage, pages - 1);
    const start = this.officialPage * pageSize;
    const visible = filtered.slice(start, start + pageSize);

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ctrl-desc';
      empty.textContent = t(loc, 'loadNoResults');
      this.officialListEl.appendChild(empty);
      return;
    }

    for (const song of visible) {
      const fromPack = isPackSong(song);
      const isSongActive = this.activeChartMeta.musicId === song.musicId;
      const attachedBgm = this.attachedOfficialBgm.get(song.musicId) ?? null;
      const topDiff = song.difficulties[song.difficulties.length - 1];
      const activeDiff =
        isSongActive
          ? song.difficulties.find((_, i) => libraryChartId(song, i) === this.activeChartMeta.id) ?? topDiff
          : topDiff;

      const card = document.createElement('div');
      card.className = 'official-card';
      card.dataset.musicId = song.musicId;
      card.dataset.active = String(isSongActive);

      const header = document.createElement('div');
      header.className = 'official-card-head';

      const jacket = this.jackets.create(song, 'official-jacket');

      const info = document.createElement('div');
      info.className = 'official-info';

      const title = document.createElement('div');
      title.className = 'official-title';
      title.textContent = song.title;
      title.title = song.title;

      const artist = document.createElement('div');
      artist.className = 'official-artist';
      artist.textContent = song.artist;

      const badges = document.createElement('div');
      badges.className = 'official-badges';

      const stageBadge = document.createElement('span');
      stageBadge.className = 'tag-chip official-stage-chip';
      stageBadge.textContent = fromPack
        ? t(loc, 'packsSource', { name: song.packName })
        : song.stageName || `Stage ${song.stageId}`;

      const bpmChip = document.createElement('span');
      bpmChip.className = 'tag-chip';
      const bpmVal = activeDiff?.bpmDef ? Math.round(activeDiff.bpmDef) : '—';
      bpmChip.textContent = `BPM ${bpmVal}`;

      badges.appendChild(stageBadge);
      badges.appendChild(bpmChip);
      if (fromPack && !song.audioEntry && !attachedBgm) {
        const guide = document.createElement('span');
        guide.className = 'tag-chip';
        guide.textContent = t(loc, 'chartsOfficialGuideAudio');
        badges.appendChild(guide);
      }

      info.appendChild(title);
      info.appendChild(artist);
      info.appendChild(badges);

      header.appendChild(jacket);
      header.appendChild(info);

      // Note designer & Audio source row
      const metaRow = document.createElement('div');
      metaRow.className = 'official-meta-row';

      const creator = document.createElement('span');
      creator.className = 'official-creator mono';
      creator.textContent = activeDiff?.creator
        ? `${t(loc, 'chartsOfficialDesignerPrefix')}: ${activeDiff.creator}`
        : fromPack ? '' : `ID ${song.musicId}`;
      creator.title = creator.textContent;

      const hasBgm = Boolean(attachedBgm || song.bgmFile || (fromPack && song.audioEntry));
      const bgmBtn = createButton({
        label: hasBgm
          ? t(loc, 'chartsOfficialBgmReady')
          : t(loc, 'chartsOfficialAttachBgm'),
        variant: 'ghost',
        className: 'btn-attach-bgm',
        testId: `attach-bgm-${song.musicId}`,
        onClick: () => {
          this.pendingBgmSong = song;
          this.officialBgmInput.click();
        },
      });
      if (fromPack) bgmBtn.style.minHeight = '40px';
      if (hasBgm) {
        bgmBtn.dataset.active = 'true';
        bgmBtn.title = attachedBgm ? attachedBgm.name : (song.bgmFile ?? (fromPack ? song.audioEntry?.path ?? '' : ''));
      } else {
        bgmBtn.title = t(loc, 'chartsOfficialGuideAudio');
      }

      metaRow.appendChild(creator);
      metaRow.appendChild(bgmBtn);

      // Difficulty pills row (BAS / ADV / EXP / MAS / ULT)
      const pills = document.createElement('div');
      pills.className = 'official-diff-pills';
      song.difficulties.forEach((diff, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'diff-pill-btn tabular';
        pill.dataset.diff = String(diff.id);
        pill.dataset.testid = `load-official-${song.musicId}-${diff.id}`;
        const pillActive = isSongActive && libraryChartId(song, idx) === this.activeChartMeta.id;
        if (fromPack) {
          pill.dataset.testid = 'load-pack-chart';
          pill.style.minHeight = '40px';
          pill.style.minWidth = '40px';
        }
        pill.dataset.active = String(pillActive);
        pill.textContent = `${getDifficultyCode(diff.id)} ${formatChartLevel(song, diff)}`;
        pill.title = fromPack
          ? `${diff.type} · ${diff.file}`
          : `${diff.type} ${diff.constant.toFixed(1)} · ${diff.totalNotes} notes · ${diff.creator || ''}`;
        pill.addEventListener('click', () => {
          void this.callbacks.onLoadOfficialChart(
            song,
            idx,
            this.attachedOfficialBgm.get(song.musicId) ?? null,
          );
        });
        pills.appendChild(pill);
      });

      card.appendChild(header);
      card.appendChild(metaRow);
      card.appendChild(pills);
      this.officialListEl.appendChild(card);
    }

    if (pages > 1) {
      const pageButton = (step: number) => {
        const button = createButton({
          label: t(loc, step > 0 ? 'libraryNext' : 'libraryPrevious'),
          testId: step > 0 ? 'official-show-more' : 'official-show-previous',
          onClick: () => {
            this.officialPage += step;
            this.renderOfficialGallery();
            this.officialPagerEl.querySelector<HTMLButtonElement>(
              step > 0 ? '[data-testid="official-show-more"]:enabled' : '[data-testid="official-show-previous"]:enabled',
            )?.focus();
          },
        });
        button.style.minHeight = '40px';
        button.disabled = this.officialPage + step < 0 || this.officialPage + step >= pages;
        return button;
      };
      const pageLabel = document.createElement('span');
      pageLabel.className = 'ctrl-desc';
      pageLabel.textContent = t(loc, 'libraryPage', { page: this.officialPage + 1, pages });
      this.officialPagerEl.append(pageButton(-1), pageLabel, pageButton(1));
    }
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.officialSecHead.titleEl.textContent = t(loc, 'chartsSecOfficialTitle');
    this.packView.setLocale(loc);
    this.officialSearchEl.placeholder = t(loc, 'loadSearchPlaceholder');
    this.officialSearchEl.setAttribute('aria-label', this.officialSearchEl.placeholder);
    this.updateLibraryCount();
    this.demosSecHead.titleEl.textContent = t(loc, 'chartsSecDemosTitle');
    if (this.demosSecHead.tagEl) this.demosSecHead.tagEl.textContent = t(loc, 'chartsSecDemosTag');
    for (const btn of this.demoLoadButtons) {
      setButtonLabel(btn, t(loc, 'chartsLoadDemoBtn'));
    }

    this.localSecHead.titleEl.textContent = t(loc, 'chartsSecLocalTitle');
    if (this.localSecHead.tagEl) this.localSecHead.tagEl.textContent = t(loc, 'chartsSecLocalTag');
    this.dzTextEl.textContent = t(loc, 'chartsDropzoneDesc');
    setButtonLabel(this.pickFilesBtn, t(loc, 'chartsSelectFilesBtn'));
    setButtonLabel(this.pickFolderBtn, t(loc, 'chartsSelectFolderBtn'));

    this.fumenSecHead.titleEl.textContent = t(loc, 'chartsSecFumenTitle');
    if (this.fumenSecHead.tagEl) this.fumenSecHead.tagEl.textContent = t(loc, 'chartsSecFumenTag');

    this.statsSecHead.titleEl.textContent = t(loc, 'chartsSecStatsTitle');
    if (this.statsSecHead.tagEl) this.statsSecHead.tagEl.textContent = t(loc, 'chartsSecStatsTag');

    this.renderOfficialGallery();
    if (this.lastTelemetryChart) {
      this.updateChartTelemetry(this.lastTelemetryChart);
    }
  }

  async handleFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const request = files.some((file) => CHART_EXT_RE.test(file.name)) ? this.callbacks.onReadLocalCharts?.() : undefined;
    try {
      await this.handleFilesNow(files, request?.isCurrent);
    } finally {
      request?.finish();
    }
  }

  private async handleFilesNow(files: File[], isCurrent?: () => boolean): Promise<void> {
    const packs = files.filter(isSongPackFile);
    if (packs.length) {
      await this.callbacks.onImportSongPacks(packs);
      files = files.filter((file) => !isSongPackFile(file));
    }

    let xmlMeta: MusicMetadata | undefined;
    const chartFiles = new Map<string, { name: string; text: string }>();
    let audioFile: File | undefined;

    for (const file of files) {
      const name = file.name;
      const lower = normalizeBasename(name);
      if (lower === 'music.xml' || lower.endsWith('.xml')) {
        try {
          const xmlText = await file.text();
          if (xmlText.includes('<MusicData') || xmlText.includes('<fumens>')) {
            xmlMeta = parseMusicXml(xmlText);
          }
        } catch {
          // Ignore non-Music.xml files
        }
      } else if (CHART_EXT_RE.test(lower)) {
        const text = await file.text();
        chartFiles.set(lower, { name, text });
      } else if (AUDIO_EXT_RE.test(lower)) {
        audioFile = file;
      }
    }

    if (isCurrent && !isCurrent()) return;

    if (chartFiles.size === 0 && !xmlMeta && audioFile) {
      const chart = this.activeChartMeta;
      try {
        await this.callbacks.onLoadLocalAudio(audioFile);
      } catch {
        this.statusEl.textContent = t(this.locale, 'shellAudioError');
        return;
      }
      if (this.activeChartMeta === chart && !chart.isDemo && !chart.musicId && this.activeBundle) {
        this.activeBundle.audioFile = audioFile;
        this.lastLoadedAudioFile = audioFile;
      }
      this.statusEl.textContent = t(this.locale, 'chartsStatusBgm', { name: audioFile.name });
      return;
    }

    if (xmlMeta) {
      this.activeBundle = { musicXml: xmlMeta, chartFiles, audioFile };
      this.renderFumenSelector(xmlMeta, chartFiles);

      // Prefer Master -> Expert -> first available slot present in dropped files
      const preferredOrder = [3, 2, 4, 1, 0, 5];
      let chosenSlot: FumenSlot | undefined;
      for (const tid of preferredOrder) {
        const slot = xmlMeta.fumens.find(
          (f) => f.typeId === tid && chartFiles.has(normalizeBasename(f.file)),
        );
        if (slot) {
          chosenSlot = slot;
          break;
        }
      }
      if (!chosenSlot && xmlMeta.fumens.length > 0) {
        chosenSlot = xmlMeta.fumens.find((f) => chartFiles.has(normalizeBasename(f.file)));
      }

      if (chosenSlot) {
        await this.loadFumenSlot(chosenSlot);
        return;
      }
    }

    // Direct single/multi chart load
    const firstChart = chartFiles.values().next().value;
    if (firstChart) {
      if (!xmlMeta && chartFiles.size > 1) {
        this.activeBundle = { chartFiles, audioFile };
        this.renderMultiChartSelector(chartFiles);
        await this.loadLocalChartEntry(normalizeBasename(firstChart.name));
        return;
      }
      if (!xmlMeta) {
        this.activeBundle = { chartFiles, audioFile };
        this.fumenSection.style.display = 'none';
      } else {
        this.fumenSection.style.display = 'flex';
      }
      const audioArg = this.resolveAudioForLoad(audioFile);
      await this.callbacks.onLoadLocalChart(firstChart.text, firstChart.name, undefined, audioArg);
      this.statusEl.textContent = t(this.locale, 'chartsStatusLoaded', {
        name: `${firstChart.name}${audioFile ? ` + ${audioFile.name}` : ''}`,
      });
    } else if (xmlMeta) {
      this.statusEl.textContent = t(this.locale, 'chartsStatusXmlOnly', { title: xmlMeta.title });
    } else {
      this.statusEl.textContent = t(this.locale, 'chartsStatusNoneFound');
    }
  }

  private resolveAudioForLoad(audioFile: File | undefined): File | null | undefined {
    if (audioFile) {
      if (audioFile === this.lastLoadedAudioFile) {
        return undefined;
      }
      this.lastLoadedAudioFile = audioFile;
      return audioFile;
    }
    this.lastLoadedAudioFile = null;
    return null;
  }

  private renderMultiChartSelector(
    chartFiles: Map<string, { name: string; text: string }>,
  ): void {
    this.fumenSection.style.display = 'flex';
    this.fumenTitleEl.textContent = t(this.locale, 'chartsFolderCount', { count: chartFiles.size });
    this.fumenListEl.innerHTML = '';

    for (const [key, entry] of chartFiles) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fumen-row';
      btn.dataset.fumenFile = key;
      btn.dataset.active = String(this.activeFumenFile === key);

      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '8px';

      const name = document.createElement('span');
      name.className = 'ctrl-label';
      name.textContent = entry.name;
      left.appendChild(name);

      const ext = entry.name.split('.').pop()?.toUpperCase() ?? 'CHART';
      const right = document.createElement('span');
      right.className = 'section-tag';
      right.textContent = ext;

      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener('click', () => {
        void this.loadLocalChartEntry(key);
      });
      this.fumenListEl.appendChild(btn);
    }
  }

  private async loadLocalChartEntry(key: string): Promise<void> {
    if (!this.activeBundle) return;
    const entry = this.activeBundle.chartFiles.get(key);
    if (!entry) return;
    this.activeFumenFile = key;
    const audioArg = this.resolveAudioForLoad(this.activeBundle.audioFile);
    await this.callbacks.onLoadLocalChart(entry.text, entry.name, undefined, audioArg);
    const rows = this.fumenListEl.querySelectorAll<HTMLButtonElement>('.fumen-row');
    for (let i = 0; i < rows.length; i++) {
      rows[i].dataset.active = String(rows[i].dataset.fumenFile === this.activeFumenFile);
    }
    this.statusEl.textContent = t(this.locale, 'chartsStatusLoaded', {
      name: `${entry.name}${this.activeBundle.audioFile ? ` + ${this.activeBundle.audioFile.name}` : ''}`,
    });
  }

  private renderFumenSelector(
    meta: MusicMetadata,
    chartFiles: Map<string, { name: string; text: string }>,
  ): void {
    this.fumenSection.style.display = 'flex';
    this.fumenTitleEl.textContent = `${meta.title} — ${meta.artist}`;
    this.fumenListEl.innerHTML = '';

    for (const slot of meta.fumens) {
      const slotKey = normalizeBasename(slot.file);
      const hasFile = chartFiles.has(slotKey);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fumen-row';
      btn.disabled = !hasFile;
      btn.dataset.fumenFile = slotKey;
      btn.dataset.active = String(this.activeFumenFile === slotKey);

      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '8px';

      const pill = document.createElement('span');
      pill.className = 'diff-pill tabular';
      pill.dataset.diff = String(slot.typeId);
      pill.textContent = `${getDifficultyCode(slot.typeId)} ${slot.level.toFixed(1)}`;

      const name = document.createElement('span');
      name.className = 'ctrl-label';
      name.textContent = slot.notesDesigner || slot.file;

      left.appendChild(pill);
      left.appendChild(name);

      const right = document.createElement('span');
      right.className = 'section-tag';
      right.textContent = hasFile ? slot.file : t(this.locale, 'chartsFumenMissing');

      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener('click', () => {
        void this.loadFumenSlot(slot);
      });
      this.fumenListEl.appendChild(btn);
    }
  }

  private async loadFumenSlot(slot: FumenSlot): Promise<void> {
    if (!this.activeBundle?.musicXml) return;
    const slotKey = normalizeBasename(slot.file);
    const entry = this.activeBundle.chartFiles.get(slotKey);
    if (!entry) return;

    this.activeFumenFile = slotKey;
    const meta = this.activeBundle.musicXml;
    const audioArg = this.resolveAudioForLoad(this.activeBundle.audioFile);
    await this.callbacks.onLoadLocalChart(
      entry.text,
      entry.name,
      {
        title: meta.title || entry.name,
        artist: meta.artist || t(this.locale, 'localChartArtist'),
        designer: slot.notesDesigner,
        difficulty: slot.typeId,
        difficultyLabel: slot.typeName,
        level: slot.level,
        bpmDisplay: slot.defaultBpm > 0 ? String(slot.defaultBpm) : undefined,
        musicXml: meta,
      },
      audioArg,
    );

    const rows = this.fumenListEl.querySelectorAll<HTMLButtonElement>('.fumen-row');
    for (let i = 0; i < rows.length; i++) {
      rows[i].dataset.active = String(rows[i].dataset.fumenFile === this.activeFumenFile);
    }
    this.statusEl.textContent = t(this.locale, 'chartsStatusLoaded', {
      name: `${meta.title} [${getDifficultyCode(slot.typeId)} ${slot.level.toFixed(1)}]`,
    });
  }

  syncState(state: StudioState): void {
    const localeChanged = state.locale !== this.locale;
    const chartChanged = state.activeChart !== this.activeChartMeta;
    this.locale = state.locale;
    this.activeChartMeta = state.activeChart;

    if (localeChanged) {
      this.applyLocale();
    } else if (chartChanged && this.officialCatalogLoaded) {
      this.renderOfficialGallery();
    }

    for (const [id, card] of this.demoCards) {
      card.dataset.active = String(state.activeChart.isDemo && state.activeChart.demoId === id);
    }
    for (const [fmt, btn] of this.prismFormatButtons) {
      const isSelected =
        state.activeChart.isDemo &&
        state.activeChart.demoId === 'prism-calibration' &&
        state.activeChart.format === fmt;
      btn.dataset.active = String(isSelected);
    }
  }

  updateChartTelemetry(chart: ChartData | null): void {
    this.lastTelemetryChart = chart;
    if (!chart) {
      this.statsGridEl.innerHTML = '';
      return;
    }
    const loc = this.locale;
    const c = chart.judgeCounts;
    const items: ReadonlyArray<[string, string]> = [
      [t(loc, 'statJudges'), String(c.all)],
      [t(loc, 'statNotes'), String(chart.notes.length)],
      [t(loc, 'statDuration'), formatTimeMs(chart.finalMsec)],
      ['TAP / FLK', `${c.tap} / ${c.flk}`],
      ['HLD / SLD', `${c.hld} / ${c.sld}`],
      ['AIR / MNE', `${c.air} / ${c.mne}`],
      [t(loc, 'statBpmSegs'), String(chart.bpmTable.length)],
      [t(loc, 'statSoflan'), String(chart.soflanIntervals.length)],
      [t(loc, 'statDcmGates'), String(chart.dcmIntervals.length)],
    ];

    this.statsGridEl.innerHTML = items
      .map(
        ([k, v]) =>
          `<div class="stat-cell"><span class="stat-k">${k}</span><span class="stat-v">${v}</span></div>`,
      )
      .join('');
  }
}
