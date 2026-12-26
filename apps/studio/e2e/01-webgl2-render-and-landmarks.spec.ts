import { expect, test } from '@playwright/test';

test.describe('01 — WebGL2 Render, Zero Console Errors & CAMERA_MOTION_0 Landmarks', () => {
  test('renders non-empty WebGL2 playfield with zero errors and exact 1920x1080 landmarks', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(async () => {
      await window.__MUNIPLAY__!.readyPromise;
      await window.__MUNIPLAY__!.loadDemo('prism-calibration');
    });

    // Seek into an active note region so notes, deck, barlines, and sky are all visible
    await page.evaluate(() => {
      window.__MUNIPLAY__!.player.seek(2400);
      window.__MUNIPLAY__!.player.renderNow(2400);
    });

    const telemetry = await page.evaluate(() => window.__MUNIPLAY__!.getTelemetry());
    expect(telemetry.renderer.backend).toBe('webgl2');
    expect(telemetry.renderer.drawCalls).toBeGreaterThan(0);
    expect(telemetry.renderer.drawCalls).toBeLessThanOrEqual(25);

    // Direct WebGL2 framebuffer readback via synchronous render + gl.readPixels
    const pixelSample = await page.evaluate(() => window.__MUNIPLAY__!.sampleCanvasPixels());
    expect(pixelSample.backend).toBe('webgl2');
    expect(pixelSample.width).toBeGreaterThan(300);
    expect(pixelSample.height).toBeGreaterThan(200);
    expect(pixelSample.nonBlackPixels).toBeGreaterThan(100);
    expect(pixelSample.uniqueColors).toBeGreaterThan(6);

    // Real Chromium composited screenshot of the stage viewport
    const stagePng = await page.locator('[data-testid="stage-viewport"]').screenshot();
    expect(stagePng.byteLength).toBeGreaterThan(4000);

    // Verify all 7 canonical 1920x1080 CAMERA_MOTION_0 projection landmarks (<= 0.01 px)
    const landmarks = await page.evaluate(() => {
      const api = window.__MUNIPLAY__!;
      return {
        judgeCenter: api.projectLandmark(0, 0, -65, 1920, 1080),
        judgeLeft: api.projectLandmark(-32, 0, -65, 1920, 1080),
        judgeRight: api.projectLandmark(32, 0, -65, 1920, 1080),
        judgeAirH5: api.projectLandmark(0, 15.574, -65, 1920, 1080),
        spawnFar: api.projectLandmark(0, 0, -550, 1920, 1080),
        jointFar: api.projectLandmark(0, 0, -600, 1920, 1080),
        wallLeft: api.projectLandmark(-32, 0, -460, 1920, 1080),
        wallRight: api.projectLandmark(32, 0, -460, 1920, 1080),
      };
    });

    expect(Math.abs(landmarks.judgeCenter.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.judgeCenter.y - 1000.24)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.judgeLeft.x - 373.54)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.judgeLeft.y - 1000.24)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.judgeRight.x - 1546.46)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.judgeRight.y - 1000.24)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.judgeAirH5.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.judgeAirH5.y - 732.43)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.spawnFar.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.spawnFar.y - 137.17)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.jointFar.x - 960.0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.jointFar.y - 120.3)).toBeLessThanOrEqual(0.01);

    expect(Math.abs(landmarks.wallLeft.x - 818.89)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.wallLeft.y - 175.71)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.wallRight.x - 1101.11)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(landmarks.wallRight.y - 175.71)).toBeLessThanOrEqual(0.01);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
