import { type ChartData, type ChartFormat, type SusAirDownDirMode } from '@muniplay/core';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { DEMO_CATALOG, demoSubtitle, type DemoEntry } from '../demos/index.js';
import { type StudioLocale, t } from '../i18n/index.js';
import { formatChartLevel } from '../official-charts.js';
import { isSongPackFile, type SongPackControls } from '../song-pack/controls.js';
import { LibraryJackets, librarySearch, searchLibrary } from '../song-pack/gallery.js';
import { isPackSong, libraryChartId } from '../song-pack/indexer.js';
import type { ActiveChartMetadata, StudioState } from '../store.js';
import { createButton, createSection, formatTimeMs, getDifficultyCode, setButtonLabel } from '../ui/primitives.js';
import {
  AUDIO_EXTENSIONS, CHART_EXT, continueLocalImport, extractDroppedFiles, localAudioChoices, localAudioKey, matchLocalChart,
  parseLocalChart, readLocalImport, stageLocalAudio,
  type ImportMessage, type LocalChartChoice, type LocalChartFile, type LocalImportFiles,
} from './local-chart-import.js';

export { extractDroppedFiles };

export interface LocalChartRead {
  readonly signal: AbortSignal;
  done: Promise<void>;
  isCurrent(): boolean;
  finish(): void;
}

export interface LoaderPanelCallbacks {
  onReadLocalCharts?: () => LocalChartRead;
  onLoadOfficialChart: (song: OfficialChartMeta, difficultyIndex: number) => Promise<unknown>;
  onLoadDemo: (demo: DemoEntry, format: ChartFormat) => Promise<unknown>;
  onLoadLocalChart: (entry: LocalChartFile, metadata: Partial<ActiveChartMetadata>, file: File | null, request?: LocalChartRead) =>
    Promise<{ audioRejected: boolean } | null>;
  onLoadLocalAudio: (file: File, target: ActiveChartMetadata) => Promise<boolean>;
  onImportSongPacks: (files: File[]) => Promise<void>;
}

type AudioSource = 'song' | 'guide' | 'silent' | 'demo' | File;

const PAGE_SIZE = 48;
const FUMEN_ORDER = [3, 2, 4, 1, 0, 5];

function fileInput(accept: string, onPick: (files: File[]) => void, multiple = false): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  input.accept = accept;
  input.hidden = true;
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length) onPick(files);
  });
  return input;
}

function detailsControl(className: string) {
  const details = document.createElement('details');
  details.className = className;
  const summary = document.createElement('summary');
  details.appendChild(summary);
  return { details, summary };
}

export class LoaderPanel {
  readonly element = document.createElement('div');
  private locale: StudioLocale;
  private activeChartMeta: ActiveChartMetadata;
  private airMode: SusAirDownDirMode;
  private playing = false;
  private officialCatalog: OfficialChartMeta[] = [];
  private officialCatalogLoaded = false;
  private readonly attachedOfficialBgm = new Map<string, File>();
  private readonly guideSongs = new Set<string>();
  private readonly jackets: LibraryJackets;

  private readonly officialSection = createSection('');
  private readonly officialList = document.createElement('div');
  private readonly libraryStatus = document.createElement('div');
  private readonly search = document.createElement('input');
  private readonly pager = document.createElement('div');
  private readonly packView: ReturnType<SongPackControls['createView']>;
  private page = 0;

  private readonly demoSection = detailsControl('panel-section panel-details');
  private readonly formatSection = detailsControl('demo-formats');
  private readonly demoCards = new Map<string, HTMLDivElement>();
  private readonly demoButtons: HTMLButtonElement[] = [];
  private readonly demoSubtitles: HTMLDivElement[] = [];
  private readonly prismButtons = new Map<ChartFormat, HTMLButtonElement>();

  private readonly audioControls = document.createElement('div');
  private readonly localDesc = document.createElement('div');
  private readonly audioTarget = document.createElement('span');
  private readonly sourceLabel = document.createElement('div');
  private readonly localStatus = document.createElement('div');
  private readonly cardAudioStatus = document.createElement('div');
  private readonly audioChoices = document.createElement('div');
  private readonly pickFilesButton: HTMLButtonElement;
  private readonly folderButton: HTMLButtonElement;
  private readonly audioButton: HTMLButtonElement;
  private readonly audioInput: HTMLInputElement;
  private pickAudio: { chart: ActiveChartMetadata; fromCard: boolean } | null = null;
  private cardAudioFeedback: { chart: ActiveChartMetadata; messages: ImportMessage[] } | null = null;
  private readonly fumenSection = createSection('');
  private readonly fumenList = document.createElement('div');
  private readonly statsSection = detailsControl('panel-section panel-details');
  private readonly statsGrid = document.createElement('div');
  private chart: ChartData | null = null;
  private audioSource: AudioSource = 'silent';

