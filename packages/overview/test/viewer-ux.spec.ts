// @vitest-environment jsdom
import { parseC2s } from '@muniplay/core';
import { InputHub, KeyboardAdapter, MuniPlayer, defineMuniPlayer, type MuniPlayerElement } from '@muniplay/player';
import { MIN_FIELD_ASPECT, computeOpticalViewport, createCameraMatrices, projectWorldToScreen, updateCameraMatrices } from '@muniplay/renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStepper } from '../../../scripts/chart-kit/sdk/stepper.js';
import { viewerText } from '../../../scripts/chart-kit/sdk/viewer-text.js';
import { DEFAULT_VIEWER_SETTINGS, readViewerSettings } from '../../../scripts/chart-kit/sdk/viewer-settings.js';
import { ChartViewer } from '../../../scripts/chart-kit/sdk/viewer.js';
import { paintChartOverview, planOverviewPng } from '../src/export.js';
import { OverviewModel } from '../src/model.js';
import { DEFAULT_OVERVIEW_LAYERS } from '../src/panel.js';
import { OverviewSprites } from '../src/sprites.js';
import { themePalette } from '../src/theme.js';
import { ChartOverviewView } from '../src/view.js';

const HEADER = 'RESOLUTION\t384\nBPM_DEF\t180\t180\t180\t180\nMET\t0\t0\t4\t4\nBPM\t0\t0\t180\n';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('defaults to the flat note skin, updated Chinese labels, and 3D judgement range settings', () => {
  expect(DEFAULT_VIEWER_SETTINGS.skin).toBe('flat');
  expect(DEFAULT_VIEWER_SETTINGS.judgeRanges).toEqual({
    enabled: false, ground: true, flick: true, air: true, mine: true, opacity: 0.9,
  });
  expect(readViewerSettings({})).toMatchObject({
    skin: 'flat',
    judgeRanges: { enabled: false, ground: true, flick: true, air: true, mine: true, opacity: 0.9 },
  });
  expect(readViewerSettings({
    skin: 'official',
    judgeRanges: { enabled: true, ground: true, flick: false, air: true, mine: false, opacity: 0.7 },
  })).toMatchObject({
    skin: 'official',
    judgeRanges: { enabled: true, ground: true, flick: false, air: true, mine: false, opacity: 0.7 },
  });

  const zhViewer = viewerText('zh-CN');
  expect(zhViewer.preview).toBe('实时预览');
  expect(zhViewer.guideSe).toBe('正解音');
  expect(zhViewer.judgeRanges).toBe('显示判定区间');

  const host = document.createElement('div');
  document.body.append(host);
  const view = new ChartOverviewView(host, { chart: parseC2s(`${HEADER}TAP\t0\t0\t4\t4`) });
  const select = host.firstElementChild!.shadowRoot!.querySelector<HTMLSelectElement>('.overview-skin-select select')!;
  expect(select.value).toBe('flat');
  view.destroy();

  // Verify ChartViewer renders '实时预览', '正解音', and 3D judgement range controls in settings
  const viewerHost = document.createElement('div');
  document.body.append(viewerHost);
  const viewer = new ChartViewer(viewerHost, {
    baseUrl: '/kit',
    keyUrl: '/api/key',
    locale: 'zh-CN',
    musicUrl: () => null,
  });
  const shadow = viewerHost.firstElementChild!.shadowRoot!;
  const previewTab = shadow.querySelector<HTMLButtonElement>('[data-view="preview"]')!;
  expect(previewTab.textContent).toBe('实时预览');

  shadow.querySelectorAll<HTMLButtonElement>('.transport .btn.icon')[0].click();
  const sheet = shadow.querySelector<HTMLElement>('.sheet')!;
  expect(sheet.textContent).toContain('正解音');
  expect(sheet.textContent).not.toContain('引导音');

  const judgeSwitch = sheet.querySelector<HTMLInputElement>('[data-setting="judge-ranges"]')!;
  expect(judgeSwitch.checked).toBe(false);
  judgeSwitch.checked = true;
  judgeSwitch.dispatchEvent(new Event('change'));
  expect(viewer.getSettings().judgeRanges.enabled).toBe(true);
  expect(sheet.textContent).toContain('区间类型');
  expect(sheet.textContent).toContain('区间强度');
  viewer.destroy();
});

it('keeps all 16 lanes and outer rails inside the frustum under fit-field aspect framing', () => {
  const portrait = computeOpticalViewport(780, 1688, 'fit-field');
  expect(portrait.aspect).toBeCloseTo(MIN_FIELD_ASPECT, 4);
  expect(portrait.width).toBe(780);
  // Larger optical height than locked-16-9 (439px -> 619px, +41% taller & wider playable lanes)
  const locked = computeOpticalViewport(780, 1688, 'locked-16-9');
  expect(portrait.height).toBeGreaterThan(locked.height * 1.35);

  const cam = createCameraMatrices(portrait.aspect);
  updateCameraMatrices(cam, portrait.aspect);
  const leftRail = projectWorldToScreen(-36, 0, -65, portrait.width, portrait.height, cam.viewProj);
  const rightRail = projectWorldToScreen(36, 0, -65, portrait.width, portrait.height, cam.viewProj);
  expect(leftRail.ndcX).toBeGreaterThan(-1);
  expect(rightRail.ndcX).toBeLessThan(1);

  const wide = computeOpticalViewport(2560, 1080, 'fit-field');
  expect(wide).toMatchObject({ x: 0, y: 0, width: 2560, height: 1080 });
});

