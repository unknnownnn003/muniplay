import { SPACE } from '@muniplay/core';
import { createCameraMatrices, projectWorldToScreen } from '@muniplay/renderer';
import { expect, test } from '@playwright/test';

function expectClose(value: number, target: number) {
  expect(Math.abs(value - target)).toBeLessThan(0.08);
}

for (const [width, height, touch, dpr] of [
  [844, 390, true, 2.75], [915, 412, true, 1.5], [1024, 768, true, 2],
  [390, 844, true, 3], [1920, 1080, false, 1],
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
      if (height > width) {
        await expect(page.getByText('请横屏')).toBeVisible();
        await expect(frame).toBeHidden();
      }
      for (const quality of ['high', 'medium', 'low'] as const) {
        await page.evaluate(quality => {
          window.__MUNIPLAY__!.element.setQuality(quality);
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
    await expect(toast).not.toHaveText(/系统手势打断/);
    await page.getByTestId('touch-pause').tap();
    await expect(toast).toHaveText(/系统手势打断/);
    await expect(toast).toHaveAttribute('data-visible', 'true');

    await page.getByTestId('drawer-trigger-options').tap();
    await page.getByTestId('drawer-tab-input').tap();
    const pad = (await page.getByTestId('touch-test-surface').boundingBox())!;
    const testPoints = points.map(({ id }) => ({
      x: pad.x + pad.width * (0.1 + 0.2 * (id % 5)),
      y: pad.y + pad.height * (id < 5 ? 0.3 : 0.7), id,
    }));
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: testPoints });
    await expect(page.getByTestId('touch-test-stats')).toHaveText('当前 10 · 本次最多 10 · 被系统打断 1 次');
    expect((await read()).lanes).toBe(0);
    await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(page.getByTestId('touch-test-stats')).toHaveText('当前 0 · 本次最多 10 · 被系统打断 2 次');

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
    await page.getByTestId('opt-touch-air-reset').tap();
    expect(await settings()).toEqual(defaults);
  });

  test('scrolls options, starts from the demo picker, pauses, and reaches result actions', async ({ page }) => {
    await page.route('**/game-assets/manifest.json', route => route.fulfill({ status: 404 }));
    await page.goto('/');
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);
    const shell = page.locator('#app');
    await shell.evaluate(el => el.style.setProperty('--safe-right', '48px'));
    await page.getByTestId('drawer-trigger-options').tap();
    const drawerBody = page.locator('.drawer-body');
    await drawerBody.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await drawerBody.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.getByTestId('drawer-tab-charts').tap();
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