  private bundle: LocalImportFiles | null = null;
  private currentLocal: { entry: LocalChartFile; target: ActiveChartMetadata; choice: LocalChartChoice } | null = null;
  private readonly localAudio = new WeakMap<object, File>();
  private localQueue: Promise<void> = Promise.resolve();
  private messages: ImportMessage[] = [];
  private libraryMessage: ImportMessage | undefined;
  private chooseAudio: { files: File[]; target: ActiveChartMetadata } | null = null;

  constructor(initial: StudioState, private readonly callbacks: LoaderPanelCallbacks, songPacks: SongPackControls) {
    this.locale = initial.locale;
    this.activeChartMeta = initial.activeChart;
    this.airMode = initial.playOptions.susAirDownDirMode;
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'charts';
    this.element.setAttribute('role', 'tabpanel');

    this.officialList.className = 'official-gallery';
    this.officialList.dataset.testid = 'official-charts-gallery';
    this.libraryStatus.className = 'ctrl-desc library-status';
    this.libraryStatus.setAttribute('role', 'status');
    this.search.type = 'search';
    this.search.className = 'select-field library-search';
    this.search.dataset.testid = 'official-search';
    this.search.addEventListener('input', () => this.setLibrarySearch(this.search.value));
    this.pager.className = 'library-pager';
    this.packView = songPacks.createView(this.locale);
    this.jackets = new LibraryJackets(songPacks.library);
    this.officialSection.section.dataset.testid = 'chart-dropzone';
    this.localDesc.className = this.localStatus.className = this.sourceLabel.className = 'ctrl-desc';
    this.localStatus.dataset.testid = 'local-import-status';
    this.localStatus.setAttribute('role', 'status');
    this.cardAudioStatus.className = 'ctrl-desc';
    this.cardAudioStatus.setAttribute('role', 'status');
    this.audioTarget.className = 'ctrl-desc';
    this.audioTarget.id = 'local-audio-target';
    this.audioChoices.className = 'local-audio-choices';

    const files = fileInput('.zip,.c2s,.sus,.ugc,.xml,' + AUDIO_EXTENSIONS, (selected) => {
      void this.handleFiles(selected);
    }, true);
    const folder = fileInput('', (selected) => { void this.handleFiles(selected); }, true);
    folder.setAttribute('webkitdirectory', '');
    this.audioInput = fileInput(AUDIO_EXTENSIONS, ([file]) => {
      const pick = this.pickAudio;
      if (!pick) return;
      this.pickAudio = null;
      void this.enqueueLocal(() => this.attachLocalAudio(file, pick.chart, [], pick.fromCard));
    });

    this.pickFilesButton = createButton({
      label: '', variant: 'ghost', testId: 'pick-files-btn', onClick: () => files.click(),
    });
    this.folderButton = createButton({
      label: '', variant: 'ghost', testId: 'pick-folder-btn', onClick: () => folder.click(),
    });
    const actions = document.createElement('div');
    actions.className = 'library-import-actions';
    actions.append(this.pickFilesButton, this.folderButton);
    this.audioButton = createButton({
      label: '', variant: 'ghost', testId: 'replace-current-audio', onClick: () => this.openAudioPicker(),
    });
    this.audioButton.setAttribute('aria-describedby', this.audioTarget.id);
    this.audioControls.className = 'local-audio-controls';
    this.audioControls.append(this.audioTarget, this.audioButton, this.sourceLabel);
    this.fumenSection.section.hidden = true;
    this.fumenList.className = 'fumen-list';
    this.fumenSection.section.appendChild(this.fumenList);
    this.officialSection.titleEl.parentElement!.append(actions);
    this.officialSection.section.append(files, folder, this.audioInput, this.localDesc, this.search,
      this.packView.feedback, this.localStatus, this.audioChoices, this.audioControls, this.fumenSection.section,
      this.libraryStatus, this.officialList, this.pager, this.packView.management);
    this.statsGrid.className = 'stat-grid-3';
    this.statsSection.details.hidden = true;
    this.statsSection.details.appendChild(this.statsGrid);
    this.buildDemos();
    this.element.append(this.officialSection.section,
      this.statsSection.details, this.demoSection.details);
    this.applyLocale();
    this.syncState(initial);
  }

