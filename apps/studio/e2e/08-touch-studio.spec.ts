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
