// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { MuniPlayer } from '../src/player.js';
import { FallbackFieldRenderer, type IFieldRenderer, type RenderQuality } from '../src/renderer-bridge.js';

it.each([
  [844, 390, 2.75], [915, 412, 1.5], [1024, 768, 2], [390, 844, 3], [1920, 1080, 1],
])('keeps field and HUD buffers 16:9 for a %i×%i viewport at DPR %d', (width, height, dpr) => {
  const canvas = document.createElement('canvas');
  const hud = document.createElement('canvas');
  let prepared: RenderQuality | 'auto' = 'high';
  const renderer: IFieldRenderer = Object.assign(new FallbackFieldRenderer({ canvas }), {
    supportsQuality: (quality: RenderQuality) => prepared === quality,
    prepareQuality: (quality: RenderQuality | 'auto') => { prepared = quality; },
  });
  const player = new MuniPlayer(canvas, { fixedFrame: true, hudCanvas: hud, renderer });
  const frameWidth = Math.min(width, height * 16 / 9);
  const frameHeight = frameWidth * 9 / 16;
  for (const [quality, maxWidth] of [['high', 3840], ['medium', 1920], ['low', 1280], ['minimal', 960]] as const) {
    player.setQuality(quality);
    player.resize(frameWidth, frameHeight, dpr);
    const expected = Math.min(maxWidth, Math.floor(frameWidth * Math.min(2, dpr) / 16) * 16);
    expect(canvas.width).toBe(expected);
    expect(canvas.width * 9).toBe(canvas.height * 16);
    expect(hud.width).toBe(canvas.width);
    expect(hud.height).toBe(canvas.height);
    expect(hud.style.width).toBe('100%');
    expect(hud.style.height).toBe('100%');
    expect(renderer.getViewportPixels?.()).toMatchObject({ x: 0, y: 0, width: canvas.width, height: canvas.height });
  }
  player.destroy();
});
