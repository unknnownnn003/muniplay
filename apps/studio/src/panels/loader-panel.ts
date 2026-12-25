import {
  type ChartData,
  type ChartFormat,
  type FumenSlot,
  type MusicMetadata,
  parseMusicXml,
} from '@muniplay/core';
import { DEMO_CATALOG, type DemoEntry } from '../demos/index.js';
import type { ActiveChartMetadata, StudioState } from '../store.js';
import {
  createButton,
  createSection,
  formatTimeMs,
  getDifficultyCode,
} from '../ui/primitives.js';

export interface LoadedLocalBundle {
  musicXml?: MusicMetadata;
  chartFiles: Map<string, { name: string; text: string }>;
  audioFile?: File;
}

export interface LoaderPanelCallbacks {
  onLoadDemo: (demo: DemoEntry, format: ChartFormat) => Promise<void>;
  onLoadLocalChart: (
    text: string,
    filename: string,
    metaOverride?: Partial<ActiveChartMetadata>,
    audioFile?: File | null,
  ) => Promise<void>;
  onLoadLocalAudio: (audioFile: File) => Promise<void>;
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

  private readonly demoCards = new Map<string, HTMLDivElement>();
  private readonly prismFormatButtons = new Map<ChartFormat, HTMLButtonElement>();
  private readonly dropzoneEl: HTMLDivElement;
  private readonly fileInput: HTMLInputElement;
  private readonly dirInput: HTMLInputElement;
  private readonly fumenSection: HTMLElement;
  private readonly fumenListEl: HTMLDivElement;
  private readonly fumenTitleEl: HTMLSpanElement;
  private readonly statsGridEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;

  private activeBundle: LoadedLocalBundle | null = null;
  private activeFumenFile = '';
  private lastLoadedAudioFile: File | null = null;

  constructor(
    initialState: StudioState,
    private readonly callbacks: LoaderPanelCallbacks,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'charts';
    this.element.setAttribute('role', 'tabpanel');

    // =========================================================================
    // 1. Bundled Clean-Room Showcase Demos
    // =========================================================================
    const demosSec = createSection('Clean-Room Showcase Demos', '3 BUILT-IN');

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
      for (const t of demo.tags) {
        const chip = document.createElement('span');
        chip.className = 'tag-chip';
        chip.textContent = t;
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
        btnWrap.appendChild(
          createButton({
            label: 'Load Demo',
            variant: 'primary',
            testId: `load-demo-${demo.id}`,
            onClick: () => {
              void this.callbacks.onLoadDemo(demo, demo.defaultFormat);
            },
          }),
        );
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
    // 2. Local Chart / Music.xml / Audio Loader
    // =========================================================================
    const localSec = createSection('Local Chart & Audio Loader', '.C2S / .SUS / .UGC / XML');

    this.dropzoneEl = document.createElement('div');
    this.dropzoneEl.className = 'dropzone';
    this.dropzoneEl.dataset.testid = 'chart-dropzone';

    const dzText = document.createElement('div');
    dzText.className = 'ctrl-desc';
    dzText.textContent =
      'Drop .c2s, .sus, .ugc, Music.xml, or audio (.mp3/.ogg/.wav/.flac/.m4a) files or an entire song folder.';

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.accept = '.c2s,.sus,.ugc,.xml,.mp3,.ogg,.wav,.flac,.m4a,.opus,.aac';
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
    dzBtns.appendChild(
      createButton({
        label: 'Select Files',
        variant: 'primary',
        testId: 'pick-files-btn',
        onClick: () => this.fileInput.click(),
      }),
    );
    dzBtns.appendChild(
      createButton({
        label: 'Select Folder',
        variant: 'ghost',
        testId: 'pick-folder-btn',
        onClick: () => this.dirInput.click(),
      }),
    );

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'ctrl-desc mono';
    this.statusEl.textContent = '';

    this.dropzoneEl.appendChild(dzText);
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
    // 3. Music.xml Multi-Difficulty Selector (auto-populated when XML present)
    // =========================================================================
    const fumenSec = createSection('Music.xml Difficulties', 'MULTI-CHART');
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
    // 4. Active Chart Inspection Telemetry
    // =========================================================================
    const statsSec = createSection('Active Chart Telemetry', 'IR SUMMARY');
    this.statsGridEl = document.createElement('div');
    this.statsGridEl.className = 'stat-grid-3';
    statsSec.section.appendChild(this.statsGridEl);
    this.element.appendChild(statsSec.section);

    this.syncState(initialState);
  }

  async handleFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;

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

    // Audio-only drop attaches audio to current chart and preserves it on activeBundle
    if (chartFiles.size === 0 && !xmlMeta && audioFile) {
      if (this.activeBundle) {
        this.activeBundle.audioFile = audioFile;
      }
      this.lastLoadedAudioFile = audioFile;
      await this.callbacks.onLoadLocalAudio(audioFile);
      this.statusEl.textContent = `Loaded BGM: ${audioFile.name}`;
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

    // Direct single/multi chart load (populate switcher if multiple chart files dropped without Music.xml)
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
      this.statusEl.textContent = `Loaded ${firstChart.name}${audioFile ? ` + ${audioFile.name}` : ''}`;
    } else if (xmlMeta) {
      this.statusEl.textContent = `Parsed Music.xml (${xmlMeta.title}) — drop matching .c2s files to play.`;
    } else {
      this.statusEl.textContent = 'No supported .c2s/.sus/.ugc/Music.xml/audio files found.';
    }
  }

  private resolveAudioForLoad(audioFile: File | undefined): File | null | undefined {
    if (audioFile) {
      if (audioFile === this.lastLoadedAudioFile) {
        // Same audio already decoded & loaded -> keep existing BGM without re-decoding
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
    this.fumenTitleEl.textContent = `${chartFiles.size} charts in folder`;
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
    this.statusEl.textContent = `Loaded ${entry.name}${this.activeBundle.audioFile ? ` + ${this.activeBundle.audioFile.name}` : ''}`;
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
      right.textContent = hasFile ? slot.file : 'missing';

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
        artist: meta.artist || 'Local Chart',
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
    this.statusEl.textContent = `Loaded ${meta.title} [${getDifficultyCode(slot.typeId)} ${slot.level.toFixed(1)}]`;
  }

  syncState(state: StudioState): void {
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
    if (!chart) {
      this.statsGridEl.innerHTML = '';
      return;
    }
    const c = chart.judgeCounts;
    const items: ReadonlyArray<[string, string]> = [
      ['Judges', String(c.all)],
      ['Notes', String(chart.notes.length)],
      ['Duration', formatTimeMs(chart.finalMsec)],
      ['TAP / FLK', `${c.tap} / ${c.flk}`],
      ['HLD / SLD', `${c.hld} / ${c.sld}`],
      ['AIR / MNE', `${c.air} / ${c.mne}`],
      ['BPM Segs', String(chart.bpmTable.length)],
      ['Soflan', String(chart.soflanIntervals.length)],
      ['DCM Gates', String(chart.dcmIntervals.length)],
    ];

    this.statsGridEl.innerHTML = items
      .map(
        ([k, v]) =>
          `<div class="stat-cell"><span class="stat-k">${k}</span><span class="stat-v">${v}</span></div>`,
      )
      .join('');
  }
}
