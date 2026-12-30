// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { PARALLAX_PARADOX_DEMO } from '../src/demos/index.js';
import { StudioStore } from '../src/store.js';
import { BottomDock } from '../src/panels/bottom-dock.js';
import { version } from '../package.json';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  delete window.__MUNIPLAY__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('fits legacy touch layouts and suspends Studio UI work during phone and tablet theater playback', async () => {
  let compact = true;
  let coarse = true;
  let portrait = false;
  let onPortraitChange!: () => void;
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    get matches() {
      if (query.includes('orientation')) return portrait;
      if (query.includes('max-height')) return compact && coarse;
      return query === '(pointer: coarse)' && coarse;
    },
    addEventListener(_type: string, listener: () => void) {
      if (query.includes('orientation')) onPortraitChange = listener;
    },
  })));
  vi.stubGlobal('CSS', { supports: () => false });
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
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

  click('official-charts-quick');
  click('drawer-trigger-charts');
  click('show-demo-charts');
  click('show-demo-formats');
  click('load-demo-prism-sus');
  await vi.waitFor(() => expect(studio.store.getState().theaterMode).toBe(true));
  expect(studio.store.getState().activeChart.format).toBe('sus');
  expect(studio.store.getState().activeDrawerTab).toBeNull();
  click('touch-pause');

  click('drawer-trigger-options');
  click('song-picker-title');
  expect(document.activeElement).toMatchObject({ type: 'search' });
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', cancelable: true }));
  expect(document.activeElement).toBe(find('song-picker-title'));
  expect(studio.store.getState().activeDrawerTab).toBe('options');
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', cancelable: true }));
  expect(document.activeElement).toBe(find('drawer-trigger-options'));
  expect(find('studio-drawer').hasAttribute('inert')).toBe(true);

  studio.store.setMode('play');
  click('official-charts-quick');
  click('drawer-trigger-charts');
  click('load-demo-prism-c2s');
  await vi.waitFor(() => expect(studio.store.getState().activeChart.format).toBe('c2s'));
  expect(studio.player.getState()).toBe('ready');
  expect(studio.store.getState().theaterMode).toBe(false);
  studio.store.setMode('autoplay');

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
  find('opt-categories').querySelector<HTMLButtonElement>('[data-value="display"]')!.click();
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

  portrait = true;
  onPortraitChange();
  const portraitCard = find('portrait-song');
  expect(portraitCard.querySelector('h2')!.textContent).toBe('Prism Calibration');
  expect(portraitCard.querySelector('img')!.hasAttribute('src')).toBe(false);
  click('portrait-song-picker');
  expect(document.activeElement).toMatchObject({ type: 'search' });
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', cancelable: true }));
  expect(document.activeElement).toBe(find('portrait-song-picker'));

});

it('matches manual touch hints and the input marker to the selected scheme', async () => {
  vi.resetModules();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)', addEventListener() {},
  }));
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const studio = window.__MUNIPLAY__!;
  await studio.readyPromise;
  studio.store.setMode('play');
  const hint = document.querySelector<HTMLElement>('.stage-manual-hint')!;
  const inputTab = document.querySelector<HTMLElement>('[data-testid="drawer-tab-input"]')!;
  expect(hint.hidden).toBe(false);
  expect(hint.textContent).toContain('上下轻划');
  expect(inputTab.dataset.modified).toBe('false');
  expect(studio.player.getTouchStrokeOptions()).toMatchObject({ minTravelMm: 3 });
  studio.store.setTouchDeckVisible(true);
  expect(hint.textContent).toContain('轻划');
  expect(hint.textContent).toContain('两侧');
  studio.store.setTouchJudgement({ scheme: 'classic' });
  expect(inputTab.dataset.modified).toBe('true');
  expect(studio.player.getTouchStrokeOptions()).toBe(false);
  expect(hint.textContent).toBe('点按滑条击键，在两侧滑动触发 AIR。');
  studio.store.setTouchDeckVisible(false);
  expect(hint.textContent).toBe('点按轨道击键，向上滑触发 AIR。');
  studio.store.setTouchJudgement({ scheme: 'stroke' });
  expect(inputTab.dataset.modified).toBe('false');
  studio.store.setLocale('en');
  expect(hint.textContent).toContain('Swipe up or down');
  studio.store.setTouchJudgement({ scheme: 'classic' });
  expect(hint.textContent).toBe('Tap the lanes. Slide up for AIR.');
});

