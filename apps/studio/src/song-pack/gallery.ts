import type { OfficialChartMeta } from '@muniplay/renderer';
import { DEFAULT_GAME_ASSETS_BASE_URL, resolveGameAssetUrl } from '../official-charts.js';
import { isPackSong, type PackSong } from './indexer.js';
import type { SongPackLibrary } from './library.js';

export function searchLibrary(songs: readonly OfficialChartMeta[], query: string): readonly OfficialChartMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return songs;
  return songs.filter((song) =>
    song.title.toLowerCase().includes(q) || song.artist.toLowerCase().includes(q) ||
    song.musicId.toLowerCase().includes(q) || song.genre?.toLowerCase().includes(q) ||
    (isPackSong(song) && song.packName.toLowerCase().includes(q)),
  );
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

  create(song: OfficialChartMeta, className: string): HTMLImageElement {
    const image = document.createElement('img');
    image.className = className;
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    if (!isPackSong(song)) {
      if (song.jacket) image.src = resolveGameAssetUrl(DEFAULT_GAME_ASSETS_BASE_URL, song.jacket);
    } else if (song.jacketEntry) {
      image.loading = 'eager';
      this.pending.set(image, song);
      if (this.observer) this.observer.observe(image);
      else this.loadVisible([image]);
    }
    return image;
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
