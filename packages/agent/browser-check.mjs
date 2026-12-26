// Optional separate gate after building packages/player and packages/agent.
// All module requests are fulfilled from local build outputs, without a server.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';

const browser = await chromium.launch(process.argv[2] ? { channel: process.argv[2] } : {});
try {
  const page = await browser.newPage();
  const origin = 'http://agent.invalid';
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<script type="importmap">{"imports":{"@muniplay/core":"/core/dist/index.js","@muniplay/renderer":"/renderer/dist/index.js"}}</script><canvas></canvas>',
    });
    if (!/^\/(core|player|renderer|agent)\/dist\/[\w/-]+\.js$/.test(url.pathname)) return route.abort();
    return route.fulfill({
      path: 'packages' + url.pathname,
      contentType: 'text/javascript',
    });
  });
  await page.goto(origin);
  for (const hz of [60, 120]) {
    const { expected, ...input } = fixture(hz);
    const actual = await page.evaluate(async ({ source, playOptions, actions }) => {
      const { MuniPlayer } = await import('/player/dist/player.js');
      const { detectAndParseChart } = await import('@muniplay/core');
      const { Environment } = await import('/agent/dist/headless.js');
      const player = new MuniPlayer(document.querySelector('canvas'), {
        backend: 'canvas2d', mode: 'play', playOptions, enableKeyboard: false, enableCanvasPointer: false,
      });
      const chart = detectAndParseChart(source);
      await player.load(chart);
      const env = new Environment(chart, { playOptions });
      const events = [];
      for (const a of actions) {
        const step = env.step(a);
        const i = env.lastInput;
        const manual = player.stepFrame(i.frame, i, false);
        if (JSON.stringify(step.judgeEvents) !== JSON.stringify(manual.judgeEvents)) {
          throw new Error('player events diverged at ' + i.frame);
        }
        for (const j of manual.judgeEvents) events.push({ ...j });
      }
      const result = JSON.stringify({ events, snapshot: player.getSnapshot() });
      player.destroy();
      return result;
    }, input);
    assert.deepEqual(JSON.parse(actual), JSON.parse(JSON.stringify(expected)));
    console.log(hz + ' Hz OK, ' + expected.events.length + ' events');
  }
} finally {
  await browser.close();
}
