import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
// @ts-expect-error plain script
import { lockOutput } from '../../../scripts/chart-kit/kit-io.mjs';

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
