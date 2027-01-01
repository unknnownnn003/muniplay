import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { chromium, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';

const run = promisify(execFile);
const CHART = ['BPM\t0\t0\t120', 'MET\t0\t0\t4\t4', ...[0, 96, 192, 288].map((tick) => `TAP\t1\t${tick}\t4\t4`)].join('\n');

test('exports a part of a chart with the chosen size and settings', async ({}, info) => {
  const chart = info.outputPath('chart.c2s'), out = info.outputPath('clip.mp4');
  await writeFile(chart, CHART);
  const browser = existsSync(chromium.executablePath()) ? ['--browser', chromium.executablePath()] : [];
  const { stdout } = await run(process.execPath, ['scripts/export-video.mjs', '--chart', chart, '--out', out, ...browser,
    '--from', '1.5', '--to', '2.5', '--size', '320x240', '--fps', '20', '--settings', '{"player":{"playbackRate":0.5}}']);
  expect(JSON.parse(stdout)).toMatchObject({ file: out, width: 320, height: 240, fps: 20, durationMs: 2000, audioCodec: 'aac' });

  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(await readFile(out)) });
  const video = (await input.getPrimaryVideoTrack())!, audio = (await input.getPrimaryAudioTrack())!;
  const stats = await video.computePacketStats();
  expect(stats.packetCount).toBe(40);
  expect(await video.computeDuration()).toBeCloseTo(2, 2);
  expect(await audio.computeDuration()).toBeCloseTo(2, 1);
});