it('disables global keyboard and canvas-pointer capture in autoplay mode and respects Shadow DOM inputs', () => {
  const hub = new InputHub();
  const kb = new KeyboardAdapter(hub);
  kb.attach();

  // Typing inside a Shadow DOM <input> must NOT be hijacked when retargeted at window
  const shadowHost = document.createElement('div');
  const shadow = shadowHost.attachShadow({ mode: 'open' });
  const input = document.createElement('input');
  shadow.append(input);
  document.body.append(shadowHost);

  const ev = new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true, cancelable: true, composed: true });
  input.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(false);
  kb.dispose();

  // <muni-player mode="autoplay" enable-keyboard="false" enable-canvas-pointer="false"> (used by ChartViewer)
  // must not block window keys or set inline touchAction: none
  defineMuniPlayer();
  const el = document.createElement('muni-player') as MuniPlayerElement;
  el.setAttribute('mode', 'autoplay');
  el.setAttribute('enable-keyboard', 'false');
  el.setAttribute('enable-canvas-pointer', 'false');
  document.body.append(el);
  const canvas = el.shadowRoot!.querySelector<HTMLCanvasElement>('.mp-canvas')!;
  expect(canvas.style.touchAction ?? '').toBe('');

  const pageKey = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
  window.dispatchEvent(pageKey);
  expect(pageKey.defaultPrevented).toBe(false);
  el.remove();

  // Interactive <muni-player> captures gameplay keys when focused outside inputs
  const playEl = document.createElement('muni-player') as MuniPlayerElement;
  document.body.append(playEl);
  const playKey = new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true, cancelable: true });
  window.dispatchEvent(playKey);
  expect(playKey.defaultPrevented).toBe(true);
  playEl.remove();
});