it('keeps loading visible and waits for a chart selected during startup', async () => {
  vi.resetModules();
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  let resolveManifest!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveManifest = resolve; })));
  let readChart!: (source: string) => void;
  const chartFile = new File([], 'practice.c2s');
  Object.defineProperty(chartFile, 'text', {
    value: () => new Promise<string>((resolve) => { readChart = resolve; }),
  });
  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const studio = window.__MUNIPLAY__!;
  const loading = document.querySelector<HTMLElement>('[data-testid="studio-loading"]')!;
  expect(loading.hidden).toBe(false);
  expect(document.documentElement.lang).toBe('en');
  expect(document.querySelector('[data-testid="header-song-title"]')!.textContent).toBe('MuniPlay');
  const fileInput = document.querySelector('[data-testid="chart-dropzone"] input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [chartFile], configurable: true });
  fileInput.dispatchEvent(new Event('change'));
  resolveManifest(new Response(null, { status: 404 }));
  await vi.waitFor(() => expect(studio.getAssetPack()).toBeNull());
  expect(studio.getChart()).toBeNull();

  readChart(PARALLAX_PARADOX_DEMO.sources.c2s);
  await studio.readyPromise;
  expect(studio.store.getState().activeChart.id).toBe('practice.c2s');
  expect(studio.player.getState()).toBe('ready');
  expect(loading.hidden).toBe(true);
  expect(localStorage.getItem('muniplay.studio.last-chart.v1')).toBeNull();
  const switched = studio.loadDemo('prism-calibration', 'sus');
  const transport = document.querySelector<HTMLButtonElement>('[data-testid="transport-play"]')!;
  expect(transport.disabled).toBe(true);
  expect(loading.hidden).toBe(true);
  expect(studio.store.getState().activeChart.id).toBe('practice.c2s');
  await switched;
  expect(loading.hidden).toBe(true);
  expect(transport.disabled).toBe(false);
  expect(localStorage.getItem('muniplay.studio.last-chart.v1')).toBe('prism-calibration.sus');

  const audio = studio.player.getAudioEngine();
  const replaceBgm = vi.spyOn(audio, 'loadBgm').mockImplementation(async () => {
    expect(studio.player.getState()).toBe('paused');
    audio.stop();
  });
  studio.player.seek(3000);
  await studio.player.play();
  const mark = audio.getMediaMs();
  Object.defineProperty(fileInput, 'files', {
    value: [new File([], 'replacement.wav')],
    configurable: true,
  });
  fileInput.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(document.querySelector('[data-testid="local-import-status"]')!.textContent)
    .toContain('replacement.wav. Press Play to listen.'));
  expect(replaceBgm).toHaveBeenCalledTimes(1);
  expect(studio.player.getState()).toBe('paused');
  expect(audio.getMediaMs()).toBeGreaterThanOrEqual(mark);
  expect(studio.store.getState().activeChart.format).toBe('sus');
  studio.store.setLocale('zh-CN');
  expect(new StudioStore(true, 'en-GB').getState().locale).toBe('zh-CN');
});