  getAttachedOfficialBgm(musicId: string): File | null {
    return this.attachedOfficialBgm.get(musicId) ?? null;
  }

  setOfficialCatalog(catalog: OfficialChartMeta[], loaded = true): void {
    this.officialCatalog = catalog;
    this.officialCatalogLoaded = loaded;
    this.renderGallery();
  }

  setLibrarySearch(query: string): void {
    this.search.value = query;
    this.libraryMessage = undefined;
    this.page = 0;
    this.renderGallery();
  }

  setPlaybackActive(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;
    this.syncLibraryAudioButtons();
  }

  setAudioSource(source: AudioSource, musicId?: string): void {
    this.audioSource = source;
    if (musicId) {
      if (source === 'guide') this.guideSongs.add(musicId);
      else this.guideSongs.delete(musicId);
    }
    this.renderAudioTarget();
    this.syncLibraryAudioButtons();
  }

  private openAudioPicker(fromCard = false): void {
    this.pickAudio = { chart: this.activeChartMeta, fromCard };
    this.audioInput.click();
  }

  private renderAudioTarget(): void {
    const chart = this.activeChartMeta;
    this.audioControls.hidden = !this.chart || Boolean(chart.musicId) ||
      (this.currentLocal?.target !== chart && !(this.audioSource instanceof File));
    setButtonLabel(this.audioButton, t(this.locale, this.audioSource === 'silent' ? 'chartsAddAudio' : 'chartsOfficialAttachBgm'));
    this.audioTarget.textContent = this.chart
      ? t(this.locale, 'chartsAudioTarget', { title: chart.title, diff: getDifficultyCode(chart.difficulty) })
      : t(this.locale, 'chartsAudioNeedsChart');
    this.sourceLabel.textContent = !this.chart ? '' : this.audioSource instanceof File
      ? t(this.locale, 'chartsAudioFile', { name: this.audioSource.name })
      : t(this.locale, this.audioSource === 'guide' ? 'packsGuide' : this.audioSource === 'silent'
        ? 'chartsAudioSilent' : this.audioSource === 'demo' ? 'chartsAudioDemo' : 'chartsAudioSong');
  }

  private syncLibraryAudioButtons(): void {
    for (const button of this.officialList.querySelectorAll<HTMLButtonElement>('.btn-attach-bgm')) {
      const id = button.dataset.musicId!;
      const active = this.activeChartMeta.musicId === id;
      const usesGuide = this.guideSongs.has(id);
      const missing = usesGuide || (!this.attachedOfficialBgm.has(id) && button.dataset.available !== 'true');
      button.hidden = !(active && this.playing);
      if (!button.hidden) {
        setButtonLabel(button, t(this.locale, missing ? 'chartsAddAudio' : 'chartsOfficialAttachBgm'));
      }
      const note = button.parentElement!.querySelector<HTMLElement>('.library-audio-note')!;
      note.textContent = missing ? t(this.locale, active && usesGuide ? 'chartsGuideAudio' : 'chartsNoAudio') : '';
    }
    this.renderCardAudioFeedback();
  }

  private renderCardAudioFeedback(): void {
    const feedback = this.cardAudioFeedback;
    if (!feedback || feedback.chart !== this.activeChartMeta) {
      this.cardAudioStatus.remove();
      return;
    }
    const card = this.officialList.querySelector<HTMLElement>('.official-card[data-active="true"]');
    if (card && card !== this.cardAudioStatus.parentElement) card.appendChild(this.cardAudioStatus);
    if (!card && !this.cardAudioStatus.isConnected) this.libraryStatus.after(this.cardAudioStatus);
    const copy = feedback.messages.map(message => t(this.locale, ...message)).join('\n');
    if (this.cardAudioStatus.textContent !== copy) this.cardAudioStatus.textContent = copy;
  }

  private syncLibrarySelection(): void {
    for (const card of this.officialList.querySelectorAll<HTMLElement>('.official-card')) {
      const active = this.activeChartMeta.musicId === card.dataset.musicId;
      card.dataset.active = String(active);
      for (const pill of card.querySelectorAll<HTMLButtonElement>('.diff-pill-btn')) {
        const selected = active && pill.dataset.chartId === this.activeChartMeta.id;
        pill.dataset.active = String(selected);
        pill.setAttribute('aria-pressed', String(selected));
      }
    }
    this.syncLibraryAudioButtons();
  }

