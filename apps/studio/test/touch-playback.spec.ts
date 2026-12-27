// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { BottomDock } from '../src/panels/bottom-dock.js';
import { version } from '../package.json';

afterEach(() => {
  document.body.replaceChildren();
  delete window.__MUNIPLAY__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('fits legacy touch layouts and suspends Studio UI work during phone and tablet theater playback', async () => {
  let compact = true;
  let coarse = true;
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    get matches() {
      if (query.includes('orientation')) return false;
      if (query.includes('max-height')) return compact && coarse;
      return query === '(pointer: coarse)' && coarse;
    },
    addEventListener() {},
  })));
  vi.stubGlobal('CSS', { supports: () => false });
  let stageWidth = 844;
  let stageHeight = 306;
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'stage-viewport') return new DOMRect(0, 0, stageWidth, stageHeight);
    return measure.call(this);
  });
  let resizeStage!: (width: number, height: number) => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(element: HTMLElement) {
      if (element.dataset.testid === 'stage-viewport') {
        resizeStage = (width, height) => {
          stageWidth = width;
          stageHeight = height;
          this.callback([{ contentRect: new DOMRect(0, 0, width, height) } as ResizeObserverEntry],
            this as unknown as ResizeObserver);
        };
      }
    }
    disconnect() {}
  });
  const fetchAsset = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchAsset);
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const lights = vi.spyOn(BottomDock.prototype, 'updateSensorLights');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Linux; Android 12; HUAWEI WGR-W09 Build/HUAWEIWGR-W09; wv) AppleWebKit/537.36 Chrome/99.0.4844.94 Mobile Safari/537.36');

  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const studio = window.__MUNIPLAY__!;
  await studio.readyPromise;

  expect(fetchAsset).toHaveBeenCalledWith('/game-assets/manifest.json');
  expect(studio.getAssetPack()).toBeNull();
  expect(studio.store.getState().activeChart.demoId).toBe('prism-calibration');
  expect(studio.player.getState()).toBe('ready');

  function find<T extends HTMLElement = HTMLElement>(testId: string) {
    return document.querySelector<T>(`[data-testid="${testId}"]`)!;
  }
  function click(testId: string) {
    find<HTMLButtonElement>(testId).click();
  }
  function flushFrame() {
    const pending = [...frames];
    for (const [id, callback] of pending) {
      if (frames.delete(id)) callback(performance.now());
    }
  }
  expect(find('stage-viewport').style.getPropertyValue('--stage-width')).toBe('844px');
  expect(find('stage-viewport').style.getPropertyValue('--stage-height')).toBe('306px');
  resizeStage(1100, 695);
  expect(find('stage-viewport').style.getPropertyValue('--stage-width')).toBe('1100px');
  expect(find('stage-viewport').style.getPropertyValue('--stage-height')).toBe('695px');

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
  const score = find('header-score');
  const time = find('transport-time');
  const initialScore = score.textContent;
  const initialTime = time.textContent;
  const diagnostics = vi.fn();
  Object.defineProperty(studio.element, 'setDiagnostics', { value: diagnostics });
  const getTelemetry = studio.player.getTelemetry.bind(studio.player);
  const telemetry = vi.spyOn(studio.player, 'getTelemetry').mockImplementation(() => {
    const sample = getTelemetry();
    return {
      ...sample, qualityPending: sample.quality === 'low' && sample.state === 'playing',
      rafHz: sample.state === 'playing' ? 57 : 1, presentHz: 51, frameP95Ms: 34.4, longFrameRatio: 0.2,
      cpuFrameMs: 8.25, hudCpuMs: 1, hudWidth: 1280, hudHeight: 720,
      renderer: {
        ...sample.renderer, adapter: 'Mali-G78', canvasWidth: 1280, canvasHeight: 720,
        renderWidth: 960, renderHeight: 540, msaaSamples: 0, gpuFrameMs: null,
      },
    };
  });
  click('transport-play');
  await vi.waitFor(() => expect(studio.player.getState()).toBe('playing'));
  expect(studio.store.getState().theaterMode).toBe(true);
  studio.player.seek(3200);
  studio.stepFrame(192, undefined, false);
  expect(studio.getSnapshot()!.score).toBeGreaterThan(0);
  expect(score.textContent).toBe(initialScore);
  expect(time.textContent).toBe(initialTime);
  flushFrame();
  expect(lights).not.toHaveBeenCalled();
  studio.store.setQuality('low');
  expect(find('quality-pending').hidden).toBe(false);
  click('touch-pause');
  expect(studio.store.getState().theaterMode).toBe(false);
  expect(find('quality-pending').hidden).toBe(true);
  expect(score.textContent).not.toBe(initialScore);
  expect(time.textContent).toMatch(/^00:03\./);

  click('drawer-trigger-options');
  const report = find<HTMLTextAreaElement>('performance-report');
  const details = report.closest('details')!;
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  expect(report.value).toContain(`应用版本  ${version}`);
  expect(report.value).toContain('浏览器内核  Chromium 99.0.4844.94');
  expect(report.value).toContain('设备型号  HUAWEI WGR-W09');
  expect(report.value).toContain('GPU  Mali-G78');
  expect(report.value).toContain('场地画布  1280×720');
  expect(report.value).toContain('场地内部分辨率  960×540');
  expect(report.value).toContain('rAF 频率  57.0 Hz');
  expect(report.value).toContain('长帧占比  20.0%');
  expect(report.value).toContain('CPU / HUD / GPU 耗时  8.25 ms / 1.00 ms / 未知');
  studio.store.setLocale('en');
  expect(report.value).toContain('Present rate  51.0 Hz');
  expect(report.value).toContain('Frame interval P95  34.4 ms');
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  click('performance-copy');
  expect(writeText).toHaveBeenCalledWith(report.value);
  Reflect.deleteProperty(navigator, 'clipboard');
  click('performance-gpu-timing');
  click('performance-gpu-timing');
  expect(diagnostics.mock.calls).toEqual([[true], [false]]);
  telemetry.mockRestore();

  studio.store.setDrawerTab(null);
  studio.store.setTouchDeckVisible(true);
  await studio.player.play();
  expect(studio.store.getState().theaterMode).toBe(false);
  expect(lights).toHaveBeenCalled();
  studio.player.pause();
  studio.store.setTouchDeckVisible(false);
  coarse = false;
  await studio.player.play();
  expect(studio.store.getState().theaterMode).toBe(false);
  studio.player.pause();

  coarse = true;
  studio.player.stop();
  await studio.player.play();
  expect(studio.store.getState().theaterMode).toBe(true);
  const clock = vi.spyOn(studio.player.getAudioEngine(), 'update');
  clock.mockReturnValue(studio.getChart()!.finalMsec + 30_000);
  flushFrame();
  clock.mockReturnValue(studio.getChart()!.finalMsec + 60_000);
  flushFrame();
  expect(studio.player.getState()).toBe('ended');
  await Promise.resolve();
  expect(studio.store.getState().theaterMode).toBe(false);
});
