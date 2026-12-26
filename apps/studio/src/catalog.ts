import type { SkillDefinition } from '@muniplay/core';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { resolveGameAssetUrl } from './official-charts.js';

export interface StageCatalogEntry {
  readonly stageId: string;
  readonly name: string;
  readonly notesFieldLine: string;
  readonly thumbnail: string | null;
}

export interface CharacterImageRef {
  readonly imageId: string;
  readonly name: string;
  readonly rank: number;
}

export interface CharacterCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly works: string;
  readonly illustrator: string;
  readonly releaseTag: string;
  readonly rareType: number;
  readonly defaultHave: boolean;
  readonly defaultImageId: string | null;
  readonly addImages: readonly CharacterImageRef[];
}

export interface AvatarCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly category: number;
  readonly explainText: string;
  readonly defaultHave: boolean;
  readonly icon: string | null;
  readonly texture: string | null;
}

export interface NameplateCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly defaultHave: boolean;
  readonly image: string | null;
}

export interface TrophyCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly explainText: string;
  readonly rareType: number;
  readonly defaultHave: boolean;
  readonly image: string | null;
}

export interface VoiceCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly cue: string;
  readonly defaultHave: boolean;
  readonly icon: string | null;
}

export interface StudioSkillEntry extends SkillDefinition {
  readonly description?: string;
  readonly defaultHave?: boolean;
  readonly counterType?: number;
  readonly useNum?: number;
}

export interface SystemVoiceLines {
  fullCombo?: string;
  allJustice?: string;
}

export interface StudioCatalog {
  readonly songs: readonly OfficialChartMeta[];
  readonly stages: readonly StageCatalogEntry[];
  readonly characters: readonly CharacterCatalogEntry[];
  readonly avatars: readonly AvatarCatalogEntry[];
  readonly nameplates: readonly NameplateCatalogEntry[];
  readonly trophies: readonly TrophyCatalogEntry[];
  readonly trophyBases: ReadonlyArray<{ rareType: number; image: string }>;
  readonly voices: readonly VoiceCatalogEntry[];
  readonly skills: readonly StudioSkillEntry[];
  /** System voice cue -> self-introduction line URL. */
  readonly voiceAudio: Readonly<Record<string, string>>;
  /** System voice cue -> result line URLs. */
  readonly voiceLines: Readonly<Record<string, SystemVoiceLines>>;
}

export const EMPTY_CATALOG: StudioCatalog = {
  songs: [],
  stages: [],
  characters: [],
  avatars: [],
  nameplates: [],
  trophies: [],
  trophyBases: [],
  voices: [],
  skills: [],
  voiceAudio: {},
  voiceLines: {},
};

async function fetchJsonOrNull<T>(url: string): Promise<T | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

const catalogImageCache = new Map<string, Promise<HTMLImageElement | null>>();

/** Loads and caches a catalog PNG/JPG image (returns null cleanly on failure). */
export function loadCatalogImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url || typeof Image !== 'function') return Promise.resolve(null);
  const cached = catalogImageCache.get(url);
  if (cached) return cached;
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      catalogImageCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  catalogImageCache.set(url, promise);
  return promise;
}

/**
 * Loads the full extracted SDHD catalog: all songs (charts/index.json), all stages, characters,
 * avatar accessories, nameplates, trophies, system voices, the 26 Skill.xml definitions and the
 * decoded system-voice audio manifest. Every entry is optional and degrades gracefully.
 */
export async function loadStudioCatalog(
  baseUrl = '/game-assets',
  existingSongs?: readonly OfficialChartMeta[],
): Promise<StudioCatalog> {
  const url = (rel: string) => resolveGameAssetUrl(baseUrl, rel);
  const [songsIdx, stages, characters, avatars, nameplates, trophies, voices, skills, voiceAudio] =
    await Promise.all([
      existingSongs && existingSongs.length > 0
        ? Promise.resolve(null)
        : fetchJsonOrNull<{ songs?: OfficialChartMeta[] }>(url('charts/index.json')),
      fetchJsonOrNull<{ stages?: StageCatalogEntry[] }>(url('catalog/stages.json')),
      fetchJsonOrNull<{ characters?: CharacterCatalogEntry[] }>(url('catalog/characters.json')),
      fetchJsonOrNull<{ items?: AvatarCatalogEntry[] }>(url('catalog/avatars.json')),
      fetchJsonOrNull<{ items?: NameplateCatalogEntry[] }>(url('catalog/nameplates.json')),
      fetchJsonOrNull<{
        items?: TrophyCatalogEntry[];
        bases?: Array<{ rareType: number; image: string }>;
      }>(url('catalog/trophies.json')),
      fetchJsonOrNull<{ items?: VoiceCatalogEntry[] }>(url('catalog/voices.json')),
      fetchJsonOrNull<{ skills?: StudioSkillEntry[] }>(url('skills.json')),
      fetchJsonOrNull<{
        files?: Record<string, string>;
        lines?: Record<string, SystemVoiceLines>;
      }>(url('audio/voice-manifest.json')),
    ]);

  const songs = existingSongs && existingSongs.length > 0 ? existingSongs : (songsIdx?.songs ?? []);
  const voiceFiles: Record<string, string> = {};
  for (const [cue, rel] of Object.entries(voiceAudio?.files ?? {})) {
    voiceFiles[cue] = url(rel);
  }
  const voiceLines: Record<string, SystemVoiceLines> = {};
  for (const [cue, lines] of Object.entries(voiceAudio?.lines ?? {})) {
    voiceLines[cue] = {
      fullCombo: lines.fullCombo && url(lines.fullCombo),
      allJustice: lines.allJustice && url(lines.allJustice),
    };
  }

  return {
    songs,
    stages: stages?.stages ?? [],
    characters: characters?.characters ?? [],
    avatars: avatars?.items ?? [],
    nameplates: nameplates?.items ?? [],
    trophies: trophies?.items ?? [],
    trophyBases: trophies?.bases ?? [],
    voices: voices?.items ?? [],
    skills: skills?.skills ?? [],
    voiceAudio: voiceFiles,
    voiceLines,
  };
}

/** Maps a `rareType` id (0..22) to the HUD rarity base plate family. */
export function mapTrophyRarity(rareType: number): 'normal' | 'silver' | 'gold' | 'platinum' | 'rainbow' {
  if (rareType === 0) return 'normal';
  if (rareType === 9) return 'rainbow';
  if (rareType === 2 || rareType === 3 || rareType === 4) return 'silver';
  if (rareType === 7 || rareType === 8 || rareType === 14 || rareType === 19 || rareType === 20 || rareType === 21 || rareType === 22) {
    return 'platinum';
  }
  if (rareType === 1) return 'silver';
  return 'gold';
}

/** Maps a `SkillDefinition` to the HUD icon family shown in `skill_data_00.png`. */
export function mapSkillHudIcon(
  skill: StudioSkillEntry | SkillDefinition | null | undefined,
): 'none' | 'boost' | 'combo' | 'hard' | 'brave' | 'absolute' | 'catastrophy' {
  if (!skill) return 'none';
  const id = skill.id.padStart(6, '0');
  if (id === '000000') return 'none';
  if (id === '104000' || id === '100010' || id === '100013') return 'boost';
  if (id === '104001') return 'combo';
  if (id === '104005') return 'brave';
  if (id === '104006') return 'absolute';
  if (id === '104007') return 'catastrophy';
  return 'hard';
}
