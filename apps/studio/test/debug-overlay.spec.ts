// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../src/store.js';

afterEach(() => {
  window.__MUNIPLAY__?.player.pause();
  document.body.replaceChildren();
  delete window.__MUNIPLAY__;
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shares recent playback samples with the report and only writes changed overlay text', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const { player, element, store, readyPromise, stepFrame } = window.__MUNIPLAY__!;
  await readyPromise;

  const diagnostics = vi.fn();
  Object.defineProperty(element, 'setDiagnostics', { value: diagnostics });
  store.setDrawerTab('options');
  document.querySelector<HTMLButtonElement>('[data-testid="opt-categories"] [data-value="display"]')!.click();
  const toggle = document.querySelector<HTMLButtonElement>('[data-testid="performance-debug-overlay"]')!;
  const gpuTiming = document.querySelector<HTMLButtonElement>('[data-testid="performance-gpu-timing"]')!;
  const overlay = document.querySelector<HTMLElement>('[data-testid="stage-debug-overlay"]')!;
  const text = overlay.firstElementChild!.firstChild!;
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(new StudioStore().getState().debugOverlay).toBe(false);
  expect(overlay.hidden).toBe(true);
  expect(overlay.getAttribute('aria-hidden')).toBe('true');
  expect(overlay.tabIndex).toBe(-1);

  toggle.click();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(new StudioStore().getState().debugOverlay).toBe(true);
  expect(diagnostics.mock.calls).toEqual([[true]]);
  gpuTiming.click();
  expect(diagnostics.mock.calls).toEqual([[true]]);
  store.setLocale('en');
  expect(toggle.getAttribute('aria-label')).toBe('Show performance during play');

  const intervals = vi.spyOn(window, 'setInterval');
  let now = performance.now();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const baseline = player.getTelemetry();
  let presentHz = 52;
  let rafHz = 60;
  const telemetry = vi.spyOn(player, 'getTelemetry').mockImplementation(() => ({
    ...baseline, rafHz, presentHz, frameP95Ms: 20, longFrameRatio: 0.1,
    cpuFrameMs: 4, hudCpuMs: 2, hudWidth: 1280, hudHeight: 720, hudHz: 23, chromiumMajor: 99,
    renderer: {
      ...baseline.renderer, adapter: 'ARM Mali-G78', renderWidth: 960, renderHeight: 540,
      msaaSamples: 0, gpuFrameMs: null,
    },
    clock: { ...baseline.clock, lastPhaseErrorMs: -2.5 },
  }));
  const observer = new MutationObserver(() => {});
  observer.observe(overlay, { characterData: true, childList: true, subtree: true });
  await player.play();
  expect(overlay.hidden).toBe(false);
  const update = (elapsedMs: number, frame: number) => {
    now += elapsedMs;
    stepFrame(frame, undefined, false);
    return observer.takeRecords();
  };
  expect(update(0, 1)).toHaveLength(1);
  expect(text.textContent?.split('\n')).toEqual([
    '52/60 FPS/rAF · Chromium 99',
    'C/H/G 4.0/2.0/--ms',
    'HUD 1280×720 23Hz',
  ]);
  expect(update(499, 2)).toHaveLength(0);
  expect(update(500, 3)).toHaveLength(0);
  expect(telemetry).toHaveBeenCalledTimes(1);
  expect(update(1, 4)).toHaveLength(0);
  expect(telemetry).toHaveBeenCalledTimes(2);
  presentHz = 0.71;
  rafHz = 0.72;
  expect(update(1400, 5)).toHaveLength(1);
  expect(overlay.firstElementChild!.firstChild).toBe(text);
  expect(text.textContent).toContain('0.71/0.72 FPS');

  toggle.click();
  expect(overlay.hidden).toBe(true);
  expect(new StudioStore().getState().debugOverlay).toBe(false);
  expect(diagnostics.mock.calls).toEqual([[true]]);
  gpuTiming.click();
  expect(diagnostics.mock.calls).toEqual([[true], [false]]);
  presentHz = 46;
  expect(update(1000, 6)).toHaveLength(0);
  expect(text.textContent).toContain('0.71/0.72 FPS');
  expect(intervals).not.toHaveBeenCalled();
  player.pause();
  const count = telemetry.mock.calls.length;
  expect(update(1000, 7)).toHaveLength(0);
  expect(telemetry).toHaveBeenCalledTimes(count);

  const report = document.querySelector<HTMLTextAreaElement>('[data-testid="performance-report"]')!;
  report.closest('details')!.open = true;
  report.closest('details')!.dispatchEvent(new Event('toggle'));
  expect(report.value).toContain('Present rate  46.0 Hz');
  expect(report.value).toContain('HUD resolution  1280×720 / 23.0 Hz');
  expect(report.value).toContain('Audio clock error  -2.50 ms');
  observer.disconnect();
});