it('scales PNG in-column labels with export resolution and packs single-row wide horizontal charts adaptively', () => {
  const chart110 = parseC2s(HEADER + Array.from({ length: 110 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  const chart64 = parseC2s(HEADER + Array.from({ length: 64 }, (_, bar) => `TAP\t${bar}\t0\t4\t4`).join('\n'));
  // Even if on-screen view uses 1 measure/col on narrow mobile, exported PNG packs measures adaptively into 1 wide row
  const plan110 = planOverviewPng(new OverviewModel(chart110, 1), 8, false, false);
  const plan64 = planOverviewPng(new OverviewModel(chart64, 1), 8, false, false);

  expect(plan110.grid.rows).toBe(1);
  expect(plan64.grid.rows).toBe(1);
  expect(plan110.columns.length).toBeLessThan(35);
  expect(plan64.columns.length).toBeLessThan(26);
  // Shorter chart packs fewer measures per column than longer chart so both land as wide horizontal rectangles (~1.75–2.25)
  const avgMeasures110 = 110 / plan110.columns.length;
  const avgMeasures64 = 64 / plan64.columns.length;
  expect(avgMeasures110).toBeGreaterThan(avgMeasures64);
  const aspect110 = plan110.grid.width / (plan110.grid.height + plan110.header);
  const aspect64 = plan64.grid.width / (plan64.grid.height + plan64.header);
  expect(aspect110).toBeGreaterThan(1.7);
  expect(aspect64).toBeGreaterThan(1.7);

  // Verify DrawArea labelScale makes bar numbers scale proportionally with bitmap.scale instead of cancelling 1/scale
  const transforms: number[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    let mA = 1;
    const state: Record<string, unknown> = { font: '', textAlign: 'start' };
    return new Proxy(state, {
      get: (target, key: string) => {
        if (key in target) return target[key];
        if (key === 'setTransform') return (a: number) => { mA = a; };
        if (key === 'scale') return (sx: number) => { mA *= sx; };
        if (key === 'save') return () => { state._saved = mA; };
        if (key === 'restore') return () => { mA = Number(state._saved ?? 1); };
        if (key === 'measureText') return (t: string) => ({ width: t.length * 7 });
        if (key === 'fillText') return () => { transforms.push(mA); };
        return () => {};
      },
      set: (target, key: string, val) => { target[key] = val; return true; },
    }) as unknown as CanvasRenderingContext2D;
  });

  const smallChart = new OverviewModel(parseC2s(`${HEADER}TAP\t0\t0\t4\t4\nTAP\t1\t0\t8\t4`), 2);
  const plan2x = { ...planOverviewPng(smallChart, 8, false, false, undefined, false), header: 0 };
  const plan4x = { ...plan2x, bitmap: { scale: 4, width: plan2x.grid.width * 4, height: plan2x.grid.height * 4 } };

  transforms.length = 0;
  paintChartOverview(smallChart, DEFAULT_OVERVIEW_LAYERS, new OverviewSprites(), plan2x);
  const scaleAt2x = transforms[0];

  transforms.length = 0;
  paintChartOverview(smallChart, DEFAULT_OVERVIEW_LAYERS, new OverviewSprites(), plan4x);
  const scaleAt4x = transforms[0];

  // Doubling export scale from 2x to 4x doubles physical text pixels (previously froze at 1.0!)
  expect(scaleAt2x).toBeGreaterThan(2.5);
  expect(scaleAt4x).toBeCloseTo(scaleAt2x * 2, 3);

  // Light theme detection for PNG legend contrast
  expect(themePalette({ surface: '#ffffff', colorScheme: 'light' }).isLight).toBe(true);
  expect(themePalette({ surface: '#121824', colorScheme: 'dark' }).isLight).toBe(false);
});

it('supports in-place fullscreen modes, layered Escape, and never mutates window.history inline', async () => {
  const pushSpy = vi.spyOn(window.history, 'pushState');
  const backSpy = vi.spyOn(window.history, 'back');
  const fsChanges: Array<{ active: boolean; mode: string | null; method: string | null }> = [];

  const container = document.createElement('div');
  document.body.append(container);
  const viewer = new ChartViewer(container, {
    baseUrl: '/kit',
    keyUrl: '/api/key',
    musicUrl: () => null,
    onFullscreenChange: (state) => fsChanges.push(state),
  });

  // Pseudo-fullscreen fallback when Fullscreen API & Popover API are absent in jsdom
  await viewer.enterFullscreen('module');
  expect(viewer.isFullscreen()).toBe(true);
  expect(viewer.getFullscreenMode()).toBe('module');
  expect(fsChanges.at(-1)).toEqual({ active: true, mode: 'module', method: 'pseudo' });

  // Open settings sheet -> first Escape closes settings sheet without exiting fullscreen!
  const shadow = container.firstElementChild!.shadowRoot!;
  const settingsBtn = shadow.querySelectorAll<HTMLButtonElement>('.transport .btn.icon')[0];
  const sheet = shadow.querySelector<HTMLElement>('.sheet')!;
  settingsBtn.click();
  expect(sheet.hidden).toBe(false);

  // Stepper Escape reverts typo without closing settings sheet
  const stepper = createStepper({
    label: 'Speed', value: 10, min: 0, max: 20, less: '-', more: '+', show: String, change: () => {},
  });
  sheet.append(stepper);
  const stepInput = stepper.querySelector('input')!;
  stepInput.value = 'abc';
  stepInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(stepInput.value).toBe('10');
  expect(sheet.hidden).toBe(false);

  // Escape on viewer closes settings sheet while keeping fullscreen active
  shadow.querySelector('.viewer')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(sheet.hidden).toBe(true);
  expect(viewer.isFullscreen()).toBe(true);

  // Next Escape exits pseudo-fullscreen
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(viewer.isFullscreen()).toBe(false);
  expect(fsChanges.at(-1)).toEqual({ active: false, mode: null, method: null });

  // Inline ChartOverviewView settings never mutate host window.history
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const chartHost = document.createElement('div');
  document.body.append(chartHost);
  const inlineView = new ChartOverviewView(chartHost, { chart: parseC2s(`${HEADER}TAP\t0\t0\t4\t4`) });
  const ovRoot = chartHost.firstElementChild!.shadowRoot!;
  const ovDialog = ovRoot.querySelector<HTMLDialogElement>('.overview-settings')!;
  ovDialog.showModal = () => { ovDialog.open = true; };
  ovDialog.close = () => { ovDialog.open = false; };
  ovRoot.querySelector<HTMLButtonElement>('.overview-settings-button')!.click();
  expect(ovDialog.open).toBe(true);
  expect(pushSpy).not.toHaveBeenCalled();
  inlineView.destroy();
  expect(backSpy).not.toHaveBeenCalled();

  viewer.destroy();
});

it('defers inline canvas CSS stamping when MuniPlayer initializes inside a 0x0 hidden container', () => {
  const wrap = document.createElement('div');
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  document.body.append(wrap);
  wrap.getBoundingClientRect = () => ({ width: 0, height: 0 } as DOMRect);

  const mockRenderer = {
    backend: 'canvas2d' as const,
    setChart() {},
    resize() {},
    render() {},
    unprojectPointer: () => ({ rawLane: -1, lane: -1, row: 0 as const, airZone: 0 }),
    getTelemetry: () => ({ backend: 'canvas2d' as const, drawCalls: 0, activeNotes: 0, activeRibbonQuads: 0, resourceAllocCount: 0 }),
    dispose() {},
  };
  const player = new MuniPlayer(canvas, {
    mode: 'autoplay',
    snapCanvasToDevicePixels: true,
    renderer: mockRenderer,
  });
  expect(canvas.style.width).toBe('');
  expect(canvas.style.height).toBe('');

  wrap.getBoundingClientRect = () => ({ width: 720, height: 405 } as DOMRect);
  player.resize();
  expect(canvas.style.width).toBe('720px');
  expect(canvas.style.height).toBe('405px');
  player.destroy();
});
