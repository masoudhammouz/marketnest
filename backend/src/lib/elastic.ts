import { config } from '../config.js';

export class EsError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Minimal Elasticsearch client over fetch (no extra dependency). JSON in, JSON out.
 * Throws EsError for a non-2xx answer, and the usual fetch error when Elasticsearch is not reachable
 * or does not answer within the timeout, so callers can fall back to MySQL.
 */
export async function es<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; ndjson?: string; timeoutMs?: number } = {},
): Promise<T> {
  const hasBody = opts.body !== undefined || opts.ndjson !== undefined;
  const res = await fetch(config.search.esUrl + path, {
    method: opts.method ?? (hasBody ? 'POST' : 'GET'),
    headers: { 'Content-Type': opts.ndjson !== undefined ? 'application/x-ndjson' : 'application/json' },
    body: opts.ndjson ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    signal: AbortSignal.timeout(opts.timeoutMs ?? config.search.timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new EsError(res.status, `Elasticsearch ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}
