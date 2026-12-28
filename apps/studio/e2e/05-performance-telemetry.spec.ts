import { expect, test } from '@playwright/test';

test.describe('05 — Performance Telemetry on Demo 3 (Hyperion 120, 3,000 Judges)', () => {
  test('measures real browser step + WebGL2 render telemetry with drawCalls <= 25 and 0 GPU alloc churn', async ({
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

    // Load Demo 3 (Hyperion 120) via the Charts drawer UI
    await page.getByTestId('official-charts-quick').click();
    await page.locator('[data-testid="drawer-trigger-charts"]').click();
    await page.getByTestId('show-demo-charts').click();
    await page.locator('[data-testid="load-demo-hyperion-120"]').click();
    await expect(page.locator('[data-testid="header-song-title"]')).toHaveText('Hyperion 120');
    await page.keyboard.press('Escape');

    // Measure 120 dense climax frames (step + full WebGL2 render) in real Chromium
    const perf = await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      const chart = api.getChart()!;
      api.setMode('autoplay');

      // Warm up 10 rendered frames at dense mid-chart timestamp (~35s)
      const startFrame = Math.floor(35000 / (1000 / 60));
      api.player.seek(35000);
      for (let w = 0; w < 10; w++) {
        api.stepFrame(startFrame + w, undefined, true);
      }

      const allocBefore = api.getTelemetry().renderer.resourceAllocCount;
      const stepTimes: number[] = [];
      const renderTimes: number[] = [];
      let maxDrawCalls = 0;
      let maxActiveNotes = 0;
      let maxRibbonQuads = 0;

      const SAMPLE_FRAMES = 60;
      for (let i = 0; i < SAMPLE_FRAMES; i++) {
        const f = startFrame + 10 + i;
        const t0 = performance.now();
        api.stepFrame(f, undefined, false);
        const t1 = performance.now();
        api.player.renderNow(f * (1000 / 60));
        const t2 = performance.now();

        stepTimes.push(t1 - t0);
        renderTimes.push(t2 - t1);

        const rTel = api.getTelemetry().renderer;
        if (rTel.drawCalls > maxDrawCalls) maxDrawCalls = rTel.drawCalls;
        if (rTel.activeNotes > maxActiveNotes) maxActiveNotes = rTel.activeNotes;
        if (rTel.activeRibbonQuads > maxRibbonQuads) maxRibbonQuads = rTel.activeRibbonQuads;
      }

      const allocAfter = api.getTelemetry().renderer.resourceAllocCount;
      stepTimes.sort((a, b) => a - b);
      renderTimes.sort((a, b) => a - b);
      const pct = (arr: number[], p: number) =>
        arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];

      return {
        judgeCount: chart.judgeCounts.all,
        backend: api.getTelemetry().renderer.backend,
        stepMeanMs: stepTimes.reduce((a, b) => a + b, 0) / stepTimes.length,
        stepP95Ms: pct(stepTimes, 0.95),
        renderMeanMs: renderTimes.reduce((a, b) => a + b, 0) / renderTimes.length,
        renderP95Ms: pct(renderTimes, 0.95),
        maxDrawCalls,
        maxActiveNotes,
        maxRibbonQuads,
        allocDelta: allocAfter - allocBefore,
      };
    });

    expect(perf.judgeCount).toBe(3000);
    expect(perf.backend).toBe('webgl2');
    expect(perf.maxDrawCalls).toBeGreaterThan(0);
    expect(perf.maxDrawCalls).toBeLessThanOrEqual(25);
    expect(perf.maxActiveNotes).toBeGreaterThan(0);
    expect(perf.allocDelta).toBe(0);
    // SimulationEngine frame step stays fast even under parallel headless workers
    expect(perf.stepMeanMs).toBeLessThan(3.0);
    expect(perf.stepP95Ms).toBeLessThan(20.0);
    // Software-rasterized SwiftShader 1920x1080 4x MSAA WebGL2 render stays bounded without stalls
    expect(perf.renderP95Ms).toBeLessThan(250.0);
    expect(errors).toEqual([]);
  });
});
