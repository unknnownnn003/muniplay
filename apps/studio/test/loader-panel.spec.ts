// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { LoaderPanel, type LoaderPanelCallbacks } from '../src/panels/loader-panel.js';
import { StudioStore, type ActiveChartMetadata } from '../src/store.js';
import { SongPackControls } from '../src/song-pack/controls.js';

const c2s = 'VERSION\t1.00.00\nBPM_DEF\t120\t120\t120\t120\nTAP\t1\t0\t3\t2';
const musicXml = (title: string) => `<MusicData><name><str>${title}</str></name><fumens>
  <MusicFumenData><enable>true</enable><type><id>3</id></type><file><path>chart.c2s</path></file></MusicFumenData>
  <MusicFumenData><enable>true</enable><type><id>4</id></type><file><path>ultima.c2s</path></file></MusicFumenData>
</fumens></MusicData>`;
const file = (path: string, text: string) => {
  const name = path.split('/').pop()!;
  const file = new File([text], name);
  if (name !== path) Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
};

function fixture(overrides: Partial<LoaderPanelCallbacks> = {}) {
  const store = new StudioStore();
  store.setLocale('en');
  const loads: { path: string; meta: Partial<ActiveChartMetadata>; audio: File | null }[] = [];
  const load: LoaderPanelCallbacks['onLoadLocalChart'] = async (entry, meta, audio) => {
    loads.push({ path: entry.path, meta, audio });
    const current = store.getState().activeChart;
    store.setActiveChart({ ...current, id: entry.path, title: meta.title ?? entry.name, isDemo: false });
    loader.updateChartTelemetry(entry.parsed);
    const audioRejected = audio?.name === 'bad.opus';
    loader.setAudioSource(audio && !audioRejected ? audio : 'silent');
    return { audioRejected };
  };
  const replace = vi.fn(async (_attached, target) => target === store.getState().activeChart);
  const packs = vi.fn(async () => {});
  const loader = new LoaderPanel(store.getState(), {
    onLoadOfficialChart: async () => {},
    onLoadDemo: async () => {},
    onLoadLocalChart: load,
    onLoadLocalAudio: replace,
    onImportSongPacks: packs,
    ...overrides,
  }, new SongPackControls());
  store.subscribe((next) => loader.syncState(next));
  document.body.appendChild(loader.element);
  const find = <T extends HTMLElement = HTMLButtonElement>(testId: string) =>
    loader.element.querySelector<T>(`[data-testid="${testId}"]`)!;
  return { loader, loads, find, packs, replace, store };
}

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
});

function song(musicId: string, title: string, level: number, bgmFile: string | null = null): OfficialChartMeta {
  return {
    musicId, title, artist: 'Orbit Kite', genre: '', stageId: '', stageName: '', jacket: '', bgmFile,
    difficulties: [
      { id: 3, type: 'MASTER', level: 15, levelDecimal: 50, constant: 15.5, creator: '', file: '', bpmDef: 120, totalNotes: 1 },
      { id: 4, type: 'ULTIMA', level, constant: level, creator: '', file: '', bpmDef: 120, totalNotes: 1 },
    ],
  };
}

it('filters the visible difficulties with folded width, case, kana and combined levels', () => {
  const { loader, find } = fixture();
  loader.setOfficialCatalog([song('1000', 'Chaotic カタカナ', 14), song('1001', 'Another', 13)]);
  loader.setLibrarySearch('  ＣＨＡＯＴＩＣ　 かたかな MAS １５＋  ');
  expect(find('load-official-1000-3')).not.toBeNull();
  expect(find('load-official-1000-4')).toBeNull();
  expect(find('load-official-1001-3')).toBeNull();
  loader.setLibrarySearch('ＵＬＴ 14');
  expect(find('load-official-1000-4')).not.toBeNull();
  expect(find('load-official-1000-3')).toBeNull();
  loader.setLibrarySearch('mas 14');
  expect(find('official-charts-gallery').children).toHaveLength(0);
  expect(loader.element.querySelector('.library-status')!.textContent).toContain('clear the search');
});

it('matches a standalone number as both a title and a level', () => {
  const { loader, find } = fixture();
  loader.setOfficialCatalog([song('1000', '7', 13), song('1001', 'Another', 7)]);
  loader.setLibrarySearch('7');
  expect(find('load-official-1000-3')).not.toBeNull();
  expect(find('load-official-1000-4')).not.toBeNull();
  expect(find('load-official-1001-3')).toBeNull();
  expect(find('load-official-1001-4')).not.toBeNull();
  loader.setLibrarySearch('ULT 7');
  expect(find('load-official-1000-4')).toBeNull();
  expect(find('load-official-1001-4')).not.toBeNull();
});

it('distinguishes loading and empty libraries, pages to either end and keeps a jacket placeholder', () => {
  const { loader, find } = fixture();
  const message = loader.element.querySelector('.library-status')!;
  expect(message.textContent).toBe('Loading the song library…');
  loader.setOfficialCatalog([]);
  expect(message.textContent).toContain('Import a song pack');
  const songs = Array.from({ length: 97 }, (_, index) => song(String(1000 + index), `Song ${index}`, 14));
  songs[0].jacket = 'covers/missing.png';
  loader.setOfficialCatalog(songs);
  const cover = loader.element.querySelector('.library-jacket')!;
  const image = cover.querySelector('img')!;
  expect(image.loading).toBe('lazy');
  image.dispatchEvent(new Event('error'));
  expect(cover.isConnected).toBe(true);
  expect(image.hasAttribute('src')).toBe(false);
  find('official-show-last').click();
  expect(find('official-charts-gallery').children).toHaveLength(1);
  expect(find('load-official-1096-3')).toBe(document.activeElement);
  find('official-show-first').click();
  expect(find('load-official-1000-3')).toBe(document.activeElement);
});

