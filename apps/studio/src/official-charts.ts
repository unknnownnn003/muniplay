import { detectAndParseChart, type ChartData, parseC2s } from '@muniplay/core';
import type { AudioSourceInput, MuniPlayer } from '@muniplay/player';
import {
  type GameAssetManifest,
  type GameAssetPack,
  type OfficialChartDifficultyMeta,
  type OfficialChartMeta,
  loadStageBackdropImage,
  resolveStageId,
} from '@muniplay/renderer';
import {
  type DemoAudioPcm,
  synthesizeChartGuideAudio,
  synthesizeChartGuidePcm,
} from './demos/dsp.js';
import { formatChartLevel } from './i18n/index.js';
import { applyPlayerHudSongInfo, applyPlayerStageId } from './player-bridge.js';

export { formatChartLevel };

export const DEFAULT_GAME_ASSETS_BASE_URL = '/game-assets';

const c2sTextCache = new Map<string, string>();
const jacketImageCache = new Map<string, Promise<HTMLImageElement | null>>();
const guideAudioCache = new Map<string, AudioSourceInput>();

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function resolveGameAssetUrl(baseUrl: string, relativePath: string): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const cleanRel = relativePath.replace(/^\/+/, '');
  return cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
}

export function encodePcmToWavBlob(pcm: DemoAudioPcm): Blob {
  const numFrames = pcm.left.length;
  const dataSize = numFrames * 4;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, pcm.left[i]));
    const r = Math.max(-1, Math.min(1, pcm.right[i]));
    view.setInt16(off, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(off + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    off += 4;
  }
  return new Blob([ab], { type: 'audio/wav' });
}

/**
 * Points songs without music in the asset pack at the local song folder, when the server has one
 * (`MUNIPLAY_SONGS_DIR`). Its index knows which songs share a file.
 */
export async function fillLocalSongFiles(baseUrl: string, songs: OfficialChartMeta[]): Promise<void> {
  try {
    const resp = await fetch(resolveGameAssetUrl(baseUrl, 'songs/index.json'));
    if (!resp.ok) return;
    const { musicCatalog = [] } = (await resp.json()) as { musicCatalog?: { musicId: string; file?: string | null }[] };
    // The server answers to the pack's `.audio.json` names, which download managers leave alone.
    const files = new Map(musicCatalog.map((s) => [s.musicId, s.file?.replace(/\.mp3$/, '.audio.json')]));
    for (const song of songs) song.bgmFile ||= files.get(song.musicId) ?? null;
  } catch {
    // No local songs: the guide track plays instead.
  }
}

/**
 * Loads the official CHUNITHM MATE Showcase Gallery catalog from `/game-assets/manifest.json`
 * and each song's `charts/<musicId>/meta.json`. Gracefully returns `[]` if `/game-assets/` is absent.
 */
