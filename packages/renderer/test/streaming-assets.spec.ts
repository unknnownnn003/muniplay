import { afterEach, expect, it, vi } from 'vitest';
import {
  loadGameAssetPack, loadStageBackdropImage, releaseUploadedFieldImages,
  releaseUploadedStage, reloadUploadedFieldImages, resolveStageId,
} from '../src/assets/asset-pack.js';

afterEach(() => vi.unstubAllGlobals());

it('releases uploaded images, preserves failed loads, and redecodes successful evicted stages and field images', async () => {
  const paths: string[] = [];
  const names = ['tap_atk', 'tap_jcr', 'tap_jus', 'flick_jus', 'flick_atk', 'flick_jcr'];
  const json: Record<string, unknown> = {
    'manifest.json': {
      atlases: { notes: { metadata: 'notes.json', image: 'notes.png' } },
      ribbons: { metadata: 'ribbons.json' }, flipbooks: { metadata: 'flipbooks.json' },
      fxSprites: { metadata: 'fx.json', image: 'fx.png' },
      arcadeGlyphs: { metadata: 'glyphs.json', image: 'glyphs.png' },
      uvcCurves: { metadata: 'uvc.json' },
      fieldWalls: Object.fromEntries(['0001', '0002', '0003'].map(id => [id, { file: id + '.png' }])),
      hud: { textures: { clips: 'clips.png' } },
      fallbackStageId: '000001',
      stages: {
        '000001': { backdrop: 'a.png' }, '000002': { backdrop: 'b.png' },
        '000003': { backdrop: 'missing.png' },
      },
    },
    'notes.json': {}, 'ribbons.json': { layers: [], layerCount: 0 }, 'fx.json': {}, 'glyphs.json': {},
    'uvc.json': {}, 'flipbooks.json': { sheets: Object.fromEntries(names.map(name => [name, { file: name + '.png' }])) },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.slice(url.lastIndexOf('/') + 1);
    paths.push(path);
    return {
      ok: path !== 'missing.png', json: async () => json[path], blob: async () => path,
    };
  }));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 64, height: 64, close: vi.fn() })));
  const pack = (await loadGameAssetPack('/pack', { preloadHudClips: false, streamWebGL: true }))!;
  expect(paths).not.toContain('clips.png');
  expect(paths).not.toContain('a.png');
  const notes = pack.notesAtlasImage as ImageBitmap;
  releaseUploadedFieldImages(pack);
  expect(notes.close).toHaveBeenCalledTimes(1);

  expect(resolveStageId(pack, '9')).toBe('000001');
  const a = await loadStageBackdropImage(pack, '9') as ImageBitmap;
  releaseUploadedStage(pack, '000001');
  expect(a.close).toHaveBeenCalledTimes(1);
  expect(await loadStageBackdropImage(pack, '9')).toBeNull(); // Same resident stage.
  await loadStageBackdropImage(pack, '000003');
  const b = await loadStageBackdropImage(pack, '000002') as ImageBitmap;
  releaseUploadedStage(pack, '000002');
  expect(b.close).toHaveBeenCalledTimes(1);
  await loadStageBackdropImage(pack, '000003');
  expect(paths.filter(path => path === 'missing.png')).toHaveLength(1);
  expect(await loadStageBackdropImage(pack, '000001')).not.toBe(a);
  expect(paths.filter(path => path === 'a.png')).toHaveLength(2);

  await reloadUploadedFieldImages(pack);
  expect(pack.notesAtlasImage).not.toBe(notes);
  expect(paths.filter(path => path === 'notes.png')).toHaveLength(2);
});