it('shows replacement on a song card only for the playing song', () => {
  const { loader, find, store } = fixture();
  loader.setOfficialCatalog([song('1000', 'With audio', 14, 'song.ogg'), song('1001', 'Silent', 14)]);
  expect(find('attach-bgm-1000').hidden).toBe(true);
  expect(find('attach-bgm-1001').hidden).toBe(true);
  store.setActiveChart({ ...store.getState().activeChart, id: '1000_3', musicId: '1000' });
  loader.setPlaybackActive(true);
  expect(find('attach-bgm-1000').hidden).toBe(false);
  loader.setPlaybackActive(false);
  loader.setAudioSource('guide', '1000');
  expect(find('attach-bgm-1000').hidden).toBe(true);
  expect(loader.element.querySelector('[data-music-id="1001"] .library-audio-note')?.textContent).toBe('No audio');
  loader.setPlaybackActive(true);
  expect(find('attach-bgm-1000').textContent).toBe('Add audio');
  expect(find('attach-bgm-1001').hidden).toBe(true);
});

it('keeps path-specific difficulties, reports bad files separately, and pairs audio with the selected chart', async () => {
  const { loader, find, loads, replace, store } = fixture();
  await loader.handleFiles([file('First/Music.xml', musicXml('First'))]);
  expect(find('local-import-status').textContent).toContain('Missing chart.c2s');
  const audio = file('First/track.aac', 'audio');
  await loader.handleFiles([file('First/chart.c2s', c2s), audio,
    file('Second/Music.xml', musicXml('Second')), file('Second/chart.c2s', c2s),
    file('unreadable.c2s', 'unrecognized'), file('ignored.unknown', 'unrecognized')]);
  expect(loads[0]).toEqual(expect.objectContaining({
    path: 'second/chart.c2s', meta: expect.objectContaining({ title: 'Second' }), audio: null,
  }));
  const first = loader.element.querySelector<HTMLButtonElement>('[data-fumen-file="first/chart.c2s"]')!;
  first.click();
  await vi.waitFor(() => expect(loads.at(-1)).toEqual(expect.objectContaining({
    path: 'first/chart.c2s', meta: expect.objectContaining({ title: 'First' }), audio,
  })));
  const replacement = file('replacement.opus', 'audio');
  await loader.handleFiles([replacement]);
  expect(replace).toHaveBeenLastCalledWith(replacement, store.getState().activeChart);
  const old = store.getState().activeChart;
  store.setActiveChart({ ...old, id: 'another', title: 'Another' });
  await loader.handleFiles([replacement], old);
  expect(find('local-import-status').textContent).toContain('Reselect that chart');
});

it('reserves local difficulty choices at click time and drops a superseded queued choice', async () => {
  let generation = 0;
  const load = vi.fn<LoaderPanelCallbacks['onLoadLocalChart']>().mockResolvedValue({ audioRejected: false });
  const { loader, find } = fixture({
    onReadLocalCharts: () => {
      const token = ++generation;
      return {
        done: new Promise<void>(() => {}), signal: new AbortController().signal,
        isCurrent: () => generation === token, finish: () => {},
      };
    },
    onLoadLocalChart: load,
    onLoadOfficialChart: async () => { generation++; },
  });
  await loader.handleFiles([file('chart.c2s', c2s), file('ultima.c2s', c2s), file('Music.xml', musicXml('Local'))]);
  load.mockClear();
  let release!: (result: { audioRejected: boolean }) => void;
  load.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const chart = loader.element.querySelector<HTMLButtonElement>('[data-fumen-file="chart.c2s"]')!;
  const ultima = loader.element.querySelector<HTMLButtonElement>('[data-fumen-file="ultima.c2s"]')!;
  loader.setOfficialCatalog([song('1000', 'Library', 13)]);
  chart.click();
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  ultima.click();
  find('load-official-1000-3').click();
  release({ audioRejected: false });
  await loader.handleFiles([file('ignored.txt', '')]);
  expect(load).toHaveBeenCalledOnce();
});

it('reports every failure and leaves ZIP-only feedback with song pack import', async () => {
  const { loader, find, packs } = fixture();
  const unreadable = file('denied.sus', '');
  Object.defineProperty(unreadable, 'text', { value: async () => { throw new Error('Denied'); } });
  await loader.handleFiles([file('bad.c2s', 'invalid'), unreadable, file('good.c2s', c2s), file('bad.opus', 'invalid')]);
  const message = find('local-import-status').textContent;
  expect(message).toContain('Could not read the chart in bad.c2s');
  expect(message).toContain('Could not read denied.sus');
  expect(message).toContain('Loaded');
  expect(message).toContain('Could not play bad.opus');
  const pack = file('pack.zip', '');
  await loader.handleFiles([pack]);
  expect(packs).toHaveBeenCalledWith([pack]);
  expect(find('local-import-status').textContent).toBe('');
});
