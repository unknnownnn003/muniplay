import { deflateRawSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeChartPack, parseC2s, sealChart } from '@muniplay/core';
import { publicCatalog } from '../../../scripts/chart-kit/catalog.mjs';
import { chartId, loadCatalog, loadChart, loadSong, type ChartSource } from '../../../scripts/chart-kit/sdk/chart.js';

afterEach(() => vi.unstubAllGlobals());

it('keeps search metadata in the list and only published revision details in the song file', async () => {
  const { catalog, details } = publicCatalog({
    versions: [{ name: 'Demo' }],
    songs: [{
      title: 'Example song',
      artist: 'Example artist',
      lifecycle: [{ kind: 'removed' }],
      charts: [
        {
          id: '0042_03',
          levels: { Demo: { constant_hundredths: 1450, designer: 'Example designer' } },
          revisions: [
            { revision: 1, start: { version: 'Demo', date: '2026-01-01', precision: 'day' }, category: 'visual', sha: 'private' },
            { revision: 2, start: { version: 'Test' } },
            { revision: 3, start: { version: 'Demo' } },
          ],
        },
        { id: '0042_00', revisions: [{ revision: 1, start: { version: 'Demo' } }] },
        { id: '0042_01', revisions: [{ revision: 1, start: { version: 'Demo' } }] },
      ],
    }],
  }, {
    published: new Set([['0042_03', '1'], ['0042_03', '3'], ['0042_00', '1']].map((pair) => JSON.stringify(pair))),
    musicOf: () => '0042',
  });
  expect(chartId(42, 3)).toBe('0042_03');
  expect(catalog).toEqual({
    version: 2,
    songs: [{
      id: '0042', title: 'Example song', artist: 'Example artist', music: '0042', removed: true,
      charts: [
        { id: '0042_00', difficulty: 0, level: '', revisionCount: 1 },
        { id: '0042_03', difficulty: 3, level: '14+', revisionCount: 2 },
      ],
    }],
  });
  expect(details[0].charts[1]).toEqual({
    id: '0042_03', difficulty: 3, level: '14+', designer: 'Example designer',
    revisions: [
      { revision: '1', version: 'Demo', date: '2026-01-01', precision: 'day', impact: 'visual' },
      { revision: '3', version: 'Demo', date: null, precision: null, impact: null },
    ],
  });
  const fetch = vi.fn((path: string) => Promise.resolve(new Response(JSON.stringify(path.endsWith('catalog.json') ? catalog : details[0]))));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(loadSong('/kit/', '0042', signal)).resolves.toEqual(details[0]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/kit/songs/0042.json', { signal });
  await expect(loadCatalog('/kit/')).resolves.toEqual(catalog);
  await expect(loadSong('/kit/', '../0042')).rejects.toThrow(/music ID/);
  expect(fetch).toHaveBeenCalledTimes(2);
});

async function chartSource() {
  const key = new Uint8Array(32).fill(2);
  const sealed = await sealChart(deflateRawSync(encodeChartPack(parseC2s(''))), key);
  const fetch = vi.fn(async () => new Response(new Uint8Array(sealed)));
  vi.stubGlobal('fetch', fetch);
  return { key, fetch, source: { baseUrl: '/charts', getKey: vi.fn<ChartSource['getKey']>(async () => key) } };
}

it('shares a pending load, with cancellation scoped to the caller', async () => {
  const { key, fetch, source } = await chartSource();
  let respond!: (value: Uint8Array) => void;
  source.getKey.mockReturnValue(new Promise((resolve) => { respond = resolve; }));
  const controller = new AbortController();
  const first = loadChart(source, '0042_03', '1', controller.signal);
  const second = loadChart(source, '0042_03', '1');
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  const sharedSignal = source.getKey.mock.calls[0][2] as AbortSignal;
  expect(sharedSignal.aborted).toBe(false);
  respond(key);
  const chart = await second;
  expect(await loadChart(source, '0042_03', '1')).toBe(chart);
  expect(source.getKey).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(loadChart(source, '0042_02', '1', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(source.getKey).toHaveBeenCalledTimes(1);
});

it('retries failures and keeps only the six most recently used revisions', async () => {
  const { source } = await chartSource();
  source.getKey.mockRejectedValueOnce(new Error('temporary'));
  await expect(loadChart(source, '0042_03', '0')).rejects.toThrow('temporary');
  const first = await loadChart(source, '0042_03', '0');
  for (let i = 1; i < 6; i++) await loadChart(source, '0042_03', String(i));
  expect(await loadChart(source, '0042_03', '0')).toBe(first);
  await loadChart(source, '0042_03', '6');
  expect(await loadChart(source, '0042_03', '0')).toBe(first);
  await loadChart(source, '0042_03', '1');
  expect(source.getKey.mock.calls.map((call) => call[1])).toEqual(['0', '0', '1', '2', '3', '4', '5', '6', '1']);
});

it('keeps every request under way and the six latest charts', async () => {
  const { source, fetch } = await chartSource();
  const names = ['1', '2', '3', '4', '5', '6', '7'];
  const first = names.map((revision) => loadChart(source, '0042_03', revision));
  await Promise.all([...first, loadChart(source, '0042_03', '1')]);
  expect(fetch).toHaveBeenCalledTimes(7);
  await loadChart(source, '0042_03', '7');
  await loadChart(source, '0042_03', '8');
  await loadChart(source, '0042_03', '7');
  expect(fetch).toHaveBeenCalledTimes(8);
  await loadChart(source, '0042_03', '2');
  expect(fetch).toHaveBeenCalledTimes(9);
});
