import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error plain script
import { lockCharts, lockOutput } from '../../../scripts/chart-kit/kit-io.mjs';
import { createKitServer } from '../../../scripts/chart-kit/serve.mjs';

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

it('serves song details and passes the socket address to the key handler', async () => {
  const song = JSON.stringify({ id: '0042' });
  await mkdir(join(dir, 'songs'));
  await writeFile(join(dir, 'songs', '0042.json'), song);
  const handleKey = vi.fn(async () => new Response(null, { status: 403 }));
  const server = createKitServer({ root: dir, handleKey });

  async function request(url: string) {
    const incoming = {
      url, method: 'GET', headers: { 'x-forwarded-for': '192.0.2.1' }, socket: { remoteAddress: '127.0.0.1' },
    } as IncomingMessage;
    const body: Buffer[] = [];
    const response = new PassThrough();
    const writeHead = vi.fn((_status: number) => response);
    response.on('data', (chunk) => body.push(chunk));
    const finished = once(response, 'finish');
    server.emit('request', incoming, Object.assign(response, { writeHead }) as unknown as ServerResponse);
    await finished;
    return { status: writeHead.mock.calls[0][0], body: Buffer.concat(body).toString('utf8') };
  }

  expect(await request('/songs/0042.json')).toEqual({ status: 200, body: song });
  expect(await request('/api/chart-key?id=0042_03&revision=1')).toMatchObject({ status: 403 });
  expect(handleKey).toHaveBeenCalledExactlyOnceWith(expect.any(Request), '127.0.0.1');
});
