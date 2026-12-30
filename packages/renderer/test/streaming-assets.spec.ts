import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, parseC2s, SimulationEngine } from '@muniplay/core';
import { Canvas2DFallbackRenderer } from '../src/canvas2d/renderer.js';
import type { GameAssetPack } from '../src/types.js';
import {
  getHudAvatarAtlas, loadCanvasImage, loadGameAssetPack, loadStageBackdropImage, releaseUploadedFieldImages,
  releaseUploadedStage, reloadUploadedFieldImages, resolveStageId,
} from '../src/assets/asset-pack.js';

afterEach(() => vi.unstubAllGlobals());

it.each(['files', 'bundle', 'missing bundle'])('releases and reloads streamed images with ribbons from %s', async (ribbonSource) => {
  const bundleRibbons = ribbonSource === 'bundle';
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
      hud: { metadata: 'hud.json', textures: { clips: 'clips.png', avatar: 'avatar.png', playing_00: 'playing.png' } },
      fallbackStageId: '000001',
      stages: {
        '000001': { backdrop: 'a.png' }, '000002': { backdrop: 'b.png' },
        '000003': { backdrop: 'missing.png' },
      },
    },
    'hud.json': { avatarSprites: [[0, 0, 208, 208], [2800, 2500, 208, 208]] },
    'notes.json': {}, 'fx.json': {}, 'glyphs.json': {},
    'ribbons.json': {
      layerCount: 1,
      layers: [{ layerIndex: 0, file: 'ribbon.webp', byteRange: [1, 3] }],
      ...(ribbonSource === 'files' ? {} : { bundle: 'ribbons.bin' }),
    },
    'uvc.json': {}, 'flipbooks.json': { sheets: Object.fromEntries(names.map(name => [name, { file: name + '.png' }])) },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.slice(url.lastIndexOf('/') + 1);
    paths.push(path);
    return {
      ok: path !== 'missing.png' && (path !== 'ribbons.bin' || bundleRibbons), json: async () => json[path],
      blob: async () => path === 'ribbons.bin' ? new Blob(['xrby']) : path,
    };
  }));
  const decoded = new Map<unknown, { width: number; height: number; close: ReturnType<typeof vi.fn> }>();
  vi.stubGlobal('createImageBitmap', vi.fn(async (source: unknown) => {
    const path = source instanceof Blob ? await source.text() : source;
    const bitmap = path === 'avatar.png'
      ? { width: 3072, height: 2760, close: vi.fn() } : { width: 64, height: 64, close: vi.fn() };
    decoded.set(path, bitmap);
    return bitmap;
  }));
  const drawImage = vi.fn();
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage }; }
  });
  const pack = (await loadGameAssetPack('/pack', { preloadHudClips: false, streamWebGL: true }))!;
  expect(paths).not.toContain('clips.png');
  expect(paths).not.toContain('a.png');
  expect(paths).toContain(bundleRibbons ? 'ribbons.bin' : 'ribbon.webp');
  if (bundleRibbons) expect(paths).not.toContain('ribbon.webp');
  expect(pack.ribbonImages[0]).toBe(decoded.get(bundleRibbons ? 'rb' : 'ribbon.webp'));
  expect(pack.hudTextures.playing_00).toBeInstanceOf(OffscreenCanvas);
  expect(decoded.get('playing.png')!.close).toHaveBeenCalledTimes(1);
  expect(getHudAvatarAtlas(pack)?.pages).toHaveLength(2);
  expect(getHudAvatarAtlas(pack)?.pages.every(page => page instanceof OffscreenCanvas)).toBe(true);
  expect(decoded.get('avatar.png')!.close).toHaveBeenCalledTimes(1);
  const notes = pack.notesAtlasImage as ImageBitmap;
  expect(notes).toBe(decoded.get('notes.png'));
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

it('copies a cross-origin HUD image without reading its pixels', async () => {
  const drawImage = vi.fn();
  const getImageData = vi.fn(() => { throw new Error('tainted'); });
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage, getImageData }; }
  });
  vi.stubGlobal('fetch', async () => { throw new TypeError('CORS'); });
  vi.stubGlobal('createImageBitmap', vi.fn());
  vi.stubGlobal('Image', class {
    naturalWidth = 100;
    naturalHeight = 100;
    crossOrigin?: string;
    onload?: () => void;
    set src(_url: string) {
      expect(this.crossOrigin).toBeUndefined();
      this.onload?.();
    }
  });
  expect(await loadCanvasImage('https://example.test/cover.png')).toBeInstanceOf(OffscreenCanvas);
  expect(drawImage).toHaveBeenCalledWith(expect.any(Image), 0, 0, 100, 100, 0, 0, 100, 100);
  expect(getImageData).not.toHaveBeenCalled();
});

it('closes a bitmap decoded after abort without allocating a canvas', async () => {
  const close = vi.fn();
  const draw = vi.fn();
  const canvas = vi.fn(function () { return { getContext: () => ({ drawImage: draw }) }; });
  const abort = new AbortController();
  vi.stubGlobal('fetch', async () => ({ ok: true, blob: async () => new Blob() }));
  vi.stubGlobal('OffscreenCanvas', canvas);
  vi.stubGlobal('createImageBitmap', async () => {
    abort.abort();
    return { width: 4096, height: 4096, close };
  });
  await expect(loadCanvasImage('/atlas.png', abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(close).toHaveBeenCalledOnce();
  expect(canvas).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
});

it('renders stage, wall and paged notes from canvases while keeping the shared field sources', () => {
  const drawImage = vi.fn();
  const copyImage = vi.fn();
  const stage = { width: 1920, height: 1080, close: vi.fn() };
  const notes = { width: 4096, height: 3000, close: vi.fn() };
  const wall = { width: 400, height: 300, close: vi.fn() };
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return new Proxy({ drawImage: copyImage }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }); }
  });
  const ctx = new Proxy({ drawImage }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  const canvas = { width: 1280, height: 720, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const pack = {
    manifest: {}, stages: {}, stageImages: { '000012': stage }, fieldWallImages: { '0001': wall },
    notesAtlasImage: notes, notesAtlas: { rects: { ntt_tap_01: { x: 3000, y: 2000, w: 40, h: 32 } } },
  } as unknown as GameAssetPack;
  const renderer = new Canvas2DFallbackRenderer({ canvas });
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t1');
  const curMs = chart.notes[0].msec;
  renderer.setAssetPack(pack);
  renderer.setChart(chart);
  const options = { ...DEFAULT_PLAY_OPTIONS, fieldWallLevel: 1 as const };
  const frame = {
    curMs, curFrame: curMs * 0.06, options, recentJudges: [], input: { groundMask: 0, airMask: 0 },
    snapshot: new SimulationEngine(chart).getSnapshot(),
  };
  expect(copyImage).toHaveBeenCalledTimes(4);
  // The sheet bitmap is copied once, then pages are cropped from that copy.
  expect(copyImage.mock.calls.filter(([image]) => image === notes)).toHaveLength(1);
  renderer.render(frame);
  renderer.render(frame);
  expect(copyImage).toHaveBeenCalledTimes(4);
  expect(drawImage.mock.calls).toHaveLength(6);
  expect(drawImage.mock.calls.every(([image]) => image instanceof OffscreenCanvas)).toBe(true);
  expect(drawImage.mock.calls[2].slice(1, 5)).toEqual([4, 4, 40, 32]);
  expect(pack.notesAtlasImage).toBe(notes);
  expect([stage, notes, wall].every(image => image.close.mock.calls.length === 0)).toBe(true);
  renderer.dispose();
});
