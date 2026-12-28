import type { OfficialChartDifficultyMeta, OfficialChartMeta } from '@muniplay/renderer';
import { formatChartLevel } from '../i18n/index.js';
import { DEFAULT_GAME_ASSETS_BASE_URL, resolveGameAssetUrl } from '../official-charts.js';
import { isPackSong, type PackSong } from './indexer.js';
import type { SongPackLibrary } from './library.js';

const DIFFICULTY_NAMES = [
  ['bas', 'basic'], ['adv', 'advanced'], ['exp', 'expert'], ['mas', 'master'],
  ['ult', 'ultima'], ['we', 'worldsend', "world'send", 'world’send'],
];

function normalizeSearch(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/[\u30a1-\u30f6\u30fd-\u30fe]/g,
    (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60)).normalize('NFC');
}

export function librarySearch(query: string) {
  const words = normalizeSearch(query).trim()
    .replace(/world['’]?s\s+end/g, 'worldsend').split(/\s+/).filter(Boolean);
  const difficultyIds = words.map((word) => DIFFICULTY_NAMES.findIndex((names) => names.includes(word)));
  const levels = words.map((word) => /^\d{1,2}\+?$/.test(word));
  const text = words.filter((_, i) => difficultyIds[i] < 0 && !levels[i]);
  const numberTitle = words.length === 1 && /^\d{1,2}$/.test(words[0]) ? words[0] : undefined;
  return {
    matchesSong(song: OfficialChartMeta): boolean {
      if (!text.length) return true;
      const fields = [song.title, song.artist, song.musicId, song.genre,
        isPackSong(song) ? song.packName : ''].map((value) => normalizeSearch(value ?? ''));
      return text.every((word) => fields.some((field) => field.includes(word)));
    },
    matchesDifficulty(song: OfficialChartMeta, diff: OfficialChartDifficultyMeta): boolean {
      return words.every((word, i) => {
        if (difficultyIds[i] >= 0) return diff.id === difficultyIds[i];
        return !levels[i] || formatChartLevel(song, diff) === word ||
          (numberTitle !== undefined && normalizeSearch(song.title).includes(numberTitle));
      });
    },
  };
}

export function searchLibrary(songs: readonly OfficialChartMeta[], query: string): readonly OfficialChartMeta[] {
  if (!query.trim()) return songs;
  const search = librarySearch(query);
  return songs.filter((song) => search.matchesSong(song) &&
    song.difficulties.some((diff) => search.matchesDifficulty(song, diff)));
}

export class LibraryJackets {
  private readonly pending = new Map<HTMLImageElement, PackSong>();
  private readonly urls = new Map<HTMLImageElement, string>();
  private readonly observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting) this.observer?.unobserve(target);
      }
      this.loadVisible(entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target as HTMLImageElement));
    })
    : null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly library: SongPackLibrary) {}

  clear(): void {
    this.observer?.disconnect();
    this.pending.clear();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  create(song: OfficialChartMeta, className: string): HTMLElement {
    const cover = document.createElement('span');
    cover.className = `${className} library-jacket`;
    cover.setAttribute('aria-hidden', 'true');
    const image = document.createElement('img');
    image.className = 'library-jacket-image';
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('load', () => { image.dataset.loaded = 'true'; });
    image.addEventListener('error', () => {
      delete image.dataset.loaded;
      image.removeAttribute('src');
    });
    if (!isPackSong(song)) {
      if (song.jacket) image.src = resolveGameAssetUrl(DEFAULT_GAME_ASSETS_BASE_URL, song.jacket);
    } else if (song.jacketEntry) {
      image.loading = 'eager';
      this.pending.set(image, song);
      if (this.observer) this.observer.observe(image);
      else this.loadVisible([image]);
    }
    cover.appendChild(image);
    return cover;
  }

  private loadVisible(images: HTMLImageElement[]): void {
    this.queue = this.queue.then(async () => {
      for (const image of images) {
        const song = this.pending.get(image);
        if (!song) continue;
        try {
          const blob = await this.library.source(song).jacket();
          if (!blob || !this.pending.has(image)) continue;
          const url = URL.createObjectURL(blob);
          this.urls.set(image, url);
          image.src = url;
          await image.decode().catch(() => image.removeAttribute('src'));
          if (this.urls.delete(image)) URL.revokeObjectURL(url);
        } catch {
          // Leave the placeholder visible.
        } finally {
          this.pending.delete(image);
        }
      }
    });
  }
}
