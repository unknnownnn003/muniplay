#!/usr/bin/env node
/** Serves an assembled kit with the headers of the target site: node server/serve.mjs --music <dir> [--port 8787] */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, posix, relative, resolve } from 'node:path';
import { Readable, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'", "script-src 'self'",
  "worker-src 'self' blob:", "connect-src 'self'", "base-uri 'self'", "form-action 'self'", "object-src 'none'", "frame-ancestors 'none'",
].join('; ');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.mck': 'application/octet-stream',
};
const PUBLIC = /^\/(?:sdk|assets|charts|demo|songs)\/|^\/catalog\.json$/;

/** The byte range of a request: the whole file, a part, or null when it lies outside the file. */
export function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return { start: 0, end: size - 1, partial: false };
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end || start >= size ? null : { start, end, partial: true };
}

export function createKitServer({ root, music, handleKey }) {
  const base = resolve(root);
  return createServer(async (request, response) => {
    const headers = { 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
    const fail = (status) => response.writeHead(status, { ...headers, 'Content-Type': 'text/plain' }).end(String(status));
    try {
      const url = new URL(request.url, 'http://localhost');
      // Resolve encoded dot segments before the public folders are checked.
      const path = posix.normalize(decodeURIComponent(url.pathname));
      // Windows would read a backslash as a separator.
      if (/[\\\0]/.test(path)) return void fail(404);
      if (path === '/') return void response.writeHead(302, { ...headers, Location: '/demo/' }).end();
      if (path === '/api/chart-key') {
        const reply = await handleKey(new Request(url, { method: request.method }), request.socket.remoteAddress);
        response.writeHead(reply.status, { ...headers, ...Object.fromEntries(reply.headers) });
        return void (reply.body ? Readable.fromWeb(reply.body).pipe(response) : response.end());
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return void fail(405);
      const song = /^\/music\/(\d{4,})(?:\.mp3|\.audio\.json)$/.exec(path);
      let file;
      if (song && music) file = join(music, `${song[1]}.mp3`);
      else if (PUBLIC.test(path)) file = join(base, path.endsWith('/') ? `${path}index.html` : path);
      if (!file || (!song && relative(base, file).startsWith('..'))) return void fail(404);
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) return void fail(404);
      const etag = `"${info.size.toString(36)}-${Math.trunc(info.mtimeMs).toString(36)}"`;
      const condition = request.headers['if-range'];
      const partial = request.method === 'GET' && (!condition || condition === etag);
      const range = byteRange(partial ? request.headers.range : undefined, info.size);
      if (!range) return void response.writeHead(416, { ...headers, 'Content-Range': `bytes */${info.size}` }).end();
      const contentType = TYPES[extname(song ? path : file)] ?? 'application/octet-stream';
      response.writeHead(range.partial ? 206 : 200, {
        ...headers, 'Content-Type': contentType, 'Accept-Ranges': 'bytes',
        'Content-Length': range.end - range.start + 1,
        ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${info.size}` } : {}),
        'Cache-Control': 'no-cache', ETag: etag,
      });
      if (request.method === 'HEAD' || !info.size) return void response.end();
      // Closes the file too when the browser drops the request, as it does while seeking.
      pipeline(createReadStream(file, { start: range.start, end: range.end }), response, () => {});
    } catch {
      if (response.headersSent) response.destroy();
      else fail(400);
    }
  });
}

async function main() {
  const { values } = parseArgs({ options: { root: { type: 'string' }, music: { type: 'string' }, port: { type: 'string', default: '8787' } } });
  const root = values.root ?? fileURLToPath(new URL('..', import.meta.url));
  const { createKeyHandler } = await import('./keys.mjs');
  const server = createKitServer({ root, music: values.music, handleKey: await createKeyHandler(root) });
  server.listen(Number(values.port), '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/demo/`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
