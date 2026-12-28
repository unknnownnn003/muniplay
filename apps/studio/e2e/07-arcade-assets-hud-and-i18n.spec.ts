import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const SHOWCASE_DIR = resolve('test-results/arcade-showcase');
const ASSET_MANIFEST = resolve('apps/studio/public/game-assets/manifest.json');

interface HudRegionSample {
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  readonly topLeftNamePlate: number;
  readonly topCenterGauge: number;
  readonly topRightSongCard: number;
  readonly leftWingCharaPenguin: number;
}

/**
 * Helper: opens the Charts drawer, clicks the official chart difficulty pill,
 * waits for the chart to finish loading into MuniPlay Studio, and closes the drawer.
 */
async function loadOfficialViaUi(
  page: import('@playwright/test').Page,
  musicId: string,
  diffId: number,
  expectedStageId: string,
): Promise<void> {
  const drawer = page.locator('[data-testid="studio-drawer"]');
  const isOpen = (await drawer.getAttribute('data-open')) === 'true';
  if (!isOpen) {
    await page.getByTestId('official-charts-quick').click();
    await page.locator('[data-testid="drawer-trigger-charts"]').click();
    await expect(drawer).toHaveAttribute('data-open', 'true');
  } else {
    await page.locator('[data-testid="drawer-tab-charts"]').click();
  }

  const pill = page.locator(`[data-testid="load-official-${musicId}-${diffId}"]`);
  await expect(pill).toBeVisible();
  await pill.click();

  await page.waitForFunction(
    ([mid, did]) => {
      const api = window.__MUNIPLAY__;
      if (!api) return false;
      const meta = api.getActiveChartMeta();
      return meta.isOfficial === true && meta.musicId === mid && meta.officialDiffId === did;
    },
    [musicId, diffId] as const,
    { timeout: 15_000 },
  );

  // Close drawer so the 16:9 arcade stage is completely unobstructed
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveAttribute('data-open', 'false');
  await page.waitForTimeout(260);

  // Verify stage ID matched the official song's extracted stage
  const activeStage = await page.evaluate(() => {
    const api = window.__MUNIPLAY__!;
    api.player.resize();
    api.player.renderNow();
    return api.player.getStageId();
  });
  expect(activeStage).toBe(expectedStageId);
}

/**
 * Helper: seeks 600ms before `targetMs` in autoplay mode and steps 36 frames (600ms)
 * forward so hit flipbooks, particles, keybeams, ExTap bursts, and JudgePos popups are live.
 * Returns telemetry delta proving drawCalls <= 25 and resourceAllocDelta === 0.
 */
async function stepToDenseFrame(
  page: import('@playwright/test').Page,
  targetMs: number,
): Promise<{
  readonly drawCalls: number;
  readonly maxDrawCalls: number;
  readonly resourceAllocDelta: number;
  readonly combo: number;
  readonly score: number;
  readonly cleared: boolean;
}> {
  return page.evaluate((ms) => {
    const api = window.__MUNIPLAY__!;
    api.setMode('autoplay');
    const preMs = Math.max(0, ms - 600);
    api.player.seek(preMs);
    api.player.renderNow(preMs);

    const allocBefore = api.getTelemetry().renderer.resourceAllocCount;
    const startFrame = Math.floor((preMs * 60) / 1000);
    const endFrame = Math.floor((ms * 60) / 1000);

    let maxDrawCalls = 0;
    for (let f = startFrame + 1; f <= endFrame; f++) {
      // Render the last 14 frames so hit flipbooks, particles, and combo bounce advance organically
      const shouldRender = f >= endFrame - 13;
      api.stepFrame(f, undefined, shouldRender);
      if (shouldRender) {
        const dc = api.getTelemetry().renderer.drawCalls;
        if (dc > maxDrawCalls) maxDrawCalls = dc;
      }
    }

    const tel = api.getTelemetry().renderer;
    const snap = api.getSnapshot()!;
    return {
      drawCalls: tel.drawCalls,
      maxDrawCalls,
      resourceAllocDelta: tel.resourceAllocCount - allocBefore,
      combo: snap.combo,
      score: snap.score,
      cleared: snap.cleared,
    };
  }, targetMs);
}