  private renderLibraryMessage(): void {
    this.libraryStatus.textContent = this.libraryMessage ? t(this.locale, ...this.libraryMessage) : '';
  }

  private renderGallery(): void {
    this.jackets.clear();
    this.officialList.replaceChildren();
    this.pager.replaceChildren();
    const loc = this.locale;
    this.search.disabled = !this.officialCatalog.length;
    if (!this.officialCatalog.length) {
      this.libraryStatus.textContent = t(loc, this.officialCatalogLoaded ? 'packsEmpty' : 'songPickerLoading');
      this.renderCardAudioFeedback();
      return;
    }

    const filtered = searchLibrary(this.officialCatalog, this.search.value);
    const search = librarySearch(this.search.value);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    this.page = Math.min(this.page, pages - 1);
    this.renderLibraryMessage();

    if (!filtered.length) {
      this.libraryStatus.textContent = t(loc, 'loadNoResults');
      this.renderCardAudioFeedback();
      this.pager.appendChild(createButton({
        label: t(loc, 'libraryClearSearch'), variant: 'ghost',
        onClick: () => { this.setLibrarySearch(''); this.search.focus(); },
      }));
      return;
    }

    const visible = filtered.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
    for (const song of visible) {
      const pack = isPackSong(song) ? song : null;
      const active = this.activeChartMeta.musicId === song.musicId;
      const card = document.createElement('div');
      card.className = 'official-card';
      card.dataset.musicId = song.musicId;
      card.dataset.active = String(active);
      const header = document.createElement('div');
      header.className = 'official-card-head';
      const info = document.createElement('div');
      info.className = 'official-info';
      const title = document.createElement('div');
      title.className = 'official-title';
      title.textContent = title.title = song.title;
      const artist = document.createElement('div');
      artist.className = 'official-artist';
      artist.textContent = artist.title = song.artist;
      info.append(title, artist);
      if (pack) {
        const source = document.createElement('div');
        source.className = 'official-artist';
        source.textContent = source.title = t(loc, 'packsSource', { name: pack.packName });
        info.appendChild(source);
      }
      header.append(this.jackets.create(song, 'official-jacket'), info);

      const pills = document.createElement('div');
      pills.className = 'official-diff-pills';
      song.difficulties.forEach((diff, index) => {
        if (!search.matchesDifficulty(song, diff)) return;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'diff-pill-btn tabular';
        pill.dataset.diff = String(diff.id);
        pill.dataset.testid = pack ? 'load-pack-chart' : `load-official-${song.musicId}-${diff.id}`;
        pill.dataset.chartId = libraryChartId(song, index);
        pill.textContent = `${getDifficultyCode(diff.id)} ${formatChartLevel(song, diff)}`;
        pill.addEventListener('click', async () => {
          const pending: ImportMessage = ['shellLoadingSong', { title: song.title }];
          this.libraryMessage = pending;
          this.renderLibraryMessage();
          try {
            await this.callbacks.onLoadOfficialChart(song, index);
            if (this.libraryMessage === pending) {
              this.libraryMessage = undefined;
              this.renderLibraryMessage();
            }
          } catch {
            if (this.libraryMessage !== pending) return;
            this.libraryMessage = ['chartsLibraryLoadFailed', { title: song.title }];
            this.renderLibraryMessage();
          }
        });
        pills.appendChild(pill);
      });
      const audio = createButton({
        label: t(loc, 'chartsOfficialAttachBgm'), variant: 'ghost', className: 'btn-attach-bgm',
        testId: `attach-bgm-${song.musicId}`, onClick: () => this.openAudioPicker(true),
      });
      audio.dataset.musicId = song.musicId;
      audio.dataset.available = String(Boolean(song.bgmFile || pack?.audioEntry));
      const audioNote = document.createElement('span');
      audioNote.className = 'ctrl-desc library-audio-note';
      info.appendChild(audioNote);
      card.append(header, pills, audio);
      this.officialList.appendChild(card);
    }

    this.syncLibrarySelection();
    if (pages <= 1) return;
    const label = document.createElement('span');
    label.className = 'ctrl-desc';
    label.textContent = t(loc, 'libraryPage', { page: this.page + 1, pages });
    this.pager.append(
      this.pageButton(0, 'libraryFirst', 'official-show-first', '«'),
      this.pageButton(this.page - 1, 'libraryPrevious', 'official-show-previous', '‹'),
      label,
      this.pageButton(this.page + 1, 'libraryNext', 'official-show-more', '›', pages),
      this.pageButton(pages - 1, 'libraryLast', 'official-show-last', '»', pages),
    );
  }

