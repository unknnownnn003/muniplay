import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const AUDIT_DIR = resolve('test-results/visual-audit');

test.describe('06 — UX Polish, Hotkey Safety, Docked Drawer & Visual Audit Capture', () => {
  test('flexes stage on desktop drawer open, syncs transport time on stepFrame, protects Space in PLAY mode, and captures after-01..04 screenshots', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    mkdirSync(AUDIT_DIR, { recursive: true });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(async () => {
      await window.__MUNIPLAY__!.readyPromise;
      await window.__MUNIPLAY__!.loadDemo('prism-calibration');
    });

    // 1. Verify the status toast covers neither the field nor the HUD panels
    const toastBox = await page.locator('.stage-status-toast').boundingBox();
    expect(toastBox).not.toBeNull();
    // Below the arcade HUD panels and right of the field
    const stageBox = (await page.locator('.stage-viewport').boundingBox())!;
    expect(toastBox!.y).toBeGreaterThan(stageBox.y + stageBox.height * 0.75);
    expect(toastBox!.x).toBeGreaterThan(stageBox.x + stageBox.width * 0.75);

    // 2. Capture after-01: Prism Calibration mid-play (seek near 15.5s, step 30 frames so particles, popups, COMBO gold, & transport time are live)
    await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.setMode('autoplay');
      api.player.seek(15500);
      for (let f = 931; f <= 960; f++) {
        api.stepFrame(f, undefined, f >= 954);
      }
    });
    // Transport time MUST update accurately on stepFrame (never frozen at 00:00.00!)
    const timeText1 = await page.locator('[data-testid="transport-time"]').textContent();
    expect(timeText1).not.toContain('00:00.00 /');
    await page.screenshot({
      path: resolve(AUDIT_DIR, 'after-01-stage-prism-midplay.png'),
      fullPage: false,
    });

    // 3. Measure full-width stage before opening drawer, then open Options drawer -> stage MUST flex ~380px narrower
    const stageClosedBox = await page.locator('[data-testid="stage-viewport"]').boundingBox();
    expect(stageClosedBox).not.toBeNull();

    // Load Hyperion 120 and step mid-climax (~26.0s, frame 1560)
    await page.evaluate(async () => {
      const api = window.__MUNIPLAY__!;
      await api.loadDemo('hyperion-120', 'c2s');
      api.setMode('autoplay');
      api.player.seek(25500);
      for (let f = 1531; f <= 1560; f++) {
        api.stepFrame(f, undefined, f >= 1554);
      }
    });

    // Open Options drawer -> desktop flex sibling shrinks stage viewport without overlapping right IR tower
    await page.locator('[data-testid="drawer-trigger-options"]').click();
    await expect(page.locator('[data-testid="studio-drawer"]')).toHaveAttribute('data-open', 'true');
    await page.waitForTimeout(260);
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.resize();
      window.__MUNIPLAY__!.player.renderNow();
    });

    const stageOpenBox = await page.locator('[data-testid="stage-viewport"]').boundingBox();
    expect(stageOpenBox).not.toBeNull();
    expect(stageClosedBox!.width - stageOpenBox!.width).toBeGreaterThanOrEqual(340);

    // Transport time on Hyperion 120 must also reflect ~26s (not 00:00.00)
    const timeText2 = await page.locator('[data-testid="transport-time"]').textContent();
    expect(timeText2).toContain('00:26.');

    await page.screenshot({
      path: resolve(AUDIT_DIR, 'after-02-options-drawer-open.png'),
      fullPage: false,
    });

    // 4. Capture Analytics with no manual hits.
    await page.locator('[data-testid="drawer-trigger-analytics"]').click();
    await expect(page.getByTestId('analytics-mean-ms')).toBeVisible();
    await expect(page.locator('.timing-histogram')).toBeHidden();
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.renderNow();
    });
    await page.screenshot({
      path: resolve(AUDIT_DIR, 'after-03-analytics-histogram.png'),
      fullPage: false,
    });

    // 5. Open Charts drawer -> capture after-04
    await page.getByTestId('official-charts-quick').click();
    await page.locator('[data-testid="drawer-trigger-charts"]').click();
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.renderNow();
    });
    await page.screenshot({
      path: resolve(AUDIT_DIR, 'after-04-charts-loader.png'),
      fullPage: false,
    });

    // Close drawer before testing PLAY-mode hotkey safety
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="studio-drawer"]')).toHaveAttribute('data-open', 'false');

    // 6. Verify Space NEVER pauses active PLAY mode (Space is Air), while Escape pauses cleanly
    await page.evaluate(async () => {
      const api = window.__MUNIPLAY__!;
      api.setMode('play');
      api.player.stop();
      await api.player.play();
    });

    const stateBeforeSpace = await page.evaluate(() => window.__MUNIPLAY__!.player.getState());
    expect(stateBeforeSpace).toBe('playing');

    await page.keyboard.press('Space');
    const stateAfterSpace = await page.evaluate(() => window.__MUNIPLAY__!.player.getState());
    expect(stateAfterSpace).toBe('playing');

    // Pressing O/L during active PLAY mode must NOT open drawers mid-song
    await page.keyboard.press('KeyO');
    await expect(page.locator('[data-testid="studio-drawer"]')).toHaveAttribute('data-open', 'false');

    // Pressing Escape pauses cleanly
    await page.keyboard.press('Escape');
    const stateAfterEsc = await page.evaluate(() => window.__MUNIPLAY__!.player.getState());
    expect(stateAfterEsc).toBe('paused');

    expect(errors).toEqual([]);
  });
});
