import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGameAssetPack, loadStageBackdropImage, resolveStageId } from '@muniplay/renderer';
import { EMPTY_CATALOG, loadStudioCatalog, loadSystemVoiceSource, resolveCatalogProfile, resolveSystemVoice } from '../src/catalog.js';
import { loadOfficialChartCatalog } from '../src/official-charts.js';
import { buildReleasePack } from '../../../scripts/build-release-pack.mjs';

const stageId = '024901';
const sheetNames = ['tap_atk', 'tap_jcr', 'tap_jus', 'flick_jus', 'flick_atk', 'flick_jcr'];
const fallbackStage = {
  name: 'Static stage',
  backdrop: 'stages/024901/backdrop.png',
  scene: { metadata: 'stages/024901/scene.json', bin: 'stages/024901/scene.bin' },
};
const saved = {
  characterId: '100000',
  characterImageId: '100010',
  nameplateId: '77777777',
  titleId: '555555',
  systemVoiceId: '0002',
};

describe('release game-assets', () => {
  let temp: string;
  let source: string;
  let out: string;

  async function put(path: string, value: unknown): Promise<void> {
    const file = join(source, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
  }

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'muniplay-release-'));
    source = join(temp, 'full');
    out = join(temp, 'release');
    const catalog = {
      songs: { file: 'charts/index.json' },
      stages: { file: 'catalog/stages.json' },
      characters: { file: 'catalog/characters.json' },
      avatars: { file: 'catalog/avatars.json' },
      nameplates: { file: 'catalog/nameplates.json' },
      trophies: { file: 'catalog/trophies.json' },
      voices: { file: 'catalog/voices.json' },
    };
    await put('manifest.json', {
      catalog,
      stages: { [stageId]: fallbackStage, '000012': { backdrop: 'stages/000012/backdrop.png' } },
      officialCharts: [{ musicId: '1111', metadata: 'charts/1111/meta.json' }],
      seManifest: 'audio/se-manifest.json',
      voiceManifest: 'audio/voice-manifest.json',
      skills: { catalog: 'skills.json' },
      gauges: { catalog: 'gauges.json' },
      atlases: { notes: { metadata: 'atlases/notes.json', image: 'atlases/play.png' } },
      ribbons: { metadata: 'atlases/ribbons.json' },
      flipbooks: { metadata: 'atlases/flipbooks.json' },
      fxSprites: { metadata: 'atlases/fx.json', image: 'atlases/play.png' },
      arcadeGlyphs: { metadata: 'atlases/glyphs.json', image: 'atlases/play.png' },
      uvcCurves: { metadata: 'uvc-curves.json' },
      fieldWalls: Object.fromEntries(['0001', '0002', '0003'].map((id) => [id, { file: 'fieldwall/play.png' }])),
      hud: { metadata: 'hud/layout.json', textures: { clips: 'hud/clips.png' } },
    });
    await put('stages/024901/scene.json', { version: 7, textures: { small: [], large: [], images: [] } });
    await put('stages/024901/scene.bin', 'mesh');
    await put('atlases/notes.json', {});
    await put('atlases/ribbons.json', { layers: [{ layerIndex: 0, file: 'atlases/play.png' }], layerCount: 1 });
    await put('atlases/flipbooks.json', {
      sheets: Object.fromEntries(sheetNames.map((name) => [name, { file: 'atlases/play.png' }])),
    });
    await put('atlases/fx.json', {});
    await put('atlases/glyphs.json', {});
    await put('uvc-curves.json', {});
    await put('hud/layout.json', { textures: { clips: { file: 'hud/clips.png' } } });
    await put('skills.json', { skills: [] });
    await put('gauges.json', { gauges: [] });
    await put('catalog/stages.json', { stages: [{ stageId }, { stageId: '000012' }] });
    await put('catalog/characters.json', { characters: [
      { id: '000000', defaultHave: true, defaultImageId: '000000', addImages: [{ imageId: '100010' }] },
      { id: '100000', defaultImageId: '100000' },
    ] });
    await put('catalog/avatars.json', { items: [
      { id: '1', defaultHave: true, category: 1, texture: 'catalog/avatar/default.png' },
      { id: '2', category: 1, texture: 'catalog/avatar/unreleased.png' },
    ] });
    await put('catalog/nameplates.json', { items: [
      { id: '00000001', image: 'catalog/nameplate/default.png' }, { id: '77777777', image: 'catalog/nameplate/unreleased.png' },
    ] });
    await put('catalog/trophies.json', { bases: [
      { rareType: 0, image: 'catalog/trophy/base.png' }, { rareType: 1, image: 'catalog/trophy/unreleased.png' },
    ], items: [{ id: '000000', rareType: 0 }, { id: '555555', rareType: 1 }] });
    await put('catalog/voices.json', { items: [
      { id: '0001', cue: 'penguin', defaultHave: true }, { id: '0002', cue: 'alternate', icon: 'catalog/voice/unreleased.png' },
    ] });
    await put('audio/voice-manifest.json', {
      files: { penguin: 'audio/voice/penguin.audio.json', alternate: 'audio/voice/unreleased.audio.json' },
      lines: { penguin: { fullCombo: 'audio/voice/fc.audio.json', allJustice: 'audio/voice/aj.audio.json' } },
    });
    await put('audio/se-manifest.json', {
      files: { guidebar: { file: 'audio/se/guide.audio.json' } },
      presets: { J: { tap: { file: 'audio/se/tap.audio.json' } } },
    });
    await put('charts/index.json', { songs: [
      { musicId: '1111', title: 'Selected', stageId: '000012', jacket: 'charts/1111/jacket.png', difficulties: [{ file: 'charts/1111/a.c2s' }] },
      { musicId: '2222', title: 'Excluded', stageId: '000012', jacket: 'charts/2222/jacket.png', difficulties: [{ file: 'charts/2222/b.c2s' }] },
    ] });
    for (const path of [
      'stages/024901/backdrop.png', 'atlases/play.png', 'fieldwall/play.png', 'hud/clips.png',
      'catalog/chara/000000_art.png', 'catalog/chara/000000_bust.png', 'catalog/chara/000000_icon.png',
      'catalog/avatar/default.png', 'catalog/nameplate/default.png', 'catalog/trophy/base.png',
      'audio/voice/penguin.audio.json', 'audio/voice/fc.audio.json', 'audio/voice/aj.audio.json',
      'audio/se/guide.audio.json', 'audio/se/tap.audio.json',
      'charts/1111/jacket.png', 'charts/1111/a.c2s', 'charts/1111/bgm.audio.json',
      'charts/2222/jacket.png', 'charts/2222/b.c2s', 'hud/unused.png',
    ]) await put(path, 'fake asset');
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(temp, { recursive: true, force: true });
  });

  it('generates a referenced-only pack with all play assets and no songs by default', async () => {
    const report = await buildReleasePack({ source, out });
    const paths = report.files.map(({ path }) => path);
    expect(paths).toContain('audio/se/tap.audio.json');
    expect(paths).toContain('hud/clips.png');
    expect(paths).toContain('stages/024901/scene.bin');
    expect(paths).not.toContain('hud/unused.png');
    expect(paths.filter((path) => path.startsWith('charts/'))).toEqual(['charts/index.json']);
    expect(await readFile(join(out, 'charts/index.json'), 'utf8')).toContain('"count": 0');
    expect(report.totalBytes).toBeGreaterThan(0);
    await expect(buildReleasePack({ source, out })).rejects.toThrow(/EEXIST/);
  });

  it('includes selected songs, adjusts stage references and rejects missing dependencies', async () => {
    const report = await buildReleasePack({ source, out, songs: ['1111'] });
    expect(report.songs).toEqual(['1111']);
    expect(report.files.map(({ path }) => path).filter((path) => path.startsWith('charts/1111/'))).toEqual([
      'charts/1111/a.c2s', 'charts/1111/bgm.audio.json', 'charts/1111/jacket.png', 'charts/1111/meta.json',
    ]);
    const meta = JSON.parse(await readFile(join(out, 'charts/1111/meta.json'), 'utf8'));
    expect(meta.stageId).toBe(stageId);
    expect(meta.bgmFile).toBe('charts/1111/bgm.audio.json');
    await rm(join(source, 'audio/se/tap.audio.json'));
    await expect(buildReleasePack({ source, out: join(temp, 'broken') })).rejects.toThrow('audio/se/tap.audio.json');
    await expect(buildReleasePack({ source, out: join(temp, 'bad-id'), songs: ['9999'] })).rejects.toThrow('Unknown song ID');
  });

  it('uses the published fallback IDs through the normal loaders, without requesting excluded files', async () => {
    await buildReleasePack({ source, out, songs: ['1111'] });
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const path = url.replace(/^\/game-assets\//, '');
      requests.push(path);
      return new Response(await readFile(join(out, path)));
    });
    vi.stubGlobal('createImageBitmap', async () => ({}));
    const pack = await loadGameAssetPack();
    expect(pack).not.toBeNull();
    expect(resolveStageId(pack, '000012')).toBe(stageId);
    await loadStageBackdropImage(pack!, '000012');
    await loadStageBackdropImage(pack!, '000012');
    const songs = await loadOfficialChartCatalog('/game-assets', pack);
    expect(songs.map(({ musicId }) => musicId)).toEqual(['1111']);
    const catalog = await loadStudioCatalog('/game-assets', songs, pack!.manifest);
    const resolved = resolveCatalogProfile(catalog, saved);
    expect(resolved.character?.id).toBe('000000');
    expect(resolved.imageId).toBe('000000');
    expect(resolved.nameplate?.id).toBe('00000001');
    expect(resolved.trophy?.id).toBe('000000');
    expect(resolved.voice?.id).toBe('0001');
    expect(resolveSystemVoice(catalog, saved.systemVoiceId).fullCombo).toBe('/game-assets/audio/voice/fc.audio.json');
    expect(requests.filter((path) => path.startsWith('stages/'))).toEqual([
      'stages/024901/backdrop.png', 'stages/024901/scene.json', 'stages/024901/scene.bin',
    ]);
    expect(requests).not.toContain('songs/index.json');
    expect(requests.filter((path) => path === 'charts/index.json')).toHaveLength(1);
  });

  it('falls back to the default voice when a listed file is missing and caches the miss', async () => {
    const fallback = '/voice/fallback-fc';
    const missing = '/voice/missing-fc';
    const fetcher = vi.fn(async (url: string) => url === missing
      ? new Response(null, { status: 404 })
      : new Response('fallback'));
    vi.stubGlobal('fetch', fetcher);
    const voice = { defaultHave: true, icon: null, name: 'Default', cue: 'default', id: '0001' };
    const other = { ...voice, defaultHave: false, name: 'Other', cue: 'other', id: '0002' };
    const catalog = {
      ...EMPTY_CATALOG,
      voices: [voice, other],
      voiceLines: { default: { fullCombo: fallback }, other: { fullCombo: missing } },
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(new TextDecoder().decode((await loadSystemVoiceSource(catalog, '0002', 'fullCombo'))!)).toBe('fallback');
    }
    expect(fetcher.mock.calls).toEqual([[missing], [fallback]]);
  });

  it('keeps the procedural path available without a pack', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    expect(await loadGameAssetPack()).toBeNull();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/game-assets/manifest.json');
    expect(resolveCatalogProfile(EMPTY_CATALOG, saved).imageId).toBeNull();
    expect(resolveSystemVoice(EMPTY_CATALOG, saved.systemVoiceId).fullCombo).toBeUndefined();
  });
});