  private pageButton(next: number, key: 'libraryFirst' | 'libraryPrevious' | 'libraryNext' | 'libraryLast',
    testId: string, glyph: string, pages = Infinity): HTMLButtonElement {
    const label = t(this.locale, key);
    const button = createButton({
      label: glyph, variant: 'ghost', testId, onClick: () => {
        this.page = next;
        this.renderGallery();
        this.libraryStatus.textContent = this.pager.querySelector('span.ctrl-desc')?.textContent ?? '';
        const first = this.officialList.querySelector<HTMLButtonElement>('.diff-pill-btn');
        first?.focus({ preventScroll: true });
        this.officialList.scrollIntoView?.({ block: 'start' });
      },
    });
    button.title = label;
    button.setAttribute('aria-label', label);
    button.disabled = next === this.page || next < 0 || next >= pages;
    return button;
  }

  private buildDemos(): void {
    this.demoSection.summary.dataset.testid = 'show-demo-charts';
    this.formatSection.summary.dataset.testid = 'show-demo-formats';
    for (const demo of DEMO_CATALOG) {
      const card = document.createElement('div');
      card.className = 'demo-card';
      card.dataset.testid = `demo-card-${demo.id}`;
      const top = document.createElement('div');
      top.className = 'demo-card-top';
      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'demo-title';
      title.textContent = demo.title;
      const subtitle = document.createElement('div');
      subtitle.className = 'demo-sub';
      this.demoSubtitles.push(subtitle);
      info.append(title, subtitle);
      const pill = document.createElement('span');
      pill.className = 'diff-pill tabular';
      pill.dataset.diff = String(demo.difficulty);
      pill.textContent = `${getDifficultyCode(demo.difficulty)} ${demo.level.toFixed(1)}`;
      top.append(info, pill);
      const actions = document.createElement('div');
      actions.className = 'demo-actions';
      const bpm = document.createElement('span');
      bpm.className = 'ctrl-desc';
      bpm.textContent = `BPM ${demo.bpmDisplay}`;
      const load = (format: ChartFormat) => {
        void this.callbacks.onLoadDemo(demo, format).catch(() => {
          this.messages = [['chartsLibraryLoadFailed', { title: demo.title }]];
          this.renderImportMessages();
        });
      };
      const play = createButton({
        label: '', variant: 'primary', testId: `load-demo-${demo.id}`, onClick: () => load(demo.defaultFormat),
      });
      this.demoButtons.push(play);
      actions.append(bpm, play);
      card.append(top, actions);
      if (demo.id === 'prism-calibration') {
        const formats = document.createElement('div');
        formats.className = 'demo-format-actions';
        for (const format of ['c2s', 'sus', 'ugc'] as const) {
          const button = createButton({
            label: format.toUpperCase(), variant: 'ghost', testId: `load-demo-prism-${format}`, onClick: () => load(format),
          });
          this.prismButtons.set(format, button);
          formats.appendChild(button);
        }
        this.formatSection.details.appendChild(formats);
        card.appendChild(this.formatSection.details);
      }
      this.demoCards.set(demo.id, card);
      this.demoSection.details.appendChild(card);
    }
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.officialSection.titleEl.textContent = t(loc, 'tabCharts');
    this.packView.setLocale(loc);
    this.search.placeholder = t(loc, 'loadSearchPlaceholder');
    this.search.setAttribute('aria-label', this.search.placeholder);
    this.demoSection.summary.textContent = t(loc, 'chartsSecDemosTitle');
    this.formatSection.summary.textContent = t(loc, 'chartsDemoFormats');
    this.demoSubtitles.forEach((el, index) => { el.textContent = demoSubtitle(DEMO_CATALOG[index], loc); });
    for (const button of this.demoButtons) setButtonLabel(button, t(loc, 'chartsLoadDemoBtn'));
    this.localDesc.textContent = t(loc, 'chartsDropzoneDesc');
    setButtonLabel(this.pickFilesButton, t(loc, 'chartsSelectFilesBtn'));
    setButtonLabel(this.folderButton, t(loc, 'chartsSelectFolderBtn'));
    this.fumenSection.titleEl.textContent = t(loc, 'chartsSecFumenTitle');
    this.statsSection.summary.textContent = t(loc, 'chartsSecStatsTitle');
    this.renderAudioTarget();
    this.renderGallery();
    this.renderImportMessages();
    this.renderLocalChoices();
    this.updateChartTelemetry(this.chart);
  }

