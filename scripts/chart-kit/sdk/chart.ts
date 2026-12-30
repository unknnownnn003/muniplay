import { chartPackPath, openChart, type ChartData } from '@muniplay/core';

export {
  DEFAULT_PLAY_OPTIONS, chartPackPath, classifyChartDiff, diffCharts, openChart, transformChartMirror,
  type ChartData, type ChartDiff, type PlayOptions,
} from '@muniplay/core';

export interface ChartSource {
  /** Folder of the sealed charts. */
  readonly baseUrl: string;
  /** Asks the server for the key of one revision. */
  readonly getKey: (id: string, revision: string, signal?: AbortSignal) => Promise<Uint8Array>;
}

/** The default key request: `GET <endpoint>?id=…&revision=…`, answered with `{ "key": "<base64url>" }`. */
export function keyFrom(endpoint: string): ChartSource['getKey'] {
  return async (id, revision, signal) => {
    const url = new URL(endpoint, typeof document === 'undefined' ? location.href : document.baseURI);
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

/** Loads and opens one revision. The sealed file and its key are fetched together. */
export async function loadChart(source: ChartSource, id: string, revision: string, signal?: AbortSignal): Promise<ChartData> {
  const file = async (): Promise<Uint8Array> => {
    const response = await fetch(`${source.baseUrl.replace(/\/+$/, '')}/${await chartPackPath(id, revision)}`, { signal });
    if (!response.ok) throw new ChartRequestError('chart', response.status);
    return new Uint8Array(await response.arrayBuffer());
  };
  const [bytes, key] = await Promise.all([file(), source.getKey(id, revision, signal)]);
  return openChart(bytes, key);
}
