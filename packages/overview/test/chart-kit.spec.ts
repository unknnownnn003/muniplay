import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
// @ts-expect-error plain script
import { publicCatalog } from '../../../scripts/chart-kit/catalog.mjs';
// @ts-expect-error plain script
import { byteRange, CONTENT_SECURITY_POLICY, createKitServer } from '../../../scripts/chart-kit/serve.mjs';

let root: string;
let url: string;
let server: ReturnType<typeof createKitServer>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'chart-kit-'));
  for (const dir of ['demo', 'charts', 'server', 'music']) await mkdir(join(root, dir));
  await writeFile(join(root, 'demo/index.html'), '<p>demo</p>');
  await writeFile(join(root, 'charts/empty.mck'), '');
  await writeFile(join(root, 'server/keys.mjs'), 'secret');
  await writeFile(join(root, 'music/0001.mp3'), '0123456789');
  server = createKitServer({ root, music: join(root, 'music'), handleKey: async (request: Request) =>
    new Response(new URL(request.url).searchParams.get('id'), { status: 200, headers: { 'Cache-Control': 'no-store' } }) });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((done) => { server.close(done); });
  await rm(root, { recursive: true });
});

it('serves only the public folders, under the policy of the target site', async () => {
  const page = await fetch(`${url}/demo/`);
  expect(await page.text()).toBe('<p>demo</p>');
  expect(page.headers.get('Content-Security-Policy')).toBe(CONTENT_SECURITY_POLICY);
  expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
  for (const path of ['/server/keys.mjs', '/demo/..%2fserver/keys.mjs', '/demo/%2e%2e%2fserver%2fkeys.mjs', '/VERSION.json', '/music/none.mp3']) {
    expect((await fetch(url + path)).status).toBe(404);
  }
  expect((await fetch(`${url}/demo/`, { method: 'POST' })).status).toBe(405);
  expect((await fetch(`${url}/charts/empty.mck`)).status).toBe(200);
  const key = await fetch(`${url}/api/chart-key?id=0001_03`);
  expect([await key.text(), key.headers.get('Cache-Control')]).toEqual(['0001_03', 'no-store']);
});

it('answers ranges so that listening can seek', async () => {
  const part = await fetch(`${url}/music/0001.mp3`, { headers: { Range: 'bytes=3-5' } });
  expect([part.status, await part.text(), part.headers.get('Content-Range')]).toEqual([206, '345', 'bytes 3-5/10']);
  const idmSafe = await fetch(`${url}/music/0001.audio.json`, { headers: { Range: 'bytes=0-3' } });
  expect([idmSafe.status, await idmSafe.text(), idmSafe.headers.get('Content-Type')]).toEqual([
    206, '0123', 'application/json; charset=utf-8',
  ]);
  expect(await (await fetch(`${url}/music/0001.mp3`, { headers: { Range: 'bytes=-2' } })).text()).toBe('89');
  expect((await fetch(`${url}/music/0001.mp3`, { headers: { Range: 'bytes=10-' } })).status).toBe(416);
  expect(byteRange('bytes=8-99', 10)).toEqual({ start: 8, end: 9, partial: true });
  expect(byteRange('items=1-2', 10)).toEqual({ start: 0, end: 9, partial: false });
});

it('keeps hashes and unpublished revisions out of the public catalogue', () => {
  const start = { version: 'STAR', date: '2017-08-24', precision: 'version', sequence: 1 };
  const { catalog, details } = publicCatalog({
    versions: [{ name: 'STAR' }, { name: 'NEW' }],
    songs: [
      { title: 'Kept', artist: 'A', lifecycle: [{ kind: 'released' }, { kind: 'removed' }], charts: [
        { id: '0001_05', levels: { NEW: { tag: '狂', stars: 3, designer: 'D' } }, revisions: [{ revision: 1, sha: 'x', start }] },
        { id: '0001_03', levels: { STAR: { constant_hundredths: 1370 }, NEW: { constant_hundredths: 1410 } },
          revisions: [{ revision: 1, sha: 'secret', start }, { revision: 2, sha: 'secret', start, category: 'gameplay' }, { revision: 3, sha: 'secret', start }] },
      ] },
      { title: 'Without files', charts: [{ id: '0002_03', revisions: [] }] },
    ],
  }, { published: new Set([['0001_03', '1'], ['0001_03', '2'], ['0001_05', '1']].map((key) => JSON.stringify(key))), musicOf: (id: string) => id });
  expect(JSON.stringify([catalog, details])).not.toContain('secret');
  expect(catalog.songs).toHaveLength(1);
  expect(catalog.songs[0]).toMatchObject({ id: '0001', music: '0001', removed: true });
  expect(catalog.songs[0].charts.map(({ id, level, revisionCount }: { id: string; level: string; revisionCount: number }) => [id, level, revisionCount]))
    .toEqual([['0001_03', '14', 2], ['0001_05', '狂 ☆☆☆', 1]]);
  expect(details[0].charts[0].revisions).toHaveLength(2);
});
