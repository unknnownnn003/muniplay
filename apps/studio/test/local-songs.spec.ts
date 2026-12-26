import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfficialChartMeta } from '@muniplay/renderer';
import { fillLocalSongFiles } from '../src/official-charts.js';

const song = (musicId: string, bgmFile: string | null = null) => ({ musicId, bgmFile }) as OfficialChartMeta;

describe('fillLocalSongFiles', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fills missing music from the index, shared files included, and keeps the music of the pack', async () => {
    const musicCatalog = [
      { musicId: '0003', file: 'songs/0003.mp3' },
      { musicId: '8020', file: 'songs/0003.mp3' },
      { musicId: '3030', file: 'songs/3030.mp3' },
    ];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ musicCatalog })));
    const songs = [song('0003'), song('8020'), song('3030', 'charts/3030/bgm.audio.json'), song('9999')];
    await fillLocalSongFiles('/game-assets/', songs);
    expect(songs.map((s) => s.bgmFile)).toEqual(['songs/0003.audio.json', 'songs/0003.audio.json', 'charts/3030/bgm.audio.json', null]);
  });

  it('leaves the songs alone without a local folder', async () => {
    const songs = [song('0003')];
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    await fillLocalSongFiles('/game-assets/', songs);
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>'));
    await fillLocalSongFiles('/game-assets/', songs);
    expect(songs[0].bgmFile).toBeNull();
  });
});