test.describe('07 — Arcade Assets, 2D Surfboard HUD, Bilingual i18n & Official 1080p Showcase', () => {
  test('verifies zh-CN/en toggle, 4-quadrant Surfboard HUD pixels, 4 official charts at 1080p, and AJC clear banner', async ({
    page,
  }) => {
    test.skip(!existsSync(ASSET_MANIFEST), 'Requires a local game asset pack');
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    mkdirSync(SHOWCASE_DIR, { recursive: true });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'language', { get: () => 'zh-CN' });
    });
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);

    // -------------------------------------------------------------------------
    // (a) Browser-selected Chinese ('zh-CN') UI + live bilingual toggle ('zh-CN' <-> 'en')
    // -------------------------------------------------------------------------
    const initialLang = await page.evaluate(() => ({
      htmlLang: document.documentElement.lang,
      storeLocale: window.__MUNIPLAY__!.store.getState().locale,
      playerLocale: window.__MUNIPLAY__!.player.getLocale(),
      hasAssetPack: window.__MUNIPLAY__!.getAssetPack() !== null,
      officialCount: window.__MUNIPLAY__!.getOfficialCatalog().length,
    }));
    expect(initialLang.htmlLang).toBe('zh-CN');
    expect(initialLang.storeLocale).toBe('zh-CN');
    expect(initialLang.playerLocale).toBe('zh-CN');
    expect(initialLang.hasAssetPack).toBe(true);
    expect(initialLang.officialCount).toBeGreaterThanOrEqual(8);

    // Verify Chinese labels in header before toggling
    await expect(page.locator('[data-testid="drawer-trigger-options"]')).toContainText('设置');
    await expect(page.locator('[data-testid="official-charts-quick"]')).toContainText('选曲');
    await expect(page.locator('[data-testid="theater-toggle"]')).toContainText('隐藏操作栏');

    // Toggle to English ('en')
    await page.locator('[data-testid="locale-switch"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('[data-testid="drawer-trigger-options"]')).toContainText('Settings');
    await expect(page.locator('[data-testid="official-charts-quick"]')).toContainText('Songs');
    await expect(page.locator('[data-testid="theater-toggle"]')).toContainText('Hide controls');
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getLocale())).toBe('en');

    // Toggle back to Chinese ('zh-CN')
    await page.locator('[data-testid="locale-switch"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.locator('[data-testid="drawer-trigger-options"]')).toContainText('设置');
    await expect(page.locator('[data-testid="official-charts-quick"]')).toContainText('选曲');
    expect(await page.evaluate(() => window.__MUNIPLAY__!.player.getLocale())).toBe('zh-CN');

    // -------------------------------------------------------------------------
    // (b) Load [3030] チュウニペンギンのテーマ MASTER on Stage 000012 (CHUNITHM Mate)
    //     & Verify 2D Surfboard Arcade HUD pixels across all 4 regions
    // -------------------------------------------------------------------------
    await loadOfficialViaUi(page, '3030', 3, '000012');

    // Step into dense gameplay (Tap + ExTap + Hold + Slide + Air + AirCrush)
    const mateStats = await stepToDenseFrame(page, 110_000);
    expect(mateStats.maxDrawCalls).toBeGreaterThan(0);
    expect(mateStats.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(mateStats.resourceAllocDelta).toBe(0);
    expect(mateStats.combo).toBeGreaterThan(200);
    expect(mateStats.score).toBeGreaterThan(400_000);

    // Sample mp-hud-canvas inside <muni-player> Shadow DOM across all 4 Surfboard HUD quadrants
    const hudSample = await page.evaluate((): HudRegionSample => {
      const el = window.__MUNIPLAY__!.element;
      const hudCanvas = el.shadowRoot?.querySelector('canvas.mp-hud-canvas') as HTMLCanvasElement | null;
      if (!hudCanvas) {
        return {
          width: 0,
          height: 0,
          visible: false,
          topLeftNamePlate: 0,
          topCenterGauge: 0,
          topRightSongCard: 0,
          leftWingCharaPenguin: 0,
        };
      }
      const style = getComputedStyle(hudCanvas);
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        parseFloat(style.opacity) > 0 &&
        hudCanvas.width > 0 &&
        hudCanvas.height > 0;

      const ctx = hudCanvas.getContext('2d');
      if (!ctx || !visible) {
        return {
          width: hudCanvas.width,
          height: hudCanvas.height,
          visible,
          topLeftNamePlate: 0,
          topCenterGauge: 0,
          topRightSongCard: 0,
          leftWingCharaPenguin: 0,
        };
      }

      const w = hudCanvas.width;
      const h = hudCanvas.height;
      const countOpaque = (nx0: number, ny0: number, nx1: number, ny1: number): number => {
        const x0 = Math.max(0, Math.floor(nx0 * w));
        const y0 = Math.max(0, Math.floor(ny0 * h));
        const rw = Math.max(1, Math.min(w - x0, Math.floor((nx1 - nx0) * w)));
        const rh = Math.max(1, Math.min(h - y0, Math.floor((ny1 - ny0) * h)));
        const data = ctx.getImageData(x0, y0, rw, rh).data;
        let opaque = 0;
        for (let i = 3; i < data.length; i += 16) {
          if (data[i] > 20) opaque++;
        }
        return opaque;
      };

      return {
        width: w,
        height: h,
        visible,
        // Top-Left NamePlate (0..480, 0..170 in 1920x1080)
        topLeftNamePlate: countOpaque(0.0, 0.0, 0.25, 0.16),
        // Top-Center Mate Clear Gauge frame (560..1360, 0..190)
        topCenterGauge: countOpaque(0.29, 0.0, 0.71, 0.18),
        // Top-Right Song Jacket / Level card (1360..1920, 0..190)
        topRightSongCard: countOpaque(0.71, 0.0, 1.0, 0.18),
        // Left-Wing Character & Penguin Avatar (0..380, 500..1080)
        leftWingCharaPenguin: countOpaque(0.0, 0.46, 0.2, 1.0),
      };
    });

    expect(hudSample.visible).toBe(true);
    expect(hudSample.width).toBeGreaterThanOrEqual(960);
    expect(hudSample.height).toBeGreaterThanOrEqual(540);
    expect(hudSample.topLeftNamePlate).toBeGreaterThan(200);
    expect(hudSample.topCenterGauge).toBeGreaterThan(400);
    expect(hudSample.topRightSongCard).toBeGreaterThan(200);
    expect(hudSample.leftWingCharaPenguin).toBeGreaterThan(300);

    // -------------------------------------------------------------------------
    // (c1) Screenshot 01: [3030] MASTER on Stage 000012 (Full Studio 1920x1080)
    // -------------------------------------------------------------------------
    await expect(page.locator('.stage-status-toast')).toHaveAttribute('data-visible', 'false', {
      timeout: 10000,
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '01-mate-3030-master.png'),
      fullPage: false,
    });

    // -------------------------------------------------------------------------
    // (c2) Screenshot 02: Pure 1920x1080 Theater Mode Arcade Screen
    // -------------------------------------------------------------------------
    await page.locator('[data-testid="theater-toggle"]').click();
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'true');
    await page.waitForTimeout(220);
    await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.player.resize();
      api.player.renderNow();
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '02-mate-3030-theater-1080p.png'),
      fullPage: false,
    });

    // Exit theater mode cleanly
    await page.keyboard.press('Escape');
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'false');
    await page.waitForTimeout(220);
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.resize();
      window.__MUNIPLAY__!.player.renderNow();
    });

    // -------------------------------------------------------------------------
    // (c6 — run now while [3030] MASTER is already loaded!)
    // Step 3030 MASTER to completion -> 1,010,000 SSS+ AJC + CLEAR + ALL JUSTICE banner
    // -------------------------------------------------------------------------
    const ajcReport = await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.setMode('autoplay');
      const report = api.stepToEnd(2, 60);
      // Step 28 post-finish frames so the ALL JUSTICE spring banner opens and settles at full scale
      const baseFrame = Math.ceil(report.snapshot.curFrame);
      for (let i = 1; i <= 28; i++) {
        api.stepFrame(baseFrame + i, undefined, i === 1 || i === 28);
      }
      return {
        report,
        finalSnap: api.getSnapshot()!,
      };
    });

    expect(ajcReport.report.resourceAllocDelta).toBe(0);
    expect(ajcReport.report.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(ajcReport.finalSnap.finished).toBe(true);
    expect(ajcReport.finalSnap.cleared).toBe(true);
    expect(ajcReport.finalSnap.score).toBe(1_010_000);
    expect(ajcReport.finalSnap.rank).toBe('SSS+');
    expect(ajcReport.finalSnap.lamp).toBe('AJC');

    // Enter theater mode for crystal-clear full-1080p ALL JUSTICE Clear Banner showcase capture
    await page.locator('[data-testid="theater-toggle"]').click();
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'true');
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      api.player.resize();
      api.player.renderNow();
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '06-all-justice-clear-banner.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#app')).toHaveAttribute('data-theater', 'false');
    await page.waitForTimeout(200);

    // -------------------------------------------------------------------------
    // (c3) Screenshot 03: [2999] Melodiniq ULTIMA on Stage 000510 (Mines + AirCrush Rainbone)
    // -------------------------------------------------------------------------
    await loadOfficialViaUi(page, '2999', 4, '000510');
    const meloStats = await stepToDenseFrame(page, 162_250);
    expect(meloStats.maxDrawCalls).toBeGreaterThan(0);
    expect(meloStats.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(meloStats.resourceAllocDelta).toBe(0);
    await expect(page.locator('.stage-status-toast')).toHaveAttribute('data-visible', 'false', {
      timeout: 10000,
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '03-melodiniq-ultima-mines-aircrush.png'),
      fullPage: false,
    });

    // -------------------------------------------------------------------------
    // (c4) Screenshot 04: [2846] Tru'nembra MASTER on Stage 000052 (Dense Cross-Hand Slides + AirSlides)
    // -------------------------------------------------------------------------
    await loadOfficialViaUi(page, '2846', 3, '000052');
    const trunStats = await stepToDenseFrame(page, 128_250);
    expect(trunStats.maxDrawCalls).toBeGreaterThan(0);
    expect(trunStats.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(trunStats.resourceAllocDelta).toBe(0);
    await expect(page.locator('.stage-status-toast')).toHaveAttribute('data-visible', 'false', {
      timeout: 10000,
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '04-trunembra-master-slides.png'),
      fullPage: false,
    });

    // -------------------------------------------------------------------------
    // (c5) Screenshot 05: [2400] LAMIA MASTER on Stage 000009 (CHUNITHM SUN — AirHold + ExTap)
    // -------------------------------------------------------------------------
    await loadOfficialViaUi(page, '2400', 3, '000009');
    const lamiaStats = await stepToDenseFrame(page, 128_750);
    expect(lamiaStats.maxDrawCalls).toBeGreaterThan(0);
    expect(lamiaStats.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(lamiaStats.resourceAllocDelta).toBe(0);
    await expect(page.locator('.stage-status-toast')).toHaveAttribute('data-visible', 'false', {
      timeout: 10000,
    });
    await page.screenshot({
      path: resolve(SHOWCASE_DIR, '05-lamia-master-airhold.png'),
      fullPage: false,
    });

    expect(errors).toEqual([]);
  });
});
