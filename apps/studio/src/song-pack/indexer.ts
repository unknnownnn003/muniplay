import { detectAndParseChart, detectChartFormat, parseMusicXml, type MusicMetadata } from '@muniplay/core';
import type { OfficialChartDifficultyMeta, OfficialChartMeta } from '@muniplay/renderer';
import { getDifficultyLabel } from '../ui/primitives.js';
import { safeZipPath, SongPackZip, ZipDeflateUnavailable, type ZipEntry } from './zip.js';

const MiB = 1024 * 1024;
export const CHART_LIMIT = 2 * MiB;
export const JACKET_LIMIT = 4 * MiB;
export const AUDIO_LIMIT = 64 * MiB;
const CHART = /\.(c2s|sus|ugc)$/i;
const AUDIO = /\.(mp3|ogg|wav|flac|m4a)$/i;
const JACKET = /\.(png|jpe?g|webp)$/i;
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const legacyDecoder = new TextDecoder('shift_jis', { fatal: true });

export interface PackSong extends OfficialChartMeta {
  readonly packId: string;
  readonly packName: string;
  readonly audioEntry?: ZipEntry;
  readonly jacketEntry?: ZipEntry;
  difficulties: Array<OfficialChartDifficultyMeta & { entry: ZipEntry }>;
}

export interface PackIndex {
  readonly id: string;
  readonly name: string;
  readonly dataEnd: number;
  readonly songs: PackSong[];
  readonly skipped: number;
}

export interface PackProgress {
  readonly done: number;
  readonly total: number;
}

export function isPackSong(song: OfficialChartMeta): song is PackSong {
  return 'packId' in song;
}

export function packChartKey(song: PackSong, index: number): string {
  return 'pack.' + JSON.stringify([song.musicId, song.difficulties[index].file]);
}

