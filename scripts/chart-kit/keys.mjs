import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRateLimiter, handleKeyRequest } from './key-endpoint.js';

function masterKey() {
  const value = process.env.MUNIPLAY_CHART_MASTER_KEY ?? '';
  const key = Buffer.from(value, /^[a-f\d]{64}$/i.test(value) ? 'hex' : 'base64');
  if (key.length !== 32) throw new Error('Set MUNIPLAY_CHART_MASTER_KEY to the 32-byte key the charts were sealed with');
  return key;
}

/** Issues keys of published revisions, with a rate limit per socket address. */
export async function createKeyHandler(root, options) {
  const manifest = JSON.parse(await readFile(join(root, 'charts/manifest.json'), 'utf8'));
  const published = new Set(manifest.map(({ id, revision }) => JSON.stringify([id, revision])));
  const key = masterKey();
  const limit = createRateLimiter(options);
  return (request, address) => handleKeyRequest(request, {
    masterKey: key,
    authorize({ id, revision }) {
      const retryAfter = limit(address);
      if (retryAfter) {
        return new Response(JSON.stringify({ error: 'Too many requests' }), {
          status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': String(retryAfter) },
        });
      }
      return published.has(JSON.stringify([id, revision]));
    },
  });
}