  handleFiles(files: File[], target = this.activeChartMeta, request?: LocalChartRead): Promise<void> {
    if (!files.length) {
      request?.finish();
      return Promise.resolve();
    }
    if (!request && files.some((file) => CHART_EXT.test(file.name) || /\.xml$/i.test(file.name))) {
      request = this.callbacks.onReadLocalCharts?.();
    }
    return this.enqueueLocal(async () => {
      try {
        await this.importFiles(files, target, request);
      } finally {
        request?.finish();
      }
    });
  }

  private enqueueLocal(work: () => Promise<void>): Promise<void> {
    this.localQueue = this.localQueue.then(work).catch(() => {
      this.messages = [['chartsImportFailed']];
      this.renderImportMessages();
    });
    return this.localQueue;
  }

  private async importFiles(files: File[], target: ActiveChartMetadata, request?: LocalChartRead): Promise<void> {
    const packs = files.filter(isSongPackFile);
    const local = files.filter((file) => !isSongPackFile(file));
    this.messages = local.length ? [['chartsFilesReading']] : [];
    this.chooseAudio = null;
    this.renderImportMessages();
    if (packs.length) await this.callbacks.onImportSongPacks(packs);
    if (!local.length || (request && !request.isCurrent())) {
      this.messages = [];
      this.renderImportMessages();
      return;
    }
    const reading = readLocalImport(local, this.airMode);
    const incoming = request ? await Promise.race([reading, request.done]) : await reading;
    if (!incoming || (request && !request.isCurrent())) {
      this.messages = [];
      this.renderImportMessages();
      return;
    }
    this.messages = [...incoming.issues];
    if (!incoming.charts.size && !incoming.metadata.size) {
      const audios = Array.from(incoming.audio.values());
      const pending = this.pendingMetadata();
      if (audios.length && pending && this.bundle) {
        stageLocalAudio(this.bundle, pending, audios);
        this.messages.push(['chartsAudioWaiting', { title: pending.music.title || '—' }]);
        this.reportMissingCharts();
      } else if (audios.length && !this.chart) {
        this.messages.push(['chartsAudioNeedsChart']);
      } else if (audios.length > 1) {
        this.chooseAudio = { files: audios, target };
        this.messages.push(['chartsAudioChoose', { title: target.title }]);
      } else if (audios.length === 1) {
        await this.attachLocalAudio(audios[0], target, this.messages);
        return;
      }
      this.renderImportMessages();
      return;
    }

    this.bundle = continueLocalImport(this.bundle, incoming);
    const choices = this.renderLocalChoices();
    this.reportMissingCharts();
    const matched = choices.filter((choice) => choice.slot);
    const preferred = matched.find((choice) => this.currentLocal?.entry === choice.entry) ??
      FUMEN_ORDER.map((difficulty) => matched.find((choice) => choice.slot?.typeId === difficulty)).find(Boolean);
    const choice = preferred ?? matched[0] ?? choices[0];
    if (choice) await this.loadLocalChoice(choice, this.messages, request);
    else this.renderImportMessages();
  }

  private pendingMetadata() {
    const bundle = this.bundle;
    if (!bundle || bundle.charts.size || bundle.metadata.size !== 1) return undefined;
    return bundle.metadata.values().next().value;
  }

  private reportMissingCharts(): void {
    const bundle = this.bundle;
    if (!bundle) return;
    for (const xml of bundle.metadata.values()) {
      for (const slot of xml.music.fumens) {
        if (slot.file && !matchLocalChart(bundle, xml, slot)) {
          this.messages.push(['chartsFumenMissing', { name: slot.file }]);
        }
      }
    }
  }

