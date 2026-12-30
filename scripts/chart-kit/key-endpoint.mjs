import { deriveChartKey, isChartPackIdentifier } from '@muniplay/core';

export { createRateLimiter } from './rate-limit.mjs';

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function handleKeyRequest(request, { masterKey, authorize }) {
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  const query = new URL(request.url).searchParams;
  const ids = query.getAll('id');
  const revisions = query.getAll('revision');
  const [id] = ids;
  const [revision] = revisions;
  if (ids.length !== 1 || revisions.length !== 1 || !isChartPackIdentifier(id) || !isChartPackIdentifier(revision)) {
    return json({ error: 'Invalid chart ID or revision' }, 400);
  }
  try {
    const decision = await authorize({ request, id, revision });
    if (decision instanceof Response) {
      const response = new Response(decision.body, decision);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }
    if (decision !== true) return json({ error: 'Forbidden' }, 403);
    const key = await deriveChartKey(masterKey, id, revision);
    const encoded = btoa(String.fromCharCode(...key)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    return json({ key: encoded }, 200);
  } catch {
    return json({ error: 'Unable to issue chart key' }, 500);
  }
}
