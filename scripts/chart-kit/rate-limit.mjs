const DEFAULT_WINDOWS = [
  { limit: 120, durationMs: 60_000 },
  { limit: 2_000, durationMs: 86_400_000 },
];

/** Returns a function that counts an attempt and returns zero or the seconds until a retry. */
export function createRateLimiter({ windows = DEFAULT_WINDOWS, now = Date.now, maxClients = 10_000 } = {}) {
  if (!Number.isSafeInteger(maxClients) || maxClients < 1) throw new RangeError('Invalid rate limit client cap');
  const rules = windows.map(({ limit, durationMs }) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(durationMs) || durationMs < 1) {
      throw new RangeError('Invalid rate limit window');
    }
    return { limit, durationMs };
  });
  if (!rules.length) throw new RangeError('At least one rate limit window is required');

  const clients = new Map();
  let lastTime = -Infinity;
  return (id) => {
    const time = lastTime = Math.max(lastTime, now());
    let client = clients.get(id);
    if (!client) {
      if (clients.size === maxClients) {
        // Forget the client that has been quiet the longest. Turning new visitors away would punish a busy day.
        clients.delete(clients.keys().next().value);
      }
      client = { ends: rules.map(() => -Infinity), counts: rules.map(() => 0) };
    }

    let wait = 0;
    for (let i = 0; i < rules.length; i++) {
      if (time >= client.ends[i]) {
        const { durationMs } = rules[i];
        client.ends[i] = (Math.floor(time / durationMs) + 1) * durationMs;
        client.counts[i] = 0;
      }
      if (client.counts[i] >= rules[i].limit) wait = Math.max(wait, client.ends[i] - time);
    }
    clients.delete(id);
    clients.set(id, client);
    if (wait) return Math.ceil(wait / 1000);
    for (let i = 0; i < rules.length; i++) client.counts[i]++;
    return 0;
  };
}
