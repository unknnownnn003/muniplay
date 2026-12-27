import { afterEach, expect, it, vi } from 'vitest';
import { loadCanvasAtlas } from '../src/assets/asset-pack.js';
import { createHudClips } from '../src/hud/clip-player.js';
import type { HudClipSheet } from '../src/types.js';

afterEach(() => vi.unstubAllGlobals());

it('draws native-resolution pages and clamps a mask from a different page to its own sampling radius', async () => {
  const image = { width: 4608, height: 7892, close: vi.fn() };
  vi.stubGlobal('fetch', async () => new Response(new Blob()));
  const crops: Array<{ width: number; height: number; close: ReturnType<typeof vi.fn> }> = [];
  vi.stubGlobal('createImageBitmap', vi.fn(async (_source: unknown, ...region: number[]) => {
    if (region.length < 4) return image;
    const crop = { width: region[2], height: region[3], close: vi.fn() };
    crops.push(crop);
    return crop;
  }));
  const scratchDraw = vi.fn();
  vi.stubGlobal('OffscreenCanvas', class {
    readonly drawImage = vi.fn();
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage: this.width === 1024 ? scratchDraw : this.drawImage }; }
  });
  const sheet: HudClipSheet = {
    sprites: [[8, 8, 1024, 512], [2056, 600, 1024, 512], [4100, 1200, 32, 64]],
    clips: { startIn: { length: 2, nodes: [
      { p: -1, x: 5, y: 5, sx: 1, sy: 1, w: 180, h: 100, s: [0],
        mask: [[-5, -2, 31, 54], [-5, -2, 31, 54]], maskSprite: 2,
        glow: [{ s: 1, k: [0, 1, 0, 0, 0] }] },
    ] } },
  };
  const atlas = (await loadCanvasAtlas('/clips.png', sheet.sprites))!;
  expect(atlas.pages).toHaveLength(3);
  expect(atlas.pages.every(page => page instanceof OffscreenCanvas)).toBe(true);
  expect(atlas.pages[0]).toMatchObject({ width: 1032, height: 520 });
  expect(atlas.pages[0]).toHaveProperty('drawImage.mock.calls.0', [crops[0], 0, 0, 1032, 520, 0, 0, 1032, 520]);
  // Drawing the full sheet crashes the renderer process on Chromium 114.
  for (const page of atlas.pages) expect(page).not.toHaveProperty('drawImage.mock.calls.0.0', image);
  expect(createImageBitmap).toHaveBeenCalledWith(image, 4, 4, 1032, 520);
  for (const bitmap of [image, ...crops]) expect(bitmap.close).toHaveBeenCalledTimes(1);
  const ctx = {
    save: vi.fn(), restore: vi.fn(), transform: vi.fn(), setTransform: vi.fn(),
    drawImage: vi.fn(), clearRect: vi.fn(), getImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const clips = createHudClips(sheet, undefined, atlas)!;
  clips.startIn!.draw(ctx, 1, { difficulty: 0, track: 1, norm: 0 });
  expect(scratchDraw).toHaveBeenNthCalledWith(1, atlas.pages[0], 4, 4, 1024, 512, 0, 0, 1024, 512);
  expect(scratchDraw).toHaveBeenNthCalledWith(2, atlas.pages[2], 4, 4, 32, 56, 0, 0, 1024, 512);
  expect(scratchDraw).toHaveBeenNthCalledWith(3, atlas.pages[1], 4, 4, 1024, 512, 0, 0, 1024, 512);
  expect(ctx.getImageData).not.toHaveBeenCalled();
});
