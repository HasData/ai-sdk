import { HasDataError, missingKeyError } from './errors.js';
import { VERSION } from './version.js';

export interface HasDataOptions {
  /** HasData API key. Read from `HASDATA_API_KEY` when omitted. */
  apiKey?: string;
  /**
   * Request parameters you fix yourself, for example `{ gl: 'de' }`.
   * They go to the API as they are and win over the values the model picks.
   */
  params?: Record<string, unknown>;
  /** Longest tool result in characters, so one page cannot fill the context. Default 40,000. */
  maxCharacters?: number;
  /** How long one tool call may take, waiting for a free slot included. Default 120,000 ms. */
  timeoutMs?: number;
  /** Replaces the tool description the model reads. */
  description?: string;
  /** Custom `fetch`, for example for tests. */
  fetch?: typeof fetch;
}

export interface Endpoint {
  method: 'GET' | 'POST';
  url: string;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

function buildRequest({ method, url }: Endpoint, params: Record<string, unknown>) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null);
  if (method === 'POST') return { url, body: JSON.stringify(Object.fromEntries(entries)) };

  const target = new URL(url);
  for (const [name, value] of entries) {
    if (Array.isArray(value)) {
      // The API reads lists as `name[]=a&name[]=b`
      const key = name.endsWith('[]') ? name : `${name}[]`;
      for (const item of value) target.searchParams.append(key, String(item));
    } else {
      target.searchParams.set(name, String(value));
    }
  }
  return { url: target.toString(), body: undefined };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Calls one HasData endpoint: parsed JSON, or text when the API returns the page itself. */
export async function request(
  endpoint: Endpoint,
  input: Record<string, unknown>,
  options: HasDataOptions,
  abortSignal?: AbortSignal,
): Promise<unknown> {
  const apiKey = options.apiKey ?? globalThis.process?.env?.HASDATA_API_KEY;
  if (!apiKey) throw missingKeyError();

  const { url, body } = buildRequest(endpoint, { ...input, ...options.params });
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout;

  for (let attempt = 0; ; attempt++) {
    let status: number;
    let text: string;
    let isJson: boolean;
    try {
      const response = await (options.fetch ?? fetch)(url, {
        method: endpoint.method,
        body,
        signal,
        headers: {
          'x-api-key': apiKey,
          'x-request-source': 'ai-sdk',
          'user-agent': `hasdata-ai-sdk/${VERSION}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
      });
      status = response.status;
      isJson = (response.headers.get('content-type') ?? '').includes('application/json');
      text = await response.text();
    } catch (error) {
      if (abortSignal?.aborted) throw error;
      throw HasDataError.fromNetwork(error, timeout.aborted);
    }

    if (status >= 200 && status < 300) return isJson ? JSON.parse(text) : text;

    const error = HasDataError.fromResponse(status, text);
    const delay = RETRY_DELAYS_MS[attempt];
    // Models call tools in parallel, so a plan's concurrency limit is routine and free to retry
    if (status !== 429 || delay === undefined) throw error;
    try {
      await wait(delay * (0.75 + Math.random() / 2), signal);
    } catch (reason) {
      throw abortSignal?.aborted ? reason : error;
    }
  }
}