export async function loadOfficialChartCatalog(
  baseUrl = DEFAULT_GAME_ASSETS_BASE_URL,
  existingPack?: GameAssetPack | null,
): Promise<OfficialChartMeta[]> {
  if (typeof fetch !== 'function') return [];

  try {
    let entries = existingPack?.officialCharts;
    let manifest: GameAssetManifest | null = existingPack?.manifest ?? null;
    if (!manifest) {
      const resp = await fetch(resolveGameAssetUrl(baseUrl, 'manifest.json'));
      if (resp.ok) manifest = (await resp.json()) as GameAssetManifest;
    }
    if (!entries) entries = manifest?.officialCharts ?? [];

    // Prefer the full extracted catalog index (`charts/index.json`, ~1,700 songs) when present.
    const catalogFile = manifest?.catalog?.songs?.file;
    if (catalogFile) {
      try {
        const idxResp = await fetch(resolveGameAssetUrl(baseUrl, catalogFile));
        if (idxResp.ok) {
          const idx = (await idxResp.json()) as { songs?: OfficialChartMeta[] };
          if (idx.songs && idx.songs.length > 0) {
            const songs = idx.songs.filter(
              (s) => Array.isArray(s.difficulties) && s.difficulties.length > 0,
            );
            // Keep the 9 Showcase songs first (boot chart = 3030) so existing flows stay stable.
            const featured = ['3030', '3069', '3025', '3078', '2999', '2846', '2712', '2614', '2400'];
            const rank = (id: string) => {
              const i = featured.indexOf(id);
              return i < 0 ? featured.length : i;
            };
            if (!manifest?.fallbackStageId) await fillLocalSongFiles(baseUrl, songs);
            songs.sort((a, b) => rank(a.musicId) - rank(b.musicId) || a.musicId.localeCompare(b.musicId));
            return songs;
          }
        }
      } catch {
        // fall through to the showcase list
      }
    }

    if (!entries || entries.length === 0) return [];

    const settled = await Promise.allSettled(
      entries.map(async (entry) => {
        const metaUrl = resolveGameAssetUrl(baseUrl, entry.metadata);
        const resp = await fetch(metaUrl);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} for ${metaUrl}`);
        }
        return (await resp.json()) as OfficialChartMeta;
      }),
    );

    const catalog: OfficialChartMeta[] = [];
    for (let i = 0; i < settled.length; i++) {
      const item = settled[i];
      if (item.status === 'fulfilled' && item.value && item.value.difficulties?.length > 0) {
        catalog.push(item.value);
      }
    }
    return catalog;
  } catch {
    return [];
  }
}

export function loadJacketImage(url: string, cache = true): Promise<HTMLImageElement | null> {
  if (!url || typeof Image !== 'function') {
    return Promise.resolve(null);
  }
  const cached = cache ? jacketImageCache.get(url) : undefined;
  if (cached) return cached;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      jacketImageCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  if (cache) jacketImageCache.set(url, promise);
  return promise;
}

export interface LoadOfficialChartOptions {
  readonly player: MuniPlayer;
  readonly assetPack: GameAssetPack | null;
  readonly stageIdOverride: string | 'auto';
  readonly attachedBgmFile?: File | null;
  readonly signal?: AbortSignal;
  readonly baseUrl?: string;
  readonly source?: {
    chart(index: number): Promise<{ text: string; filename: string }>;
    jacket(): Promise<Blob | undefined>;
    audio(): Promise<Blob | undefined>;
  };
}

export interface LoadOfficialChartResult {
  readonly chart: ChartData;
  readonly difficulty: OfficialChartDifficultyMeta;
  readonly stageId: string;
  readonly jacketUrl: string | null;
  readonly jacketImage: HTMLImageElement | null;
  readonly usedGuideAudio: boolean;
  readonly attachedBgmFile: File | null;
}

/**
 * Fetches an official `.c2s` chart & 300×300 jacket, switches the 3D stage & Surfboard HUD
 * metadata, and loads either the song's real/attached BGM or a fast BPM-timeline-locked
 * Stereo DSP Rhythmic Guide Track (< 60ms) into `MuniPlayer`.
 */
export async function loadOfficialChart(
  songMeta: OfficialChartMeta,
  difficultyIndex: number,
  options: LoadOfficialChartOptions,
): Promise<LoadOfficialChartResult> {
  const baseUrl = options.baseUrl ?? DEFAULT_GAME_ASSETS_BASE_URL;
  const diff =
    songMeta.difficulties[difficultyIndex] ??
    songMeta.difficulties.find((d) => d.id === difficultyIndex) ??
    songMeta.difficulties[songMeta.difficulties.length - 1];

  if (!diff) {
    throw new Error(`No difficulty found for official song ${songMeta.musicId}`);
  }

  const source = options.source;
  let jacketUrl = songMeta.jacket ? resolveGameAssetUrl(baseUrl, songMeta.jacket) : null;
  let ownedJacket: string | null = null;
  const targetStageId = resolveStageId(
    options.assetPack, options.stageIdOverride !== 'auto' ? options.stageIdOverride : songMeta.stageId,
  );

  try {
    const [input, officialJacket] = await Promise.all([
      source ? source.chart(songMeta.difficulties.indexOf(diff)) : (async () => {
        const url = resolveGameAssetUrl(baseUrl, diff.file);
        let text = c2sTextCache.get(url);
        if (text === undefined) {
          const resp = await fetch(url, { signal: options.signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${url}`);
          text = await resp.text();
          c2sTextCache.set(url, text);
        }
        return { text, filename: `${songMeta.musicId}_0${diff.id}.c2s`, format: 'c2s' as const };
      })(),
      jacketUrl ? loadJacketImage(jacketUrl) : null,
      options.assetPack ? loadStageBackdropImage(options.assetPack, targetStageId) : null,
    ]);

    const parsed = source ? detectAndParseChart(input.text, {
      filename: input.filename, difficulty: diff.id,
      susAirDownDirMode: options.player.getPlayOptions().susAirDownDirMode,
    }) : null;
    let jacketImage = officialJacket;
    const jacket = await source?.jacket();
    if (jacket) {
      ownedJacket = URL.createObjectURL(jacket);
      jacketImage = await loadJacketImage(ownedJacket, false);
      if (jacketImage) jacketUrl = ownedJacket;
      else URL.revokeObjectURL(ownedJacket);
    }

    let chart: ChartData | undefined;
    try {
      const bgm = options.attachedBgmFile ?? (source
        ? await source.audio()
        : songMeta.bgmFile ? resolveGameAssetUrl(baseUrl, songMeta.bgmFile) : undefined);
      if (bgm) chart = await options.player.load(parsed ?? input, bgm, options.signal);
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    }

    const usedGuideAudio = !chart;
    if (!chart) {
      if (options.signal?.aborted) throw new DOMException('Load superseded', 'AbortError');
      const guideChart = parsed ?? parseC2s(input.text, { difficulty: diff.id });
      const cacheKey = `${songMeta.musicId}:${diff.id}`;
      let guide = source ? undefined : guideAudioCache.get(cacheKey);
      if (!guide) {
        guide = synthesizeChartGuideAudio(guideChart) ?? encodePcmToWavBlob(synthesizeChartGuidePcm(guideChart));
        if (!source) guideAudioCache.set(cacheKey, guide);
      }
      chart = await options.player.load(guideChart, guide, options.signal);
    }

    applyPlayerStageId(options.player, targetStageId);
    applyPlayerHudSongInfo(options.player, {
      musicId: songMeta.musicId,
      title: songMeta.title,
      artist: songMeta.artist,
      difficultyId: diff.id,
      difficultyName: diff.type,
      level: diff.level,
      levelDecimal: diff.levelDecimal,
      levelDisplay: formatChartLevel(songMeta, diff),
      worldsEnd: diff.id === 5 ? songMeta.worldsEnd ?? null : null,
      stageId: targetStageId,
      jacketImage,
      jacketUrl,
    });
    return {
      chart, difficulty: diff, stageId: targetStageId, jacketUrl, jacketImage, usedGuideAudio,
      attachedBgmFile: usedGuideAudio ? null : options.attachedBgmFile ?? null,
    };
  } catch (error) {
    if (ownedJacket) URL.revokeObjectURL(ownedJacket);
    throw error;
  }
}