  private renderLocalChoices(): LocalChartChoice[] {
    this.fumenList.replaceChildren();
    const bundle = this.bundle;
    const choices: LocalChartChoice[] = [];
    if (bundle) {
      for (const xml of bundle.metadata.values()) {
        for (const slot of xml.music.fumens) {
          const entry = matchLocalChart(bundle, xml, slot);
          if (entry) choices.push({ entry, metadata: xml, slot });
        }
      }
      for (const entry of bundle.charts.values()) {
        if (!choices.some((choice) => choice.entry === entry)) choices.push({ entry });
      }
    }
    this.fumenSection.section.hidden = choices.length < 2;
    if (choices.length < 2) return choices;
    for (const choice of choices) {
      const { entry, metadata, slot } = choice;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fumen-row';
      button.dataset.fumenFile = entry.path;
      const active = this.activeChartMeta === this.currentLocal?.target &&
        this.currentLocal.entry === entry && this.currentLocal.choice.slot === slot;
      button.dataset.active = String(active);
      const label = document.createElement('span');
      label.className = 'ctrl-label';
      label.textContent = metadata?.music.title || entry.name;
      button.appendChild(label);
      if (slot) {
        const pill = document.createElement('span');
        pill.className = 'diff-pill tabular';
        pill.dataset.diff = String(slot.typeId);
        pill.textContent = `${getDifficultyCode(slot.typeId)} ${slot.level.toFixed(1)}`;
        button.appendChild(pill);
      }
      button.addEventListener('click', () => {
        const request = this.callbacks.onReadLocalCharts?.();
        void this.enqueueLocal(async () => {
          try {
            if (this.bundle !== bundle || (request && !request.isCurrent())) return;
            this.messages = [];
            this.reportMissingCharts();
            await this.loadLocalChoice(choice, this.messages, request);
          } finally {
            request?.finish();
          }
        });
      });
      this.fumenList.appendChild(button);
    }
    return choices;
  }

  private async loadLocalChoice(choice: LocalChartChoice, messages: ImportMessage[], request?: LocalChartRead): Promise<void> {
    const { entry, metadata, slot } = choice;
    const bundle = this.bundle!;
    const music = metadata?.music;
    const title = music?.title || entry.parsed.header.title || entry.name.split('/').pop()!.replace(/\.[^.]+$/, '');
    this.chooseAudio = null;
    try {
      if (entry.airMode !== this.airMode && entry.parsed.header.format === 'sus') {
        entry.parsed = parseLocalChart(entry.text, entry.name, this.airMode);
        entry.airMode = this.airMode;
      }
      const audioKey = localAudioKey(choice);
      const candidates = localAudioChoices(bundle, choice);
      const file = this.localAudio.get(audioKey) ?? this.localAudio.get(entry) ??
        (candidates.length === 1 ? candidates[0] : null);
      const result = await this.callbacks.onLoadLocalChart(entry, slot ? {
        title,
        artist: music?.artist || t(this.locale, 'localChartArtist'),
        designer: slot.notesDesigner,
        difficulty: slot.typeId,
        difficultyLabel: slot.typeName,
        level: slot.level,
        bpmDisplay: slot.defaultBpm > 0 ? String(slot.defaultBpm) : undefined,
        musicXml: music,
      } : {}, file, request);
      if (!result) {
        messages.push(['chartsLoadSuperseded', { title }]);
      } else {
        this.currentLocal = { entry, target: this.activeChartMeta, choice };
        this.renderAudioTarget();
        messages.push(['chartsStatusLoaded', { name: title }]);
        if (result.audioRejected && file) {
          this.localAudio.delete(audioKey);
          this.localAudio.delete(entry);
          messages.push(['chartsAudioInvalid', { name: file.name }]);
        } else if (file) {
          this.localAudio.set(audioKey, file);
        } else if (candidates.length > 1) {
          this.chooseAudio = { files: candidates, target: this.activeChartMeta };
          messages.push(['chartsAudioChoose', { title }]);
        }
      }
    } catch {
      messages.push(['chartsLibraryLoadFailed', { title }]);
    }
    this.messages = messages;
    this.renderImportMessages();
    this.renderLocalChoices();
  }

