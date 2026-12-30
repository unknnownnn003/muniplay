import { chartPackPath, openChart, type ChartData } from '@muniplay/core';

export {
  DEFAULT_PLAY_OPTIONS, buildChartLayout, chartPackPath, classifyChartDiff, diffCharts, openChart, transformChartMirror,
  type ChartData, type ChartDiff, type ChartLayout, type PlayOptions,
} from '@muniplay/core';
export * from './catalog.js';

export interface ChartSource {
  /** Folder of the sealed charts. */
  readonly baseUrl: string;
  /** Asks the server for the key of one revision. */
  readonly getKey: (id: string, revision: string, signal?: AbortSignal) => Promise<Uint8Array>;
}

/** The default key request: `GET <endpoint>?id=…&revision=…`, answered with `{ "key": "<base64url>" }`. */
export function keyFrom(endpoint: string): ChartSource['getKey'] {
  return async (id, revision, signal) => {
    const url = new URL(endpoint, globalThis.document?.baseURI ?? globalThis.location?.href);
    url.searchParams.set('id', id);
    url.searchParams.set('revision', revision);
    const response = await fetch(url.href, { signal, cache: 'no-store' });
    if (!response.ok) throw new ChartRequestError('key', response.status, response.headers.get('Retry-After'));
    const { key } = await response.json() as { key: string };
    return Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  };
}

export class ChartRequestError extends Error {
  constructor(readonly part: 'key' | 'chart', readonly status: number, readonly retryAfter: string | null = null) {
    super(`${part} request failed with ${status}`);
    this.name = 'ChartRequestError';
  }
}

const CACHE_SIZE = 6;
interface CachedChart {
  source: ChartSource;
  id: string;
  revision: string;
  pending: Promise<ChartData>;
  loaded: boolean;
}
const chartCache: CachedChart[] = [];

/** Drops the oldest charts. Requests under way stay, so that nobody asks for the same chart twice. */
function trimCache(): void {
  for (let i = chartCache.length - 1, loaded = chartCache.filter((item) => item.loaded).length; loaded > CACHE_SIZE; i--) {
    if (!chartCache[i].loaded) continue;
    chartCache.splice(i, 1);
    loaded--;
  }
}

async function fetchChart(source: ChartSource, id: string, revision: string): Promise<ChartData> {
  const controller = new AbortController();
  const { signal } = controller;
  const file = async (): Promise<Uint8Array> => {
    const response = await fetch(`${source.baseUrl.replace(/\/+$/, '')}/${await chartPackPath(id, revision)}`, { signal });
    if (!response.ok) throw new ChartRequestError('chart', response.status);
    return new Uint8Array(await response.arrayBuffer());
  };
  try {
    const key = Promise.resolve().then(() => source.getKey(id, revision, signal));
    const [bytes, revisionKey] = await Promise.all([file(), key]);
    return await openChart(bytes, revisionKey);
  } catch (error) {
    controller.abort();
    throw error;
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The chart request was aborted', 'AbortError');
}

/** Loads one revision and shares recent results and in-flight requests for the same source. */
export async function loadChart(source: ChartSource, id: string, revision: string, signal?: AbortSignal): Promise<ChartData> {
  if (signal?.aborted) throw abortReason(signal);
  const index = chartCache.findIndex((entry) => entry.source === source && entry.id === id && entry.revision === revision);
  let entry: CachedChart;
  if (index >= 0) {
    [entry] = chartCache.splice(index, 1);
  } else {
    const pending = fetchChart(source, id, revision);
    entry = { source, id, revision, pending, loaded: false };
    void pending.then(() => {
      entry.loaded = true;
      trimCache();
    }, () => {
      const failed = chartCache.indexOf(entry);
      if (failed >= 0) chartCache.splice(failed, 1);
    });
  }
  chartCache.unshift(entry);
  trimCache();
  if (!signal) return entry.pending;

  return new Promise((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener('abort', abort, { once: true });
    void entry.pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
