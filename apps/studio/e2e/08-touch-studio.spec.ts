import { JudgeGrade, SPACE } from '@muniplay/core';
import { DEFAULT_TOUCH_AIR_OPTIONS, getTouchAirBeamY } from '@muniplay/player';
import { createCameraMatrices, projectWorldToScreen } from '@muniplay/renderer';
import { expect, test } from '@playwright/test';

function expectClose(value: number, target: number) {
  expect(Math.abs(value - target)).toBeLessThan(0.08);
}

for (const [width, height, touch, dpr] of [
  [844, 390, true, 2.75], [915, 412, true, 1.5], [1024, 768, true, 2],
  [1280, 800, true, 2], [800, 1280, true, 2], [390, 844, true, 3], [1920, 1080, false, 1],
] as const) {
  test.describe(`${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr });

    test('keeps the field and overlays in a centered 16:9 frame through quality changes', async ({ page }) => {
      await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
      await page.goto('/');
      await page.evaluate(async () => {
        const studio = window.__MUNIPLAY__!;
        await studio.readyPromise;
        studio.store.setTheaterMode(true);
      });

      const frame = page.getByTestId('stage-frame');
      if (height > width && width <= 600) {
        await expect(page.getByTestId('portrait-rotate-hint')).toBeVisible();
        await expect(frame).toBeHidden();
      } else {
        await expect(frame).toBeVisible();
      }
      for (const quality of ['high', 'medium', 'low', 'minimal'] as const) {
        await page.evaluate(quality => {
          window.__MUNIPLAY__!.store.setQuality(quality);
        }, quality);
        const { area, box, canvases } = await frame.evaluate(el => {
          const player = el.querySelector('muni-player')!;
          return {
            area: el.parentElement!.getBoundingClientRect().toJSON(),
            box: el.getBoundingClientRect().toJSON(),
            canvases: [...player.shadowRoot!.querySelectorAll('canvas')].map(canvas => ({
              bounds: canvas.getBoundingClientRect().toJSON(),
              width: canvas.width, height: canvas.height,
            })),
          };
        });
        const expectedWidth = Math.min(width, height * 16 / 9);
        expectClose(box.width, expectedWidth);
        expectClose(box.height, expectedWidth * 9 / 16);
        expectClose(box.x - area.x, (width - box.width) / 2);
        expectClose(box.y - area.y, (height - box.height) / 2);
        for (const canvas of canvases) {
          expect(canvas.bounds).toEqual(box);
          expect(canvas.width * 9).toEqual(canvas.height * 16);
        }
      }
    });
  });
}

test.describe('landscape controls', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('receives ten contacts, releases them independently and reports a system cancel once', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(async () => {
      const { readyPromise, player } = window.__MUNIPLAY__!;
      await readyPromise;
      await player.play();
    });
    await expect(page.locator('#app')).toHaveAttribute('data-playing', 'true');
    const frame = (await page.getByTestId('stage-frame').boundingBox())!;
    const camera = createCameraMatrices();
    const points = Array.from({ length: 10 }, (_, id) => {
      const p = projectWorldToScreen(SPACE.FIELD_X_MIN + (id + 0.5) * SPACE.LANE_WIDTH,
        0, SPACE.Z_JUDGE, frame.width, frame.height, camera.viewProj);
      return { x: frame.x + p.x, y: frame.y + p.y, id };
    });
    const client = await page.context().newCDPSession(page);
    const read = () => page.evaluate(() => {
      const { player } = window.__MUNIPLAY__!;
      return { ...player.getTouchContactStats(), lanes: player.getInputHub().getLanesMask() };
    });

    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    expect(await read()).toEqual({ current: 10, peak: 10, interruptions: 0, lanes: 0x3ff });
    for (let current = 9; current > 0; current--) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [points[current]] });
      expect(await read()).toEqual({ current, peak: 10, interruptions: 0, lanes: (1 << current) - 1 });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    expect(await read()).toEqual({ current: 0, peak: 10, interruptions: 0, lanes: 0 });

    const toast = page.locator('.stage-status-toast');
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    expect(await read()).toEqual({ current: 0, peak: 10, interruptions: 1, lanes: 0 });
    await expect(toast).not.toHaveText(/多指触控中断/);
    await page.getByTestId('touch-pause').tap();
    await expect(toast).toHaveText(/多指触控中断/);
    await expect(toast).toHaveAttribute('data-visible', 'true');

    await page.getByTestId('drawer-trigger-options').tap();
    await page.getByTestId('drawer-tab-input').tap();
    const touchTest = page.getByTestId('touch-test-surface');
    await touchTest.scrollIntoViewIfNeeded();
    const pad = (await touchTest.boundingBox())!;
    const testPoints = points.map(({ id }) => ({
      x: pad.x + pad.width * (0.1 + 0.2 * (id % 5)),
      y: pad.y + pad.height * (id < 5 ? 0.3 : 0.7), id,
    }));
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: testPoints });
    await expect(page.getByTestId('touch-test-stats')).toHaveText('当前 10 · 最多 10 · 中断 1 次');
    expect((await read()).lanes).toBe(0);
    await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(page.getByTestId('touch-test-stats')).toHaveText('当前 0 · 最多 10 · 中断 2 次');

    await page.evaluate(async () => {
      const { player } = window.__MUNIPLAY__!;
      await player.play();
      player.pause();
    });
    await expect(toast).toHaveAttribute('data-visible', 'false');
  });

  test('previews touch AIR bands, persists the sliders and restores the defaults', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    const settings = () => page.evaluate(() => window.__MUNIPLAY__!.player.getTouchAirOptions());
    const defaults = await settings();
    await page.getByTestId('drawer-trigger-options').tap();
    await page.getByTestId('drawer-tab-input').tap();
    const scheme = page.getByTestId('opt-touch-scheme');
    await expect(scheme).toHaveValue('stroke');
    await scheme.selectOption('classic');
    const slider = page.getByTestId('opt-touch-air-range');
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    const preview = page.getByTestId('stage-air-preview');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(preview).toHaveAttribute('data-visible', 'true');
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
    const saved = await settings();
    expect(saved.rangePercent).toBeGreaterThan(defaults.rangePercent);
    expect(saved.startPercent).toBe(defaults.startPercent);
    const frameBox = (await page.getByTestId('stage-frame').boundingBox())!;
    const overlayBox = (await preview.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) expectClose(overlayBox[key], frameBox[key]);
    expect(await preview.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
    await page.mouse.up();
    await expect(preview).toHaveAttribute('data-visible', 'false');

    await page.reload();
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    expect(await settings()).toEqual(saved);
    await page.getByTestId('drawer-trigger-options').tap();
    await page.getByTestId('drawer-tab-input').tap();
    await expect(scheme).toHaveValue('classic');
    await page.getByTestId('opt-touch-air-reset').tap();
    expect(await settings()).toEqual(defaults);
    await page.getByTestId('opt-touch-scheme-reset').tap();
    await expect(scheme).toHaveValue('stroke');
    await expect(slider).toBeHidden();
  });

  test('judges a CDP touch stroke by default and switches to Classic beams', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    const airFrame = await page.evaluate(async () => {
      const studio = window.__MUNIPLAY__!;
      await studio.readyPromise;
      studio.setMode('play');
      const chart = await studio.player.load({
        text: 'BPM\t0\t0\t120\nTAP\t1\t0\t8\t1\nAIR\t1\t0\t8\t1\tTAP\tDEF\nTAP\t2\t0\t8\t1',
        format: 'c2s', filename: 'touch-trial.c2s',
      }, null);
      return chart.judgeTicks.find(tick => tick.category === 'AIR')!.frame;
    });
    const drawer = page.getByTestId('drawer-trigger-options');
    const scheme = page.getByTestId('opt-touch-scheme');
    await drawer.tap();
    await page.getByTestId('opt-search').fill('轻划');
    await page.getByTestId('opt-input-touch').tap();
    await expect(page.getByTestId('drawer-tab-input')).toHaveAttribute('aria-selected', 'true');
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getTouchStrokeOptions())).toMatchObject({ minTravelMm: 3 });
    await expect(scheme).toHaveValue('stroke');
    await expect(page.getByTestId('opt-touch-travel')).toBeVisible();
    await expect(page.getByTestId('opt-touch-air-start')).toBeHidden();
    await page.getByTestId('opt-touch-calibrate').press('Space');
    const calibration = page.getByRole('dialog', { name: '校准屏幕尺寸' });
    await expect(calibration).toBeVisible();
    const bar = (await calibration.locator('.touch-calibration-bar').boundingBox())!;
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(844);
    await page.getByTestId('opt-touch-calibration-width').press('ArrowLeft');
    await page.getByTestId('opt-touch-calibration-save').press('Space');
    await expect(calibration).toBeHidden();
    await expect(page.getByText('已校准', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.__MUNIPLAY__!.store.getState().touchJudgement.cssPxPerMm)).toBeGreaterThan(0);
    await page.keyboard.press('Escape');

    const field = () => page.getByTestId('stage-frame').boundingBox();
    const point = (box: NonNullable<Awaited<ReturnType<typeof field>>>) => {
      const camera = createCameraMatrices();
      const pos = projectWorldToScreen(SPACE.FIELD_X_MIN + 8.5 * SPACE.LANE_WIDTH,
        0, SPACE.Z_JUDGE, box.width, box.height, camera.viewProj);
      return { x: box.x + pos.x, y: box.y + pos.y };
    };
    const setInputFrame = (frame: number) => page.evaluate(frame => {
      // Keep durations real: a stroke is judged over the interval it covers.
      const origin = performance.now();
      window.__MUNIPLAY__!.player.getInputHub().setPerfTimeToFrame(ms => frame + (ms - origin) * 0.06);
    }, frame);
    const step = (frame: number) => page.evaluate(frame => {
      const { player } = window.__MUNIPLAY__!;
      const hub = player.getInputHub();
      for (const sample of hub.drainEvents(frame)) player.stepFrame(sample.frame, sample, false);
      player.stepFrame(frame, hub.sampleCurrentState(frame));
    }, frame);
    const client = await page.context().newCDPSession(page);
    const start = point((await field())!);
    await step(airFrame - 8);
    await setInputFrame(airFrame - 2);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await setInputFrame(airFrame - 0.25);
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, y: start.y - 40 }] });
    await step(airFrame + 1);
    await setInputFrame(airFrame + 2);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await step(airFrame + 2);
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getJudgeHistory()))
      .toContainEqual(expect.objectContaining({ noteKind: 'AIR', grade: JudgeGrade.JUSTICE_HEAVEN }));

    await drawer.tap();
    await page.getByTestId('drawer-tab-input').tap();
    await scheme.selectOption('classic');
    await expect(scheme).toHaveValue('classic');
    await expect(page.getByTestId('opt-touch-travel')).toBeHidden();
    await expect(page.getByTestId('opt-touch-air-start')).toBeVisible();
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getTouchStrokeOptions())).toBe(false);
    await page.keyboard.press('Escape');
    const classicField = (await field())!;
    const classicStart = point(classicField);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [classicStart] });
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ ...classicStart,
        y: classicField.y + getTouchAirBeamY(DEFAULT_TOUCH_AIR_OPTIONS, 6) * classicField.height - 2 }],
    });
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getInputHub().getAirMask())).toBe(63);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  });

  test('scrolls options, starts from the demo picker, pauses, and reaches result actions', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    const shell = page.locator('#app');
    await shell.evaluate(el => el.style.setProperty('--safe-right', '48px'));
    await page.getByTestId('drawer-trigger-options').tap();
    const categories = page.getByTestId('opt-categories');
    await categories.locator('[data-value="display"]').tap();
    const drawerBody = page.locator('.drawer-body');
    await drawerBody.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await drawerBody.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const search = page.getByTestId('opt-search');
    const drawerBox = (await drawerBody.boundingBox())!;
    const searchBox = (await search.boundingBox())!;
    expect(searchBox.y).toBeGreaterThanOrEqual(drawerBox.y);
    expect(searchBox.y + searchBox.height).toBeLessThan(drawerBox.y + drawerBox.height);
    await page.getByTestId('drawer-tab-charts').tap();
    await page.getByTestId('show-demo-charts').tap();
    await page.getByTestId('show-demo-formats').tap();
    await page.getByTestId('load-demo-prism-c2s').tap();
    await expect(shell).toHaveAttribute('data-theater', 'true');
    const pause = page.getByTestId('touch-pause');
    await expect(pause).toHaveAttribute('data-side', 'left');
    const frame = await page.getByTestId('stage-frame').boundingBox();
    const target = await pause.boundingBox();
    expect(frame && target && target.x >= 0 && target.x + target.width <= frame.x).toBe(true);
    await pause.tap();
    await expect(shell).toHaveAttribute('data-theater', 'false');
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getState())).toBe('paused');
    await shell.evaluate(el => el.style.setProperty('--safe-right', '0px'));
    await page.getByTestId('transport-play').tap();
    await expect(shell).toHaveAttribute('data-theater', 'true');
    await expect(pause).toHaveAttribute('data-side', 'right');

    await page.evaluate(() => {
      const studio = window.__MUNIPLAY__!;
      studio.player.pause();
      studio.stepToEnd();
      studio.store.setTheaterMode(true);
      studio.player.showResult();
    });
    const actions = page.locator('.stage-result-actions');
    await expect(actions).toBeVisible();
    await actions.getByRole('button').first().tap();
    await expect(actions.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
    await actions.getByRole('button').last().tap();
    await expect(page.getByTestId('studio-drawer')).toHaveAttribute('data-open', 'true');
  });
});

test.describe('portrait workbench', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US' });

  test('keeps song selection, settings, overview and language available in portrait', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    await expect(page.getByText('Rotate to landscape to play')).toBeVisible();
    await expect(page.getByTestId('portrait-song').getByRole('heading')).toHaveText('Prism Calibration');
    await expect(page.getByTestId('portrait-song-picker')).toBeVisible();
    await expect(page.getByTestId('portrait-overview')).toBeEnabled();
    await page.getByTestId('portrait-song-picker').tap();
    await expect(page.getByRole('dialog', { name: 'Choose a song' }).getByRole('searchbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('portrait-song-picker')).toBeFocused();
    await expect(page.getByTestId('transport-play')).toBeHidden();
    const overview = page.getByTestId('chart-overview-open');
    await expect(overview).toHaveText('Chart overview');
    const settings = page.getByTestId('drawer-trigger-options');
    await settings.tap();
    const drawer = page.getByTestId('studio-drawer');
    await expect(page.getByTestId('drawer-tab-options')).toBeFocused();
    await expect(page.getByTestId('drawer-tab-options')).toHaveCSS('outline-style', 'none');
    await expect.poll(async () => (await drawer.boundingBox())?.width).toBe(390);

    const title = page.getByTestId('song-picker-title');
    await title.tap();
    await expect(page.getByRole('dialog', { name: 'Choose a song' }).getByRole('searchbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await expect(drawer).toHaveAttribute('inert', '');

    await page.getByTestId('locale-switch').tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await page.getByTestId('official-charts-quick').tap();
    await page.getByTestId('drawer-trigger-charts').tap();
    await expect(page.getByTestId('pick-files-btn')).toHaveText('导入文件');
    await expect(page.getByTestId('pick-folder-btn')).toHaveText('导入文件夹');
    await page.getByTestId('show-demo-charts').tap();
    await page.getByTestId('show-demo-formats').tap();
    await page.getByTestId('load-demo-prism-sus').tap();
    await expect.poll(() => page.evaluate(() => window.__MUNIPLAY__!.getActiveChartMeta().format)).toBe('sus');
    await page.reload();
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    expect(await page.evaluate(() => window.__MUNIPLAY__!.getActiveChartMeta().format)).toBe('sus');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await page.getByTestId('portrait-overview').tap();
    await expect(page.locator('.chart-overview[open]')).toBeVisible();
  });
});

test.describe('tablet without container units', () => {
  test.use({ viewport: { width: 1280, height: 865 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1.5 });

  test('fits and maps the field through drawer, deck and theater transitions', async ({ page }) => {
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (property: string, value?: string) => {
        if (value === '1cqw' || value === '1cqh') return false;
        return value === undefined ? supports(property) : supports(property, value);
      };
    });
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(async () => {
      await window.__MUNIPLAY__!.readyPromise;
      window.__MUNIPLAY__!.store.setDebugOverlay(true);
      const style = document.getElementById('app')!.style;
      style.setProperty('--safe-top', '12px');
      style.setProperty('--safe-right', '32px');
      style.setProperty('--safe-bottom', '18px');
      style.setProperty('--safe-left', '16px');
    });

    const frame = page.getByTestId('stage-frame');
    const verifyFrame = async (theater: boolean) => {
      const area = (await page.getByTestId('stage-viewport').boundingBox())!;
      const bounds = (await frame.boundingBox())!;
      const top = theater ? 12 : 0;
      const bottom = theater ? 18 : 0;
      const width = Math.min(area.width - 48, (area.height - top - bottom) * 16 / 9);
      expectClose(bounds.width, width);
      expectClose(bounds.height, width * 9 / 16);
      expectClose(bounds.x, area.x + Math.min(area.width - 32 - width, Math.max(16, (area.width - width) / 2)));
      expectClose(bounds.y, area.y + Math.min(area.height - bottom - bounds.height,
        Math.max(top, (area.height - bounds.height) / 2)));
      return bounds;
    };
    await expect.poll(() => frame.evaluate(el => el.parentElement!.style.getPropertyValue('--stage-width')))
      .toBe('1280px');
    const initial = await verifyFrame(false);
    await page.getByTestId('drawer-trigger-options').tap();
    await expect.poll(() => frame.evaluate(el => el.parentElement!.style.getPropertyValue('--stage-width')))
      .toBe('900px');
    await verifyFrame(false);
    await page.evaluate(() => {
      const { store } = window.__MUNIPLAY__!;
      store.setTouchDeckVisible(true);
      store.setDrawerTab(null);
    });
    await expect(page.getByTestId('studio-touch-deck')).toBeVisible();
    await expect.poll(() => frame.evaluate(el => el.parentElement!.style.getPropertyValue('--stage-width')))
      .toBe('1280px');
    const withDeck = await verifyFrame(false);
    expect(withDeck.height).toBeLessThan(initial.height);

    await page.getByTestId('transport-play').tap();
    await expect(page.locator('#app')).toHaveAttribute('data-playing', 'true');
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'false');
    await page.getByTestId('transport-play').tap();
    await page.evaluate(() => window.__MUNIPLAY__!.store.setTouchDeckVisible(false));
    await page.getByTestId('transport-play').tap();
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'true');
    const pause = page.getByTestId('touch-pause');
    await expect(pause).toHaveAttribute('data-side', 'top');
    const field = await verifyFrame(true);
    const button = (await pause.boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(field.y);
    const overlay = page.getByTestId('stage-debug-overlay');
    const overlayText = overlay.locator('.stage-debug-text');
    await expect(overlayText).toContainText('P95');
    await expect(overlayText).toHaveAttribute('data-layout', 'bar');
    const overlayBounds = (await overlayText.boundingBox())!;
    expect(overlayBounds.y + overlayBounds.height).toBeLessThanOrEqual(field.y);
    expect(overlayBounds.x + overlayBounds.width).toBeLessThan(button.x);

    const camera = createCameraMatrices();
    const lane = 7;
    const point = projectWorldToScreen(SPACE.FIELD_X_MIN + (lane + 0.5) * SPACE.LANE_WIDTH,
      0, SPACE.Z_JUDGE, field.width, field.height, camera.viewProj);
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: field.x + point.x, y: field.y + point.y }],
    });
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getInputHub().getLanesMask())).toBe(1 << lane);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(overlayText).toHaveAttribute('data-layout', 'corner');
    expect(await overlayText.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      return getComputedStyle(el).pointerEvents === 'none' && !!target?.closest('muni-player') &&
        !el.contains(target);
    })).toBe(true);
    await pause.tap();
    await expect(overlay).toBeHidden();
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'false');
    await expect(async () => { await verifyFrame(false); }).toPass({ timeout: 5000 });
  });
});
