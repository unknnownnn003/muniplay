import {
  type ChartData, type FumenSlot, type MusicMetadata, type SusAirDownDirMode,
  detectAndParseChart, detectChartFormat, parseMusicXml,
} from '@muniplay/core';
import type { I18nDictionary } from '../i18n/index.js';

export const AUDIO_EXTENSIONS = '.mp3,.ogg,.wav,.flac,.m4a,.opus,.aac';
export const CHART_EXT = /\.(c2s|sus|ugc)$/i;
const AUDIO_EXT = /\.(mp3|ogg|wav|flac|m4a|opus|aac)$/i;

export type ImportMessage = [keyof I18nDictionary, Record<string, string | number>?];

export interface LocalChartFile {
  path: string;
  name: string;
  text: string;
  parsed: ChartData;
  airMode: SusAirDownDirMode;
}

interface MetadataFile {
  path: string;
  music: MusicMetadata;
}

export interface LocalChartChoice {
  entry: LocalChartFile;
  metadata?: MetadataFile;
  slot?: FumenSlot;
}

export interface LocalImportFiles {
  charts: Map<string, LocalChartFile>;
  metadata: Map<string, MetadataFile>;
  audio: Map<string, File>;
  issues: ImportMessage[];
}

const droppedPaths = new WeakMap<File, string>();

function normalizePath(value: string): string {
  const parts: string[] = [];
  for (const component of value.replace(/\\/g, '/').split('/')) {
    if (component === '..') parts.pop();
    else if (component && component !== '.') parts.push(component.normalize('NFC').toLowerCase());
  }
  return parts.join('/');
}

function directory(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function pathOf(file: File): string {
  return file.webkitRelativePath || droppedPaths.get(file) || file.name;
}

export function readLocalText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function parseLocalChart(text: string, name: string, airMode: SusAirDownDirMode): ChartData {
  const chart = detectAndParseChart(text, { filename: name, susAirDownDirMode: airMode });
  if (!chart.notes.length && detectChartFormat(text) !== chart.header.format) {
    throw new Error('Missing chart content');
  }
  return chart;
}

export async function readLocalImport(files: File[], airMode: SusAirDownDirMode): Promise<LocalImportFiles> {
  const result: LocalImportFiles = { charts: new Map(), metadata: new Map(), audio: new Map(), issues: [] };
  for (const file of files) {
    const name = pathOf(file);
    const path = normalizePath(name);
    if (unreadableDroppedFiles.has(file)) {
      result.issues.push(['chartsFileUnreadable', { name }]);
      continue;
    }
    if (AUDIO_EXT.test(path)) {
      result.audio.set(path, file);
      continue;
    }
    const xml = path.endsWith('.xml');
    if (!xml && !CHART_EXT.test(path)) {
      result.issues.push(['chartsFileUnsupported', { name }]);
      continue;
    }
    let text: string;
    try {
      text = await readLocalText(file);
    } catch {
      result.issues.push(['chartsFileUnreadable', { name }]);
      continue;
    }
    try {
      if (xml) {
        const root = new DOMParser().parseFromString(text, 'application/xml');
        if (root.querySelector('parsererror') || !root.querySelector('MusicData, fumens')) {
          throw new Error('Invalid song metadata');
        }
        const music = parseMusicXml(text);
        if (!music.fumens.some((slot) => slot.file)) throw new Error('Missing chart references');
        result.metadata.set(path, { path, music });
      } else {
        result.charts.set(path, { path, name, text, parsed: parseLocalChart(text, file.name, airMode), airMode });
      }
    } catch {
      result.issues.push([xml ? 'chartsMetadataInvalid' : 'chartsFileInvalid', { name }]);
    }
  }
  return result;
}

export function matchLocalChart(bundle: LocalImportFiles, metadata: MetadataFile, slot: FumenSlot) {
  if (!slot.file) return undefined;
  const relative = normalizePath(directory(metadata.path) + '/' + slot.file);
  const exact = bundle.charts.get(relative);
  if (exact) return exact;
  const name = basename(normalizePath(slot.file));
  const candidates = Array.from(bundle.charts.values()).filter((entry) =>
    basename(entry.path) === name);
  if (candidates.length !== 1) return undefined;
  const candidate = candidates[0];
  // A flat picker has no path information. Never substitute another known folder.
  if (directory(metadata.path) && directory(candidate.path)) return undefined;
  for (const other of bundle.metadata.values()) {
    if (other !== metadata && other.music.fumens.some((fumen) =>
      basename(normalizePath(fumen.file)) === name)) return undefined;
  }
  return candidate;
}

export function continueLocalImport(previous: LocalImportFiles | null, incoming: LocalImportFiles): LocalImportFiles {
  if (!previous) return incoming;
  const combined: LocalImportFiles = {
    charts: new Map([...previous.charts, ...incoming.charts]),
    metadata: new Map([...previous.metadata, ...incoming.metadata]),
    audio: new Map([...previous.audio, ...incoming.audio]),
    issues: incoming.issues,
  };
  const continuing = Array.from(combined.metadata.values()).filter((xml) => {
    const newMetadata = incoming.metadata.get(xml.path) === xml;
    return xml.music.fumens.some((slot) => {
      const match = matchLocalChart(combined, xml, slot);
      return match && (newMetadata ? previous.charts.has(match.path) : incoming.charts.has(match.path));
    });
  });
  if (!continuing.length) return incoming;
  combined.metadata = new Map(incoming.metadata);
  for (const xml of continuing) {
    combined.metadata.set(xml.path, xml);
  }
  const keep = new Set(incoming.charts.keys());
  for (const xml of combined.metadata.values()) {
    for (const slot of xml.music.fumens) {
      const chart = matchLocalChart(combined, xml, slot);
      if (chart) keep.add(chart.path);
    }
  }
  for (const path of combined.charts.keys()) {
    if (!keep.has(path)) combined.charts.delete(path);
  }
  if (incoming.charts.size && !continuing.some((xml) => !incoming.metadata.has(xml.path))) {
    combined.audio = incoming.audio;
  }
  return combined;
}

export function localAudioChoices(bundle: LocalImportFiles, choice: LocalChartChoice): File[] {
  const folder = directory(choice.metadata?.path ?? choice.entry.path);
  const name = basename(choice.entry.path).replace(CHART_EXT, '');
  const cue = basename(normalizePath(choice.metadata?.music.cueName ?? '')).replace(AUDIO_EXT, '');
  const nearby = Array.from(bundle.audio).filter(([path]) => directory(path) === folder);
  const exact = nearby.filter(([path]) => {
    const stem = basename(path).replace(AUDIO_EXT, '');
    return stem === name || stem === cue;
  });
  return (exact.length ? exact : nearby).map(([, file]) => file);
}

export function localAudioKey(choice: LocalChartChoice): object {
  return choice.metadata ?? choice.entry;
}

export function stageLocalAudio(bundle: LocalImportFiles, metadata: MetadataFile, files: File[]): void {
  for (const file of files) {
    const path = normalizePath(pathOf(file));
    if (directory(path)) bundle.audio.set(path, file);
    else bundle.audio.set(normalizePath(directory(metadata.path) + '/' + path), file);
  }
}

interface FsEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?: (success: (f: File) => void, error: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: FsEntryLike[]) => void, error: (err: unknown) => void) => void;
  };
}

