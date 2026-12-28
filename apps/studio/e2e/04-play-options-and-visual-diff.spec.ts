import { expect, test } from '@playwright/test';

test.describe('04 — Play Options Drawer Live Wiring & WebGL2 Visual Diff', () => {
  test('applies Speed SONIC, Mirror, FieldColor -5, FieldWall 16, JudgePos 3, FieldInfo BORDER_SSS, TrackSkip SSS+ with visible frame diff', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(async () => {
      await window.__MUNIPLAY__!.readyPromise;
      await window.__MUNIPLAY__!.loadDemo('prism-calibration');
    });

    // Position playhead mid-chart where notes & field deck are prominent
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.seek(3500);
      window.__MUNIPLAY__!.player.renderNow(3500);
    });

    const beforePixels = await page.evaluate(() => window.__MUNIPLAY__!.sampleCanvasPixels());
    const beforePng = await page.locator('[data-testid="stage-viewport"]').screenshot();

    // Open Options Drawer via UI button
    await page.locator('[data-testid="drawer-trigger-options"]').click();
    await expect(page.locator('[data-testid="studio-drawer"]')).toHaveAttribute('data-open', 'true');

    // 1. Speed -> SONIC
    await page.locator('[data-testid="opt-speed-sonic"]').click();

    // 2. Mirror -> ON
    await page.locator('[data-testid="opt-mirror"]').click();

    const categories = page.getByTestId('opt-categories');
    await categories.locator('[data-value="display"]').click();
    // 3. Field Color -> -5
    await page.locator('[data-testid="opt-field-color"]').fill('-5');
    await page.locator('[data-testid="opt-field-color"]').dispatchEvent('input');

    // 4. Field Wall -> 16
    await page.locator('[data-testid="opt-field-wall"]').fill('16');
    await page.locator('[data-testid="opt-field-wall"]').dispatchEvent('input');

    await categories.locator('[data-value="timing"]').click();
    // 5. Judge Pos -> 3 (天 Sky)
    await page.locator('[data-testid="opt-judge-pos"] button[data-value="3"]').click();

    // 6. Field Info -> BORDER_SSS
    await page.locator('[data-testid="opt-field-info"]').selectOption('BORDER_SSS');

    await categories.locator('[data-value="play"]').click();
    // 7. Track Skip -> SSS+
    await page.locator('[data-testid="opt-track-skip"]').selectOption('SSS+');

    const search = page.getByTestId('opt-search');
    await search.fill('mirror');
    await expect(page.getByTestId('opt-mirror')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await expect(page.getByTestId('studio-drawer')).toHaveAttribute('data-open', 'true');

    // Compare the same unobstructed stage after closing the drawer.
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="studio-drawer"]')).toHaveAttribute('data-open', 'false');

    // Verify all PlayOptions & Renderer states updated live
    const state = await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.player.renderNow(3500);
      return {
        opts: api.getPlayOptions(),
        fieldInfoMode: api.player.getFieldInfoMode(),
      };
    });

    expect(state.opts.speed).toBe('SONIC');
    expect(state.opts.mirror).toBe(true);
    expect(state.opts.fieldColorLevel).toBe(-5);
    expect(state.opts.fieldWallLevel).toBe(16);
    expect(state.opts.judgePosIndex).toBe(3);
    expect(state.opts.trackSkip).toBe('SSS+');
    expect(state.fieldInfoMode).toBe('BORDER_SSS');

    // Verify real WebGL2 visual frame changed (FieldColor -5 + FieldWall 16 + Mirror + SONIC)
    const afterPixels = await page.evaluate(() => window.__MUNIPLAY__!.sampleCanvasPixels());
    const afterPng = await page.locator('[data-testid="stage-viewport"]').screenshot();

    expect(Buffer.compare(beforePng, afterPng)).not.toBe(0);
    expect(afterPixels.avgLuma).not.toBeCloseTo(beforePixels.avgLuma, 1);

    // Verify TrackSkip SSS+ actually triggers in PLAY mode once misses drop ceiling < 1,009,000
    const skipped = await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.setMode('play');
      api.player.stop();
      // Advance 600 frames with zero input -> multiple misses -> ceiling drops below 1,009,000
      for (let f = 0; f <= 600; f += 2) {
        api.stepFrame(f, { frame: f, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);
      }
      return api.getSnapshot()!.trackSkipped;
    });
    expect(skipped).toBe(true);
    expect(errors).toEqual([]);
  });
});
