import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { handleKeyRequest } from './key-endpoint.js';

const WINDOW_MS = 60_000;

function masterKey() {
  const value = process.env.MUNIPLAY_CHART_MASTER_KEY ?? '';
  const key = Buffer.from(value, /^[a-f\d]{64}$/i.test(value) ? 'hex' : 'base64');
  if (key.length !== 32) throw new Error('Set MUNIPLAY_CHART_MASTER_KEY to the 32-byte key the charts were sealed with');
  return key;
}

/** Issues keys of published revisions only, at most `perMinute` in each fixed minute. A site counts per user or address instead. */
export async function createKeyHandler(root, { perMinute = 120 } = {}) {
  const manifest = JSON.parse(await readFile(join(root, 'charts/manifest.json'), 'utf8'));
  const published = new Set(manifest.map(({ id, revision }) => `${id}/${revision}`));
  const key = masterKey();
  let since = 0;
  let count = 0;
  return (request) => handleKeyRequest(request, {
    masterKey: key,
    authorize({ id, revision }) {
      if (!published.has(`${id}/${revision}`)) return false;
      const now = Date.now();
      if (now - since >= WINDOW_MS) { since = now; count = 0; }
      if (++count <= perMinute) return true;
      return new Response(JSON.stringify({ error: 'Too many requests' }), {
        status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': String(Math.ceil((since + WINDOW_MS - now) / 1000)) },
      });
    },
  });
}