const unreadableDroppedFiles = new WeakSet<File>();

async function collectEntryFiles(entry: FsEntryLike, out: File[], parent = ''): Promise<void> {
  const path = parent + entry.name;
  try {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
      droppedPaths.set(file, path);
      out.push(file);
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise<FsEntryLike[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await collectEntryFiles(child, out, path + '/');
      }
    }
  } catch {
    const unreadable = new File([], entry.name);
    droppedPaths.set(unreadable, path);
    unreadableDroppedFiles.add(unreadable);
    out.push(unreadable);
  }
}

export async function extractDroppedFiles(transfer: DataTransfer | null, onChartCandidate?: () => void): Promise<File[]> {
  if (!transfer) return [];
  const entries: FsEntryLike[] = [];
  const directFiles: File[] = [];
  for (const item of Array.from(transfer.items ?? [])) {
    try {
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        entries.push(entry);
        continue;
      }
    } catch {
      // Some WebViews expose the method without supporting filesystem entries.
    }
    const file = item.getAsFile();
    if (file) directFiles.push(file);
  }
  const chartCandidate = (name: string) => CHART_EXT.test(name) || /\.xml$/i.test(name);
  if (!entries.length) {
    const files = Array.from(transfer.files ?? []);
    if (files.some(file => chartCandidate(file.name))) onChartCandidate?.();
    return files;
  }
  if (entries.some(entry => entry.isDirectory || chartCandidate(entry.name)) ||
      directFiles.some(file => chartCandidate(file.name))) onChartCandidate?.();
  const out: File[] = directFiles;
  for (const entry of entries) await collectEntryFiles(entry, out);
  return out;
}
