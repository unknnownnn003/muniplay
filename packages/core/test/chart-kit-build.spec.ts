import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
// @ts-expect-error plain script
import { lockCharts, lockOutput } from '../../../scripts/chart-kit/kit-io.mjs';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'chart-kit-lock-')); });
afterEach(() => rm(dir, { recursive: true }));

it('lets one build at a time write to a folder', async () => {
  const unlock = await lockOutput(dir);
  await expect(lockOutput(dir)).rejects.toThrow('Another build');
  await unlock();
  await (await lockOutput(dir))();
  expect(await readdir(dir)).toEqual([]);
});

it('keeps sealing and assembling apart and marks the kit unfinished', async () => {
  const charts = join(dir, 'charts');
  await mkdir(charts);
  await writeFile(join(dir, 'VERSION.json'), '{}');
  const assembling = await lockOutput(dir);
  await expect(lockCharts(charts)).rejects.toThrow('Another build');
  expect(await readdir(dir)).toContain('VERSION.json');
  await assembling();
  const sealing = await lockCharts(charts);
  await expect(lockOutput(dir)).rejects.toThrow('Another build');
  await sealing();
  expect(await readdir(dir)).toEqual(['charts']);
});
