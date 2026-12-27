// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
  delete window.__MUNIPLAY__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads a demo without an asset pack and enters and pauses touch theater playback', async () => {
  let compact = true;
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    get matches() { return compact && query.includes('max-height'); },
    addEventListener() {},
  })));
  const fetchAsset = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchAsset);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const studio = window.__MUNIPLAY__!;
  await studio.readyPromise;

  expect(fetchAsset).toHaveBeenCalledWith('/game-assets/manifest.json');
  expect(studio.getAssetPack()).toBeNull();
  expect(studio.store.getState().activeChart.demoId).toBe('prism-calibration');
  expect(studio.player.getState()).toBe('ready');

  function click(testId: string) {
    document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
  }
  click('transport-play');
  await vi.waitFor(() => expect(studio.store.getState().theaterMode).toBe(true));
  expect(studio.player.getState()).toBe('playing');
  click('touch-pause');
  expect(studio.player.getState()).toBe('paused');
  expect(studio.store.getState().theaterMode).toBe(false);

  click('drawer-trigger-charts');
  click('load-demo-prism-sus');
  await vi.waitFor(() => expect(studio.store.getState().theaterMode).toBe(true));
  expect(studio.store.getState().activeChart.format).toBe('sus');
  expect(studio.store.getState().activeDrawerTab).toBeNull();
  click('touch-pause');

  compact = false;
  click('transport-play');
  await vi.waitFor(() => expect(studio.player.getState()).toBe('playing'));
  expect(studio.store.getState().theaterMode).toBe(false);
});