it('displays hit timing from the live manual playback loop and from stepped TAP hits', async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    frames.set(++nextFrame, draw);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const frame = () => {
    for (const [id, draw] of [...frames]) {
      if (frames.delete(id)) draw(performance.now());
    }
  };
  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const studio = window.__MUNIPLAY__!;
  await studio.readyPromise;
  studio.store.setLocale('en');
  studio.setMode('play');
  const chart = await studio.player.load({
    text: 'BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t0\t2',
    format: 'c2s',
  }, null);
  expect(chart.judgeTicks[0].category).toBe('TAP');
  const analysis = document.querySelector('[data-panel="analytics"]')!;
  const histogram = analysis.querySelector<HTMLElement>('.timing-histogram')!;
  expect(histogram.hidden).toBe(true);
  const hitMs = chart.judgeTicks[0].msec;
  const clock = vi.spyOn(studio.player.getAudioEngine(), 'update').mockReturnValue(hitMs - 30);
  const hub = studio.player.getInputHub();
  hub.setPerfTimeToFrame((ms) => ms / (1000 / 60));
  await studio.player.play();
  frame();
  hub.setSlotState('test-slider', 1, 0, undefined, hitMs + 8);
  clock.mockReturnValue(hitMs + 8);
  frame();
  studio.player.pause();
  expect(studio.getJudgeHistory()).toEqual([expect.objectContaining({ noteKind: 'TAP', deltaMs: expect.any(Number) })]);
  studio.store.setDrawerTab('analytics');
  await vi.waitFor(() => expect(analysis.querySelector('[data-testid="analytics-mean-ms"]')!.textContent)
    .toBe('Average: 8.0 ms late'));
  expect(histogram.hidden).toBe(false);

  studio.store.setDrawerTab(null);
  const stage = document.querySelector<HTMLElement>('[data-testid="stage-viewport"]')!;
  stage.focus();
  hub.clearSlot('test-slider');
  stage.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true }));
  expect(hub.getLanesMask() & 1).toBe(1);
  expect(studio.store.getState().activeDrawerTab).toBeNull();
  stage.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', bubbles: true }));
  expect(hub.getLanesMask() & 1).toBe(0);
  studio.store.setPlayOptions({ offsetB: 1 });
  expect(studio.getPlayOptions().offsetB).toBe(0);
  expect(document.querySelector('.stage-status-toast')?.textContent).toBe('Judgement settings apply on the next run.');

  await studio.player.play();
  expect(hub.getQueuedEventCount()).toBe(0);
  stage.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
  expect(studio.player.getState()).toBe('playing');
  expect(hub.getAirMask()).toBeGreaterThan(0);
  stage.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
  clock.mockReturnValue(chart.finalMsec + 300);
  frame();
  clock.mockReturnValue(chart.finalMsec + 8000);
  frame();
  expect(studio.player.getState()).toBe('ended');
  const save = analysis.querySelector<HTMLButtonElement>('[data-testid="replay-export-btn"]')!;
  expect(save.disabled).toBe(false);
  expect(studio.verifyCurrentReplay()?.valid).toBe(true);
  const replay = studio.player.exportReplay()!;
  studio.player.stop();
  expect(save.disabled).toBe(false);
  expect(studio.getPlayOptions().offsetB).toBe(1);

  const replayInput = analysis.querySelector('input[type=file]')!;
  Object.defineProperty(replayInput, 'files', {
    value: [new File([JSON.stringify(replay)], 'recording.json')], configurable: true,
  });
  replayInput.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(studio.player.getMode()).toBe('replay'));
  studio.store.setPlayOptions({ offsetB: -1, mirror: true, speed: 'SONIC', tapSeVolume: 3 });
  expect(studio.getPlayOptions()).toMatchObject({ offsetB: 0, mirror: false, speed: 'SONIC', tapSeVolume: 3 });
  expect(studio.player.exportReplay()?.options).toMatchObject({ offsetB: 0, mirror: false, speed: replay.options.speed });
  studio.setMode('play');
  expect(studio.getPlayOptions()).toMatchObject({ offsetB: -1, mirror: true });
  studio.store.setPlayOptions({ mirror: false });

  studio.store.setPlayOptions({ offsetB: 0 });
  studio.store.setDrawerTab('analytics');
  studio.stepFrame(hitMs / (1000 / 60), {
    frame: hitMs / (1000 / 60), touch: { lanesMask: 1, pressMask: 1 }, air: {},
  }, false);
  await vi.waitFor(() => expect(analysis.querySelector('[data-testid="analytics-mean-ms"]')!.textContent)
    .toContain('close to 0 ms'));
  expect(histogram.hidden).toBe(false);
  studio.store.setDrawerTab(null);
});
