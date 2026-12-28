import { AUDIO_LIMIT, basename, indexSongPack, JACKET_LIMIT, readZipText, type PackIndex, type PackProgress, type PackSong } from './indexer.js';
import { SongPackZip } from './zip.js';

export interface StoredPack extends PackIndex {
  readonly blob: Blob;
}

export interface PackStorage {
  list(): Promise<StoredPack[]>;
  put(pack: StoredPack): Promise<void>;
  delete(id: string): Promise<void>;
}

const DB_NAME = 'muniplay.studio.song-packs';
const STORE = 'packs';

export function openPackStorage(): Promise<PackStorage> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Song pack database is blocked'));
    };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      const run = <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
        new Promise((finish, fail) => {
          const tx = db.transaction(STORE, mode);
          tx.onabort = () => fail(tx.error);
          const operation = action(tx.objectStore(STORE));
          tx.oncomplete = () => finish(operation.result);
        });
      resolve({
        list: () => run('readonly', (store) => store.getAll()),
        put: async (pack) => { await run('readwrite', (store) => store.put(pack)); },
        delete: async (id) => { await run('readwrite', (store) => store.delete(id)); },
      });
    };
  });
}

export class SongPackLibrary {
  readonly ready: Promise<void>;
  private storage: PackStorage | null = null;
  private readonly packs = new Map<string, StoredPack>();
  private readonly saved = new Map<string, StoredPack>();
  private queue: Promise<unknown>;

  constructor(open = openPackStorage) {
    this.ready = this.restore(open);
    this.queue = this.ready;
  }

  private async restore(open: () => Promise<PackStorage>): Promise<void> {
    try {
      const storage = await open();
      for (const pack of await storage.list()) {
        this.packs.set(pack.id, pack);
        this.saved.set(pack.id, pack);
      }
      this.storage = storage;
    } catch {
      this.storage = null;
    }
  }

  get canSave(): boolean {
    return this.storage !== null;
  }

  list(): StoredPack[] {
    return Array.from(this.packs.values());
  }

  isSaved(pack: StoredPack): boolean {
    return this.saved.get(pack.id) === pack;
  }

  private schedule<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  import(file: File, progress?: (value: PackProgress) => void, saving?: () => void,
    confirmReplace?: (existing: StoredPack) => boolean) {
    return this.schedule(async () => {
      const index = await indexSongPack(file, progress);
      const pack: StoredPack = { ...index, blob: file.slice(0) };
      const existing = this.packs.get(pack.id);
      if (pack.songs.length && existing && confirmReplace && !confirmReplace(existing)) {
        return { pack, saved: false, cancelled: true };
      }
      let saved = false;
      if (pack.songs.length) {
        this.packs.set(pack.id, pack);
        if (this.storage) {
          saving?.();
          try {
            await this.storage.put(pack);
            this.saved.set(pack.id, pack);
            saved = true;
          } catch {
            // Keep the new version in this session if the transaction fails.
          }
        }
      }
      return { pack, saved, cancelled: false };
    });
  }

  delete(id: string): Promise<void> {
    return this.schedule(async () => {
      if (this.saved.has(id)) {
        await this.storage?.delete(id);
        this.saved.delete(id);
      }
      this.packs.delete(id);
    });
  }

  source(song: PackSong) {
    const pack = this.packs.get(song.packId);
    if (!pack?.songs.includes(song)) throw new Error('Song pack is no longer available');
    const zip = SongPackZip.fromIndex(pack.blob, pack.dataEnd);
    return {
      async chart(index: number) {
        const entry = song.difficulties[index].entry;
        return { text: await readZipText(zip, entry), filename: basename(entry.path) };
      },
      async audio() {
        const entry = song.audioEntry;
        if (!entry) return undefined;
        const ext = entry.path.split('.').pop()?.toLowerCase();
        return zip.read(entry, AUDIO_LIMIT, ext === 'mp3' ? 'audio/mpeg' : ext === 'm4a' ? 'audio/mp4' : `audio/${ext}`);
      },
      async jacket() {
        const entry = song.jacketEntry;
        if (!entry) return undefined;
        const ext = entry.path.split('.').pop()?.toLowerCase();
        return zip.read(entry, JACKET_LIMIT, ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
      },
    };
  }
}