export function libraryChartId(song: OfficialChartMeta, index: number): string {
  return isPackSong(song) ? packChartKey(song, index) : `${song.musicId}_${song.difficulties[index].id}`;
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function folder(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

export async function readZipText(zip: SongPackZip, entry: ZipEntry, limit = CHART_LIMIT): Promise<string> {
  const bytes = await (await zip.read(entry, limit)).arrayBuffer();
  try {
    return textDecoder.decode(bytes);
  } catch {
    return legacyDecoder.decode(bytes);
  }
}

interface Candidate {
  folder: string;
  charts: ZipEntry[];
  title?: string;
  artist?: string;
  audio?: ZipEntry | null;
  jacket?: ZipEntry | null;
}

function field(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  return value.trim().slice(0, 256);
}

function invalidSong(): never {
  throw new Error('Invalid song files');
}

function manifestSong(value: unknown, entries: ReadonlyMap<string, ZipEntry>): Candidate {
  if (!value || typeof value !== 'object') invalidSong();
  const { charts, title, artist, audio, jacket } = value as Record<string, unknown>;
  function entry(path: unknown, pattern: RegExp): ZipEntry {
    if (typeof path !== 'string' || !safeZipPath(path) || !pattern.test(path)) invalidSong();
    return entries.get(path) ?? invalidSong();
  }
  if (!Array.isArray(charts) || charts.length === 0 || charts.length > 24) invalidSong();
  const files = charts.map((path: unknown) => entry(path, CHART));
  const dir = folder(files[0].path);
  if (files.some((file) => folder(file.path) !== dir) || new Set(files).size !== files.length) invalidSong();
  return {
    folder: dir,
    charts: files,
    title: field(title),
    artist: field(artist),
    audio: audio == null ? audio : entry(audio, AUDIO),
    jacket: jacket == null ? jacket : entry(jacket, JACKET),
  };
}

function largest(entries: ZipEntry[], pattern: RegExp): ZipEntry | undefined {
  let selected: ZipEntry | undefined;
  for (const entry of entries) {
    if (pattern.test(entry.path) && (!selected || entry.size > selected.size)) selected = entry;
  }
  return selected;
}

function difficulty(n: number | undefined): number | undefined {
  return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 5 ? n : undefined;
}

export function packChartFormat(path: string): 'c2s' | 'sus' | 'ugc' {
  return CHART.exec(path)![1].toLowerCase() as 'c2s' | 'sus' | 'ugc';
}

function chartMetadata(text: string, entry: ZipEntry, xml: MusicMetadata | undefined) {
  const format = packChartFormat(entry.path);
  const name = basename(entry.path);
  const slot = xml?.fumens.find((item) => basename(item.file.replaceAll('\\', '/')).toLowerCase() === name.toLowerCase());
  const filenameDiff = /_0?([0-5])\.[^.]+$/.exec(name)?.[1];
  const headerPattern = format === 'c2s'
    ? /^(VERSION|TITLE|ARTIST|CREATOR|DIFFICULT|LEVEL|BPM_DEF)\t/
    : format === 'sus'
      ? /^#(TITLE|ARTIST|DESIGNER|DIFFICULTY|PLAYLEVEL|JACKET|BASEBPM|REQUEST)\s/i
      : /^@(TITLE|ARTIST|DESIGN(?:ER)?|DIFF|CONST|LEVEL|JACKET)\s/i;
  const lines = text.split(/\r?\n/);
  const metadata = lines.map((line) => line.trim()).filter((line) => headerPattern.test(line));
  if (metadata.length === 0 && !lines.some((line) => detectChartFormat(line) === format)) invalidSong();
  const explicitDiff = metadata.some((line) => /^(DIFFICULT\t|#DIFFICULTY\s|@DIFF\s)/i.test(line));
  const header = detectAndParseChart(metadata.join('\n'), { format }).header;
  const hinted = filenameDiff == null ? undefined : Number(filenameDiff);
  const id = difficulty(slot?.typeId) ??
    (explicitDiff && !(format === 'c2s' && header.difficulty === 0) ? difficulty(header.difficulty) : undefined) ??
    hinted ?? (explicitDiff ? difficulty(header.difficulty) : undefined) ?? 3;
  const constant = slot?.level || (Number.isFinite(header.level) && header.level > 0 && header.level < 100 ? header.level : 0);
  const hundredths = Math.round(constant * 100);
  const c2sTag = (tag: string) => format === 'c2s'
    ? metadata.find((line) => line.startsWith(tag + '\t'))?.slice(tag.length + 1)
    : undefined;

  const named = /^(.+?) - (.+)$/.exec(name.replace(CHART, '').replace(/_0?[0-5]$/, ''));
  return {
    title: field(header.title || c2sTag('TITLE') || named?.[2]),
    artist: field(header.artist || c2sTag('ARTIST') || named?.[1]),
    jacket: header.jacketFile,
    diff: {
      id, type: getDifficultyLabel(id), constant,
      level: Math.floor(hundredths / 100), levelDecimal: hundredths % 100,
      file: entry.path, entry, creator: field(slot?.notesDesigner || header.creator) ?? '',
      bpmDef: slot?.defaultBpm || header.bpmDef[0] || 0, totalNotes: 0,
    },
  };
}

export async function indexSongPack(file: File, progress?: (value: PackProgress) => void): Promise<PackIndex> {
  const zip = await SongPackZip.open(file);
  const name = file.name.replace(/\.zip$/i, '');
  const id = name.normalize('NFC').toLowerCase();
  const groups = new Map<string, ZipEntry[]>();
  for (const entry of zip.entries.values()) {
    const dir = folder(entry.path);
    if (dir.split('/').includes('__MACOSX') || basename(entry.path).startsWith('._')) continue;
    const group = groups.get(dir) ?? [];
    group.push(entry);
    groups.set(dir, group);
  }

  const manifest = zip.entries.get('songs.json');
  let candidates: Array<Candidate | null>;
  if (manifest) {
    const list: unknown = JSON.parse(await readZipText(zip, manifest, 4 * MiB));
    if (!Array.isArray(list) || list.length > 20_000) throw new Error('Invalid songs.json');
    candidates = list.map((row: unknown) => {
      try {
        return manifestSong(row, zip.entries);
      } catch {
        return null;
      }
    });
  } else {
    candidates = [];
    for (const [dir, entries] of groups) {
      const charts = entries.filter((entry) => CHART.test(entry.path));
      if (charts.length > 0) candidates.push({ folder: dir, charts });
    }
  }

  const songs: PackSong[] = [];
  const usedFolders = new Set<string>();
  const verified = new Set<ZipEntry>();
  let skipped = 0;
  const total = candidates.length;
  progress?.({ done: 0, total });
  for (let i = 0; i < total; i++) {
    const candidate = candidates[i];
    try {
      if (!candidate || usedFolders.has(candidate.folder) || candidate.charts.length > 24) invalidSong();
      const entries = groups.get(candidate.folder) ?? [];
      const xmlEntry = entries.find((entry) => basename(entry.path).toLowerCase() === 'music.xml');
      const xml = xmlEntry && parseMusicXml(await readZipText(zip, xmlEntry, MiB));
      const charts = [];
      for (const entry of candidate.charts) {
        charts.push(chartMetadata(await readZipText(zip, entry), entry, xml));
      }
      charts.sort((a, b) => a.diff.id - b.diff.id || a.diff.file.localeCompare(b.diff.file));
      const jacketHint = xml?.jacketFile || charts.find((chart) => chart.jacket)?.jacket;
      const jacketEntry = candidate.jacket === undefined
        ? entries.find((entry) => JACKET.test(entry.path) &&
          basename(entry.path).toLowerCase() === basename(jacketHint?.replaceAll('\\', '/') ?? '').toLowerCase()) ??
          largest(entries, JACKET)
        : candidate.jacket ?? undefined;
      const audioEntry = candidate.audio === undefined ? largest(entries, AUDIO) : candidate.audio ?? undefined;
      if (audioEntry && !verified.has(audioEntry)) {
        await zip.read(audioEntry, AUDIO_LIMIT, undefined, true);
        verified.add(audioEntry);
      }
      if (jacketEntry && !verified.has(jacketEntry)) {
        await zip.read(jacketEntry, JACKET_LIMIT, undefined, true);
        verified.add(jacketEntry);
      }
      const top = charts[charts.length - 1];
      const stem = basename(top.diff.file).replace(CHART, '').replace(/_0?[0-5]$/, '');
      const fallback = basename(candidate.folder) || stem || name;
      songs.push({
        packId: id, packName: name, musicId: 'pack:' + JSON.stringify([id, candidate.folder]),
        title: candidate.title ?? field(xml?.title) ?? charts.find((chart) => chart.title)?.title ?? fallback,
        artist: candidate.artist ?? field(xml?.artist) ?? charts.find((chart) => chart.artist)?.artist ?? '',
        genre: xml?.genres.join(' ') ?? '',
        stageId: '', stageName: '', jacket: '', bgmFile: null, jacketEntry, audioEntry,
        difficulties: charts.map((chart) => chart.diff),
      });
      usedFolders.add(candidate.folder);
    } catch (error) {
      if (error instanceof ZipDeflateUnavailable) throw error;
      skipped++;
    }
    progress?.({ done: i + 1, total });
  }
  return { id, name, dataEnd: zip.dataEnd, songs, skipped };
}
