interface SongFields {
  id: string;
  title: string;
  artist: string;
  music: string | null;
  removed: boolean;
}

interface ChartFields {
  id: string;
  difficulty: number;
  level: string;
}

export interface CatalogChart extends ChartFields {
  revisionCount: number;
}

export interface CatalogSong extends SongFields {
  charts: CatalogChart[];
}

export interface Catalog {
  version: 2;
  songs: CatalogSong[];
}

export interface ChartRevision {
  revision: string;
  version: string;
  date: string | null;
  precision: string | null;
  impact: string | null;
}

export interface SongChart extends ChartFields {
  designer: string;
  revisions: ChartRevision[];
}

export interface Song extends SongFields {
  charts: SongChart[];
}

// Use the song's debut, even on a later ULTIMA or a revised chart.
const versions = ['CHUNITHM', 'AIR', 'STAR', 'AMAZON', 'CRYSTAL', 'PARADISE', 'PARADISE LOST',
  'NEW', 'SUN', 'LUMINOUS', 'VERSE', 'MATE'];

export function songStage(song: Song, difficulty: number) {
  if (difficulty === 5) return { id: '000000', name: "WORLD'S END" };
  let earliest = Infinity;
  for (const chart of song.charts) {
    if (chart.difficulty === 5) continue;
    const version = chart.revisions[0]?.version;
    if (!version) continue;
    const name = version === 'PLUS' ? 'CHUNITHM' : version.replace(/ PLUS$/, '').replace(/^X-VERSE(-X)?$/, 'VERSE');
    const index = versions.indexOf(name);
    if (index >= 0) earliest = Math.min(earliest, index);
  }
  return Number.isFinite(earliest) ? { id: String(earliest + 1).padStart(6, '0'), name: versions[earliest] } : null;
}

function paddedMusicId(id: string | number): string {
  if ((typeof id === 'number' && !Number.isSafeInteger(id)) || !/^\d+$/.test(String(id))) {
    throw new RangeError('Invalid music ID');
  }
  return String(id).padStart(4, '0');
}

export function chartId(musicId: string | number, difficulty: number): string {
  if (!Number.isInteger(difficulty) || difficulty < 0 || difficulty > 99) throw new RangeError('Invalid difficulty');
  return `${paddedMusicId(musicId)}_${String(difficulty).padStart(2, '0')}`;
}

async function loadJson<T>(baseUrl: string, path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/${path}`, { signal });
  if (!response.ok) throw new Error(`${path} request failed with ${response.status}`);
  return response.json() as Promise<T>;
}

export async function loadCatalog(baseUrl: string, signal?: AbortSignal): Promise<Catalog> {
  const catalog = await loadJson<Catalog>(baseUrl, 'catalog.json', signal);
  if (catalog.version !== 2) throw new Error('Unsupported chart catalog version');
  return catalog;
}

export async function loadSong(baseUrl: string, id: string | number, signal?: AbortSignal): Promise<Song> {
  return loadJson(baseUrl, `songs/${paddedMusicId(id)}.json`, signal);
}
