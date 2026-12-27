import { afterEach, expect, it, vi } from 'vitest';
import { paginateHudAtlas, warmHudClipAtlas } from '../src/hud/clip-atlas.js';
import { createHudClips } from '../src/hud/clip-player.js';
import type { HudClipSheet } from '../src/types.js';

afterEach(() => vi.unstubAllGlobals());

it('draws native-resolution pages and clamps a mask from a different page to its own sampling radius', async () => {
  vi.stubGlobal('createImageBitmap', vi.fn(async (_image, _x, _y, width, height) => ({ width, height, close() {} })));
  const scratchDraw = vi.fn();
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: scratchDraw }; }
  });
  const sheet: HudClipSheet = {
    sprites: [[8, 8, 1024, 512], [2056, 600, 1024, 512], [4100, 1200, 32, 64]],
    clips: { startIn: { length: 2, nodes: [
      { p: -1, x: 5, y: 5, sx: 1, sy: 1, w: 180, h: 100, s: [0],
        mask: [[-5, -2, 31, 54], [-5, -2, 31, 54]], maskSprite: 2,
        glow: [{ s: 1, k: [0, 1, 0, 0, 0] }] },
    ] } },
  };
  const image = { width: 4608, height: 7892 } as ImageBitmap;
  const atlas = (await paginateHudAtlas(sheet.sprites, image))!;
  expect(atlas.pages).toHaveLength(3);
  expect(createImageBitmap).toHaveBeenNthCalledWith(1, image, 4, 4, 1032, 520, { premultiplyAlpha: 'none' });
  const ctx = {
    save: vi.fn(), restore: vi.fn(), transform: vi.fn(), setTransform: vi.fn(),
    drawImage: vi.fn(), clearRect: vi.fn(), getImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const clips = createHudClips(sheet, undefined, atlas)!;
  warmHudClipAtlas(ctx, atlas);
  expect(ctx.getImageData).toHaveBeenCalledTimes(1);
  clips.startIn!.draw(ctx, 1, { difficulty: 0, track: 1, norm: 0 });
  expect(scratchDraw).toHaveBeenNthCalledWith(1, atlas.pages[0], 4, 4, 1024, 512, 0, 0, 1024, 512);
  expect(scratchDraw).toHaveBeenNthCalledWith(2, atlas.pages[2], 4, 4, 32, 56, 0, 0, 1024, 512);
  expect(scratchDraw).toHaveBeenNthCalledWith(3, atlas.pages[1], 4, 4, 1024, 512, 0, 0, 1024, 512);
  expect(ctx.getImageData).toHaveBeenCalledTimes(1);
});