  private async attachLocalAudio(file: File, target: ActiveChartMetadata, messages: ImportMessage[] = [],
    fromCard = false): Promise<void> {
    this.chooseAudio = null;
    try {
      if (!await this.callbacks.onLoadLocalAudio(file, target)) {
        messages.push(['chartsAudioTargetChanged', { title: target.title }]);
      } else {
        const local = this.currentLocal;
        if (local?.target === target) this.localAudio.set(localAudioKey(local.choice), file);
        if (target.musicId) {
          this.attachedOfficialBgm.set(target.musicId, file);
          this.guideSongs.delete(target.musicId);
          this.syncLibraryAudioButtons();
        }
        messages.push(['chartsStatusBgm', { name: file.name, title: target.title }]);
      }
    } catch {
      messages.push(['chartsAudioInvalid', { name: file.name }]);
    }
    if (fromCard && target === this.activeChartMeta) {
      this.cardAudioFeedback = { chart: target, messages };
      this.renderCardAudioFeedback();
    } else {
      this.messages = messages;
      this.renderImportMessages();
    }
  }

  private renderImportMessages(): void {
    this.localStatus.textContent = this.messages.map((message) => t(this.locale, ...message)).join('\n');
    this.audioChoices.replaceChildren();
    const choice = this.chooseAudio;
    if (!choice || choice.target !== this.activeChartMeta) return;
    const select = document.createElement('select');
    select.className = 'select-field';
    select.setAttribute('aria-label', t(this.locale, 'chartsAudioChoose', { title: choice.target.title }));
    for (const [index, file] of choice.files.entries()) {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = file.webkitRelativePath || file.name;
      select.appendChild(option);
    }
    const button = createButton({
      label: t(this.locale, 'chartsOfficialAttachBgm'), variant: 'ghost',
      onClick: () => {
        const file = choice.files[select.selectedIndex];
        if (file) void this.enqueueLocal(() => this.attachLocalAudio(file, choice.target));
      },
    });
    this.audioChoices.append(select, button);
  }

  syncState(state: StudioState): void {
    const localeChanged = state.locale !== this.locale;
    const chartChanged = state.activeChart !== this.activeChartMeta;
    this.locale = state.locale;
    this.activeChartMeta = state.activeChart;
    this.airMode = state.playOptions.susAirDownDirMode;
    if (localeChanged) this.applyLocale();
    else if (chartChanged) {
      this.cardAudioFeedback = null;
      if (this.chooseAudio && this.chooseAudio.target !== state.activeChart) {
        this.chooseAudio = null;
        this.messages = [];
        this.renderImportMessages();
      }
      this.syncLibrarySelection();
      this.renderAudioTarget();
      this.renderLocalChoices();
    }
    for (const [id, card] of this.demoCards) {
      card.dataset.active = String(state.activeChart.isDemo && state.activeChart.demoId === id);
    }
    for (const [format, button] of this.prismButtons) {
      button.dataset.active = String(state.activeChart.demoId === 'prism-calibration' && state.activeChart.format === format);
    }
  }

  updateChartTelemetry(chart: ChartData | null): void {
    this.chart = chart;
    this.statsSection.details.hidden = !chart;
    this.renderAudioTarget();
    if (!chart) return;
    const c = chart.judgeCounts;
    let min = Infinity;
    let max = 0;
    for (const { bpm } of chart.bpmTable) {
      min = Math.min(min, bpm);
      max = Math.max(max, bpm);
    }
    if (!max) min = max = chart.header.bpmDef[0] || 0;
    const bpm = (value: number) => String(Number(value.toFixed(2)));
    let slowest = 1;
    let fastest = 1;
    for (const { speedRate } of chart.soflanIntervals) {
      slowest = Math.min(slowest, speedRate);
      fastest = Math.max(fastest, speedRate);
    }
    const items: Array<[string, string | number]> = [
      [t(this.locale, 'statJudges'), c.all],
      [t(this.locale, 'statDuration'), formatTimeMs(chart.finalMsec)],
      ['BPM', min === max ? bpm(min) : `${bpm(min)}–${bpm(max)}`],
      ['TAP', c.tap], ['HOLD', c.hld], ['SLIDE', c.sld],
      ['AIR', c.air], ['FLICK', c.flk], ['MINE', c.mne],
    ];
    if (slowest !== fastest) items.push([t(this.locale, 'statSoflan'), `${bpm(slowest)}×–${bpm(fastest)}×`]);
    this.statsGrid.replaceChildren(...items.map(([name, value]) => this.chartStat(name, value)));
  }

  private chartStat(name: string, value: string | number): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'stat-cell';
    const label = document.createElement('span');
    label.className = 'stat-k';
    label.textContent = name;
    const number = document.createElement('span');
    number.className = 'stat-v';
    number.textContent = String(value);
    cell.append(label, number);
    return cell;
  }
}
