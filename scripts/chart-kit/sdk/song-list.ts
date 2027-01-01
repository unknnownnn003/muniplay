import { loadCatalog, type CatalogSong } from './catalog.js';
import { fill, type ViewerText } from './viewer-text.js';

/** One line of the list: the number of a song, or a song with the chart to open and a second line of its own. */
export type SongHit = number | string | {
  readonly id: number | string;
  /** Opens this difficulty. MASTER when left out. */
  readonly difficulty?: number;
  /** Stands below the title in place of the artist, for example the alias or the note designer that matched. */
  readonly detail?: string;
};

export interface SongListOptions {
  /**
   * Replaces the built-in search over title, artist and number. Returns the songs in the order to show.
   * Numbers that the kit does not know are left out. When it fails, the built-in search answers.
   */
  search?(query: string, songs: readonly CatalogSong[], signal: AbortSignal): readonly SongHit[] | Promise<readonly SongHit[]>;
  /** Small square picture to the left of a song. Without this function the list has no pictures. */
  jacketUrl?(song: CatalogSong): string | null;
}

interface Line { readonly song: CatalogSong; readonly difficulty?: number; readonly detail?: string }

const LIMIT = 200;
/** A search of the page may ask its server, so it waits for a pause in the typing. */
const SEARCH_DELAY = 200;
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** The dialog that picks a song. The catalogue loads when it opens for the first time. */
export class SongList {
  readonly dialog = element('dialog', 'songs');
  private readonly query = element('input', 'songs-query');
  private readonly changed = element('input', '');
  private readonly list = element('ul', 'songs-list');
  private readonly count = element('p', 'songs-count');
  private songs: readonly CatalogSong[] | null = null;
  private readonly byId = new Map<number, CatalogSong>();
  private readonly words = new Map<CatalogSong, string>();
  private lines: readonly Line[] = [];
  private loading = false;
  private readonly life = new AbortController();
  private job = new AbortController();
  /** The search on screen or on its way. */
  private answer: { readonly query: string; readonly done: Promise<boolean> } | null = null;
  private timer = 0;

  constructor(private readonly baseUrl: string, private readonly text: ViewerText, private readonly options: SongListOptions,
    private readonly current: () => string | undefined, private readonly pick: (id: string, difficulty: number) => void) {
    const { dialog, query, changed, list, count } = this;
    dialog.setAttribute('aria-label', text.songs);
    query.type = 'search';
    query.placeholder = text.songQuery;
    query.autocomplete = 'off';
    query.setAttribute('aria-label', text.songQuery);
    changed.type = 'checkbox';
    list.setAttribute('aria-label', text.songs);
    count.setAttribute('role', 'status');
    const close = element('button', 'btn', text.songsClose);
    close.type = 'button';
    const filter = element('label', 'songs-filter');
    filter.append(changed, text.songsChanged);
    const top = element('div', 'songs-search');
    top.append(query, close, filter);
    dialog.append(top, list, count);
    close.addEventListener('click', () => this.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) this.close(); });
    query.addEventListener('input', () => {
      this.cancel();
      list.scrollTop = 0;
      if (options.search) this.timer = window.setTimeout(() => void this.find(), SEARCH_DELAY);
      else void this.find();
    });
    query.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      // The list can still show the answer to an earlier query.
      void this.find().then((found) => { if (found && dialog.open) list.querySelector('button')?.click(); });
    });
    changed.addEventListener('change', () => this.render());
    // The browser reports a close late: the list can be open again by then.
    dialog.addEventListener('close', () => { if (!dialog.open) this.cancel(); });
  }

  async open(): Promise<void> {
    if (!this.dialog.open) this.dialog.showModal();
    if (this.songs) {
      await this.find();
      return;
    }
    if (this.loading) return;
    this.loading = true;
    this.count.textContent = this.text.songsLoading;
    try {
      const { songs } = await loadCatalog(this.baseUrl, this.life.signal);
      for (const song of songs) {
        this.byId.set(Number(song.id), song);
        this.words.set(song, fold([song.id, song.title, song.artist].join('\n')));
      }
      this.songs = songs;
    } catch {
      this.count.textContent = this.text.songsFailed;
      return;
    } finally {
      this.loading = false;
    }
    await this.find();
  }

  destroy(): void {
    this.close();
    this.life.abort();
  }

  private close(): void {
    this.cancel();
    this.dialog.close();
  }

  private cancel(): void {
    window.clearTimeout(this.timer);
    this.job.abort();
    this.answer = null;
  }

  /** Resolves to true when the list shows what the search field asks for. */
  private find(): Promise<boolean> {
    const { songs } = this;
    if (!songs || !this.dialog.open) return Promise.resolve(false);
    const query = this.query.value.trim();
    if (this.answer?.query === query) return this.answer.done;
    this.cancel();
    this.job = new AbortController();
    const done = this.search(query, songs, this.job.signal);
    this.answer = { query, done };
    return done;
  }

  private async search(query: string, songs: readonly CatalogSong[], signal: AbortSignal): Promise<boolean> {
    const { options } = this;
    let lines: Line[] | null = null;
    if (query && options.search) {
      try {
        const hits = await options.search(query, songs, signal);
        lines = hits.flatMap((hit) => {
          const { id, ...rest } = typeof hit === 'object' ? hit : { id: hit };
          const song = this.byId.get(Number(id));
          return song ? [{ song, ...rest }] : [];
        });
      } catch { /* The built-in search answers. */ }
      if (signal.aborted) return false;
    }
    const wanted = fold(query);
    this.lines = lines ?? songs.filter((song) => this.words.get(song)!.includes(wanted)).map((song) => ({ song }));
    this.render();
    return true;
  }

  private render(): void {
    const { text, options, changed } = this;
    const found = changed.checked ? this.lines.filter(({ song }) => song.charts.some(({ revisionCount }) => revisionCount > 1)) : this.lines;
    const current = this.current();
    this.list.replaceChildren(...found.slice(0, LIMIT).map(({ song, difficulty, detail }) => {
      const button = element('button', 'song-line');
      button.type = 'button';
      if (options.jacketUrl) button.append(this.jacket(options.jacketUrl(song)));
      const words = element('span', 'song-words');
      words.append(element('strong', '', song.title), element('span', '', detail ?? song.artist));
      button.append(words);
      if (song.id === current) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => {
        this.close();
        this.pick(song.id, difficulty ?? 3);
      });
      const item = document.createElement('li');
      item.append(button);
      return item;
    }));
    this.count.textContent = !found.length ? text.songsNone
      : fill(found.length > LIMIT ? text.songsFirst : text.songsFound, { count: found.length, shown: LIMIT });
  }

  /** The place stays when a song has no picture, so that the titles line up. */
  private jacket(url: string | null): HTMLElement {
    const box = element('span', 'song-jacket');
    if (!url) return box;
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    const crossOrigin = /^https?:\/\//i.test(url) && (typeof location === 'undefined' || !url.startsWith(location.origin));
    if (crossOrigin) image.crossOrigin = 'anonymous';
    image.addEventListener('error', () => {
      if (image.crossOrigin) {
        image.removeAttribute('crossorigin');
        image.src = url;
        return;
      }
      image.remove();
    });
    image.src = url;
    box.append(image);
    return box;
  }
}
